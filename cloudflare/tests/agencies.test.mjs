import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fixture, staging } from "./db.mjs";
import { agencies } from "../worker/agencies.mjs";
import { listTrash, manageTrash, expireTrash } from "../worker/trash.mjs";
import { agencyMutation } from "../worker/form-changes.mjs";
import { profile } from "../worker/session.mjs";

function twoRegisters(t){
  const db=staging(t),sql=db.db;
  const northern="bakheet_auto";
  sql.exec(`
    UPDATE app__branches SET name='الموصل',code='الموصل' WHERE id='br';
    UPDATE app__branches SET name='الدورة',code='الدورة' WHERE id='br2';
    INSERT INTO app__branches(id,company_id,code,name,active) VALUES
       ('er','test','أربيل','أربيل',1),('su','test','السليمانية','السليمانية',1),
       ('du','test','دهوك','دهوك',1),('ki','test','كركوك','كركوك',1);
    INSERT INTO contract_private__branch_document_defaults SELECT id,'{"archive":true,"agencies":false}',3 FROM app__branches WHERE id IN ('er','du','su');
    INSERT INTO app__companies(id,code,name,legal_name,active,created_at,shared_brand,brand_profile,plate_company_routing)
        VALUES('north','bakheet_auto','أحمد شهاب','لؤلؤة',1,CURRENT_TIMESTAMP,1,'{}',1),
              ('other','imad','عماد','عماد',1,CURRENT_TIMESTAMP,1,'{}',1);
    INSERT INTO app__branches(id,company_id,code,name,active) SELECT 'n-'||id,'north',code,name,active FROM app__branches WHERE company_id='test';
    INSERT INTO app__company_memberships VALUES('north','demo','staff',1,1,'contracts');
    INSERT INTO app__branch_memberships VALUES('north','n-br','demo','employee',1);
  `);
  const migrate=readFileSync(new URL("../worker/northern-agencies.sql",import.meta.url),"utf8");
  sql.exec(migrate);sql.exec(migrate);
  assert.equal(sql.prepare("SELECT count(*) n FROM contract_private__branch_document_defaults WHERE version=4 AND json_extract(rules,'$.agencies')=1").get().n,3);
  const as=(branch,department="contracts",manager=false,admin=false)=>{
    sql.prepare("UPDATE app__company_memberships SET department=?,role=? WHERE employee_id='demo'").run(department,admin?"administrator":"staff");
    sql.prepare(`UPDATE app__branch_memberships SET branch_id=(SELECT id FROM app__branches b
      WHERE b.company_id=app__branch_memberships.company_id AND b.name=?),role=? WHERE employee_id='demo'`)
      .run(branch,manager?"branch_manager":"employee");
  };
  const call=(registry,op="list",data={})=>agencies(db,"demo",{workspace:"bakheet",registry,action:"agency_"+op,...data});
  const sync=async (id,printCompanyId,branch="الموصل")=>{
    const data={buyer:"صاحب "+id,formFees:"525",companyId:"bakheet",printCompanyId,vin:"TEST-"+id};
    sql.prepare(`INSERT INTO contract_private__sales_forms(id,company_id,branch_id,author,data,version,changed,published,created_at,editor_origin)
       SELECT ?,'test',id,'demo',?,1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,0 FROM app__branches
       WHERE company_id='test' AND code=? ON CONFLICT(id) DO UPDATE SET data=excluded.data,version=version+1`)
      .run(id,JSON.stringify(data),branch);
    await db.batch(await agencyMutation(db,{workspace:"test",brand:"bakheet",code:branch},{id,data,published:true},"2026-02-01 10:00:00+00"));
  };
  const issue=async(registry,row)=>{
    const {id}=await call(registry,"save",{id:row.id,branch:row.branch,version:row.version,received:true});
    const ids=[id],{number,token}=await call(registry,"preview",{ids});
    const job={token,ids,request:crypto.randomUUID()};
    await call(registry,"prepare",job);
    return {number,...await call(registry,"confirm",job)};
  };
  return {db,as,sync,call,issue,northern};
}

