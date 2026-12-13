// An isolated PostgreSQL fixture. No hosted credentials or real records.
const assert = require("node:assert/strict");
const {randomUUID} = require("node:crypto");
const fs = require("node:fs");
const {PGlite} = require("@electric-sql/pglite");

(async()=>{
 const db=new PGlite(),admin=randomUUID(),employee=randomUUID(),company="bakheet";
 const run=async(sql,args=[])=>(await db.query(sql,args)).rows[0]?.value;
 try {
  await db.exec(fs.readFileSync("tests/hosted-bootstrap.sql","utf8"));
  for(const name of fs.readdirSync("supabase/migrations").sort())
   await db.exec(fs.readFileSync("supabase/migrations/"+name,"utf8"));
  await db.query("insert into auth.users(id,email) values($1,'admin@test.invalid'),($2,'employee@test.invalid')",[admin,employee]);
  await db.exec("insert into contract_private.initial_access(singleton,digest,companies,expires_at) values(true,encode(sha256(convert_to('fixture','UTF8')),'hex'),ARRAY['bakheet'],now()+interval '5 min')");
  const portal=(actor,action,p={})=>run("select public.contract_portal($1,$2,$3) value",[actor,action,{company,...p}]);
  await portal(null,"bootstrap",{target:admin,secret:"fixture"});
  const [first,second]=(await portal(admin,"session")).companies.find(c=>c.id===company).branches;
  await db.query("select public.contract_staff_assignment($1,'create',$2)",[admin,{company,target:employee,username:"contracts",name:"كاتب اختبار",department:"contracts",role:"employee",active:true,branchRoles:{[first.id]:"employee",[second.id]:"employee"}}]);
  const policy=(branch,rules,target)=>run("select public.branch_document_permissions($1,$2,$3) value",
    [admin,rules?"document_permissions_save":"document_permissions_get",{company,branch:branch.id,employee:target,version:0,rules}]);
  await policy(first,{archive:false,"contract:exchange":false});
  await policy(second,{books:false});
  const publish=async(scope,layout,actor=admin)=>{
    const {revision}=await portal(admin,"layouts");
    return portal(actor,"publish",{expected:revision,scope,baseHash:"a".repeat(64),layout});
  };
  const key="book:199001",book={pages:[{id:199001,name:"نموذج",nodes:[]}],initialBranches:[second.id]};
  await assert.rejects(publish(key,book,employee),{code:"42501"});
  await assert.rejects(publish(key,{...book,initialBranches:[randomUUID()]}),{code:"22023"});
  assert.equal((await portal(admin,"layouts")).layouts[key],undefined);
  await publish(key,book);
  assert.deepEqual((await policy(first)).rules,{archive:false,"contract:exchange":false,[key]:false});
  assert.deepEqual((await policy(second)).rules,{books:false,[key]:true});
  const can=(branch,id)=>run("select contract_private.can_issue_document(b.company_id,b.id,$2,$3) value from app.branches b where b.id=$1",[branch.id,employee,{standaloneBook:id}]);
  assert.equal(await can(first,199001),false);
  assert.equal(await can(second,199001),true);
  await policy(first,{[key]:true},employee);
  assert.equal(await can(first,199001),true);
  await publish(key,{pages:book.pages});
  assert.equal((await policy(first)).rules[key],false);
  await publish("book:199002",{pages:[{id:199002,nodes:[]}],initialBranches:"all"});
  assert.equal(await can(second,199002),true);
  console.log("PASS atomic publication, branch distribution, archive preservation and staff overrides");

  const catalog="contract:template-catalog";
  const change=retiredTemplates=>publish(catalog,{pages:[],retiredTemplates,retiredAt:{[key]:1},bookColors:{[key]:"#876543"}});
  const deleted=await change([key]);
  assert(Math.abs(Date.now()-deleted.retiredAt[key])<60000);
  const next=await change([key,"contract:cash"]);
  assert.equal(next.retiredAt[key],deleted.retiredAt[key]);
  await change([]);
  await change([key]);
  // Simulate a 72-hour-old legacy catalog entry only in this disposable cluster.
  await db.exec("alter table app.template_versions disable trigger user");
  await db.query("update app.template_versions v set layout=layout-'retiredAt',created_at=now()-interval '73 hours' from app.templates t where t.id=v.template_id and t.template_key=$1 and version=4",[catalog]);
  await db.exec("alter table app.template_versions enable trigger user");
  await assert.rejects(change([]),{code:"PT410"});
  await change([key,"book:3"]);
  const saved=(await portal(admin,"layouts")).layouts[catalog].layout;
  assert.equal(saved.bookColors[key],"#876543");
  assert(saved.retiredAt[key]<Date.now()-72*3600000);
  console.log("PASS 72-hour template recovery window, legacy timestamps, colors and server-side expiry");
 }finally{await db.close();}
})().catch(error=>{console.error(error.message,error.where||error.stack);process.exitCode=1;});
