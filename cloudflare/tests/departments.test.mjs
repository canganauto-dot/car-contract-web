import { test } from "node:test";
import assert from "node:assert/strict";
import { staging } from "./db.mjs";
import { editStaff } from "../worker/accounts.mjs";
import { actor, login } from "../worker/auth.mjs";
import { members } from "../worker/staff.mjs";
import { profile } from "../worker/session.mjs";
import { branchPolicy, canIssue } from "../worker/access.mjs";
import { formsList, formDetail, alerts } from "../worker/forms.mjs";
import { changeForm, convertForm } from "../worker/form-changes.mjs";
import { issue } from "../worker/issue.mjs";
import { reserve } from "../worker/numbers.mjs";
import { sellers } from "../worker/management.mjs";
import { transfers } from "../worker/ownership.mjs";
import { saveBrand } from "../worker/review.mjs";
import { documents, revisionData } from "../worker/archive.mjs";

const company = "bakheet";
const primary = ["contracts","sales","finance","hr","agent"];
const forbidden = {status:403};
const staff = {
  action:"update", target:"demo", company, username:"demofixture", name:"موظف الفرع",
  active:true, role:"employee", version:1, branchRoles:{br:"employee"}
};
function setup(t) {
  const db = staging(t);
  db.db.exec(`
    INSERT INTO auth__users(id,is_sso_user,is_anonymous) VALUES('admin',0,0);
    INSERT INTO app__employees VALUES('admin','مدير النظام',1,CURRENT_TIMESTAMP);
    INSERT INTO contract_private__handles VALUES('admin','manager');
    INSERT INTO app__company_memberships VALUES('test','admin','administrator',1,1,'contracts');
    INSERT INTO app__branch_memberships VALUES('test','br','admin','branch_manager',1);
  `);
  return db;
}
function seedForms(db) {
  const insert=db.db.prepare(`INSERT INTO contract_private__sales_forms
    (id,company_id,branch_id,author,data,version,changed,published,first_release,created_at,editor_origin)
    VALUES(?,'test',?,?,?,1,CURRENT_TIMESTAMP,?,?,CURRENT_TIMESTAMP,0)`);
  const keys={};
  for(const [kind,branch,author,seller,publication] of [
    ["mine","br","admin","demo",true],["other","br","demo","admin",true],
    ["remote","br2","admin","admin",true],["private","br","admin","admin",false],
    ["draft","br","demo","demo",false]
  ]){
    const when=publication?new Date().toISOString():null;
    keys[kind]=crypto.randomUUID();
    insert.run(keys[kind],branch,author,JSON.stringify({buyer:kind,contractType:"cash",formSellerId:seller}),when,when);
  }
  return keys;
}

for (const duties of [["hr"],["sales","hr"]]) {
  test("HR review is limited to independent published forms: "+duties.join("+"), async t=>{
    const db=setup(t), keys=seedForms(db);
    await editStaff(db,"admin",{...staff,departments:duties});
    const view={company,...(duties.length>1?{readAs:"hr"}:{})};
    const review=(action,id,version=1,fields={})=>changeForm(db,"demo",{
      ...view,id,version,action,approval_note:"تم التحقق",note:"نقص في المستندات",...fields
    });
    const listed=async()=>Object.fromEntries((await formsList(db,"demo",view)).map(r=>[r.id,r]));
    const before=await listed();
    assert.equal(before[keys.remote].can_review,true);
    assert.equal(before[keys.mine].can_review,false);
    assert.equal(before[keys.other].can_review,false);
    for (const action of ["form_reject","form_approve"]) {
      for(const id of [keys.mine,keys.other,keys.draft,keys.private])
        await assert.rejects(review(action,id),forbidden);
      await assert.rejects(review(action,keys.remote,1,{company:"bogus"}),forbidden);
      await assert.rejects(review(action,keys.remote,1,{note:" ",approval_note:" "}),{status:400});
    }
    for (const action of ["form_remove_published","form_withdraw","form_correct"])
      await assert.rejects(review(action,keys.remote,1,{data:{contractType:"cash",buyer:"changed"}}),forbidden);
    await review("form_approve",keys.remote);
    const approved=(await listed())[keys.remote];
    assert.ok(approved.approved);
    assert.equal(approved.my_approval,true);
    assert.equal(approved.approval_note,"تم التحقق");
    assert.equal(approved.approved_by,staff.name);
    await assert.rejects(review("form_reject",keys.remote,1));
    await review("form_reject",keys.remote,2);
    const rejected=(await listed())[keys.remote];
    assert.ok(rejected.rejected_at);
    assert.equal(rejected.approved,null);
    assert.equal(rejected.rejected_by_name,staff.name);
    assert.equal(rejected.rejection_note,"نقص في المستندات");
    assert.equal(rejected.approval_note,null);
    await assert.rejects(review("form_approve",keys.remote,3),forbidden);
    const detail=await formDetail(db,"demo",{...view,id:keys.remote});
    assert.equal(detail.can_edit_own,false);
    assert.equal(detail.rejection_note,rejected.rejection_note);
    assert.equal(detail.data.buyer,"remote");
  });
}
test("requesting the HR view cannot authorize a reviewer without HR", async t=>{
  const db=setup(t), keys=seedForms(db);
  await editStaff(db,"admin",{...staff,departments:["contracts","finance"]});
  for(const action of ["form_approve","form_reject"])
    await assert.rejects(changeForm(db,"demo",{action,company,readAs:"hr",id:keys.remote,
      version:1,approval_note:"نعم",note:"نقص"}),forbidden);
});

