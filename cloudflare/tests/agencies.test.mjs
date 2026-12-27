import test from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./db.mjs";
import { agencies } from "../worker/agencies.mjs";

function setup(t) {
  const db = fixture();
  t.after(() => db.db.close());
  db.db.exec(`
 ALTER TABLE app__companies ADD COLUMN name TEXT;
 UPDATE app__companies SET name=code;
 UPDATE contract_private__branch_document_defaults SET rules='{}';
 INSERT INTO app__branch_memberships VALUES('co','b','user',1,'employee');
 CREATE TABLE contract_private__agency_items(id TEXT PRIMARY KEY,workspace TEXT,branch_id TEXT,form_id TEXT,receipt TEXT,overrides TEXT,received INTEGER,completed INTEGER,memo TEXT,active INTEGER,version INTEGER,created_at TEXT,batch_id TEXT);
 CREATE TABLE contract_private__agency_batches(id TEXT PRIMARY KEY,branch_ids TEXT,workspace TEXT,issue_year INTEGER,seq INTEGER,created_at TEXT,updated_at TEXT,revision INTEGER,issued_by TEXT,print_rows TEXT,request_text TEXT,UNIQUE(workspace,issue_year,seq));
 CREATE TABLE contract_private__agency_preferences(workspace TEXT PRIMARY KEY,minimum INTEGER,maximum INTEGER,title TEXT,wording TEXT,version INTEGER,changed_by TEXT);
 CREATE TABLE contract_private__agency_confirmations(request_id TEXT PRIMARY KEY,actor_id TEXT,token TEXT,batch_id TEXT,revision INTEGER,confirmed_at TEXT);
 CREATE TABLE contract_private__agency_leases(workspace TEXT,issue_year INTEGER,seq INTEGER,request_id TEXT UNIQUE,token TEXT,actor_id TEXT,expires_at TEXT,PRIMARY KEY(workspace,issue_year,seq));
 CREATE TABLE app__revisions(id TEXT,company_id TEXT,branch_id TEXT,custom_fields TEXT,issued_form_id TEXT);
 CREATE TABLE contract_private__sales_forms(id TEXT,data TEXT,company_id TEXT);
 CREATE TABLE app__audit_events(company_id TEXT,branch_id TEXT,actor_id TEXT,action TEXT,entity_type TEXT,entity_id TEXT,occurred_at TEXT,detail TEXT);
 `);
  const call = (action, params = {}, actor = "user") =>
    agencies(db, actor, {
      action: "agency_" + action,
      workspace: "bakheet",
      ...params,
    });
  const create = (branch = "A", received = true) =>
    call("save", {
      branch,
      company: "other",
      vin: "123",
      name: "تجربة",
      received,
    });
  const job = async (ids, batch) => {
    const preview = await call("preview", { ids, batch });
    return { token: preview.token, ids, batch, request: crypto.randomUUID() };
  };
  const issue = async (items, batch) => {
    const request = await job(items.map((row) => row.id), batch);
    await call("prepare", request);
    return call("confirm", request);
  };
  return { db: db.db, call, create, job, issue };
}

