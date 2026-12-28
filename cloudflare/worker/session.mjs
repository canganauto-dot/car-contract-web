import { bankReaders, readWithPolicies } from "./access.mjs";
import { jsonObject } from "./data.mjs";
import { AuthError } from "./auth.mjs";
import { departments, extrasSQL } from "./departments.mjs";
import { agencyRights, northernCompany } from "./agency-access.mjs";

const membershipSQL = `
 SELECT e.display_name, h.username, ep.phone,ep.avatar,ep.tone,ep.avatar_at, c.code, c.name, c.brand_profile, c.shared_brand, c.id,
        m.department,${extrasSQL("m")} extra_departments,m.role,m.version, pref.code AS preferred_branch,
        coalesce(lh.revision,'0') AS layout_revision,
        master.form_priority_id AS priority_id,master.plate_company_routing AS routing,
        a.minimum,a.maximum,a.version AS policy_version,a.title,a.wording
 FROM app__employees e JOIN contract_private__handles h ON h.employee=e.id
 LEFT JOIN cf_employee_profiles ep ON ep.employee=e.id
 JOIN app__company_memberships m ON m.employee_id=e.id AND m.active=1
 JOIN app__companies c ON c.id=m.company_id AND c.active=1
 JOIN app__companies master ON master.id=CASE WHEN c.shared_brand=1
     THEN (SELECT id FROM app__companies WHERE code='bakheet' AND shared_brand=1)
     ELSE c.id END AND master.active=1
 LEFT JOIN contract_private__layout_heads lh ON lh.company_id=master.id
 LEFT JOIN contract_private__form_branch_defaults f ON f.workspace=master.id AND f.employee=e.id
 LEFT JOIN app__branches pref ON pref.id=f.branch_id AND pref.active=1
 LEFT JOIN contract_private__agency_preferences a ON a.workspace=master.id
 WHERE e.id=? AND e.active=1 ORDER BY c.code='bakheet' DESC,c.code`;

export async function profile(db, actorId) {
  const {
    rows: [rows],
    policy: branchesFor,
  } = await readWithPolicies(db, actorId, [
    db.prepare(membershipSQL).bind(actorId),
  ]);
  if (!rows.length) throw new AuthError(403);
  const first = rows[0];
  const brands = rows.filter((c) => c.shared_brand === 1);
  const priority =
    brands.find((c) => c.id === first.priority_id) ??
    brands.find((c) => c.code === "imad") ??
    brands[0];
  const manageable = rows
    .filter((r) => r.role === "administrator")
    .map((r) => r.code);
  const companies = [];
  for (const row of rows) {
    const rights = await branchesFor(row.code);
    const branches = [...rights.values()].filter(
      (b) => b.member,
    );
    branches.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    const assigned = branches.filter((b) => b.role);
    const admin = row.role === "administrator";
    const policy = {
      minimum: row.minimum ?? 500000,
      maximum: row.maximum ?? null,
    };
    if (admin)
      Object.assign(policy, {
        version: row.policy_version ?? 0,
        title: row.title ?? "طلب تنظيم وكالات",
        wording:
          row.wording ??
          "يرجى التفضّل بتنظيم الوكالات الخاصة بالمركبات المدرجة أدناه.",
      });
    const preferred =
      branches.find((b) => b.writing && b.code === row.preferred_branch) ??
      (admin ? branches.find((b) => b.code === "الدورة") : null);
    companies.push({
      id: row.code,
      memberId: actorId,
      name: row.name,
      active: true,
      username: row.username,
      email: row.username,
      version: row.version,
      department: row.department,
      departments: departments(row),
      role: admin
        ? "administrator"
        : assigned.some((b) => b.manager)
          ? "branch_manager"
          : "employee",
      sharedBrand: !!row.shared_brand,
      layoutRevision: row.layout_revision,
      brandProfile: await jsonObject(db, row.brand_profile),
      agencyAccess: agencyRights(rights)[row.code === northernCompany ? "regional" : "regular"],
      canTransfer:
        admin || ["contracts", "management"].includes(row.department),
      companies: manageable,
      bankBranches: [...(await bankReaders(db,rights)).values()].map(b=>b.name).sort(),
      branches: branches.map((b) => ({ id: b.branch, name: b.name })),
      branchIds: assigned.map((b) => b.branch),
      branchRoles: Object.fromEntries(assigned.map((b) => [b.branch, b.role])),
      defaultFormBranch: preferred?.branch ?? null,
      writingBranchIds: branches.some((b) => b.hasWritingSet)
        ? branches
            .filter((b) => b.selectedWriter)
            .map((b) => b.branch)
            .sort()
        : null,
      documentAccess: Object.fromEntries(
        branches.map((b) => [
          b.name,
          { defaults: b.defaults, overrides: b.overrides, archive: b.archive,
            ...(b.allowed != null ? { allowed: b.allowed } : {}) },
        ]),
      ),
      agencyPolicy: policy,
    });
  }
  return {
    userId: actorId,
    name: first.display_name,
    username: first.username,
    phone:first.phone||"",avatar:first.avatar,tone:first.tone,avatarAt:first.avatar_at,
    companies,
    formBrandPriority: first.shared_brand
      ? (priority?.code ?? null)
      : first.code,
    plateCompanyRouting: !!(first.shared_brand && first.routing),
  };
}
