import { branchPolicy } from "./access.mjs";
import { agencyBranches, northernCompany } from "./agency-access.mjs";
import { stillAdmin } from "./accounts.mjs";
import { AuthError } from "./auth.mjs";
import { Conflict } from "./management.mjs";
import { jsonObject, unpack, sha256 } from "./data.mjs";
import { revisionData } from "./archive.mjs";
import { trashRow } from "./form-changes.mjs";
import { timestampUTC } from "./workspace.mjs";
import { expect, atomic } from "./transaction.mjs";

const week = 168 * 3600000;
const day = (ms) =>
  new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Baghdad",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(ms);
const iso = (s) => s.replace(" ", "T").replace(/\+00$/, "+00:00");
const by = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const json = JSON.stringify;
const uid = (s) =>
  typeof s === "string" &&
  /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(s);
const fallback = {
  minimum: 500000,
  maximum: null,
  version: 0,
  title: "طلب تنظيم وكالات",
  wording: "يرجى التفضّل بتنظيم الوكالات الخاصة بالمركبات المدرجة أدناه.",
};
const fields = ["name", "company", "car", "model", "plate", "vin"];
function project(d, brand) {
  const name =
    d.contractType === "external"
      ? d.externalBuyerCompany
        ? d.externalSeller
        : d.externalBuyer || d.externalSeller
      : d.buyer;
  return Object.fromEntries(
    fields.map((k) => {
      const value =
        k === "name"
          ? name
          : k === "company"
            ? d.printCompanyId || d.companyId || brand
            : d[k];
      return [k, value == null ? null : String(value)];
    }),
  );
}
async function scope(db, id, p) {
  if (p.registry != null && !["regular", northernCompany].includes(p.registry))
    throw new AuthError(400);
  const regional = p.registry === northernCompany;
  const co = await db
    .prepare(
      regional ? `SELECT id,code,shared_brand FROM app__companies WHERE active AND shared_brand AND code=?` :
      `SELECT c.id,c.code,c.shared_brand FROM app__companies s JOIN app__companies c
 ON c.id=s.id AND s.shared_brand=0 OR (s.shared_brand=1 AND c.shared_brand=1 AND c.code='bakheet')
 WHERE s.active=1 AND c.active=1 AND s.code=?`,
    )
    .bind(regional ? northernCompany : p.workspace ?? p.company)
    .first();
  if (!co) throw new AuthError(403);
  const all = await branchPolicy(db, id, co.code);
  const read = await agencyBranches(db, all, regional);
  const write = new Set(
    [...read].filter(([, b]) => b.writing).map(([key]) => key),
  );
  const branch =
    p.branch && [...read.values()].find((b) => b.name === p.branch)?.branch;
  if (!read.size || (p.branch && !branch)) throw new AuthError(403);
  const brands = await db
    .prepare(
      "SELECT code,name FROM app__companies WHERE active=1 AND (id=? OR (shared_brand=1 AND ?=1))",
    )
    .bind(co.id, co.shared_brand)
    .all();
  return {
    co: co.id,
    policyWorkspace: all.values().next().value.workspace,
    regional,
    agencyAdmin: [...read.values()][0].admin,
    read,
    write,
    branch,
    northernName: brands.results.find(r=>r.code===northernCompany)?.name,
    brands: new Map(brands.results.filter(r => (r.code === northernCompany) === regional).map((r) => [r.code, r.name])),
  };
}
function audit(db, s, id, action, type, key, detail, branch = null) {
  return db
    .prepare(
      `INSERT INTO app__audit_events(company_id,branch_id,actor_id,action,entity_type,entity_id,occurred_at,detail)
 VALUES (?,?,?,?,?,?,?,?)`,
    )
    .bind(s.co, branch, id, action, type, key, timestampUTC(), json(detail));
}
async function settings(db, id, s, p, old) {
  if (!s.agencyAdmin) throw new AuthError(403);
  if (p.version !== old.version) throw new Conflict();
  if (typeof p.title !== "string" || typeof p.wording !== "string")
    throw new AuthError(400);
  const title = p.title.trim(),
    wording = p.wording.trim(),
    minimum = Number(p.minimum),
    maximum = p.maximum == null ? null : Number(p.maximum);
  const ok = (n) => Number.isInteger(n) && n >= 1000 && n <= 999999999;
  if (
    !title ||
    title.length > 100 ||
    !wording ||
    wording.length > 1200 ||
    !ok(minimum) ||
    (maximum != null && (!ok(maximum) || maximum < minimum))
  )
    throw new AuthError(400);
  const next = { minimum, maximum, title, wording, version: old.version + 1 };
  await atomic(db, [
    expect(
      db,
      "coalesce((SELECT version FROM contract_private__agency_preferences WHERE workspace=?),0)=?",
      s.co,
      old.version,
    ),
    db
      .prepare(
        `INSERT INTO contract_private__agency_preferences(workspace,minimum,maximum,title,wording,version,changed_by)
 VALUES (?,?,?,?,?,?,?) ON CONFLICT(workspace) DO UPDATE SET minimum=excluded.minimum, maximum=excluded.maximum,
 title=excluded.title,wording=excluded.wording,version=excluded.version,changed_by=excluded.changed_by`,
      )
      .bind(s.co, minimum, maximum, title, wording, next.version, id),
    audit(db, s, id, "agency_settings", "agency_preferences", s.co, {
      previous: old,
      current: next,
    }),
  ]);
  return next;
}

