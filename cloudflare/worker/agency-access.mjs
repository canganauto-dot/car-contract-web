import BranchBrands from "../../branch-brands.js";

// Only agencies receive this projection. A reviewer must never acquire access
// to another branch's forms, customers, contracts or other deleted documents.
export const northernCompany = BranchBrands.cars;
const north = new Set(["أربيل", "دهوك", "السليمانية"]);
const baghdad = new Set(["الدورة", "البياع", "الجادرية"]);
const permitted = g => g.contracts && g.archive && g.defaults?.agencies !== false;

export function agencyRights(grants) {
  const members = [...grants.values()];
  const admin = members.some(g => g.admin);
  const operators = members.filter(g => permitted(g) && g.writing &&
    (g.name === "أربيل" || (north.has(g.name) && g.manager)));
  const regional = operators.length > 0;
  return {
    regular: admin || (!regional && members.some(g => permitted(g) && !north.has(g.name))),
    central: !regional && members.some(g => g.brand==="bakheet" && baghdad.has(g.name) && permitted(g) && g.writing),
    regional: admin || regional,
    manager: admin || operators.some(g => g.manager),
    admin,
  };
}

export async function agencyBranches(db, grants, regional) {
  const rights = agencyRights(grants);
  if (!regional && !rights.central) return new Map([...grants].filter(([,g]) =>
    rights.regular && !north.has(g.name) && (g.admin || permitted(g))));
  if (regional && !rights.regional) return new Map();
  const sample = grants.values().next().value;
  if (sample?.brand !== (regional?northernCompany:"bakheet")) return new Map();
  const {results} = await db.prepare(
    "SELECT id,code,name FROM app__branches WHERE company_id=? AND active=1",
  ).bind(sample.company).all();
  const access = new Map();
  for (const b of results) {
    if (regional ? !BranchBrands.eligible(northernCompany, b.name) : north.has(b.name)) continue;
    const assigned = grants.get(b.id);
    if (sample.carsOnly && (!assigned || !permitted(assigned))) continue;
    if (!regional && assigned && !rights.admin && !permitted(assigned)) continue;
    access.set(b.id, {
      branch: b.id, code: b.code, name: b.name, company: sample.company,
      admin: rights.admin, manager: regional ? rights.manager : !!assigned?.manager,
      writing: regional || (assigned?.writing ?? true), archive: true, contracts: true,
    });
  }
  return access;
}