for (let bits=1; bits<32; bits++) {
  const duties=primary.filter((_,i)=>bits&(1<<i));
  test("department grants are order independent: "+duties.join("+"), async t=>{
    const db=setup(t),has=d=>duties.includes(d);
    const keys=seedForms(db);
    const assigned=duties[0]!=="agent",canWrite=has("contracts")||has("sales");
    await editStaff(db,"admin",{...staff,departments:[...duties].reverse(),
      branchRoles:assigned?staff.branchRoles:{},...(canWrite?{writingBranchIds:["br"]}:{})});
    const [self]=(await profile(db,"demo")).companies;
    const member=(await members(db,"admin",{company})).find(m=>m.id==="demo");
    for(const user of [self,member]){
      assert.deepEqual(user.departments,duties);
      assert.equal(user.department,duties[0]);
      assert.equal(user.role,"employee");
      assert.equal(user.canTransfer,has("contracts"));
    }
    const grants=await branchPolicy(db,"demo",company),home=grants.get("br");
    assert.equal(home.manager,false);
    assert.equal(home.archive,has("contracts"));
    assert.equal(await canIssue(db,home,{contractType:"cash"}),has("contracts"));
    assert.equal(await canIssue(db,home,{standaloneBook:7}),has("contracts"));
    assert.equal(await canIssue(db,grants.get("br2"),{contractType:"cash"}),false);
    const sellersAt=branch=>sellers(db,"admin",{company,branch});
    assert.deepEqual((await sellersAt("A")).map(s=>s.id),has("sales")?["demo"]:[]);
    assert.deepEqual(await sellersAt("B"),[]);
    const view=await branchPolicy(db,"demo",company,true);
    assert.equal(view.size,has("agent")?2:0);
    for(const x of view.values())assert.ok(x.transfer&&!x.archive&&!x.contracts&&!x.member&&!x.writing);
    assert.deepEqual(await transfers(db,"demo",{company,action:"ownership_branches"}),has("agent")?["A","B"]:[]);
    const list=p=>formsList(db,"demo",{company,...p});
    if(has("hr")){
      const rows=await list({readAs:"hr"});
      assert.deepEqual(rows.map(r=>r.buyer).sort(),["mine","other","remote"]);
      assert.equal((await formDetail(db,"demo",{company,id:keys.remote,readAs:"hr"})).can_edit_own,false);
    }else await assert.rejects(list({readAs:"hr"}),forbidden);
    if(!assigned){
      await assert.rejects(list(),forbidden);
      return;
    }
    const rows=await list();
    const expected=["mine"];
    if(canWrite)expected.push("draft");
    if(has("contracts")||has("finance")||duties[0]==="hr")expected.push("other");
    if(duties[0]==="hr")expected.push("remote");
    assert.deepEqual(rows.map(r=>r.buyer).sort(),expected.sort());
    for(const [kind,id] of Object.entries(keys)){
      const read=()=>formDetail(db,"demo",{company,id});
      if(!expected.includes(kind))await assert.rejects(read(),forbidden);
      else if(kind!=="draft"){
        const record=await read();
        assert.equal(record.can_edit_own,kind==="mine"&&has("sales"));
        assert.equal(record.can_withdraw,kind==="mine"&&has("sales"));
      }
    }
    const change=(id,action)=>changeForm(db,"demo",{company,id,action,version:1,approval_note:"مراجعة"});
    await assert.rejects(change(keys.other,"form_remove_published"),forbidden);
    await assert.rejects(change(keys.mine,"form_approve"),forbidden);
    if(has("sales"))await change(keys.mine,"form_remove_published");
    else await assert.rejects(change(keys.mine,"form_remove_published"),forbidden);
  });
}

