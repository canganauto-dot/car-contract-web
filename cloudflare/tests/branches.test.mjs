import {
  directory,
  formPreference,
  createBranch,
} from "../worker/branches.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { fixture, staging } from "./db.mjs";
import { permissions } from "../worker/management.mjs";
import { editStaff } from "../worker/accounts.mjs";
import { branchPolicy, canIssue, bankReaders } from "../worker/access.mjs";
import { agencies } from "../worker/agencies.mjs";
import { profile } from "../worker/session.mjs";
import { changeForm } from "../worker/form-changes.mjs";
import { reserve } from "../worker/numbers.mjs";

test("northern branches share transfer defaults across brands without sharing staff archives",async t=>{
  const db=staging(t),q=db.db,company="bakheet";
  q.exec(`
    UPDATE app__company_memberships SET role='administrator' WHERE employee_id='demo';
    INSERT INTO app__companies(id,code,name,legal_name,active,created_at,shared_brand,brand_profile,plate_company_routing)
      VALUES('second','imad','imad','imad',1,CURRENT_TIMESTAMP,1,'{}',1);
    INSERT INTO app__company_memberships VALUES('second','demo','administrator',1,1,'contracts');
  `);
  const names=["أربيل","السليمانية","دهوك"];
  const rules={archive:true,bankAll:false,forms:false,agencies:false,contracts:false,books:false,"book:0":true,"book:12001":true};
  for(const name of names){
    await createBranch(db,"demo",{action:"province_create",company,name});
    const {id:branch}=q.prepare("SELECT id FROM app__branches WHERE company_id='test' AND name=?").get(name);
    await permissions(db,"demo",{action:"document_permissions_save",company,branch,version:0,rules});
  }
  for(const [i,name] of names.entries()){
    const {id:branch}=q.prepare("SELECT id FROM app__branches WHERE company_id='test' AND name=?").get(name);
    const username="north."+i;
    await editStaff(db,"demo",{company,action:"create",name:"موظف التجربة",username,password:crypto.randomUUID(),
      role:"employee",departments:["contracts"],active:true,branchRoles:{[branch]:"employee"},writingBranchIds:[branch]});
    const {employee}=q.prepare("SELECT employee FROM contract_private__handles WHERE username=?").get(username);
    const memberships=(await profile(db,employee)).companies;
    assert.equal(memberships.length,2);
    for(const brand of memberships){
      assert.deepEqual(brand.branches.map(b=>b.name),[name]);
      assert.deepEqual(brand.documentAccess[name].defaults,rules);
      const policy=await branchPolicy(db,employee,brand.id), [grant]=policy.values();
      assert.equal(policy.size,1);
      assert.equal(grant.archive,true);
      assert.equal(grant.formWriting,false);
      assert.deepEqual([...(await bankReaders(db,policy)).keys()],[grant.branch]);
      for(const book of [0,"0",12001,"12001",12003,12004,4,3,184106,999999])
        assert.equal(await canIssue(db,grant,{standaloneBook:book}),[0,12001].includes(Number(book)));
      for(const contractType of ["cash","installment","exchange","external"])
        assert.equal(await canIssue(db,grant,{contractType}),false);
      const request={company:brand.id,branch:name,mode:"claim",record:crypto.randomUUID()};
      await assert.rejects(reserve(db,employee,{...request,document:{standaloneBook:12003}}),{status:403});
      await assert.rejects(reserve(db,employee,{...request,document:{standaloneBook:0},branch:names[(i+1)%3]}),{status:403});
      await assert.rejects(changeForm(db,employee,{company:brand.id,action:"form_save",id:crypto.randomUUID(),
        version:0,branch:name,data:{contractType:"cash",buyer:"اختبار"}}),{status:403});
      await assert.rejects(agencies(db,employee,{company:brand.id,action:"agency_list"}),{status:403});
      assert.equal((await branchPolicy(db,"demo",brand.id)).get(grant.branch).formWriting,true);
    }
  }
});
function setup(t) {
  const db = fixture(),
    q = db.db;
  t.after(() => q.close());
  q.exec(`ALTER TABLE app__companies ADD COLUMN form_priority_id TEXT;
 ALTER TABLE app__companies ADD COLUMN plate_company_routing INTEGER DEFAULT 1;
 CREATE TABLE contract_private__agent_provinces(workspace TEXT,branch TEXT,province TEXT,PRIMARY KEY(workspace,branch));
 CREATE TABLE contract_private__agent_contacts(workspace TEXT,province TEXT,name TEXT,agency_no TEXT,agency_date TEXT,agency_from TEXT,PRIMARY KEY(workspace,province));
 CREATE TABLE contract_private__branch_agent_mandates(workspace TEXT,branch TEXT,name TEXT,agency_no TEXT,agency_date TEXT,agency_from TEXT,PRIMARY KEY(workspace,branch));
 CREATE TABLE app__audit_events(id INTEGER PRIMARY KEY,company_id TEXT,actor_id TEXT,action TEXT,entity_type TEXT,entity_id TEXT,occurred_at TEXT,detail TEXT);
 UPDATE app__branches SET name='الدورة' WHERE id='b';
 UPDATE app__branches SET name='الموصل' WHERE id='a';
 UPDATE app__company_memberships SET role='administrator';`);
  const read = () =>
    directory(db, "user", { company: "bakheet", action: "agent_directory" });
  const save = (previous, changes) =>
    directory(db, "user", {
      company: "bakheet",
      action: "agent_directory_save",
      previous,
      agents: [{ ...previous[0], ...changes }],
    });
  return { q, db, read, save };
}
test("a branch manager may edit the local agent but cannot change province or other branches", async (t) => {
  const { q, read, save } = setup(t);
  const previous = await read();
  assert.equal(previous.length, 1);
  assert.equal(previous[0].province, "نينوى");
  const saved = await save(previous, {
    name: "مثال",
    agencyDate: "2026-06-03",
  });
  assert.deepEqual(await read(), saved);
  await assert.rejects(save(previous, { name: "قديم" }), { status: 409 });
  q.exec(
    "UPDATE app__company_memberships SET role='staff';UPDATE app__branch_memberships SET role='branch_manager'",
  );
  const local = await save(saved, { name: "محلي" });
  assert.deepEqual(await read(), local);
  await assert.rejects(save(local, { province: "different" }), { status: 403 });
  q.exec("UPDATE app__company_memberships SET role='administrator'");
  const replaced = await save(local, { name: "مركزي" });
  assert.equal(replaced[0].name, "مركزي");
  assert.deepEqual(await read(), replaced);
});
test("shared branch and company settings require the correct administrator and propagate exactly once", async (t) => {
  const { q, db } = setup(t);
  const p = { company: "bakheet", action: "province_create", name: "أربيل" };
  await assert.rejects(createBranch(db, "user", p), { status: 403 });
  await assert.rejects(
    formPreference(db, "user", { ...p, preferred: "other" }, true),
    { status: 403 },
  );
  q.exec(
    "INSERT INTO app__company_memberships VALUES('user','other',1,'administrator','contracts')",
  );
  await createBranch(db, "user", p);
  await createBranch(db, "user", p);
  assert.equal(
    q.prepare("SELECT count(*) n FROM app__branches WHERE name='أربيل'").get()
      .n,
    2,
  );
  assert.equal(
    await formPreference(db, "user", { ...p, preferred: "other" }, true),
    "other",
  );
  assert.equal(await formPreference(db, "user", p, false), "other");
  await assert.rejects(
    formPreference(db, "user", { ...p, plateRouting: false }, false),
    { status: 403 },
  );
  assert.equal(
    await formPreference(db, "user", { ...p, plateRouting: false }, true),
    false,
  );
  assert.equal(
    await formPreference(db, "user", { ...p, plateRouting: null }, false),
    false,
  );
});
