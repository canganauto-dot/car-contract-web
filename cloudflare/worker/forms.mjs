import { AuthError } from "./auth.mjs";
import { utcOrder, utcCursor, utcStamp as stamp } from "./list-time.mjs";
import { documents, reportFields } from "./archive.mjs";
import { jsonObject, unpack } from "./data.mjs";
import { branchPolicy, readWithPolicies, readWithBranch } from "./access.mjs";
import { hasDepartmentSQL, hasSales, readsBranchForms } from "./departments.mjs";

function staffQuery(db, actor, company) {
  return db
    .prepare(
      `
  SELECT c.id,c.code,c.shared_brand,m.role,m.department,${hasDepartmentSQL("m","hr")} AS has_hr
  FROM app__company_memberships m JOIN app__companies c ON c.id=m.company_id AND c.active=1
  JOIN app__employees e ON e.id=m.employee_id AND e.active=1
  WHERE m.employee_id=? AND c.code=? AND m.active=1`,
    )
    .bind(actor, company);
}
function requireStaff(member) {
  if (!member || member.department === "agent") throw new AuthError(403);
  return member;
}
async function staff(db, actor, company) {
  return requireStaff(await staffQuery(db, actor, company).first());
}
function hrView(member, p) {
  if (p.readAs === "hr" && !member.has_hr) throw new AuthError(403);
  return member.department === "hr" || p.readAs === "hr";
}
// HR reviews the same published records as the sales statement, even outside
// its writing branches. A second duty must not let someone review their own sale.
const independentReviewer = (actor, row, data) =>
  ![row.author, row.original_author, data.formSellerId].includes(actor);

export async function hrReviewScope(db, actor, p, row) {
  if (!row.published || p.company !== row.brand ||
      !independentReviewer(actor, row, row.data)) throw new AuthError(403);
  const member = await staff(db, actor, p.company);
  if (!hrView(member, p) || member.id !== row.company_id) throw new AuthError(403);
  const scope = await db.prepare(`SELECT b.company_id AS company, b.id AS branch, b.code, b.name,
    CASE WHEN ?=1 THEN (SELECT id FROM app__companies WHERE code='bakheet' AND shared_brand=1)
    ELSE b.company_id END AS workspace
    FROM app__branches b WHERE b.id=? AND b.company_id=? AND b.active=1`)
    .bind(member.shared_brand, row.branch_id, member.id).first();
  if (!scope?.workspace) throw new AuthError(403);
  return {...scope, department:"hr"};
}
export const formEditDeadline = row => Date.parse(stamp(row.first_release)) + 7200000;

// Imported UTC timestamps can carry different fractional precision. Always
// page by the same six-digit UTC key, including history, then by form ID.
// Column expressions below are constants owned by the two queries.
function formPage(p, changed, listed, id) {
  const order = utcOrder(changed);
  const where = [],
    args = [];
  if (p.month) {
    // Baghdad is UTC+03. Drop the fraction before SQLite can round 59.999999
    // up into the following day.
    where.push(`strftime('%Y-%m',substr(${listed},1,19),'+3 hours')=?`);
    args.push(p.month);
  }
  if (p.before) {
    const key = utcCursor(p.before);
    if (typeof p.cursor !== "string" || !p.cursor) throw new AuthError(400);
    where.push(`(${order}<? OR (${order}=? AND ${id}>?))`);
    args.push(key, key, p.cursor);
  }
  return {
    where: where.map((x) => " AND " + x).join(""),
    args,
    order: order + " DESC," + id,
  };
}

const safeText = (value) => (value == null ? null : String(value));