// Rank issued numbers across the workspace, before branch filters. Retired
// numbers still count, so two deletions cannot unlock all older requests.
const issueOrder = "issue_year DESC,seq DESC";
const staffLimit = 2;
// Only the tail of this year's sequence can be reused. Gaps below it stay
// reserved, even if the request immediately above a gap is deleted later.
const nextNumberSql = `SELECT
  CASE WHEN branch_ids='[]' THEN seq ELSE seq+1 END AS n,
  CASE WHEN branch_ids='[]' THEN id END AS released
  FROM contract_private__agency_batches WHERE workspace=? AND issue_year=?
  ORDER BY seq DESC LIMIT 1`;
async function fetchBatches(db, s) {
  const { results } = await db
    .prepare(
      `SELECT id,branch_ids,seq AS number,issue_year AS year,revision,created_at FROM contract_private__agency_batches WHERE workspace=? ORDER BY ${issueOrder}`,
    )
    .bind(s.co)
    .all();
  const map = new Map();
  const currentYear = Number(day(Date.now()).slice(0, 4));
  for (const [index, b] of results.entries()) {
    if (b.branch_ids === "[]") continue;
    const raw = await unpack(db, b.branch_ids);
    const ids = raw.startsWith("{")
      ? raw.slice(1, -1).split(",")
      : JSON.parse(raw);
    if (!ids.some((k) => s.read.has(k))) continue;
    const created = Date.parse(iso(b.created_at));
    const printable = ids.every((k) => s.read.has(k)),
      writable = ids.every((k) => s.write.has(k)),
      managed = ids.every((k) => {
        const grant = s.read.get(k);
        return grant?.manager || grant?.department === "management";
      });
    const summary = {
      id: b.id,
      number: b.number,
      year: b.year,
      date: day(created),
      revision: b.revision,
      printable,
      editable: writable && (s.agencyAdmin || created + week > Date.now()),
      ...(writable && !s.agencyAdmin && created + week > Date.now() ? {editUntil:created + week} : {}),
      deletable: writable && (managed || index < staffLimit),
      releasesNumber: index === 0 && b.year === currentYear,
    };
    map.set(b.id, { ids, summary, managed });
  }
  const tail = results.find((b) => b.year === currentYear);
  const nextNumber = tail ? tail.number + Number(tail.branch_ids !== "[]") : 1;
  return { map, currentYear, nextNumber };
}
async function batchRemoval(db, s, actor, p, map, item = null) {
  if (!uid(p.batch) || !Number.isSafeInteger(p.revision))
    throw new AuthError(400);
  const batch = map.get(p.batch);
  if (!batch?.summary.deletable || (item && !batch.summary.editable))
    throw new AuthError(403);
  const { number, year, revision } = batch.summary;
  if (p.revision !== revision) throw new Conflict();
  const {rows} = await frozen(db, s, map, p.batch);
  const remaining = item ? rows.filter((r) => r.id !== item.id) : [];
  const retire = remaining.length === 0;
  const releasesNumber = retire && batch.summary.releasesNumber;
  if ((item && (remaining.length !== rows.length-1 || p.only !== retire)) ||
      (retire && (item || p.releasesNumber !== undefined) && p.releasesNumber !== releasesNumber))
    throw new Conflict();
  // Preserve exactly what was issued for all other names. Live edits to their
  // notes or forms should only reach the printout on explicit replacement.
  let branches = [];
  if (!retire) {
    const { results } = await db.prepare(
      "SELECT id,branch_id FROM contract_private__agency_items WHERE workspace=? AND batch_id=? AND id<>?",
    ).bind(s.co,p.batch,item.id).all();
    const items = new Set(results.map((r)=>r.id));
    if (items.size !== remaining.length || remaining.some((r)=>!items.has(r.id))) throw new Conflict();
    branches = [...new Set(results.map((r)=>r.branch_id))].sort();
    if (branches.some((id)=>!s.write.has(id))) throw new AuthError(403);
  }
  const now = timestampUTC();
  // Do not move the counter under an unconfirmed print of the next number.
  // Recheck the tail in the transaction in case a different clerk just issued it.
  const tasks = [
    ...(item && s.agencyAdmin ? [stillAdmin(db,actor,s.co)] : []),
    db.prepare(
      `UPDATE contract_private__agency_batches
       SET branch_ids=?,print_rows=?,request_text=CASE WHEN ?=1 THEN '{}' ELSE request_text END,
           revision=revision+1,updated_at=?
       WHERE workspace=? AND id=? AND revision=? AND branch_ids<>'[]'
         AND (?=1 OR created_at>?)
         AND (?=1 OR id IN (SELECT id FROM contract_private__agency_batches
              WHERE workspace=? ORDER BY ${issueOrder} LIMIT ${staffLimit}))
         AND (?=0 OR id=(SELECT id FROM contract_private__agency_batches
              WHERE workspace=? ORDER BY ${issueOrder} LIMIT 1))
         AND NOT EXISTS (SELECT 1 FROM contract_private__agency_leases
              WHERE workspace=? AND issue_year=? AND (seq=? OR (?=1 AND seq>?)) AND expires_at>?)`,
    ).bind(json(branches), json(remaining), +retire, now, s.co, p.batch, revision,
      +(!item || s.agencyAdmin), timestampUTC(Date.now()-week), +batch.managed, s.co,
      +releasesNumber, s.co, s.co, year, number, +releasesNumber, number, now),
    expect(db, "changes()=1"),
    ...batch.ids.map((branch) =>
      audit(db, s, actor, retire ? "agency_delete" : "agency_amend", "agency_batch", p.batch,
        { year, number, revision, releasesNumber }, branch),
    ),
  ];
  if (!item) tasks.push(
    db.prepare(
      `INSERT OR IGNORE INTO cf_agency_selection(item_id)
       SELECT i.id FROM json_each(?) j JOIN contract_private__agency_items i ON i.id=j.value
       WHERE i.workspace=? AND i.batch_id=? AND i.received=1 ORDER BY j.key`,
    ).bind(json(rows.map((r)=>r.id)), s.co, p.batch),
    db.prepare(
      `UPDATE contract_private__agency_items SET batch_id=NULL,version=version+1
       WHERE workspace=? AND batch_id=?`,
    ).bind(s.co, p.batch),
  );
  return tasks;
}