test("agency display overrides preserve access, original prints and valid company codes", async t=>{
  const {call,issue,db}=setup(t);
  const memo="نقص بالرسوم، يسدد عند الاستلام";
  const base={branch:"A",company:"",companyName:"  شركة جديدة  ",branchLabel:"B",vin:"123",name:"اختبار",received:true,memo};
  for(const change of [{companyName:" "},{companyName:"x".repeat(181)},{branchLabel:[]},{branchLabel:"x".repeat(181)},{company:"other"},{company:"bad"}])
    await assert.rejects(call("save",{...base,...change}),{status:400});
  const saved=await call("save",base),id=saved.id;
  assert.equal(saved.companyName,"شركة جديدة");
  assert.equal((await call("list",{branch:"B"})).items.length,0);
  await assert.rejects(call("save",{id,branch:"B",version:1}),{status:403});
  const batch=await issue([saved]);
  const original=async()=>(await call("preview",{batch:batch.batch,original:true})).rows[0];
  const printed=await original();
  assert.deepEqual([printed.branch,printed.branchLabel,printed.company,printed.companyName,printed.memo],["A","B","","شركة جديدة",memo]);
  await call("save",{branch:"A",id,version:2,company:"other",branchLabel:"الكرادة"});
  const edited=(await call("list",{branch:"A"})).items[0];
  assert.equal(edited.companyName,"other");
  assert.equal(edited.branchLabel,"الكرادة");
  assert.equal(edited.memo,memo);
  assert.deepEqual(await original(),printed);
  await issue([edited],batch.batch);
  assert.equal((await original()).branchLabel,"الكرادة");
  await call("save",{branch:"A",id,version:4,company:"",companyName:"شركة ثانية",branchLabel:""});
  await call("save",{branch:"A",id,version:5,memo:"يدوية"});
  const changed=(await call("list")).items[0];
  assert.equal(changed.companyName,"شركة ثانية");
  assert.equal(changed.branchLabel,"");
  db.exec("UPDATE contract_private__agency_batches SET created_at='2000-02-01 10:00:00+00'");
  await assert.rejects(call("save",{branch:"A",id,version:6,branchLabel:"B"}),{status:409});
  await assert.rejects(call("save",{branch:"A",id,version:6,company:"",companyName:"اختبار"}),{status:409});
});

test("contracts may delete only the two most recently issued numbers, across filters and years", async (t) => {
  const { db, call, create, issue } = setup(t);
  const first = await issue([await create()]);
  const second = await issue([await create("B")]);
  db.exec("UPDATE contract_private__agency_batches SET issue_year=2000, created_at='2000-02-01 10:00:00+00'");
  const third = await issue([await create("B")]);
  const list = await call("list");
  assert.deepEqual(list.batches.map((b) => [b.number, b.deletable]), [[1,true],[2,true],[1,false]]);
  assert.equal(list.batches[1].editable, false);
  assert.equal((await call("list", { branch:"A" })).batches[0].deletable, false);
  await assert.rejects(call("delete", { ...first, branch:"A", managed:true }), {status:403});
  await call("delete", second);
  await call("delete", third);
  await assert.rejects(call("delete", first), {status:403});
  assert.equal((await call("list")).batches.length, 1);
  assert.equal((await call("preview", {ids:[(await create()).id]})).number, 1);
  db.exec("UPDATE app__company_memberships SET department='management'");
  assert.equal((await call("list")).batches[0].deletable, true);
  db.exec("UPDATE app__company_memberships SET role='administrator'");
  await call("delete", first);
  assert.equal((await call("list")).batches.length, 0);
  assert.equal(db.prepare("SELECT count(*) n FROM app__audit_events WHERE action='agency_delete'").get().n, 3);
});

test("deleting a request releases its items, keeping completed work and notes out of duplicate issues", async (t) => {
  const { call, create, job, issue } = setup(t);
  const a=await create(), b=await create("B");
  const p=await job([a.id,b.id]);
  await call("prepare",p);
  const batch=await call("confirm",p);
  const saved=await call("save",{branch:"A",id:a.id,version:2,completed:true,memo:"تم الاستلام"});
  await call("delete",batch);
  const {items,batches}=await call("list");
  assert.deepEqual(batches,[]);
  assert.equal(items.length,2);
  assert(items.every(i=>i.received&&!i.batch));
  const done=items.find(i=>i.id===a.id);
  assert.equal(done.memo,saved.memo);
  assert.equal(done.completed,true);
  assert.equal(done.version,saved.version+1);
  await assert.rejects(call("preview",{...batch,original:true}),{status:403});
  await assert.rejects(call("confirm",p),{status:403});
  await assert.rejects(job([a.id]),{status:409});
  await assert.rejects(call("save",{id:a.id,branch:"A",version:saved.version,memo:"stale"}),{status:409});
  await call("save",{id:a.id,branch:"A",version:done.version,completed:false});
  const reissued=await issue([a,b]);
  assert.notEqual(reissued.batch,batch.batch);
  assert.equal((await call("list")).batches[0].number,1);
  await assert.rejects(call("confirm",p),{status:409});
  await assert.rejects(call("delete",batch),{status:403});
  assert.equal((await call("list")).batches[0].id,reissued.batch);
});

