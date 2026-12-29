import { attachLastScans, scanTarget } from "./qr-scans.mjs";
import BankTerms from "../../bank-terms.js";
import { AuthError } from "./auth.mjs";
import { utcOrder, utcCursor } from "./list-time.mjs";
import { bankReaders, canIssue, dashboardBranch, readWithPolicies } from "./access.mjs";
import { jsonObject, sha256 } from "./data.mjs";
import { documentLayout } from "./print-layout.mjs";
import { salesFigures } from "./sales-figures.mjs";
import { hasDepartmentSQL } from "./departments.mjs";

// Same stable template as BookModels.isSettlement, including renamed editions.
const settlementKey = "184105";
const fields =
  "recordId companyId printCompanyId number numberYear numberBranch buyer externalBuyer externalSeller externalBuyerCompany externalSellerCompany bookTitle standaloneBook templateId contractType vin car total organizer cashReceived deposit cashPayments extras exchangeManual plate model color".split(
    " ",
  );
// Keep only the values used to classify issued sales, review schedules
// and open the matching register. No scan history or contact details.
const overviewFields = "printCompanyId number buyer externalBuyer externalBuyerCompany externalSellerCompany contractType vin total cashReceived deposit extras exchangeManual".split(" ");
const overviewData = data => Object.fromEntries(overviewFields.filter(k=>Object.hasOwn(data,k)).map(k=>[k,data[k]]));
// Project only the keys used by this page. SQL paths come from a fixed
// list, never from the request. A single json_extract preserves nested extras.
const figureKeys = [...overviewFields, "standaloneBook", "formSellerId", "formSellerName"];
const figureIndex = "json_extract(ix.fields," + figureKeys.map(k=>"'$."+k+"'").join(",") + ")";
function indexedData(row,figures) {
  const data=JSON.parse(row.indexed_fields);
  if(!figures)return data;
  const fields={};
  for(let i=0;i<figureKeys.length;i++)if(data[i]!=null)fields[figureKeys[i]]=data[i];
  return fields;
}
const planKeys = "contractDate firstDate intervalMonths count payment phaseEnabled phaseCount phasePayment phaseSecondCount".split(" ");
// The issue transaction writes these amounts and dates alongside the index.
// The count includes the last instalment, unlike the second-phase input.
function schedule(row,data) {
  if (row.finance_mode === "installment" && row.indexed_fields) {
    const first = row.phase_count;
    return {
      contractDate:row.contract_date, firstDate:row.first_due_date,
      count:row.installment_count, payment:row.installment_amount,
      intervalMonths:row.interval_months, phaseEnabled:first>0,
      ...(first>0 ? {phaseCount:first,phasePayment:row.phase_amount,
        phaseSecondCount:row.installment_count-first-1} : {}),
    };
  }
  return Object.fromEntries(planKeys.filter(k=>Object.hasOwn(data,k)).map(k=>[k,data[k]]));
}
const summary = (data) => {
  const result = Object.fromEntries(
    fields.filter((k) => Object.hasOwn(data, k)).map((k) => [k, data[k]]),
  );
  if (BankTerms.is(data)) result.buyerPhone = data.buyerPhone ?? "";
  if (BankTerms.is(data)) result.bookValues = Object.fromEntries(
    ["nomBankId","nomBank","nomBranch","nomPrice","nomMargin","nomPreliminary","nomLien"].map(k=>[k,data.bookValues?.[k]])
  );
  return result;
};

// Keep reports explicit. Never return inline photos, verification tokens or page layouts.
export const reportFields=data=>Object.fromEntries(
  "contractDate buyerPhone buyerAddress district street house buyerId guarantor guarantorPhone formFees deposit cashReceived notes warrantyYears count payment firstDate mileage model color plate oldCar oldVin oldModel oldPlate oldColor".split(" ")
    .filter(key=>Object.hasOwn(data,key)).map(key=>[key,data[key]])
);

export function indexFields(data) {
  const result = summary(data);
  for (const k of ["formSellerId", "formSellerName"])
    if (Object.hasOwn(data, k)) result[k] = data[k];
  if (data.verificationCodes)
    result.verificationCodes = Object.fromEntries(
      Object.entries(data.verificationCodes).map(([k, v]) => [
        k,
        { id: v?.id },
      ]),
    );
  return JSON.stringify(result);
}
// Modern revisions point at a frozen form, or at its live version until
// the first edit. Older revisions keep their complete fields inline.
export async function revisionData(db, row) {
  if (!row.issued_form_id) return jsonObject(db, row.custom_fields);
  const form = await db
    .prepare(
      `
   SELECT f.source_id,f.fields,f.omitted,coalesce(s.sealed,live.data) AS source
   FROM contract_private__issued_forms f
   LEFT JOIN contract_private__form_sources s ON s.id=f.source_id
   LEFT JOIN contract_private__sales_forms live ON live.id=s.live_form
   WHERE f.id=? AND f.company_id=? AND f.branch_id=?`,
    )
    .bind(row.issued_form_id, row.company_id, row.branch_id)
    .first();
  return issuedData(db,form);
}

