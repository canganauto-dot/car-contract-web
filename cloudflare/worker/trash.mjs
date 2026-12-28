import { branchPolicy, canIssue } from "./access.mjs";
import { agencyBranches, northernCompany } from "./agency-access.mjs";
import { AuthError } from "./auth.mjs";
import { Conflict } from "./management.mjs";
import { jsonObject, unpack } from "./data.mjs";
import { atomic, expect } from "./transaction.mjs";
import { trashRow, agencyMutation } from "./form-changes.mjs";
import { timestampUTC, same } from "./workspace.mjs";
import { revisionData } from "./archive.mjs";
import { printedCodes } from "./printed-codes.mjs";

const deny = () => {
  throw new AuthError(403);
};
const conflict = (message, version) => {
  const e = new Conflict();
  if (message) e.message = message;
  e.archiveDraftVersion = version;
  throw e;
};
const stmt = (db, sql, ...args) => db.prepare(sql).bind(...args);
const changed = (db) => expect(db, "changes()=1");
const iso = (t) => t.replace(" ", "T").replace(/([+-]\d\d)$/, "$1:00");
const adminOrContracts = (g) =>
  g?.member &&
  (g.manager || g.department === "contracts") &&
  g.department !== "hr";
const agencyAccess = (g) => !!(g?.contracts && g.archive && g.writing);
const audit = (db, g, id, action, type, key, now, detail = {}) =>
  stmt(
    db,
    `INSERT INTO app__audit_events(company_id,branch_id,actor_id,action,entity_type,entity_id,occurred_at,detail)
 VALUES(?,?,?,?,?,?,?,?)`,
    g.company,
    g.branch,
    id,
    action,
    type,
    key,
    now,
    JSON.stringify(detail),
  );

export async function listTrash(db, id, p) {
  const requested = await branchPolicy(db, id, p.company);
  if (
    ![...requested.values()].some(
      (g) => g.member && (adminOrContracts(g) || g.department === "management"),
    )
  )
    deny();
  const { results: brands } = await stmt(
    db,
    `SELECT co.code FROM app__companies root JOIN app__companies co ON root.id=co.id OR (root.shared_brand AND co.shared_brand)
 WHERE root.code=? AND root.active AND co.active`,
    p.company,
  ).all();
  const access = {};
  for (const { code } of brands) {
    const policies =
      code === p.company ? requested : await branchPolicy(db, id, code);
    for (const [branch, g] of policies)
      if (adminOrContracts(g))
        access[branch] = { documents: true, archive: g.archive, agency: false, purge: g.admin };
    const agencies = await agencyBranches(db, policies, code === northernCompany);
    for (const [branch,g] of agencies) if (agencyAccess(g)) {
      access[branch] ??= { documents:false, archive:false, purge:g.admin };
      access[branch].agency = true;
    }
  }
  let before = "9999-12-31 23:59:59+00";
  if (p.before != null) {
    if (
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|\+00:00)$/.test(
        p.before,
      ) ||
      typeof p.cursor !== "string"
    )
      throw new AuthError(400);
    before = p.before.replace("T", " ").replace(/(Z|\+00:00)$/, "+00");
  }
  const { results } = await stmt(
    db,
    `SELECT t.id,t.kind,t.caption,t.removed_at,t.expires_at,c.code company,b.name branch,json_extract(a.value,'$.purge') can_purge
 FROM contract_private__trash t JOIN json_each(?) a ON a.key=t.branch_id
 JOIN app__branches b ON b.id=t.branch_id AND b.company_id=t.company_id JOIN app__companies c ON c.id=b.company_id
 WHERE (CASE WHEN t.kind='agency' THEN json_extract(a.value,'$.agency')
          ELSE json_extract(a.value,'$.documents') AND (t.kind='form' OR json_extract(a.value,'$.archive')) END)
   AND t.expires_at>? AND (t.removed_at,t.id)<(?,?)
 ORDER BY t.removed_at DESC,t.id DESC LIMIT 100`,
    JSON.stringify(access),
    timestampUTC(),
    before,
    p.cursor ?? "",
  ).all();
  return results.map((r) => ({
    ...r,
    can_purge: !!r.can_purge,
    removed_at: iso(r.removed_at),
    expires_at: iso(r.expires_at),
  }));
}

