import {
  activeContractData,
  paymentConflict,
} from "../../supabase/functions/contract-access/money.js";
import { formFields } from "./form-fields.mjs";
import { northernCompany } from "./agency-access.mjs";
import { canWithdrawForm, editorLink, formEditDeadline, hrReviewScope } from "./forms.mjs";
import { stillAdmin } from "./accounts.mjs";
import { planClaim } from "./numbers.mjs";
import { canWriteBrand, branchPolicy, canIssue } from "./access.mjs";
import { AuthError } from "./auth.mjs";
import { Conflict, sellers } from "./management.mjs";
import { hasDepartmentSQL, hasSales } from "./departments.mjs";
import { same, timestampUTC } from "./workspace.mjs";
import { atomic, expect } from "./transaction.mjs";
import { jsonObject, sha256, unpack } from "./data.mjs";
const validId = (id) =>
  typeof id === "string" &&
  /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id);
const iso = (s) => s?.replace(" ", "T").replace(/\+00$/, "+00:00") ?? null;
const text = JSON.stringify;
const deny = () => {
  throw new AuthError(403);
};
const invalid = () => {
  throw new AuthError(400);
};
const fullName = (name) =>
  /^[^\s0-9٠-٩]+(?:\s+[^\s0-9٠-٩]+)+$/.test((name ?? "").trim());
// The editor fills in empty inputs and print metadata that may not exist on
// a sales form. Those differences alone must not invalidate an approval.
const comparableFields = (d) =>
  Object.fromEntries(
    Object.entries(d).filter(
      ([key, value]) =>
        value !== "" && value != null &&
        !(key === "bookValues" && !Object.keys(value).length) &&
        ![
          "companyId",
          "formPhotos",
          "formSellerName",
          "printCompanyId",
        ].includes(key),
    ),
  );
export function sameEditorForm(before, after) {
  return same(comparableFields(before), comparableFields(after));
}
const debtPrefix = "ذمة المركبة القديمة: ";
// Conversion puts the debt in contract notes and hides the form-only fields.
// Apply the inverse mapping for both manual publication and a confirmed print.
export function keepFormDetails(d, old, source) {
  delete d.formPhotos;
  if (old?.data.formPhotos) d.formPhotos = old.data.formPhotos;
  if (!old?.published) return;
  const prior = old.data;
  delete d.formSellerId;
  if (prior.formSellerId) d.formSellerId = prior.formSellerId;
  if (prior.formSellerName) d.formSellerName = prior.formSellerName;
  if (prior.customerPhoto && !d.customerPhoto && source.customerPhoto !== "")
    d.customerPhoto = prior.customerPhoto;
  if (prior.formInstallmentNote != null && d.formInstallmentNote == null)
    d.formInstallmentNote = prior.formInstallmentNote;
  if (d.contractType === "exchange" && prior.exchangeOldDebt != null) {
    d.exchangeOldDebt ??= prior.exchangeOldDebt;
    const debt = String(prior.exchangeOldDebt).trim();
    if (debt && d.notes) {
      const lines = String(d.notes).split(/\r?\n/);
      const index = lines.lastIndexOf(debtPrefix + debt);
      if (index >= 0) {
        lines.splice(index, 1);
        d.notes = lines.join("\n");
      }
    }
  }
}
const resetReview = {
  approved: null,
  approver: null,
  approver_label: null,
  approval_note: null,
};
export function markCorrected(row, now) {
  Object.assign(row, resetReview, {
    rejected_at: null,
    rejection_note: null,
    rejected_by: null,
    republished_at: now,
  });
}
const snapshotDates =
  "changed published approved created_at republished_at removed_at rejected_at first_release".split(
    " ",
  );
const fields =
  "id company_id branch_id author data version changed published approved approver contract_key author_label approver_label created_at approval_note republished_at removed_at rejected_at rejection_note rejected_by first_release editor_origin original_author".split(
    " ",
  );