for (const variant of ["demo","other","legacy"]) test("contracts and sales convert and issue once with seller "+variant,async t=>{
  const seller=variant==="legacy"?"other":variant;
  const db=setup(t);
  await editStaff(db,"admin",{...staff,departments:["sales","contracts"]});
  if(seller!=="demo")db.db.exec(`
    INSERT INTO auth__users(id,is_sso_user,is_anonymous) VALUES('other',0,0);
    INSERT INTO app__employees VALUES('other','بائع آخر',1,CURRENT_TIMESTAMP);
    INSERT INTO contract_private__handles VALUES('other','other.seller');
    INSERT INTO app__company_memberships VALUES('test','other','employee',1,1,'sales');
    INSERT INTO app__branch_memberships VALUES('test','br','other','employee',1);
  `);
  const id=crypto.randomUUID(),data={buyer:"عميل تجريبي",formSellerId:seller,contractType:"cash",total:"500",cashReceived:"500",vin:"DEMOVIN001"};
  const change=(action,version)=>changeForm(db,seller,{action,version,id,company,branch:"A",data});
  await change("form_save",0);
  await change("form_publish",1);
  if(variant==="legacy")db.db.prepare("UPDATE contract_private__sales_forms SET data=json_remove(data,'$.formSellerId') WHERE id=?").run(id);
  const form=await formDetail(db,"demo",{id,company});
  assert.equal(form.can_edit_own,seller==="demo");
  if(seller!=="demo")await assert.rejects(changeForm(db,"demo",
    {action:"form_correct",company,id,version:form.version,data:{...data,buyer:"اسم مختلف"}}),forbidden);
  const {record}=await convertForm(db,"demo",{company,id,version:form.version});
  assert.ok(record);
  const expectedSeller={id:seller,name:seller==="demo"?"موظف الفرع":"بائع آخر"};
  const draft=await documents(db,"demo",{company,mode:"entry",kind:"draft",record});
  assert.deepEqual(draft.rows[0].linkedSeller,expectedSeller);
  const {number}=await reserve(db,"demo",{company,record,branch:"A",mode:"print_number"});
  // Older clients allow the writer to select themselves on somebody else's form.
  const result=await issue(db,"demo",{action:"issue",company,record,version:1,confirmedPrint:true,
    printRequest:crypto.randomUUID(),config:{design:{},fixed:{organizer:"موظف الفرع"}},
    data:{...data,companyId:company,recordId:record,formSellerId:"demo",formSellerName:"موظف الفرع",
      contractDate:new Date().toISOString().slice(0,10),number,numberBranch:"A"}});
  assert.ok(result.revision);
  assert.deepEqual(result.linkedSeller,expectedSeller);
  const fields=await revisionData(db,db.db.prepare("SELECT * FROM app__revisions WHERE id=?").get(result.revision));
  const index=JSON.parse(db.db.prepare("SELECT fields FROM cf_revision_index WHERE revision_id=?").get(result.revision).fields);
  for(const v of [fields,index]){
    assert.equal(v.formSellerId,seller);
    assert.equal(v.formSellerName,expectedSeller.name);
  }
  const linked=await formDetail(db,"demo",{id,company});
  if(variant==="legacy"){
    assert.ok(!linked.data.formSellerId);
    assert.equal(db.db.prepare("SELECT author FROM contract_private__sales_forms WHERE id=?").get(id).author,seller);
  }else assert.equal(linked.data.formSellerId,seller);
  assert.equal(linked.can_edit_own,false);
  assert.equal(db.db.prepare("SELECT COUNT(*) n FROM contract_private__sales_forms").get().n,1);
  const archive=await documents(db,"demo",{company,mode:"archive",collection:"contracts"});
  const archived=archive.rows.find(row=>row.record===record);
  assert.equal(archived.seller,expectedSeller.name);
  assert.equal(archived.data.formSellerId,seller);
  assert.equal(archived.organizer,"موظف الفرع");
});

