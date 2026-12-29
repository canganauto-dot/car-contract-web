import { savePhone } from "./employee-contact.mjs";
import { departments, extrasSQL } from "./departments.mjs";
import bcrypt from "bcryptjs";
import { AuthError, checkLimit } from "./auth.mjs";
import { atomic, expect } from "./transaction.mjs";
import { Conflict } from "./management.mjs";
import { timestampUTC } from "./workspace.mjs";

export const adminQuery = `SELECT c.id,c.code,CASE WHEN c.shared_brand=1 THEN (SELECT id FROM app__companies WHERE shared_brand=1 AND code='bakheet' AND active=1) ELSE c.id END AS workspace
 FROM app__companies c JOIN app__company_memberships m ON m.company_id=c.id AND m.role='administrator' AND m.active=1
 JOIN app__employees e ON e.id=m.employee_id AND e.active=1 WHERE e.id=? AND c.code=? AND c.active=1`;
export async function admin(db, id, company) {
  const grant = await db.prepare(adminQuery).bind(id, company).first();
  if (!grant?.workspace) throw new AuthError(403);
  return grant;
}
const matchAdmin = (db, id, company) =>
  expect(db, "EXISTS(" + adminQuery + ")", id, company);
const belongs = `SELECT company_id FROM app__company_memberships target WHERE target.employee_id=? AND NOT EXISTS(
 SELECT 1 FROM app__company_memberships peer JOIN app__companies b ON b.id=peer.company_id AND b.active=1
 WHERE peer.company_id=target.company_id AND peer.employee_id=? AND peer.active=1 AND peer.role='administrator')`;
// Login credentials are shared across companies. Use the same coverage check
// as allManaged for self-service reads and inside credential writes.
export const selfAdminQuery = adminQuery + " AND NOT EXISTS(" + belongs + ")";
export const matchManagedEmployee = (db, id, target) =>
  expect(db, "NOT EXISTS(" + belongs + ")", target, id);
