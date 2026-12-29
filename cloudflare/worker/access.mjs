import { jsonObject } from "./data.mjs";
import BranchBrands from "../../branch-brands.js";
import { departments, extrasSQL, hasDepartmentSQL } from "./departments.mjs";

// Actor must come from a verified session. A brand can share configuration
// without inheriting login, department or archive grants from the other brand.
// Only transfer reads may request the separate, read-only agent projection.
// Never give its all-branch visibility to a contract, bank or writing query.
const permissionsSQL = (singleBrand, agentView = false) => `
WITH member AS (
 SELECT c.id AS company, c.code AS brand, e.id AS actor,
        c.code='bakheet_auto' AND m.role<>'administrator' AND NOT EXISTS(
          SELECT 1 FROM app__company_memberships peer JOIN app__companies other ON other.id=peer.company_id
          WHERE peer.employee_id=e.id AND peer.active AND other.active AND other.shared_brand AND other.id<>c.id
        ) AS cars_only,
        CASE WHEN c.shared_brand=1 THEN (SELECT id FROM app__companies WHERE code='bakheet' AND shared_brand=1) ELSE c.id END AS workspace,
        ${agentView ? "0 AS admin,'agent' AS department,'[]' AS extra_departments" :
          `m.role='administrator' AS admin,
          CASE WHEN m.role='administrator' THEN 'management' ELSE m.department END AS department,
          ${extrasSQL("m")} AS extra_departments`}
 FROM app__employees e JOIN app__company_memberships m ON m.employee_id=e.id AND m.active=1
 JOIN app__companies c ON c.id=m.company_id AND c.active=1
 WHERE e.id=? AND e.active=1 ${singleBrand ? "AND c.code=?" : ""}
 ${agentView ? "AND " + hasDepartmentSQL("m","agent") : ""}
)
SELECT m.*, b.id AS branch, b.name, b.code,
       ${agentView ? "NULL" : "bm.role"} AS branch_role,
       d.rules AS defaults_json, o.rules AS overrides_json,
       personal.allowed AS personal_keys, personal.version AS personal_version,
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
LEFT JOIN cf_employee_document_access personal ON personal.workspace=m.workspace AND personal.employee=m.actor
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

export async function branchPolicy(db, actor, brand, agentView = false) {
  if (!actor || !brand) return new Map();
  const { results } = await db
    .prepare(permissionsSQL(true, agentView))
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
export async function readWithPolicies(db, actor, reads, brand, agentView = false) {
  const one = brand !== undefined;
  const query = db.prepare(permissionsSQL(one, agentView));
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
  // Each call covers one employee and one workspace. Old dialogs saved
  // personal restrictions against just the currently selected branch.
  const writingVersion = results[0]?.personal_version ?? 0;
  const allowed = results[0]?.personal_keys == null ? null : JSON.parse(results[0].personal_keys);
  const legacyDenials = {};
  let legacy = false;
  for (const row of results) {
    const defaults = await jsonObject(db, row.defaults_json);
    // A regional-only employee may work in a mixed branch. Keep the
    // branch's denials and restrict the printable letterhead as well.
    if (row.cars_only) {
      const allowed = BranchBrands.allows(defaults, row.brand, row.name);
      for (const key of Object.keys(defaults))
        if (key.startsWith("brand:")) defaults[key] = false;
      defaults["brand:" + row.brand] = allowed;
      defaults.bankAll = false;
    }
    let overrides = await jsonObject(db, row.overrides_json);
    if (row.cars_only) overrides.bankAll = false;
    if (writingVersion) {
      overrides = Object.fromEntries(Object.entries(overrides).filter(([key]) => key === "archive" || key === "bankAll"));
      if (allowed !== null) {
        // Also project into the old permission format for cached clients.
        overrides.books = overrides.contracts = false;
        for (const key of allowed) overrides[key] = true;
      }
    } else {
      for (const [key,value] of Object.entries(overrides)) {
        if (!/^(books$|contracts$|book:|contract:)/.test(key)) continue;
        legacy = true;
        if (value === false) legacyDenials[key] = false;
      }
    }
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
      brand: row.brand,
      ...(row.cars_only ? { carsOnly: true } : {}),
      workspace: row.workspace,
      branch: row.branch,
      name: row.name,
      code: row.code,
      role: row.branch_role,
      hasWritingSet: row.has_writing_set > 0,
      selectedWriter: row.writer === 1,
      department: row.department,
      departments: departments(row),
      member,
      admin,
      manager: admin || row.branch_role === "branch_manager",
      writing,
      formWriting: writing && (admin || defaults.forms !== false),
      archive,
      transfer,
      contracts,
      defaults,
      overrides,
      allowed,
      writingVersion,
    });
  }
  if (legacy) for (const grant of grants.values()) {
    grant.legacy = true;
    // Keep an explicit exception on its own branch. Never copy personal
    // allowances, archive rules, or a branch default to another branch.
    grant.overrides = { ...legacyDenials, ...grant.overrides };
  }
  return grants;
}

const baseTypes = new Set(["cash", "exchange", "installment", "external"]);
export const documentKey = /^(contract:(cash|installment|exchange|external|template-[A-Za-z0-9_-]{1,110})|book:(0|[1-9][0-9]{0,15}))$/;
// Apply only to new writes. Historical reads, attachment uploads and reprints
// must keep working after a branch changes its allowed letterheads.
export function canWriteBrand(scope, data) {
  return !!scope && BranchBrands.accepts(scope.defaults,scope.name,scope.brand,data);
}
export async function canIssue(db, scope, data) {
  if (!scope?.contracts || !scope.writing) return false;
  if (!BranchBrands.canUseBook(scope.name, data?.standaloneBook)) return false;
  if (scope.admin) return true;
  const book = data?.standaloneBook;
  if (book != null && !["", "false"].includes(String(book))) {
    const key = "book:" + book;
    if (!["string","number"].includes(typeof book) || !documentKey.test(key)) return false;
    return scope.allowed != null ? scope.allowed.includes(key) : rule(scope.defaults, scope.overrides, key, "books");
  }
  if (!baseTypes.has(data?.contractType)) return false;
  const base = "contract:" + data.contractType;
  if (!data.templateId)
    return scope.allowed != null ? scope.allowed.includes(base) : rule(scope.defaults,scope.overrides,base,"contracts");
  if (typeof data.templateId !== "string" || !/^template-[A-Za-z0-9_-]{1,110}$/.test(data.templateId)) return false;
  const key = "contract:" + data.templateId;
  if (scope.allowed != null && !scope.allowed.includes(key)) return false;
  // Denying a specific template must win even when its layout has been retired.
  if (!rule(scope.defaults,scope.overrides,key,base,"contracts")) return false;
  const version = await db
    .prepare(
      "SELECT v.layout FROM app__templates t JOIN app__template_versions v ON v.template_id=t.id WHERE t.company_id=? AND t.template_key=? ORDER BY v.version DESC LIMIT 1",
    )
    .bind(scope.workspace, key)
    .first();
  const layout = await jsonObject(db, version?.layout);
  return layout.contractTemplates?.some(
    item => item.id === data.templateId && item.baseType === data.contractType,
  ) === true;
}