async function deleteItem(db, s, actor, p, map) {
  if (!uid(p.id) || !Number.isSafeInteger(p.version)) throw new AuthError(400);
  if (!s.write.has(s.branch)) throw new AuthError(403);
  const [row] = await readItems(db, s, map, [p.id]);
  if (!row || row.branch_id !== s.branch) throw new AuthError(403);
  if (row.version !== p.version || row.batch_id !== (p.batch ?? null)) throw new Conflict();
  const now = timestampUTC();
  const tasks = row.batch_id ? await batchRemoval(db,s,actor,p,map,row) : [];
  if (row.form_id) tasks.push(
    db.prepare("INSERT INTO cf_agency_form_exclusions(form_id) VALUES(?)").bind(row.form_id),
  );
  // The form, contract and signed copies stay untouched. Only the agency and
  // its inclusion tick move out of the register. Restoration returns it unissued.
  await atomic(db, [
    ...tasks,
    trashRow(db, s.read.get(s.branch), "agency", row.id,
      {buyer:row.item.name,number:row.item.plate||row.item.vin},
      {form:row.form_id, receipt:row.receipt, overrides:row.overrides, received:row.received,
        completed:row.completed, memo:row.memo, version:row.version, created:row.created_at}, now),
    db.prepare(`DELETE FROM contract_private__agency_items WHERE workspace=? AND branch_id=?
      AND id=? AND active=1 AND version=? AND batch_id IS ?`)
      .bind(s.co,s.branch,row.id,row.version,row.batch_id),
    expect(db,"changes()=1"),
    audit(db,s,actor,"agency_delete_item","agency",row.id,
      {version:row.version,batch:row.batch_id},s.branch),
  ]);
  return true;
}
async function frozen(db, s, map, id) {
  const b = map.get(id);
  if (!b?.summary.printable) throw new AuthError(403);
  if (!b.rows) {
    const src = await db
      .prepare(
        "SELECT print_rows,request_text FROM contract_private__agency_batches WHERE id=? AND workspace=? AND revision=?",
      )
      .bind(id, s.co, b.summary.revision)
      .first();
    if (!src) throw new Conflict();
    b.rows = JSON.parse(await unpack(db, src.print_rows));
    b.requestText = await jsonObject(db, src.request_text);
  }
  return b;
}
async function projectItem(db, s, map, r) {
  let old;
  if (r.batch_id) {
    const b = map.get(r.batch_id);
    if (!b) throw new Conflict();
    // A partial-branch reader can see only their own entry in a shared batch.
    if (!b.items) {
      let rows = b.rows;
      if (!rows) {
        const source = await db
          .prepare(
            "SELECT print_rows FROM contract_private__agency_batches WHERE id=? AND workspace=? AND revision=?",
          )
          .bind(r.batch_id, s.co, b.summary.revision)
          .first();
        if (!source) throw new Conflict();
        rows = JSON.parse(await unpack(db, source.print_rows));
      }
      const allowed = new Set([...s.read.values()].map((grant) => grant.name));
      b.items = new Map(rows.filter((row) => allowed.has(row.branch))
        .map((row, index) => [row.id, { ...row, batchPosition: index + 1 }]));
    }
    old = b.items.get(r.id);
  }
  const src =
    old ??
    project(
      r.receipt
        ? await revisionData(db, { ...r, branch_id: r.receipt_branch })
        : await jsonObject(db, r.data),
      r.brand,
    );
  const data = { ...src, ...(await jsonObject(db, r.overrides)) };
  if (data.company && (!data.companyName || old?.company !== data.company))
    data.companyName = s.brands.get(data.company) ?? null;
  delete data.notes;
  return {
    ...data,
    branch: s.read.get(r.branch_id).name,
    id: r.id,
    batch: r.batch_id,
    selectionOrder: r.selection_order,
    received: !!r.received,
    completed: !!r.completed,
    memo: r.memo,
    version: r.version,
    created: iso(r.created_at),
  };
}
const itemsSql = `SELECT i.*,q.position AS selection_order,f.data,c.code AS brand,r.company_id,r.branch_id AS receipt_branch,r.custom_fields,r.issued_form_id
 FROM contract_private__agency_items i LEFT JOIN contract_private__sales_forms f ON f.id=i.form_id
 LEFT JOIN cf_agency_selection q ON q.item_id=i.id
 LEFT JOIN app__companies c ON c.id=f.company_id
 LEFT JOIN app__revisions r ON r.id=i.receipt
 WHERE i.workspace=? AND i.active=1 AND i.branch_id IN(SELECT value FROM json_each(?))`;