const lookup = async (db, record) =>
  stmt(
    db,
    `SELECT a.company_id,a.branch_id,w.version,w.draft_owner,w.draft,w.deleted_draft,w.draft_removed_at,
 c.id AS doc,c.kind,c.current_revision_id,c.archive_removed_at,c.voided_at,r.custom_fields,r.issued_form_id,r.revision_no
 FROM contract_private__reservations a JOIN contract_private__workspace_records w ON w.client_key=a.client_key
 LEFT JOIN app__contracts c ON c.client_key=a.client_key AND c.company_id=a.company_id AND c.branch_id=a.branch_id
 LEFT JOIN app__revisions r ON r.id=c.current_revision_id AND r.contract_id=c.id AND r.state='finalized' WHERE a.client_key=?`,
    record,
  ).first();

function retireCodes(db, ids, now) {
  const jobs = [];
  for (const q of ids)
    jobs.push(
      stmt(
        db,
        `UPDATE public__ownership_qr SET approved=0,archive_removed_at=?,revision=revision+1
 WHERE id=? AND archive_removed_at IS NULL AND revision=?`,
        now,
        q.id,
        q.revision,
      ),
      changed(db),
    );
  return jobs;
}
async function draftTrash(db, row, id, g, p, now) {
  if (!row.draft) conflict();
  const data = await jsonObject(db, row.draft);
  return [
    trashRow(
      db,
      g,
      "draft",
      p.record,
      data,
      { owner: row.draft_owner, draft: data, version: row.version + 1 },
      now,
    ),
    stmt(
      db,
      `UPDATE contract_private__workspace_records SET deleted_draft=draft,draft=NULL,draft_owner=NULL,
 draft_removed_at=?,deleted_by=?,modified=?,version=version+1 WHERE client_key=? AND version=? AND draft_owner=?`,
      now,
      id,
      now,
      p.record,
      row.version,
      row.draft_owner,
    ),
    changed(db),
  ];
}

