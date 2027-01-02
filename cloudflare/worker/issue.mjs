import { checkRepeat } from "./repeat.mjs";
import { numberRange } from "./numbers.mjs";
import { checkNomination } from "./banks.mjs";
import {
  activeContractData,
  projection,
  paymentConflict,
} from "../../supabase/functions/contract-access/finance.ts";
import { canWriteBrand, branchPolicy, canIssue, readWithBranch } from "./access.mjs";
import { AuthError } from "./auth.mjs";
import { branchSellers, Conflict } from "./management.mjs";
import { hasDepartmentSQL } from "./departments.mjs";
import { atomic, expect } from "./transaction.mjs";
import { indexFields, revisionData } from "./archive.mjs";
import { savePrevious } from "./trash.mjs";
import { formFields } from "./form-fields.mjs";
import {
  agencyMutation,
  changeRow,
  historyRow,
  keepFormDetails,
  markCorrected,
  pushEvents,
  sameEditorForm,
  sealSource,
} from "./form-changes.mjs";
import { jsonObject, sha256 } from "./data.mjs";
import { timestampUTC, same } from "./workspace.mjs";
import {
  asBlob,
  documentLayout,
  hashBytes,
  hex,
  pinLayout,
  packText,
} from "./print-layout.mjs";
import { qrOnIssue } from "./qr-write.mjs";
const stmt = (db, sql, ...args) => db.prepare(sql).bind(...args);
const uuid = () => crypto.randomUUID(),
  text = JSON.stringify;
const uuidExpr =
  "lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-8'||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6)))";
const deny = () => {
  throw new AuthError(403);
};
const invalid = (message) => {
  const e = new AuthError(400);
  if (message) e.message = message;
  throw e;
};
const conflict = () => {
  throw new Conflict();
};
const dateOK = (x) =>
  typeof x === "string" &&
  /^\d{4}-\d\d-\d\d$/.test(x) &&
  Number.isFinite(Date.parse(x)) &&
  new Date(x).toISOString().slice(0, 10) === x;
const stable = (x) =>
  Array.isArray(x)
    ? "[" + x.map(stable).join(",") + "]"
    : x && typeof x === "object"
      ? "{" +
        Object.keys(x)
          .sort()
          .map((k) => text(k) + ":" + stable(x[k]))
          .join(",") +
        "}"
      : text(x);
const hash = (x) => sha256(new TextEncoder().encode(x));

const ticketSql = `SELECT a.*,w.version,w.draft,w.draft_owner,w.draft_removed_at,c.id doc,c.current_revision_id,c.kind,c.archive_removed_at,c.voided_at,r.custom_fields,${documentLayout} AS print_layout_digest,r.company_snapshot,r.issued_form_id,r.revision_no,r.finalized_at,
 rep.form_id,rep.approved_terms,rep.pending_terms
 FROM contract_private__reservations a LEFT JOIN contract_private__workspace_records w ON w.client_key=a.client_key
 LEFT JOIN app__contracts c ON c.client_key=a.client_key LEFT JOIN app__revisions r ON r.id=c.current_revision_id
 LEFT JOIN contract_private__repeat_contracts rep ON rep.client_key=a.client_key WHERE a.client_key=?`;
