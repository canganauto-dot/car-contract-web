import { jsonObject } from "./data.mjs";
import { AuthError } from "./auth.mjs";
async function workspace(db, actor, code) {
  const member = await db
    .prepare(
      `
  SELECT base.id,base.shared_brand,m.role,m.department,
     coalesce(CAST(h.revision AS TEXT),'0') AS revision
  FROM app__companies co JOIN app__company_memberships m ON m.company_id=co.id AND m.active=1
  JOIN app__employees e ON e.id=m.employee_id AND e.active=1
  JOIN app__companies base ON base.id=CASE WHEN co.shared_brand=1 THEN
   (SELECT id FROM app__companies WHERE code='bakheet' AND shared_brand=1) ELSE co.id END
  LEFT JOIN contract_private__layout_heads h ON h.company_id=base.id
  WHERE co.active=1 AND base.active=1 AND co.code=? AND e.id=?
 `,
    )
    .bind(code, actor)
    .first();
  if (!member || member.department === "agent") throw new AuthError(403);
  return member;
}

async function catalogHistory(db, id) {
  return (
    await db
      .prepare(
        `
 SELECT v.created_at,v.layout FROM app__templates t JOIN app__template_versions v ON v.template_id=t.id
 WHERE t.company_id=? AND t.template_key='contract:template-catalog' ORDER BY v.version DESC
 `,
      )
      .bind(id)
      .all()
  ).results;
}
export async function templateCatalog(db, actor, code) {
  const root = await workspace(db, actor, code);
  const history = await catalogHistory(db, root.id);
  const catalog = await jsonObject(db, history[0]?.layout);
  return catalog.retiredTemplates ?? [];
}
export async function retirementTimes(db, id) {
  const history = await catalogHistory(db, id);
  const result = Object.create(null);
  const pending = new Set();
  for (let i = 0; i < history.length; i++) {
    const { layout, created_at } = history[i];
    const contents = await jsonObject(db, layout);
    if (i === 0) {
      for (const key of contents.retiredTemplates ?? []) {
        if (contents.retiredAt?.[key] != null)
          result[key] = Number(contents.retiredAt[key]);
        else pending.add(key);
      }
    }
    for (const key of pending) {
      if (contents.retiredTemplates?.includes(key))
        result[key] = Date.parse(created_at);
      else pending.delete(key);
    }
    if (!pending.size) break;
  }
  return result;
}

export async function layouts(db, actor, params) {
  const root = await workspace(db, actor, params.company);
  if (
    root.role !== "administrator" &&
    !["management", "contracts"].includes(root.department)
  )
    throw new AuthError(403);
  const shared = root.shared_brand === 1;
  const known =
    params.layoutVersions &&
    typeof params.layoutVersions === "object" &&
    !Array.isArray(params.layoutVersions)
      ? params.layoutVersions
      : null;
  const query = `
   WITH ranked AS (
    SELECT t.template_key AS scope,v.id,row_number() OVER (PARTITION BY t.template_key
     ORDER BY ${shared ? "v.created_at DESC," : ""}v.version DESC,v.id) AS n
    FROM app__templates t JOIN app__template_versions v ON t.id=v.template_id
    JOIN app__companies c ON t.company_id=c.id AND c.active=1
    WHERE ${shared ? "c.shared_brand=1" : "c.id=?"}
    ${shared || known ? "AND (t.template_key GLOB 'book:*' OR t.template_key GLOB 'contract:*')" : ""}
   ) SELECT scope,ranked.id,v.layout,v.renderer_version FROM ranked
    JOIN app__template_versions v ON v.id=ranked.id WHERE n=1`;
  const stmt = db.prepare(query);
  const { results } = await (shared ? stmt : stmt.bind(root.id)).all();
  const response = { revision: root.revision, layouts: Object.create(null) };
  if (known)
    response.versions = Object.fromEntries(
      results.map((row) => [row.scope, row.id]),
    );
  for (const row of results) {
    if (known && known[row.scope] === row.id) continue;
    const layout = await jsonObject(db, row.layout);
    if (row.scope === "contract:template-catalog")
      layout.retiredAt = await retirementTimes(db, root.id);
    response.layouts[row.scope] = { layout, baseHash: row.renderer_version };
  }
  if (Object.hasOwn(params, "printBuild")) {
    response.printAvailable = !!(await db
      .prepare(
        "SELECT 1 FROM contract_private__print_editions WHERE company_id=? AND version_key=? LIMIT 1",
      )
      .bind(root.id, String(params.printBuild) + ":" + root.revision)
      .first());
  }
  return response;
}

export async function layoutInfo(db, id, p) {
  const scope = await workspace(db, id, p.company);
  if (p.action === "layout_revision") {
    if (
      scope.role !== "administrator" &&
      !["management", "contracts"].includes(scope.department)
    )
      throw new AuthError(403);
    return scope.revision;
  }
  const { results } = await db
    .prepare(
      `SELECT t.template_key,v.layout FROM app__templates t JOIN app__template_versions v
    ON t.id=v.template_id AND v.company_id=t.company_id AND v.version=(SELECT max(version) FROM app__template_versions WHERE template_id=t.id)
    WHERE t.company_id=? AND t.template_key LIKE 'contract:%'`,
    )
    .bind(scope.id)
    .all();
  const out = {};
  for (const row of results) {
    const obj = await jsonObject(db, row.layout);
    if (Object.hasOwn(obj, "paperFields"))
      out[row.template_key] = obj.paperFields;
  }
  return out;
}