// A withdrawn form may now contain private edits. Use only the saved snapshot.
async function historyList(db, actor, source, p) {
  const page = formPage(p, "h.recorded_at", "h.recorded_at", "f.id");
  const {
    rows: [results],
    policy,
  } = await readWithPolicies(db, actor, [
    db
      .prepare(
        `SELECT f.id,c.code AS company,b.name AS branch,f.branch_id,h.recorded_at,h.version,h.action,
      CASE WHEN typeof(h.snapshot)='text' THEN json_remove(h.snapshot,'$.data.customerPhoto','$.data.bookValues','$.data.formPhotos') ELSE h.snapshot END AS snapshot
    FROM contract_private__form_history h
    JOIN contract_private__sales_forms f ON f.id=h.form_id
    JOIN app__companies c ON c.id=f.company_id AND c.active=1
    JOIN app__branches b ON b.id=f.branch_id AND b.company_id=f.company_id AND b.active=1
    WHERE (c.id=? OR (?=1 AND c.shared_brand=1))
      AND h.version=(SELECT max(last.version) FROM contract_private__form_history last WHERE last.form_id=f.id)
      ${page.where}
    ORDER BY ${page.order}`,
      )
      .bind(source.id, source.shared_brand, ...page.args),
  ]);
  const policies = new Map(),
    items = [];
  for (const row of results) {
    if (!policies.has(row.company))
      policies.set(row.company, await policy(row.company));
    const g = policies.get(row.company).get(row.branch_id);
    if (!g?.manager || ["hr", "agent"].includes(g.department)) continue;
    const changed = stamp(row.recorded_at);
    const prior = await jsonObject(db, row.snapshot),
      data = prior.data || {};
    items.push({
      id: row.id,
      company: row.company,
      branch: row.branch,
      version: row.version,
      changed,
      listed_on: changed,
      last_action: row.action,
      history_only: true,
      published: prior.published,
      author_name: prior.author_name,
      seller_name: prior.seller_name,
      kind: data.contractType,
      car: data.car,
      vin: data.vin,
      total: data.total,
      buyer: data.buyer || data.externalBuyer || data.externalSeller || "",
    });
    if (items.length === 100) break;
  }
  return items;
}

