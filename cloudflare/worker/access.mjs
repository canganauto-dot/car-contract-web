import { jsonObject } from "./data.mjs";

// Actor must come from a verified session. A brand can share configuration
// without inheriting login, department or archive grants from the other brand.
const permissionsSQL = (singleBrand) => `
WITH member AS (
 SELECT c.id AS company, c.code AS brand, e.id AS actor,
        CASE WHEN c.shared_brand=1 THEN (SELECT id FROM app__companies WHERE code='bakheet' AND shared_brand=1) ELSE c.id END AS workspace,
        m.role='administrator' AS admin,
        CASE WHEN m.role='administrator' THEN 'management' ELSE m.department END AS department
 FROM app__employees e JOIN app__company_memberships m ON m.employee_id=e.id AND m.active=1
 JOIN app__companies c ON c.id=m.company_id AND c.active=1
 WHERE e.id=? AND e.active=1 ${singleBrand ? "AND c.code=?" : ""}
)
SELECT m.*, b.id AS branch, b.name, b.code,
       bm.role AS branch_role,
       d.rules AS defaults_json, o.rules AS overrides_json,
       (SELECT count(*) FROM contract_private__employee_writing_branches w
           WHERE w.workspace=m.workspace AND w.employee=m.actor) AS has_writing_set,
       EXISTS(SELECT 1 FROM contract_private__employee_writing_branches w
           JOIN app__branches a ON a.id=w.branch_id AND a.active=1 AND a.code=b.code
           WHERE w.workspace=m.workspace AND w.employee=m.actor) AS writer
FROM member m
JOIN app__branches b ON b.company_id=m.company AND b.active=1
JOIN app__branches base ON base.company_id=m.workspace AND base.code=b.code
LEFT JOIN app__branch_memberships bm ON bm.company_id=m.company AND bm.employee_id=m.actor
     AND bm.branch_id=b.id AND bm.active=1
LEFT JOIN contract_private__branch_document_defaults d ON d.branch_id=base.id
LEFT JOIN contract_private__staff_document_overrides o ON o.branch_id=base.id AND o.employee_id=m.actor
WHERE m.admin=1 OR bm.employee_id IS NOT NULL OR m.department='agent'
`;

export function rule(defaults, overrides, ...keys) {
  for (const grant of [overrides, defaults]) {
    for (const key of keys) {
      if (key && Object.hasOwn(grant, key)) return grant[key] === true;
    }
  }
  return true;
}

export async function branchPolicy(db, actor, brand) {
  if (!actor || !brand) return new Map();
  const { results } = await db
    .prepare(permissionsSQL(true))
    .bind(actor, brand)
    .all();
  return decodeGrants(db, results);
}

// Archive access and the wider bank-reader scope do not confer management.
export function dashboardBranch(grant) {
  return grant.manager && grant.contracts && grant.archive;
}

// This projection is read-only. Never widen branch membership, writing or the main archive.
export async function bankReaders(db, policies) {
  const readers=new Map([...policies].filter(([,g])=>g.contracts && g.archive));
  const all=[...readers.values()].find(g=>g.admin ||
    (g.overrides.bankAll ?? g.defaults.bankAll ?? (g.department==="management" || g.code==="الدورة" || g.name==="الدورة")));
  if(!all || all.admin)return readers;
  const {results}=await db.prepare("SELECT id,code,name FROM app__branches WHERE active=1 AND company_id=?")
    .bind(all.company).all();
  for(const {id,code,name} of results){
    // Preserve an explicit archive denial on an assigned branch.
    if(!policies.has(id))readers.set(id,{company:all.company,branch:id,name,code,bankOnly:true});
  }
  return readers;
}

// Run independent reads in one D1 transaction. The caller still selects which
// companies are in scope. Never share a policy between actors or requests.
export async function readWithPolicies(db, actor, reads, brand) {
  const one = brand !== undefined;
  const query = db.prepare(permissionsSQL(one));
  const [policies, ...sets] = await db.batch([
    one ? query.bind(actor, brand ?? null) : query.bind(actor),
    ...reads,
  ]);
  const grouped = new Map();
  for (const row of policies.results) {
    if (!grouped.has(row.brand)) grouped.set(row.brand, []);
    grouped.get(row.brand).push(row);
  }
  return {
    rows: sets.map((set) => set.results),
    policy: (code) => decodeGrants(db, grouped.get(code) || []),
  };
}

export async function readWithBranch(db, actor, brand, query) {
  const {
    rows: [[row]],
    policy,
  } = await readWithPolicies(db, actor, [query], brand ?? null);
  const grant =
    row && brand ? (await policy(brand)).get(row.branch_id) : undefined;
  return [row, grant];
}

async function decodeGrants(db, results) {
  const grants = new Map();
  for (const row of results) {
    const defaults = await jsonObject(db, row.defaults_json);
    const overrides = await jsonObject(db, row.overrides_json);
    const admin = row.admin === 1;
    const member = admin || !!row.branch_role;
    const writing =
      member && (admin || row.has_writing_set === 0 || row.writer === 1);
    const contracts =
      member && ["management", "contracts"].includes(row.department);
    const archive =
      admin || (contracts && rule(defaults, overrides, "archive"));
    const transfer = row.department === "agent" || archive;
    grants.set(row.branch, {
      company: row.company,
      workspace: row.workspace,
      branch: row.branch,
      name: row.name,
      code: row.code,
      role: row.branch_role,
      hasWritingSet: row.has_writing_set > 0,
      selectedWriter: row.writer === 1,
      department: row.department,
      member,
      admin,
      manager: admin || row.branch_role === "branch_manager",
      writing,
      archive,
      transfer,
      contracts,
      defaults,
      overrides,
    });
  }
  return grants;
}

const baseTypes = new Set(["cash", "exchange", "installment", "external"]);
export async function canIssue(db, scope, data) {
  if (!scope?.contracts || !scope.writing) return false;
  if (scope.admin) return true;
  const book = data?.standaloneBook;
  if (book != null && !["", "false"].includes(String(book))) {
    return (
      /^[0-9]{1,16}$/.test(String(book)) &&
      rule(scope.defaults, scope.overrides, "book:" + book, "books")
    );
  }
  if (!baseTypes.has(data?.contractType)) return false;
  let specific = null;
  if (
    typeof data.templateId === "string" &&
    /^template-[a-zA-Z0-9_-]{1,110}$/.test(data.templateId)
  ) {
    const key = "contract:" + data.templateId;
    const version = await db
      .prepare(
        "SELECT v.layout FROM app__templates t JOIN app__template_versions v ON v.template_id=t.id WHERE t.company_id=? AND t.template_key=? ORDER BY v.version DESC LIMIT 1",
      )
      .bind(scope.workspace, key)
      .first();
    const layout = await jsonObject(db, version?.layout);
    if (
      layout.contractTemplates?.some(
        (item) =>
          item.id === data.templateId && item.baseType === data.contractType,
      )
    )
      specific = key;
  }
  return rule(
    scope.defaults,
    scope.overrides,
    specific,
    "contract:" + data.contractType,
    "contracts",
  );
}
