import { savePhone } from "./employee-contact.mjs";
import bcrypt from "bcryptjs";
import { AuthError } from "./auth.mjs";
import { admin, allManaged, matchManagedEmployee, passwordResetJobs } from "./staff.mjs";
import { Conflict } from "./management.mjs";
import { timestampUTC } from "./workspace.mjs";
import { expect, atomic } from "./transaction.mjs";
import { extrasSQL, requestedDepartments } from "./departments.mjs";
const stmt = (db, q, ...a) => db.prepare(q).bind(...a);
const deny = () => {
  throw new AuthError(403);
};
const invalid = () => {
  throw new AuthError(400);
};
export function username(raw) {
  const name = String(raw ?? "")
    .trim()
    .toLowerCase();
  if (!/^[a-z0-9][a-z0-9_.-]{2,39}$/.test(name)) invalid();
  return name;
}
export const stillAdmin = (db, id, company) =>
  expect(
    db,
    `EXISTS(SELECT 1 FROM app__company_memberships m JOIN app__employees e ON e.id=m.employee_id AND e.active JOIN app__companies c ON c.id=m.company_id AND c.active
 WHERE m.company_id=? AND m.employee_id=? AND m.active AND m.role='administrator')`,
    company,
    id,
  );

export async function editStaff(db, id, p) {
  const create = p.action === "create",
    target = create ? crypto.randomUUID() : p.target;
  if (!target || target === id) deny();
  const scope = await (create
    ? admin(db, id, p.company)
    : allManaged(db, id, p.company, target));
  const handle = username(p.username),
    name = String(p.name ?? "")
      .trim()
      .replace(/\s+/g, " ");
  const isAdmin = p.role === "administrator";
  const departments = requestedDepartments(p);
  const [dept, ...extras] = departments;
  if (
    !name ||
    name.length > 120 ||
    typeof p.active !== "boolean" ||
    !["administrator", "employee", "branch_manager"].includes(p.role)
  )
    invalid();
  if (
    (create || p.active) &&
    (p.role !== "employee" || departments.includes("sales")) &&
    !/^[^\s0-9٠-٩]+(?:\s+[^\s0-9٠-٩]+)+$/.test(name)
  )
    invalid();
  const branchRoles = isAdmin ? {} : p.branchRoles;
  if (
    !branchRoles ||
    Array.isArray(branchRoles) ||
    typeof branchRoles !== "object" ||
    (!isAdmin && dept !== "agent" && !Object.keys(branchRoles).length)
  )
    invalid();
  if (dept === "agent" && Object.keys(branchRoles).length) invalid();
  const { results: brands } = await stmt(
    db,
    `SELECT co.id,co.code FROM app__companies c JOIN app__companies co ON c.id=co.id OR (c.shared_brand AND co.shared_brand) WHERE co.active AND c.id=?`,
    scope.id,
  ).all();
  // An edit (including password reset) must not enrol a standalone
  // regional employee in the other companies sharing the same stationery.
  if (!create && scope.code === "bakheet_auto" &&
      !(await stmt(db, "SELECT 1 FROM app__company_memberships WHERE employee_id=? AND company_id<>?",target,scope.id).first())) {
    if (isAdmin || departments.some(d => d === "agent" || d === "hr")) deny();
    brands.splice(0, brands.length, {id:scope.id,code:scope.code});
  }
  for (const b of brands) await admin(db, id, b.code);
  const scopeRows = (
    await stmt(
      db,
      `SELECT s.id,s.code,base.id root FROM app__branches s JOIN app__branches base ON base.company_id=? AND base.code=s.code AND base.active WHERE s.company_id=? AND s.active`,
      scope.workspace,
      scope.id,
    ).all()
  ).results;
  const selected = new Map(scopeRows.map((b) => [b.id, b]));
  const assignments = Object.entries(branchRoles).map(([key, role]) => {
    const b = selected.get(key);
    if (
      !b ||
      !["branch_manager", "employee"].includes(role) ||
      (role === "branch_manager" && p.role !== "branch_manager")
    )
      invalid();
    return { code: b.code, role };
  });
  if (p.role === "branch_manager" && !assignments.some(b=>b.role==="branch_manager")) invalid();
  if (p.branchIds !== undefined && (!Array.isArray(p.branchIds) ||
      p.branchIds.length !== assignments.length || new Set(p.branchIds).size !== assignments.length ||
      p.branchIds.some(key=>typeof key!=="string" || !Object.hasOwn(branchRoles,key)))) invalid();
  const writing = p.writingBranchIds;
  if (
    writing !== undefined &&
    (isAdmin ||
      !["contracts", "sales"].includes(dept) ||
      !Array.isArray(writing) ||
      !writing.length ||
      new Set(writing).size !== writing.length ||
      writing.some((k) => !Object.hasOwn(branchRoles, k)))
  )
    invalid();
  const preference = p.defaultFormBranch;
  if (
    preference != null &&
    (!selected.has(preference) ||
      (!isAdmin &&
        (!Object.hasOwn(branchRoles, preference) ||
          (writing && !writing.includes(preference)))))
  )
    invalid();
  const jobs = brands.map((b) => stillAdmin(db, id, b.id));
  const now = timestampUTC();
  if (create) {
    if (
      typeof p.password !== "string" ||
      [...p.password].length < 8 ||
      new TextEncoder().encode(p.password).length > 72
    )
      invalid();
    if (p.requestId)
      jobs.push(
        stmt(
          db,
          `UPDATE contract_private__approvals SET state='accepted',reviewed_by=?,reviewed_at=?
    WHERE id=? AND kind='access' AND state='pending' AND subject=? AND company_id IN(SELECT value FROM json_each(?))`,
          id,
          now,
          p.requestId,
          handle,
          JSON.stringify(brands.map((b) => b.id)),
        ),
        expect(db, "changes()=1"),
      );
    const hash = bcrypt.hashSync(p.password, 10);
    jobs.push(
      stmt(
        db,
        `INSERT INTO auth__users(id,encrypted_password,is_sso_user,is_anonymous,created_at,updated_at) VALUES(?,?,0,0,?,?)`,
        target,
        hash,
        now,
        now,
      ),
      stmt(
        db,
        "INSERT INTO app__employees(id,display_name,active,created_at) VALUES(?,?,1,?)",
        target,
        name,
        now,
      ),
      stmt(
        db,
        "INSERT INTO contract_private__handles(employee,username) VALUES(?,?)",
        target,
        handle,
      ),
    );
  } else {
    const entry = await stmt(
      db,
      `SELECT version,${extrasSQL("m")} extras FROM app__company_memberships m WHERE employee_id=? AND company_id=?`,
      target,
      scope.id,
    ).first();
    if (entry?.version !== p.version) throw new Conflict();
    // An old single-choice dialog cannot confirm removal of other duties.
    if (p.departments === undefined && JSON.parse(entry.extras).length) throw new Conflict();
    jobs.push(
      expect(
        db,
        "EXISTS(SELECT 1 FROM app__company_memberships WHERE employee_id=? AND company_id=? AND version=?)",
        target,
        scope.id,
        p.version,
      ),
      stmt(
        db,
        "UPDATE contract_private__handles SET username=? WHERE employee=?",
        handle,
        target,
      ),
      stmt(
        db,
        "UPDATE app__employees SET display_name=? WHERE id=?",
        name,
        target,
      ),
      stmt(db, "DELETE FROM cf_sessions WHERE employee=?", target),
    );
  }
  for (const b of brands) {
    jobs.push(
      stmt(
        db,
        `INSERT INTO app__company_memberships(company_id,employee_id,role,active,version,department) VALUES(?,?,?,?,1,?)
   ON CONFLICT(company_id,employee_id) DO UPDATE SET role=excluded.role,active=excluded.active,department=excluded.department,version=version+1`,
        b.id,
        target,
        isAdmin ? "administrator" : "staff",
        +p.active,
        dept,
      ),
      stmt(db, "DELETE FROM cf_employee_departments WHERE company_id=? AND employee_id=?", b.id, target),
      stmt(
        db,
        "UPDATE app__branch_memberships SET active=0 WHERE company_id=? AND employee_id=?",
        b.id,
        target,
      ),
    );
    if (extras.length)
      jobs.push(stmt(db,
        "INSERT INTO cf_employee_departments(company_id,employee_id,department) SELECT ?,?,value FROM json_each(?)",
        b.id, target, JSON.stringify(extras)));
    if (assignments.length)
      jobs.push(
        stmt(
          db,
          `INSERT INTO app__branch_memberships(company_id,branch_id,employee_id,role,active)
     SELECT b.company_id,b.id,?,j.value->>'$.role',1 FROM app__branches b JOIN json_each(?) j ON j.value->>'$.code'=b.code WHERE b.company_id=? AND b.active
     ON CONFLICT(company_id,branch_id,employee_id) DO UPDATE SET role=excluded.role,active=1`,
          target,
          JSON.stringify(assignments),
          b.id,
        ),
        expect(db, "changes()=?", assignments.length),
      );
  }
  if (
    writing !== undefined ||
    isAdmin ||
    !["contracts", "sales"].includes(dept)
  ) {
    jobs.push(
      stmt(
        db,
        "DELETE FROM contract_private__employee_writing_branches WHERE workspace=? AND employee=?",
        scope.workspace,
        target,
      ),
    );
    if (writing)
      jobs.push(
        stmt(
          db,
          "INSERT INTO contract_private__employee_writing_branches(workspace,employee,branch_id) SELECT ?,?,value FROM json_each(?)",
          scope.workspace,
          target,
          JSON.stringify(writing.map((k) => selected.get(k).root)),
        ),
      );
  }
  if (preference != null)
    jobs.push(
      stmt(
        db,
        `INSERT INTO contract_private__form_branch_defaults(workspace,employee,branch_id) VALUES(?,?,?) ON CONFLICT(workspace,employee) DO UPDATE SET branch_id=excluded.branch_id`,
        scope.workspace,
        target,
        selected.get(preference).root,
      ),
    );
  else if (!isAdmin)
    jobs.push(
      stmt(
        db,
        `DELETE FROM contract_private__form_branch_defaults WHERE workspace=? AND employee=? AND (? OR branch_id NOT IN (SELECT value FROM json_each(?)))`,
        scope.workspace,
        target,
        +Object.hasOwn(p, "defaultFormBranch"),
        JSON.stringify(
          (writing ?? Object.keys(branchRoles)).map(
            (k) => selected.get(k).root,
          ),
        ),
      ),
    );
  if (Object.hasOwn(p, "phone")) jobs.push(savePhone(db,target,p.phone));
  else if (create && p.requestId) jobs.push(stmt(db,
    `INSERT INTO cf_employee_profiles(employee,phone)
     SELECT ?,json_extract(payload,'$.phone') FROM contract_private__approvals WHERE id=? AND kind='access'`,target,p.requestId));
  if (Object.hasOwn(p, "canTransfer")) {
    if (typeof p.canTransfer !== "boolean") invalid();
    jobs.push(
      stmt(
        db,
        "INSERT INTO contract_private__transfer_permissions(workspace,employee,allowed) VALUES(?,?,?) ON CONFLICT(workspace,employee) DO UPDATE SET allowed=excluded.allowed",
        scope.workspace,
        target,
        +p.canTransfer,
      ),
    );
  }
  jobs.push(
    stmt(
      db,
      `INSERT INTO app__audit_events(company_id,actor_id,action,entity_type,entity_id,detail,occurred_at) VALUES(?,?,?,'employees',?,?,?)`,
      scope.id,
      id,
      p.action,
      target,
      JSON.stringify({
        role: p.role,
        department: dept,
        departments,
        active: p.active,
        branchRoles,
        writing,
        preference,
        username: handle,
        request: p.requestId,
      }),
      now,
    ),
  );
  const reset = !create && Object.hasOwn(p,"newPassword");
  if (reset) jobs.push(...await passwordResetJobs(db,id,scope,target,p.newPassword));
  else if (!create) jobs.push(matchManagedEmployee(db,id,target));
  await atomic(db, jobs);
  return reset ? {passwordChanged:true} : true;
}
