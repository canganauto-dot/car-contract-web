import { AuthError } from "./auth.mjs";

export function employeePhone(raw, required = false) {
  const phone = typeof raw === "string" ? raw.trim()
    .replace(/[٠-٩۰-۹]/g, c => String(c.charCodeAt(0) & 15))
    .replace(/[\s()\u200e\u200f-]/g, "").replace(/^00/, "+") : "";
  if (!phone && !required && (raw == null || raw === "")) return null;
  if (!/^\+?\d{8,15}$/.test(phone) || /^\+?0+$/.test(phone))
    throw Object.assign(new AuthError(400), {message:"أدخل رقم هاتف صحيحاً من 8 إلى 15 رقماً."});
  return phone;
}

export function savePhone(db, employee, raw, required = false) {
  return db.prepare(`INSERT INTO cf_employee_profiles(employee,phone) VALUES(?,?)
    ON CONFLICT(employee) DO UPDATE SET phone=excluded.phone`).bind(employee,employeePhone(raw,required));
}
