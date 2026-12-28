import test from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./db.mjs";
import { permissions, diagnostics, sellers } from "../worker/management.mjs";
import { branchPolicy, canIssue, canWriteBrand } from "../worker/access.mjs";

function setup(t) {
  const db = fixture();
  t.after(() => db.db.close());
  db.db.exec(`
 ALTER TABLE app__employees ADD COLUMN display_name TEXT;
 ALTER TABLE contract_private__branch_document_defaults ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
 ALTER TABLE contract_private__staff_document_overrides ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
 CREATE UNIQUE INDEX one_branch_policy ON contract_private__branch_document_defaults(branch_id);
 CREATE UNIQUE INDEX one_staff_policy ON contract_private__staff_document_overrides(branch_id,employee_id);
 CREATE TABLE app__audit_events(company_id TEXT,branch_id TEXT,actor_id TEXT,action TEXT,entity_type TEXT,entity_id TEXT,occurred_at TEXT,detail TEXT);
 CREATE TABLE contract_private__workspace_errors(company_id TEXT,branch_id TEXT,reporter TEXT,minute INTEGER,stage TEXT,category TEXT,received TEXT,PRIMARY KEY(company_id,reporter,minute,stage,category));
 INSERT INTO app__employees VALUES('admin',1,'مدير النظام'),('sale',1,'موظف الفرع');
 INSERT INTO app__company_memberships VALUES('admin','co',1,'administrator','contracts'),('sale','co',1,'staff','sales');
 INSERT INTO app__branch_memberships VALUES('co','a','sale',1,'employee');
 `);
  return db;
}
test("branch letterheads cannot be widened by employees or saved empty, across shared companies",async t=>{
  const db=setup(t);
  db.db.exec(`INSERT INTO app__companies VALUES('new',1,'bakheet_auto',1);
    UPDATE app__branches SET code='أربيل',name='أربيل' WHERE id='a';
    INSERT INTO app__branches VALUES('sibling','other','أربيل','أربيل',1);
    INSERT INTO app__company_memberships VALUES('admin','other',1,'administrator','contracts');`);
  const save={action:"document_permissions_save",company:"bakheet",branch:"a",version:1};
  const rules={"brand:bakheet_auto":true,"brand:bakheet":false,"brand:other":false,"books":false,"book:0":true,"book:12001":true};
  await assert.rejects(permissions(db,"user",{...save,rules}),{status:403});
  await assert.rejects(permissions(db,"admin",{...save,employee:"user",rules}),{status:400});
  await assert.rejects(permissions(db,"admin",{...save,branch:"b",version:0,rules}),{status:400});
  await assert.rejects(permissions(db,"admin",{...save,rules:{"brand:bakheet":false}}),{status:400});
  const saved=await permissions(db,"admin",{...save,rules});
  assert.deepEqual(saved.rules,rules);
  await assert.rejects(permissions(db,"admin",{...save,version:2,rules:{books:true}}),{status:400});
  const grants=[(await branchPolicy(db,"user","bakheet")).get("a"),
    (await branchPolicy(db,"admin","other")).get("sibling")];
  for(const scope of grants){
    const doc={standaloneBook:"0",printCompanyId:"bakheet_auto"};
    assert.equal(canWriteBrand(scope,doc),true);
    assert.equal(canWriteBrand(scope,{...doc,bookNoCompany:true}),false);
    assert.equal(canWriteBrand(scope,{...doc,printCompanyId:"other"}),false);
    assert.equal(canWriteBrand(scope,{...doc,printCompanyId:""}),false);
  }
  assert.equal(await canIssue(db,grants[0],{standaloneBook:12001}),true);
  assert.equal(await canIssue(db,grants[0],{standaloneBook:12003}),false);
  assert.equal(canWriteBrand((await branchPolicy(db,"admin","bakheet")).get("b"),{printCompanyId:"bakheet_auto"}),false);
});
test("only authorized management sees branch rules and audit commits with changes", async (t) => {
  const db = setup(t);
  const p = {
    action: "document_permissions_get",
    company: "bakheet",
    branch: "a",
    employee: "user",
  };
  await assert.rejects(permissions(db, "user", p), { status: 403 });
  assert.equal((await permissions(db, "admin", p)).rules["book:2"], true);
  const save = {
    ...p,
    action: "document_permissions_save",
    version: 1,
    rules: { "book:2": false },
  };
  const changes = await Promise.allSettled([
    permissions(db, "admin", save),
    permissions(db, "admin", save),
  ]);
  assert.equal(changes.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(changes.find((r) => r.status === "rejected").reason.status, 409);
  const grant = (await branchPolicy(db, "user", "bakheet")).get("a");
  assert.equal(grant.archive, false);
  assert.equal(await canIssue(db, grant, { standaloneBook: 2 }), false);
  assert.equal(
    db.db.prepare("select count(*) AS n from app__audit_events").get().n,
    1,
  );
  await assert.rejects(
    permissions(db, "admin", {
      ...save,
      version: 2,
      rules: { administrator: true },
    }),
    { status: 400 },
  );
  await assert.rejects(
    permissions(db, "admin", { ...save, employee: "sale" }),
    { status: 403 },
  );
});
test("salesperson choice and diagnostics are branch restricted and bounded", async (t) => {
  const db = setup(t);
  assert.equal(
    (await sellers(db, "user", { company: "bakheet", branch: "A" })).length,
    1,
  );
  await assert.rejects(
    sellers(db, "user", { company: "bakheet", branch: "B" }),
    { status: 403 },
  );
  const event = {
    minute: Math.floor(Date.now() / 60000),
    stage: "private customer information",
    category: "offline",
  };
  await diagnostics(db, "user", {
    company: "bakheet",
    branch: "b",
    action: "diagnostic_report",
    events: [event, event],
  });
  const req = { company: "bakheet", action: "diagnostic_list" };
  await assert.rejects(diagnostics(db, "user", req), { status: 403 });
  const list = await diagnostics(db, "admin", req);
  assert.equal(list.length, 1);
  assert.equal(list[0].branch, "A");
  assert.equal(list[0].stage, "request");
});