export async function formsList(db, actor, p, detail = false) {
  const source = await staff(db, actor, p.company);
  const hr = hrView(source,p);
  if (p.scope === "removed") return [];
  if (p.scope === "history" && hr) return [];

  if (p.month && !/^[1-9][0-9]{3}-(?:0[1-9]|1[0-2])$/.test(p.month))
    throw new AuthError(400);
  if (p.scope === "history") return historyList(db, actor, source, p);
  const page = formPage(
    p,
    "s.changed",
    "coalesce(s.published,s.created_at)",
    "s.id",
  );
  // The management dashboard uses issued contracts, never the sales-form feed.
  if (!detail && (p.overview===true || p.dashboard===true)) throw new AuthError(403);
  // Keep documents, photos and custom fields off the register path. The HR
  // detail endpoint needs the complete data of just the requested form.
  const columns = detail
    ? "s.*"
    : `s.id,s.version,s.branch_id,s.author,s.approver,s.changed,s.published,
    s.created_at,s.approved,s.rejected_at,s.first_release,s.author_label,s.approver_label,s.contract_key,s.approval_note,
    ${hr ? "s.original_author,s.rejection_note," : ""}
    CASE WHEN typeof(s.data)='text' THEN json_remove(s.data,'$.customerPhoto','$.formPhotos','$.bookValues') ELSE s.data END AS data`;
  const {
    rows: [results],
    policy,
  } = await readWithPolicies(db, actor, [
    db
      .prepare(
        `
 SELECT ${columns},b.name AS branch,c.code AS company,author.display_name AS authored,organizer.display_name AS organized,
        ${hr ? "rejector.display_name AS rejected_by_name," : ""}
        approver.display_name AS reviewer,${hasDepartmentSQL("owner","sales")} AS author_sales
 FROM contract_private__sales_forms s JOIN app__companies c ON c.id=s.company_id AND c.active=1
 JOIN app__company_memberships role ON role.company_id=c.id AND role.active=1 AND role.employee_id=?
 JOIN app__branches b ON b.id=s.branch_id AND b.company_id=c.id AND b.active=1
 JOIN app__employees author ON author.id=s.author
 LEFT JOIN app__employees organizer ON organizer.id=s.original_author
 LEFT JOIN app__employees approver ON approver.id=s.approver
 ${hr ? "LEFT JOIN app__employees rejector ON rejector.id=s.rejected_by" : ""}
 LEFT JOIN app__company_memberships owner ON owner.company_id=c.id AND owner.employee_id=s.author
 WHERE (c.id=? OR (?=1 AND c.shared_brand=1)) AND s.removed_at IS NULL
 AND NOT(s.first_release IS NULL AND s.contract_key IS NOT NULL AND EXISTS(
     SELECT 1 FROM app__contracts ct WHERE ct.client_key=s.contract_key AND ct.archive_removed_at IS NOT NULL))
 AND ${hr ? `s.published IS NOT NULL AND ${hasDepartmentSQL("role","hr")}` :
    `(role.role='administrator' OR EXISTS (SELECT 1 FROM app__branch_memberships bm WHERE bm.company_id=s.company_id
       AND bm.branch_id=s.branch_id AND bm.employee_id=role.employee_id AND bm.active=1))`}
 ${detail ? "AND s.id=?" : ""}${page.where}
 ORDER BY ${page.order}`,
      )
      .bind(
        actor,
        source.id,
        source.shared_brand,
        ...(detail ? [p.id] : []),
        ...page.args,
      ),
  ]);
  const memberships = new Map(),
    sellerRows = new Map(),
    items = [];
  for (const r of results) {
    if (items.length >= 100 && !detail) break;
    if (detail && r.id !== p.id) continue;
    const listed = r.published ?? r.created_at;
    if (!memberships.has(r.company))
      memberships.set(r.company, await policy(r.company));
    const grant = memberships.get(r.company).get(r.branch_id);
    if (
      hr
        ? !r.published
        : !grant?.member || ["agent", "hr"].includes(grant.department)
    )
      continue;
    const data = await jsonObject(db, r.data);
    const owner = data.formSellerId || r.author;
    const mine = (r.published ? owner : r.author) === actor;
    if (!hr) {
      if (!readsBranchForms(grant) && !mine) continue;
      if (
        !r.published &&
        !grant.manager &&
        !(r.author === actor && grant.department !== "finance")
      )
        continue;
    }
    const seller =
      data.formSellerId || (r.author_sales ? r.author : null);
    if (seller) {
      if (!sellerRows.has(seller)) sellerRows.set(seller, []);
      sellerRows
        .get(seller)
        .push({ index: items.length, label: r.author_label });
    }
    const base = {
      id: r.id,
      version: r.version,
      company: r.company,
      branch: r.branch,
      changed: stamp(r.changed),
      listed_on: stamp(listed),
      published: stamp(r.published),
      approved: stamp(r.approved),
      rejected_at: stamp(r.rejected_at),
      approved_by: r.approver_label ?? r.reviewer,
      organizer_name: r.organized ?? r.authored,
      printCompanyId: safeText(data.printCompanyId),
      kind: safeText(data.contractType),
      ...(data.templateId ? { templateId: safeText(data.templateId) } : {}),
      car: safeText(data.car),
      vin: safeText(data.vin),
      total: safeText(data.total),
    };
    if (hr) {
      const outside = data.contractType === "external";
      const buyer = outside
        ? (!data.externalBuyerCompany && data.externalBuyer?.trim()) ||
          (!data.externalSellerCompany && data.externalSeller?.trim()) ||
          (!data.externalSellerCompany &&
            !data.externalBuyerCompany &&
            data.buyer) ||
          ""
        : (data.buyer ?? "");
      items.push({
        ...base,
        buyer,
        seller_name: null,
        seller_login: null,
        can_review: independentReviewer(actor, r, data),
        my_approval: r.approver === actor,
        approval_note: r.approval_note,
        rejection_note: r.rejection_note,
        rejected_by_name: r.rejected_by_name,
        ...(detail
          ? {
              data,
              first_release: stamp(r.first_release),
              author_name: r.authored,
              can_edit_own: false,
              can_withdraw: false,
              mine: false,
            }
          : {}),
      });
    } else {
      items.push({
        ...base,
        ...(p.report===true && r.published ? {report:reportFields(data)} : {}),
        mine,
        approval_note: r.approval_note,
        removed_at: null,
        first_release: stamp(r.first_release),
        my_approval: r.approver == null ? null : r.approver === actor,
        can_edit_own: !!(
          r.published &&
          !r.rejected_at &&
          !r.contract_key &&
          grant.formWriting && hasSales(grant) &&
          owner === actor &&
          Date.now() < formEditDeadline(r)
        ),
        author_name: r.author_label ?? r.authored,
        seller_name: "",
        linked: r.contract_key != null,
        buyer: data.buyer || data.externalBuyer || data.externalSeller || "",
      });
    }
  }
  if (sellerRows.size) {
    const people = await db
      .prepare(
        "SELECT e.id, e.display_name, h.username FROM app__employees e LEFT JOIN contract_private__handles h ON h.employee=e.id WHERE e.id IN (SELECT value FROM json_each(?))",
      )
      .bind(JSON.stringify([...sellerRows.keys()]))
      .all();
    for (const person of people.results) {
      for (const { index, label } of sellerRows.get(person.id) || []) {
        const item = items[index];
        item.seller_name = hr
          ? (person.display_name ?? null)
          : label || person.display_name;
        if (hr) item.seller_login = person.username ?? null;
      }
    }
  }
  return items;
}
export async function alerts(db, actor, p) {
  if (p.action === "alerts_seen") {
    const source = await staff(db, actor, p.company);
    if (source.department === "hr") return [];
    const through = Number(p.through);
    if (!Number.isSafeInteger(through) || through < 0) throw new AuthError(400);
    await db
      .prepare(
        `UPDATE contract_private__form_alerts SET seen=1 WHERE recipient=? AND id<=? AND seen=0
   AND company_id IN (SELECT id FROM app__companies WHERE id=? OR (shared_brand=1 AND ?=1))`,
      )
      .bind(actor, through, source.id, source.shared_brand)
      .run();
  }
  // Keep payloads off the unread-count path. Fetch form details in one batch.
  const before = p.beforeId ?? null,
    push = p.onlyPushId ?? null;
  const inbox = `SELECT n.id,n.kind,n.seen,n.created_at,n.event_actor_name,n.branch_id,n.form_id,n.company_id,b.name AS branch_name
    FROM contract_private__form_alerts n JOIN app__branches b ON b.id=n.branch_id AND b.company_id=n.company_id AND b.active=1
    WHERE n.recipient=?`;
  const firstPage = before == null && push == null;
  const page = `${inbox} ${before != null ? "AND n.id<?" : ""} ${push != null ? "AND n.id=?" : ""} ORDER BY n.id DESC LIMIT 25`;
  const {
    rows: [[member], results, companies, unreadTail],
    policy,
  } = await readWithPolicies(db, actor, [
    staffQuery(db, actor, p.company),
    db
      .prepare(page)
      .bind(
        actor,
        ...(before != null ? [before] : []),
        ...(push != null ? [push] : []),
      ),
    db
      .prepare(
        `SELECT c.id,c.code,m.role,
    EXISTS(SELECT 1 FROM app__branch_memberships bm WHERE bm.employee_id=m.employee_id
      AND bm.company_id=m.company_id AND bm.active=1 AND bm.role='branch_manager') AS manager
    FROM app__companies c JOIN app__company_memberships m ON m.company_id=c.id AND m.active=1
    JOIN app__companies root ON root.active=1 AND root.code=?
    WHERE c.active=1 AND m.employee_id=? AND (c.id=root.id OR (c.shared_brand AND root.shared_brand=1))`,
      )
      .bind(p.company, actor),
    ...(firstPage
      ? [db.prepare(`${inbox} AND n.seen=0`).bind(actor)]
      : []),
  ]);
  if (requireStaff(member).department === "hr" || !results.length) return [];
  const policies = new Map();
  for (const c of companies)
    policies.set(c.id, { ...c, grants: await policy(c.code) });
  const candidates = [],
    needed = new Set();
  let guaranteed = 0;
  function consider(r) {
    const c = policies.get(r.company_id);
    if (!c) return;
    const g = c.grants.get(r.branch_id);
    const release = ["published", "updated"].includes(r.kind);
    const allowed =
      (release && (c.role === "administrator" || c.manager)) ||
      (g?.member &&
        (g.department === "contracts" || g.departments.includes("finance")) &&
        (release || r.kind === "approved"));
    const checkOwner =
      !allowed && g?.member && ["approved", "rejected"].includes(r.kind);
    if (!allowed && !checkOwner) return;
    if (guaranteed >= 25 && (before != null || r.seen)) return;
    if (guaranteed < 25 || checkOwner) needed.add(r.form_id);
    candidates.push({ r, c, g, checkOwner });
    if (allowed) guaranteed++;
  }
  for (const row of results) consider(row);
  // A full, visible page needs only older unread IDs for its badge. When
  // ownership or permissions can hide rows, fill the page from older entries.
  if (results.length === 25 && guaranteed < 25) {
    const older = await db.prepare(
      `${inbox} AND n.id<? ORDER BY n.id DESC`,
    ).bind(actor, results.at(-1).id).all();
    for (const row of older.results) consider(row);
  } else if (firstPage && results.length === 25) {
    const oldest = results.at(-1).id;
    for (const row of unreadTail) if (row.id < oldest) consider(row);
  }
  const forms = new Map();
  if (needed.size) {
    const fetched = await db
      .prepare(
        `SELECT s.id,s.author,CASE WHEN typeof(s.data)='text' THEN json_remove(s.data,'$.customerPhoto','$.formPhotos','$.bookValues') ELSE s.data END AS data,s.published,s.removed_at,e.display_name
      FROM contract_private__sales_forms s JOIN app__employees e ON e.id=s.author
      WHERE s.id IN (SELECT value FROM json_each(?))`,
      )
      .bind(JSON.stringify([...needed]))
      .all();
    for (const f of fetched.results) forms.set(f.id, f);
  }
  const list = [];
  let unread = 0;
  for (const { r, c, g, checkOwner } of candidates) {
    const f = forms.get(r.form_id);
    if (checkOwner || (list.length < 25 && g?.member)) {
      if (!f) continue;
      f.parsed ??= await jsonObject(db, f.data);
      if (checkOwner && (f.parsed.formSellerId || f.author) !== actor) continue;
    }
    if (!r.seen) unread++;
    if (list.length >= 25) continue;
    const visible = g?.member && f?.published && !f.removed_at;
    const d = f?.parsed;
    const details = visible
      ? {
          publisher: r.event_actor_name ?? f.display_name,
          car: safeText(d.car),
          vin: safeText(d.vin),
          model: safeText(d.model),
          price: safeText(d.total),
        }
      : null;
    list.push({
      id: r.id,
      kind: r.kind,
      created_at: stamp(r.created_at),
      seen: !!r.seen,
      company: c.code,
      branch: r.branch_name,
      details,
      form_id: visible ? r.form_id : null,
    });
  }
  if (list.length && p.beforeId == null) list[0].unread_count = unread;
  return list;
}

