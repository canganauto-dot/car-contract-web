import { canWriteBrand, branchPolicy, canIssue, readWithBranch } from "./access.mjs";
import { AuthError } from "./auth.mjs";
import { Conflict } from "./management.mjs";
import { revisionData } from "./archive.mjs";
import { jsonObject } from "./data.mjs";

export const timestampUTC = (time = Date.now()) =>
  new Date(time).toISOString().replace("T", " ").replace("Z", "000+00");

export async function checkEditor(db, id, p) {
  const [entry, scope] = await readWithBranch(
    db,
    id,
    p.company,
    db
      .prepare(
        `SELECT c.company_id,c.branch_id,c.kind,c.current_revision_id,r.id AS requested,
    cur.custom_fields,cur.issued_form_id,
    w.draft IS NOT NULL AND w.draft_owner IS NOT ? AS busy
    FROM app__contracts c LEFT JOIN app__revisions r ON r.id=? AND r.contract_id=c.id AND r.state='finalized'
      AND r.company_id=c.company_id AND r.branch_id=c.branch_id
    JOIN app__revisions cur ON cur.id=c.current_revision_id AND cur.contract_id=c.id
    LEFT JOIN contract_private__workspace_records w ON w.client_key=c.client_key
    WHERE c.client_key=? AND c.archive_removed_at IS NULL AND c.voided_at IS NULL`,
      )
      .bind(id, p.revision ?? null, p.record),
  );
  if (
    !scope?.archive ||
    scope.company !== entry.company_id ||
    !entry.current_revision_id ||
    !(scope.manager || scope.department === "contracts") ||
    !(await canIssue(db, scope, { contractType: entry.kind, ...await revisionData(db,entry) }))
  )
    throw new AuthError(403);
  if (p.forPrint === true) {
    if (!entry.requested || entry.kind === "letter") throw new AuthError(403);
    return true;
  }
  if (entry.current_revision_id !== entry.requested || entry.busy)
    throw new Conflict();
  return true;
}

export function same(left, right) {
  if (left === right) return true;
  if (
    !left ||
    !right ||
    typeof left !== "object" ||
    typeof right !== "object" ||
    Array.isArray(left) !== Array.isArray(right)
  )
    return false;
  const keys = Object.keys(left);
  return (
    keys.length === Object.keys(right).length &&
    keys.every(
      (key) => Object.hasOwn(right, key) && same(left[key], right[key]),
    )
  );
}

const workspace = `SELECT a.*,w.version,w.draft,w.draft_owner,w.draft_removed_at,
 c.current_revision_id,c.archive_removed_at,c.voided_at,c.kind,r.custom_fields,r.issued_form_id,
 rep.form_id, f.branch_id AS form_branch, b.code AS form_code, co.code AS form_company
 FROM contract_private__reservations a
 LEFT JOIN contract_private__workspace_records w USING(client_key)
 LEFT JOIN app__contracts c ON c.client_key=a.client_key AND c.company_id=a.company_id AND c.branch_id=a.branch_id
 LEFT JOIN app__revisions r ON r.id=c.current_revision_id AND r.contract_id=c.id AND r.state='finalized'
 LEFT JOIN contract_private__repeat_contracts rep ON rep.client_key=a.client_key
 LEFT JOIN contract_private__sales_forms f ON f.id=rep.form_id
 LEFT JOIN app__branches b ON b.id=f.branch_id AND b.company_id=f.company_id
 LEFT JOIN app__companies co ON co.id=f.company_id
 WHERE a.client_key=?`;

