import { branchPolicy } from "./access.mjs";
import BranchBrands from "../../branch-brands.js";
import { AuthError } from "./auth.mjs";
import { timestampUTC } from "./workspace.mjs";
import { atomic, expect } from "./transaction.mjs";
import { Conflict } from "./management.mjs";
const baghdad = ["الدورة", "الجادرية", "البياع"];
const strip = (name) =>
  name
    .trim()
    .replace(/^فرع +/, "")
    .trim();
const provincial = (name) => !baghdad.includes(strip(name));
const region = (name) =>
  strip(name) === "الموصل"
    ? "نينوى"
    : strip(name) === "الحلة"
      ? "بابل"
      : strip(name);
const list = async (db, query, ...args) =>
  (
    await db
      .prepare(query)
      .bind(...args)
      .all()
  ).results;
const audit = (db, co, id, action, key, value, type = "companies") =>
  db
    .prepare(
      `INSERT INTO app__audit_events(company_id,actor_id,action,entity_type,entity_id,occurred_at,detail)
 VALUES (?,?,?,?,?,?,?)`,
    )
    .bind(co, id, action, type, key, timestampUTC(), JSON.stringify(value));
async function brands(db, id, code) {
  const all = await list(
    db,
    `SELECT c.id,c.code,c.shared_brand,m.role='administrator' AS admin, m.department,
      c.form_priority_id,c.plate_company_routing FROM app__companies s JOIN app__companies c
     ON c.id=s.id OR (s.shared_brand=1 AND c.shared_brand=1)
     LEFT JOIN app__company_memberships m ON m.company_id=c.id AND m.employee_id=? AND m.active=1
     JOIN app__employees e ON e.id=? AND e.active=1
     WHERE s.code=? AND s.active=1 AND c.active=1 ORDER BY c.code`,
    id,
    id,
    code,
  );
  const src = all.find((c) => c.code === code);
  if (!src?.department || src.department === "agent") throw new AuthError(403);
  const root = src.shared_brand ? all.find((c) => c.code === "bakheet") : src;
  if (!root) throw new AuthError(403);
  return { all, src, root };
}

export async function formPreference(db, id, p, write) {
  const { all, src, root } = await brands(db, id, p.company);
  const plate = Object.hasOwn(p, "plateRouting");
  const saving = plate
    ? p.plateRouting !== null
    : Object.hasOwn(p, "preferred");
  if (!saving) {
    if (plate) return !!(src.shared_brand && root.plate_company_routing);
    const valid = all.filter((c) => c.department);
    return (
      valid.find((c) => c.id === root.form_priority_id) ??
      valid.find((c) => c.code === "imad") ??
      valid[0]
    ).code;
  }
  if (!write || !root.admin || !src.shared_brand) throw new AuthError(403);
  const target = plate ? root : all.find((c) => c.code === p.preferred);
  if (!target?.admin || target.code===BranchBrands.cars) throw new AuthError(403);
  if (plate && typeof p.plateRouting !== "boolean") throw new AuthError(400);
  const field = plate ? "plate_company_routing" : "form_priority_id";
  const value = plate ? +p.plateRouting : target.id;
  if (root[field] !== value)
    await atomic(db, [
      db
        .prepare(
          "UPDATE app__companies SET " +
            field +
            "=? WHERE id=? AND " +
            field +
            " IS ?",
        )
        .bind(value, root.id, root[field]),
      expect(db, "changes()=1"),
      audit(
        db,
        root.id,
        id,
        plate ? "plate_company_routing" : "form_brand_priority",
        target.id,
        {},
      ),
    ]);
  return plate ? p.plateRouting : target.code;
}