async function readItems(db, s, map, ids = null, replace = null) {
  const args = [
    s.co,
    json(s.branch && ids == null ? [s.branch] : [...s.read.keys()]),
  ];
  let filter = "";
  if (ids) {
    filter = " AND (i.id IN (SELECT value FROM json_each(?)) OR i.batch_id=?)";
    args.push(json(ids), replace);
  }
  const { results } = await db
    .prepare(itemsSql + filter + " ORDER BY i.created_at DESC,i.id")
    .bind(...args)
    .all();
  for (const r of results) r.item = await projectItem(db, s, map, r);
  return results.filter(r=>(r.item.company===northernCompany)===s.regional);
}
async function save(db, id, s, p, map) {
  const branch = s.branch;
  if (!branch || !s.write.has(branch)) throw new AuthError(403);
  const prior = p.id ? (await readItems(db, s, map, [p.id]))[0] : null;
  if (p.id && prior?.branch_id !== branch) throw new AuthError(403);
  if (prior && prior.version !== p.version) throw new Conflict();
  const row = prior?.item ?? {
    received: false,
    completed: false,
    memo: "",
    version: 0,
  };
  const locked = row.batch && !map.get(row.batch)?.summary.editable;
  const changes = {};
  // Display overrides never change the branch used for access or batch ownership.
  for (const key of [...fields, "branchLabel"]) {
    if (!Object.hasOwn(p, key)) continue;
    if (key === "branchLabel" && typeof p[key] !== "string") throw new AuthError(400);
    const value = String(p[key] ?? "").trim();
    if (value.length > 180) throw new AuthError(400);
    if (value !== String(row[key] ?? "")) changes[key] = value;
  }
  if (Object.hasOwn(p, "companyName")) {
    if (p.company !== "" || typeof p.companyName !== "string") throw new AuthError(400);
    const name = p.companyName.trim();
    if (!name || name.length > 180 || name === s.northernName) throw new AuthError(400);
    if (row.company !== "") changes.company = "";
    if (row.company !== "" || name !== row.companyName) changes.companyName = name;
  } else if (changes.company === "") throw new AuthError(400);
  const received = p.received ?? row.received,
    completed = p.completed ?? row.completed,
    memo = p.memo ?? row.memo;
  if (
    locked &&
    (Object.keys(changes).length ||
      received !== row.received ||
      memo !== row.memo)
  )
    throw new Conflict();
  if (
    typeof received !== "boolean" ||
    typeof completed !== "boolean" ||
    typeof memo !== "string" ||
    memo.length > 1000 ||
    (completed && (!received || (!row.batch && !row.completed)))
  )
    throw new AuthError(400);
  const next = { ...row, ...changes, memo, received, completed };
  if ((next.company === northernCompany) !== s.regional) throw new AuthError(400);
  if (
    !locked &&
    (!next.name?.trim() ||
      !(next.vin?.trim() || next.plate?.trim()) ||
      !(next.company === "" ? next.companyName?.trim() : s.brands.has(next.company)))
  )
    throw new AuthError(400);
  const key = prior?.id ?? crypto.randomUUID(),
    version = row.version + 1,
    now = timestampUTC();
  const overrides = {
    ...(await jsonObject(db, prior?.overrides)),
    ...changes,
  };
  if (changes.company) delete overrides.companyName;
  const patch = json(overrides);
  const write = prior
    ? db
        .prepare(
          `UPDATE contract_private__agency_items SET received=?,completed=?,memo=?,overrides=?,version=version+1
 WHERE workspace=? AND branch_id=? AND id=? AND active=1 AND version=?`,
        )
        .bind(
          +received,
          +completed,
          memo,
          patch,
          s.co,
          branch,
          key,
          row.version,
        )
    : db
        .prepare(
          `INSERT INTO contract_private__agency_items(id,workspace,branch_id,overrides,received,memo,completed,active,version,created_at)
 VALUES(?,?,?,?,?,?,0,1,1,?)`,
        )
        .bind(key, s.co, branch, patch, +received, memo, now);
  // A memo edit or completion update must not move a checked name. SQLite
  // serializes the counter and item version together, including same-ms taps.
  const selection = received === row.received ? [] : [received
    ? db.prepare("INSERT OR REPLACE INTO cf_agency_selection(item_id) VALUES(?) RETURNING position").bind(key)
    : db.prepare("DELETE FROM cf_agency_selection WHERE item_id=?").bind(key)];
  const writes = await atomic(db, [
    ...(row.batch && s.agencyAdmin ? [stillAdmin(db, id, s.co)] : []),
    write,
    expect(db, "changes()=1"),
    audit(
      db,
      s,
      id,
      "agency_save",
      "agency",
      key,
      { received, completed, version },
      branch,
    ),
    ...selection,
  ]);
  return {
    ...next,
    selectionOrder: received ? (selection.length ? writes.at(-1).results[0].position : row.selectionOrder) : null,
    branch: p.branch,
    companyName: s.brands.get(next.company) ?? next.companyName,
    id: key,
    batch: row.batch ?? null,
    version,
    created: row.created ?? iso(now),
  };
}