test("only the deleted tail is offered again, with earlier gaps and old links untouched", async t=>{
  const {call,create,issue}=setup(t);
  const a=await create(),b=await create("B"),c=await create();
  const first=await issue([a]), second=await issue([b]), third=await issue([c]);
  const next=async item=>(await call("preview",{ids:[item.id]})).number;
  const released=async()=> (await call("list")).batches.filter(b=>b.releasesNumber).map(b=>b.number);
  assert.deepEqual(await released(),[3]);
  assert.equal((await call("list",{branch:"B"})).batches[0].releasesNumber,false);
  await call("delete",{...second,releasesNumber:false});
  assert.equal(await next(b),4);
  await call("delete",{...third,releasesNumber:true});
  assert.equal(await next(b),3);
  assert.deepEqual(await released(),[]);
  const newThird=await issue([b]);
  assert.notEqual(newThird.batch,third.batch);
  assert.equal(await next(c),4);
  const fourth=await issue([c]);
  assert.deepEqual((await call("list")).batches.map(b=>[b.id,b.number]),
    [[fourth.batch,4],[newThird.batch,3],[first.batch,1]]);
  await assert.rejects(call("preview",{...third,original:true}),{status:403});
  assert.equal((await call("preview",{...newThird,original:true})).rows[0].id,b.id);
});

test("a reused number has a single lease, survives cancellation and stays safe on retries", async t=>{
  const {db,call,create,issue,job}=setup(t);
  db.exec(`
    INSERT INTO app__employees VALUES('colleague',1);
    INSERT INTO app__company_memberships VALUES('colleague','co',1,'staff','contracts');
    INSERT INTO app__branch_memberships VALUES('co','b','colleague',1,'employee');
  `);
  const a=await create(), b=await create("B");
  const first=await issue([a]);
  const pending=await job([b.id]);
  await call("prepare",pending);
  await assert.rejects(call("delete",first),{status:409});
  await call("cancel",pending);
  await call("delete",first);
  await assert.rejects(call("prepare",pending),{status:409});
  const left=await job([a.id]),right=await job([b.id]);
  const clerk=p=>p===left?"user":"colleague";
  const results=await Promise.allSettled([left,right].map(p=>call("prepare",p,clerk(p))));
  assert.equal(results.filter(x=>x.status==="fulfilled").length,1);
  assert.equal(results.find(x=>x.status==="rejected").reason.status,409);
  const [winner,other]=results[0].status==="fulfilled"?[left,right]:[right,left];
  await call("cancel",winner,clerk(winner));
  assert.equal((await call("prepare",other,clerk(other))).number,1);
  const issued=await call("confirm",other,clerk(other));
  assert.deepEqual(await call("confirm",other,clerk(other)),issued);
  await assert.rejects(call("confirm",winner,clerk(winner)),{status:409});
  assert.equal(db.prepare("SELECT count(*) n FROM contract_private__agency_batches").get().n,1);
  assert.equal(db.prepare("SELECT count(*) n FROM app__audit_events WHERE action='agency_delete'").get().n,1);
  assert.equal((await call("preview",{ids:winner.ids})).number,2);
});

