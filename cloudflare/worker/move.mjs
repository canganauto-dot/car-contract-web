import { canWriteBrand, branchPolicy, canIssue } from "./access.mjs";
import { AuthError } from "./auth.mjs";
import { Conflict } from "./management.mjs";
import { expect, atomic } from "./transaction.mjs";
import { sha256, jsonObject } from "./data.mjs";
import { planClaim } from "./numbers.mjs";
import { timestampUTC, same } from "./workspace.mjs";
import { revisionData } from "./archive.mjs";
const stmt = (db, q, ...args) => db.prepare(q).bind(...args);
const deny = () => {
  throw new AuthError(403);
};
const stale = () => {
  throw new Conflict();
};
const lookup = (db, key) =>
  stmt(
    db,
    `SELECT a.*,w.draft,w.version,w.draft_owner,w.draft_removed_at,c.archive_removed_at,c.current_revision_id,c.voided_at,
  c.kind,cur.custom_fields,cur.issued_form_id,rep.form_id FROM contract_private__reservations a LEFT JOIN contract_private__workspace_records w USING(client_key) LEFT JOIN app__contracts c USING(client_key)
  LEFT JOIN app__revisions cur ON cur.id=c.current_revision_id AND cur.contract_id=c.id
  LEFT JOIN contract_private__repeat_contracts rep USING(client_key) WHERE a.client_key=?`,
    key,
  ).first();
export async function move(db, id, p) {
  const legacy = p.changeId === undefined;
  if (
    !legacy &&
    (!/^[a-f0-9-]{36}$/i.test(p.changeId) ||
      p.data?.recordId !== p.record ||
      !Number.isSafeInteger(p.version) ||
      p.version < 0)
  )
    throw new AuthError(400);
  let record = p.record,
    r = await lookup(db, record),
    expected = p.version;
  if (legacy && (!r || r.issued || !r.draft)) deny();
  const data = legacy ? await jsonObject(db, r.draft) : { ...p.data };
  const from = [...(await branchPolicy(db, id, p.company)).values()].find(
    (g) => g.name === data.numberBranch,
  );
  const to = [...(await branchPolicy(db, id, p.destination)).values()].find(
    (g) => g.code === from?.code && g.name === from?.name,
  );
  if (
    !from?.contracts ||
    !from.writing ||
    !to?.contracts ||
    !to.writing ||
    !canWriteBrand(to, { ...data, printCompanyId: p.destination }) ||
    to.workspace !== from.workspace ||
    !(await canIssue(db, to, data)) ||
    !(await canIssue(db, from, data))
  )
    deny();
  if (
    r &&
    (![from.branch, to.branch].includes(r.branch_id) ||
      r.archive_removed_at ||
      r.voided_at ||
      (r.draft_removed_at && !r.current_revision_id))
  )
    deny();
  if (!r && (expected !== 0 || data.number || data.offlineNumber)) stale();
  const copied = !!r?.issued,
    jobs = [];
  if (copied) {
    if (
      !from.archive ||
      r.company_id !== from.company ||
      !r.current_revision_id ||
      !(await canIssue(db,from,{contractType:r.kind,...await revisionData(db,r)}))
    )
      deny();
    jobs.push(
      expect(
        db,
        "EXISTS(SELECT 1 FROM app__contracts WHERE client_key=? AND current_revision_id=? AND archive_removed_at IS NULL)",
        record,
        r.current_revision_id,
      ),
    );
    const hash = await sha256(
      new TextEncoder().encode(
        JSON.stringify([id, p.record, p.destination, p.changeId]),
      ),
    );
    record =
      "contract-" +
      hash
        .slice(0, 32)
        .replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, "$1-$2-$3-$4-$5");
    r = await lookup(db, record);
    expected = 0;
    delete data.repeatFormId;
    delete data.rewriteRevision;
    if (r?.issued || r?.draft_removed_at) stale();
  }
  if (
    r &&
    (r.assigned_by !== id ||
      (r.draft && r.draft_owner !== id) ||
      r.form_id !== (data.repeatFormId || null))
  )
    deny();
  if (r && !copied && data.number && String(data.number) !== r.label) stale();
  if (r?.draft && !legacy) {
    const previous = await jsonObject(db,r.draft);
    // Historical number reservations sometimes used an empty draft placeholder.
    if (Object.keys(previous).length && !(await canIssue(db,from,previous))) deny();
  }
  let number = r?.label,
    numberYear = r?.number_year;
  if (!r) {
    const claim = await planClaim(db, id, to, record);
    number = claim.number;
    numberYear = claim.numberYear;
    jobs.push(...claim.statements);
  }
  Object.assign(data, {
    recordId: record,
    number,
    numberYear,
    companyId: p.destination,
    initialCompanyId: p.destination,
    numberBranch: to.name,
    offlineNumber: !!r?.offline,
    numberUnconfirmed: false,
    numberRequest: "",
    verificationCodes: {},
    pendingQr: [],
  });
  delete data.signedFile;
  delete data.printCompanyId;
  delete data.transferExcluded;
  delete data.updatedAt;
  if (
    !(await canIssue(db, to, { standaloneBook: "0" })) &&
    !["0"].includes(String(data.standaloneBook)) &&
    !data.standaloneBook
  )
    data.transferExcluded = true;
  const answer = (version) =>
    legacy
      ? true
      : {
          record,
          company: p.destination,
          branch: to.name,
          number,
          numberYear,
          version,
          copied,
          offlineNumber: data.offlineNumber,
        };
  if (
    r?.company_id === to.company &&
    r.draft &&
    same(data, await jsonObject(db, r.draft))
  )
    return answer(r.version);
  if ((r?.version ?? 0) !== expected) stale();
  if (r)
    jobs.push(
      stmt(
        db,
        "UPDATE contract_private__reservations SET company_id=?,branch_id=? WHERE client_key=? AND branch_id=? AND issued=0 AND assigned_by=? AND label=?",
        to.company,
        to.branch,
        record,
        r.branch_id,
        id,
        number,
      ),
      expect(db, "changes()=1"),
    );
  const now = timestampUTC(),
    body = JSON.stringify(data);
  if (new TextEncoder().encode(body).length > 1500000) throw new AuthError(413);
  if (r?.version != null)
    jobs.push(
      stmt(
        db,
        `UPDATE contract_private__workspace_records SET draft=?,draft_owner=?,version=version+1,modified=? WHERE client_key=? AND version=? AND (draft IS NULL OR draft_owner=?) AND draft_removed_at IS NULL`,
        body,
        id,
        now,
        record,
        expected,
        id,
      ),
      expect(db, "changes()=1"),
    );
  else
    jobs.push(
      stmt(
        db,
        "INSERT INTO contract_private__workspace_records(client_key,draft,draft_owner,version,modified) VALUES(?,?,?,1,?)",
        record,
        body,
        id,
        now,
      ),
    );
  jobs.push(
    stmt(
      db,
      `INSERT INTO app__audit_events(company_id,branch_id,actor_id,action,entity_type,entity_id,request_id,detail,occurred_at) VALUES(?,?,?,'switch_document_company','reservations',?,?,?,?)`,
      to.company,
      to.branch,
      id,
      record,
      p.changeId ?? null,
      JSON.stringify({
        originalRecord: p.record,
        previousCompany: p.company,
        copied,
      }),
      now,
    ),
  );
  await atomic(db, jobs);
  return answer(expected + 1);
}
