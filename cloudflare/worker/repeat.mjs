import { canWriteBrand, branchPolicy, canIssue } from "./access.mjs";
import { AuthError } from "./auth.mjs";
import { Conflict } from "./management.mjs";
import { numberRange, planClaim } from "./numbers.mjs";
import { atomic, expect } from "./transaction.mjs";
import { revisionData } from "./archive.mjs";
import { jsonObject, sha256 } from "./data.mjs";
import { timestampUTC, same } from "./workspace.mjs";
const deny = () => {
  throw new AuthError(403);
};
const stmt = (db, q, ...args) => db.prepare(q).bind(...args);
const text = JSON.stringify;
export function terms(d) {
  const get = (k) =>
    String(d[k] ?? "")
      .trim()
      .replace(/[٠-٩۰-۹]/g, (c) => String(c.charCodeAt(0) % 16));
  const car = (vin, ...keys) => get(vin).toUpperCase() || keys.map(get);
  const price = get("total").replace(/[\s,،٬]/g, "");
  const ext = d.contractType === "external";
  const result = {
    buyer: (ext && get("externalBuyer")) || get("buyer"),
    identity: (ext && get("externalBuyerId")) || get("buyerId"),
    vehicle: car("vin", "car", "model", "color", "plate"),
    price: /^(\d+|\d{1,3}(\.\d{3})+)$/.test(price)
      ? price.replaceAll(".", "").replace(/^0+/, "") || "0"
      : price,
  };
  if (ext && get("externalBuyerCompany"))
    result.buyerCompany = get("externalBuyerCompany");
  if (d.contractType === "exchange") {
    result.exchangeVehicle = car(
      "oldVin",
      "oldCar",
      "oldModel",
      "oldColor",
      "oldPlate",
    );
    result.exchangePayer = get("exchangePayer") || "1";
  }
  return result;
}
function hold(message) {
  const error = new Conflict();
  error.message = message;
  throw error;
}
async function formScope(db, id, company, form) {
  const row = await stmt(
    db,
    `SELECT f.*,co.code brand FROM contract_private__sales_forms f JOIN app__companies co ON co.id=f.company_id
 WHERE f.id=? AND f.published IS NOT NULL AND f.approved IS NOT NULL AND f.removed_at IS NULL AND f.rejected_at IS NULL`,
    form,
  ).first();
  if (!row) hold("يتطلب إصدار هذا العقد فورمة منشورة ومعتمدة.");
  const g = (await branchPolicy(db, id, row.brand)).get(row.branch_id);
  if (
    !g?.contracts ||
    ![...(await branchPolicy(db, id, company)).values()].some(
      (v) => v.contracts && v.workspace === g.workspace && v.code === g.code,
    )
  )
    deny();
  return [row, g];
}
const active = (db, f) =>
  expect(
    db,
    "EXISTS(SELECT 1 FROM contract_private__sales_forms WHERE id=? AND version=? AND approved=? AND removed_at IS NULL AND rejected_at IS NULL)",
    f.id,
    f.version,
    f.approved,
  );
