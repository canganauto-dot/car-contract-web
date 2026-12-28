import { AuthError } from "./auth.mjs";

// Keep one deterministic compatibility department for older clients and
// existing contract checks. Extra duties never add a company or a branch.
const order = ["contracts", "sales", "finance", "hr", "agent"];
export function requestedDepartments(p) {
  const selected = p.departments === undefined
    ? [p.role === "employee" ? p.department ?? "contracts" : "contracts"]
    : p.departments;
  if (!Array.isArray(selected) || !selected.length || selected.length > order.length)
    throw new AuthError(400);
  const sorted = order.filter(d => selected.includes(d));
  if (sorted.length !== selected.length ||
      (p.role !== "employee" && sorted[0] !== "contracts") ||
      (p.role === "administrator" && sorted.length !== 1) ||
      (p.departments !== undefined && p.department !== undefined && p.department !== sorted[0]))
    throw new AuthError(400);
  return sorted;
}

// SQL fragments take only fixed aliases and department names from this worker.
const related = m => `d.company_id=${m}.company_id AND d.employee_id=${m}.employee_id`;
export const hasDepartmentSQL = (m, dept) =>
  `(${m}.department='${dept}' OR EXISTS(SELECT 1 FROM cf_employee_departments d WHERE ${related(m)} AND d.department='${dept}'))`;
export const extrasSQL = m =>
  `(SELECT json_group_array(d.department) FROM cf_employee_departments d WHERE ${related(m)})`;

export function departments(row) {
  const extra = JSON.parse(row.extra_departments || "[]");
  return [row.department, ...order.filter(d => d !== row.department && extra.includes(d))];
}

export const hasSales = g => g.department === "sales" || g.departments?.includes("sales") === true;
export const readsBranchForms = g => g.contracts || g.department === "finance" || g.departments?.includes("finance") === true;