export async function createBranch(db, id, p) {
  const { all } = await brands(db, id, p.company);
  if (!all.every((c) => c.admin)) throw new AuthError(403);
  const label =
    typeof p.name === "string" ? p.name.trim().replace(/\s+/g, " ") : "";
  if (
    label.length < 2 ||
    label.length > 80 ||
    /[\x00-\x1f\x7f]/.test(label) ||
    label.startsWith("فرع ") ||
    !provincial(label)
  )
    throw new AuthError(400);
  const tasks = [];
  for (const c of all) {
    const prior = await list(
      db,
      "SELECT code,name,active FROM app__branches WHERE company_id=? AND (name=? OR code=?)",
      c.id,
      label,
      label,
    );
    if (prior.length) {
      if (prior.some((b) => !b.active || b.code !== label || b.name !== label))
        throw new Conflict();
      continue;
    }
    const key = crypto.randomUUID();
    tasks.push(
      expect(
        db,
        "EXISTS(SELECT 1 FROM app__company_memberships WHERE company_id=? AND employee_id=? AND role='administrator' AND active=1)",
        c.id,
        id,
      ),
      db
        .prepare(
          "INSERT INTO app__branches(id,company_id,code,name,active)VALUES(?,?,?,?,1)",
        )
        .bind(key, c.id, label, label),
      audit(db, c.id, id, p.action, key, { name: label }, "branches"),
    );
  }
  if (tasks.length) await atomic(db, tasks);
  return label;
}
function equal(left, right) {
  if (!left || !right || Object.keys(left).length !== Object.keys(right).length)
    return false;
  return Object.keys(left).every(
    (k) => Object.hasOwn(right, k) && left[k] === right[k],
  );
}
export async function directory(db, id, p) {
  const { src, root } = await brands(db, id, p.company),
    co = root.id;
  const scope = await branchPolicy(db, id, p.company);
  const branches = [...scope.values()]
    .filter((b) => b.member && provincial(b.name))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const version = (
    await db
      .prepare(
        "SELECT max(id) AS n FROM app__audit_events WHERE action='agent_directory_save' AND entity_id=?",
      )
      .bind(co)
      .first()
  ).n;
  const raw = await list(
    db,
    `SELECT b.name AS branch,p.province,a.name,a.agency_no AS agencyNo,a.agency_date AS agencyDate,a.agency_from AS agencyFrom
 FROM app__branches b LEFT JOIN contract_private__agent_provinces p ON p.branch=b.name AND p.workspace=?
 LEFT JOIN contract_private__branch_agent_mandates a ON a.workspace=? AND a.branch=b.name WHERE b.company_id=? AND b.active=1`,
    co,
    co,
    src.id,
  );
  const contacts = await list(
    db,
    "SELECT province,name,agency_no AS agencyNo,agency_date AS agencyDate,agency_from AS agencyFrom FROM contract_private__agent_contacts WHERE workspace=?",
    co,
  );
  const provinces = new Map(
    raw.map((r) => [r.branch, r.province ?? region(r.branch)]),
  );
  const overrides = new Map(
    raw.filter((r) => r.name != null).map((r) => [r.branch, r]),
  );
  const people = new Map(contacts.map((r) => [r.province, r]));
  function rows() {
    return branches.map((b) => {
      const province = provinces.get(b.name);
      const agent = overrides.get(b.name) ?? people.get(province);
      return {
        branch: b.name,
        province,
        name: agent?.name ?? "",
        agencyNo: agent?.agencyNo ?? "",
        agencyFrom: agent?.agencyFrom ?? "",
        agencyDate: agent?.agencyDate ?? "",
        canEdit: b.manager,
      };
    });
  }
  const previous = rows();
  if (p.action === "agent_directory") return previous;
  if (![...scope.values()].some((b) => b.manager)) throw new AuthError(403);
  if (
    !Array.isArray(p.previous) ||
    previous.length !== p.previous.length ||
    !previous.every((r, i) => equal(r, p.previous[i]))
  )
    throw new Conflict();
  if (!Array.isArray(p.agents) || p.agents.length > 256)
    throw new AuthError(400);
  const seen = new Set(),
    updates = new Map();
  const tasks = [
    expect(
      db,
      "(SELECT max(id) FROM app__audit_events WHERE action='agent_directory_save' AND entity_id=?) IS ?",
      co,
      version,
    ),
  ];
  for (const item of p.agents) {
    const row = previous.find((r) => r.branch === item?.branch);
    if (!row?.canEdit || (!src.admin && item.province !== row.province))
      throw new AuthError(403);
    const branch = row.branch;
    if (
      seen.has(branch) ||
      typeof item.name !== "string" ||
      typeof item.province !== "string"
    )
      throw new AuthError(400);
    seen.add(branch);
    const province = item.province.trim(),
      name = item.name.trim();
    const agencyNo = String(item.agencyNo ?? row.agencyNo).trim(),
      agencyFrom = String(item.agencyFrom ?? row.agencyFrom).trim(),
      agencyDate = item.agencyDate ?? row.agencyDate;
    if (
      !province ||
      province.length > 80 ||
      [name, agencyNo, agencyFrom].some((v) => v.length > 200) ||
      (agencyDate &&
        (!/^\d{4}-\d{2}-\d{2}$/.test(agencyDate) ||
          !Number.isFinite(Date.parse(agencyDate)) ||
          new Date(agencyDate).toISOString().slice(0, 10) !== agencyDate))
    )
      throw new AuthError(400);
    const person = { name, agencyNo, agencyFrom, agencyDate };
    if (src.admin) {
      if (updates.has(province) && !equal(updates.get(province), person))
        throw new AuthError(400);
      provinces.set(branch, province);
      people.set(province, person);
      updates.set(province, person);
      tasks.push(
        db
          .prepare(
            "INSERT INTO contract_private__agent_provinces(workspace,branch,province) VALUES(?,?,?) ON CONFLICT(workspace,branch) DO UPDATE SET province=excluded.province",
          )
          .bind(co, branch, province),
      );
    } else overrides.set(branch, person);
    const table = src.admin ? "agent_contacts" : "branch_agent_mandates",
      key = src.admin ? "province" : "branch";
    tasks.push(
      db
        .prepare(
          `INSERT INTO contract_private__${table}(workspace,${key},name,agency_no,agency_date,agency_from) VALUES(?,?,?,?,?,?)
   ON CONFLICT(workspace,${key}) DO UPDATE SET name=excluded.name,agency_no=excluded.agency_no,agency_date=excluded.agency_date,agency_from=excluded.agency_from`,
        )
        .bind(
          co,
          src.admin ? province : branch,
          name,
          agencyNo,
          agencyDate || null,
          agencyFrom,
        ),
    );
  }
  if (src.admin) {
    const clear = [...overrides.keys()].filter((b) =>
      updates.has(provinces.get(b)),
    );
    for (const key of clear) overrides.delete(key);
    if (clear.length)
      tasks.push(
        db
          .prepare(
            "DELETE FROM contract_private__branch_agent_mandates WHERE workspace=? AND branch IN(SELECT value FROM json_each(?))",
          )
          .bind(co, JSON.stringify(clear)),
      );
  }
  const updated = rows();
  await atomic(db, [
    ...tasks,
    audit(db, src.id, id, p.action, co, { before: previous, after: updated }),
  ]);
  return updated;
}