export async function editorLink(db, id, p) {
  const [row, grant] = await readWithBranch(
    db,
    id,
    p.company,
    db
      .prepare(
        `SELECT t.branch_id,t.company_id,t.assigned_by,w.draft,w.draft_owner,w.draft_removed_at,
 c.current_revision_id,c.archive_removed_at,c.kind,rep.form_id AS repeat_id,f.id,f.author,f.branch_id AS form_branch,
 f.published,f.rejected_at,f.removed_at,f.editor_origin,f.version,co.code AS form_company
 FROM contract_private__reservations t LEFT JOIN contract_private__workspace_records w USING(client_key)
 LEFT JOIN app__contracts c ON c.client_key=t.client_key AND c.company_id=t.company_id AND c.branch_id=t.branch_id
 LEFT JOIN contract_private__repeat_contracts rep ON rep.client_key=t.client_key
 LEFT JOIN contract_private__sales_forms f ON f.contract_key=t.client_key
 LEFT JOIN app__companies co ON co.id=f.company_id
 WHERE t.client_key=?`,
      )
      .bind(p.editorRecord),
  );
  if (
    !grant?.contracts ||
    grant.company !== row.company_id ||
    row.archive_removed_at ||
    (row.current_revision_id && !grant.archive) ||
    (!row.current_revision_id &&
      (row.draft_removed_at || (row.draft_owner ?? row.assigned_by) !== id))
  )
    throw new AuthError(403);
  if (
    !grant.formWriting ||
    (row.current_revision_id &&
      !grant.manager &&
      grant.department !== "contracts")
  )
    return { available: false };
  const data = await jsonObject(db, row.draft);
  if (
    row.kind === "letter" ||
    !["", "false"].includes(String(data.standaloneBook ?? "")) ||
    row.repeat_id
  )
    return { available: false };
  if (row.id) {
    const other = (await branchPolicy(db, id, row.form_company)).get(
      row.form_branch,
    );
    const allowed =
      row.published &&
      !row.rejected_at &&
      (!row.current_revision_id ||
        grant.manager ||
        grant.department === "contracts");
    const own =
      row.editor_origin &&
      ((row.author === id && !row.rejected_at) ||
        (row.published &&
          (grant.admin || (row.rejected_at && other?.manager))));
    if (
      !other?.member ||
      other.code !== grant.code ||
      row.removed_at ||
      !(allowed || own)
    )
      return { available: false };
  }
  return {
    available: true,
    published: !!row.published,
    version: row.version ?? 0,
  };
}
export function canWithdrawForm(grant, row, id, owner) {
  if (!row?.published || !row.first_release || row.rejected_at || row.contract_key) return false;
  // Withdrawal moves a form into a private draft. Admins may correct others'
  // publications, but should never take over their drafts.
  if (grant.admin) return row.author === id;
  return hasSales(grant) && grant.formWriting && owner === id &&
    Date.now() < formEditDeadline(row);
}