export async function removeDocument(db, id, p) {
  const r = await lookup(db, p.record);
  const g = (await branchPolicy(db, id, p.company)).get(r?.branch_id);
  if (!g?.member || g.company !== r.company_id || g.department === "hr") deny();
  const now = timestampUTC(),
    jobs = [];
  if (r.version !== p.version || r.voided_at || r.archive_removed_at)
    conflict();
  if (p.action === "remove" || p.action === "trash_staff_draft") {
    if (
      p.action === "remove" ? !g.contracts || r.draft_owner !== id : !g.manager
    )
      deny();
    jobs.push(
      ...(await draftTrash(db, r, id, g, p, now)),
      audit(db, g, id, p.action, "workspace_records", p.record, now),
    );
  } else {
    if (!g.archive || !adminOrContracts(g) || !r.current_revision_id) deny();
    if (
      r.current_revision_id !== p.revision ||
      (p.closeDraftVersion != null && p.closeDraftVersion !== r.version)
    )
      conflict();
    const data = await revisionData(db, r);
    if (!(await canIssue(db, g, data))) deny();
    if (r.draft) {
      if (r.draft_owner !== id && g.manager) {
        if (p.closeDraftVersion !== r.version)
          conflict("للمستند مسودة تعديل تخص موظفاً آخر.", r.version);
      } else if (r.draft_owner !== id || p.discardOwnDraft !== true)
        conflict("يجب إنهاء المسودة المفتوحة قبل حذف المستند.");
      jobs.push(...(await draftTrash(db, r, id, g, p, now)));
    } else
      jobs.push(
        stmt(
          db,
          "UPDATE contract_private__workspace_records SET version=version+1 WHERE client_key=? AND version=? AND draft IS NULL",
          p.record,
          r.version,
        ),
        changed(db),
      );
    const { results: codes } = await stmt(
      db,
      "SELECT id,approved,revision FROM public__ownership_qr WHERE company=? AND branch_id=? AND record_key=? AND archive_removed_at IS NULL",
      p.company,
      g.branch,
      p.record,
    ).all();
    const { results: forms } = await stmt(
      db,
      `SELECT id FROM contract_private__sales_forms WHERE contract_key=? AND company_id=? AND branch_id=? AND first_release IS NULL AND published IS NULL AND removed_at IS NULL`,
      p.record,
      g.company,
      g.branch,
    ).all();
    jobs.push(
      trashRow(
        db,
        g,
        "document",
        p.record,
        data,
        {
          removed: iso(now),
          revision: p.revision,
          codes,
          forms: forms.map((f) => f.id),
        },
        now,
      ),
      stmt(
        db,
        "UPDATE app__contracts SET archive_removed_at=? WHERE id=? AND current_revision_id=? AND archive_removed_at IS NULL",
        now,
        r.doc,
        p.revision,
      ),
      changed(db),
      ...retireCodes(db, codes, now),
      expect(
        db,
        "NOT EXISTS (SELECT 1 FROM public__ownership_qr WHERE company=? AND branch_id=? AND record_key=? AND archive_removed_at IS NULL)",
        p.company,
        g.branch,
        p.record,
      ),
    );
    for (const f of forms)
      jobs.push(
        stmt(
          db,
          "UPDATE contract_private__sales_forms SET removed_at=?,changed=?,version=version+1 WHERE id=? AND first_release IS NULL AND published IS NULL AND removed_at IS NULL",
          now,
          now,
          f.id,
        ),
        changed(db),
      );
    jobs.push(
      audit(db, g, id, "remove_issued", "contracts", r.doc, now, {
        revision: p.revision,
        discardedOwnDraft: !!r.draft && r.draft_owner === id,
        closedDraftOwner: r.draft_owner,
        closedDraftVersion: r.draft ? r.version : null,
      }),
    );
  }
  await atomic(db, jobs);
  return { version: r.version + 1 };
}

export async function removeTransfer(db, id, p) {
  const row = await stmt(
    db,
    "SELECT * FROM cf_transfer_register WHERE id=? AND company=?",
    p.id,
    p.company,
  ).first();
  const g = (await branchPolicy(db, id, p.company)).get(row?.branch_id);
  if (!g?.archive || !adminOrContracts(g) || g.company !== row.company_id)
    deny();
  if (
    ((row.paper_only || p.archiveRevision != null) &&
      p.archiveRevision !== row.revision_id) ||
    (!row.paper_only && row.revision !== p.revision)
  )
    conflict();
  if (row.standalone && row.revision_id) {
    const doc = await lookup(db, row.record);
    return removeDocument(db, id, {
      record: row.record,
      company: p.company,
      action: "remove_issued",
      version: p.documentVersion ?? doc?.version,
      revision: row.revision_id,
      closeDraftVersion: p.closeDraftVersion,
      discardOwnDraft: p.discardOwnDraft === true && p.documentVersion != null,
    });
  }
  const now = timestampUTC();
  const codes = row.paper_only
    ? []
    : (
        await stmt(
          db,
          `SELECT id,revision,approved FROM public__ownership_qr WHERE company=? AND branch_id=? AND record_key=? AND archive_removed_at IS NULL
 AND (id=? OR (ownership_letter AND sheet_key=?))`,
          row.company,
          row.branch_id,
          row.record,
          p.id,
          row.sheet_key,
        ).all()
      ).results;
  const jobs = [
    expect(
      db,
      "EXISTS(SELECT 1 FROM cf_transfer_register WHERE id=? AND revision_id IS ? AND revision IS ? AND unit_id=?)",
      p.id,
      row.revision_id,
      row.revision,
      row.unit_id,
    ),
    trashRow(
      db,
      g,
      "transfer",
      row.record,
      { bookTitle: row.title || "نقل ملكية" },
      { unit: row.unit_id, paper: !!row.revision_id, codes },
      now,
    ),
  ];
  if (row.revision_id)
    jobs.push(
      stmt(
        db,
        "INSERT INTO contract_private__removed_transfer_units(unit_id,removed_by,removed_at) VALUES(?,?,?)",
        row.unit_id,
        id,
        now,
      ),
    );
  jobs.push(
    ...retireCodes(db, codes, now),
    audit(
      db,
      g,
      id,
      p.action,
      row.paper_only ? "transfer_print" : "document_qr",
      p.id,
      now,
      {
        archiveRevision: row.revision_id,
        revision: row.revision == null ? null : row.revision + 1,
        was_approved: !!row.approved,
      },
    ),
  );
  await atomic(db, jobs);
  return true;
}

