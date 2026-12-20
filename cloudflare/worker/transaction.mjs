import { Conflict } from "./management.mjs";
// The guards execute inside the same transaction as the mutations. Only trusted
// SQL fragments from the service may be supplied as conditions.
export function expect(db, condition, ...params) {
  return db
    .prepare(
      "INSERT INTO cf_guard(id,ok) VALUES(1,CASE WHEN (" +
        condition +
        ") THEN 1 ELSE 0 END) ON CONFLICT(id) DO UPDATE SET ok=excluded.ok",
    )
    .bind(...params);
}
export async function atomic(db, stmts) {
  try {
    return await db.batch(stmts);
  } catch (error) {
    if (/cf_expected_state|UNIQUE constraint failed/.test(error.message))
      throw new Conflict();
    throw error;
  }
}
