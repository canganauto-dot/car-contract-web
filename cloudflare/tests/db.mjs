import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";

export function fixture() {
  const db = new DatabaseSync(":memory:");
  db.exec(`
 CREATE TABLE app__employees (id TEXT PRIMARY KEY, active INTEGER);
 CREATE TABLE app__companies (id TEXT PRIMARY KEY, active INTEGER, code TEXT, shared_brand INTEGER);
 CREATE TABLE app__company_memberships (employee_id TEXT, company_id TEXT, active INTEGER, role TEXT, department TEXT);
 CREATE TABLE auth__users (id TEXT PRIMARY KEY, encrypted_password TEXT, deleted_at TEXT, banned_until TEXT,updated_at TEXT);
 CREATE TABLE contract_private__handles (employee TEXT, username TEXT);
 CREATE TABLE contract_private__staff_password_deadlines (employee TEXT PRIMARY KEY, due_at TEXT,valid_after TEXT,company_id TEXT,change_token TEXT,lease_until TEXT);
 CREATE TABLE app__branches(id TEXT PRIMARY KEY,company_id TEXT,code TEXT, name TEXT,active INTEGER);
 CREATE TABLE app__branch_memberships(company_id TEXT,branch_id TEXT,employee_id TEXT,active INTEGER,role TEXT);
 CREATE TABLE contract_private__employee_writing_branches(workspace TEXT,employee TEXT,branch_id TEXT);
 CREATE TABLE contract_private__branch_document_defaults(branch_id TEXT,rules TEXT);
 CREATE TABLE contract_private__staff_document_overrides(branch_id TEXT,employee_id TEXT,rules TEXT);
 INSERT INTO app__employees VALUES('user',1);
 INSERT INTO app__companies VALUES('co',1,'bakheet',1),('other',1,'other',1);
 INSERT INTO app__company_memberships VALUES('user','co',1,'staff','contracts');
 INSERT INTO contract_private__handles VALUES('user','example');
 INSERT INTO app__branches VALUES('a','co','A','A',1),('b','co','B','B',1);
 INSERT INTO app__branch_memberships VALUES('co','a','user',1,'employee');
 INSERT INTO contract_private__branch_document_defaults VALUES('a','{"books":false,"archive":false}');
 INSERT INTO contract_private__staff_document_overrides VALUES('a','user','{"book:2":true}');
 `);
  db.exec(
    readFileSync(new URL("../worker/runtime.sql", import.meta.url), "utf8"),
  );
  return wrapper(db);
}
export function staging(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  for (const name of [
    "schema.sql",
    "../worker/app-push.sql",
    "../worker/runtime.sql",
    "../worker/archive.sql",
    "../worker/read-indexes.sql",
    "sample.sql",
    ...(process.env.TEST_REGISTER_CACHE==="1"?["../worker/register-cache.sql"]:[]),
  ]) {
    db.exec(readFileSync(new URL(name, import.meta.url), "utf8"));
  }
  return wrapper(db);
}
function wrapper(db) {
  return {
    db,
    prepare(sql) {
      const stmt = db.prepare(sql);
      return {
        all() {
          return { results: stmt.all() };
        },
        first() {
          return stmt.get() ?? null;
        },
        bind(...values) {
          // D1 accepts ArrayBuffer. Node SQLite requires an ArrayBuffer view.
          const p = values.map((x) =>
            x instanceof ArrayBuffer ? new Uint8Array(x) : x,
          );
          return {
            first() {
              return stmt.get(...p) ?? null;
            },
            run() {
              return stmt.run(...p);
            },
            all() {
              return { results: stmt.all(...p) };
            },
            raw() {
              stmt.setReturnArrays(true);
              return stmt.all(...p);
            },
          };
        },
      };
    },
    batch(statements) {
      db.exec("BEGIN");
      try {
        const result = statements.map((s) => s.all());
        db.exec("COMMIT");
        return result;
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
    },
  };
}
