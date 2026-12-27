import test from "node:test";
import assert from "node:assert/strict";
import { staging } from "./db.mjs";
import { branchPolicy, canIssue } from "../worker/access.mjs";
import { permissions } from "../worker/management.mjs";
import { profile } from "../worker/session.mjs";
import { documents, listRecords } from "../worker/archive.mjs";
import { checkEditor, saveDraft } from "../worker/workspace.mjs";
import { reserve } from "../worker/numbers.mjs";
import { saveBrand } from "../worker/review.mjs";

function setup(t) {
  const db = staging(t);
  db.db.exec(`
    INSERT INTO auth__users(id,is_sso_user,is_anonymous) VALUES('boss',0,0),('lead',0,0);
    INSERT INTO app__employees VALUES('boss','مدير',1,CURRENT_TIMESTAMP),('lead','مسؤول',1,CURRENT_TIMESTAMP);
    INSERT INTO contract_private__handles VALUES('boss','qa.boss'),('lead','qa.lead');
    INSERT INTO app__company_memberships VALUES('test','boss','administrator',1,1,'contracts'),('test','lead','staff',1,1,'contracts');
    INSERT INTO app__branch_memberships VALUES('test','br2','demo','employee',1),
      ('test','br','lead','branch_manager',1),('test','br2','lead','branch_manager',1);
    INSERT INTO contract_private__branch_document_defaults VALUES
      ('br','{"contract:cash":false,"book:0":false}',1),('br2','{"contracts":false,"archive":false}',1);
  `);
  return db;
}
const company="bakheet";
const get=(db,employee,branch="br")=>permissions(db,"boss",{company,employee,branch,action:"document_permissions_get"});
const set=(db,employee,branch,version,writing,rules={})=>permissions(db,"boss",{
  company, employee, branch, version, writing, rules, action:"document_permissions_save"
});
const cash={contractType:"cash"}, exchange={contractType:"exchange"}, book={standaloneBook:0};

test("staff and branch managers inherit branch rules until an exact personal list is selected", async t=>{
  const db=setup(t);
  db.db.prepare("INSERT INTO contract_private__print_seeds VALUES(?,?,CURRENT_TIMESTAMP)")
    .run("a".repeat(64), JSON.stringify({config:{design:{}},hashes:{"*":"f".repeat(64)}}));
  await saveBrand(db,"boss",{brand:{id:"imad",name:"عماد"}});
  const clock=()=>db.db.prepare("SELECT access FROM cf_register_clock WHERE id=1").get().access;
  for(const employee of ["demo","lead"]){
    const grants=await branchPolicy(db,employee,company);
    assert.equal(await canIssue(db,grants.get("br"),cash),false);
    assert.equal(await canIssue(db,grants.get("br"),exchange),true);
    assert.equal(await canIssue(db,grants.get("br2"),exchange),false);
    assert.equal(await canIssue(db,grants.get("br2"),book),true);
    const before=clock(),allowed=["contract:cash","book:0"];
    await set(db,employee,"br2",0,{version:0,allowed});
    assert.notEqual(clock(),before);
    assert.deepEqual((await get(db,employee)).writing,{version:1,allowed});
    const session=await profile(db,employee);
    assert.equal(session.companies.length,2);
    for(const member of session.companies){
      const scopes=await branchPolicy(db,employee,member.id);
      assert.equal(scopes.size,2);
      for(const scope of scopes.values()){
        assert.deepEqual(member.documentAccess[scope.name].allowed,allowed);
        assert.equal(scope.archive,scope.name==="A");
        for(const doc of [book,cash])assert.equal(await canIssue(db,scope,doc),true);
        for(const doc of [exchange,{standaloneBook:12001},{standaloneBook:"00"},
          {contractType:"cash",templateId:"template-copy"},{contractType:"installment"}])
          assert.equal(await canIssue(db,scope,doc),false);
      }
    }
    await set(db,employee,"br",0,{version:1,allowed:[]});
    const none=(await branchPolicy(db,employee,company)).get("br");
    assert.equal(none.archive,true);
    assert.equal(await canIssue(db,none,exchange),false);
    assert.equal(await canIssue(db,none,book),false);
    await set(db,employee,"br",1,{version:2,allowed:null});
    const restored=await branchPolicy(db,employee,company);
    assert.equal(await canIssue(db,restored.get("br"),exchange),true);
    assert.equal(await canIssue(db,restored.get("br2"),exchange),false);
  }
});