export function needsAgency(data, policy = {}) {
  if (data.agencyChoice === "yes" || data.agencyChoice === "no")
    return data.agencyChoice === "yes";
  const value = String(data.formFees ?? "")
    .replace(/[٠-٩۰-۹]/g, (x) => String(x.charCodeAt(0) % 16))
    .replace(/[,،٬.\s]/g, "");
  if (!/^[0-9]{1,24}$/.test(value)) return false;
  const n = Number(value),
    dinar = n < 1000 ? n * 1000 : n;
  return (
    dinar >= (policy.minimum ?? 500000) &&
    (policy.maximum == null || dinar <= policy.maximum)
  );
}
export async function agencyMutation(db, grant, row, now, receipt = null) {
  const policy = await db
    .prepare(
      "SELECT minimum,maximum,version FROM contract_private__agency_preferences WHERE workspace=?",
    )
    .bind(grant.workspace)
    .first();
  const active =
    row.published &&
    !row.removed_at &&
    !row.rejected_at &&
    needsAgency(row.data, policy ?? {});
  const changes = [
    expect(
      db,
      "coalesce((SELECT version FROM contract_private__agency_preferences WHERE workspace=?),0)=?",
      grant.workspace,
      policy?.version ?? 0,
    ),
  ];
  if (active) {
    // Shared form ownership is independent of the company selected for print.
    const regional = (row.data.printCompanyId || row.data.companyId || grant.brand) === northernCompany;
    const base = await db
      .prepare(
        regional ? `SELECT b.id,b.company_id FROM app__branches b JOIN app__companies c ON c.id=b.company_id
          WHERE b.code=? AND c.code=? AND b.active AND c.active AND c.shared_brand` :
        "SELECT id,company_id FROM app__branches WHERE code=? AND company_id=? AND active=1",
      )
      .bind(grant.code, regional ? northernCompany : grant.workspace)
      .first();
    if (!base) deny();
    changes.push(
      db
        .prepare(
          `INSERT INTO contract_private__agency_items(id,workspace,branch_id,form_id,receipt,overrides,received,completed,memo,active,version,created_at)
 SELECT ?,?,?,?,?,'{}',0,0,'',1,1,? WHERE NOT EXISTS(SELECT 1 FROM cf_agency_form_exclusions WHERE form_id=?)
 ON CONFLICT(form_id) DO UPDATE SET active=1,receipt=excluded.receipt,branch_id=excluded.branch_id,
 overrides=CASE WHEN workspace=excluded.workspace THEN overrides ELSE '{}' END,
 memo=CASE WHEN workspace=excluded.workspace THEN memo ELSE '' END,
 received=CASE WHEN workspace=excluded.workspace THEN received ELSE 0 END,
 completed=CASE WHEN workspace=excluded.workspace THEN completed ELSE 0 END,
 workspace=excluded.workspace,version=version+1 WHERE batch_id IS NULL`,
        )
        .bind(
          crypto.randomUUID(),
          base.company_id,
          base.id,
          row.id,
          receipt,
          now,
          row.id,
        ),
    );
  } else
    changes.push(
      db
        .prepare(
          "UPDATE contract_private__agency_items SET active=0,version=version+1 WHERE form_id=? AND active=1 AND batch_id IS NULL",
        )
        .bind(row.id),
    );
  return changes;
}
async function photoWrites(db, row, provided, old) {
  const refs = row.data.formPhotos;
  if (refs === undefined) return [];
  if (
    !Array.isArray(refs) ||
    refs.length > 24 ||
    new Set(refs.map((r) => r.id)).size !== refs.length
  )
    invalid();
  const tasks = [];
  for (const ref of refs) {
    if (!validId(ref.id) || !["identity", "vin"].includes(ref.kind)) invalid();
    const current = await db
      .prepare(
        "SELECT kind,jpeg FROM contract_private__form_photos WHERE id=? AND form_id=?",
      )
      .bind(ref.id, row.id)
      .first();
    const image = provided?.[ref.id];
    if ((!current && !image) || (current && current.kind !== ref.kind))
      invalid();
    if (image == null) continue;
    if (
      typeof image !== "string" ||
      image.length > 600000 ||
      !/^\/9j\/[0-9a-z+/]+=*$/i.test(image)
    )
      invalid();
    let bytes;
    try {
      bytes = Uint8Array.from(atob(image), (x) => x.charCodeAt(0));
    } catch {
      invalid();
    }
    if (
      bytes.length < 4 ||
      bytes[0] !== 255 ||
      bytes[1] !== 216 ||
      bytes[bytes.length - 2] !== 255 ||
      bytes[bytes.length - 1] !== 217
    )
      invalid();
    if (current) {
      if (
        (await sha256(new Uint8Array(await unpack(db, current.jpeg)))) !==
        (await sha256(bytes))
      )
        invalid();
    } else
      tasks.push(
        db
          .prepare(
            "INSERT INTO contract_private__form_photos(form_id,id,kind,jpeg) VALUES (?,?,?,?)",
          )
          .bind(row.id, ref.id, ref.kind, bytes.buffer),
      );
  }
  if (
    !row.first_release &&
    !row.contract_key &&
    !same(old?.data?.formPhotos, refs)
  )
    tasks.push(
      db
        .prepare(
          "DELETE FROM contract_private__form_photos WHERE form_id=? AND id NOT IN(SELECT value FROM json_each(?))",
        )
        .bind(row.id, text(refs.map((r) => r.id))),
    );
  return tasks;
}
export function pushEvents(db, row, kind, now, id) {
  const release = kind === "published" || kind === "updated";
  return db
    .prepare(
      `INSERT INTO contract_private__form_alerts(recipient,company_id,branch_id,form_id,version,kind,created_at,seen,event_actor_name)
 SELECT m.employee_id,m.company_id,?,?,?,?,?,0,CASE WHEN ? THEN (SELECT display_name FROM app__employees WHERE id=?) END
 FROM app__company_memberships m JOIN app__employees e ON e.id=m.employee_id AND e.active=1
 WHERE m.active=1 AND m.company_id=? AND (
   (?=1 AND (m.role='administrator' OR EXISTS(SELECT 1 FROM app__branch_memberships x WHERE x.employee_id=m.employee_id AND x.company_id=m.company_id AND x.active=1 AND x.role='branch_manager')))
   OR ((m.role='administrator' OR EXISTS(SELECT 1 FROM app__branch_memberships x WHERE x.employee_id=m.employee_id AND x.company_id=m.company_id AND x.branch_id=? AND x.active=1))
     AND ((? IN ('approved','published','updated') AND m.role!='administrator' AND (m.department='contracts' OR ${hasDepartmentSQL("m","finance")}))
     OR (? IN ('approved','rejected') AND m.employee_id=?)))
 ) ON CONFLICT DO NOTHING`,
    )
    .bind(
      row.branch_id,
      row.id,
      row.version,
      kind,
      now,
      +release,
      id,
      row.company_id,
      +release,
      row.branch_id,
      kind,
      kind,
      row.data.formSellerId || row.author,
    );
}
const rowSql = `SELECT f.*,e.display_name AS employee,co.code AS brand,b.name AS branch,
   EXISTS(SELECT 1 FROM app__contracts ct WHERE ct.client_key=f.contract_key AND ct.archive_removed_at IS NOT NULL) AS gone
 FROM contract_private__sales_forms f JOIN app__companies co ON co.id=f.company_id AND co.active=1
 JOIN app__employees e ON e.id=f.author JOIN app__branches b ON b.id=f.branch_id AND b.company_id=f.company_id`;