export async function formDetail(db, id, p) {
  const source = await staff(db, id, p.company);
  if (p.editorRecord) return editorLink(db, id, p);
  if (!p.id) throw new AuthError(403);
  const [row, grant] = await readWithBranch(
    db,
    id,
    p.company,
    db
      .prepare(
        `
  SELECT s.*,b.name AS branch,e.display_name AS employee,a.display_name AS reviewer,
    h.username AS user_name,ah.username AS approved_login,${hasDepartmentSQL("m","sales")} AS author_sales
  FROM contract_private__sales_forms s JOIN app__branches b ON b.id=s.branch_id AND b.company_id=s.company_id
  JOIN app__employees e ON e.id=s.author
  LEFT JOIN app__employees a ON a.id=s.approver
  LEFT JOIN contract_private__handles h ON h.employee=e.id
  LEFT JOIN contract_private__handles ah ON ah.employee=a.id
  LEFT JOIN app__company_memberships m ON m.company_id=s.company_id AND m.employee_id=s.author
  WHERE s.id=? AND s.company_id=? AND s.removed_at IS NULL AND b.active=1
   AND NOT(s.first_release IS NULL AND s.contract_key IS NOT NULL AND EXISTS(
    SELECT 1 FROM app__contracts c WHERE c.client_key=s.contract_key AND c.archive_removed_at IS NOT NULL))`,
      )
      .bind(p.id, source.id),
  );
  if (!row) throw new AuthError(403);
  if (hrView(source,p)) {
    const [item] = await formsList(
      db,
      id,
      { company: p.company, id: p.id, readAs: "hr" },
      true,
    );
    if (!item) throw new AuthError(403);
    return item;
  }
  if (!grant?.member || grant.company !== source.id) throw new AuthError(403);
  if (!row.published && (row.author !== id || grant.department === "finance"))
    throw new AuthError(403);
  const data = await jsonObject(db, row.data);
  const owner = data.formSellerId || row.author;
  if (row.published && !readsBranchForms(grant) && owner !== id)
    throw new AuthError(403);
  const sellerId =
    data.formSellerId ||
    (row.author_sales ? row.author : null);
  const seller = sellerId
    ? await db
        .prepare("SELECT display_name FROM app__employees WHERE id=?")
        .bind(sellerId)
        .first()
    : null;
  const result = {
    id: row.id,
    company: p.company,
    branch: row.branch,
    data,
    version: row.version,
    changed: stamp(row.changed),
    published: stamp(row.published),
    approved: stamp(row.approved),
    first_release: stamp(row.first_release),
    created_at: stamp(row.created_at),
    author_label: row.author_label,
    approver_label: row.approver_label,
    author_name: row.author_label ?? row.employee,
    approved_by: row.approver_label,
    my_approval: row.approver == null ? null : row.approver === id,
    approval_note: row.approval_note,
    rejected_at: stamp(row.rejected_at),
    rejection_note: row.rejection_note,
    removed_at: null,
    linked: !!row.contract_key,
    original_author: row.original_author,
    editor_origin: row.editor_origin === 1,
    seller_name: seller ? row.author_label || seller.display_name : null,
  };
  if (row.published) {
    const withdraw = canWithdrawForm(grant, row, id, owner);
    return {
      ...result,
      mine: owner === id,
      can_withdraw: withdraw,
      can_edit_own: !grant.admin && withdraw,
      edit_until: !grant.admin && row.first_release ? new Date(formEditDeadline(row)).toISOString() : null,
    };
  }
  if (result.author_name === row.user_name)
    result.author_name =
      row.employee === row.user_name ? "الاسم غير مكتمل" : row.employee;
  result.approved_by ??= row.reviewer;
  if (result.approved_by && result.approved_by === row.approved_login)
    result.approved_by =
      row.reviewer === row.approved_login ? "الاسم غير مكتمل" : row.reviewer;
  return {
    ...result,
    approver: row.approver,
    rejected_by: row.rejected_by,
    branch_id: row.branch_id,
    republished_at: stamp(row.republished_at),
  };
}