async function issuedData(db,form) {
  if (!form || (form.source_id && !form.source))
    throw Error("Missing issued form");
  const fixed = await jsonObject(db, form.fields);
  if (!form.source_id) return fixed;
  const original = await jsonObject(db, form.source);
  for (const key of JSON.parse(form.omitted ?? "[]")) delete original[key];
  return { ...original, ...fixed };
}

const signed = `EXISTS(SELECT 1 FROM app__documents doc
 WHERE doc.purpose='signed_pdf' AND doc.company_id=r.company_id AND doc.branch_id=r.branch_id
 AND doc.revision_id IN (r.id,(SELECT source_id FROM contract_private__restored_revisions WHERE revision_id=r.id)))`;

async function scopesFor(db, id, p) {
  const {
    rows: [results],
    policy,
  } = await readWithPolicies(db, id, [
    db
      .prepare(
        `
 SELECT co.code FROM app__companies c JOIN app__companies co
 ON co.id=c.id OR (co.shared_brand AND c.shared_brand)
 JOIN app__company_memberships m ON m.company_id=c.id AND m.active=1
 WHERE c.code=? AND c.active=1 AND co.active=1 AND m.employee_id=?
 AND (m.role='administrator' OR m.department IN ('contracts','management') OR (?='picker' AND m.department='sales'))
 ORDER BY co.code`,
      )
      .bind(p.company, id, p.mode),
  ]);
  if (!results.length) throw new AuthError(403);
  const grants = new Map();
  const dashboard=p.mode==="archive" && p.report!==true && (p.overview===true || p.dashboard===true);
  for (const r of results) {
    const policies = await policy(r.code);
    if(!dashboard && (p.mode==="entry" || (p.mode==="archive" && p.collection==="banks"))){
      for (const [key,value] of await bankReaders(db,policies))
        if(value.bankOnly) grants.set(key,{...value,brand:r.code});
    }
    for (const [key, value] of policies)
      if (
        (dashboard ? dashboardBranch(value) : value.contracts) ||
        (p.mode === "picker" && value.member && value.department === "sales")
      )
        grants.set(key, { ...value, brand: r.code });
  }
  if (dashboard && !grants.size) throw new AuthError(403);
  return grants;
}
function timestamp(value) {
  if (!value) return null;
  // Preserve the microseconds used by PostgreSQL pagination cursors.
  return String(value)
    .replace(" ", "T")
    .replace(/([+-][0-9]{2})$/, "$1:00");
}