export function trashRow(db, scope, kind, record, data, payload, now) {
  const caption = [
    data.buyer ||
      data.externalBuyer ||
      data.externalSeller ||
      data.bookTitle ||
      "مستند",
    data.number,
  ]
    .filter(Boolean)
    .join(" · ");
  return db
    .prepare(
      `INSERT INTO contract_private__trash(id,company_id,branch_id,kind,record,caption,payload,removed_at,expires_at)
  VALUES(?,?,?,?,?,?,?,?,?)`,
    )
    .bind(
      crypto.randomUUID(),
      scope.company,
      scope.branch,
      kind,
      record,
      caption,
      text(payload),
      now,
      timestampUTC(Date.parse(iso(now)) + 259200000),
    );
}
export function historyRow(db, old, action, id, now) {
  const snapshot = Object.fromEntries(
    fields.map((k) => [
      k,
      snapshotDates.includes(k)
        ? iso(old[k])
        : k === "editor_origin"
          ? !!old[k]
          : old[k],
    ]),
  );
  Object.assign(snapshot, {
    company: old.brand,
    branch: old.branch,
    seller_name: old.author_label,
    author_name: old.author_label || old.employee,
    approved_by: old.approver_label,
  });
  return db
    .prepare(
      `INSERT INTO contract_private__form_history(form_id,version,recorded_at,actor,action,snapshot) VALUES(?,?,?,?,?,?)`,
    )
    .bind(old.id, old.version, now, id, action, text(snapshot));
}
export function changeRow(db, row, old) {
  const values = fields.map((k) =>
    k === "data" ? text(row.data) : (row[k] ?? null),
  );
  if (old)
    return db
      .prepare(
        "UPDATE contract_private__sales_forms SET " +
          fields
            .slice(1)
            .map((k) => k + "=?")
            .join(",") +
          " WHERE id=? AND version=? AND removed_at IS NULL AND company_id=? AND branch_id=? AND contract_key IS ?",
      )
      .bind(
        ...values.slice(1),
        row.id,
        old.version,
        old.company_id,
        old.branch_id,
        old.contract_key,
      );
  return db
    .prepare(
      "INSERT INTO contract_private__sales_forms(" +
        fields.join(",") +
        ") VALUES(" +
        fields.map(() => "?").join(",") +
        ")",
    )
    .bind(...values);
}
// Preserve a linked issued form before editing the live source. A rollback
// also rolls back sealing, the change history, alerts, and agency eligibility.
export function sealSource(db, old) {
  return db
    .prepare(
      `UPDATE contract_private__form_sources SET sealed=(SELECT data FROM contract_private__sales_forms WHERE id=?),live_form=NULL
 WHERE live_form=? AND sealed IS NULL`,
    )
    .bind(old.id, old.id);
}
async function resolveEditor(db, id, p) {
  const link = await editorLink(db, id, p);
  if (!link.available) deny();
  const ticket = await db
    .prepare(
      `SELECT r.company_id,r.branch_id,r.branch_name,w.draft,c.current_revision_id
 FROM contract_private__reservations r LEFT JOIN app__contracts c ON c.client_key=r.client_key
 LEFT JOIN contract_private__workspace_records w ON w.client_key=r.client_key
 WHERE r.client_key=? AND c.archive_removed_at IS NULL`,
    )
    .bind(p.editorRecord)
    .first();
  const scope = (await branchPolicy(db, id, p.company)).get(ticket?.branch_id);
  if (
    !scope?.contracts ||
    !scope.formWriting ||
    scope.company !== ticket.company_id
  )
    deny();
  if (ticket.current_revision_id) {
    if (!scope.archive || !(scope.manager || scope.department === "contracts"))
      deny();
    if (
      p.editorRevision != null &&
      ticket.current_revision_id !== p.editorRevision
    )
      throw new Conflict();
  } else if (
    (await jsonObject(db, ticket.draft)).contractType !== p.data.contractType
  )
    invalid();
  return ticket;
}

