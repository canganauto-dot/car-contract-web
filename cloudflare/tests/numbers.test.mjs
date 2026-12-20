import test from "node:test";
import { fixture } from "./db.mjs";
import assert from "node:assert/strict";
import { reserve, yearAt } from "../worker/numbers.mjs";
function setup(t) {
  const db = fixture();
  t.after(() => db.db.close());
  db.db.exec(`
 CREATE TABLE contract_private__reservations(client_key TEXT PRIMARY KEY,company_id TEXT,branch_id TEXT,
  assigned_by TEXT,branch_name TEXT,ordinal INTEGER,offline INTEGER,label TEXT,issued INTEGER,number_year INTEGER,
  UNIQUE(branch_name,offline,number_year,ordinal));
 CREATE TABLE contract_private__branch_serials(branch_name TEXT,offline INTEGER,number_year INTEGER,following INTEGER,PRIMARY KEY(branch_name,offline,number_year));
 CREATE TABLE contract_private__workspace_records(client_key TEXT,draft_removed_at TEXT);
 CREATE TABLE contract_private__repeat_contracts(client_key TEXT);
 CREATE TABLE app__contracts(client_key TEXT,current_revision_id TEXT,archive_removed_at TEXT);
 INSERT INTO app__branch_memberships VALUES('co','b','user',1,'employee');
 INSERT INTO app__company_memberships VALUES('user','other',1,'staff','contracts');
 INSERT INTO app__branches VALUES('other-a','other','A','A',1);
 INSERT INTO app__branch_memberships VALUES('other','other-a','user',1,'employee');
 `);
  return {
    db,
    number: (record, params = {}) =>
      reserve(db, "user", {
        company: "bakheet",
        branch: "A",
        record,
        mode: "claim",
        ...params,
      }),
  };
}
test("Baghdad new year and preservation of existing numbers", async (t) => {
  const { db, number } = setup(t);
  assert.equal(yearAt(new Date("2026-12-31T20:59:59Z")), 2026);
  assert.equal(yearAt(new Date("2026-12-31T21:00:00Z")), 2027);
  db.db.exec(
    "INSERT INTO contract_private__reservations VALUES('old','co','a','user','A',1,0,'1',1,2020)",
  );
  assert.equal((await number("old")).numberYear, 2020);
  assert.equal((await number("new")).number, "1");
  assert.equal((await number("book", { company: "other" })).number, "2");
  assert.equal((await number("offline", { offline: true })).number, "1-F");
  assert.equal((await number("second", { branch: "B" })).number, "1");
  assert.equal((await number("new")).number, "1");
});
test("conflicting requests, correct edit and refused stale edit", async (t) => {
  const { number } = setup(t);
  const results = await Promise.all([1, 2, 3, 4].map((n) => number("rec" + n)));
  assert.deepEqual(results.map((r) => r.number).sort(), ["1", "2", "3", "4"]);
  await assert.rejects(number("new", { label: "2" }), { status: 409 });
  assert.equal(
    (await number("new", { mode: "print_number", label: "2" })).number,
    "5",
  );
  assert.equal(
    (await number("new", { mode: "edit", expected: "5", label: "11" })).number,
    "11",
  );
  await assert.rejects(
    number("new", { mode: "edit", expected: "5", label: "15" }),
    { status: 409 },
  );
  await assert.rejects(number("deleted", { mode: "verify" }), { status: 409 });
});
test("blocked templates, different branch, other staff and repeated deals", async (t) => {
  const { db, number } = setup(t);
  await assert.rejects(number("rec", { document: { standaloneBook: 4 } }), {
    status: 403,
  });
  await number("rec");
  await assert.rejects(number("rec", { branch: "B" }), { status: 403 });
  db.db.exec("INSERT INTO contract_private__repeat_contracts VALUES('rec')");
  await assert.rejects(number("rec", { mode: "verify", label: "1" }), {
    status: 409,
  });
  db.db.exec("UPDATE contract_private__reservations SET assigned_by='other'");
  await assert.rejects(number("rec"), { status: 403 });
});