export async function readDocument(db, id, p) {
  const grants = await scopesFor(db, id, { company: p.company, mode: "entry" });
  const row = await db
    .prepare(
      `SELECT r.id,r.company_id,r.branch_id,r.contract_id,r.revision_no,r.company_snapshot,r.print_layout_digest,r.finalized_at,r.custom_fields,r.issued_form_id,c.kind,c.letter_key,c.voided_at,c.current_revision_id,l.settings,${signed} AS signed
 FROM app__contracts c JOIN app__revisions r ON c.id=r.contract_id AND c.company_id=r.company_id AND c.branch_id=r.branch_id
 LEFT JOIN contract_private__print_layouts l ON l.company_id=r.company_id AND l.digest=${documentLayout}
 WHERE c.client_key=? AND r.id=? AND c.archive_removed_at IS NULL AND r.state='finalized'`,
    )
    .bind(p.record, p.revision)
    .first();
  const grant = grants.get(row?.branch_id);
  if (
    !(grant?.archive || (grant?.bankOnly && row.kind==="letter" && BankTerms.isKey(row.letter_key) && !row.voided_at && row.id===row.current_revision_id)) ||
    grant.brand !== p.company ||
    grant.company !== row.company_id
  )
    throw new AuthError(403);
  if (row.print_layout_digest && !row.settings)
    throw Error("Missing print layout");
  const config = {
    ...(await jsonObject(db, row.settings)),
    ...(await jsonObject(db, row.company_snapshot)),
  };
  const historyQuery = db
    .prepare(
      `SELECT id,company_id,branch_id,custom_fields,issued_form_id,finalized_at,${signed} AS signed
  FROM app__revisions r WHERE contract_id=? AND company_id=? AND branch_id=? AND state='finalized' AND revision_no<? ORDER BY revision_no DESC`,
    )
    .bind(row.contract_id, row.company_id, row.branch_id, grant.bankOnly ? 0 : row.revision_no);
  const linksQuery =
    row.kind !== "letter" && row.current_revision_id === row.id
      ? db
          .prepare(
            `SELECT s.id,s.branch_id FROM contract_private__sales_forms s
     JOIN app__branches b ON b.id=s.branch_id AND b.company_id=s.company_id
     WHERE b.code=? AND (s.contract_key=? OR s.id=(SELECT form_id FROM contract_private__repeat_contracts WHERE client_key=?))
     AND s.approved IS NOT NULL AND s.published IS NOT NULL AND s.rejected_at IS NULL AND s.removed_at IS NULL`,
          )
          .bind(grant.code, p.record, p.record)
      : null;
  const timelineQuery =
    p.includeTimeline === true && !grant.bankOnly
      ? db
          .prepare(
            `WITH rev AS (
      SELECT id,revision_no,finalized_at,finalized_by FROM app__revisions WHERE contract_id=? AND state='finalized' AND revision_no<=?
    ),codes AS (
      SELECT id,issued_at,issued_by FROM public__ownership_qr WHERE company=? AND branch_id=? AND record_key=?
    ), events(kind,at,employee,version,tie,reader) AS (
      SELECT CASE WHEN revision_no=1 THEN 'issued' ELSE 'revised' END,finalized_at,finalized_by,revision_no,id,NULL FROM rev
      UNION ALL SELECT 'signed',d.created_at,d.created_by,r.revision_no,d.id,NULL FROM rev r JOIN app__documents d ON d.revision_id=r.id AND d.purpose='signed_pdf'
      UNION ALL SELECT 'qr_issued',issued_at,issued_by,NULL,id,NULL FROM codes
      UNION ALL SELECT CASE WHEN a.action='ownership_remove' THEN 'qr_removed'
      WHEN a.action='qr_read' THEN CASE WHEN a.detail->>'$.approved'=1 THEN 'qr_read' ELSE 'qr_read_rejected' END
      WHEN json_extract(a.detail,'$.approved')=1 THEN 'qr_approved' ELSE 'qr_revoked' END,
      a.occurred_at,a.actor_id,NULL,cast(a.id AS TEXT),
      CASE WHEN a.action='qr_read' THEN a.detail->>'$.actor' END
      FROM codes q JOIN app__audit_events a ON a.company_id=? AND a.branch_id=? AND a.entity_id=q.id AND a.entity_type='document_qr'
      WHERE a.action='ownership_remove' OR (a.action='qr_status' AND json_type(a.detail,'$.approved') IS NOT NULL)
        OR (a.action='qr_read' AND (a.detail->>'$.revision' IS NULL OR a.detail->>'$.revision' IN (SELECT id FROM rev)))
    ) SELECT h.kind,h.at,coalesce(h.reader,e.display_name) AS actor,h.version FROM events h
      LEFT JOIN app__employees e ON e.id=h.employee ORDER BY ${utcOrder("h.at")} DESC,h.kind,h.tie`,
          )
          .bind(
            row.contract_id,
            row.revision_no,
            p.company,
            row.branch_id,
            p.record,
            row.company_id,
            row.branch_id,
          )
      : null;
  // Fetch the previously authorized revision, its history and optional metadata
  // in parallel. The optional reads share a single snapshot.
  const reads = [historyQuery, linksQuery, timelineQuery].filter(Boolean);
  const [fields, sets] = await Promise.all([
    revisionData(db, row),
    db.batch(reads),
  ]);
  if(grant.bankOnly&&!BankTerms.is(fields))throw new AuthError(403);
  const { results } = sets[0];
  const history = [];
  for (const r of results)
    history.push({
      data: await revisionData(db, r),
      revision: r.id,
      changed: timestamp(r.finalized_at),
      signed: !!r.signed,
    });
  const result = {
    config,
    history,
    signed: !!row.signed,
    issuedAt: timestamp(row.finalized_at),
    transferExcluded: fields.transferExcluded === true,
  };
  if (linksQuery) {
    const links = sets[1].results;
    const form = links.find((v) => grants.get(v.branch_id)?.member);
    if (form) result.repeatFormId = form.id;
  }
  if (timelineQuery) {
    const events = sets.at(-1).results;
    result.timeline = events.map((e) => ({ ...e, at: timestamp(e.at) }));
  }
  return result;
}