export async function changeForm(db, id, p, assignment = null) {
  const now = timestampUTC(),
    editor = p.action === "form_publish" && !!p.editorRecord;
  const writes = ["form_save", "form_publish", "form_correct"].includes(
    p.action,
  );
  if (
    writes &&
    (!p.data ||
      typeof p.data !== "object" ||
      Array.isArray(p.data) ||
      text(p.data).length > 500000 ||
      !["cash", "installment", "exchange", "external"].includes(
        p.data.contractType,
      ))
  )
    invalid();
  if (
    (!editor && !validId(p.id)) ||
    !Number.isSafeInteger(p.version) ||
    p.version < 0
  )
    invalid();
  const link = editor ? await resolveEditor(db, id, p) : null;
  const old = await db
    .prepare(rowSql + (editor ? " WHERE f.contract_key=?" : " WHERE f.id=?"))
    .bind(editor ? p.editorRecord : p.id)
    .first();
  const action = editor && old?.published ? "form_correct" : p.action;
  if (
    (!old && action !== "form_save" && !editor) ||
    old?.removed_at ||
    (old?.gone && !old.first_release)
  )
    deny();
  if (old) old.data = await jsonObject(db, old.data);
  const company = editor && old ? old.brand : p.company;
  const origin = old
    ? (await branchPolicy(db, id, old.brand)).get(old.branch_id)
    : null;
  const desired =
    (action === "form_save" && p.branch) || old?.branch || link?.branch_name;
  const review = action === "form_approve" || action === "form_reject";
  const hr = review && (p.readAs === "hr" || !origin || origin.department === "hr")
    ? await hrReviewScope(db, id, p, old)
    : null;
  const grant = hr || (review && old.brand === company
    ? origin
    : [...(await branchPolicy(db, id, company)).values()].find(b => b.name === desired));
  if (!hr && (
    !grant?.member ||
    !["management", "contracts", "sales"].includes(grant.department) ||
    (old && !origin?.member)
  ))
    deny();
  if (
    (writes || action === "form_withdraw") &&
    (!grant.formWriting || (old && !origin.formWriting))
  )
    deny();
  const moved = old && old.branch_id !== grant.branch;
  if (
    moved &&
    (action !== "form_save" ||
      old.first_release ||
      old.contract_key ||
      old.author !== id ||
      grant.workspace !== origin.workspace ||
      (origin.code !== grant.code && (!origin.manager || !grant.manager)))
  )
    deny();
  const owner = old?.data.formSellerId || old?.author;
  const sale = hasSales(grant);
  const personal = canWithdrawForm(grant, old, id, owner);
  if (sale && !grant.contracts && old?.published && owner !== id) deny();
  const row = old
    ? { ...old }
    : {
        id: editor ? crypto.randomUUID() : p.id,
        author: id,
        editor_origin: +editor,
        contract_key: editor ? p.editorRecord : null,
        created_at: now,
        version: 0,
      };
  row.company_id = grant.company;
  row.branch_id = grant.branch;
  row.changed = now;
  const who = (
    await db
      .prepare(
        "SELECT display_name FROM app__employees WHERE id=? AND active=1",
      )
      .bind(id)
      .first()
  )?.display_name;
  if (!who) deny();
  let event = null,
    details = {},
    auditName = action;
  if (writes) {
    if (action === "form_correct") {
      if (
        !old.published ||
        !(
          personal ||
          editor ||
          grant.admin ||
          (grant.manager && old.rejected_at) ||
          (old.editor_origin &&
            old.author === id &&
            !old.rejected_at &&
            grant.contracts &&
            old.contract_key &&
            (
              await editorLink(db, id, {
                company,
                editorRecord: old.contract_key,
              })
            ).available)
        )
      )
        deny();
    } else if (
      old &&
      (old.rejected_at ||
        old.author !== id ||
        (old.published && action === "form_save"))
    )
      deny();
    if (
      action !== "form_save" &&
      paymentConflict({ ...p.data, standaloneBook: false })
    )
      invalid();
    const d = assignment
      ? { ...p.data }
      : formFields(
          action === "form_save" ? p.data : activeContractData(p.data, true),
        );
    d.companyId = company;
    if (editor && company !== p.company && !d.printCompanyId) d.printCompanyId = p.company;
    if (!canWriteBrand(grant, d)) deny();
    if (editor) keepFormDetails(d, old, p.data);
    else if (old?.data.formPhotos && !d.formPhotos)
      d.formPhotos = old.data.formPhotos;
    if (
      d.printCompanyId &&
      d.printCompanyId !== company &&
      !(await db
        .prepare(
          `SELECT 1 FROM app__companies c JOIN app__companies dest
    ON dest.active=1 AND dest.shared_brand=1 AND c.shared_brand=1 WHERE c.id=? AND dest.code=?`,
        )
        .bind(grant.company, d.printCompanyId)
        .first())
    )
      invalid();
    const seller = d.formSellerId || null,
      prior = old?.data.formSellerId || null;
    if (
      (old?.first_release || prior) &&
      prior !== seller &&
      !grant.admin &&
      !(!prior && seller === old.author)
    )
      deny();
    if (seller) {
      const valid = (
        await sellers(db, id, { company, branch: grant.name })
      ).find((e) => e.id === seller);
      if (!valid) invalid();
      row.author_label = valid.name;
    } else {
      if (
        action !== "form_save" &&
        grant.contracts &&
        d.contractType !== "external"
      )
        invalid();
      if (prior || (!row.author_label && action === "form_publish"))
        row.author_label = old?.employee || who;
    }
    if (
      action !== "form_save" &&
      ![d.buyer, d.externalBuyer, d.externalSeller].some((x) =>
        String(x ?? "").trim(),
      )
    )
      invalid();
    if (
      editor &&
      old?.published &&
      !old.rejected_at &&
      sameEditorForm(old.data, d)
    )
      return {
        version: old.version,
        published: true,
        available: true,
        unchanged: true,
      };
    if (
      old &&
      !moved &&
      action !== "form_correct" &&
      same(d, old.data) &&
      (action === "form_save" ? !old.published : old.published)
    ) {
      if (p.photoData) await photoWrites(db, old, p.photoData, old);
      return { version: old.version };
    }
    row.data = d;
    if (action === "form_publish") {
      if (
        old?.published ||
        (old?.first_release && !grant.admin && !(Date.now() < formEditDeadline(old))) ||
        (sale && !fullName(who))
      )
        deny();
      row.published = now;
      row.first_release ??= now;
      if (old?.first_release) row.republished_at = now;
      event = old?.first_release ? "updated" : "published";
    } else if (action === "form_correct") {
      markCorrected(row, now);
      event = "updated";
    }
  } else if (action === "form_approve") {
    if (
      !(grant.manager || hr) ||
      !old.published ||
      old.rejected_at ||
      (old.approved && old.approver !== id)
    )
      deny();
    const note = String(p.approval_note ?? "").trim();
    if (!note || note.length > 240 || !fullName(who)) invalid();
    if (old.version !== p.version) throw new Conflict();
    if (old.approved && note === old.approval_note)
      return { version: old.version };
    if (old.approved) {
      auditName = "approval_note_update";
      details = { previous: old.approval_note, note };
    } else event = "approved";
    Object.assign(row, {
      approved: old.approved || now,
      approver: id,
      approver_label: who,
      approval_note: note,
    });
  } else if (action === "form_reject") {
    if (!(grant.manager || hr) || !old.published || old.rejected_at) deny();
    const note = String(p.note ?? "").trim();
    if (!note || note.length > 240) invalid();
    Object.assign(row, resetReview, {
      rejected_at: now,
      rejected_by: id,
      rejection_note: note,
    });
    event = "rejected";
  } else if (action === "form_withdraw") {
    if (!personal) deny();
    Object.assign(row, resetReview, { published: null, author: id });
  } else if (action === "form_delete" || action === "form_remove_published") {
    if (
      action === "form_delete"
        ? old.published || !(grant.manager || old.author === id)
        : !old.published ||
          !(grant.manager || (sale && owner === id && grant.formWriting))
    )
      deny();
    row.removed_at = now;
  } else invalid();
  if (row.version !== p.version) throw new Conflict();
  row.version += editor && !old ? 2 : 1;
  const tasks = assignment ? [assignment] : [];
  if (hr) tasks.push(expect(db, `EXISTS(SELECT 1 FROM app__company_memberships m
    JOIN app__employees e ON e.id=m.employee_id AND e.active=1
    JOIN app__companies c ON c.id=m.company_id AND c.active=1
    JOIN app__branches b ON b.company_id=c.id AND b.id=? AND b.active=1
    WHERE m.employee_id=? AND m.company_id=? AND m.active=1 AND ${hasDepartmentSQL("m","hr")})`,
    row.branch_id, id, row.company_id));
  if (grant.admin && (action === "form_withdraw" || (action === "form_publish" && old?.first_release)))
    tasks.push(stillAdmin(db, id, grant.company));
  if (link)
    tasks.push(
      expect(
        db,
        `EXISTS(SELECT 1 FROM contract_private__reservations r LEFT JOIN app__contracts c USING(client_key)
    WHERE r.client_key=? AND c.archive_removed_at IS NULL AND c.current_revision_id IS ?)`,
        p.editorRecord,
        link.current_revision_id,
      ),
    );
  if (old && writes && !same(row.data, old.data))
    tasks.push(sealSource(db, old));
  tasks.push(changeRow(db, row, old), expect(db, "changes()=1"));
  if (writes) tasks.push(...(await photoWrites(db, row, p.photoData, old)));
  if (
    old &&
    (old.published || (action === "form_publish" && old.first_release))
  )
    tasks.push(
      historyRow(
        db,
        old,
        action === "form_publish" ? "form_republish" : action,
        id,
        now,
      ),
    );
  if (row.removed_at)
    tasks.push(
      trashRow(db, grant, "form", row.id, row.data, { removed: iso(now) }, now),
    );
  if (action !== "form_save" || moved) {
    if (moved) {
      auditName = "move_form_branch";
      details = {
        from: old.branch_id,
        to: row.branch_id,
        version: row.version,
      };
    }
    tasks.push(
      db
        .prepare(
          "INSERT INTO app__audit_events(company_id,branch_id,actor_id,action,entity_type,entity_id,occurred_at,detail) VALUES(?,?,?,?,'sales_forms',?,?,?)",
        )
        .bind(
          grant.company,
          grant.branch,
          id,
          auditName,
          row.id,
          now,
          text(details),
        ),
    );
  }
  if (event) tasks.push(pushEvents(db, row, event, now, id));
  if (row.published || old?.published)
    tasks.push(...(await agencyMutation(db, grant, row, now)));
  await atomic(db, tasks);
  return editor
    ? { version: row.version, available: true, published: true }
    : { version: row.version };
}