test("an interrupted replacement keeps the original number, receipt and lease until the retry commits",async t=>{
  const {db,call,create,issue,job}=setup(t);
  const row=await create(), first=await issue([row]);
  await call("delete",first);
  const retry=await job([row.id]);
  assert.equal((await call("prepare",retry)).number,1);
  db.exec(`CREATE TRIGGER fail_issue BEFORE INSERT ON contract_private__agency_batches
    BEGIN SELECT RAISE(ABORT,'simulated interruption'); END`);
  await assert.rejects(call("confirm",retry),/simulated interruption/);
  assert.equal(db.prepare("SELECT batch_id FROM contract_private__agency_confirmations").get().batch_id,first.batch);
  assert.equal(db.prepare("SELECT id FROM contract_private__agency_batches WHERE seq=1").get().id,first.batch);
  assert.equal(db.prepare("SELECT request_id FROM contract_private__agency_leases").get().request_id,retry.request);
  assert.equal((await call("list")).items[0].batch,null);
  db.exec("DROP TRIGGER fail_issue");
  const result=await call("confirm",retry);
  assert.notEqual(result.batch,first.batch);
  assert.equal((await call("list")).batches[0].number,1);
  assert.deepEqual(await call("confirm",retry),result);
});

test("stale deletion decisions and earlier years cannot move the current counter", async t=>{
  const {db,call,create,issue}=setup(t);
  const a=await create(),b=await create(),c=await create();
  const first=await issue([a]);
  await issue([b]);
  await assert.rejects(call("delete",{...first,releasesNumber:true}),{status:409});
  db.exec("UPDATE contract_private__agency_batches SET issue_year=2000");
  await issue([c]);
  db.exec("UPDATE app__company_memberships SET role='administrator'");
  await call("delete",{...first,releasesNumber:false});
  assert.equal((await call("preview",{ids:[a.id]})).number,2);
});