test("legacy personal denials follow the employee, without copying other branch or archive rules",async t=>{
  const db=setup(t);
  db.db.exec(`INSERT INTO contract_private__staff_document_overrides VALUES
    ('br2','demo','{"contract:exchange":false,"book:4":false,"archive":false,"book:0":true}',1)`);
  const first=(await branchPolicy(db,"demo",company)).get("br");
  assert.equal(first.archive,true);
  assert.equal(await canIssue(db,first,exchange),false);
  assert.equal(await canIssue(db,first,book),false);
  assert.equal(await canIssue(db,first,{standaloneBook:4}),false);
  assert.equal(await canIssue(db,(await branchPolicy(db,"lead",company)).get("br"),exchange),true);
  const legacy=await get(db,"demo");
  assert.equal(legacy.writing.legacy["book:4"],false);
  await set(db,"demo","br",0,{version:0,allowed:null});
  assert.equal(await canIssue(db,(await branchPolicy(db,"demo",company)).get("br"),exchange),true);
  assert.equal((await branchPolicy(db,"demo",company)).get("br2").archive,false);
});

test("custom contract and its base are independent in a personal selection",async t=>{
  const db=setup(t);
  db.db.exec(`
    INSERT INTO app__templates VALUES('custom','test','contract:template-special','خاص','cash');
    INSERT INTO app__template_versions VALUES('spec','test','custom',1,
      '{"contractTemplates":[{"id":"template-special","baseType":"cash"}]}','{}','1','0','boss',CURRENT_TIMESTAMP);
  `);
  const custom={...cash,templateId:"template-special"};
  const scope=async()=>(await branchPolicy(db,"demo",company)).get("br");
  await set(db,"demo","br",0,{version:0,allowed:["contract:template-special"]});
  assert.equal(await canIssue(db,await scope(),custom),true);
  assert.equal(await canIssue(db,await scope(),{...custom,...exchange}),false);
  assert.equal(await canIssue(db,await scope(),cash),false);
  await set(db,"demo","br",1,{version:1,allowed:["contract:cash"]});
  assert.equal(await canIssue(db,await scope(),custom),false);
  assert.equal(await canIssue(db,await scope(),cash),true);
  await assert.rejects(reserve(db,"demo",{company,mode:"claim",record:"no-type",branch:"A"}),{status:403});
});

test("only an administrator can change a list, stale edits are atomic and a read-only branch stays read-only",async t=>{
  const db=setup(t);
  const writing={version:0,allowed:["contract:cash"]};
  await assert.rejects(permissions(db,"lead",{company,employee:"demo",branch:"br",action:"document_permissions_save",
    version:0,writing,rules:{}}),{status:403});
  await assert.rejects(set(db,"demo","br",0,{version:0,allowed:["archive"]}),{status:400});
  await set(db,"demo","br",0,writing);
  await assert.rejects(set(db,"demo","br2",0,writing,{archive:true}),{status:409});
  assert.equal((await get(db,"demo","br2")).version,0);
  db.db.exec("INSERT INTO contract_private__employee_writing_branches(workspace,employee,branch_id) VALUES('test','demo','br2')");
  const scopes=await branchPolicy(db,"demo",company);
  assert.equal(scopes.get("br").archive,true);
  assert.equal(await canIssue(db,scopes.get("br"),cash),false);
  assert.equal(await canIssue(db,scopes.get("br2"),cash),true);
  assert.equal(scopes.get("br2").archive,false);
});

test("withdrawn template is hidden from drafts and cannot be opened or replaced, issued views survive",async t=>{
  const db=setup(t);
  db.db.exec(`
    INSERT INTO contract_private__reservations VALUES('hidden','test','br','demo','A',5,0,'5',0,2026),
      ('archived','test','br','demo','A',6,0,'6',1,2026);
    INSERT INTO contract_private__workspace_records(client_key,draft,draft_owner,version,modified) VALUES
      ('hidden','{"recordId":"hidden","companyId":"bakheet","numberBranch":"A","number":"5","contractType":"cash"}','demo',1,CURRENT_TIMESTAMP),
      ('archived',NULL,NULL,1,CURRENT_TIMESTAMP);
  `);
  const read=mode=>documents(db,"demo",{mode,company,kind:"draft",record:"hidden"});
  const check=()=>checkEditor(db,"demo",{record:"archived",company,revision:"rev",forPrint:true});
  for(const mode of ["drafts","picker","entry"])assert.equal((await read(mode)).rows.length,0);
  assert.equal((await listRecords(db,"demo",{company})).some(row=>row.draft),false);
  assert.equal((await documents(db,"demo",{company,mode:"entry",kind:"printed",record:"archived"})).rows.length,1);
  await assert.rejects(check(),{status:403});
  await assert.rejects(reserve(db,"demo",{company,mode:"claim",record:"new",branch:"A",document:cash}),{status:403});
  await assert.rejects(saveDraft(db,"demo",{company,record:"hidden",version:1,
    data:{companyId:company,recordId:"hidden",numberBranch:"A",number:"5",contractType:"exchange"}}),{status:403});
  await set(db,"demo","br",0,{version:0,allowed:["contract:cash"]});
  assert.equal(await check(),true);
  for(const mode of ["drafts","picker","entry"])assert.equal((await read(mode)).rows.length,1);
});