export async function allManaged(db, id, company, target) {
  const scope = await admin(db, id, company);
  const present = await db
    .prepare(
      "SELECT 1 FROM app__company_memberships WHERE company_id=? AND employee_id=?",
    )
    .bind(scope.id, target)
    .first();
  if (!present || (await db.prepare(belongs).bind(target, id).first()))
    throw new AuthError(403);
  return scope;
}
export async function members(db, id, p) {
  const scope = await admin(db, id, p.company);
  const { results } = await db
    .prepare(
      `SELECT m.employee_id AS id,e.display_name AS name,h.username,ep.phone,m.department,${extrasSQL("m")} extra_departments,m.role,m.version,m.active AND e.active AS active,
  (SELECT json_group_array(co.code) FROM app__company_memberships peer JOIN app__companies co ON co.id=peer.company_id AND co.active=1
   JOIN app__company_memberships me ON me.company_id=co.id AND me.role='administrator' AND me.active=1 AND me.employee_id=?
   WHERE peer.employee_id=e.id AND peer.active=1) AS companies,
  (SELECT json_group_array(json_object('id',b.id,'role',bm.role,'name',b.name)) FROM app__branch_memberships bm
   JOIN app__branches b ON b.id=bm.branch_id AND b.company_id=bm.company_id AND b.active=1
   WHERE bm.company_id=m.company_id AND bm.employee_id=e.id AND bm.active=1) AS branches,
  (SELECT json_group_array(b.id) FROM contract_private__employee_writing_branches w JOIN app__branches base ON base.id=w.branch_id
   LEFT JOIN app__branches b ON b.company_id=m.company_id AND b.active=1 AND base.active=1 AND base.code=b.code
   WHERE w.workspace=? AND w.employee=e.id) AS writing,
  (SELECT b.id FROM app__branches b JOIN app__branches base ON base.code=b.code AND base.active=1
    JOIN contract_private__form_branch_defaults f ON f.branch_id=base.id WHERE f.workspace=? AND f.employee=e.id AND b.company_id=m.company_id AND b.active=1) AS preferred,
  (SELECT b.id FROM app__branches b WHERE b.company_id=m.company_id AND b.active=1 AND b.code='الدورة') AS main
 FROM app__company_memberships m JOIN app__employees e ON e.id=m.employee_id JOIN contract_private__handles h ON h.employee=e.id LEFT JOIN cf_employee_profiles ep ON ep.employee=e.id
 WHERE m.company_id=? ORDER BY e.id`,
    )
    .bind(id, scope.workspace, scope.workspace, scope.id)
    .all();
  return results.map((r) => {
    const branches = JSON.parse(r.branches).sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    );
    const branchIds = branches.map((b) => b.id);
    const branchRoles = Object.fromEntries(branches.map((b) => [b.id, b.role]));
    const list = JSON.parse(r.writing);
    const writingBranchIds = list.length ? list.filter(Boolean).sort() : null;
    const isAdmin = r.role === "administrator";
    const role = isAdmin
      ? r.role
      : branches.some((b) => b.role === "branch_manager")
        ? "branch_manager"
        : "employee";
    const active = !!r.active;
    const defaultFormBranch = !active
      ? null
      : isAdmin
        ? (r.preferred ?? r.main)
        : branchIds.includes(r.preferred) &&
            (!writingBranchIds || writingBranchIds.includes(r.preferred))
          ? r.preferred
          : null;
    const canTransfer =
      active && (isAdmin || ["contracts", "management"].includes(r.department));
    return {
      id: r.id,
      name: r.name,
      username: r.username,
      phone: r.phone||"",
      email: r.username,
      role,
      active,
      version: r.version,
      branchIds,
      branchRoles,
      companies: JSON.parse(r.companies),
      department: r.department,
      departments: departments(r),
      canTransfer,
      writingBranchIds,
      defaultFormBranch,
    };
  });
}
export async function writingBranch(db, id, p) {
  const scope = await admin(db, id, p.company);
  if (!p.defaultFormBranch) throw new AuthError(400);
  const selected = await db
    .prepare(
      `SELECT base.id AS chosen,old.branch_id AS previous,
    coalesce(selected.id,(SELECT id FROM app__branches WHERE company_id=? AND active=1 AND code='الدورة')) AS expected
  FROM app__branches b JOIN app__branches base ON base.company_id=? AND base.code=b.code AND base.active=1
  LEFT JOIN contract_private__form_branch_defaults old ON old.workspace=base.company_id AND old.employee=?
  LEFT JOIN app__branches prior ON prior.id=old.branch_id AND prior.active=1
  LEFT JOIN app__branches selected ON selected.company_id=b.company_id AND selected.code=prior.code AND selected.active=1
  WHERE b.id=? AND b.active=1 AND b.company_id=?`,
    )
    .bind(scope.id, scope.workspace, id, p.defaultFormBranch, scope.id)
    .first();
  if (!selected) throw new AuthError(400);
  if ((p.expected ?? null) !== selected.expected) throw new Conflict();
  if (selected.chosen === selected.previous) return true;
  await atomic(db, [
    matchAdmin(db, id, p.company),
    expect(
      db,
      "(SELECT branch_id FROM contract_private__form_branch_defaults WHERE workspace=? AND employee=?) IS ?",
      scope.workspace,
      id,
      selected.previous,
    ),
    db
      .prepare(
        "INSERT INTO contract_private__form_branch_defaults(workspace,employee,branch_id) VALUES(?,?,?) ON CONFLICT(workspace,employee) DO UPDATE SET branch_id=excluded.branch_id",
      )
      .bind(scope.workspace, id, selected.chosen),
    db
      .prepare(
        `INSERT INTO app__audit_events(company_id,actor_id,action,entity_type,entity_id,occurred_at,detail) VALUES(?,?,'default_form_branch','employees',?,?,?)`,
      )
      .bind(
        scope.id,
        id,
        id,
        timestampUTC(),
        JSON.stringify({
          oldBranch: selected.previous,
          newBranch: selected.chosen,
        }),
      ),
  ]);
  return true;
}
export function nextMidnight(now) {
  const local = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Baghdad",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  return new Date(
    Date.parse(local + "T00:00:00+03:00") + 86400000,
  ).toISOString();
}
export async function schedule(db, id, p) {
  const scope = await admin(db, id, p.company);
  if (
    !Array.isArray(p.targets) ||
    p.targets.length < 1 ||
    p.targets.length > 500 ||
    p.targets.some((x) => typeof x !== "string" || !x)
  )
    throw new AuthError(400);
  const targets = [...new Set(p.targets)];
  const keys = JSON.stringify(targets);
  const authorized = `(SELECT count(*) FROM app__company_memberships m JOIN app__employees e ON e.id=m.employee_id AND e.active=1
   WHERE m.company_id=? AND m.active=1 AND e.id IN (SELECT value FROM json_each(?))
   AND NOT EXISTS(SELECT 1 FROM app__company_memberships peer WHERE peer.employee_id=e.id AND peer.active=1 AND NOT EXISTS(
     SELECT 1 FROM app__company_memberships x JOIN app__companies c ON c.id=x.company_id AND c.active=1
     WHERE x.employee_id=? AND x.company_id=peer.company_id AND x.active=1 AND x.role='administrator')))=?`;
  const args = [scope.id, keys, id, targets.length];
  if (
    !(await db
      .prepare("SELECT 1 WHERE " + authorized)
      .bind(...args)
      .first())
  )
    throw new AuthError(403);
  const dueAt = nextMidnight(Date.now());
  await atomic(db, [
    matchAdmin(db, id, p.company),
    expect(db, authorized, ...args),
    db
      .prepare(
        `INSERT INTO app__audit_events(company_id,actor_id,action,entity_type,entity_id,occurred_at,detail)
   SELECT ?,?,'schedule_password_change','employee',t.value,?,? FROM json_each(?) t
   LEFT JOIN contract_private__staff_password_deadlines d ON d.employee=t.value WHERE d.due_at IS NULL`,
      )
      .bind(scope.id, id, timestampUTC(), JSON.stringify({ dueAt }), keys),
    db
      .prepare(
        `INSERT INTO contract_private__staff_password_deadlines(employee,company_id,due_at)
   SELECT value,?,? FROM json_each(?) WHERE 1=1 ON CONFLICT(employee) DO UPDATE SET company_id=excluded.company_id,due_at=excluded.due_at WHERE due_at IS NULL`,
      )
      .bind(scope.id, dueAt, keys),
  ]);
  return { count: targets.length, dueAt };
}
export async function confirm(db, id, current, address) {
  const row = await db
    .prepare(
      `SELECT u.encrypted_password AS pw,h.username,e.display_name AS name FROM auth__users u JOIN contract_private__handles h ON h.employee=u.id
 JOIN app__employees e ON e.id=u.id AND e.active=1 WHERE u.id=? AND u.deleted_at IS NULL`,
    )
    .bind(id)
    .first();
  if (!row || typeof current !== "string" || current.length > 128)
    throw new AuthError();
  const finish = await checkLimit(db, address, row.username);
  await finish(bcrypt.compareSync(current, row.pw));
  return row;
}
// Keep the credential write, its authority checks and the audit event in the
// same transaction as the optional membership edit.
export async function passwordResetJobs(db, id, scope, target, password) {
  if (!target || target===id) throw new AuthError(403);
  if (
    typeof password !== "string" ||
    [...password].length < 8 ||
    new TextEncoder().encode(password).length > 72
  )
    throw new AuthError(400);
  const previous = await db
        .prepare(
          "SELECT encrypted_password AS pw FROM auth__users WHERE id=? AND deleted_at IS NULL",
        )
        .bind(target)
        .first();
  if (!previous?.pw) throw new AuthError(403);
  const hash = bcrypt.hashSync(password, 10);
  const now = timestampUTC();
  return [
    matchAdmin(db, id, scope.code),
    matchManagedEmployee(db, id, target),
    db
      .prepare(
        "UPDATE auth__users SET encrypted_password=?,updated_at=? WHERE id=? AND encrypted_password=? AND deleted_at IS NULL",
      )
      .bind(hash, now, target, previous.pw),
    expect(db, "changes()=1"),
    db
      .prepare(
        "INSERT INTO app__audit_events(company_id,actor_id,action,entity_type,entity_id,occurred_at,detail) VALUES(?,?,?,'employees',?,?,'{}')",
      )
      .bind(scope.id, id, "reset", target, now),
  ];
}
export async function changePassword(db, id, p, address) {
  if(p.action!=="reset" || !p.target || p.target===id)throw new AuthError(403);
  const scope=await allManaged(db,id,p.company,p.target);
  await atomic(db, await passwordResetJobs(db,id,scope,p.target,p.password));
  return true;
}
export async function renameSelf(db, id, p, address) {
  const scope = await allManaged(db, id, p.company, id);
  const handle = String(p.username || "")
      .trim()
      .toLowerCase(),
    name = String(p.name ?? "").trim();
  if (
    !/^[a-z0-9][a-z0-9_.-]{2,39}$/.test(handle) ||
    !name ||
    name.length > 120 ||
    !Number.isSafeInteger(p.version)
  )
    throw new AuthError(400);
  const before = await confirm(db, id, p.current, address);
  if(handle!==before.username)throw Object.assign(new AuthError(400),{message:"غيّر اسم المستخدم من «حسابي»."});
  await atomic(db, [
    ...(Object.hasOwn(p,"phone")?[savePhone(db,id,p.phone)]:[]),
    matchAdmin(db, id, p.company),
    expect(db, "NOT EXISTS(" + belongs + ")", id, id),
    expect(
      db,
      "EXISTS(SELECT 1 FROM app__company_memberships WHERE company_id=? AND employee_id=? AND version=?)",
      scope.id,
      id,
      p.version,
    ),
    expect(
      db,
      "EXISTS(SELECT 1 FROM auth__users WHERE id=? AND encrypted_password=?)",
      id,
      before.pw,
    ),
    db
      .prepare(
        "UPDATE contract_private__handles SET username=? WHERE employee=?",
      )
      .bind(handle, id),
    db
      .prepare("UPDATE app__employees SET display_name=? WHERE id=?")
      .bind(name, id),
    db
      .prepare(
        "UPDATE app__company_memberships SET version=version+1 WHERE employee_id=?",
      )
      .bind(id),
    db
      .prepare(
        "INSERT INTO app__audit_events(company_id,actor_id,action,entity_type,entity_id,occurred_at,detail) VALUES(?,?,'rename_staff','employees',?,?,?)",
      )
      .bind(
        scope.id,
        id,
        id,
        timestampUTC(),
        JSON.stringify({
          formerUsername: before.username,
          username: handle,
          formerName: before.name,
          name,
        }),
      ),
  ]);
  return true;
}
