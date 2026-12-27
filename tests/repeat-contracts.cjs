// Isolated migrated database and a hosted browser using dummy staff, contracts and a PDF.
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const {randomUUID,createHash}=require("node:crypto");
const {PGlite}=require("@electric-sql/pglite"),{chromium}=require("playwright");
const {PDFDocument}=require("../vendor/pdf-lib-1.17.1.min.js"),serve=require("./server.cjs");

// An authenticated browser backed by the same migrated, temporary database.
const agency = async (page,reg) => {
  const open=async()=>{
    await page.locator(".bk-rail").getByRole("button",{name:"الوكالات",exact:true}).click();
    await reg.locator(".agency-bar").waitFor();
  };
  await open();
  const dialog=page.locator(".agency-dialog[open]").last();
  const btn=title=>page.getByRole("button",{name:title,exact:true});
  const branch=reg.locator('#workspaceHeader select[aria-label="الفرع"]');
  const add=async(name,vin,received,owner="الدورة")=>{
    await branch.selectOption(owner);
    await btn("+ وكالة").click();
    assert.equal(await dialog.locator('[name="branchLabel"]').inputValue(),owner);
    await dialog.locator('[name="name"]').fill(name);
    await dialog.locator('[name="vin"]').fill(vin);
    await dialog.locator('[name="plate"]').fill("11A12345");
    await dialog.getByRole("button",{name:"ملاحظة يدوية",exact:true}).click();
    await dialog.locator('[name="memo"]').fill("وكالة تجريبية");
    if(received)await dialog.locator('[name="received"]').check();
    await btn("حفظ").click();
    await reg.locator(".agency-item").filter({hasText:name}).waitFor();
  };
  await add("عميل أول","LS5A2DKE7TA123456",true);
  await add("عميل ثان","LS5A2DKE7VA123457",false);
  await add("علي حمزة عبد الله","LS5A2DKE7RA123458",true,"البياع");
  await branch.selectOption("");
  assert.equal(await branch.inputValue(),"");
  await branch.selectOption("البياع");
  assert.equal(await reg.locator(".agency-item").count(),1);
  assert.equal(await reg.locator(".agency-item .agency-branch").textContent(),"البياع");
  await branch.selectOption("");
  const search=reg.locator("#workspaceHeader .register-search input");
  for(const term of ["حمزه","عليحمزة","حَمْـزَه  عَبْدالله","عبد    الله","البيـاع"]){
    await search.fill(term);
    assert.equal(await reg.locator(".agency-item").count(),1,term);
    const buyer=reg.locator(".agency-item .agency-name");
    assert(await buyer.isVisible());
    assert.equal(await buyer.evaluate(el=>el.firstChild.textContent),"علي حمزة عبد الله",term);
  }
  await search.fill("١٢٣٤٥٧");assert.equal(await reg.locator(".agency-item").count(),1);
  await search.fill("");
  await btn("إصدار طلب وكالات").click();
  assert.equal(await dialog.locator('input:checked').count(),2);
  await btn("معاينة الطلب (2)").click();
  const frame=page.frameLocator(".agency-preview iframe");
  await frame.locator("tbody tr").first().waitFor();
  assert.equal(await frame.locator("tbody tr.agency-row").count(),2);
  assert.deepEqual((await frame.locator("tbody td:nth-child(3)").allTextContents()).sort(),["الدورة","البياع"].sort());
  assert.equal(await frame.locator("thead th").nth(2).textContent(),"الفرع");
  const print=btn("طباعة الطلب");
  await page.waitForFunction(()=>!document.querySelector(".agency-preview footer button")?.disabled);
  if(process.env.AGENCY_PREVIEW)await page.screenshot({path:"work/agency-sheet.png",animations:"disabled"});
  await frame.locator("body").evaluate(el=>el.ownerDocument.defaultView.print=()=>{});
  await print.click();await btn("لم تتم الطباعة").click();
  await btn("إصدار طلب وكالات").click();await btn("معاينة الطلب (2)").click();
  await frame.locator("body").evaluate(el=>el.ownerDocument.defaultView.print=()=>{});
  await print.click();await btn("تمت الطباعة").click();
  await btn("تعديل الطلب").waitFor();
  await reg.locator(".agency-item").filter({hasText:"عميل ثان"}).getByRole("checkbox").check();
  await reg.locator(".agency-include input:checked").nth(2).waitFor();
  await branch.selectOption("الدورة");
  await btn("تعديل الطلب").click();
  assert.equal(await dialog.locator("input:checked").count(),2);
  await dialog.locator('input:not(:checked)').check();
  await btn("معاينة الطلب (3)").click();await frame.locator("tbody tr").nth(2).waitFor();
  await frame.locator("body").evaluate(el=>el.ownerDocument.defaultView.print=()=>{});
  await btn("طباعة واستبدال").click();await btn("تمت الطباعة").click();
  await reg.locator(".agency-group").filter({hasText:"تعديل 1"}).waitFor();
  await branch.selectOption("");
  assert.equal(await reg.locator(".agency-item").count(),3);
  assert(await reg.locator(".agency-bar").evaluate(bar=>{
    const y=el=>el.getBoundingClientRect().top+el.getBoundingClientRect().height/2;
    return [...bar.querySelectorAll("button, input, select")].every(el=>Math.abs(y(el)-y(bar.firstElementChild))<3);
  }));
  if(process.env.AGENCY_PREVIEW)await page.screenshot({path:"work/agency-desktop.png",animations:"disabled"});
  await page.setViewportSize({width:390,height:844});
  if(process.env.AGENCY_PREVIEW)await page.screenshot({path:"work/agency-phone.png"});
  assert(await reg.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await page.setViewportSize({width:1280,height:720});
  await page.evaluate(()=>SalesForms.visit("archive","contracts"));
  console.log("PASS unified agency archive, branch filter and column, mixed-branch print, cancel, confirm, same-number correction, mobile");
};
(async()=>{
 const db=new PGlite(),company="bakheet",branch="الدورة",admin=randomUUID(),staff=randomUUID(),peer=randomUUID(),other=randomUUID(),manager=randomUUID(),seller=randomUUID();
 let browser,server;
 try{
  await db.exec(fs.readFileSync("tests/hosted-bootstrap.sql","utf8"));
  for(const name of fs.readdirSync("supabase/migrations").sort())await db.exec(fs.readFileSync(path.join("supabase/migrations",name),"utf8"));
  for(const actor of [admin,staff,peer,other,manager,seller])await db.query("insert into auth.users(id,email) values($1,$2)",[actor,actor+"@dummy.invalid"]);
  await db.exec("insert into contract_private.initial_access(singleton,digest,companies,expires_at) values(true,encode(sha256(convert_to('fixture','UTF8')),'hex'),ARRAY['bakheet'],now()+interval '1 minute')");
  const rpc=(name,actor,action,p)=>db.transaction(async tx=>{
    await tx.exec("set local role service_role");
    return (await tx.query("select public."+name+"($1,$2,$3) as v",[actor,action,p])).rows[0].v;
  });
  await rpc("contract_portal",null,"bootstrap",{target:admin,secret:"fixture"});
  const branches=(await db.query("select b.id,b.name from app.branches b join app.companies c on c.id=b.company_id where c.code=$1",[company])).rows;
  for(const [actor,name] of [[staff,"clerk"],[peer,"colleague"],[other,"outside"],[manager,"manager"],[seller,"seller"]]){
    const b=branches.find(b=>actor===other?b.name!==branch:b.name===branch);
    const role=actor===manager?"branch_manager":"employee";
    await rpc("contract_staff_assignment",admin,"create",{company,target:actor,username:name,name:"موظف تجريبي",department:actor===seller?"sales":"contracts",role,active:true,branchRoles:{[b.id]:role}});
  }
  const id=randomUUID(),date=new Date().toISOString().slice(0,10),data={contractType:"cash",formSellerId:seller,buyer:"مشتري تجريبي",buyerId:"111",vin:"DEMO123",car:"مركبة تجريبية",total:"500",cashReceived:"500",contractDate:date,notes:"ملاحظات الاستمارة"};
  const form={company,branch,id,data},sale=(a,p)=>rpc("sales_forms",admin,a,{...form,...p});
  const saved=await sale("form_save",{version:0}),published=await sale("form_publish",saved);
  const approved=await sale("form_approve",{version:published.version,approval_note:"تم التدقيق"});
  const {record}=await sale("form_convert",{version:approved.version});
  const entry=async key=>(await db.query("select draft,version::int from contract_private.workspace_records where client_key=$1",[key])).rows[0];
  const original=await entry(record),printed={...original.draft,notes:"ملاحظات النسخة المطبوعة",verificationCodes:{"1":{id:randomUUID()}},pendingQr:[{id:randomUUID()}]};
  const finance={mode:"cash",total:500,deposit:500,depositDate:date,count:0,payment:0,interval:1,earlyCount:0,earlyPayment:0,split:false,rows:[{kind:"initial",amount:500,label:"واصل",date}]};
  const issue=(actor,key,fields,version)=>rpc("contract_archive",actor,"issue",{company,record:key,version,data:fields,config:{},finance:{...finance,total:Number(fields.total)}});
  const {revision}=await issue(admin,record,printed,original.version);
  const pdf=await PDFDocument.create();pdf.addPage();const bytes=Buffer.from(await pdf.save());
  const file={company,record,revision,purpose:"signed_pdf",request:randomUUID(),size:bytes.length,hash:createHash("sha256").update(bytes).digest("hex")};
  const {path:signedPath}=await rpc("contract_archive",admin,"reserve_file",file);
  await rpc("contract_archive",admin,"publish_file",file);
  const repeat=(actor,action,p={})=>rpc("repeat_contract",actor,action,{company,id,...p});
  const source={record,revision,request:randomUUID()};
  await assert.rejects(repeat(other,"repeat_create",source),{code:"42501"});
  await assert.rejects(repeat(staff,"repeat_create",{...source,revision:randomUUID()}),{code:"42501"});
  const child=await repeat(staff,"repeat_create",source);
  assert.equal(await repeat(staff,"repeat_create",source),child);
  const draft=await entry(child);
  await assert.rejects(db.query("update contract_private.reservations set branch_id=$1 where client_key=$2",[branches.find(b=>b.name!==branch).id,child]),{code:"42501"});
  assert.notEqual(draft.draft.number,printed.number);assert.equal(draft.draft.notes,printed.notes);
  for(const key of ["signedFile","pendingQr","verificationCodes"])assert.equal(draft.draft[key],undefined);
  const verify=async(actor,key,label,fields)=>(await db.query("select public.contract_number($1,$2) as v",[actor,{company,branch,record:key,label,mode:"verify",deal:fields}])).rows[0].v;
  const check=async fields=>(await verify(staff,child,draft.draft.number,fields)).number===draft.draft.number;
  await assert.rejects(verify(staff,child,draft.draft.number),{code:"P4031"});
  assert.equal(await check({...draft.draft,vin:"demo123",total:"٥٠٠"}),true);
  for(const change of [{buyer:"اسم آخر"},{buyerId:"222"},{vin:"OTHER"},{total:"600"}]){
    assert.equal(await check({...draft.draft,...change}),false);
    await assert.rejects(issue(staff,child,{...draft.draft,...change,repeatFormId:""},draft.version),{code:"P4031"});
  }
  const rows=await repeat(admin,"repeat_list"),pending=rows.find(r=>r.record===child).pending;
  assert.equal(pending.price,"600");
  assert.equal((await repeat(staff,"repeat_list")).find(r=>r.record===child).pending,null);
  await assert.rejects(repeat(other,"repeat_list"),{code:"42501"});
  await assert.rejects(repeat(staff,"repeat_approve",{record:child,terms:pending}),{code:"42501"});
  await assert.rejects(repeat(admin,"repeat_approve",{record:child,terms:{...pending,price:"501"}}),{code:"PT409"});
  assert.equal(await repeat(manager,"repeat_approve",{record:child,terms:pending}),true);
  await assert.rejects(issue(staff,child,{...draft.draft,total:"601"},draft.version),{code:"P4031"});
  const revised={...draft.draft,total:"600"};
  assert.equal(await check(revised),true);
  const issued=await issue(staff,child,revised,draft.version);
  assert.notEqual(issued.revision,revision);
  const independent=await repeat(staff,"repeat_create",{record:child,revision:issued.revision,request:randomUUID()});
  const again=await entry(independent);assert.equal(again.draft.total,"600");
  await issue(staff,independent,again.draft,again.version);
  const unchanged=await repeat(staff,"repeat_create",{...source,request:randomUUID()});
  const normal=await entry(unchanged),first=await issue(staff,unchanged,normal.draft,normal.version);
  assert.equal((await verify(peer,unchanged,normal.draft.number,normal.draft)).number,normal.draft.number);
  await assert.rejects(verify(other,unchanged,normal.draft.number,normal.draft),{code:"42501"});
  const correction=await issue(peer,unchanged,{...normal.draft,notes:"تصحيح من موظف آخر"},first.version);
  assert.notEqual(correction.revision,first.revision);
  assert.equal(await rpc("contract_archive",admin,"download",file),signedPath);
  assert.deepEqual((await db.query("select contract_private.revision_data(rv) as custom_fields from app.revisions rv where id=$1",[revision])).rows[0].custom_fields,printed);
  console.log("PASS numbered copies, printed fields, signed original, retry, unchanged issue, term changes, manager approval, private and branch access");

  server=await serve(path.resolve(process.argv[2]||"work/repeat-contract-hosted"),{staticHost:true});
  browser=await chromium.launch({channel:"msedge"});const page=await browser.newPage({serviceWorkers:"block"}),errors=[];
  page.setDefaultTimeout(12000);page.on("pageerror",e=>errors.push(e.message));
  const profile={...await rpc("contract_portal",admin,"session",{}),formsWorkspace:true,documentPages:true};
  await page.route("**/functions/v1/contract-access",async route=>{
    const p=route.request().postDataJSON();
    try{
      if(p.action==="file")return route.fulfill({body:bytes,contentType:"application/pdf"});
      const fixtures={login:{access_token:"dummy",refresh_token:"dummy",expires_at:Date.now()/1000+3600,account:profile},session:profile,layout_revision:"0",layouts:{revision:"0",layouts:{}},paper_fields:{},agent_directory:[],alerts:[],form_sellers:[]};
      let result;
      if(Object.hasOwn(fixtures,p.action))result=fixtures[p.action];
      else if(p.action.startsWith("agency_"))result=await rpc("agency_register",admin,p.action,p);
      else if(p.action==="archive_edit_check")result=await rpc("workspace_tools",admin,p.action,p);
      else if(p.action==="document_page")result=(await db.query("select public.workspace_documents($1,$2) as v",[admin,p])).rows[0].v;
      else if(p.action==="diagnostic_report")result=await rpc("workspace_diagnostics",admin,p.action,p);
      else if(p.action==="number"){
        result=(await db.query("select public.contract_number($1,$2) as v",[admin,p])).rows[0].v;
        if(result.code==="repeat_pending")return route.fulfill({status:409,json:{error:"أُرسلت بيانات الصفقة الجديدة للاعتماد."}});
      }
      else result=await rpc(p.action.startsWith("repeat_")?"repeat_contract":p.action.startsWith("form")?"sales_forms":"contract_archive",admin,p.action,p);
      await route.fulfill({json:result});
    }catch(e){errors.push(p.action+" "+e.message);await route.fulfill({status:400,json:{error:e.message}});}
  });
  await page.goto(server.url);
  await page.locator("[name=username]").fill("admin");await page.locator("[name=password]").fill("dummy");
  await page.getByRole("button",{name:"تسجيل الدخول",exact:true}).click();
  await page.waitForFunction(()=>typeof SalesForms!=="undefined"&&SalesForms.listing);
  const reg=page.locator("#salesWorkspace");
  await agency(page,reg);
  const originalRow=reg.getByRole("row").filter({has:page.locator(".register-detail").getByText(printed.number,{exact:true})});
  await originalRow.getByRole("button",{name:data.buyer,exact:true}).click();
  await page.locator("#archiveViewer iframe").waitFor();
  await page.locator("#viewClose").click();
  await originalRow.getByRole("button",{name:"إجراءات "+data.buyer,exact:true}).click();
  await originalRow.getByRole("button",{name:"تعديل",exact:true}).click();
  await page.evaluate(()=>{window.fixturePrepare=prepareDocumentOutput;prepareDocumentOutput=async()=>{window.newNumberPrinted=true;};});
  await page.locator("#printShortcut").click();
  await page.locator("#archiveRewriteActions").getByRole("button",{name:"طباعة بعدد جديد"}).click();
  await page.waitForFunction(key=>d.repeatFormId===key&&!Services.home&&window.newNumberPrinted,id);
  const firstKey=await page.evaluate(()=>{prepareDocumentOutput=window.fixturePrepare;return d.recordId;});
  assert.equal(await page.evaluate(()=>d.notes),printed.notes);
  await page.evaluate(()=>SalesForms.open("forms"));
  await reg.getByRole("button",{name:data.buyer,exact:true}).click();
  const repeatButton=reg.locator("#workspaceHeader").getByRole("button",{name:"إعادة كتابة عقد",exact:true});
  const viewport=page.viewportSize();
  for(const size of [viewport,{width:390,height:844}]){
    await page.setViewportSize(size);
    assert(await repeatButton.evaluate(el=>{
      const range=document.createRange();range.selectNodeContents(el);
      const text=range.getBoundingClientRect(),box=el.getBoundingClientRect();
      return text.width>0&&text.width<=box.width&&box.width-text.width<=28&&box.left>=0&&box.right<=innerWidth;
    }));
  }
  await page.setViewportSize(viewport);await repeatButton.click();
  const dialog=reg.getByRole("dialog");
  await dialog.getByText("عقد "+printed.number,{exact:true}).waitFor();
  await dialog.locator("section").filter({has:page.getByText("عقد "+printed.number,{exact:true})}).getByRole("button",{name:"إعادة كتابة عقد",exact:true}).click();
  await page.waitForFunction(key=>d.repeatFormId&&d.recordId!==key&&SalesForms.panel.hidden,firstKey);
  const currentNumber=await page.evaluate(()=>d.number);
  const verifyInEditor=()=>page.evaluate(async()=>{try{await BranchNumbers.verify(d);return "allowed";}catch(e){return e.message;}});
  assert.equal(await verifyInEditor(),"allowed");
  await page.evaluate(async()=>{d.total="650";Services.saveCurrent(d);await Services.flush();});
  assert.match(await verifyInEditor(),/للاعتماد/);
  await page.evaluate(()=>SalesForms.open("forms"));await reg.getByRole("button",{name:data.buyer,exact:true}).click();
  await repeatButton.click();
  const pendingRow=dialog.locator("section").filter({has:page.getByText("مسودة "+currentNumber,{exact:true})});
  await pendingRow.getByText(/650 د.ع/).waitFor();
  await pendingRow.getByRole("button",{name:"اعتماد هذه البيانات"}).click();await page.locator("#feedbackAccept").click();
  await pendingRow.getByRole("button",{name:"اعتماد هذه البيانات"}).waitFor({state:"detached"});
  await pendingRow.getByRole("button",{name:"فتح",exact:true}).click();
  await page.waitForFunction(n=>SalesForms.panel.hidden&&d.number===n,currentNumber);
  assert.equal(await page.evaluate(()=>d.total),"650");assert.equal(await verifyInEditor(),"allowed");
  const edited=await page.evaluate(()=>({...d}));
  await sale("form_reject",{version:(await sale("form_read",{})).version,note:"مراجعة تجريبية"});
  await assert.rejects(repeat(admin,"repeat_create",{...source,request:randomUUID()}),{code:"42501"});
  await assert.rejects(verify(admin,edited.recordId,edited.number,edited),{code:"P4033"});
  assert.equal(await rpc("contract_archive",admin,"download",file),signedPath);
  assert.deepEqual(errors,[]);
  console.log("PASS both entry points, saved edits, pre-print check, exact manager review and reopening in Edge");
 }finally{await browser?.close();await server?.close();await db.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