export async function documents(db, id, p, linkLimit = 25) {
  const mode = p.mode;
  if (!["archive", "drafts", "picker", "entry", "links"].includes(mode))
    throw new AuthError(400);
  if (
    mode === "links" &&
    (!Array.isArray(p.records) || p.records.length > linkLimit)
  )
    throw new AuthError(400);
  // The first page remains small. Only full archive scans request larger summaries.
  // Dashboard summaries omit contact details, history, scan lookups and layout
  // data. Keep the original limits for full archive filters and exports.
  const compact = p.overview===true && p.report!==true && p.collection==="contracts";
  const pageLimit = mode === "archive" && p.bulk === true ? (compact ? 500 : 250) : 100;
  const size =
    mode === "entry"
      ? 1
      : Math.max(
          1,
          Math.min(pageLimit, Number.isInteger(p.size) ? p.size : 25),
        );
  const grants = await scopesFor(db, id, p);
  const scope = await sha256(
    new TextEncoder().encode(JSON.stringify([id, p.company, [...grants]])),
  );
  if (p.scope != null && p.scope !== scope) return { scopeChanged: true };
  const entries = [];
  const branches = [...grants.keys()].filter(
    (key) =>
      mode !== "archive" ||
      grants.get(key).bankOnly || (grants.get(key).contracts && grants.get(key).archive),
  );
  if (!branches.length) return { rows: [], scope, more: false };
  const placeholders = "SELECT value FROM json_each(?)";
  const filters = [];
  const branchKeys = JSON.stringify(branches);
  const nominations = mode === "archive" && p.collection === "banks";
  const settlements = mode === "archive" && p.collection === "settlements";
  const letters = mode === "archive" && (p.collection === "letters" || settlements || nominations);
  const report = (mode==="archive" || mode==="links") && p.report===true;
  const fullFields = mode==="entry" || report;
  const splitBooks = letters && !nominations;
  // Only issued contracts need the original installment terms. Never expose
  // the report's contact details, notes or identity fields on the dashboard.
  const dashboard = mode==="archive" && !report && p.collection==="contracts" && p.dashboard===true;
  const overview = mode==="archive" && !report && p.overview===true && (nominations || p.collection==="contracts");
  const figures = overview && !nominations && p.figures===true;
  // Only older imports without a financial projection require the original form.
  const useIndex = fullFields ? "0" : dashboard
    ? "(json_extract(ix.fields,'$.contractType') IN ('cash','external') OR rf.mode IN ('installment','exchange_manual'))"
    : "1";
  const fallback = fullFields ? "1" : dashboard ? `(ix.revision_id IS NULL OR NOT coalesce(${useIndex},0))` : "ix.revision_id IS NULL";
  const args = [branchKeys];
  if (mode === "drafts" || mode === "picker")
    filters.push("w.draft IS NOT NULL");
  if (mode === "archive") {
    // Select the page before joining files, sales and staff. Imported UTC
    // timestamps have variable fractional precision, including microseconds.
    const key = utcOrder("r.finalized_at");
    const conditions = [
      `c.branch_id IN (${placeholders})`,
      "c.archive_removed_at IS NULL",
      "r.state='finalized'",
      letters ? "c.kind='letter'" : "c.kind<>'letter'",
    ];
    args.push(branchKeys);
    if (letters) {
      conditions.push(nominations ? "c.letter_key=? AND c.voided_at IS NULL" : "c.letter_key IS NOT ?");
      args.push(String(BankTerms.id));
    }
    if (p.branch) {
      conditions.push("a.branch_name=?");
      args.push(p.branch);
    }
    if (Array.isArray(p.branches) && p.branches.length) {
      // Use the same stored branch label as single-branch and browser filters.
      conditions.push("a.branch_name IN (SELECT value FROM json_each(?))");
      args.push(JSON.stringify(p.branches.filter(b => typeof b === "string")));
    }
    if (p.from) {
      conditions.push(key + ">=?");
      args.push(utcCursor(p.from));
    }
    if (p.until) {
      conditions.push(key + "<?");
      args.push(utcCursor(p.until));
    }
    if (p.before && p.cursor && p.cursorKind === "printed") {
      conditions.push("(" + key + ",c.client_key)<(?,?)");
      args.push(utcCursor(p.before), p.cursor);
    }
    // Some legacy letters use a different letter_key. The snapshot and
    // transfer pages below determine visibility before limiting that list.
    const limit =
      (!letters || nominations) && (!p.before || (p.cursor && p.cursorKind === "printed"));
    filters.push(`a.client_key IN (SELECT c.client_key FROM app__contracts c
      JOIN app__revisions r ON r.id=c.current_revision_id AND r.contract_id=c.id AND r.company_id=c.company_id AND r.branch_id=c.branch_id
      JOIN contract_private__reservations a ON a.client_key=c.client_key AND a.branch_id=c.branch_id AND a.company_id=c.company_id
      JOIN contract_private__workspace_records w ON w.client_key=c.client_key
      WHERE ${conditions.join(" AND ")} ${limit ? "ORDER BY " + key + " DESC,c.client_key DESC LIMIT ?" : ""})`);
    if (limit) args.push(size + 1);
    // Old letter_key values can disagree with the issued document. Classify
    // by current revision, even for exports, before loading large snapshots.
    // Unindexed imports are classified below, before counting the page.
    if (splitBooks) {
      filters.push(`(ix.revision_id IS NULL OR CAST(ix.fields->>'$.standaloneBook' AS TEXT) IS ${settlements ? "" : "NOT "}?)`);
      args.push(settlementKey);
    }
  }
  if (mode === "entry") {
    filters.push("a.client_key=?");
    args.push(p.record);
  }
  if (p.branch) {
    filters.push("a.branch_name=?");
    args.push(p.branch);
  }
  if (mode === "links") {
    if (!p.records.length) return { rows: [], scope, more: false };
    filters.push("a.client_key IN (SELECT value FROM json_each(?))");
    args.push(JSON.stringify(p.records));
  }
  const { results } = await db
    .prepare(
      `
  SELECT a.client_key AS record,a.branch_id,a.company_id,a.branch_name AS branch,r.id AS revision,r.finalized_at,
    ${overview ? "" : `c.kind AS document_kind,c.letter_key,c.voided_at,c.current_revision_id,a.number_year,w.version,
    w.draft_owner,w.modified,${mode === "archive" || mode === "links" ? "NULL" : "w.draft"} AS draft,`}
    CASE WHEN ${fallback} THEN r.custom_fields END AS custom_fields,r.issued_form_id,
    CASE WHEN ${useIndex} THEN ${figures?figureIndex:"ix.fields"} END AS indexed_fields,
    ${overview ? "" : `r.organizer_snapshot,CASE WHEN ix.revision_id IS NOT NULL THEN ix.organizer WHEN typeof(r.company_snapshot)='text' THEN json_extract(r.company_snapshot,'$.fixed.organizer') END AS organizer, CASE WHEN ix.revision_id IS NULL AND typeof(r.company_snapshot)='blob' THEN r.company_snapshot END AS legacy_config,
    emp.display_name AS author,wrote.display_name AS publisher,`}
    ${dashboard ? `rf.mode finance_mode,r.contract_date,rf.first_due_date,rf.installment_count,rf.installment_amount,
      rf.interval_months,rf.phase_count,rf.phase_amount,
      fin.source_id,fin.fields,fin.omitted,coalesce(src.sealed,live.data) AS source,` : ""}
    ${overview && nominations ? `(SELECT n.status FROM cf_bank_updates n WHERE n.contract_id=c.id ORDER BY n.seq DESC LIMIT 1) AS bank_status,`
      : nominations ? `(SELECT json_object('status',n.status,'stamp',n.stamp,'author',n.author,'note',substr(n.note,1,${p.report===true ? 2000 : 140}))
      FROM cf_bank_updates n WHERE n.contract_id=c.id ORDER BY n.seq DESC LIMIT 1) AS bank_update,` : ""}
    ${mode === "entry" ? "f.published IS NOT NULL AND f.removed_at IS NULL AND f.rejected_at IS NULL AS live_form," : ""}
    ${overview && nominations ? "" : `CASE WHEN typeof(f.data)='text' THEN json_object('formSellerId',f.data->>'$.formSellerId') ELSE f.data END AS form_data,f.author_label,f.author AS form_author,${hasDepartmentSQL("ms","sales")} AS author_sales,
    ${signed} AS signed,`}
    ${overview && !nominations ? "NULL" : "(SELECT group_concat(t.page_id) FROM contract_private__transfer_prints t WHERE t.revision_id=r.id)"} AS pages
  FROM contract_private__reservations a JOIN contract_private__workspace_records w USING(client_key)
  JOIN app__employees emp ON emp.id=a.assigned_by
  LEFT JOIN app__contracts c ON c.client_key=a.client_key AND c.company_id=a.company_id AND c.branch_id=a.branch_id
  LEFT JOIN app__revisions r ON r.contract_id=c.id AND r.company_id=a.company_id AND r.branch_id=a.branch_id AND r.state='finalized'
     AND r.id=coalesce(?,c.current_revision_id)
  LEFT JOIN cf_revision_index ix ON ix.revision_id=r.id AND ?=1${nominations ? (overview ? " AND json_type(ix.fields,'$.bookValues.nomBank') IS NOT NULL" : " AND json_type(ix.fields,'$.buyerPhone') IS NOT NULL") : ""}
  ${dashboard ? `
  LEFT JOIN app__revision_finance rf ON rf.revision_id=r.id AND rf.company_id=r.company_id AND rf.branch_id=r.branch_id
  LEFT JOIN contract_private__issued_forms fin ON ${fallback} AND fin.id=r.issued_form_id AND fin.company_id=r.company_id AND fin.branch_id=r.branch_id
  LEFT JOIN contract_private__form_sources src ON src.id=fin.source_id
  LEFT JOIN contract_private__sales_forms live ON live.id=src.live_form` : ""}
  ${overview ? "" : "LEFT JOIN app__employees wrote ON wrote.id=r.finalized_by"}
  ${overview && nominations ? "" : `LEFT JOIN contract_private__repeat_contracts rep ON rep.client_key=a.client_key
  LEFT JOIN contract_private__sales_forms f ON f.contract_key=a.client_key OR f.id=rep.form_id
  LEFT JOIN app__company_memberships ms ON ms.employee_id=f.author AND ms.company_id=f.company_id`}
  WHERE a.branch_id IN (${placeholders}) AND c.archive_removed_at IS NULL
    ${filters.map((x) => " AND " + x).join("")}`,
    )
    .bind(
      mode === "entry" ? (p.revision ?? null) : null,
      +(!fullFields || splitBooks),
      ...args,
    )
    .all();
  const dateAllowed = (when) =>
    when &&
    (!p.from || Date.parse(when) >= Date.parse(p.from)) &&
    (!p.until || Date.parse(when) < Date.parse(p.until));
  for (const row of results) {
    const grant = grants.get(row.branch_id);
    if (!(grant?.contracts||grant?.bankOnly) || grant.company !== row.company_id) continue;
    if (grant.bankOnly && (row.document_kind!=="letter" || !BankTerms.isKey(row.letter_key) ||
        row.voided_at || row.revision!==row.current_revision_id)) continue;
    if (
      !grant.bankOnly && row.draft &&
      ["entry", "picker", "drafts"].includes(mode) &&
      (mode !== "entry" || !p.kind || p.kind === "draft") &&
      (row.draft_owner === id || (mode === "drafts" && grant.manager)) &&
      dateAllowed(row.modified)
    )
      entries.push({
        row,
        grant,
        type: "draft",
        changed: timestamp(row.modified),
      });
    if (
      row.revision &&
      (grant.archive||grant.bankOnly) &&
      ["entry", "archive", "links"].includes(mode) &&
      (mode !== "entry" || !p.kind || p.kind === "printed") &&
      dateAllowed(row.finalized_at)
    )
      entries.push({
        row,
        grant,
        type: "printed",
        changed: timestamp(row.finalized_at),
      });
  }
  if (mode === "picker") {
    const forms = await db
      .prepare(
        `SELECT s.branch_id,s.company_id,s.id AS record,CASE WHEN typeof(s.data)='text' THEN json_remove(s.data,'$.customerPhoto','$.formPhotos','$.bookValues') ELSE s.data END AS draft,s.changed,s.version,b.name AS branch FROM contract_private__sales_forms s
      JOIN app__branches b ON b.id=s.branch_id AND b.company_id=s.company_id
      WHERE s.author=? AND s.branch_id IN (${placeholders}) AND s.published IS NULL AND s.removed_at IS NULL
      ${p.branch ? "AND b.name=?" : ""}
      AND NOT (s.first_release IS NULL AND s.contract_key IS NOT NULL AND EXISTS(SELECT 1 FROM app__contracts c WHERE c.client_key=s.contract_key AND c.archive_removed_at IS NOT NULL))`,
      )
      .bind(id, branchKeys, ...(p.branch ? [p.branch] : []))
      .all();
    for (const row of forms.results)
      if (dateAllowed(row.changed))
        entries.push({
          row,
          grant: grants.get(row.branch_id),
          type: "form",
          changed: timestamp(row.changed),
        });
  }
  function microseconds(time) {
    const fractional = String(time).match(/\.(\d+)/)?.[1] ?? "";
    return (
      Date.parse(time) * 1000 + Number(fractional.padEnd(6, "0").slice(3, 6))
    );
  }
  const compare = (a, b) => (a > b ? 1 : a < b ? -1 : 0);
  const sort = (a, b) =>
    microseconds(b.changed) - microseconds(a.changed) ||
    compare(b.row.record, a.row.record) ||
    compare(b.type, a.type);
  entries.sort((a, b) =>
    mode === "entry" ? compare(a.type, b.type) : sort(a, b),
  );
  const rows = [],
    scans = [];
  let more = false;
  const missingNames = new Map();
  for (const { row, grant, type, changed } of entries) {
    if (
      p.before &&
      sort(
        { row, type, changed },
        { row: { record: p.cursor }, type: p.cursorKind, changed: p.before },
      ) <= 0
    )
      continue;
    const printed = type === "printed";
    const data = printed
      ? row.indexed_fields
        ? indexedData(row,figures)
        : dashboard && row.issued_form_id && row.fields != null
          ? await issuedData(db,row)
          : await revisionData(db, row)
      : await jsonObject(db, row.draft);
    if (type === "draft" && row.draft_owner === id && !(await canIssue(db,grant,data))) continue;
    // Older drafts may omit the year or inherit it from the source document.
    if (grant.bankOnly && !BankTerms.is(data)) continue;
    if (!printed) data.numberYear = row.number_year;
    const book = !["", "false"].includes(String(data.standaloneBook ?? ""));
    if (
      mode === "archive" &&
      (book !== letters ||
        BankTerms.is(data) !== nominations ||
        (String(data.standaloneBook) === settlementKey) !== settlements ||
        (book && row.pages?.split(",").includes(String(data.standaloneBook))))
    )
      continue;
    if (rows.length === size) {
      more = true;
      break;
    }
    if (overview && nominations) {
      rows.push({record:row.record,branch:row.branch,changed,type,
        data:{bookValues:{nomBank:data.bookValues?.nomBank}},
        bankUpdate:row.bank_status ? {status:row.bank_status} : undefined});
      continue;
    }
    // Keep the dashboard's ID and label from the same published revision.
    // Only fall back to the linked form for legacy sales without either field.
    let sellerId, seller, linkedSeller;
    if ((overview || dashboard) && (data.formSellerId || data.formSellerName)) {
      sellerId = data.formSellerId;
      seller = data.formSellerName;
    } else {
      const source = await jsonObject(db, row.form_data);
      sellerId = source.formSellerId || (row.author_sales ? row.form_author : null);
      seller = sellerId ? row.author_label : null;
      // Keep the live assignment separate from the immutable printed version.
      if (!book && row.live_form && sellerId && (source.formSellerId || data.contractType !== "external"))
        linkedSeller = { id: sellerId, name: seller };
    }
    if (!seller && sellerId) {
      if (!missingNames.has(sellerId)) missingNames.set(sellerId, []);
      missingNames.get(sellerId).push(rows.length);
    } else if (mode === "entry" && !data.formSellerId && seller) {
      Object.assign(data, { formSellerId: sellerId, formSellerName: seller });
    }
    const organizer =
      !overview && printed && ["archive", "links"].includes(mode)
        ? row.organizer ||
          (row.legacy_config &&
            (await jsonObject(db, row.legacy_config)).fixed?.organizer) ||
          row.organizer_snapshot ||
          null
        : null;
    rows.push({
      record: row.record,
      type,
      branch: row.branch,
      company: grant.brand,
      changed,
      version: overview ? undefined : row.version,
      revision: overview ? undefined : printed ? row.revision : null,
      seller:
        (seller || data.formSellerName || (book ? row.author : null)) ?? null,
      ...(linkedSeller ? { linkedSeller } : {}),
      organizer:overview ? undefined : organizer,
      publisher:overview ? undefined : mode === "archive" && !book ? row.publisher : null,
      signed: printed && !!row.signed,
      foreignDraft:overview ? undefined :
        type === "draft" && mode === "drafts" && row.draft_owner !== id,
      codes:overview ? undefined :
        mode === "links"
          ? Object.values(data.verificationCodes || {})
              .map((v) => v.id)
              .filter(Boolean)
          : null,
      data: mode === "entry" ? data : {
        ...(overview ? overviewData(data) : summary(data)),
        ...(!book && (sellerId||data.formSellerId)?{formSellerId:sellerId||data.formSellerId}:{}),
        ...(dashboard ? {plan:schedule(row,data)} : report?reportFields(data):{}),
      },
      ...(nominations && row.bank_update ? {bankUpdate:JSON.parse(row.bank_update)} : {}),
    });
    if (!overview && printed && (mode === "archive" || (mode === "entry" && !p.revision)))
      scans.push({ target: scanTarget(row, data), result: rows.at(-1) });
    if (mode === "entry") break;
  }
  // Legacy rows may lack the frozen label. Resolve the page in one query.
  async function fillSellers() {
    if (!missingNames.size) return;
    const people = await db
      .prepare(
        "SELECT id,display_name FROM app__employees WHERE id IN (SELECT value FROM json_each(?))",
      )
      .bind(JSON.stringify([...missingNames.keys()]))
      .all();
    for (const { id: sellerId, display_name: name } of people.results) {
      if (!name) continue;
      for (const idx of missingNames.get(sellerId) || []) {
        rows[idx].seller = name;
        if (rows[idx].linkedSeller) rows[idx].linkedSeller.name = name;
        if (mode === "entry" && !rows[idx].data.formSellerId)
          Object.assign(rows[idx].data, {
            formSellerId: sellerId,
            formSellerName: name,
          });
      }
    }
  }
  await Promise.all([attachLastScans(db, scans), fillSellers()]);
  if (figures) return salesFigures(rows,scope,more,p.brandNames);
  return { rows, scope, more };
}

