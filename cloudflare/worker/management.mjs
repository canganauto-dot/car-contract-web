import { branchPolicy, documentKey } from "./access.mjs";
import BranchBrands from "../../branch-brands.js";
import { AuthError } from "./auth.mjs";
import { jsonObject } from "./data.mjs";
import { atomic, expect } from "./transaction.mjs";
import { hasDepartmentSQL } from "./departments.mjs";
export class Conflict extends Error {
  constructor() {
    super("تغيّرت البيانات. حدّث القائمة وأعد المحاولة.");
    this.status = 409;
  }
}
export async function sellers(db, actor, p) {
  const branch = [...(await branchPolicy(db, actor, p.company)).values()].find(
    (b) => b.name === p.branch,
  );
  return branchSellers(db, branch);
}

// Only accept a grant from the current request's branch policy.
export async function branchSellers(db, branch) {
  if (
    !branch?.member ||
    !["contracts", "management", "sales"].includes(branch.department)
  )
    throw new AuthError(403);
  const { results } = await db
    .prepare(
      `SELECT e.id,e.display_name AS name FROM app__branch_memberships b
  JOIN app__company_memberships m ON m.company_id=b.company_id AND m.employee_id=b.employee_id
  JOIN app__employees e ON e.id=b.employee_id WHERE b.company_id=? AND b.branch_id=?
  AND b.active=1 AND m.active=1 AND e.active=1 AND ${hasDepartmentSQL("m","sales")} ORDER BY e.display_name,e.id`,
    )
    .bind(branch.company, branch.branch)
    .all();
  return results.filter((r) =>
    /^[^\s0-9٠-٩]+(?:\s+[^\s0-9٠-٩]+)+$/.test(r.name.trim()),
  );
}

export async function formHistory(db, id, p) {
  const row = await db
    .prepare(
      "SELECT branch_id,company_id FROM contract_private__sales_forms WHERE id=?",
    )
    .bind(p.id)
    .first();
  const grant = (await branchPolicy(db, id, p.company)).get(row?.branch_id);
  if (
    !grant?.manager ||
    grant.company !== row.company_id ||
    ["hr", "agent"].includes(grant.department)
  )
    throw new AuthError(403);
  const { results } = await db
    .prepare(
      `SELECT h.version,h.recorded_at AS "at",h.action,e.display_name AS "by",h.snapshot
 FROM contract_private__form_history h JOIN app__employees e ON e.id=h.actor WHERE h.form_id=? ORDER BY h.version DESC`,
    )
    .bind(p.id)
    .all();
  const history = [];
  for (const h of results)
    history.push({
      ...h,
      at: h.at.replace(" ", "T").replace(/\+00$/, "+00:00"),
      snapshot: await jsonObject(db, h.snapshot),
    });
  return history;
}

const stages = new Set(
  "startup font renderer runtime login refresh session document_page draft issue read download upload layouts forms_list form_publish form_save number qr_issue list print".split(
    " ",
  ),
);
const categories = new Set(
  "offline timeout network session denied server response font renderer storage other conflict request".split(
    " ",
  ),
);
export async function diagnostics(db, actor, p) {
  const branches = [
    ...(await branchPolicy(db, actor, p.company)).values(),
  ].filter((b) => b.member);
  const now = Date.now(),
    minute = Math.floor(now / 60000);
  if (p.action === "diagnostic_list") {
    const ids = branches.filter((b) => b.manager).map((b) => b.branch);
    if (!ids.length) throw new AuthError(403);
    const { results } = await db
      .prepare(
        `SELECT e.minute,b.name AS branch,e.stage,e.category
    FROM contract_private__workspace_errors e JOIN app__branches b ON b.id=e.branch_id AND b.company_id=e.company_id
    WHERE e.branch_id IN (${ids.map(() => "?").join(",")}) AND e.minute>? ORDER BY e.minute DESC,e.received DESC LIMIT 150`,
      )
      .bind(...ids, minute - 43200)
      .all();
    return results.map(({ minute, ...item }) => ({
      ...item,
      at: new Date(minute * 60000).toISOString(),
    }));
  }
  if (!Array.isArray(p.events) || p.events.length > 40)
    throw new AuthError(400);
  const target =
    branches.find((b) => b.branch === p.branch) ??
    branches.sort((a, b) => a.branch.localeCompare(b.branch))[0];
  if (!target) throw new AuthError(403);
  const rows = p.events.filter(
    (r) =>
      r &&
      Number.isSafeInteger(r.minute) &&
      r.minute >= minute - 43200 &&
      r.minute <= minute + 5 &&
      categories.has(r.category),
  );
  if (rows.length)
    await db.batch(
      rows.map((r) =>
        db
          .prepare(
            `INSERT INTO contract_private__workspace_errors
   (company_id,branch_id,reporter,minute,stage,category,received) VALUES (?,?,?,?,?,?,?) ON CONFLICT DO NOTHING`,
          )
          .bind(
            target.company,
            target.branch,
            actor,
            r.minute,
            stages.has(r.stage) ? r.stage : "request",
            r.category,
            new Date(now).toISOString(),
          ),
      ),
    );
  return true;
}