export async function savePrevious(db, g, brand, record, old, now) {
  const data = await revisionData(db, old);
  const snapshot = await printedCodes(db, brand, g.branch, record, old, data);
  const codes = [
    ...new Map(
      snapshot.codes.map(({ id, details, letter, sheet, fingerprint }) => [
        id,
        { id, details, letter, sheet, fingerprint },
      ]),
    ).values(),
  ];
  for (const q of codes) {
    if (q.details != null) q.details = JSON.parse(await unpack(db, q.details));
    if (q.letter) q.letter = JSON.parse(await unpack(db, q.letter));
  }
  return trashRow(
    db,
    g,
    "revision",
    record,
    data,
    { revision: old.current_revision_id, codes },
    now,
  );
}

const copies = {
  revision_finance:
    "mode,currency,total,initial_amount,initial_date,installment_count,installment_amount,first_due_date,interval_months,phase_count,phase_amount,cash_split,balance_due_date,exchange_payer,payment_note",
  revision_parties:
    "role,customer_id,full_name,legal_capacity,identity_number,identity_issuer,identity_date,address,district,street,house,phone,job",
  revision_vehicles:
    "role,vehicle_id,vin,make,model_name,model_year,color,plate,mileage,keys_count,purchase_date,waiver_date",
  revision_table_rows:
    "table_key,row_no,cells,quantity,unit_price,catalog_item_id",
  payment_schedule: "ordinal,kind,label,amount,due_date",
  promissory_notes: "obligor,part,amount,due_date",
};
const uuidSQL =
  "lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-8'||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6)))";