export async function assignSeller(db, id, p) {
  const row = await db
    .prepare(rowSql + " WHERE f.id=? AND f.removed_at IS NULL")
    .bind(p.id)
    .first();
  const scope = (await branchPolicy(db, id, p.company)).get(row?.branch_id);
  if (!scope?.admin || row.company_id !== scope.company) deny();
  if (row.version !== p.version) throw new Conflict();
  const person = (
    await sellers(db, id, { company: p.company, branch: scope.name })
  ).find((s) => s.id === p.seller);
  if (!person) invalid();
  row.data = await jsonObject(db, row.data);
  if (
    row.data.formSellerId === person.id &&
    (row.published || row.author === person.id)
  )
    return { version: row.version };
  const now = timestampUTC();
  const audit = db
    .prepare(
      `INSERT INTO app__audit_events(company_id,branch_id,actor_id,action,entity_type,entity_id,occurred_at,detail)
  VALUES(?,?,?,'assign_form_seller','sales_forms',?,?,?)`,
    )
    .bind(
      scope.company,
      scope.branch,
      id,
      p.id,
      now,
      text({
        previousAuthor: row.author,
        from: row.data.formSellerId || row.author,
        to: person.id,
      }),
    );
  const data = {
    ...row.data,
    formSellerId: person.id,
    formSellerName: person.name,
  };
  if (row.published)
    return changeForm(
      db,
      id,
      {
        action: "form_correct",
        id: p.id,
        company: p.company,
        data,
        version: row.version,
      },
      audit,
    );
  const updated = {
    ...row,
    original_author: row.original_author ?? row.author,
    author: person.id,
    author_label: person.name,
    data,
    version: row.version + 1,
    changed: now,
  };
  await atomic(db, [
    sealSource(db, row),
    changeRow(db, updated, row),
    expect(db, "changes()=1"),
    audit,
  ]);
  return { version: updated.version };
}
async function existingLink(db, id, key) {
  const dest = await db
    .prepare(
      `SELECT t.company_id,t.branch_id,co.code,w.draft,w.draft_owner,c.current_revision_id
 FROM contract_private__reservations t JOIN app__companies co ON co.id=t.company_id AND co.active=1
 JOIN contract_private__workspace_records w ON w.client_key=t.client_key LEFT JOIN app__contracts c ON c.client_key=t.client_key
 WHERE t.client_key=? AND c.archive_removed_at IS NULL`,
    )
    .bind(key)
    .first();
  if (!dest) return { state: "unavailable" };
  const grant = (await branchPolicy(db, id, dest.code)).get(dest.branch_id);
  if (!grant?.contracts || grant.company !== dest.company_id)
    return { state: "unavailable" };
  if (dest.draft && dest.draft_owner === id && await canIssue(db,grant,await jsonObject(db,dest.draft)))
    return { state: "draft", record: key };
  if (dest.current_revision_id && grant.archive)
    return { state: "printed", record: key };
  return { state: dest.draft ? "private" : "unavailable" };
}
export async function convertForm(db, id, p) {
  for (let i = 0; i < 5; i++) {
    const row = await db
      .prepare(
        rowSql +
          " WHERE f.id=? AND f.removed_at IS NULL AND f.published IS NOT NULL AND f.rejected_at IS NULL",
      )
      .bind(p.id)
      .first();
    const scope = (await branchPolicy(db, id, p.company)).get(row?.branch_id);
    if (!scope?.contracts || !scope.writing || scope.company !== row.company_id)
      deny();
    const data = await jsonObject(db, row.data);
    if (!(await canIssue(db, scope, data))) deny();
    if (row.contract_key) return existingLink(db, id, row.contract_key);
    if (!canWriteBrand(scope, data)) deny();
    if (p.version !== row.version) throw new Conflict();
    const key = "contract-" + crypto.randomUUID();
    const plan = await planClaim(db, id, scope, key, p.prefix ?? "");
    const seller = data.formSellerId;
    const person = await db
      .prepare(
        `SELECT e.id,e.display_name FROM app__employees e JOIN app__company_memberships m ON m.employee_id=e.id
    WHERE m.company_id=? AND (e.id=? OR (? IS NULL AND e.id=? AND ${hasDepartmentSQL("m","sales")}))`,
      )
      .bind(scope.company, seller || null, seller || null, row.author)
      .first();
    if (
      data.contractType === "exchange" &&
      String(data.exchangeOldDebt ?? "").trim()
    )
      data.notes = [
        data.notes,
        debtPrefix + String(data.exchangeOldDebt).trim(),
      ]
        .filter(Boolean)
        .join("\n");
    for (const k of [
      "exchangeOldDebt",
      "formSellerId",
      "formInstallmentNote",
      "signedFile",
      "offlineNumber",
      "numberRequest",
      "numberUnconfirmed",
      "standaloneBook",
    ])
      delete data[k];
    if (person)
      Object.assign(data, {
        formSellerId: person.id,
        formSellerName: row.author_label || person.display_name,
      });
    Object.assign(data, {
      recordId: key,
      companyId: p.company,
      initialCompanyId: p.company,
      numberBranch: scope.name,
      number: plan.number,
      numberYear: plan.numberYear,
    });
    if (!(await canIssue(db, scope, { standaloneBook: "0" })))
      data.transferExcluded = true;
    const now = timestampUTC();
    try {
      await atomic(db, [
        ...plan.statements,
        db
          .prepare(
            `INSERT INTO contract_private__workspace_records(client_key,draft,version,modified,draft_owner) VALUES (?,?,1,?,?)`,
          )
          .bind(key, text(data), now, id),
        db
          .prepare(
            `UPDATE contract_private__sales_forms SET contract_key=?,version=version+1,changed=?
       WHERE id=? AND company_id=? AND branch_id=? AND contract_key IS NULL AND version=? AND published IS NOT NULL AND removed_at IS NULL AND rejected_at IS NULL`,
          )
          .bind(key, now, row.id, scope.company, scope.branch, row.version),
        expect(db, "changes()=1"),
        db
          .prepare(
            `INSERT INTO app__audit_events(company_id,branch_id,actor_id,action,entity_type,entity_id,occurred_at,detail)
       VALUES(?,?,?,'form_convert','sales_forms',?,?,'{}')`,
          )
          .bind(scope.company, scope.branch, id, row.id, now),
      ]);
      return { record: key };
    } catch (error) {
      if (!(error instanceof Conflict)) throw error;
    }
  }
  throw new Conflict();
}