test("deletion respects write grants on every branch, current revision and in-progress printing", async (t) => {
  const { db, call, create, issue, job } = setup(t);
  const a=await create(), b=await create("B");
  const first=await issue([a,b]);
  const edit=await job([a.id,b.id],first.batch);
  await call("prepare",edit);
  await assert.rejects(call("delete",first),{status:409});
  const corrected=await call("confirm",edit);
  await assert.rejects(call("delete",first),{status:409});
  await assert.rejects(call("delete",{batch:first.batch}),{status:400});
  db.exec("INSERT INTO contract_private__employee_writing_branches VALUES('co','user','a')");
  assert.equal((await call("list")).batches[0].deletable,false);
  await assert.rejects(call("delete",corrected),{status:403});
  db.exec("DELETE FROM contract_private__employee_writing_branches");
  await issue([await create()]);
  await issue([await create()]);
  db.exec("UPDATE app__branch_memberships SET role='branch_manager' WHERE branch_id='a'");
  await assert.rejects(call("delete",corrected),{status:403});
  db.exec("UPDATE app__branch_memberships SET role='branch_manager' WHERE branch_id='b'");
  assert.equal((await call("list")).batches.at(-1).deletable,true);
  await call("delete",corrected);
  assert.equal((await call("list")).items.filter(i=>!i.batch).length,2);
  db.exec("UPDATE app__company_memberships SET department='sales'");
  await assert.rejects(call("delete",corrected),{status:403});
});
test("a printed agency list stays frozen and no new list can take a leased number", async (t) => {
  const { call, create, job } = setup(t);
  const a = await create(),
    b = await create("B"),
    c = await create("A", false);
  await assert.rejects(job([c.id]), { status: 409 });
  const p = await job([b.id, a.id]);
  await call("prepare", p);
  await assert.rejects(call("prepare", await job([a.id])), { status: 409 });
  const first = await call("confirm", p);
  assert.deepEqual(await call("confirm", p), first);
  assert.equal(
    (await call("list")).items.filter((i) => i.batch === first.batch).length,
    2,
  );
  const original = () =>
    call("preview", { batch: first.batch, original: true });
  assert.deepEqual(
    (await original()).rows.map((r) => r.branch),
    ["A", "B"],
  );
  const next = await call("save", {
    branch: "A",
    id: a.id,
    version: 2,
    memo: "ملاحظة",
  });
  assert.equal(next.version, 3);
  assert.equal((await original()).rows[0].memo, "");
  const correction = await job([a.id, b.id], first.batch);
  const preview = await call("prepare", correction);
  assert.equal(preview.number, 1);
  assert.equal(preview.rows[0].memo, "ملاحظة");
  const revised = await call("confirm", correction);
  assert.equal(revised.revision, 2);
  assert.equal((await original()).rows[0].memo, "ملاحظة");
});
test("partial branch restrictions prevent printing or editing a composite batch, completion remains possible", async (t) => {
  const { db, call, create, job } = setup(t);
  const a = await create(),
    b = await create("B"),
    p = await job([a.id, b.id]);
  await call("prepare", p);
  const { batch } = await call("confirm", p);
  db.exec("DELETE FROM app__branch_memberships WHERE branch_id='b'");
  const list = await call("list");
  assert.equal(list.items.length, 1);
  assert.equal(list.batches[0].printable, false);
  await assert.rejects(call("preview", { original: true, batch }), {
    status: 403,
  });
  await assert.rejects(
    call("save", { branch: "A", id: a.id, version: 2, memo: "x" }),
    { status: 409 },
  );
  await call("save", { branch: "A", id: a.id, version: 2, completed: true });
  db.exec("UPDATE app__company_memberships SET department='sales'");
  await assert.rejects(call("list"), { status: 403 });
});
test("expired leases, stale contents, settings and seven day window", async (t) => {
  const { db, call, create, job } = setup(t);
  const settings = {
    minimum: 500000,
    maximum: null,
    title: "طلب",
    wording: "نص",
    version: 0,
  };
  await assert.rejects(call("settings", settings), { status: 403 });
  db.exec("UPDATE app__company_memberships SET role='administrator'");
  assert.equal((await call("settings", settings)).version, 1);
  await assert.rejects(call("settings", settings), { status: 409 });
  const a = await create(),
    p = await job([a.id]);
  await call("prepare", p);
  db.exec("UPDATE contract_private__agency_leases SET expires_at='2000-01-01'");
  await assert.rejects(call("confirm", p), { status: 409 });
  await call("prepare", p);
  await call("cancel", p);
  await assert.rejects(call("confirm", p), { status: 409 });
  await call("save", { id: a.id, branch: "A", version: 1, memo: "تعديل" });
  await assert.rejects(call("prepare", p), { status: 409 });
  const p2 = await job([a.id]);
  await call("prepare", p2);
  const { batch } = await call("confirm", p2);
  db.exec(
    "UPDATE contract_private__agency_batches SET created_at='2000-01-01 12:00:00+00'",
  );
  assert.equal((await call("list")).batches[0].editable,true);
  await call("save",{id:a.id,branch:"A",version:3,memo:"تحديث بعد أسبوع"});
  const edit=await job([a.id],batch);
  await call("prepare",edit);
  db.exec("UPDATE app__company_memberships SET role='staff',department='management'");
  const limited=await call("list",{agencyAdmin:true});
  assert.equal(limited.unlimitedEdits,false);
  assert.equal(limited.batches[0].editable,false);
  await assert.rejects(job([a.id],batch),{status:409});
  await assert.rejects(call("confirm",{...edit,agencyAdmin:true}),{status:409});
  await assert.rejects(call("save",{id:a.id,branch:"A",version:4,memo:"forbidden"}),{status:409});
  db.exec("UPDATE app__company_memberships SET role='administrator'");
  assert.deepEqual(await call("confirm",edit),{batch,revision:2});
  const original=await call("preview",{batch,original:true});
  assert.equal(original.rows[0].memo,"تحديث بعد أسبوع");
  db.exec("UPDATE app__company_memberships SET role='staff'");
  assert.equal(
    (await call("save", { id: a.id, branch: "A", version: 5, completed: true }))
      .completed,
    true,
  );
});