// A retry of the same content is a no-op. Different content must present the
// actual workspace version. Closed archives and another writer's drafts stay closed.
export async function saveDraft(db, id, p) {
  if (
    !p.data ||
    typeof p.data !== "object" ||
    Array.isArray(p.data) ||
    typeof p.record !== "string" ||
    !Number.isSafeInteger(p.version) ||
    p.version < 0
  )
    throw new AuthError(400);
  const [row, scope] = await readWithBranch(
    db,
    id,
    p.company,
    db.prepare(workspace).bind(p.record),
  );
  if (
    !scope?.writing ||
    scope.company !== row.company_id ||
    !canWriteBrand(scope, p.data) ||
    !(await canIssue(db, scope, p.data)) ||
    row.archive_removed_at ||
    row.voided_at ||
    (!row.issued && row.assigned_by !== id) ||
    (row.issued &&
      (!row.current_revision_id ||
        !scope.archive ||
        !(scope.manager || scope.department === "contracts")))
  )
    throw new AuthError(403);
  if (row.draft != null && row.draft_owner !== id) throw new Conflict();
  if (!row.current_revision_id && row.draft_removed_at) throw new Conflict();
  if (
    Object.hasOwn(p, "baseRevision") &&
    (!row.current_revision_id || p.baseRevision !== row.current_revision_id)
  )
    throw new Conflict();
  const d = { ...p.data };
  if (
    d.recordId !== p.record ||
    d.number !== row.label ||
    d.companyId !== p.company ||
    d.numberBranch !== row.branch_name
  )
    throw new AuthError(400);
  if (
    d.printCompanyId &&
    d.printCompanyId !== p.company &&
    !(await db
      .prepare(
        `SELECT 1 FROM app__companies c JOIN app__companies brand ON c.shared_brand=1 AND brand.shared_brand=1
   WHERE c.id=? AND c.active=1 AND brand.active=1 AND brand.code=?`,
      )
      .bind(row.company_id, d.printCompanyId)
      .first())
  )
    throw new AuthError(400);
  delete d.updatedAt;
  delete d.signedFile;
  // The branch reservation, not a copied or imported client value, owns the year.
  if (row.number_year != null) d.numberYear = row.number_year;
  const isBook = !["", "false"].includes(String(d.standaloneBook ?? ""));
  if (row.form_id) {
    if (
      isBook ||
      row.form_code !== scope.code ||
      !(await branchPolicy(db, id, row.form_company)).get(row.form_branch)
        ?.member
    )
      throw new AuthError(403);
    d.repeatFormId = row.form_id;
  } else if (d.repeatFormId) throw new AuthError(403);
  if (!isBook && !(await canIssue(db, scope, { standaloneBook: "0" })))
    d.transferExcluded = true;
  const version = row.version ?? 0;
  const previous = row.draft != null && await jsonObject(db, row.draft);
  const original = row.current_revision_id && (await revisionData(db, row));
  if ((previous && Object.keys(previous).length && !(await canIssue(db,scope,previous))) ||
      (original && !(await canIssue(db,scope,{contractType:row.kind,...original}))))
    throw new AuthError(403);
  if (previous && same(d, previous)) return { version };
  if (original && row.number_year != null) original.numberYear = row.number_year;
  const matches = original && same(d, original);
  if (matches && row.draft == null)
    return { version, revision: row.current_revision_id };
  if (version !== p.version) throw new Conflict();
  const data = matches ? null : JSON.stringify(d);
  if (data && new TextEncoder().encode(data).length > 1500000)
    throw new AuthError(413);
  const write = db
    .prepare(
      `INSERT INTO contract_private__workspace_records(client_key,draft,version,modified,draft_owner)
    SELECT a.client_key,?,?,?,? FROM contract_private__reservations a
    LEFT JOIN app__contracts c ON c.client_key=a.client_key
    JOIN app__employees e ON e.id=? AND e.active=1
    JOIN app__company_memberships m ON m.company_id=a.company_id AND m.employee_id=e.id AND m.active=1
    JOIN app__branches b ON b.id=a.branch_id AND b.company_id=a.company_id AND b.active=1
    WHERE a.client_key=? AND a.company_id=? AND a.branch_id=? AND a.label=? AND a.assigned_by=? AND a.issued=?
     AND c.current_revision_id IS ? AND c.archive_removed_at IS NULL AND c.voided_at IS NULL
     AND (m.role='administrator' OR (m.department IN ('contracts','management') AND EXISTS(
       SELECT 1 FROM app__branch_memberships bm WHERE bm.employee_id=e.id AND bm.company_id=m.company_id AND bm.branch_id=b.id AND bm.active=1)))
     AND (?=0 OR EXISTS(SELECT 1 FROM contract_private__workspace_records x WHERE x.client_key=a.client_key))
    ON CONFLICT(client_key) DO UPDATE SET draft=excluded.draft,modified=excluded.modified,
     version=excluded.version,draft_owner=excluded.draft_owner
    WHERE contract_private__workspace_records.version=?
     AND (contract_private__workspace_records.draft IS NULL OR contract_private__workspace_records.draft_owner=?)
     AND contract_private__workspace_records.draft_removed_at IS ?
    RETURNING version`,
    )
    .bind(
      data,
      version + 1,
      timestampUTC(),
      data ? id : null,
      id,
      p.record,
      row.company_id,
      row.branch_id,
      row.label,
      row.assigned_by,
      row.issued,
      row.current_revision_id,
      version,
      version,
      id,
      row.draft_removed_at,
    );
  const updated = await write.first();
  if (!updated) throw new Conflict();
  return { version: updated.version, revision: null };
}