async function receipt(db, s, id, p, map) {
  const r = await db
    .prepare(
      "SELECT actor_id,token,batch_id AS batch,revision FROM contract_private__agency_confirmations WHERE request_id=?",
    )
    .bind(p.request)
    .first();
  if (!r) return null;
  if (
    p.action !== "agency_confirm" ||
    r.actor_id !== id ||
    r.token !== p.token ||
    !map.get(r.batch)?.ids.every((key) => s.write.has(key))
  )
    throw new AuthError(403);
  return { batch: r.batch, revision: r.revision };
}
const compact = (row) => {
  const copy = { ...row };
  for (const key of ["batch", "completed", "created", "selectionOrder", "batchPosition"]) delete copy[key];
  return copy;
};
export async function agencies(db, id, p) {
  const s = await scope(db, id, p),
    co = s.co;
  const old =
    (await db
      .prepare(
        "SELECT minimum,maximum,title,wording,version FROM contract_private__agency_preferences WHERE workspace=?",
      )
      .bind(s.policyWorkspace)
      .first()) ?? fallback;
  if (p.action === "agency_settings") {
    if (s.regional) throw new AuthError(400);
    return settings(db, id, s, p, old);
  }
  const { map, currentYear, nextNumber } = await fetchBatches(db, s);
  if (p.action === "agency_list")
    return {
      currentYear, nextNumber,
      registry: s.regional ? northernCompany : "regular",
      unlimitedEdits: s.agencyAdmin,
      branches: [...s.read.values()]
        .map((b) => ({ name: b.name, write: b.writing }))
        .sort((a, b) => by(a.name, b.name)),
      items: (await readItems(db, s, map)).map((r) => r.item),
      batches: [...map.values()]
        .filter((b) => !s.branch || b.ids.includes(s.branch))
        .map((b) => b.summary),
    };
  if (p.action === "agency_save") return save(db, id, s, p, map);
  if (p.action === "agency_delete_item") return deleteItem(db, s, id, p, map);
  if (p.action === "agency_delete") {
    await atomic(db,await batchRemoval(db,s,id,p,map));
    return true;
  }
  const preview = p.action === "agency_preview",
    replace = p.batch ?? null;
  if (preview && replace && p.original === true) {
    const b = await frozen(db, s, map, replace);
    const { year, number, date, revision } = b.summary;
    return {
      batch: replace,
      year,
      number,
      date,
      revision,
      rows: b.rows,
      requestText: b.requestText,
      original: true,
    };
  }
  if (!s.write.size) throw new AuthError(403);
  if (!preview) {
    if (!uid(p.request)) throw new AuthError(400);
    if (p.action === "agency_cancel") {
      await db
        .prepare(
          "DELETE FROM contract_private__agency_leases WHERE workspace=? AND request_id=? AND actor_id=?",
        )
        .bind(co, p.request, id)
        .run();
      return true;
    }
    const prior = await receipt(db, s, id, p, map);
    if (prior) return prior;
  }
  const now = Date.now(),
    at = timestampUTC(now);
  const batch = replace ? await frozen(db, s, map, replace) : null;
  if (batch && !batch.summary.editable) throw new Conflict();
  const date = batch?.summary.date ?? day(now),
    year = Number(date.slice(0, 4));
  const next = batch ? null : await db.prepare(nextNumberSql).bind(co, year).first();
  const automatic = batch?.summary.number ?? next?.n ?? 1;
  const number = p.number === undefined ? automatic : p.number;
  if (!Number.isSafeInteger(number) || number < 1 || (number !== automatic && number > 999999999))
    throw new AuthError(400);
  // A cached form must not carry December's manual jump into a new year.
  if (((p.year !== undefined || p.number !== undefined) && p.year !== year) ||
      number < automatic || (batch && number !== automatic))
    throw new Conflict();
  if (!Array.isArray(p.ids) || !p.ids.length || !p.ids.every(uid))
    throw new AuthError(400);
  const ids = new Set(p.ids);
  if (ids.size !== p.ids.length) throw new AuthError(400);
  const records = await readItems(db, s, map, [...ids], replace);
  if (records.some((r) => !s.write.has(r.branch_id))) throw new AuthError(403);
  // The picker submits its ordered set, including any last-minute rechecks.
  // Do not let the register's date sort or branch groups change the sheet.
  const byId = new Map(records.map((r) => [r.id, r]));
  const selected = p.ids.map((key) => byId.get(key));
  if (selected.some((r) => !r)) throw new AuthError(403);
  if (
    records.some((r) =>
      ids.has(r.id)
        ? !r.received || (r.completed && !r.batch_id) ||
          (r.batch_id !== null && r.batch_id !== replace)
        : r.completed,
    )
  )
    throw new Conflict();
  const rows = selected.map((r) => compact(r.item));
  const chosen = [...new Set(selected.map((r) => r.branch_id))].sort();
  const affected = [...new Set([...chosen, ...(batch?.ids ?? [])])];
  const revision = (batch?.summary.revision ?? 0) + 1;
  const requestText = batch?.requestText ?? {
    title: old.title,
    wording: old.wording,
  };
  const result = {
    batch: replace,
    year,
    number,
    date,
    revision,
    rows,
    requestText,
  };
  const snapshot = number !== automatic ? [result, automatic, next?.released ?? null]
    : next?.released ? [result, next.released] : result;
  const proof = await sha256(new TextEncoder().encode(json(snapshot)));
  if (preview) return { ...result, token: proof };
  if (proof !== p.token) throw new Conflict();
  const guards = [
    ...(batch && s.agencyAdmin ? [stillAdmin(db, id, co)] : []),
    batch
      ? expect(
          db,
          "EXISTS(SELECT 1 FROM contract_private__agency_batches WHERE workspace=? AND id=? AND revision=? AND (?=1 OR created_at>?))",
          co,
          replace,
          revision - 1,
          +s.agencyAdmin,
          timestampUTC(now - week),
        )
      : expect(
          db,
          `coalesce((SELECT n FROM (${nextNumberSql})),1)=?
            AND NOT EXISTS (SELECT 1 FROM contract_private__agency_leases
              WHERE workspace=? AND issue_year=? AND seq>=? AND seq<>? AND expires_at>?)
            AND coalesce((SELECT version FROM contract_private__agency_preferences WHERE workspace=?),0)=?`,
          co,
          year,
          automatic,
          co, year, automatic, number, at,
          co,
          old.version,
        ),
    expect(
      db,
      `(SELECT count(*) FROM contract_private__agency_items i JOIN json_each(?) versions ON i.id=versions.key AND i.version=versions.value
    WHERE i.workspace=? AND i.active=1)=?`,
      json(Object.fromEntries(records.map((r) => [r.id, r.version]))),
      co,
      records.length,
    ),
  ];
  const lease = [co, year, number, p.request, proof, id];
  if (p.action === "agency_prepare") {
    await atomic(db, [
      ...guards,
      db
        .prepare(
          "DELETE FROM contract_private__agency_leases WHERE workspace=? AND expires_at<=?",
        )
        .bind(co, at),
      db
        .prepare(
          `INSERT INTO contract_private__agency_leases(workspace,issue_year,seq,request_id,token,actor_id,expires_at) VALUES(?,?,?,?,?,?,?)
    ON CONFLICT(workspace,issue_year,seq) DO NOTHING`,
        )
        .bind(...lease, timestampUTC(now + 900000)),
      expect(
        db,
        "EXISTS(SELECT 1 FROM contract_private__agency_leases WHERE workspace=? AND issue_year=? AND seq=? AND request_id=? AND token=? AND actor_id=?)",
        ...lease,
      ),
    ]);
    return result;
  }
  if (p.action !== "agency_confirm") throw new AuthError(400);
  const key = replace ?? crypto.randomUUID();
  const tasks = [
    ...guards,
    db
      .prepare(
        `DELETE FROM contract_private__agency_leases WHERE workspace=? AND issue_year=? AND seq=? AND request_id=? AND token=? AND actor_id=? AND expires_at>?`,
      )
      .bind(...lease, at),
    expect(db, "changes()=1"),
  ];
  if (batch) {
    tasks.push(
      db
        .prepare(
          `UPDATE contract_private__agency_batches SET branch_ids=?,print_rows=?,revision=?,updated_at=?,issued_by=? WHERE id=? AND workspace=?`,
        )
        .bind(json(chosen), json(rows), revision, at, id, key, co),
      db
        .prepare(
          `UPDATE contract_private__agency_items SET batch_id=NULL,version=version+1 WHERE workspace=? AND batch_id=? AND id NOT IN(SELECT value FROM json_each(?))`,
        )
        .bind(co, key, json([...ids])),
    );
  } else {
    // Consume the empty reservation only on confirmation. The replacement
    // gets a fresh ID so stale edits, print receipts and links cannot target it.
    if (next?.released && number === automatic) {
      tasks.push(
        db.prepare("DELETE FROM contract_private__agency_confirmations WHERE batch_id=?")
          .bind(next.released),
        db.prepare(`DELETE FROM contract_private__agency_batches
          WHERE workspace=? AND issue_year=? AND seq=? AND id=? AND branch_ids='[]'`)
          .bind(co, year, number, next.released),
        expect(db, "changes()=1"),
      );
    }
    tasks.push(
      db
        .prepare(
          `INSERT INTO contract_private__agency_batches(id,branch_ids,workspace,issue_year,seq,created_at,updated_at,revision,issued_by,print_rows,request_text)
 VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
        )
        .bind(
          key,
          json(chosen),
          co,
          year,
          number,
          at,
          at,
          revision,
          id,
          json(rows),
          json(requestText),
        ),
    );
  }
  tasks.push(
    db
      .prepare(
        `UPDATE contract_private__agency_items SET batch_id=?,version=version+1 WHERE workspace=? AND id IN (SELECT value FROM json_each(?))`,
      )
      .bind(key, co, json([...ids])),
    expect(db, "changes()=?", ids.size),
    db.prepare("DELETE FROM cf_agency_selection WHERE item_id IN (SELECT value FROM json_each(?))")
      .bind(json(p.ids)),
    db
      .prepare(
        `INSERT INTO contract_private__agency_confirmations(request_id,actor_id,token,batch_id,revision,confirmed_at) VALUES(?,?,?,?,?,?)`,
      )
      .bind(p.request, id, proof, key, revision, at),
  );
  for (const branch of affected)
    tasks.push(
      audit(
        db,
        s,
        id,
        "agency_confirm",
        "agency_batch",
        key,
        {
          batch: replace,
          year,
          number,
          date,
          revision,
          requestText,
          items: selected
            .filter((r) => r.branch_id === branch)
            .map((r) => r.id),
        },
        branch,
      ),
    );
  try {
    await atomic(db, tasks);
  } catch (e) {
    if (e instanceof Conflict) {
      const prior = await receipt(db, s, id, p, (await fetchBatches(db, s)).map);
      if (prior) return prior;
    }
    throw e;
  }
  return { batch: key, revision };
}