test("one Mosul branch, three printed companies, separate agency operators, batches and numbers",async t=>{
  const {db,as,sync,call,issue,northern}=twoRegisters(t);
  await sync("a",northern);await sync("b","bakheet");await sync("c","imad");
  as("الدورة");
  const regular=await call("regular");
  assert.deepEqual(regular.items.map(i=>i.company).sort(),["bakheet","imad"]);
  assert.ok(regular.items.every(r=>r.branch==="الموصل"));
  assert.deepEqual((await profile(db,"demo")).companies.map(c=>c.agencyAccess),[true,false]);
  await assert.rejects(call(northern),{status:403});
  await assert.rejects(call("regular","save",{name:"x",vin:"1",company:northern,branch:"الموصل"}),{status:400});
  const first=await issue("regular",regular.items[0]);
  as("أربيل");
  const north=await call(northern);
  assert.deepEqual(north.items.map(i=>i.company),[northern]);
  assert.equal(north.branches.length,5);
  assert.equal(north.items[0].branch,"الموصل");
  assert.deepEqual((await profile(db,"demo")).companies.map(c=>[c.agencyAccess,c.branches.length]),[[false,1],[true,1]]);
  await assert.rejects(call("regular"),{status:403});
  await assert.rejects(call(northern,"save",{company:"imad",name:"x",vin:"1",branch:"الموصل"}),{status:400});
  await assert.rejects(call(northern,"preview",{batch:first.batch,original:true}),{status:403});
  await assert.rejects(call(northern,"preview",{ids:[regular.items[0].id]}),{status:403});
  const second=await issue(northern,north.items[0]);
  assert.equal(first.number,1);assert.equal(second.number,1);
  as("الدورة","management",true,true);
  assert.deepEqual((await profile(db,"demo")).companies.map(c=>c.agencyAccess),[true,true]);
  assert.deepEqual((await call(northern)).batches.map(b=>b.id),[second.batch]);
  assert.deepEqual((await call("regular")).batches.map(b=>b.id),[first.batch]);
  for(const registry of ["regular",northern])assert.equal((await call(registry)).nextNumber,2);
});

test("only Erbil contracts and the three northern managers operate the northern queue, including trash",async t=>{
  const {db,as,sync,call,northern}=twoRegisters(t);
  await sync("a",northern,"كركوك");
  for(const branch of ["الموصل","كركوك","السليمانية","دهوك","الدورة"]){
    as(branch);
    await assert.rejects(call(northern),{status:403});
  }
  as("أربيل","sales");await assert.rejects(call(northern),{status:403});
  for(const [branch,manager] of [["السليمانية",true],["دهوك",true],["أربيل",true],["أربيل",false]]){
    as(branch,manager?"management":"contracts",manager);
    const a=await call(northern,"save",{name:"وكالة",company:northern,vin:"A1",branch});
    const b=await call(northern,"save",{id:a.id,branch,version:a.version,memo:"متابعة"});
    await call(northern,"delete_item",{id:b.id,branch,version:b.version});
    const [row]=await listTrash(db,"demo",{company:"bakheet"});
    assert.equal(row.company,northern);
    const restore=()=>manageTrash(db,"demo",{company:northern,id:row.id,action:"trash_restore"});
    as("الدورة");
    assert.deepEqual(await listTrash(db,"demo",{company:"bakheet"}),[]);
    await assert.rejects(restore(),{status:403});
    as("أربيل");await restore();
    assert.equal((await call(northern)).items.find(r=>r.id===b.id).memo,"متابعة");
  }
});