const changed = (db) => expect(db, "changes()=1");
function publishedSeller(sale) {
  if (!sale?.published || sale.removed_at || sale.rejected_at) return null;
  // Older sales forms used their author, before a separate seller ID existed.
  return sale.data.formSellerId ||
    (sale.author_sales && sale.data.contractType !== "external" ? sale.author : null);
}
// Resolve the link once, before validating the seller or comparing revisions.
// Its version guard also protects the sale from a concurrent reassignment.
async function linkedForm(db, g, id, p, r, jobs) {
  const sale = await stmt(
    db,
    `SELECT f.*,co.code brand,e.display_name employee,${hasDepartmentSQL("ms","sales")} AS author_sales
   FROM contract_private__sales_forms f
   JOIN app__companies co ON co.id=f.company_id LEFT JOIN app__employees e ON e.id=f.author
   LEFT JOIN app__company_memberships ms ON ms.employee_id=f.author AND ms.company_id=f.company_id WHERE f.id=?
   OR (? IS NULL AND f.contract_key=?) LIMIT 1`,
    r.form_id,
    r.form_id,
    p.record,
  ).first();
  let scope = g;
  if (sale) {
    scope = (await branchPolicy(db, id, sale.brand)).get(sale.branch_id);
    if (
      !scope?.member ||
      scope.workspace !== g.workspace ||
      scope.code !== g.code
    ) {
      return { sale: null, scope: null };
    }
    jobs.push(
      expect(
        db,
        "EXISTS(SELECT 1 FROM contract_private__sales_forms WHERE id=? AND version=? AND contract_key IS ?)",
        sale.id,
        sale.version,
        sale.contract_key,
      ),
    );
    sale.data = await jsonObject(db, sale.data);
  } else if (r.form_id) deny();
  return { sale, scope };
}
async function formPlan(db, { sale, scope }, id, p, r, now, jobs, out, confirm, revision) {
  const data = p.data;
  if (!scope) {
    if (confirm) out.formPublicationHeld = true;
    return null;
  }
  if (sale) {
    if (
      sale.removed_at ||
      sale.rejected_at ||
      (sale.first_release && !sale.published)
    ) {
      if (confirm) out.formPublicationHeld = true;
      return sale.removed_at ? null : sale;
    }
    if (sale.published) {
      if (!confirm) return sale;
      if (!scope.writing || !scope.contracts) {
        out.formPublicationHeld = true;
        return sale;
      }
    } else if (!confirm || !sale.editor_origin || r.form_id) {
      if (confirm) out.formPublicationHeld = true;
      return sale;
    }
  }
  const correcting = !!sale?.published;
  const clean = formFields(data, false);
  keepFormDetails(clean, sale, data);
  clean.companyId = sale?.brand ?? p.company;
  // A linked form can be stored under a different shared company.
  if (clean.companyId !== p.company && !clean.printCompanyId) clean.printCompanyId = p.company;
  if (clean.contractType === "external") clean.buyer = "";
  else {
    clean.externalBuyer = "";
    clean.externalSeller = "";
  }
  // Only the original contract owns the publication. A repeat retains its
  // separate approval and the existing agency receipt workflow.
  if (correcting && (r.form_id || sale.contract_key !== p.record || sameEditorForm(sale.data, clean))) {
    out.formPublished = true;
    if (p.printRequest && (data.agencyChoice != null || data.formFees != null))
      jobs.push(...(await agencyMutation(db, scope, { ...sale, data }, now, revision)));
    return sale;
  }
  if (
    confirm &&
    ![clean.buyer, clean.externalBuyer, clean.externalSeller].some((x) =>
      String(x ?? "").trim(),
    )
  )
    invalid("أدخل اسم الزبون.");
  if (confirm && paymentConflict({ ...clean, standaloneBook: false }))
    invalid();
  if (
    sale?.data?.formSellerId &&
    sale.data.formSellerId !== clean.formSellerId &&
    !scope.admin
  )
    deny();
  const row = correcting ? { ...sale } : {
    ...(sale ?? {}),
    id: sale?.id ?? uuid(),
    company_id: scope.company,
    branch_id: scope.branch,
    author: sale?.author ?? id,
    author_label: data.formSellerName || sale?.author_label || (
      await stmt(
        db,
        "SELECT display_name FROM app__employees WHERE id=? AND active",
        id,
      ).first()
    ).display_name,
    contract_key: p.record,
    editor_origin: 1,
    created_at: sale?.created_at ?? now,
    published: confirm ? now : null,
    first_release: confirm ? now : null,
  };
  row.data = clean;
  row.version = (sale?.version ?? 0) + 1;
  row.changed = now;
  if (correcting) markCorrected(row, now);
  if (sale) jobs.push(sealSource(db, sale));
  jobs.push(changeRow(db, row, sale), changed(db));
  if (correcting)
    jobs.push(historyRow(db, { ...sale, branch: scope.name }, "form_correct", id, now));
  if (!sale) out.formSaved = true;
  if (confirm) {
    jobs.push(
      pushEvents(db, row, correcting ? "updated" : "published", now, id),
      ...(await agencyMutation(
        db,
        scope,
        row,
        now,
        p.printRequest ? revision : null,
      )),
      stmt(
        db,
        `INSERT INTO app__audit_events(company_id,branch_id,actor_id,action,entity_type,entity_id,occurred_at,detail) VALUES(?,?,?,?,'sales_forms',?,?,?)`,
        scope.company,
        scope.branch,
        id,
        correcting ? "form_correct" : "form_publish",
        row.id,
        now,
        text({ record: p.record, version: row.version }),
      ),
    );
    out.formPublished = true;
    if (correcting) out.formUpdatedNow = true;
    else out.formPublishedNow = true;
  }
  return row;
}
async function storeInput(db, g, data, sale, jobs) {
  const key = uuid();
  let liveForm = null,
    fields = data,
    omitted = [];
  if (sale) {
    const keep = Object.fromEntries(
      Object.entries(data).filter(
        ([k, v]) => !Object.hasOwn(sale.data, k) || !same(sale.data[k], v),
      ),
    );
    if (Object.keys(keep).length < Object.keys(data).length) {
      fields = keep;
      omitted = Object.keys(sale.data).filter((k) => !Object.hasOwn(data, k));
      // Resolve the source inside the batch, after a correction has sealed
      // the old one. The delta above is relative to the new live data.
      liveForm = sale.id;
      jobs.push(
        stmt(
          db,
          "INSERT INTO contract_private__form_sources(id,live_form) VALUES(?,?) ON CONFLICT(live_form) DO NOTHING",
          uuid(),
          liveForm,
        ),
      );
    }
  }
  jobs.push(
    stmt(
      db,
      `INSERT INTO contract_private__issued_forms(id,company_id,branch_id,source_id,omitted,fields,created_xid)
       VALUES(?,?,?,(SELECT id FROM contract_private__form_sources WHERE live_form=?),?,?,?)`,
      key,
      g.company,
      g.branch,
      liveForm,
      text(omitted),
      await packText(db, text(fields), jobs),
      key,
    ),
  );
  return key;
}
function project(d) {
  let projected;
  try {
    projected = projection(d);
  } catch (e) {
    invalid(e.message);
  }
  const f = projected.finance;
  if (f) {
    const scheduled=f.rows.reduce((total, x) => total + x.amount, 0);
    const excess=f.installmentReview?.excess ?? 0;
    if (
      f.total <= 0 ||
      !Number.isSafeInteger(f.total) ||
      f.rows.length > 1200 ||
      f.rows.some(
        (x) =>
          !Number.isSafeInteger(x.amount) || x.amount <= 0 || !dateOK(x.date),
      ) ||
      (f.mode === "installment" ? scheduled !== f.total + excess : scheduled > f.total) ||
      (f.deposit > 0 && f.depositDate !== (d.depositDate || d.contractDate))
    )
      invalid("راجع المبالغ وتواريخ الدفعات والأقساط.");
  }
  return projected;
}
function schedule(db, g, key, d, model) {
  const f = model.finance;
  const jobs = [];
  for (const p of model.parties)
    jobs.push(
      stmt(
        db,
        `INSERT INTO app__revision_parties(id,company_id,branch_id,revision_id,role,full_name,phone,identity_number,address)
 VALUES(?,?,?,?,?,?,?,?,?)`,
        uuid(),
        g.company,
        g.branch,
        key,
        p.role,
        p.name,
        p.phone ?? null,
        p.identity ?? null,
        p.address ?? null,
      ),
    );
  for (const car of model.vehicles)
    jobs.push(
      stmt(
        db,
        `INSERT INTO app__revision_vehicles(id,company_id,branch_id,revision_id,role,vin,model_name,color,plate)
 VALUES(?,?,?,?,?,?,?,?,?)`,
        uuid(),
        g.company,
        g.branch,
        key,
        car.role,
        car.vin ?? null,
        car.car ?? null,
        car.color ?? null,
        car.plate ?? null,
      ),
    );
  if (f) {
    jobs.push(
      stmt(
        db,
        `INSERT INTO app__revision_finance(revision_id,company_id,branch_id,mode,currency,total,initial_amount,initial_date,installment_count,installment_amount,first_due_date,
     interval_months,phase_count,phase_amount,cash_split,balance_due_date,exchange_payer,payment_note)
     VALUES(?,?,?,?,'IQD',?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        key,
        g.company,
        g.branch,
        f.mode,
        f.total,
        f.deposit,
        f.depositDate || null,
        f.count,
        f.payment,
        d.firstDate || null,
        f.interval,
        f.earlyCount,
        f.earlyPayment,
        +f.split,
        d.cashDueDate || null,
        d.exchangePayer ?? null,
        d.exchangePaymentNote ?? "",
      ),
    );
    jobs.push(
      stmt(
        db,
        `INSERT INTO app__payment_schedule(id,company_id,branch_id,revision_id,ordinal,kind,label,amount,due_date)
     SELECT ${uuidExpr},?,?,?,CAST(j.key AS INTEGER)+1,j.value->>'$.kind',j.value->>'$.label',j.value->>'$.amount',j.value->>'$.date' FROM json_each(?) j`,
        g.company,
        g.branch,
        key,
        text(f.rows),
      ),
    );
  }
  return jobs;
}
function transferPages(db, revision, d, config) {
  const pages = new Map();
  const add = (key, title) => {
    if (/^\d{1,9}$/.test(String(key)) && typeof title === "string")
      pages.set(Number(key), title.slice(0, 160));
  };
  if (
    ["0", "12001"].includes(String(d.standaloneBook)) ||
    /نقل\s+(ال)?ملكية/.test(d.bookTitle)
  )
    add(d.standaloneBook, d.bookTitle || "نقل ملكية");
  if (Array.isArray(config.issuedOwnershipPages))
    for (const p of config.issuedOwnershipPages) add(p.id, p.name);
  return [...pages].map(([key, title]) =>
    stmt(
      db,
      "INSERT INTO contract_private__transfer_prints(revision_id,page_id,title,entry_id) VALUES(?,?,?,?)",
      revision,
      key,
      title,
      uuid(),
    ),
  );
}
async function template(db, company, id, kind, jobs) {
  const t = await stmt(
    db,
    `SELECT t.id,v.id ver FROM app__templates t LEFT JOIN app__template_versions v ON v.template_id=t.id WHERE t.company_id=? AND t.template_key=? AND t.kind=? ORDER BY v.version DESC LIMIT 1`,
    company,
    "issued:" + kind,
    kind,
  ).first();
  if (t?.ver) return t.ver;
  const key = t?.id ?? uuid(),
    ver = uuid();
  if (!t)
    jobs.push(
      stmt(
        db,
        "INSERT INTO app__templates(id,company_id,template_key,name,kind) VALUES(?,?,?,?,?)",
        key,
        company,
        "issued:" + kind,
        kind,
        kind,
      ),
    );
  jobs.push(
    stmt(
      db,
      `INSERT INTO app__template_versions(id,company_id,template_id,version,layout,field_schema,renderer_version,content_sha256,created_by,created_at)
 VALUES(?,?,?,1,'{}','{}','workspace-v1',?,?,?)`,
      ver,
      company,
      key,
      await hash("{}"),
      id,
      timestampUTC(),
    ),
  );
  return ver;
}

async function perform(db, id, p) {
  const now = timestampUTC(),
    jobs = [],
    out = {};
  const [r, g] = await readWithBranch(
    db,
    id,
    p.company,
    stmt(db, ticketSql, p.record),
  );
  if (!g?.contracts || !g.writing || r.company_id !== g.company) deny();
  if (
    r.archive_removed_at ||
    r.voided_at ||
    (!r.current_revision_id && r.draft_removed_at)
  )
    conflict();
  const old = r.current_revision_id ? await revisionData(db, r) : null;
  if (old && !(await canIssue(db, g, {contractType:r.kind,...old}))) deny();
  if (
    old
      ? !g.archive || !(g.manager || g.department === "contracts")
      : r.assigned_by !== id
  )
    deny();
  // Cached clients still send this event when the native print dialog closes.
  // A reprint (including a cancelled one) must never publish or alter a form.
  if (p.action === "confirm_archive_print") {
    if (!old || p.revision !== r.current_revision_id || r.kind === "letter")
      conflict();
    return { revision: r.current_revision_id, alreadyArchived: true };
  }
  const data = { ...activeContractData(p.data) };
  if (!canWriteBrand(g, data) || !(await canIssue(db, g, data))) deny();
  if (r.draft && r.draft_owner === id) {
    const previous = await jsonObject(db,r.draft);
    if (Object.keys(previous).length && !(await canIssue(db,g,previous))) deny();
  }
  const book = !["", "false"].includes(String(data.standaloneBook ?? "")),
    kind = book ? "letter" : data.contractType;
  if (r.kind && r.kind !== kind) conflict();
  if (
    !r.label ||
    data.recordId !== p.record ||
    data.companyId !== p.company ||
    data.numberBranch !== r.branch_name ||
    String(data.number) !== r.label
  )
    conflict();
  if (
    !dateOK(data.contractDate) ||
    (data.contractTime &&
      !/^(?:[01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(data.contractTime))
  )
    invalid("تحقق من تاريخ المستند ووقته.");
  if (
    data.printCompanyId &&
    data.printCompanyId !== p.company &&
    !(await stmt(
      db,
      `SELECT 1 FROM app__companies c JOIN app__companies b ON c.shared_brand AND b.shared_brand AND b.active WHERE c.id=? AND b.code=?`,
      g.company,
      data.printCompanyId,
    ).first())
  )
    invalid();
  const confirm = !book && p.confirmedPrint === true;
  const request = book || confirm ? p.printRequest : null;
  const confirmed = !!request && confirm;
  const rawHash = request ? await hashBytes(stable(data)) : null;
  if (request) {
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(request))
      invalid();
    const receipt = await stmt(
      db,
      "SELECT * FROM contract_private__print_confirmations WHERE request_id=?",
      request,
    ).first();
    if (receipt) {
      if (
        receipt.actor !== id ||
        receipt.record !== p.record ||
        hex(asBlob(receipt.data_hash)) !== hex(rawHash)
      )
        conflict();
      const answer = await jsonObject(db, receipt.result);
      delete answer.formPublishedNow;
      delete answer.formUpdatedNow;
      return {
        ...answer,
        superseded: r.current_revision_id !== answer.revision,
      };
    }
  }
  await checkNomination(db, g, data, old, jobs, id, r.number_year);
  jobs.push(
    expect(
      db,
      `EXISTS(SELECT 1 FROM contract_private__reservations a
  JOIN app__branches b ON b.id=a.branch_id AND b.company_id=a.company_id AND b.active
  JOIN app__companies c ON c.id=a.company_id AND c.active
  JOIN app__company_memberships m ON m.company_id=a.company_id AND m.active
  JOIN app__employees e ON e.id=m.employee_id AND e.active
  LEFT JOIN app__contracts d ON d.client_key=a.client_key
  WHERE a.client_key=? AND a.branch_id=? AND a.label=? AND a.assigned_by=? AND a.issued=? AND e.id=?
  AND d.current_revision_id IS ? AND d.archive_removed_at IS NULL AND d.voided_at IS NULL
  AND (m.role='administrator' OR (m.department IN ('contracts','management') AND EXISTS(SELECT 1 FROM app__branch_memberships bm WHERE bm.branch_id=b.id AND bm.employee_id=e.id AND bm.active))))`,
      p.record,
      g.branch,
      r.label,
      r.assigned_by,
      r.issued,
      id,
      r.current_revision_id,
    ),
  );
  delete data.signedFile;
  delete data.updatedAt;
  const link = book ? null : await linkedForm(db, g, id, p, r, jobs);
  if (!book) {
    // The published form owns the sale. An administrator can reassign it on
    // the form, including while another employee has an older draft open.
    const assigned = publishedSeller(link.sale);
    if (assigned) data.formSellerId = assigned;
    if (!(await canIssue(db, g, { standaloneBook: "0" })))
      data.transferExcluded = true;
    if (data.contractType !== "external" || data.formSellerId) {
      const person = (await branchSellers(db, g)).find(
        (x) => x.id === data.formSellerId,
      );
      if (!person) invalid("اختر موظف مبيعات نشطاً في فرع العقد.");
      data.formSellerName = person.name;
      jobs.push(
        expect(
          db,
          `EXISTS(SELECT 1 FROM app__branch_memberships a JOIN app__company_memberships m ON m.company_id=a.company_id AND m.employee_id=a.employee_id
     JOIN app__employees e ON e.id=m.employee_id AND e.active WHERE a.branch_id=? AND a.employee_id=? AND a.active AND m.active AND ${hasDepartmentSQL("m","sales")})`,
          g.branch,
          person.id,
        ),
      );
    } else if (!data.formSellerId) delete data.formSellerName;
  }
  if (r.form_id) {
    if (book) deny();
    data.repeatFormId = r.form_id;
    await checkRepeat(db, { ...g, brand: p.company }, id, r, data, jobs);
  } else if (data.repeatFormId) deny();
  if (
    p.baseRevision != null &&
    p.baseRevision !== r.current_revision_id &&
    (!confirmed ||
      !(await stmt(
        db,
        "SELECT 1 FROM app__revisions WHERE id=? AND contract_id=? AND state='finalized'",
        p.baseRevision,
        r.doc,
      ).first()))
  )
    conflict();
  // Preserve the original request hash above for retries from pre-upgrade clients.
  data.numberYear = r.number_year;
  const busy = r.draft != null && r.draft_owner !== id;
  if (busy && (!confirmed || !old)) conflict();
  const layout = await pinLayout(db, g, p, r, jobs);
  if (!layout) return { needsLayout: true };
  const { digest, config } = layout;
  // A new confirmation with different paper settings is a separate print.
  // An exact retry already returned the original receipt above.
  const duplicate =
    old &&
    same(data, { ...old, numberYear: r.number_year }) &&
    (!r.draft || busy) &&
    hex(asBlob(r.print_layout_digest)) === hex(digest) &&
    same(config, await jsonObject(db, r.company_snapshot));
  const version = r.version ?? 0;
  if (!duplicate && !confirmed && version !== p.version) conflict();
  const key = duplicate ? r.current_revision_id : uuid();
  const model = project(data);
  const sale = book
    ? null
    : await formPlan(
        db,
        link,
        id,
        { ...p, data },
        r,
        now,
        jobs,
        out,
        confirm,
        key,
      );
  if (!duplicate) {
    const doc = r.doc ?? uuid();
    const templateId = await template(db, g.company, id, kind, jobs);
    // The legacy display column is unique per branch/year. A repeated label
    // lives on its own reservation and revision, never on the original record.
    if (!r.doc)
      jobs.push(
        stmt(
          db,
          `INSERT INTO app__contracts(id,company_id,branch_id,kind,letter_key,created_by,created_at,client_key,number_year,number_seq,display_number)
     VALUES(?,?,?,?,?,?,?,?,?,?,CASE WHEN EXISTS(
       SELECT 1 FROM app__contracts WHERE branch_id=? AND number_year=? AND display_number=?
     ) THEN NULL ELSE ? END)`,
          doc,
          g.company,
          g.branch,
          kind,
          book ? String(data.standaloneBook) : null,
          r.assigned_by,
          now,
          p.record,
          r.number_year,
          r.ordinal % numberRange,
          g.branch,
          r.number_year,
          r.label,
          r.label,
        ),
      );
    if (old) jobs.push(await savePrevious(db, g, p.company, p.record, r, now));
    const input = book ? null : await storeInput(db, g, data, sale, jobs);
    const fingerprint = await hash(
      stable([
        data,
        config,
        digest ? hex(digest) : null,
        model.finance ?? null,
      ]),
    );
    const captured = await packText(db, text(config), jobs);
    const custom = book ? await packText(db, text(data), jobs) : "{}";
    jobs.push(
      stmt(
        db,
        `INSERT INTO app__revisions(id,company_id,branch_id,contract_id,revision_no,previous_revision_id,state,lock_version,correction_reason,template_version_id,
     contract_date,contract_time,date_manually_set,time_manually_set,timezone,company_snapshot,organizer_snapshot,notes,transfer_note,warranty_years,no_warranty,
     custom_fields,print_options,calculation_version,finalized_by,finalized_at,content_sha256,print_layout_digest,issued_form_id)
    VALUES(?,?,?,?,?,?,'finalized',1,?,?,?,?,0,0,'Asia/Baghdad',?,?,?,?,?,?,?,'{}','contract-math-v1',?,?,?,?,?)`,
        key,
        g.company,
        g.branch,
        doc,
        (r.revision_no ?? 0) + 1,
        r.current_revision_id,
        old ? "تعديل معتمد" : null,
        templateId,
        data.contractDate,
        data.contractTime || "00:00",
        captured,
        data.organizer || "",
        data.notes || "",
        data.cashTransferNote || "",
        Number(data.warrantyYears) || null,
        +!!data.noWarranty,
        custom,
        id,
        now,
        fingerprint,
        digest,
        input,
      ),
    );
    jobs.push(
      stmt(
        db,
        "INSERT INTO cf_revision_index(revision_id,fields,organizer) VALUES(?,?,?)",
        key,
        indexFields(data),
        config.fixed?.organizer ?? null,
      ),
    );
    if (typeof custom !== "string")
      jobs.push(
        stmt(
          db,
          "INSERT INTO cf_large_revision_keys(revision_id,book,verification_codes) VALUES(?,?,?)",
          key,
          String(data.standaloneBook),
          text(data.verificationCodes ?? {}),
        ),
      );
    jobs.push(
      ...schedule(db, g, key, data, model),
      ...transferPages(db, key, data, config),
    );
    if (book || (old && Object.values(data.verificationCodes ?? {}).some(code => code?.change)))
      jobs.push(
        ...(await qrOnIssue(
          db,
          g,
          id,
          { ...p, data, config },
          r.current_revision_id,
          old,
          now,
        )),
      );
    jobs.push(
      stmt(
        db,
        "UPDATE contract_private__reservations SET issued=1 WHERE client_key=? AND company_id=? AND branch_id=?",
        p.record,
        g.company,
        g.branch,
      ),
      changed(db),
      stmt(
        db,
        "UPDATE app__contracts SET current_revision_id=?,letter_key=? WHERE id=? AND current_revision_id IS ? AND archive_removed_at IS NULL",
        key,
        book ? String(data.standaloneBook) : null,
        doc,
        r.current_revision_id,
      ),
      changed(db),
    );
    if (r.version == null)
      jobs.push(
        stmt(
          db,
          "INSERT INTO contract_private__workspace_records(client_key,version,modified) VALUES(?,1,?)",
          p.record,
          now,
        ),
      );
    else
      jobs.push(
        stmt(
          db,
          busy
            ? "UPDATE contract_private__workspace_records SET version=version+1 WHERE client_key=? AND version=?"
            : "UPDATE contract_private__workspace_records SET version=version+1,draft=NULL,draft_owner=NULL,modified=? WHERE client_key=? AND version=?",
          ...(busy ? [p.record, version] : [now, p.record, version]),
        ),
        changed(db),
      );
    if (r.form_id && !busy)
      jobs.push(
        stmt(
          db,
          "UPDATE contract_private__repeat_contracts SET pending_terms=NULL WHERE client_key=?",
          p.record,
        ),
      );
    const receiptId = uuid();
    jobs.push(
      stmt(
        db,
        `INSERT INTO contract_private__operation_requests(company_id,actor_id,request_key,operation,payload_sha256,result,created_at) VALUES(?,?,?,'finalize',?,?,?)`,
        g.company,
        id,
        receiptId,
        fingerprint,
        text({ revision_id: key, contract_id: doc, number: r.label }),
        now,
      ),
      stmt(
        db,
        `INSERT INTO app__audit_events(company_id,branch_id,actor_id,action,entity_type,entity_id,request_id,occurred_at,detail) VALUES(?,?,?,'finalize','revisions',?,?,?,'{}')`,
        g.company,
        g.branch,
        id,
        key,
        receiptId,
        now,
      ),
    );
  }
  const answer = {
    ...out,
    ...(publishedSeller(sale)
      ? { linkedSeller: { id: data.formSellerId, name: data.formSellerName } }
      : {}),
    revision: key,
    version: duplicate ? version : version + 1,
    layoutShared:
      !!digest &&
      (!duplicate || hex(asBlob(r.print_layout_digest)) === hex(digest)),
    issuedAt: duplicate
      ? r.finalized_at.replace(" ", "T").replace(/\+00$/, "+00:00")
      : now.replace(" ", "T").replace(/\+00$/, "+00:00"),
    signed: duplicate
      ? !!(await stmt(
          db,
          "SELECT 1 FROM app__documents WHERE revision_id IN (?,(SELECT source_id FROM contract_private__restored_revisions WHERE revision_id=?)) AND purpose='signed_pdf'",
          key,
          key,
        ).first())
      : false,
    transferExcluded: data.transferExcluded === true,
  };
  if (request)
    jobs.push(
      stmt(
        db,
        "INSERT INTO contract_private__print_confirmations(request_id,actor,record,data_hash,result) VALUES(?,?,?,?,?)",
        request,
        id,
        p.record,
        rawHash,
        text(answer),
      ),
    );
  await atomic(db, jobs);
  return answer;
}
export async function issue(db, id, p) {
  if (
    p.action !== "confirm_archive_print" &&
    (!p.data || typeof p.data !== "object" || Array.isArray(p.data))
  )
    invalid();
  try {
    return await perform(db, id, p);
  } catch (e) {
    if (
      e instanceof Conflict &&
      p.printRequest &&
      (p.confirmedPrint === true || p.data?.standaloneBook != null)
    )
      return perform(db, id, p);
    throw e;
  }
}
