import { attachLastScans, markScanned, scanHistory, scanTarget } from "./qr-scans.mjs";
import { AuthError } from "./auth.mjs";
import { utcOrder, utcCursor } from "./list-time.mjs";
import { dashboardBranch, readWithPolicies } from "./access.mjs";
import { jsonObject, unpack, sha256 } from "./data.mjs";
import { documents, revisionData } from "./archive.mjs";
import { mergeFields, savedField } from "./transfer-values.mjs";

const captions = {
  buyer: "المشتري",
  vin: "الشاصي",
  car: "المركبة",
  plate: "اللوحة",
  model: "الموديل",
  color: "اللون",
  number: "العدد",
  organizer: "المنظم",
  externalBuyer: "الطرف الآخر",
};
const normalize = (s) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/[٠-٩۰-۹]/g, (s) => String(s.charCodeAt(0) % 16))
    .replace(
      /[\s,،٬ـ\u064b-\u065f\u0670\u061c\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/g,
      "",
    );
// SQLite CURRENT_TIMESTAMP has no suffix. Keep the cursor in UTC even
// when the reader runs in Baghdad and many rows share the same second.
function toISO(s) {
  const stamp = s.replace(" ", "T").replace(/([+-]\d\d)$/, "$1:00");
  return /(?:Z|[+-]\d\d:?\d\d)$/i.test(stamp) ? stamp : stamp+"Z";
}
const issuedKey = utcOrder("t.issued_at");

async function transferAccess(db, actor, company, agentOnly) {
  const {
    rows: [results],
    policy,
  } = await readWithPolicies(db, actor, [
    db
      .prepare(
        `
 SELECT c.code FROM app__companies req JOIN app__companies c ON c.id=req.id OR (c.shared_brand=1 AND req.shared_brand=1)
 JOIN app__company_memberships m ON m.company_id=req.id AND m.active=1
 WHERE req.active=1 AND req.code=? AND c.active=1 AND m.employee_id=?
 AND (CASE WHEN ? THEN m.department='agent' ELSE m.department IN ('contracts','agent','management') OR m.role='administrator' END)
 `,
      )
      .bind(company, actor, agentOnly ? 1 : 0),
  ]);
  const grants = new Map();
  for (const r of results) {
    const policies = await policy(r.code);
    for (const [id, grant] of policies)
      if (grant.transfer && (!agentOnly || grant.department === "agent"))
        grants.set(id, grant);
  }
  return grants;
}

const pageQuery = overview => `
 SELECT ${overview ? "t.id,t.company_id,t.branch_id,t.branch,t.record,t.issued_at,t.revision_id,t.page_ids,t.standalone,t.paper_only" : "t.*"} FROM cf_transfer_files t
 WHERE (t.revision_id IS NOT NULL OR t.scan_id IS NOT NULL OR NOT EXISTS (
   SELECT 1 FROM contract_private__reservations s WHERE s.client_key=t.record))
`;
// Only standalone letters can use additional printed IDs. Attached pages
// already have their authoritative ID in the transfer view.
const overviewQuery = `
 SELECT t.*,CASE WHEN ix.revision_id IS NULL THEN r.custom_fields END custom_fields,
  json_extract(ix.fields,'$.verificationCodes') codes,r.issued_form_id
 FROM visible_page t
 LEFT JOIN app__revisions r ON t.standalone=1 AND t.paper_only=0 AND r.id=t.revision_id
   AND r.company_id=t.company_id AND r.branch_id=t.branch_id
 LEFT JOIN cf_revision_index ix ON ix.revision_id=r.id
`;
const detailsQuery = `
 SELECT t.*,CASE WHEN ix.revision_id IS NULL THEN r.custom_fields END custom_fields,ix.fields indexed_fields,r.issued_form_id,q.details,l.fields
 FROM visible_page t
 LEFT JOIN app__revisions r ON r.id=t.revision_id AND r.company_id=t.company_id AND r.branch_id=t.branch_id
 LEFT JOIN cf_revision_index ix ON ix.revision_id=r.id AND ?=1
 LEFT JOIN public__ownership_qr q ON q.id=t.id AND t.paper_only=0
 LEFT JOIN contract_private__ownership_letter_content l ON l.id=q.id
`;
async function display(db, row, data) {
  const fields = [];
  for (const value of [row.details, row.fields])
    if (value) fields.push(...JSON.parse(await unpack(db, value)));
  for (const [key, label] of Object.entries(captions)) {
    const value = savedField(data, key);
    if (value != null) fields.push({ key, label, value: String(value) });
  }
  return mergeFields(fields);
}
export async function transfers(db, actor, p) {
  const branches = p.action === "ownership_branches";
  const grants = await transferAccess(db, actor, p.company, branches);
  if (branches)
    return [...new Set([...grants.values()].map((b) => b.name))].sort();
  if (!grants.size) throw new AuthError(403);
  const history = p.action === "ownership_scans";
  const open = history || p.action === "ownership_open";
  const linked = p.includeLinks === true && p.action === "ownership_list";
  const overview = linked && p.overview === true && p.bulk === true && !p.search;
  const pageSize = overview ? 500 : linked && p.bulk === true && !p.search ? 100 : 25;
  let scope;
  if (overview) {
    for (const [branch,grant] of grants) if (!dashboardBranch(grant)) grants.delete(branch);
    if (!grants.size) throw new AuthError(403);
    scope = await sha256(new TextEncoder().encode(JSON.stringify([actor,p.company,[...grants]])));
    if (p.scope != null && p.scope !== scope) return {scopeChanged:true};
  }
  if (history && (typeof p.id !== "string" || !p.id)) throw new AuthError(400);
  const values = [JSON.stringify([...grants.keys()])];
  let sql = pageQuery(overview) + " AND t.branch_id IN (SELECT value FROM json_each(?))";
  const ordering = open ? "" : ` ORDER BY ${issuedKey} DESC,t.id`;
  if (open) {
    sql += " AND t.company=? AND t.unit_id=?";
    values.push(p.company, p.id);
  } else {
    if (p.branch) {
      sql += " AND t.branch=?";
      values.push(p.branch);
    }
    if (Array.isArray(p.branches) && p.branches.length) {
      sql += " AND t.branch IN (SELECT value FROM json_each(?))";
      values.push(
        JSON.stringify(p.branches.filter((b) => typeof b === "string")),
      );
    }
    if (p.from) {
      sql += ` AND ${issuedKey}>=?`;
      values.push(utcCursor(p.from));
    }
    if (p.before != null && p.before !== "") {
      const before = utcCursor(p.before);
      if (p.cursor == null) {
        // The first page has an exclusive date bound but no record ID.
        sql += ` AND ${issuedKey}<?`;
        values.push(before);
      } else {
        if (typeof p.cursor !== "string" || !p.cursor) throw new AuthError(400);
        sql += ` AND (${issuedKey}<? OR (${issuedKey}=? AND t.id>?))`;
        values.push(before, before, p.cursor);
      }
    }
    sql += ordering;
    if (!p.search) sql += " LIMIT " + pageSize;
  }
  // Resolve the authorized page before looking up four tables of document
  // details. Search still needs the entire filtered range to match names.
  const page = !open && !p.search ? "MATERIALIZED" : "NOT MATERIALIZED";
  const rows = await db
    .prepare(`WITH visible_page AS ${page} (${sql}) ${overview ? overviewQuery : detailsQuery} ${ordering}`)
    .bind(...values, ...(overview ? [] : [+!open]))
    .all();
  const result = [],
    scans = [];
  for (const row of rows.results) {
    const grant = grants.get(row.branch_id);
    if (!grant || grant.company !== row.company_id) continue;
    if (overview) {
      const entry = {id:row.id,branch:row.branch,issued_at:toISO(row.issued_at),scanned:false};
      result.push(entry);
      if (!row.paper_only) {
        const data = row.codes ? {verificationCodes:JSON.parse(row.codes)}
          : row.standalone && row.revision_id && (row.custom_fields || row.issued_form_id)
            ? await revisionData(db,row) : {};
        scans.push({target:scanTarget(row,data,JSON.parse(row.page_ids)),result:entry});
      }
      continue;
    }
    const data = row.indexed_fields
      ? JSON.parse(row.indexed_fields)
      : row.revision_id
        ? await revisionData(db, row)
        : {};
    const ids = JSON.parse(row.page_ids);
    const target = grant.archive ? scanTarget(row, data, ids) : null;
    if (history) {
      if (!grant.archive) throw new AuthError(403);
      return scanHistory(db, target, p.before);
    }
    const fields = await display(db, row, data);
    const signed = row.document_id != null || row.scan_id != null;
    if (open) {
      const current = p.currentTemplate === true;
      if (current && (!grant.archive || grant.department === "agent")) throw new AuthError(403);
      const packet = await openTransfer(db, row, data, fields, ids, signed, current);
      if (target && !current) await attachLastScans(db, [{ target, result: packet }]);
      return packet;
    }
    if (
      p.search &&
      !normalize(
        [row.branch, row.title, ...fields.map((f) => f.value)].join("\x1f"),
      ).includes(normalize(p.search.trim()))
    )
      continue;
    result.push({
      unit_id: row.unit_id,
      id: row.id,
      company: row.company,
      branch: row.branch,
      record: row.record,
      revision_id: row.revision_id,
      page_id: row.page_id,
      page_ids: ids,
      standalone: !!row.standalone,
      title: row.title,
      issued_at: toISO(row.issued_at),
      sheet_key: row.sheet_key,
      paper_only: !!row.paper_only,
      approved: row.approved == null ? null : !!row.approved,
      revision: row.revision,
      fields,
      printCompanyId: data.printCompanyId ?? null,
      can_change:
        !row.paper_only &&
        (grant.manager || grant.department === "contracts") &&
        grant.department !== "agent",
      editable: false,
      signed,
      separate_signed: row.document_id == null && row.scan_id != null,
    });
    if (target) scans.push({ target, result: result.at(-1) });
    if (result.length === pageSize) break;
  }
  if (open) throw new AuthError(403);
  if (overview) {
    await markScanned(db,scans);
    return {items:result,scope,pageSize};
  }
  if (linked && result.length) {
    // Use strictly the visible IDs. documents independently checks contract
    // archive permissions and the scope cursor, even for linked transfers.
    const records = [...new Set(result.map((r) => r.record).filter(Boolean))];
    const [links] = await Promise.all([
      documents(
        db,
        actor,
        {
          company: p.company,
          mode: "links",
          report: p.report === true,
          scope: p.scope,
          records,
          size: pageSize,
        },
        pageSize,
      ),
      attachLastScans(db, scans),
    ]);
    return { items: result, links, pageSize };
  }
  await attachLastScans(db, scans);
  return result;
}

// Keep in sync with normalizeName, vehicleByName and selectedBrand in app-state.js.
// The agent receives resolved slots, never the archived catalog or image history.
function transferVehicle(config, data, company) {
  const name = (s) =>
    String(s ?? "")
      .replace(/[٠-٩۰-۹]/g, (digit) => String(digit.charCodeAt(0) % 16))
      .toLowerCase()
      .replace(/[أإآ]/g, "ا")
      .replace(/ة/g, "ه")
      .replace(/[\s_-]/g, "");
  const key = name(data.car);
  const prefix = /^(deepal|ديبال|ديبل|changan|شانجان|شنجان)/.exec(key)?.[0];
  const tagged = /^(deepal|ديبال|ديبل)$/.test(prefix) ? "deepal" : "changan";
  const matches = (car, value) =>
    [car.name, ...(car.aliases || [])].some((alias) => name(alias) === value);
  function find(list) {
    if (!key || !Array.isArray(list)) return;
    const exact = list.find((car) => matches(car, key));
    if (exact || !prefix || key === prefix) return exact;
    const tail = key.slice(prefix.length);
    return list.find((car) => car.brand === tagged && matches(car, tail));
  }
  const car = find(config.vehicleImageModels) ?? find(config.cars);
  let brand = data.brand;
  if (!brand || brand === "auto") {
    if (car?.brand) brand = car.brand;
    else if (/changan|شانجان|شنجان/.test(key)) brand = "changan";
    else if (/deepal|ديبال|ديبل/.test(key) || /^(s0?[57]|g318)$/.test(key)) brand = "deepal";
    else brand = "changan";
  }
  if (brand !== "changan" && brand !== "deepal") return () => "";
  const images = config.vehicleImages || {};
  const model = car?.brand === brand ? images["car:" + car.id] : null;
  return (slot) => {
    if (model && Object.hasOwn(model, slot)) return model[slot];
    if (Object.hasOwn(images[brand] || {}, slot)) return images[brand][slot];
    if (!config.imageSeparationVersion && ["receipt", "maintenance"].includes(slot)) {
      const old = slot + (brand === "deepal" ? "Deepal" : "Changan");
      return company?.imageValues?.[old] ?? config.assets?.[old] ?? "";
    }
    return "";
  };
}

function transferImages(config, data, pages, company, brand, noCompany) {
  const removed = new Set(config.deletedCompanyImageSlots);
  const companySlots = new Map(), vehicles = new Map();
  const external = data.externalBuyerCompany || data.externalSellerCompany;
  const source = (c, slot) => {
    if (removed.has(slot)) return "";
    if (slot === "letterhead") return c?.background ?? c?.imageValues?.letterhead ?? "";
    return c?.imageValues?.[slot] ?? "";
  };
  let vehicle;
  brand.background = "";
  for (const { model } of pages) {
    for (const node of model?.nodes ?? []) {
      const { binding } = node;
      if (node.type !== "image" || !binding) continue;
      // Bound images can retain an unused source from a different design.
      if (!["company", "companySlot", "vehicleSlot", "receipt", "maintenance", "customer", "documentQR"].includes(binding))
        continue;
      delete node.src;
      let slot = node.slot;
      if (binding === "company" || binding === "companySlot") {
        if (noCompany) continue;
        if (binding === "company") slot = "letterhead";
        if (typeof slot !== "string") continue;
        const legacy = /^(receipt|maintenance)(Changan|Deepal)$/.exec(slot)?.[1];
        if (!legacy) {
          if (node.id === "external-waiver-form" && external && external !== company?.id) {
            // Only the waiver uses the other party's letterhead.
            node.src = source(config.companies?.find((c) => c.id === external), slot);
            node.binding = "";
          } else if (slot === "letterhead") brand.background = source(company, slot);
          else companySlots.set(slot, source(company, slot));
          continue;
        }
        slot = legacy;
      } else if (binding === "receipt" || binding === "maintenance") slot = binding;
      else if (binding !== "vehicleSlot") continue;
      if (typeof slot === "string" && !vehicles.has(slot)) {
        vehicle ||= transferVehicle(config, data, company);
        vehicles.set(slot, vehicle(slot));
      }
    }
  }
  brand.imageValues = Object.fromEntries(companySlots);
  return vehicles.size ? Object.fromEntries(vehicles) : undefined;
}

// Only the approved shared edition is eligible for reprinting. Read its
// digest under the shared layout head, but use the printed company's assets.
async function currentEdition(db, company) {
  return db.prepare(`SELECT l.settings FROM app__companies c
    JOIN app__companies base ON base.id=CASE WHEN c.shared_brand=1
      THEN (SELECT id FROM app__companies WHERE code='bakheet' AND shared_brand=1)
      ELSE c.id END
    LEFT JOIN contract_private__layout_heads h ON h.company_id=base.id
    JOIN contract_private__print_editions e ON e.company_id=c.id
      AND e.version_key=(SELECT build FROM contract_private__print_seeds ORDER BY registered_at DESC LIMIT 1)
        ||':'||coalesce(h.revision,'0')
    JOIN contract_private__print_layouts l ON l.company_id=e.company_id AND l.digest=e.digest
    WHERE c.id=?`).bind(company).first();
}

async function openTransfer(db, row, data, fields, ids, signed, current) {
  const edition = current ? await currentEdition(db, row.company_id) : null;
  const r = await db
    .prepare(
      `SELECT r.company_snapshot,r.contract_date,l.settings
 FROM app__revisions r LEFT JOIN contract_private__print_layouts l ON ?=0 AND l.company_id=r.company_id AND l.digest=r.print_layout_digest
 WHERE r.id=? AND r.company_id=? AND r.branch_id=?`,
    )
    .bind(+!!edition, row.revision_id, row.company_id, row.branch_id)
    .first();
  const snapshot = await jsonObject(db, r?.company_snapshot);
  const config = edition
    ? { ...snapshot, ...(await jsonObject(db, edition.settings)),
        issuedOwnershipPages:snapshot.issuedOwnershipPages, issuedBookPages:snapshot.issuedBookPages }
    : { ...(await jsonObject(db, r?.settings)), ...snapshot };
  const scope = !row.revision_id
    ? row.sheet_key?.split("/")[0] || "book:0"
    : row.standalone
      ? "book:" + row.page_id
      : "contract:" + (data.templateId || data.contractType || "cash");
  const layout = config.design?.documentLayouts?.[scope] ?? config.design ?? {};
  const layoutKey = scope.replace(/^contract:/, "");
  const layouts = layout.printLayouts ?? config.design?.printLayouts;
  const sides = layouts?.[layoutKey + ":single"];
  const keys = ["id", "name", "fullName", "manager", "address", "phone"];
  const noCompany = !!(row.standalone && data.bookNoCompany);
  const company = noCompany ? null : config.companies?.find(
    (c) => c.id === (data.printCompanyId || row.company),
  );
  const brand = Object.fromEntries(keys.map((k) => [k, company?.[k] ?? null]));
  const issued =
    row.standalone && Array.isArray(config.issuedBookPages)
      ? [
          ...new Set(
            config.issuedBookPages
              .filter((p) => /^[0-9]{1,9}$/.test(p.id))
              .map((p) => Number(p.id)),
          ),
        ]
      : [];
  const codes = await db
    .prepare(
      `SELECT id,sheet_key,app_only FROM public__ownership_qr WHERE company=? AND branch_id=? AND record_key=? AND archive_removed_at IS NULL`,
    )
    .bind(row.company, row.branch_id, row.record)
    .all();
  const pages = [];
  for (const id of issued.length ? issued : ids) {
    let model =
      layout.pages?.find((p) => Number(p.id) === id) ??
      config.design?.pages?.find((p) => Number(p.id) === id);
    if (!id)
      model = layout.transferLetter ?? model ?? config.design?.transferLetter;
    if (!ids.includes(id) && (!row.standalone || model?.addedFor !== scope))
      continue;
    const stored = (
      config.issuedBookPages ?? config.issuedOwnershipPages
    )?.find((p) => Number(p.id) === id);
    const vars = { ...data, ...data.bookValues, ...stored?.values };
    if (current) {
      for (const key of ["plate","car","vin","number","model","color","organizer"]) {
        const value = savedField(data,key);
        if (value != null && !String(vars[key] ?? "").trim()) vars[key] = value;
      }
    }
    const values = Object.create(null);
    for (const [, key] of JSON.stringify(model?.nodes ?? []).matchAll(
      /\{\{([A-Za-z][A-Za-z0-9_]{0,64})\}\}/g,
    )) {
      if (
        Object.hasOwn(vars, key) &&
        ["string", "number", "boolean"].includes(typeof vars[key])
      )
        values[key] = vars[key];
    }
    const printed = data.verificationCodes?.[id]?.id || row.id;
    const code = codes.results.find(
      (c) =>
        c.id === printed &&
        (c.sheet_key?.split("/")[1] === String(id) ||
          (!id && c.sheet_key === null)),
    );
    pages.push({
      id,
      model: model ?? null,
      ...(typeof sides?.[id] === "boolean" ? {single:sides[id]} : {}),
      values,
      qr: code?.id ?? null,
      appOnly: code ? !!code.app_only : null,
    });
  }
  const vehicleImages = transferImages(config, data, pages, company, brand, noCompany);
  // Send only page positions belonging to this issued packet, never the full layout.
  const order = layouts?.[layoutKey];
  const allowedKeys = new Set(pages.map(p => p.id + ":1"));
  const printOrder = row.standalone && Array.isArray(order)
    ? order.filter(k => allowedKeys.has(k) || /^blank:[0-9a-f-]{36}$/i.test(k))
    : [];
  return {
    ...(printOrder.length ? {printOrder} : {}),
    id: row.unit_id,
    revision: row.revision_id,
    title: row.title,
    date: r?.contract_date ?? null,
    company: row.company,
    branch: row.branch,
    number: data.number == null ? null : String(data.number),
    ...(current ? {currentTemplate:!!edition} : {}),
    signed,
    standalone: !!row.standalone,
    scope,
    fields,
    pages,
    brand,
    ...(noCompany ? { bookNoCompany: true } : {}),
    ...(vehicleImages ? { vehicleImages } : {}),
  };
}