test("changing the printed company moves a pending agency without copying its old notes or tick",async t=>{
  const {as,sync,call,northern}=twoRegisters(t);
  as("الدورة","management",true,true);
  await sync("a","bakheet");
  const [r]=(await call("regular")).items;
  await call("regular","save",{id:r.id,version:r.version,branch:r.branch,memo:"قديم",received:true});
  await sync("a",northern);
  assert.equal((await call("regular")).items.length,0);
  const [moved]=(await call(northern)).items;
  assert.equal(moved.id,r.id);assert.equal(moved.received,false);assert.equal(moved.memo,"");
  await call(northern,"save",{id:r.id,version:moved.version,branch:r.branch,received:true});
  await sync("a","imad");
  assert.equal((await call(northern)).items.length,0);
  assert.deepEqual((await call("regular")).items.map(a=>a.company),["imad"]);
});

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
  const job = async (ids, batch, options = {}) => {
    const preview = await call("preview", { ids, batch, ...options });
    return { token: preview.token, ids, batch, ...options, request: crypto.randomUUID() };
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

test("tick order survives reloads, edits, rechecks and cross-branch print revisions", async t => {
  const {call,create,job}=setup(t);
  const a=await create("A",false), b=await create("B",false), c=await create("A",false);
  const save=(r,changes)=>call("save",{id:r.id,branch:r.branch,version:r.version,...changes});
  const b1=await save(b,{received:true}), a1=await save(a,{received:true});
  const c1=await save(c,{received:true});
  const b2=await save(b1,{memo:"تعديل"});
  assert.equal(b2.selectionOrder,b1.selectionOrder);
  const checked=async()=>(await call("list")).items.filter(r=>r.received)
    .sort((l,r)=>l.selectionOrder-r.selectionOrder).map(r=>r.id);
  assert.deepEqual(await checked(),[b.id,a.id,c.id]);
  const a2=await save(a1,{received:false});
  assert.equal(a2.selectionOrder,null);
  const a3=await save(a2,{received:true});
  assert(a3.selectionOrder>c1.selectionOrder);
  assert.deepEqual(await checked(),[b.id,c.id,a.id]);
  const ids=[c.id,a.id,b.id]; // moved B to the end in the picker
  const issue=await job(ids);
  await assert.rejects(call("prepare",{...issue,ids:[...ids].reverse()}),{status:409});
  await assert.rejects(job([...ids,c.id]),{status:400});
  const preview=await call("prepare",issue);
  assert.deepEqual(preview.rows.map(r=>r.id),ids);
  assert(preview.rows.every(r=>!("selectionOrder" in r)&&!("batchPosition" in r)));
  const {batch}=await call("confirm",issue);
  const displayed=async()=>(await call("list")).items.sort((l,r)=>l.batchPosition-r.batchPosition).map(r=>r.id);
  assert.deepEqual(await displayed(),ids);
  const reordered=[a.id,b.id,c.id];
  const correction=await job(reordered,batch);
  await call("prepare",correction);
  assert.deepEqual((await call("preview",{batch,original:true})).rows.map(r=>r.id),ids);
  const updated=await call("confirm",correction);
  assert.deepEqual(await displayed(),reordered);
  assert.deepEqual((await call("preview",{batch,original:true})).rows.map(r=>r.id),reordered);
  await call("delete",updated);
  assert.deepEqual(await checked(),reordered);
});

test("existing pending selections recover their last tick from history, ignoring notes and issued names",async t=>{
  const {db,call,create,issue}=setup(t);
  const first=await create(), second=await create("B"), issued=await create();
  await issue([issued]);
  await call("save",{branch:"A",id:first.id,version:1,received:false});
  const third=await create("B");
  await call("save",{branch:"A",id:first.id,version:2,received:true});
  await call("save",{branch:"B",id:second.id,version:1,memo:"متابعة"});
  db.exec("DELETE FROM cf_agency_selection");
  const migrate=readFileSync(new URL("../worker/backfill-agency-selection.sql",import.meta.url),"utf8");
  const order=()=>db.prepare("SELECT item_id,position FROM cf_agency_selection ORDER BY position").all();
  db.exec(migrate);
  const initial=order();
  assert.deepEqual(initial.map(r=>r.item_id),[second.id,third.id,first.id]);
  db.exec(migrate);
  assert.deepEqual(order(),initial);
});

test("a forward agency number is reserved only during printing and committed only once", async t=>{
  const {call,create,job,issue}=setup(t);
  const first=await issue([await create()]);
  const {currentYear:year,nextNumber}=await call("list");
  assert.equal(nextNumber,2);
  const a=await create("B"), b=await create();
  const jump=number=>job([a.id],null,{year,number});
  for(const number of [0,-1,1.5,"42",null,1e10])await assert.rejects(jump(number),{status:400});
  await assert.rejects(jump(1),{status:409});
  await assert.rejects(job([a.id],null,{number:42}),{status:409});
  await assert.rejects(job([a.id],null,{number:42,year:year+1}),{status:409});
  const high=await jump(42), normal=await job([b.id]);
  assert.equal((await call("list")).nextNumber,2);
  await call("prepare",high);
  await assert.rejects(call("prepare",normal),{status:409});
  await assert.rejects(call("prepare",await jump(45)),{status:409});
  await assert.rejects(call("delete",first),{status:409});
  await call("cancel",high);
  await call("prepare",normal);
  await assert.rejects(call("prepare",high),{status:409});
  await call("confirm",normal);
  await assert.rejects(call("prepare",high),{status:409});
  const updated=await jump(42);
  assert.equal((await call("prepare",updated)).number,42);
  await assert.rejects(call("confirm",{...updated,number:43}),{status:409});
  const printed=await call("confirm",updated);
  assert.deepEqual(await call("confirm",updated),printed);
  assert.equal((await call("list",{branch:"A"})).nextNumber,43);
  await assert.rejects(job([a.id],printed.batch,{year,number:43}),{status:409});
  assert.equal((await call("preview",{batch:printed.batch,original:true})).number,42);
  await call("delete",printed);
  assert.equal((await call("list")).nextNumber,42);
  const skipReleased=await jump(60);
  await call("prepare",skipReleased);
  await call("confirm",skipReleased);
  assert.equal((await call("list")).nextNumber,61);
});

test("Baghdad New Year starts at one even after a manual jump and keeps last year's original",async t=>{
  const {call,create,job,issue}=setup(t);
  let now=Date.parse("2030-12-31T20:59:58Z");
  t.mock.method(Date,"now",()=>now);
  const a=await create(), b=await create("B");
  const old=await job([a.id],null,{year:2030,number:320});
  await call("prepare",old);
  const {batch}=await call("confirm",old);
  const pending=await job([b.id],null,{year:2030,number:400});
  await call("prepare",pending);
  assert.equal((await call("list")).nextNumber,321);
  now=Date.parse("2030-12-31T21:00:00Z");
  const fresh=await call("list");
  assert.equal(fresh.currentYear,2031);
  assert.equal(fresh.nextNumber,1);
  await assert.rejects(call("confirm",pending),{status:409});
  await assert.rejects(call("preview",pending),{status:409});
  await issue([b]);
  await issue([a],batch);
  const final=await call("list");
  assert.deepEqual(final.batches.map(r=>[r.year,r.number,r.revision]),[[2031,1,1],[2030,320,2]]);
  assert.equal(final.nextNumber,2);
  const original=await call("preview",{batch,original:true});
  assert.equal(original.date,"2030-12-31");
  assert.equal(original.number,320);
});

function agencyTrash(t){
  const db=staging(t);
  db.db.exec("INSERT INTO app__branch_memberships VALUES('test','br2','demo','employee',1)");
  const call=(op,data={})=>agencies(db,"demo",{action:"agency_"+op,workspace:"bakheet",...data});
  const create=(branch="A",name="متابعة")=>call("save",{branch,name,company:"bakheet",vin:"TEST1234",received:true,memo:"نقص بالرسوم"});
  const remove=(row,extra={})=>call("delete_item",{id:row.id,branch:row.branch,version:row.version,batch:row.batch,...extra});
  const trash=()=>listTrash(db,"demo",{company:"bakheet"});
  const restore=id=>manageTrash(db,"demo",{company:"bakheet",id,action:"trash_restore"});
  const print=async(items,batch)=>{
    const ids=items.map(r=>r.id);
    const {token}=await call("preview",{batch,ids});
    const job={ids,token,batch,request:crypto.randomUUID()};
    await call("prepare",job);
    return job;
  };
  return {db,call,create,remove,trash,restore,print};
}

test("deleting a pending agency is branch-scoped, reversible once and expires after 72 hours",async t=>{
  const {db,call,create,remove,trash,restore}=agencyTrash(t);
  const a=await create(), b=await create("B");
  await assert.rejects(remove(a,{branch:"B"}),{status:403});
  await assert.rejects(remove(a,{version:0}),{status:409});
  db.db.exec("INSERT INTO contract_private__employee_writing_branches VALUES('test','demo','br')");
  await assert.rejects(remove(b),{status:403});
  await remove(a);
  assert.deepEqual((await call("list")).items.map(r=>r.id),[b.id]);
  assert.equal(db.db.prepare("SELECT count(*) AS n FROM cf_agency_selection").get().n,1);
  const [entry]=await trash();
  assert.equal(entry.kind,"agency");
  assert.match(entry.caption,/متابعة/);
  assert.equal(Date.parse(entry.expires_at)-Date.parse(entry.removed_at),72*3600000);
  db.db.exec("UPDATE contract_private__employee_writing_branches SET branch_id='br2'");
  assert.deepEqual(await trash(),[]);
  await assert.rejects(restore(entry.id),{status:403});
  db.db.exec("DELETE FROM contract_private__employee_writing_branches");
  await restore(entry.id);
  await assert.rejects(restore(entry.id),{status:409});
  const restored=(await call("list")).items.find(r=>r.id===a.id);
  assert.equal(restored.memo,a.memo);
  assert(restored.received&&restored.selectionOrder>b.selectionOrder);
  await assert.rejects(remove(a),{status:409});
  await remove(restored);
  const [expired]=await trash();
  db.db.exec("UPDATE contract_private__trash SET expires_at='2000-01-01 00:00:00+00'");
  await expireTrash({DB:db,WRITE_MODE:"enabled"});
  await assert.rejects(restore(expired.id),{status:409});
  assert.deepEqual(await trash(),[]);
});

test("form edits do not recreate an explicitly deleted agency or touch the contract",async t=>{
  const {db,call,remove,trash,restore}=agencyTrash(t);
  const data={buyer:"اسم الزبون",vin:"ABCD",formFees:"525",companyId:"bakheet"};
  db.db.prepare(`INSERT INTO contract_private__sales_forms(id,company_id,branch_id,author,data,version,changed,published,created_at,editor_origin)
    VALUES('customer','test','br','demo',?,1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,0)`).run(JSON.stringify(data));
  const sync=async()=>db.batch(await agencyMutation(db,{workspace:"test",code:"X"},{id:"customer",data,published:true},"2026-02-01 10:00:00+00"));
  await sync();
  const [agency]=(await call("list")).items;
  await remove(agency);
  await sync();
  assert.equal((await call("list")).items.length,0);
  assert.deepEqual(JSON.parse(db.db.prepare("SELECT data FROM contract_private__sales_forms WHERE id='customer'").get().data),data);
  assert.equal(db.db.prepare("SELECT count(*) n FROM app__contracts WHERE id='doc'").get().n,1);
  const [entry]=await trash();
  await restore(entry.id);
  await sync();
  const {items}=await call("list");
  assert.equal(items.length,1);
  assert.equal(items[0].id,agency.id);
  assert.equal(items[0].name,data.buyer);
});

test("removing one issued agency preserves other frozen rows, revision guards and number reuse",async t=>{
  const {db,call,create,remove,trash,restore,print}=agencyTrash(t);
  const a=await create("A","أول"),b=await create("B","ثان");
  const {batch,revision}=await call("confirm",await print([b,a]));
  const rows=(await call("list")).items;
  const first=rows.find(r=>r.id===b.id),second=rows.find(r=>r.id===a.id);
  await assert.rejects(remove(first,{revision,only:true,releasesNumber:true}),{status:409});
  await assert.rejects(remove(first,{revision:0,only:false}),{status:409});
  const printing=await print(rows,batch);
  await assert.rejects(remove(first,{revision,only:false}),{status:409});
  await call("cancel",printing);
  assert.deepEqual(await trash(),[]);
  const fresh=await call("save",{id:a.id,branch:"A",version:second.version,memo:"غير مطبوع"});
  await remove(first,{revision,only:false});
  const sheet=await call("preview",{batch,original:true});
  assert.deepEqual(sheet.rows.map(r=>r.id),[a.id]);
  assert.equal(sheet.rows[0].memo,a.memo);
  assert.equal(sheet.revision,2);
  assert.equal(sheet.number,1);
  assert.equal((await call("list",{branch:"B"})).batches.length,0);
  assert.equal((await call("list")).nextNumber,2);
  await restore((await trash())[0].id);
  assert.equal((await call("list")).items.find(r=>r.id===b.id).batch,null);
  await assert.rejects(remove(fresh,{revision:2,only:false}),{status:409});
  await remove(fresh,{revision:2,only:true,releasesNumber:true});
  assert.equal((await call("list")).nextNumber,1);
  assert.equal((await call("list")).batches.length,0);
  assert.equal(db.db.prepare("SELECT count(*) n FROM app__audit_events WHERE action='agency_delete_item'").get().n,2);
});

test("an individual deletion cannot bypass the two-request, expiry or multi-branch checks",async t=>{
  const {db,call,create,remove,print}=agencyTrash(t);
  const a=await create(),b=await create("B");
  await call("confirm",await print([a,b]));
  const target=(await call("list")).items.find(r=>r.id===a.id);
  const data={revision:1,only:false};
  db.db.exec("DELETE FROM app__branch_memberships WHERE branch_id='br2'");
  await assert.rejects(remove(target,data),{status:403});
  db.db.exec("INSERT INTO app__branch_memberships VALUES('test','br2','demo','employee',1)");
  db.db.exec("UPDATE contract_private__agency_batches SET created_at='2000-01-01 00:00:00+00'");
  await assert.rejects(remove(target,data),{status:403});
  db.db.exec("UPDATE contract_private__agency_batches SET created_at=CURRENT_TIMESTAMP");
  for(let i=0;i<2;i++)await call("confirm",await print([await create()]));
  await assert.rejects(remove(target,data),{status:403});
  db.db.exec("UPDATE app__company_memberships SET role='administrator' WHERE employee_id='demo'");
  await remove(target,data);
  assert.equal((await call("list")).nextNumber,4);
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
    ["B", "A"],
  );
  const next = await call("save", {
    branch: "A",
    id: a.id,
    version: 2,
    memo: "ملاحظة",
  });
  assert.equal(next.version, 3);
  assert.equal((await original()).rows[1].memo, "");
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
