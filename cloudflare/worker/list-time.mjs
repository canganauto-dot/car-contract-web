import { AuthError } from "./auth.mjs";

// List keys must preserve imported microseconds and compare UTC instants
// identically across +00, +00:00 and Z spellings. The SQL expressions come
// from query constants only; cursor values are always bound parameters.
export const utcOrder = (
  column,
) => `(replace(substr(${column},1,19),'T',' ')||'.'||
  CASE WHEN substr(${column},20,1)='.' THEN
    substr(replace(replace(rtrim(substr(${column},21),'Z'),'+00:00',''),'+00','')||'000000',1,6)
    ELSE '000000' END)`;

// D1 CURRENT_TIMESTAMP is UTC but has no zone suffix. Parse it consistently
// on the Worker, in local tests and on an employee's device in Baghdad.
export function utcStamp(value) {
  if (!value) return null;
  if (value.length === 10) return value;
  const stamp = String(value).replace(" ", "T").replace(/([+-]\d\d)$/, "$1:00");
  return /(?:Z|[+-]\d\d:?\d\d)$/i.test(stamp) ? stamp : stamp + "Z";
}

export function utcCursor(value) {
  if (typeof value !== "string" || !value) throw new AuthError(400);
  const d = new Date(utcStamp(value));
  if (!Number.isFinite(d.getTime())) throw new AuthError(400);
  const fraction = value.match(/\.(\d+)/)?.[1] ?? "";
  return (
    d.toISOString().slice(0, 23).replace("T", " ") +
    fraction.padEnd(6, "0").slice(3, 6)
  );
}
