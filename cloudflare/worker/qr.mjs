import { recordScan } from "./qr-scans.mjs";
import { branchPolicy } from "./access.mjs";
import { jsonObject, unpack } from "./data.mjs";
import { revisionData } from "./archive.mjs";

const staffKeys = new Set([
  "number",
  "buyer",
  "car",
  "plate",
  "vin",
  "cashTransferNote",
  "organizer",
]);
const array = async (db, text, fallback = []) =>
  text == null ? fallback : JSON.parse(await unpack(db, text));
async function brand(db, code) {
  const co = await db
    .prepare(
      "SELECT code,name,brand_profile FROM app__companies WHERE code=? AND active=1",
    )
    .bind(code)
    .first();
  if (!co) return null;
  const profile = await jsonObject(db, co.brand_profile);
  const logo = profile?.imageValues?.headerLogo;
  const result = { code, name: co.name };
  if (logo != null)
    result.logo =
      /^(assets\/media\/[a-f0-9]{64}\.(?:png|jpe?g|webp|gif)$|data:image\/(png|jpeg|webp|gif);base64,)/.test(
        logo,
      )
        ? logo
        : "";
  return result;
}
const dealerPage = (p) =>
  /نقل\s+(ال)?ملكية.*(تجار|تاجر)/.test(
    String(p?.name ?? "").replace(/[ـً-ٟ]/g, ""),
  );
async function dealerFields(db, q, printed) {
  const page = q.sheet_key?.match(/^book:(\d{1,9})\/\1$/)?.[1];
  if (
    !q.ownership_letter ||
    !q.branch_id ||
    !q.record_key ||
    q.record_key.startsWith("qr-letter-") ||
    !page ||
    !q.letter
  )
    return null;
  const versions = await db
    .prepare(
      `
  SELECT v.id,v.created_at,v.layout FROM app__template_versions v
  JOIN app__templates t ON t.id=v.template_id AND t.template_key=?
  JOIN app__companies c ON c.id=t.company_id
  WHERE c.id=? OR (c.shared_brand=1 AND ?=1)
  ORDER BY v.created_at DESC,v.id`,
    )
    .bind("book:" + page, q.company_id, q.shared_brand)
    .all();
  const current = versions.results[0],
    prior = versions.results.find((r) => r.created_at <= q.issued_at);
  if (!current || !prior) return null;
  const latest = await jsonObject(db, current.layout);
  const original =
    prior.id === current.id ? latest : await jsonObject(db, prior.layout);
  const now = latest.pages?.find((p) => p.id === Number(page)),
    then = original.pages?.find((p) => p.id === Number(page));
  if (
    !dealerPage(now) ||
    !dealerPage(then) ||
    now.qrRemoved === true ||
    (now.sheetCode ?? "sheet-" + page) !== (then.sheetCode ?? "sheet-" + page)
  )
    return null;
  const nodes = now.nodes?.filter((n) => n.binding === "documentQR") ?? [];
  const node = nodes.find((n) => Array.isArray(n.qrFields)) ?? nodes[0];
  const chosen = now.qrFields ?? node?.qrFields;
  if (!node || !Array.isArray(chosen)) return null;
  const keys = [...new Set(["externalBuyer", "buyer", ...chosen])].filter(
    (k) => typeof k === "string" && /^[A-Za-z][A-Za-z0-9_]{0,64}$/.test(k),
  );
  if (keys.length > 24 || chosen.length > 24) return [];
  let saved = {};
  const { results } = await db
    .prepare(
      `
  SELECT r.company_id,r.branch_id,r.issued_form_id,r.custom_fields FROM app__contracts c
  JOIN app__revisions r ON r.contract_id=c.id AND r.company_id=c.company_id AND r.branch_id=c.branch_id AND r.state='finalized'
  WHERE c.company_id=? AND c.branch_id=? AND c.client_key=? AND c.archive_removed_at IS NULL ORDER BY r.revision_no DESC
 `,
    )
    .bind(q.company_id, q.branch_id, q.record_key)
    .all();
  for (const revision of results) {
    const data = await revisionData(db, revision);
    if (data.verificationCodes?.[page]?.id === q.id) {
      saved = data;
      break;
    }
  }
  return keys.map((key) => {
    const field = printed.find((item) => item.key === key);
    const label =
      key === "externalBuyer"
        ? "التاجر"
        : key === "buyer"
          ? "المشتري"
          : field?.label ||
            String(latest.variableLabels?.[key] ?? "").slice(0, 80) ||
            key;
    let value = field?.value;
    if (
      value == null &&
      key === "externalBuyer" &&
      typeof saved.externalBuyer === "string"
    )
      value = saved.externalBuyer;
    if (
      value == null &&
      ["string", "number", "boolean"].includes(typeof saved.bookValues?.[key])
    )
      value = saved.bookValues[key];
    return { key, label, value: String(value ?? "").slice(0, 2000) };
  });
}

export async function verifyCode(db, id, staff = null, scan = null) {
  if (
    typeof id !== "string" ||
    !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)
  )
    return null;
  const q = await db
    .prepare(
      `
   SELECT q.*,co.id AS company_id,co.shared_brand,l.fields AS letter,c.current_revision_id,r.custom_fields,r.issued_form_id
   FROM public__ownership_qr q JOIN app__companies co ON co.code=q.company AND co.active=1
   LEFT JOIN contract_private__ownership_letter_content l ON l.id=q.id
   LEFT JOIN app__contracts c ON c.client_key=q.record_key AND c.branch_id=q.branch_id AND c.company_id=co.id
   LEFT JOIN app__revisions r ON r.id=c.current_revision_id AND r.company_id=co.id AND r.branch_id=q.branch_id
   WHERE q.id=? AND q.archive_removed_at IS NULL AND c.archive_removed_at IS NULL`,
    )
    .bind(id.toLowerCase())
    .first();
  if (!q) return null;
  if (q.app_only && !staff) return { locked: true };
  const policies = staff ? await branchPolicy(db, staff, q.company) : null;
  const scope = policies?.get(q.branch_id);
  if (
    q.app_only &&
    (!scope ||
      scope.department === "hr" ||
      !(q.ownership_letter ? scope.transfer : scope.member))
  )
    return null;
  const code =
    q.custom_fields || q.issued_form_id
      ? (await revisionData(db, q)).printCompanyId
      : null;
  const result = {
    id: q.id,
    approved: !!q.approved,
    revision: q.revision,
    fields: [],
    brand: await brand(db, code || q.company),
  };
  const finish = async () => {
    // A public code may also be scanned by an employee from another branch.
    // Log their read within this company without granting any archive access.
    if (scan && staff && policies?.size) await recordScan(db, staff, scan, q);
    return result;
  };
  if (!q.approved) return finish();
  const hidden = new Set(await array(db, q.hidden_keys));
  const details = await array(db, q.details, [
    { key: "buyer", label: "المشتري", value: q.buyer },
    { key: "vin", label: "الشاصي", value: q.vin },
  ]);
  const printed = [
    ...(q.details ? details : []),
    ...(await array(db, q.letter)),
  ];
  const dealer = await dealerFields(db, q, printed);
  result.fields = (dealer ?? details).filter((f) => !hidden.has(f.key));
  if (
    q.ownership_letter &&
    scope?.transfer &&
    ["agent", "contracts", "management"].includes(scope.department)
  ) {
    result.staffFields = (q.letter ? printed : []).filter(
      (f) =>
        staffKeys.has(f.key) &&
        !hidden.has(f.key) &&
        !result.fields.some((shown) => shown.key === f.key),
    );
  }
  return finish();
}