// Compatibility path for clients that still use the old record cursor.
export async function listRecords(db, id, p) {
  const grants = await scopesFor(db, id, { company: p.company, mode: "legacy" });
  const scopes = [...grants.keys()];
  if (!scopes.length) return [];
  const permitted = [...grants]
    .filter(([, g]) => g.archive)
    .map(([branch]) => branch);
  const { results } = await db
    .prepare(
      `SELECT a.client_key AS record,a.branch_id,a.company_id,a.number_year,w.version,
  CASE WHEN w.draft_owner=? THEN w.draft END AS draft,
  CASE WHEN w.draft_owner=? THEN w.modified ELSE r.finalized_at END AS changed,
  r.id AS revision,r.finalized_at,r.custom_fields,r.issued_form_id,${signed} AS signed,
  emp.display_name AS author,CASE WHEN typeof(s.data)='text' THEN json_object('formSellerId',s.data->>'$.formSellerId') ELSE s.data END AS form_data,s.author_label,s.author AS form_author,${hasDepartmentSQL("cm","sales")} AS author_sales
 FROM contract_private__reservations a JOIN contract_private__workspace_records w USING(client_key)
 JOIN app__employees emp ON emp.id=a.assigned_by
 LEFT JOIN app__contracts c ON c.client_key=a.client_key AND c.company_id=a.company_id AND c.branch_id=a.branch_id
 LEFT JOIN app__revisions r ON r.id=c.current_revision_id AND r.contract_id=c.id AND r.state='finalized'
   AND r.company_id=a.company_id AND r.branch_id=a.branch_id AND a.branch_id IN (SELECT value FROM json_each(?))
 LEFT JOIN contract_private__sales_forms s ON s.contract_key=a.client_key
 LEFT JOIN app__company_memberships cm ON cm.company_id=s.company_id AND cm.employee_id=s.author
 WHERE a.client_key>? AND a.branch_id IN (SELECT value FROM json_each(?)) AND c.archive_removed_at IS NULL
 AND ((w.draft_owner=? AND w.draft IS NOT NULL) OR r.id IS NOT NULL) ORDER BY a.client_key LIMIT 16`,
    )
    .bind(
      id,
      id,
      JSON.stringify(permitted),
      p.after ?? "",
      JSON.stringify(scopes),
      id,
    )
    .all();
  const items = [], scans = [];
  for (const row of results) {
    const scope = grants.get(row.branch_id);
    if (!scope?.contracts || scope.company !== row.company_id) continue;
    const printed = row.revision ? await revisionData(db, row) : null;
    let draft = row.draft != null ? await jsonObject(db, row.draft) : null;
    if (draft && !(await canIssue(db,scope,draft))) draft = null;
    if (draft) draft.numberYear = row.number_year;
    let seller = printed?.formSellerName || draft?.formSellerName;
    if (!seller && row.form_data) {
      const data = await jsonObject(db, row.form_data);
      const uid =
        data.formSellerId || (row.author_sales && row.form_author);
      if (uid)
        seller =
          row.author_label ||
          (
            await db
              .prepare("SELECT display_name FROM app__employees WHERE id=?")
              .bind(uid)
              .first()
          )?.display_name;
    }
    if (
      !seller &&
      !["", "false"].includes(
        String(printed?.standaloneBook ?? draft?.standaloneBook ?? ""),
      )
    )
      seller = row.author;
    items.push({
      record: row.record,
      version: row.version,
      draft,
      changed: timestamp(row.changed),
      printed,
      revision: row.revision,
      issuedAt: timestamp(row.finalized_at),
      signed: !!row.signed,
      seller: seller || null,
      company: scope.brand,
    });
    if (printed) scans.push({target:scanTarget(row,printed),result:items.at(-1)});
  }
  await attachLastScans(db, scans);
  return items;
}
