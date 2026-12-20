import { AuthError } from "./auth.mjs";
import { branchPolicy } from "./access.mjs";
import { jsonObject, unpack } from "./data.mjs";
import { revisionData } from "./archive.mjs";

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
const toISO = (s) => s.replace(" ", "T").replace(/([+-]\d\d)$/, "$1:00");
// D1 stores UTC with a variable number of fractional digits. Use the same
// six-digit key for filtering and ordering, including ties across page breaks.
const issuedKey = `(replace(substr(t.issued_at,1,19),'T',' ') || '.' ||
  CASE WHEN substr(t.issued_at,20,1)='.'
    THEN substr(replace(rtrim(substr(t.issued_at,21),'Z'),'+00','') || '000000',1,6)
    ELSE '000000' END)`;

function beforeKey(value) {
  if (typeof value !== "string") throw new AuthError(400);
  const date = new Date(toISO(value));
  if (!Number.isFinite(date.getTime())) throw new AuthError(400);
  // Convert the Baghdad end date to UTC. Date alone loses sub-millisecond
  // precision from imported timestamps used as continuation cursors.
  const fraction = value.match(/\.(\d+)/)?.[1] ?? "";
  return (
    date.toISOString().slice(0, 23).replace("T", " ") +
    fraction.padEnd(6, "0").slice(3, 6)
  );
}

async function transferAccess(db, actor, company, agentOnly) {
  const { results } = await db
    .prepare(
      `
 SELECT c.code FROM app__companies req JOIN app__companies c ON c.id=req.id OR (c.shared_brand=1 AND req.shared_brand=1)
 JOIN app__company_memberships m ON m.company_id=req.id AND m.active=1
 WHERE req.active=1 AND req.code=? AND c.active=1 AND m.employee_id=?
 AND (CASE WHEN ? THEN m.department='agent' ELSE m.department IN ('contracts','agent','management') OR m.role='administrator' END)
 `,
    )
    .bind(company, actor, agentOnly ? 1 : 0)
    .all();
  const grants = new Map();
  for (const r of results) {
    const policies = await branchPolicy(db, actor, r.code);
    for (const [id, grant] of policies)
      if (grant.transfer && (!agentOnly || grant.department === "agent"))
        grants.set(id, grant);
  }
  return grants;
}

const query = `
 SELECT t.*,CASE WHEN ix.revision_id IS NULL THEN r.custom_fields END custom_fields,ix.fields indexed_fields,r.issued_form_id,q.details,l.fields
 FROM cf_transfer_files t
 LEFT JOIN app__revisions r ON r.id=t.revision_id AND r.company_id=t.company_id AND r.branch_id=t.branch_id
 LEFT JOIN cf_revision_index ix ON ix.revision_id=r.id AND ?=1
 LEFT JOIN public__ownership_qr q ON q.id=t.id AND t.paper_only=0
 LEFT JOIN contract_private__ownership_letter_content l ON l.id=q.id
 WHERE (t.revision_id IS NOT NULL OR t.scan_id IS NOT NULL OR NOT EXISTS (
   SELECT 1 FROM contract_private__reservations s WHERE s.client_key=t.record))
`;
async function display(db, row, data) {
  const fields = [];
  for (const value of [row.details, row.fields])
    if (value) fields.push(...JSON.parse(await unpack(db, value)));
  for (const [key, label] of Object.entries(captions)) {
    if (
      data[key] != null &&
      String(data[key]) &&
      !fields.some((f) => f.key === key)
    )
      fields.push({ key, label, value: String(data[key]) });
  }
  return fields;
}
export async function transfers(db, actor, p) {
  const branches = p.action === "ownership_branches";
  const grants = await transferAccess(db, actor, p.company, branches);
  if (branches)
    return [...new Set([...grants.values()].map((b) => b.name))].sort();
  if (!grants.size) throw new AuthError(403);
  const open = p.action === "ownership_open";
  const keys = [...grants.keys()];
  const values = [...keys];
  let sql =
    query + " AND t.branch_id IN (" + keys.map(() => "?").join(",") + ")";
  if (open) {
    sql += " AND t.company=? AND t.unit_id=?";
    values.push(p.company, p.id);
  } else {
    if (p.branch) {
      sql += " AND t.branch=?";
      values.push(p.branch);
    }
    if (p.before != null && p.before !== "") {
      const before = beforeKey(p.before);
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
    sql += ` ORDER BY ${issuedKey} DESC,t.id`;
    if (!p.search) sql += " LIMIT 25";
  }
  const rows = await db
    .prepare(sql)
    .bind(+!open, ...values)
    .all();
  const result = [];
  for (const row of rows.results) {
    const grant = grants.get(row.branch_id);
    if (!grant || grant.company !== row.company_id) continue;
    const data = row.indexed_fields
      ? JSON.parse(row.indexed_fields)
      : row.revision_id
        ? await revisionData(db, row)
        : {};
    const fields = await display(db, row, data);
    const ids = JSON.parse(row.page_ids);
    const signed = row.document_id != null || row.scan_id != null;
    if (open) return openTransfer(db, row, data, fields, ids, signed);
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
    if (result.length === 25) break;
  }
  if (open) throw new AuthError(403);
  return result;
}

async function openTransfer(db, row, data, fields, ids, signed) {
  const r = await db
    .prepare(
      `SELECT r.company_snapshot,r.contract_date,l.settings
 FROM app__revisions r LEFT JOIN contract_private__print_layouts l ON l.company_id=r.company_id AND l.digest=r.print_layout_digest
 WHERE r.id=? AND r.company_id=? AND r.branch_id=?`,
    )
    .bind(row.revision_id, row.company_id, row.branch_id)
    .first();
  const config = {
    ...(await jsonObject(db, r?.settings)),
    ...(await jsonObject(db, r?.company_snapshot)),
  };
  const scope = !row.revision_id
    ? row.sheet_key?.split("/")[0] || "book:0"
    : row.standalone
      ? "book:" + row.page_id
      : "contract:" + (data.templateId || data.contractType || "cash");
  const layout = config.design?.documentLayouts?.[scope] ?? config.design ?? {};
  const keys = [
    "id",
    "name",
    "fullName",
    "background",
    "manager",
    "address",
    "phone",
    "imageValues",
  ];
  const company = config.companies?.find(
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
    const code =
      codes.results.find((c) => c.id === data.verificationCodes?.[id]?.id) ??
      codes.results.find(
        (c) =>
          c.id === row.id &&
          (c.sheet_key?.split("/")[1] === String(id) ||
            (!id && c.sheet_key === null)),
      );
    pages.push({
      id,
      model: model ?? null,
      values,
      qr: code?.id ?? null,
      appOnly: code ? !!code.app_only : null,
    });
  }
  return {
    id: row.unit_id,
    revision: row.revision_id,
    title: row.title,
    date: r?.contract_date ?? null,
    company: row.company,
    branch: row.branch,
    number: data.number == null ? null : String(data.number),
    signed,
    standalone: !!row.standalone,
    scope,
    fields,
    pages,
    brand,
  };
}
