// Hosted browser bundle + disposable PostgreSQL. No real users, printers or network writes.
const assert=require("node:assert/strict"),fs=require("node:fs"),{randomUUID}=require("node:crypto");
const {chromium}=require("playwright"),{PGlite}=require("@electric-sql/pglite"),serve=require("./server.cjs");
(async()=>{
 const {projection}=await import("../supabase/functions/contract-access/finance.ts");
 assert.deepEqual(projection({standaloneBook:0}),projection({standaloneBook:"0"}));
 const db=new PGlite();
 let browser,server;
 const company="bakheet",admin=randomUUID(),errors=[];
 const run=async(sql,...params)=>(await db.query("select "+sql+" as result",params)).rows[0].result;
 const portal=(user,action,p={})=>run("public.contract_portal($1,$2,$3)",user,action,{company,...p});
 const session=async user=>({...await portal(user,"session"),formsWorkspace:true,documentPages:true});
 const documents=(user,mode,collection)=>run("public.workspace_documents($1,$2)",user,{company,mode,collection,size:100}).then(r=>r.rows);
 const transfers=user=>run("public.workspace_tools($1,'ownership_list',$2)",user,{company,includePrinted:true});
 const archived=(user,collection)=>documents(user,"archive",collection);
 try{
  for(const file of ["tests/hosted-bootstrap.sql",...fs.readdirSync("supabase/migrations").filter(n=>n.endsWith(".sql")).sort().map(n=>"supabase/migrations/"+n)])
    await db.exec(fs.readFileSync(file,"utf8"));
  await db.query("insert into auth.users(id,email) values($1,'admin@dummy.invalid')",[admin]);
  await db.exec("insert into contract_private.initial_access(singleton,digest,companies,expires_at) values(true,encode(sha256(convert_to('fixture','UTF8')),'hex'),ARRAY['bakheet'],now()+interval '5 min')");
  await portal(null,"bootstrap",{target:admin,secret:"fixture"});
  const branches=(await session(admin)).companies.find(c=>c.id===company).branches;
  const main=branches.find(b=>b.name==="الدورة"),other=branches.find(b=>b.name==="البياع");
  async function staff(username,department,branch=main,role="employee"){
   const target=randomUUID();
   await db.query("insert into auth.users(id,email) values($1,$2)",[target,username+"@dummy.invalid"]);
   await run("public.contract_staff_assignment($1,'create',$2)",admin,{company,target,username,department,role,active:true,
     name:"موظف تجريبي",branchRoles:department==="agent"?{}:{[branch.id]:role}});
   return target;
  }
  const clerk=await staff("writer","contracts"),peer=await staff("colleague","contracts");
  const manager=await staff("manager","contracts",main,"branch_manager"),outside=await staff("outside","contracts",other);
  const agent=await staff("agent","agent"),finance=await staff("finance","finance"),hr=await staff("hrtest","hr"),sales=await staff("sales","sales");
  // The queue, permissions and SQL can also be exercised on a machine without a browser.
  if(process.argv.includes("--queue-only")){
    const vm=require("node:vm");
    const env=vm.createContext({crypto:globalThis.crypto,TextEncoder,TextDecoder,document:{addEventListener(){},querySelector(){return {};}},
      $:()=>({}),Archive:{},Workbench:{},d:{},sessionStorage:{getItem:()=>null}});
    for(const file of ["print-plan.js","cloud.js","register-cache.js","sales-forms.js","contract-services.js","archive-output.js"])
      vm.runInContext(fs.readFileSync(file,"utf8"),env,{filename:file});
    const {Cloud,SalesForms,ArchiveOutput,Services}=vm.runInContext("({Cloud,SalesForms,ArchiveOutput,Services})",env);
    const write=(user,action,p)=>run("public.contract_archive($1,$2,$3)",user,action,{company,...p});
    const claim=(user,id,record=randomUUID())=>run("public.contract_number($1,$2)",user,{company,branch:main.name,mode:"claim",record,document:{standaloneBook:String(id)}});
    Cloud.account=await session(clerk);
    const record=randomUUID(),{number}=await claim(clerk,4,record);
    const data={recordId:record,companyId:company,numberBranch:main.name,number,contractDate:"2026-12-15",buyer:"عميل تجريبي",standaloneBook:"4",bookTitle:"تخويل قيادة",pages:[4]};
    const {version}=await write(clerk,"draft",{record,version:0,data});
    const entry={id:"draft:"+record,kind:"draft",cloudVersion:version,data};
    const owns=r=>r.record===record;
    assert((await documents(clerk,"drafts")).some(owns));
    assert(!(await archived(clerk,"letters")).some(owns));
    assert(Cloud.canEditDocument(entry));
    const foreignEntry={...entry,foreignDraft:true};
    assert(!Cloud.canEditDocument(foreignEntry));
    for(const action of ["print","face","download"])await assert.rejects(SalesForms.documentOutput([{entry:foreignEntry}],action),/مسوداتك/);
    Services.library.entries=[{...entry}];env.d={...data};
    Object.assign(SalesForms,{listing:true,currentTab:"drafts",panel:{hidden:false},displayedRows:[{entry}],register(tab,rows){assert.equal(tab,"drafts");this.displayedRows=rows;}});
    const preview=[{entry,draft:{data,version,settings:{}},printRequest:randomUUID()}];
    ArchiveOutput.entry=entry;ArchiveOutput.printJobs=preview;
    let attempts=0;
    Cloud.issue=async(snapshot,_pages,_bookPages,options)=>{
      if(++attempts===1)throw Error("simulated interruption");
      const receipt=await write(clerk,"issue",{record,data:snapshot,config:options.settings,version:options.version,printRequest:options.printRequest,...projection(snapshot)});
      if(attempts===2)throw Error("lost reply");
      return receipt;
    };
    let confirmations=0;
    Services.afterPrint=()=>{confirmations++;};
    ArchiveOutput.printFrame={contentWindow:{focus(){},print(){this.onafterprint?.();}}};
    ArchiveOutput.printFile();
    assert.equal(confirmations,1);
    Services.printCandidate=null; // Drop one delivery before the queue starts.
    assert((await documents(clerk,"drafts")).some(owns));
    ArchiveOutput.printFile();
    const queue=Services.printCandidate.archiveJobs;
    Services.printCandidate=null;
    await assert.rejects(ArchiveOutput.confirmJobs(queue),/interruption/);
    assert.equal(queue.length,1);
    assert.equal(entry.kind,"draft");
    assert((await documents(clerk,"drafts")).some(owns));
    await assert.rejects(ArchiveOutput.confirmJobs(queue),/lost reply/);
    assert.equal(queue.length,1);
    assert(!(await documents(clerk,"drafts")).some(owns));
    await ArchiveOutput.confirmJobs(queue);
    assert.equal(queue.length,0);
    assert.equal(entry.kind,"printed");
    assert.equal(env.d.rewriteRevision,entry.cloudRevision);
    assert.equal(Services.saveCurrent(env.d),false);
    assert.equal(SalesForms.displayedRows.length,0);
    assert.equal(Services.library.entries.length,1);
    assert.equal(Services.library.entries[0].kind,"printed");
    assert.equal(ArchiveOutput.printJobs.length,0);
    ArchiveOutput.printFile();
    assert.equal(Services.printCandidate,null);
    assert.equal(confirmations,2);
    assert(!(await documents(clerk,"drafts")).some(owns));
    assert.equal((await archived(clerk,"letters")).filter(owns).length,1);
    assert.equal(await run("(SELECT count(*)::int FROM contract_private.sales_forms WHERE contract_key=$1)",record),0);
    console.log("PASS queued book print, interrupted request, retry, register and viewer cleanup");
    const titles=new Map([[0,"نقل ملكية"],[12001,"نقل ملكية من زبون لآخر"],[12003,"نقل ملكية تجار"],[12004,"نقل ملكية نيم"],
      [4,"تخويل قيادة"],[12002,"استخدام"],[3,"التنازل"],[12005,"تنازل"],[184105,"تسوية"],[184103,"تعهد استلام مركبة"],
      [184104,"تعهد تسليم مركبة"],[184101,"فتح حساب"],[184102,"غلق حساب"]]);
    const supervisor=await staff("supervisor","management",main,"branch_manager");
    const checks=[];
    for(const [user,branch] of [[admin,main],[manager,main],[clerk,main],[supervisor,main],[outside,other]]){
      for(const [id,title] of titles){
        const ref=randomUUID(),transfer=title.startsWith("نقل ملكية");
        const model={standaloneBook:String(id),contractType:id===0?"cash":"installment"};
        const ticket=await run("public.contract_number($1,$2)",user,{company,record:ref,mode:"claim",branch:branch.name,document:model});
        const snapshot={...data,...model,number:ticket.number,numberBranch:branch.name,recordId:ref,bookTitle:title,pages:[id]};
        const request={record:ref,version:0,data:snapshot,config:transfer?{issuedOwnershipPages:[{id,name:title}]}:{},...projection(snapshot)};
        const receipt=await write(user,"draft",request);
        assert((await documents(user,"drafts")).some(r=>r.record===ref));
        const issued=await write(user,"issue",{...request,version:receipt.version});
        assert(issued.revision);
        checks.push({ref,branch,transfer,title});
      }
    }
    for(const [user,branch] of [[admin,null],[manager,main],[clerk,main],[peer,main],[supervisor,main],[outside,other],[agent,null]]){
      const list=await transfers(user);
      const letters=user===agent?[]:await archived(user,"letters");
      const drafts=user===agent?[]:await documents(user,"drafts");
      const contracts=user===agent?[]:await archived(user,"contracts");
      for(const test of checks){
        const visible=!branch||branch===test.branch;
        const match=r=>r.record===test.ref;
        assert.equal(list.filter(match).length,Number(visible&&test.transfer),test.title);
        assert.equal(letters.filter(match).length,Number(visible&&!test.transfer&&user!==agent),test.title);
        assert(!drafts.some(match)&&!contracts.some(match));
      }
    }
    for(const user of [sales,finance,hr,agent]){
      await assert.rejects(archived(user,"letters"),{code:"42501"});
      for(const id of titles.keys())await assert.rejects(claim(user,id),{code:"42501"});
    }
    console.log("PASS",checks.length,"book issues across two branches, agent, manager, admin, department and colleague access");
    const permissions=(action,p)=>run("public.branch_document_permissions($1,$2,$3)",admin,action,{branch:main.id,company,...p});
    const policy=await permissions("document_permissions_get",{});
    await permissions("document_permissions_save",{version:policy.version,rules:{"book:4":false,archive:false}});
    for(const user of [clerk,peer]){
      await assert.rejects(claim(user,4),{code:"42501"});
      assert(!(await archived(user,"letters")).some(owns));
      assert.equal((await transfers(user)).length,0);
    }
    await permissions("document_permissions_save",{employee:clerk,version:0,rules:{"book:4":true}});
    assert((await claim(clerk,4)).number);
    await assert.rejects(claim(peer,4),{code:"42501"});
    assert(!(await archived(clerk,"letters")).some(owns));
    assert.equal((await transfers(clerk)).length,0);
    assert.equal((await transfers(agent)).length,checks.filter(t=>t.transfer).length);
    assert((await archived(admin,"letters")).some(owns));
    console.log("PASS individual creation exception does not grant archive access");
    return;
  }
  const build=process.env.CONTRACT_TEST_BUILD||"dist";
  const seedJS=fs.readFileSync(build+"/assets/js/seed.js","utf8");
  const printBuild=require("node:crypto").createHash("sha256").update(seedJS).digest("hex");
  const {config}=JSON.parse(seedJS.slice("const ContractSeed=".length,seedJS.indexOf(";\nconst ContractAssets=")));
  delete config.fixed;
  // Simulate the published version of the extra templates used by this test.
  const fixtures=[];
  {
    const cfg=config;
    // Locally recreate the additional catalog entries, including a two-page
    // transfer whose only QR is on its second sheet.
    const node=(id,html)=>({id,type:"text",x:10,y:20,w:170,h:12,html,fontSize:18});
    const qr={id:"code",name:"باركود",binding:"documentQR",type:"image",x:10,y:44,w:35,h:35};
    for(const [id,name] of [[12001,"نقل ملكية من زبون لآخر"],[12003,"نقل ملكية تجار"],[12004,"نقل ملكية نيم"],[12005,"تنازل"]]){
      if(!cfg.letterTemplates.some(t=>t.id===id))cfg.letterTemplates.push({id,name,body:""});
      const scope="book:"+id,layout=cfg.design.documentLayouts[scope]||{pages:cfg.design.pages};
      const model={id,name,nodes:[node("customer","{{buyer}}")]};
      if(id===12001)model.qrRemoved=true;
      else if(id!==12005)model.nodes.push({...qr});
      layout.pages=[...layout.pages.filter(p=>![id,100000001].includes(p.id)),model];
      if(id===12001)layout.pages.push({id:100000001,sourcePage:0,addedFor:scope,name:"كتاب نقل الملكية",nodes:[node("vehicle","{{vin}}"),qr]});
      cfg.design.documentLayouts[scope]=layout;
      fixtures.push({id,name,scope,layout});
    }
  }
  await db.query("insert into contract_private.print_seeds(build,settings) values ($1,$2)", [printBuild,{config,hashes:{}}]);
  server=await serve(build,{staticHost:true});
  browser=await chromium.launch({channel:process.env.TEST_BROWSER_CHANNEL||undefined,
    args:["--disable-background-networking","--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"]});
  const page=await browser.newPage({serviceWorkers:"block",viewport:{width:1440,height:900}});
  page.setDefaultTimeout(16000);
  page.on("pageerror",e=>errors.push(e.message));
  await page.route("**/*",async r=>{
   const req=r.request(),url=new URL(req.url());
   if(req.method()==="GET"&&url.href.startsWith(server.url))return r.continue();
   if(req.method()==="GET"||!["/functions/v1/contract-access","/api/contract-access"].includes(url.pathname))return r.abort();
   if(req.method()==="OPTIONS")return r.fulfill({status:204,headers:{"access-control-allow-origin":"*","access-control-allow-headers":"*"}});
   const p=req.postDataJSON();
   try{
    let result;
    switch(p.action){
     case "login": result={account:await session(clerk),access_token:"fixture",refresh_token:"fixture",expires_at:Date.now()/1000+3600};break;
     case "session":result=await session(clerk);break;
     case "number":result=await run("public.contract_number($1,$2)",clerk,p);break;
     case "document_page":result=await run("public.workspace_documents($1,$2)",clerk,p);break;
     case "ownership_list":case "ownership_open":case "archive_edit_check":
       result=await run("public.workspace_tools($1,$2,$3)",clerk,p.action,p);break;
     case "qr_issue":result=await run("public.document_qr($1,'issue',$2)",clerk,p);break;
     case "issue":{
       const d=p.data;assert.notEqual(d.standaloneBook,"");
       Object.assign(p,projection(d));
     }
     // fall through
     case "draft":case "read":case "list":
       result=await run("public.contract_archive($1,$2,$3)",clerk,p.action,p);break;
     case "file":return r.fulfill({status:404,json:{}});
     case "form_brand_preference":result=true;break;
     case "layouts":result=await portal(clerk,p.action,p);assert.equal(result.printAvailable,true);break;
     case "layout_revision":result=await portal(clerk,p.action,p);break;
     case "agent_directory":case "form_sellers":case "alerts":case "forms_list":case "template_catalog":result=[];break;
     case "paper_fields":case "diagnostic_report":result={};break;
     default:throw Error("Unexpected request "+p.action);
    }
    await r.fulfill({json:result,headers:{"access-control-allow-origin":"*"}});
   }catch(e){
     const error=p.action+" "+e.message+" "+(e.where||"").slice(0,240);
     errors.push(error);console.error(error);await r.fulfill({status:403,json:{error}}).catch(()=>{});
   }
  });
  await page.goto(server.url);
  await page.locator("[name=username]").fill("writer");await page.locator("[name=password]").fill("fixture");
  await page.getByRole("button",{name:"تسجيل الدخول",exact:true}).click();
  await page.waitForFunction(()=>typeof startReady!=="undefined"&&startReady&&SalesForms.listing);
  const books=await page.evaluate(async fixtures=>{
    await SharedDefaults.ready();
    for(const {id,name,scope,layout} of fixtures){
      if(!cfg.letterTemplates.some(t=>t.id===id))cfg.letterTemplates.push({id,name,body:""});
      cfg.design.documentLayouts[scope]=layout;
    }
    Feedback.ask=async()=>true;
    Feedback.notice=ContractFiles.outputError=async value=>{throw Error(value.message||value);};
    window.print=()=>{window.dispatchEvent(new Event("beforeprint"));window.dispatchEvent(new Event("afterprint"));};
    // The legacy SQL fixture has no bank archive. The Cloudflare browser suite
    // exercises both nomination pages and the handover in the actual bank register.
    return BookModels.available().filter(t=>!BankTerms.isKey(t.id)).map(t=>({id:t.id,name:t.name,transfer:BookModels.transfer(t)}));
  },fixtures);
  console.log("Available",books.map(b=>b.id+" "+b.name).join(", "));
  const issued=[],pending=[];
  for(const book of books){
    const {id,name,transfer}=book;
    const data=await page.evaluate(async id=>{
      await SalesForms.launchDocument("اختبار",active=>Workbench.start(id,active,"الدورة"));
      Object.assign(d,{buyer:"عميل تجريبي "+id,externalBuyer:"تاجر تجريبي",vin:"TEST000"+String(id).padStart(10,"0"),plate:"11A12345",car:"شانجان",color:"أبيض",model:"2026",buyerPhone:"07700000000"});
      if(BookModels.isSettlement(d))Object.assign(d,{total:"4000000",payment:"1000000",count:"4",bookValues:{...d.bookValues,settlementMode:"installments"}});
      render();saveDraft();await Services.flush();
      return {record:d.recordId,pages:App.displayPages.map(p=>p.id),title:d.bookTitle};
    },id);
    const rec=data.record,isRow=r=>r.record===rec;
    assert.equal(data.title,name);
    if(id===12001)assert.deepEqual(data.pages,[12001,100000001]);
    if(id===184105)assert.deepEqual(data.pages,[184105,-1]);
    const list=await documents(clerk,"drafts");
    assert(list.some(isRow),"Saved draft "+name);
    assert(!(await documents(peer,"drafts")).some(isRow));
    assert(!(await documents(outside,"drafts")).some(isRow));
    assert((await documents(manager,"drafts")).some(r=>isRow(r)&&r.foreignDraft));
    assert(!(await archived(clerk,"letters")).some(isRow));
    if((await transfers(agent)).some(isRow))pending.push(id);
    await page.evaluate(async()=>{await prepareDocumentOutput(false);});
    await page.waitForFunction(()=>!!d.rewriteRevision&&!Services.printPending);
    assert.equal(await page.locator("#printResultDialog").count(),0);
    await page.evaluate(()=>Services.flush());
    assert.equal((await documents(clerk,"drafts")).filter(isRow).length,0,"draft persisted after print "+name);
    assert.equal((await archived(clerk,"contracts")).filter(isRow).length,0,name);
    for(const who of [clerk,peer,manager,admin,outside]){
      const count=Number(who!==outside);
      assert.equal((await archived(who,"letters")).filter(isRow).length,transfer?0:count,"letters "+name);
      assert.equal((await transfers(who)).filter(isRow).length,transfer?count:0,"transfers "+name);
    }
    const forAgent=(await transfers(agent)).filter(isRow);
    assert.equal(forAgent.length,transfer?1:0,"agent "+name);
    if(transfer){
      const t=forAgent[0];
      assert(t.standalone&&t.revision_id&&!t.can_change);
      const packet=await run("public.workspace_tools($1,'ownership_open',$2)",agent,{company:t.company,id:t.unit_id});
      assert.deepEqual(packet.pages.map(p=>p.id),data.pages,"agent pages "+name);
    }
    const result=await page.evaluate(async record=>{
      const full=await Cloud.getDocument(record,"printed");
      if(!full)throw Error("Not found");
      await Cloud.materialize(full);
      const printable=await ArchiveOutput.readyPapers(full,false,true,"simplex");
      const duplex=await ArchiveOutput.readyPapers(full,false,true,"duplex");
      return {pages:[...printable.children].map(p=>Number(p.dataset.page)),title:full.data.bookTitle,
        duplex:[...duplex.children].map(p=>p.dataset.blank?null:Number(p.dataset.page))};
    },rec);
    assert.equal(result.title,name);
    assert.deepEqual(result.pages,data.pages,"archive reprint "+name);
    assert.deepEqual(result.duplex,id===184105?data.pages:data.pages.flatMap(id=>[id,null]),"duplex archive reprint "+name);
    if(id===0||id===12002){
      const changed=await page.evaluate(async next=>{
        if(!d.rewriteRevision)throw Error("Issued book not in archive edit mode");
        Workbench.switchBook(next);await Services.flush();
        return d.standaloneBook;
      },id===0?12003:4);
      assert.equal(changed,id===0?"12003":"4");
      assert(!(await documents(clerk,"drafts")).some(isRow),"Modified printed book returned to drafts");
    }
    issued.push(rec);
    console.log("PASS",id,name,transfer?"ownership":"letters","pages",data.pages.join(","));
  }
  assert.equal(new Set(books.map(t=>t.id)).size,13);
  // Print via the drafts register, auto-archive, then print again
  // from the same preview. A reprint must not try to publish a sales form.
  const draftId=await page.evaluate(async()=>{
    const print=ArchiveOutput.printFile;
    ArchiveOutput.printFile=function(){
      const printer=this.printFrame.contentWindow;
      printer.print=()=>printer.dispatchEvent(new Event("afterprint"));
      return print.call(this);
    };
    await SalesForms.launchDocument("اختبار",active=>Workbench.start(4,active,"الدورة"));
    Object.assign(d,{buyer:"مسودة تجريبية",vin:"DRAFT000009999999",car:"شانجان",model:"2026",plate:"11A12345"});
    render();saveDraft();await Services.flush();
    const record=d.recordId;
    await SalesForms.open("drafts");
    const row=SalesForms.displayedRows.find(r=>r.entry.data.recordId===record);
    if(!row)throw Error("Draft was not in the register");
    await SalesForms.documentOutput([row],"print");
    return record;
  });
  await page.waitForFunction(id=>!Services.printPending&&Services.library.entries.some(e=>e.kind==="printed"&&e.data.recordId===id),draftId);
  const sameDraft=row=>row.record===draftId;
  assert(!(await documents(clerk,"drafts")).some(sameDraft));
  assert.equal((await archived(clerk,"letters")).filter(sameDraft).length,1);
  assert.deepEqual(await page.evaluate(record=>({
    visible:SalesForms.displayedRows.some(row=>row.entry.data.recordId===record),
    cached:Services.library.entries.some(e=>e.data.recordId===record&&e.kind==="draft"),
    jobs:ArchiveOutput.printJobs.length,kind:ArchiveOutput.rows[0].kind
  }),draftId),{visible:false,cached:false,jobs:0,kind:"printed"});
  await page.locator("#viewPrint").click();
  assert.equal(await page.locator("#printResultDialog").isVisible(),false);
  await page.locator("#viewClose").click();
  assert.equal((await archived(clerk,"letters")).filter(sameDraft).length,1);
  console.log("PASS draft register auto-archive / reprint");
  for(const who of [agent,hr,sales,finance]){
    await assert.rejects(archived(who,"letters"),{code:"42501"});
    await assert.rejects(documents(who,"drafts"),{code:"42501"});
    if(who!==agent)await assert.rejects(transfers(who),{code:"42501"});
    for(const book of books)await assert.rejects(run("public.contract_number($1,$2)",who,
      {company,branch:main.name,record:randomUUID(),mode:"claim",document:{standaloneBook:String(book.id)}}),{code:"42501"});
  }
  assert.deepEqual(errors,[]);
  assert.deepEqual(pending,[],"Agents saw a draft before it was printed");
  console.log("PASS all role and branch checks",issued.length);
 }finally{await browser?.close();await server?.close();await db.close();}
})().catch(e=>{console.error(e.stack,e.where||"");process.exitCode=1;});
