import test from "node:test";
import { fixture } from "./db.mjs";
import assert from "node:assert/strict";
import { planDraft, reserve, yearAt } from "../worker/numbers.mjs";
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
test("drafts leave printing sequences independent for Najaf and Dora", async t => {
  const {db, number}=setup(t);
  const najaf="النجف", dora="الدورة";
  const rename=db.db.prepare("UPDATE app__branches SET name=? WHERE id=?");
  rename.run(najaf,"a");
  rename.run(dora,"b");
  const issue=(record,branch)=>number(record,{branch,mode:"print_number"});
  assert.equal((await issue("najaf-one",najaf)).number,"1");
  assert.equal((await number("dora-open",{branch:dora,mode:"draft"})).number,"");
  db.db.exec("UPDATE contract_private__reservations SET number_year=2020 WHERE client_key='dora-open'");
  assert.equal((await issue("dora-first-print",dora)).number,"1");
  assert.equal((await issue("dora-second-print",dora)).number,"2");
  assert.equal((await issue("najaf-two",najaf)).number,"2");

  const jobs=Array.from({length:8},(_,i)=>issue("concurrent-"+i,i%2?najaf:dora));
  const labels=(await Promise.all(jobs)).map(row=>row.number);
  for(const index of [0,1]){
    assert.deepEqual(labels.filter((_,i)=>i%2===index).sort(),["3","4","5","6"]);
  }
  assert.equal((await issue("dora-open",dora)).number,"7");
  assert.equal((await issue("dora-open",dora)).number,"7");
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
test("manual numbers repeat independently while both automatic paths skip reserved numbers", async t=>{
  const {db,number}=setup(t);
  for(const [i,id] of ["one","two","three"].entries())
    assert.equal((await number(id)).number,String(i+1));
  const edit=(id,expected,label)=>number(id,{mode:"edit",expected,label});
  const results=await Promise.all([edit("one","1","5"),edit("two","2","5"),edit("three","3","5")]);
  assert.deepEqual(results.map(r=>r.number),["5","5","5"]);
  assert.equal((await edit("one","5","7")).number,"7");
  assert.equal((await number("four")).number,"4");
  const plan=planDraft(db,"user",{name:"A",branch:"a",company:"co",writing:true,contracts:true},"form");
  assert.equal(plan.number,"");
  await db.batch(plan.statements);
  assert.equal((await number("form",{mode:"print_number"})).number,"6");
  assert.equal((await number("next")).number,"8");
  assert.equal((await number("two",{mode:"verify",label:"5"})).number,"5");
  assert.equal((await number("three",{mode:"print_number",expected:"5",label:"7",editRequested:true})).number,"7");
  assert.equal((await edit("two","5","")).number,"9");
  db.db.exec("UPDATE contract_private__reservations SET issued=1 WHERE client_key='one'");
  await assert.rejects(edit("one","7","8"),{status:409});
  assert.equal((await number("one")).number,"7");
  assert.equal((await number("other",{branch:"B"})).number,"1");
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