test("sales with finance has one alert per event, personal corrections only, no archive or approvals", async t=>{
  const db=setup(t),id=crypto.randomUUID();
  await editStaff(db,"admin",{...staff,departments:["finance","sales"]});
  const data={buyer:"عميل",contractType:"cash",formSellerId:"demo",total:"500",cashReceived:"500"};
  const call=(who,action,version,fields=data)=>changeForm(db,who,{action,company,id,branch:"A",data:fields,version,approval_note:"صحيح"});
  await call("admin","form_save",0);
  await call("admin","form_publish",1);
  await call("admin","form_approve",2);
  assert.deepEqual((await alerts(db,"demo",{company})).map(row=>row.kind),["approved","published"]);
  await call("demo","form_correct",3,{...data,buyer:"الاسم الصحيح"});
  assert.equal((await formDetail(db,"demo",{company,id})).approved,null);
  db.db.prepare("UPDATE contract_private__sales_forms SET first_release=datetime('now','-121 minutes') WHERE id=?").run(id);
  await assert.rejects(call("demo","form_correct",4),forbidden);
  await assert.rejects(convertForm(db,"demo",{company,id,version:4}),forbidden);
  await assert.rejects(documents(db,"demo",{company,mode:"archive",collection:"contracts"}),forbidden);
});

test("a new account and its shared brand retain grants, removing a duty revokes sessions and leaves branch limits intact",async t=>{
  const db=setup(t),password=crypto.randomUUID();
  db.db.prepare("INSERT INTO contract_private__print_seeds VALUES(?,?,CURRENT_TIMESTAMP)")
    .run("a".repeat(64),JSON.stringify({config:{design:{}},hashes:{"*":"f".repeat(64)}}));
  const p={...staff,action:"create",username:"test.multi",password,departments:["sales","contracts","finance"],
    branchRoles:{br:"employee",br2:"employee"},writingBranchIds:["br"],defaultFormBranch:"br"};
  await editStaff(db,"admin",p);
  const tokens=await login(db,p,"127.0.0.1");
  const target=(await actor(db,tokens.access_token)).id;
  await saveBrand(db,"admin",{brand:{id:"second",name:"شركة ثانية"}});
  db.db.prepare("INSERT INTO cf_employee_document_access VALUES('test',?,'[\"contract:cash\"]',1)").run(target);
  db.db.exec(`INSERT INTO contract_private__branch_document_defaults VALUES('br','{"archive":false}',1)`);
  for(const brand of [company,"second"]){
    const scopes=[...(await branchPolicy(db,target,brand)).values()];
    const one=scopes.find(s=>s.name==="A"),two=scopes.find(s=>s.name==="B");
    assert.equal(one.archive,false);
    assert.equal(await canIssue(db,one,{contractType:"cash"}),true);
    assert.equal(await canIssue(db,one,{contractType:"external"}),false);
    assert.equal(await canIssue(db,one,{standaloneBook:"2"}),false);
    assert.equal(await canIssue(db,two,{contractType:"cash"}),false);
    assert.equal((await sellers(db,"admin",{company:brand,branch:"A"})).length,1);
  }
  await assert.rejects(editStaff(db,"admin",{...staff,target,username:p.username,department:"contracts"}),{status:409});
  await editStaff(db,"admin",{...p,action:"update",target,departments:["contracts","finance"]});
  await assert.rejects(actor(db,tokens.access_token),{status:401});
  for(const c of (await profile(db,target)).companies){
    assert.deepEqual(c.departments,["contracts","finance"]);
    assert.deepEqual(await sellers(db,"admin",{company:c.id,branch:"A"}),[]);
    assert.equal(c.documentAccess.A.archive,false);
    assert.deepEqual(c.documentAccess.A.allowed,["contract:cash"]);
  }
});

test("invalid staff combinations fail closed and a manager's second duty never adds a managed branch",async t=>{
  const db=setup(t);
  for(const departments of [[],["sales","sales"],["sales","administrator"],["management"],"contracts",null,["agent","unknown"]])
    await assert.rejects(editStaff(db,"admin",{...staff,departments}),{status:400});
  await assert.rejects(editStaff(db,"demo",{...staff,departments:["contracts"]}),forbidden);
  await assert.rejects(editStaff(db,"admin",{...staff,name:"أحمد",departments:["sales","contracts"]}),{status:400});
  await assert.rejects(editStaff(db,"admin",{...staff,department:"finance",departments:["sales","finance"]}),{status:400});
  await editStaff(db,"admin",{...staff,role:"branch_manager",departments:["sales","contracts"],branchRoles:{br:"branch_manager",br2:"employee"}});
  const rights=await branchPolicy(db,"demo",company);
  assert.equal(rights.get("br").manager,true);
  assert.equal(rights.get("br2").manager,false);
  assert.equal(rights.get("br").admin,false);
});