export async function formPhoto(db, id, p) {
  let fid, refs;
  if (p.record) {
    const page = await documents(db, id, {
      company: p.company,
      mode: "entry",
      record: p.record,
    });
    if (!page.rows.length) throw new AuthError(403);
    const row = await db
      .prepare(
        `SELECT f.id,f.data,f.branch_id,c.code FROM contract_private__sales_forms f JOIN app__companies c ON c.id=f.company_id
   WHERE f.removed_at IS NULL AND (f.contract_key=? OR f.id=(SELECT form_id FROM contract_private__repeat_contracts WHERE client_key=?))`,
      )
      .bind(p.record, p.record)
      .first();
    if (
      !row ||
      !(await branchPolicy(db, id, row.code)).get(row.branch_id)?.member
    )
      throw new AuthError(403);
    fid = row.id;
    refs = (await jsonObject(db, row.data)).formPhotos ?? [];
  } else {
    const form = await formDetail(db, id, { company: p.company, id: p.id, readAs: p.readAs });
    fid = form.id;
    refs = form.data.formPhotos ?? [];
  }
  if (!p.photo) return refs;
  if (!refs.some((v) => v.id === p.photo)) throw new AuthError(403);
  const photo = await db
    .prepare(
      "SELECT jpeg FROM contract_private__form_photos WHERE form_id=? AND id=?",
    )
    .bind(fid, p.photo)
    .first();
  if (!photo) throw new AuthError(403);
  const bytes = new Uint8Array(await unpack(db, photo.jpeg));
  let text = "";
  for (let i = 0; i < bytes.length; i += 8192)
    text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
}
