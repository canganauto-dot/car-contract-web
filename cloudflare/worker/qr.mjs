import { activeQR, recordScan } from "./qr-scans.mjs";
import { branchPolicy } from "./access.mjs";
import { jsonObject, unpack } from "./data.mjs";
import { revisionData } from "./archive.mjs";
import { hasValue, mergeFields, savedField } from "./transfer-values.mjs";
import BranchBrands from "../../branch-brands.js";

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
  const logo = BranchBrands.logo(profile?.imageValues?.headerLogo);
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
async function dealerFields(db, q, printed, matched) {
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
  ORDER BY v.created_at DESC,v.version DESC,v.id`,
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
  const saved = matched ?? await printedRevision(db, q, page) ?? {};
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
    if (value == null && key === "externalBuyer") value = saved.externalBuyer;
    if (value == null) value = savedField({bookValues:saved.bookValues},key);
    return { key, label, value: String(value ?? "").slice(0, 2000) };
  });
}

// Read only the revision that actually lists this code on this sheet. Old
// letters can have a different QR on every revision of the same document.
async function printedRevision(db, q, page) {
  const { results } = await db
    .prepare(
      `
  SELECT r.company_id,r.branch_id,r.issued_form_id,r.custom_fields FROM app__contracts c
  JOIN app__revisions r ON r.contract_id=c.id AND r.company_id=c.company_id AND r.branch_id=c.branch_id AND r.state='finalized'
  LEFT JOIN cf_revision_index ix ON ix.revision_id=r.id
  LEFT JOIN cf_large_revision_keys k ON k.revision_id=r.id
  WHERE c.company_id=? AND c.branch_id=? AND c.client_key=? AND c.archive_removed_at IS NULL
    AND EXISTS (SELECT 1 FROM json_each(coalesce(json_extract(ix.fields,'$.verificationCodes'),k.verification_codes,
      CASE WHEN json_valid(r.custom_fields) THEN json_extract(r.custom_fields,'$.verificationCodes') END)) ref
      WHERE ref.key=? AND ref.value->>'id'=?)
  ORDER BY r.revision_no DESC LIMIT 1
 `,
    )
    .bind(q.company_id, q.branch_id, q.record_key, page, q.id)
    .all();
  if (!results.length) return null;
  const data = await revisionData(db,results[0]);
  return data.verificationCodes?.[page]?.id === q.id ? data : null;
}

export async function verifyCode(db, id, staff = null, scan = null, agentView = false) {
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
   WHERE q.id=? AND ${activeQR}`,
    )
    .bind(id.toLowerCase())
    .first();
  if (!q) return null;
  if (q.app_only && !staff) return { locked: true };
  const policies = staff ? await branchPolicy(db, staff, q.company, agentView) : null;
  const scope = policies?.get(q.branch_id);
  const builtIn = /^(book|contract):[^/]+\/(0|12001)$/.test(q.sheet_key);
  if (
    q.app_only &&
    (!scope ||
      scope.department === "hr" ||
      !(q.ownership_letter ? scope.transfer : scope.member || (builtIn && scope.transfer)))
  )
    return null;
  const issued =
    q.custom_fields || q.issued_form_id
      ? await revisionData(db, q)
      : null;
  const page = q.sheet_key?.split("/")[1] ?? "0";
  let matched = issued?.verificationCodes?.[page]?.id === q.id ? issued : null;
  if (!matched && scope?.transfer && builtIn && !q.letter && q.current_revision_id)
    matched = await printedRevision(db, q, page);
  const transfer = q.ownership_letter || (builtIn && matched);
  if (q.app_only && !transfer && !scope.member) return null;
  const result = {
    id: q.id,
    approved: !!q.approved,
    revision: q.revision,
    fields: [],
    brand: await brand(db, matched?.printCompanyId || issued?.printCompanyId || q.company),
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
  const saved = transfer ? matched : null;
  const printed = mergeFields(q.details ? details : [], await array(db, q.letter));
  // Old codes can have an empty plate or no private letter at all. Use only
  // the matching printed page and never a different QR from the same record.
  const complete = (field) => {
    if (hasValue(field.value) || !["plate","vin","car","number","organizer"].includes(field.key)) return field;
    const value = printed.find((f) => f.key === field.key && hasValue(f.value))?.value
      ?? savedField(saved, field.key);
    return value == null ? field : { ...field, value: String(value).slice(0, 2000) };
  };
  const dealer = await dealerFields(db, q, printed, matched);
  result.fields = mergeFields(dealer ?? details).filter((f) => !hidden.has(f.key)).map(complete);
  if (
    transfer &&
    scope?.transfer &&
    (scope.manager || ["agent", "contracts", "management"].includes(scope.department))
  ) {
    const fallback = [];
    const cars = result.brand?.code === BranchBrands.cars;
    const customerTransfer = q.sheet_key?.startsWith("book:12001/");
    // Use the issuer and signatory on the printed letter, even if the company
    // profile is edited later. Do not add either field to the public selection.
    if (cars && !hidden.has("company") && !hidden.has("shortCompany")) {
      const name = ["company","shortCompany"].map(key => printed.find(f => f.key === key)?.value).find(hasValue);
      if (name && !result.fields.some(f => f.key === "company")) result.brand.printedName = name;
    }
    if (customerTransfer) {
      const previous = savedField(saved, "externalBuyer");
      if (previous != null) fallback.push({key:"externalBuyer",label:"المشتري القديم",value:String(previous).slice(0,2000)});
      const buyer = result.fields.find(f => f.key === "buyer");
      if (buyer?.label === "المشتري") buyer.label = "الزبون الجديد";
    }
    if (saved) {
      const labels = { plate:"رقم اللوحة", car:"المركبة", vin:"الشاصي", number:"العدد",
        cashTransferNote:"ملاحظة نقل الملكية", organizer:"المنظّم" };
      for (const [key,label] of Object.entries(labels)) {
        const value = savedField(saved, key);
        if (value != null && (!q.letter || key === "plate"))
          fallback.push({key,label,value:String(value).slice(0,2000)});
      }
    }
    result.staffFields = mergeFields(printed, fallback).filter(
      (f) =>
        (staffKeys.has(f.key) || (cars && f.key === "manager") || (customerTransfer && f.key === "externalBuyer")) &&
        !hidden.has(f.key) &&
        !result.fields.some((shown) => shown.key === f.key),
    ).map(complete);
  }
  return finish();
}