export async function permissions(db, actor, p) {
  const grant = (await branchPolicy(db, actor, p.company)).get(p.branch);
  if (!grant?.admin) throw new AuthError(403);
  const base = await db
    .prepare(
      `SELECT b.id FROM app__branches b JOIN app__company_memberships m
  ON m.company_id=b.company_id WHERE b.code=? AND b.company_id=? AND b.active=1
  AND m.employee_id=? AND m.role='administrator' AND m.active=1`,
    )
    .bind(grant.code, grant.workspace, actor)
    .first();
  if (!base) throw new AuthError(403);
  const personal = p.employee != null;
  let writing;
  if (personal) {
    const target = (await branchPolicy(db, p.employee, p.company)).get(
      p.branch,
    );
    if (!target?.contracts || target.admin) throw new AuthError(403);
    writing = { version: target.writingVersion, allowed: target.allowed,
      ...(target.legacy ? { legacy: target.overrides } : {}) };
  }
  const table = personal
    ? "contract_private__staff_document_overrides"
    : "contract_private__branch_document_defaults";
  const keys = personal ? [base.id, p.employee] : [base.id];
  const existing = await db
    .prepare(
      "SELECT rules,version FROM " +
        table +
        " WHERE branch_id=?" +
        (personal ? " AND employee_id=?" : ""),
    )
    .bind(...keys)
    .first();
  const old = await jsonObject(db, existing?.rules);
  const version = existing?.version ?? 0;
  if (p.action === "document_permissions_get")
    return { rules: old, version, defaults: grant.defaults, ...(personal ? { writing } : {}) };
  if (!Number.isSafeInteger(p.version) || p.version !== version)
    throw new Conflict();
  const rules = p.rules;
  if (
    !rules ||
    Array.isArray(rules) ||
    typeof rules !== "object" ||
    new TextEncoder().encode(JSON.stringify(rules)).length > 12000 ||
    Object.entries(rules).some(
      ([k, v]) =>
        typeof v !== "boolean" ||
        (!["archive","bankAll","contracts","books"].includes(k) &&
          (personal || !["forms","agencies"].includes(k) && !/^brand:[A-Za-z0-9_-]{1,64}$/.test(k)) && !documentKey.test(k)),
    )
  )
    throw new AuthError(400);
  if (!personal && (BranchBrands.scoped(rules) || BranchBrands.scoped(old))) {
    // An old settings screen cannot silently remove an existing restriction.
    if (!BranchBrands.scoped(rules)) throw new AuthError(400);
    const { results } = await db.prepare(
      "SELECT c.code FROM app__companies c JOIN app__companies w ON w.id=? WHERE c.active AND (c.id=w.id OR c.shared_brand AND w.shared_brand)"
    ).bind(grant.workspace).all();
    const choices = new Set(results.filter(c=>BranchBrands.eligible(c.code,grant.name)).map(c=>"brand:"+c.code));
    const selected = Object.keys(rules).filter(k=>k.startsWith("brand:") && rules[k]);
    if (!selected.length || selected.some(k=>!choices.has(k))) throw new AuthError(400);
  }
  const changes = [];
  let nextWriting = writing;
  if (p.writing !== undefined) {
    if (!personal || !p.writing) throw new AuthError(400);
    const { allowed, version: expected } = p.writing;
    if (expected !== writing.version) throw new Conflict();
    if (allowed !== null && (!Array.isArray(allowed) || allowed.length > 500 ||
        new Set(allowed).size !== allowed.length ||
        allowed.some(key => typeof key !== "string" || !documentKey.test(key))))
      throw new AuthError(400);
    const value = allowed === null ? null : JSON.stringify(allowed);
    changes.push(expected === 0
      ? db.prepare("INSERT OR IGNORE INTO cf_employee_document_access(workspace,employee,allowed) VALUES(?,?,?)")
        .bind(grant.workspace, p.employee, value)
      : db.prepare("UPDATE cf_employee_document_access SET allowed=?,version=version+1 WHERE workspace=? AND employee=? AND version=?")
        .bind(value, grant.workspace, p.employee, expected), expect(db, "changes()=1"));
    nextWriting = { version: expected + 1, allowed };
  }
  const selector = "branch_id" + (personal ? ",employee_id" : "");
  const write =
    version === 0
      ? db
          .prepare(
            "INSERT OR IGNORE INTO " +
              table +
              " (" +
              selector +
              ",rules,version) SELECT " +
              keys.map(() => "?").join(",") +
              ",?,1 WHERE 1=1 RETURNING version",
          )
          .bind(...keys, JSON.stringify(rules))
      : db
          .prepare(
            "UPDATE " +
              table +
              " SET rules=?,version=version+1 WHERE branch_id=?" +
              (personal ? " AND employee_id=?" : "") +
              " AND version=? RETURNING version",
          )
          .bind(JSON.stringify(rules), ...keys, version);
  const audit = db
    .prepare(
      `INSERT INTO app__audit_events(company_id,branch_id,actor_id,action,entity_type,entity_id,occurred_at,detail)
 SELECT ?,?,?,'document_permissions_save',?,?,?,? WHERE changes()=1`,
    )
    .bind(
      grant.company,
      grant.branch,
      actor,
      personal ? "employees" : "branches",
      p.employee ?? p.branch,
      new Date().toISOString(),
      JSON.stringify({ previous: old, rules, version: version + 1,
        ...(changes.length ? { previousWriting: writing, writing: nextWriting } : {}) }),
    );
  await atomic(db, [write, expect(db, "changes()=1"), ...changes, audit]);
  return {
    rules,
    version: version + 1,
    defaults: personal ? grant.defaults : rules,
    ...(personal ? { writing: nextWriting } : {}),
  };
}