async function restoreRevision(db, id, t, g, r, payload, now, brand) {
  const old = await stmt(
    db,
    "SELECT * FROM app__revisions WHERE id=? AND contract_id=? AND state='finalized'",
    payload.revision,
    r.doc,
  ).first();
  if (
    !old ||
    r.draft ||
    r.archive_removed_at ||
    r.current_revision_id === old.id
  )
    conflict();
  if (!(await canIssue(db, g, await revisionData(db, old)))) deny();
  const next = crypto.randomUUID();
  // Clone immutable values inside D1, including the original finance schedule and print configuration.
  const jobs = [
    await savePrevious(db, g, brand, t.record, r, now),
    stmt(
      db,
      `UPDATE contract_private__workspace_records SET version=version+1,modified=? WHERE client_key=? AND version=? AND draft IS NULL`,
      now,
      t.record,
      r.version,
    ),
    changed(db),
    stmt(
      db,
      `INSERT INTO app__revisions(id,company_id,branch_id,contract_id,revision_no,previous_revision_id,state,lock_version,correction_reason,
 template_version_id,contract_date,contract_time,date_manually_set,time_manually_set,timezone,branding_company_id,company_snapshot,
 organizer_snapshot,notes,transfer_note,warranty_years,no_warranty,custom_fields,print_options,legacy_import,calculation_version,
 finalized_by,finalized_at,content_sha256,print_layout_digest,issued_form_id)
 SELECT ?,company_id,branch_id,contract_id,?,?,'finalized',1,'استعادة نسخة سابقة',template_version_id,contract_date,contract_time,date_manually_set,time_manually_set,
 timezone,branding_company_id,company_snapshot,organizer_snapshot,notes,transfer_note,warranty_years,no_warranty,custom_fields,print_options,
 legacy_import,calculation_version,?,?,content_sha256,print_layout_digest,issued_form_id FROM app__revisions WHERE id=?`,
      next,
      r.revision_no + 1,
      r.current_revision_id,
      id,
      now,
      old.id,
    ),
    changed(db),
  ];
  for (const [table, cols] of Object.entries(copies)) {
    const auto = table !== "revision_finance";
    jobs.push(
      stmt(
        db,
        `INSERT INTO app__${table}(${auto ? "id," : ""}company_id,branch_id,revision_id,${cols}) SELECT ${auto ? uuidSQL + "," : ""}company_id,branch_id,?,${cols} FROM app__${table} WHERE revision_id=?`,
        next,
        old.id,
      ),
    );
  }
  jobs.push(
    stmt(
      db,
      "INSERT INTO cf_revision_index SELECT ?,fields,organizer FROM cf_revision_index WHERE revision_id=?",
      next,
      old.id,
    ),
    stmt(
      db,
      "INSERT INTO cf_large_revision_keys SELECT ?,book,verification_codes FROM cf_large_revision_keys WHERE revision_id=?",
      next,
      old.id,
    ),
    stmt(
      db,
      `INSERT INTO contract_private__transfer_prints(revision_id,page_id,title,entry_id) SELECT ?,page_id,title,${uuidSQL} FROM contract_private__transfer_prints WHERE revision_id=?`,
      next,
      old.id,
    ),
    stmt(
      db,
      "INSERT INTO contract_private__restored_revisions(revision_id,source_id) VALUES(?,coalesce((SELECT source_id FROM contract_private__restored_revisions WHERE revision_id=?),?))",
      next,
      old.id,
      old.id,
    ),
    stmt(
      db,
      "UPDATE app__contracts SET current_revision_id=? WHERE id=? AND current_revision_id=? AND archive_removed_at IS NULL",
      next,
      r.doc,
      r.current_revision_id,
    ),
    changed(db),
  );
  for (const q of payload.codes ?? []) {
    jobs.push(
      stmt(
        db,
        `UPDATE public__ownership_qr SET details=?,sheet_key=?,fingerprint=?,revision=revision+1 WHERE id=? AND company=? AND branch_id=? AND record_key=? AND archive_removed_at IS NULL`,
        q.details == null ? null : JSON.stringify(q.details),
        q.sheet,
        q.fingerprint,
        q.id,
        brand,
        g.branch,
        t.record,
      ),
    );
    // Apply private fields only when the scoped public row was restored.
    // A legacy revision with no private letter must not expose newer fields.
    if (Array.isArray(q.letter))
      jobs.push(
        stmt(
          db,
          `INSERT INTO contract_private__ownership_letter_content(id,fields)
           SELECT ?,? WHERE changes()=1
           ON CONFLICT(id) DO UPDATE SET fields=excluded.fields`,
          q.id,
          JSON.stringify(q.letter),
        ),
      );
    else if (q.letter === null)
      jobs.push(
        stmt(
          db,
          "DELETE FROM contract_private__ownership_letter_content WHERE id=? AND changes()=1",
          q.id,
        ),
      );
  }
  jobs.push(
    audit(db, g, id, "restore_revision", "revisions", next, now, {
      source: old.id,
      previous: r.current_revision_id,
    }),
  );
  return jobs;
}