export async function checkRepeat(db, g, id, r, data, jobs = null) {
  if (!data || typeof data !== "object") deny();
  const row = await stmt(
    db,
    "SELECT * FROM contract_private__repeat_contracts WHERE client_key=?",
    r.client_key,
  ).first();
  if (!row) deny();
  const [form, scope] = await formScope(db, id, g.brand, row.form_id);
  if (scope.code !== g.code || g.workspace !== scope.workspace) deny();
  const deal = terms(data);
  if (
    row.approved_at === form.approved &&
    row.approved_terms &&
    same(await jsonObject(db, row.approved_terms), deal)
  ) {
    if (jobs)
      jobs.push(
        active(db, form),
        expect(
          db,
          "EXISTS(SELECT 1 FROM contract_private__repeat_contracts WHERE client_key=? AND approved_at=? AND approved_terms=?)",
          row.client_key,
          row.approved_at,
          row.approved_terms,
        ),
      );
    return;
  }
  if (jobs) hold("تغيّرت بيانات الصفقة. يجب اعتمادها قبل الإصدار.");
  await atomic(db, [
    active(db, form),
    stmt(
      db,
      `UPDATE contract_private__repeat_contracts SET pending_terms=? WHERE client_key=? AND form_id=? AND EXISTS(
 SELECT 1 FROM contract_private__workspace_records w WHERE w.client_key=? AND (w.draft IS NULL OR w.draft_owner=?))`,
      text(deal),
      row.client_key,
      form.id,
      row.client_key,
      id,
    ),
    expect(db, "changes()=1"),
  ]);
  hold(
    "أُرسلت بيانات الصفقة الجديدة للاعتماد. يمكن لمدير الفرع مراجعتها من العقود المرتبطة بالفورمة.",
  );
}
export async function repeat(db, id, p) {
  const [form, g] = await formScope(db, id, p.company, p.id);
  const links = (
    await stmt(
      db,
      `SELECT a.client_key,a.branch_id,a.label,co.code brand,c.current_revision_id,c.kind,w.draft_owner,w.draft IS NOT NULL draft,w.version,
  CASE WHEN typeof(w.draft)='text' THEN json_object('contractType',w.draft->>'$.contractType','templateId',w.draft->>'$.templateId','standaloneBook',w.draft->>'$.standaloneBook') ELSE w.draft END AS draft_type,
  l.form_id,l.pending_terms,l.approved_at,l.approved_terms,r.company_id,r.custom_fields,r.issued_form_id
  FROM contract_private__reservations a JOIN contract_private__workspace_records w USING(client_key) JOIN app__companies co ON co.id=a.company_id
  LEFT JOIN contract_private__repeat_contracts l USING(client_key) LEFT JOIN app__contracts c USING(client_key)
  LEFT JOIN app__revisions r ON r.id=c.current_revision_id AND r.state='finalized'
  WHERE (a.client_key=? OR l.form_id=?) AND c.archive_removed_at IS NULL AND c.voided_at IS NULL ORDER BY a.ordinal % ${numberRange},a.ordinal`,
      form.contract_key,
      form.id,
    ).all()
  ).results;
  const results = [],
    cache = new Map();
  let selected;
  for (const row of links) {
    if (!cache.has(row.brand))
      cache.set(row.brand, await branchPolicy(db, id, row.brand));
    const entry = cache.get(row.brand).get(row.branch_id);
    if (
      !entry?.contracts ||
      entry.workspace !== g.workspace ||
      entry.code !== g.code
    )
      continue;
    const revision = entry.archive ? row.current_revision_id : null;
    const mine = !!row.draft && row.draft_owner === id && await canIssue(db,entry,await jsonObject(db,row.draft_type));
    const pending =
      g.manager && row.draft && row.pending_terms
        ? await jsonObject(db, row.pending_terms)
        : null;
    if (revision || mine || pending)
      results.push({
        record: row.client_key,
        number: row.label,
        company: row.brand,
        revision,
        mine,
        pending,
      });
    if (row.client_key === p.record) selected = { ...row, revision, pending };
  }
  if (p.action === "repeat_list") return results;
  if (!selected) deny();
  const audit = (key, details) =>
    stmt(
      db,
      `INSERT INTO app__audit_events(company_id,branch_id,actor_id,action,entity_type,entity_id,detail,occurred_at) VALUES(?,?,?,?,'reservations',?,?,?)`,
      g.company,
      g.branch,
      id,
      p.action,
      key,
      text({ form: form.id, ...details }),
      timestampUTC(),
    );
  if (p.action === "repeat_approve") {
    if (!g.manager || selected.form_id !== form.id) deny();
    if (!selected.pending || !same(selected.pending, p.terms))
      throw new Conflict();
    await atomic(db, [
      active(db, form),
      stmt(
        db,
        `UPDATE contract_private__repeat_contracts SET approved_at=?,approved_terms=pending_terms,pending_terms=NULL WHERE client_key=? AND pending_terms=? AND EXISTS(
    SELECT 1 FROM contract_private__workspace_records w WHERE w.client_key=? AND w.version=? AND w.draft IS NOT NULL)`,
        form.approved,
        p.record,
        selected.pending_terms,
        p.record,
        selected.version,
      ),
      expect(db, "changes()=1"),
      audit(p.record, { terms: p.terms }),
    ]);
    return true;
  }
  if (
    !selected.revision ||
    p.revision !== selected.revision ||
    selected.kind === "letter" ||
    !g.writing
  )
    deny();
  if (typeof p.request !== "string" || !/^[a-f0-9-]{36}$/i.test(p.request))
    throw new AuthError(400);
  const key = await sha256(
    new TextEncoder().encode(text([id, form.id, p.revision, p.request])),
  );
  const record =
    "contract-" +
    key
      .slice(0, 32)
      .replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, "$1-$2-$3-$4-$5");
  const data = await revisionData(db, selected);
  const printCompanyId = p.printCompanyId || data.printCompanyId || selected.brand;
  if (!canWriteBrand(g, { ...data, printCompanyId })) deny();
  if (!(await canIssue(db, g, data))) deny();
  const deal = terms(data);
  const automatic =
    (same(terms(await jsonObject(db, form.data)), deal) &&
      (deal.buyer || deal.buyerCompany) &&
      /^\d+$/.test(deal.price) &&
      !same(deal.vehicle, ["", "", "", ""]) &&
      !same(deal.exchangeVehicle, ["", "", "", ""])) ||
    (selected.approved_terms &&
      selected.approved_at === form.approved &&
      same(await jsonObject(db, selected.approved_terms), deal));
  for (const key of [
    "signedFile",
    "verificationCodes",
    "pendingQr",
    "transferExcluded",
    "updatedAt",
    "numberRequest",
    "rewriteRevision",
    "manualContractDate",
    "manualContractTime",
    "numberUnconfirmed",
    "offlineNumber",
  ])
    delete data[key];
  for (let attempt = 0; attempt < 3; attempt++) {
    if (
      await stmt(
        db,
        "SELECT 1 FROM contract_private__repeat_contracts WHERE client_key=? AND form_id=?",
        record,
        p.id,
      ).first()
    )
      return record;
    const claim = await planClaim(db, id, g, record);
    Object.assign(data, {
      recordId: record,
      repeatFormId: form.id,
      printCompanyId,
      number: claim.number,
      numberYear: claim.numberYear,
      numberBranch: g.name,
      companyId: form.brand,
      initialCompanyId: form.brand,
    });
    try {
      await atomic(db, [
        active(db, form),
        expect(
          db,
          "EXISTS(SELECT 1 FROM app__contracts WHERE client_key=? AND current_revision_id=? AND archive_removed_at IS NULL)",
          p.record,
          p.revision,
        ),
        ...claim.statements,
        stmt(
          db,
          `INSERT INTO contract_private__repeat_contracts(client_key,form_id,source_revision,approved_terms,approved_at) VALUES(?,?,?,?,?)`,
          record,
          p.id,
          p.revision,
          automatic ? text(deal) : null,
          form.approved,
        ),
        stmt(
          db,
          "INSERT INTO contract_private__workspace_records(client_key,draft,draft_owner,version,modified) VALUES(?,?,?,1,?)",
          record,
          text(data),
          id,
          timestampUTC(),
        ),
        audit(record, { sourceRevision: p.revision }),
      ]);
      return record;
    } catch (e) {
      if (!(e instanceof Conflict) || attempt === 2) throw e;
    }
  }
}