export async function manageTrash(db, id, p) {
  const now = timestampUTC();
  const t = await stmt(
    db,
    "SELECT * FROM contract_private__trash WHERE id=? AND expires_at>?",
    p.id,
    now,
  ).first();
  if (!t) conflict();
  const policies = await branchPolicy(db, id, p.company);
  const g = (t.kind === "agency"
    ? await agencyBranches(db, policies, p.company === northernCompany)
    : policies).get(t.branch_id);
  if (
    (t.kind === "agency" ? !agencyAccess(g) : !adminOrContracts(g)) ||
    g.company !== t.company_id ||
    (t.kind !== "form" && !g.archive) ||
    (p.action === "trash_purge" && !g.admin)
  )
    deny();
  const x = await jsonObject(db, t.payload);
  const jobs = [
    stmt(
      db,
      "DELETE FROM contract_private__trash WHERE id=? AND expires_at>?",
      t.id,
      now,
    ),
    changed(db),
  ];
  if (p.action === "trash_restore") {
    if (t.kind === "agency") {
      if (x.form) {
        const source = await stmt(db,`SELECT f.data,f.version,c.code FROM contract_private__sales_forms f
          JOIN app__companies c ON c.id=f.company_id WHERE f.id=?`, x.form).first();
        if (!source) conflict();
        // A linked form may be stored under another brand. For an issued
        // contract use the same immutable receipt as the agency register.
        const receipt = x.receipt && await stmt(db,
          "SELECT company_id,branch_id,custom_fields,issued_form_id FROM app__revisions WHERE id=?",x.receipt).first();
        if (x.receipt && !receipt) conflict();
        const data = receipt ? await revisionData(db,receipt) : await jsonObject(db, source.data);
        const printed = data.printCompanyId || data.companyId || source.code;
        if ((printed===northernCompany)!==(p.company===northernCompany)) conflict();
        jobs.push(expect(db,"EXISTS(SELECT 1 FROM contract_private__sales_forms WHERE id=? AND version=?)",x.form,source.version));
      }
      if (x.form) jobs.push(
        stmt(db,`DELETE FROM cf_agency_form_exclusions WHERE form_id=? AND EXISTS(
          SELECT 1 FROM contract_private__sales_forms f JOIN app__branches b ON b.id=f.branch_id
          WHERE f.id=? AND b.code=? AND f.removed_at IS NULL AND f.rejected_at IS NULL)`,
          x.form,x.form,g.code),
        changed(db),
      );
      jobs.push(stmt(db,`INSERT INTO contract_private__agency_items
        (id,workspace,branch_id,form_id,receipt,overrides,received,completed,memo,active,version,created_at)
        VALUES(?,?,?,?,?,?,?,?,?,1,?,?)`,t.record,g.company,g.branch,x.form,x.receipt,
        x.overrides,x.received,x.completed,x.memo,x.version+1,x.created));
      if (x.received) jobs.push(stmt(db,"INSERT INTO cf_agency_selection(item_id) VALUES(?)",t.record));
    } else if (t.kind === "form") {
      const form = await stmt(
        db,
        "SELECT * FROM contract_private__sales_forms WHERE id=? AND branch_id=? AND company_id=?",
        t.record,
        g.branch,
        g.company,
      ).first();
      if (
        !form?.removed_at ||
        Date.parse(iso(form.removed_at)) !== Date.parse(x.removed)
      )
        conflict();
      jobs.push(
        stmt(
          db,
          "UPDATE contract_private__sales_forms SET removed_at=NULL,changed=?,version=version+1 WHERE id=? AND version=? AND removed_at=?",
          now,
          t.record,
          form.version,
          form.removed_at,
        ),
        changed(db),
      );
      if (form.published)
        jobs.push(
          ...(await agencyMutation(
            db,
            g,
            {
              ...form,
              removed_at: null,
              data: await jsonObject(db, form.data),
            },
            now,
          )),
        );
    } else {
      const r = await lookup(db, t.record);
      if (r && (r.branch_id !== g.branch || r.company_id !== g.company)) deny();
      if (
        (!r && t.kind !== "transfer") ||
        r?.voided_at ||
        (r?.archive_removed_at && t.kind !== "document")
      )
        conflict();
      const data =
        t.kind === "transfer"
          ? { standaloneBook: "0" }
          : t.kind === "draft"
            ? x.draft
            : await revisionData(db, r);
      if (!(await canIssue(db, g, data))) deny();
      if (t.kind === "document") {
        if (
          !r.archive_removed_at ||
          Date.parse(iso(r.archive_removed_at)) !== Date.parse(x.removed) ||
          r.current_revision_id !== x.revision
        )
          conflict();
        jobs.push(
          stmt(
            db,
            "UPDATE app__contracts SET archive_removed_at=NULL WHERE id=? AND current_revision_id=? AND archive_removed_at=?",
            r.doc,
            x.revision,
            r.archive_removed_at,
          ),
          changed(db),
          stmt(
            db,
            "UPDATE contract_private__workspace_records SET version=version+1 WHERE client_key=? AND version=?",
            t.record,
            r.version,
          ),
          changed(db),
          stmt(
            db,
            `UPDATE contract_private__sales_forms SET removed_at=NULL,changed=?,version=version+1 WHERE contract_key=? AND company_id=? AND branch_id=? AND removed_at=? AND id IN(SELECT value FROM json_each(?))`,
            now,
            t.record,
            g.company,
            g.branch,
            r.archive_removed_at,
            JSON.stringify(x.forms ?? []),
          ),
        );
      } else if (t.kind === "draft") {
        if (
          !r.deleted_draft ||
          !same(x.draft, await jsonObject(db, r.deleted_draft))
        )
          conflict();
        jobs.push(
          stmt(
            db,
            `UPDATE contract_private__workspace_records SET draft=deleted_draft,draft_owner=?,deleted_draft=NULL,draft_removed_at=NULL,version=version+1,modified=?
       WHERE client_key=? AND version=? AND draft IS NULL AND draft_removed_at IS NOT NULL AND deleted_draft IS NOT NULL`,
            x.owner,
            now,
            t.record,
            r.version,
          ),
          changed(db),
        );
      } else if (t.kind === "revision")
        jobs.push(
          ...(await restoreRevision(db, id, t, g, r, x, now, p.company)),
        );
      else if (t.kind === "transfer") {
        if (x.paper)
          jobs.push(
            stmt(
              db,
              "DELETE FROM contract_private__removed_transfer_units WHERE unit_id=?",
              x.unit,
            ),
            changed(db),
          );
      } else conflict();
      if (t.kind === "transfer" || t.kind === "document")
        for (const q of x.codes ?? []) {
          jobs.push(
            stmt(
              db,
              `UPDATE public__ownership_qr SET archive_removed_at=NULL,approved=?,revision=revision+1
      WHERE id=? AND company=? AND branch_id=? AND record_key=? AND archive_removed_at IS NOT NULL AND revision=?`,
              q.approved ? 1 : 0,
              q.id,
              p.company,
              g.branch,
              t.record,
              q.revision + 1,
            ),
          );
        }
    }
  } else if (p.action === "trash_purge") {
    if (t.kind === "draft") jobs.push(releaseDraft(db, t.record));
  } else deny();
  jobs.push(
    audit(db, g, id, p.action, "trash", p.id, now, {
      record: t.record,
      kind: t.kind,
    }),
  );
  await atomic(db, jobs);
  return true;
}
const releaseDraft = (db, key) =>
  stmt(
    db,
    `UPDATE contract_private__workspace_records SET deleted_draft=NULL WHERE client_key=? AND NOT EXISTS(
 SELECT 1 FROM contract_private__trash WHERE kind='draft' AND record=?)`,
    key,
    key,
  );
export async function expireTrash(env) {
  if (env.WRITE_MODE !== "enabled") return;
  const db = env.DB,
    now = timestampUTC();
  const { results } = await stmt(
    db,
    "SELECT id,kind,record FROM contract_private__trash WHERE expires_at<=? ORDER BY expires_at LIMIT 150",
    now,
  ).all();
  if (results.length)
    await atomic(db, [
      stmt(
        db,
        "DELETE FROM contract_private__trash WHERE expires_at<=? AND id IN (SELECT value FROM json_each(?))",
        now,
        JSON.stringify(results.map((r) => r.id)),
      ),
      ...results
        .filter((r) => r.kind === "draft")
        .map((r) => releaseDraft(db, r.record)),
    ]);
}
