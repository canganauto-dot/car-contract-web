// Run against a hosted build. All network responses are local fixtures.
const assert=require("node:assert/strict"),path=require("node:path"),fs=require("node:fs");
const {chromium,devices}=require("playwright"),serve=require("./server.cjs");
const {PDFDocument}=require("../vendor/pdf-lib-1.17.1.min.js");
(async()=>{
 const server=await serve(process.env.CONTRACT_TEST_BUILD || path.resolve(__dirname,"../work/forms-hosted")),browser=await chromium.launch({channel:process.env.TEST_BROWSER_CHANNEL||"msedge"});
 try{
  const ctx=await browser.newContext({acceptDownloads:true}),forms=new Map(),errors=[];
  let dept="sales",version=0,contractDraft,brandPriority="imad";
  const photos=new Map();
  const held=new Map(), numbers=new Map(), issuedLetters=new Map(), qrRequests=[], scans=[];
  const removalAttempts=[], conflictAttempts=[];
  let staleForm, staleContract;
  const hold=action=>{
    let release;
    const wait=new Promise(resolve=>release=resolve);
    held.set(action,wait);return release;
  };
  const issued=new Date().toISOString();
  const archived={record:"printed-demo",revision:"revision-demo",signed:true,changed:issued,issuedAt:issued,version:1,
    printed:{companyId:"bakheet",recordId:"printed-demo",number:"T-100",buyer:"عقد تجريبي مطبوع",vin:"TESTCAR1XAB123456",car:"شانجان",contractType:"cash",numberBranch:"الدورة"}};
  const ownership={id:"00000000-0000-4000-8000-000000000001",record:"printed-demo",company:"bakheet",branch:"الدورة",issued_at:issued,approved:true,can_change:true,editable:false,revision:1,fields:[{key:"buyer",label:"المشتري",value:"مشتري النقل"},{key:"vin",label:"الشاصي",value:"TEST-TRANSFER"}]};
  const sample=await PDFDocument.create();sample.addPage();const signedPdf=Buffer.from(await sample.save());
  let storedPdf=signedPdf,needsPassword=true,scheduled;
  let failRead=false,denyDrafts=false,clerk=false;
  const permissionProfiles=new Map();
  const account=()=>({formsWorkspace:true,passwordRotation:true,formBrandPriority:brandPriority,name:"موظف",userId:dept,companies:[{id:"bakheet",sharedBrand:true,name:"لؤلؤة البخيت",role:dept==="contracts"&&!clerk?"administrator":"employee",department:dept,canTransfer:false,branches:dept==="contracts"&&!clerk?[{name:"البياع",id:"by"},{name:"الدورة",id:"b"}]:[{name:"الدورة",id:"b"}],branchRoles:{b:"employee"}},...(["contracts","sales"].includes(dept)?[{id:"imad",sharedBrand:true,name:"عماد الأرض",role:clerk?"employee":"administrator",department:"contracts",branches:[{name:"الدورة",id:"i"}],branchRoles:{}}]:[])]});
  const contractAccess=async route=>{
   const p=route.request().postDataJSON();let data;
   const rejectRead=p.action==="read"&&failRead;
   if(rejectRead)failRead=false;
   if(held.has(p.action)){const wait=held.get(p.action);held.delete(p.action);await wait;}
   if((p.action==="form_save"&&staleForm&&p.id===staleForm)||
      (p.action==="draft"&&staleContract&&p.record===staleContract)){
     conflictAttempts.push(p.action);
     return route.fulfill({status:409,json:{error:"تغيّرت نسخة المستند."}});
   }
   if(denyDrafts&&p.action==="list")return route.fulfill({status:403,json:{error:"غير مخول"}});
   if(p.action==="login"&&needsPassword)data={passwordChangeRequired:true};
   else if(p.action==="rotate_password"){
     assert.equal(p.password,"fixture");assert.equal(p.newPassword,"حساب٢٠٢٦جديد");needsPassword=false;data={changed:true};
   }
   else if(p.action==="login")data={access_token:"a",refresh_token:"r",expires_at:Date.now()/1000+3000,account:account()};
   else if(p.action==="password_status")data={dueAt:null,passwordClock:Date.now()};
   else if(p.action==="members")data=["one","two"].map(id=>({id,name:"موظف "+id,email:id,username:id,active:true,role:"employee",department:"contracts",branchIds:["b"]}));
   else if(["document_permissions_get","document_permissions_save"].includes(p.action)){
     const key=p.branch+"/"+(p.employee||""),current=permissionProfiles.get(key)||{rules:{},version:0};
     if(p.action==="document_permissions_save"){
       assert.equal(current.version,p.version);
       permissionProfiles.set(key,{rules:p.rules,version:p.version+1});
     }
     data={...(permissionProfiles.get(key)||current),defaults:permissionProfiles.get(p.branch+"/")?.rules||{}};
   }
   else if(p.action==="pending")data=[];
   else if(p.action==="schedule_passwords"){scheduled=p.targets;data={count:scheduled.length};}
   else if(p.action==="layout_revision")data="0";
   else if(p.action==="diagnostic_report")data=true;
   else if(p.action==="paper_fields")data={};
   else if(p.action==="form_brand_preference"){if(p.preferred)brandPriority=p.preferred;data=brandPriority;}
   else if(p.action==="form_sellers")data=[{id:"seller-example",name:"بائع تجريبي"},{id:"seller-original",name:"البائع الأول"}];
   else if(["alerts","alerts_seen","agent_directory","template_catalog"].includes(p.action))data=[];
   else if(p.action==="session")data=account();
   else if(p.action==="forms_list"){
     const available=[...forms.values()].filter(f=>!["finance","hr"].includes(dept)||f.published);
     const start=p.cursor?available.findIndex(f=>f.id===p.cursor)+1:0;
     data=available.slice(start,start+100).map(f=>({...f,buyer:f.data.buyer,author_name:f.author_name||"موظف"}));
   }
   else if(p.editorRecord&&["form_read","form_publish"].includes(p.action)){
     const row=forms.get(p.editorRecord);
     if(p.action==="form_read")data={available:true,version:row?.version||0,published:!!row?.published};
     else{
       assert.equal(p.version,row?.version||0);
       const saved={id:p.editorRecord,data:p.data,version:p.version+1,published:issued,approved:null,branch:"الدورة"};
       forms.set(p.editorRecord,saved);data={available:true,published:true,version:saved.version};
     }
   }
   else if(p.action==="form_photo"){
     const row=forms.get(p.id)||[...forms.values()].find(f=>f.linked&&f.data.formPhotos?.length);
     data=p.photo?photos.get(row.id)?.[p.photo]:row.data.formPhotos||[];assert(data);
   }
   else if(p.action==="form_save"||p.action==="form_publish"){photos.set(p.id,{...photos.get(p.id),...p.photoData});const row=forms.get(p.id)||{id:p.id,branch:p.branch,version:0};assert.equal(row.version,p.version);Object.assign(row,{branch:p.branch||row.branch,data:p.data,version:row.version+1,changed:new Date().toISOString()});if(p.action==="form_publish")row.published=row.changed;forms.set(p.id,row);version=row.version;data={version};}
   else if(p.action==="form_read"){
     const row=forms.get(p.id);data={...row,can_edit_own:dept==="sales"&&row?.published&&!row?.linked};
   }else if(p.action==="form_correct"){
     const row=forms.get(p.id);assert.equal(dept,"sales");assert.equal(p.version,row.version);
     row.data=p.data;row.version++;row.approved=null;data={version:row.version};
   }
   else if(p.action==="form_remove_published"){
     const f=forms.get(p.id);assert.equal(dept,"sales");assert(f?.published&&f.mine===true);assert.equal(p.version,f.version);
     data={version:f.version+1};forms.delete(p.id);
   }
   else if(p.action==="form_approve"){const f=forms.get(p.id);f.approved=f.changed;f.version++;data={version:f.version};}
   else if(p.action==="form_convert"){const f=forms.get(p.id);if(f.linked)data={state:"printed",record:archived.record};else{f.linked=true;contractDraft={record:"fixture-contract",draft:{...f.data,recordId:"fixture-contract",number:"F-1",numberBranch:f.branch,companyId:"bakheet"},version:1,changed:f.changed};data={record:contractDraft.record};}}
   else if(p.action==="number"){
     if(!numbers.has(p.record))numbers.set(p.record,p.expected||"F-"+(numbers.size+2));
     data={number:numbers.get(p.record)};
   }
   else if(["qr_verify","qr_read"].includes(p.action)){
     if(p.action==="qr_read")scans.push(p);
     else{
       assert.deepEqual(p,{action:"qr_verify",id:ownership.id});
       assert.equal(route.request().headers().authorization,undefined);
     }
     data={approved:ownership.approved,brand:ownership.brand||{code:"bakheet",name:"لؤلؤة البخيت"},fields:ownership.approved?ownership.fields:[]};
   }
   else if(p.action==="qr_issue"){qrRequests.push([p.record,p.company]);data={id:ownership.id,approved:true,revision:1,appOnly:!!p.appOnly};}
   else if(p.action==="ownership_branches")data=["الدورة","النجف"];
   else if(p.action==="ownership_list")data=(dept==="agent"?[ownership,{...ownership,id:"test-other-branch",branch:"النجف",title:"نقل ملكية تجار"}]:[ownership])
     .filter(item=>!p.branch||item.branch===p.branch);
   else if(p.action==="qr_change"){assert.equal(p.revision,ownership.revision);ownership.approved=p.approved;ownership.revision++;data=ownership;}
   else if(p.action==="list"){
     const printed=[...issuedLetters].map(([record,doc])=>({record,printed:doc,company:doc.companyId,version:1,
       revision:"issued-"+record,issuedAt:issued,changed:issued}));
     data=[archived,...printed,...(contractDraft?[{...contractDraft,company:contractDraft.draft.companyId}]:[])];
   }
   else if(p.action==="archive_edit_check")data=true;
   else if(p.action==="read"){
     if(rejectRead)return route.fulfill({status:503,json:{error:"تعذّر الاتصال بالخادم"}});
     data={config:archived.signed?{}:await page.evaluate(()=>cfg),signed:archived.signed,history:[],issuedAt:issued};
     if(p.includeTimeline)data.timeline=[
       ...(archived.signed?[{kind:"signed",at:issued,actor:"موظف الأرشيف",version:1}]:[]),
       {kind:"issued",at:issued,actor:"موظف العقود",version:1},
     ];
   }
   else if(p.action==="file"){assert.equal(p.purpose,"signed_pdf");return route.fulfill({contentType:"application/pdf",body:storedPdf});}
   else if(p.action==="issue"){issuedLetters.set(p.record,p.data);data={version:p.version+1,revision:"issued-"+p.record,signed:false};}
   else if(p.action==="layouts")data={revision:"0",layouts:{}};
   else if(p.action==="draft")data={version:2};
   else if(p.action==="remove_issued"){
     removalAttempts.push([p.revision,p.version]);
     return route.fulfill({status:409,json:{error:"تغيّرت نسخة المستند."}});
   }
   else if(p.action==="account_pending")data=[];
   else if(p.action==="logout")data=true;else throw Error("unexpected operation "+p.action);
   await route.fulfill({json:data});
  };
  await ctx.addInitScript(id=>{
    const standalone=location.pathname.endsWith("/reader/index.html");
    window.cameraOpens=0;
    const original=navigator.mediaDevices?.getUserMedia.bind(navigator.mediaDevices);
    if(!original)return;
    navigator.mediaDevices.getUserMedia=async constraints=>{
      if(!standalone&&!document.querySelector(".reader-window[open]"))return original(constraints);
      window.cameraOpens++;
      if(standalone)throw new DOMException("denied","NotAllowedError");
      const c=document.createElement("canvas");c.width=c.height=640;
      const code=window.qrcode(0,"M");code.addData(id);code.make();
      const n=code.getModuleCount(),step=5,g=c.getContext("2d"),offset=Math.floor((640-n*step)/2);
      const blank=()=>{g.fillStyle="#fff";g.fillRect(0,0,640,640);};
      window.paintReaderCode=()=>{blank();g.fillStyle="#000";
        for(let y=0;y<n;y++)for(let x=0;x<n;x++)if(code.isDark(y,x))g.fillRect(offset+x*step,offset+y*step,step,step);};
      window.paintReaderCode();window.qrPicture=c.toDataURL("image/png");blank();
      const stream=c.captureStream(20);window.readerTrack=stream.getVideoTracks()[0];setTimeout(blank,80);return stream;
    };
  },ownership.id);
  await ctx.route("**/functions/v1/contract-access",contractAccess);
  const page=await ctx.newPage();page.on("pageerror",e=>errors.push(e.message));await page.goto(server.url);
  const login=async(remember)=>{const form=page.locator("#startupThread form");await form.locator("[name=username]").fill(dept);await form.locator("[name=password]").fill("fixture");if(remember)await form.locator("[name=remember]").check();await form.getByRole("button",{name:"تسجيل الدخول"}).click();};
  const openForms=async()=>{
    const back=page.locator("#workspaceHeader:is(.bk-document-bar,.bk-form-bar) .shell-back");
    if(await back.isVisible()){await back.click();await page.locator("#salesWorkspace.bk-register").waitFor();}
    const current=page.locator("#bkShell .bk-link:visible").filter({hasText:"الفورمات"}).first();
    const fromEditor=page.locator("#workspaceHeader:visible").getByRole("button",{name:"الفورمات",exact:true});
    await current.or(fromEditor).first().click();
  };
  const firstRegister=hold("forms_list");
  await login(true);
  const changeForm=page.locator("#startupThread form");
  await changeForm.getByRole("heading",{name:"تغيير كلمة المرور"}).waitFor();
  assert.equal(await page.evaluate(()=>localStorage.getItem("contract-auth")),null);
  for(const invalid of ["123456789","abcdefgh"]){
    await changeForm.locator("[name=next]").fill(invalid);
    await changeForm.locator("[name=repeat]").fill(invalid);
    await changeForm.getByRole("button",{name:"حفظ ومتابعة"}).click();
    assert(await changeForm.locator("output").textContent());assert(needsPassword);
  }
  await changeForm.locator("[name=next]").fill("حساب٢٠٢٦جديد");
  await changeForm.locator("[name=repeat]").fill("حساب٢٠٢٦جديد");
  await changeForm.getByRole("button",{name:"حفظ ومتابعة"}).click();
  console.log("PASS required password screen before entering the workspace");
  const panel=page.locator("#salesWorkspace");await page.locator(".bk-write-form").waitFor();
  const createButtons=page.locator(".bk-rail .bk-write-form,.bk-rail .bk-template-list");
  assert.deepEqual(await createButtons.allTextContents(),["فورمة جديدة"],"sales can create forms only");
  await page.waitForFunction(()=>startReady&&!document.body.inert);
  assert.equal(await panel.locator(".shell-identity small").textContent(),"الدورة / موظف");
  assert.equal(await panel.getByRole("button",{name:"تعديل مسودة"}).count(),0);
  assert.equal(await page.locator("#homeScreen #archiveSearch").count(),0);
  const ownDraft={id:"sales-private",mine:true,kind:"cash",company:"bakheet",branch:"الدورة",version:1,changed:issued,
    data:await page.evaluate(()=>({...fresh(),buyer:"مسودة مبيعات تجريبية"}))};
  forms.set(ownDraft.id,ownDraft);
  for(let i=0;i<130;i++){
    const id="seller-page-"+i;
    forms.set(id,{...ownDraft,id,published:issued,seller_name:"بائع أول",author_name:"بائع أول",organizer_name:"منظّم الفحص",data:{buyer:i===128?"حسن حمزة عبد الله":"استمارة "+i}});
  }
  Object.assign(forms.get("seller-page-128"),{linked:true,approved:issued});
  firstRegister();
  {
    const seller=panel.getByRole("button",{name:"البائع",exact:true});
    const table=panel.getByRole("table",{name:"سجل الاستمارات"}),search=panel.getByRole("searchbox",{name:"بحث",exact:true});
    await table.locator("tbody tr").first().waitFor();
    assert.equal(await seller.count(),0);
    assert.equal(await panel.locator("#registerFilters").isVisible(),false);
    assert.equal(await table.locator("tbody tr").count(),25);
    const more=panel.getByRole("button",{name:"إظهار المزيد",exact:true});
    await more.click();assert.equal(await table.locator("tbody tr").count(),50);
    await more.click();assert.equal(await table.locator("tbody tr").count(),75);
    const viewport=page.viewportSize();await page.setViewportSize({width:390,height:844});
    assert.equal(await seller.count(),0);
    assert.deepEqual([...new Set(await table.locator('td[data-label="البائع"]').evaluateAll(cells=>cells.map(td=>td.firstChild.textContent)))],["بائع أول"]);
    assert.deepEqual([...new Set(await table.locator('td[data-label="البائع"] .register-detail').allTextContents())],["منظّم الفحص"]);
    for(const term of ["استمارة 129","أستماره١٢٩","استمارة   ۱۲۹","حمزه","حسنحمزة","حمـزَة   عبد\u00a0اللّه","عبدالله"]){
      await search.fill(term);assert.equal(await table.locator("tbody tr").count(),1,term);
    }
    assert(await table.getByText("حسن حمزة عبد الله",{exact:true}).isVisible());
    assert.deepEqual(await page.evaluate(()=>{
      let hits=0;
      const match=rowSearch(r=>{hits++;return [r.buyer,r.seller];});
      const row={buyer:"حَسَن حمزة",seller:"عبد الله"};
      return [match(row,searchKey("حمزه")),match(row,searchKey("حمزة عبد")),match(row,searchKey("عبدالله")),hits];
    }),[true,false,true,1]);
    await search.fill("  ـ  ");assert.equal(await table.locator("tbody tr").count(),25);
    await search.fill("");assert.equal(await table.locator("tbody tr").count(),25);
    await page.setViewportSize(viewport);
    const name="حسن حمزة عبد الله";
    await search.fill(name);
    const row=table.locator("tbody tr").first();
    const permissions=await page.evaluate(()=>{
      const f=SalesForms.rows.find(r=>r.id==="seller-page-128");
      return [SalesForms.canApprove(f),...[{}, {mine:false}, {mine:undefined}, {branch:"فرع آخر"}, {history_only:true}, {removed_at:f.published}].map(change=>SalesForms.canDeleteIssued({...f,...change}))];
    });
    assert.deepEqual(permissions,[false,true,false,false,false,false,false]);
    await row.getByRole("button",{name:"إجراءات "+name}).click();
    await row.getByRole("button",{name:"حذف الاستمارة",exact:true}).click();
    await page.locator("#feedbackCancel").click();
    assert(forms.has("seller-page-128"));
    await row.getByRole("button",{name,exact:true}).click();
    await panel.getByRole("button",{name:"حذف الاستمارة",exact:true}).click();
    assert.match(await page.locator("#feedbackMessage").innerText(),/المحذوفات/);
    await page.locator("#feedbackDialog .delete-hold").click({delay:1700});
    await page.waitForFunction(()=>!SalesForms.active&&!SalesForms.rows.some(f=>f.id==="seller-page-128"));
    assert(!forms.has("seller-page-128"));
    await search.fill("استمارة 129");
    await table.locator("tbody tr").first().getByRole("checkbox").check();
    await panel.getByRole("button",{name:"حذف المحدد",exact:true}).click();
    await page.locator("#feedbackDialog .delete-hold").click({delay:1700});
    await page.waitForFunction(()=>!SalesForms.rows.some(f=>f.id==="seller-page-129"));
    assert(!forms.has("seller-page-129"));
    await search.fill("");
    console.log("PASS seller publication removal, cancel, detail, bulk, scope and refreshed list");
  }
  for(let i=0;i<130;i++)forms.delete("seller-page-"+i);
  console.log("PASS sales staff have no seller filter, see the actual organizer and can search all pages");
  await panel.getByRole("button",{name:"مسوداتي",exact:true}).click();
  await panel.getByRole("button",{name:ownDraft.data.buyer,exact:true}).click();
  await page.waitForFunction(()=>SalesForms.active?.id==="sales-private");
  assert.equal(await panel.getByLabel("المشتري",{exact:true}).inputValue(),ownDraft.data.buyer);
  async function checkPublishControl(workspace){
    const control=workspace.getByRole("button",{name:"نشر",exact:true});
    assert.equal(await control.count(),1,"each editable draft has one publish action");
    await workspace.page().waitForFunction(button=>{
      const rect=button.getBoundingClientRect(),style=getComputedStyle(button),vp=window.visualViewport;
      const top=vp?.offsetTop||0,left=vp?.offsetLeft||0;
      const hit=document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2);
      return button.contains(hit)&&!button.disabled&&rect.top>=top-1&&rect.left>=left-1&&
        rect.bottom<=top+(vp?.height||innerHeight)+1&&rect.right<=left+(vp?.width||innerWidth)+1&&
        rect.height>=32&&parseFloat(style.borderTopWidth)>=1&&style.borderTopStyle!=="none"&&
        style.borderTopColor!=="transparent"&&style.borderTopColor!=="rgba(0, 0, 0, 0)";
    },await control.elementHandle(),{timeout:5000});
  }
  async function checkNarrowEntry(viewer){
    const old=page.viewportSize(),buyer=viewer.locator('[data-key="buyer"]');
    const original=await buyer.elementHandle();await buyer.focus();
    try{
      for(const height of [800,445]){
        await page.setViewportSize({width:390,height});
        await viewer.evaluate(v=>v.resize());
        assert(await buyer.evaluate((input,previous)=>input===previous&&document.activeElement===input,original));
        assert(await viewer.evaluate(v=>!v.phone&&v.querySelector(".form-art").viewBox.baseVal.width===794&&v.scale>0));
      }
    }finally{await original.dispose();await page.setViewportSize(old);}
  }
  await checkNarrowEntry(panel.locator("form-paper-viewer"));
  console.log("PASS authenticated shell is navigable during startup and sales opens its own form draft");
  const fakePhotoCamera=()=>{
    window.cameraCalls=0;
    navigator.mediaDevices.getUserMedia=async()=>{
      window.cameraCalls++;
      if(window.cameraBlocked)throw new DOMException("Denied","NotAllowedError");
      const canvas=document.createElement("canvas");canvas.width=960;canvas.height=720;
      const paint=()=>{const ctx=canvas.getContext("2d");ctx.fillStyle="#ddd";ctx.fillRect(0,0,960,720);ctx.fillStyle="#123";ctx.fillText("Camera fixture",40,40);};
      paint();const stream=canvas.captureStream(10);setTimeout(paint,90);return stream;
    };
  };
  const phoneContext=await browser.newContext(devices["Pixel 7"]);
  try{
    await phoneContext.addInitScript(fakePhotoCamera);
    await phoneContext.route("**/functions/v1/contract-access",contractAccess);
    const mobile=await phoneContext.newPage();await mobile.goto(server.url);
    const auth=mobile.locator("#startupThread form");
    await auth.locator("[name=username]").fill(dept);await auth.locator("[name=password]").fill("fixture");
    await auth.getByRole("button",{name:"تسجيل الدخول"}).click();
    const sales=mobile.locator("#salesWorkspace");
    await sales.getByRole("button",{name:"مسوداتي",exact:true}).click();
    await sales.getByRole("button",{name:ownDraft.data.buyer,exact:true}).click();
    const view=sales.locator("form-paper-viewer.phone-paper"),buyer=view.locator('[data-key="buyer"]');
    await buyer.waitFor();
    const publish=sales.getByRole("button",{name:"نشر",exact:true});
    const mode=sales.locator(".form-mode-toggle");
    assert(await sales.locator(".workspace-navigation").isHidden());
    assert(await mode.isVisible());
    const placement=()=>publish.evaluate(button=>{
      const r=button.getBoundingClientRect(),paper=document.querySelector("#salesWorkspace .form-paper-area").getBoundingClientRect();
      return {x:r.x,y:r.y,width:r.width,height:r.height,radius:parseFloat(getComputedStyle(button).borderRadius),aboveFields:r.bottom<=paper.top};
    });
    await checkPublishControl(sales);
    const original=await placement();
    assert(original.x<20&&original.y<20&&original.width===original.height&&original.width>=44&&original.radius>=22&&original.aboveFields);
    assert.equal(await view.locator(":scope > nav").count(),0);
    assert.equal(await sales.getByRole("button",{name:/تكبير الاستمارة|تصغير الاستمارة|ملاءمة الورقة/}).count(),0);
    await mobile.setViewportSize({width:844,height:390});
    await mobile.waitForFunction(v=>v.area.clientWidth>700,await view.elementHandle());
    const phoneWidth=await view.locator(".sales-paper").evaluate(el=>el.offsetWidth);
    await buyer.focus();
    await mobile.setViewportSize({width:844,height:198});
    await checkPublishControl(sales);
    await view.locator('[data-key="payment"]').focus();
    await mobile.waitForFunction(v=>{
      const r=v.querySelector('[data-key="payment"]').getBoundingClientRect();
      return r.top>=v.area.getBoundingClientRect().top-1&&r.bottom<=visualViewport.height+1;
    },await view.elementHandle(),{timeout:5000});
    assert.equal(await view.locator(".sales-paper").evaluate(el=>el.offsetWidth),phoneWidth);
    await buyer.focus();
    await mobile.setViewportSize({width:393,height:435});
    await mobile.waitForFunction(v=>{
      const paper=v.querySelector(".sales-paper").getBoundingClientRect(),area=v.scrollHost.getBoundingClientRect();
      return area.height<435&&paper.width<=area.width+1&&paper.height>area.height;
    },await view.elementHandle());
    const point=await view.evaluate(v=>{
      const box=v.scrollHost.getBoundingClientRect(),r=v.querySelector(".sales-paper").getBoundingClientRect();
      return {x:Math.round(box.left+box.width/2),y:Math.min(innerHeight,box.bottom)-12,offset:v.scrollHost.scrollTop,
        fits:r.width<=box.width+1&&r.height>box.height};
    });
    assert(point.fits);
    const session=await phoneContext.newCDPSession(mobile);
    await session.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x:point.x,y:point.y}]});
    for(let i=1;i<=6;i++)await session.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x:point.x,y:point.y-i*15}]});
    await session.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});await session.detach();
    await mobile.waitForFunction(([v,offset])=>v.scrollHost.scrollTop>offset+10,[await view.elementHandle(),point.offset]);
    assert(await buyer.evaluate(el=>el===document.activeElement));
    await view.locator('[data-key="formSellerId"]').focus();
    await mobile.waitForFunction(el=>{const r=el.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight+1;},await view.locator('[data-key="formSellerId"]').elementHandle());
    await view.locator('[data-key="notes"]').focus();
    await checkPublishControl(sales);
    const writing=await placement();
    assert(Math.abs(writing.x-original.x)<=1&&Math.abs(writing.y-original.y)<=1&&writing.aboveFields);
    await mobile.evaluate(()=>{
      Object.defineProperty(visualViewport,"offsetTop",{value:68,configurable:true});
      Object.defineProperty(visualViewport,"height",{value:360,configurable:true});
      visualViewport.dispatchEvent(new Event("resize"));
    });
    await checkPublishControl(sales);
    const panned=await placement();
    assert(Math.abs(panned.y-68-original.y)<=1&&panned.aboveFields);
    await mobile.evaluate(()=>{
      delete visualViewport.offsetTop;delete visualViewport.height;visualViewport.dispatchEvent(new Event("resize"));
    });
    const take=async(kind,initial=true)=>{
      if(initial)await view.locator(".phone-photo-slot").getByRole("button",{name:kind==="identity"?"صورة الهوية الموحدة":"صورة الشاصي",exact:true}).click();
      const studio=mobile.locator("#formPhotoCamera[open]");
      assert.equal(await studio.locator('input[type="file"][accept="image/*"]:not([capture])').count(),1);
      assert(await studio.getByRole("button",{name:"اختيار من الصور"}).isVisible());
      await studio.locator(".capture-shutter:enabled").click();
      const [w,h]=await studio.locator("canvas.capture-still").evaluate(c=>[c.width,c.height]);
      assert.deepEqual([w,h],[960,720],kind+" keeps the entire camera image when no boundary is visible");
      await studio.getByText("اعتماد الصورة",{exact:true}).click();
    };
    await take("identity");await take("vin");await take("identity");
    const imageFile={name:"photo.png",mimeType:"image/png",buffer:Buffer.from(await mobile.evaluate(()=>{
      const c=document.createElement("canvas");c.width=2400;c.height=600;
      const g=c.getContext("2d");g.fillStyle="red";g.fillRect(0,0,80,600);g.fillRect(2320,0,80,600);
      return c.toDataURL().split(",")[1];
    }),"base64")};
    const studio=mobile.locator("#formPhotoCamera[open]");
    const choosePhoto=async(button,file=imageFile)=>{
      const [chooser]=await Promise.all([mobile.waitForEvent("filechooser"),button.tap()]);
      await chooser.setFiles(file);
    };
    const checkPreview=async()=>{
      const still=studio.locator("canvas.capture-still");await still.waitFor();
      assert.deepEqual(await still.evaluate(c=>[c.width,c.height,...[5,c.width-5].map(x=>c.getContext("2d").getImageData(x,10,1,1).data[1])]),[1600,400,0,0]);
    };
    const directPick=(area,subject)=>area.getByRole("button",{name:"اختيار صورة "+subject+" من الجهاز",exact:true});
    await choosePhoto(directPick(view,"اللوحة"),{...imageFile,buffer:Buffer.from("invalid")});
    await studio.getByText(/تعذّر فتح الصورة/).waitFor();
    await choosePhoto(studio.locator("[data-choose-photo]"));await checkPreview();
    await studio.locator("[data-close]").tap();
    assert.equal(await mobile.evaluate(()=>window.cameraCalls),3);
    await mobile.evaluate(()=>SalesForms.flush());
    const album=view.locator(".form-photo-gallery");
    await album.scrollIntoViewIfNeeded();
    assert(await album.evaluate(el=>el.previousElementSibling?.classList.contains("sales-paper")||el.getBoundingClientRect().top>=el.parentElement.querySelector(".sales-paper").getBoundingClientRect().bottom-2));
    assert.equal(await album.locator(".form-photo-tile").count(),3);
    let before=await mobile.evaluate(()=>SalesForms.active.data.formPhotos.map(ref=>ref.id));
    await mobile.evaluate(()=>window.cameraBlocked=true);
    await album.locator('[data-kind="vin"]').click();await mobile.getByRole("button",{name:"تبديل الصورة",exact:true}).click();
    await studio.getByText(/اسمح باستخدام الكاميرا/).waitFor();
    await choosePhoto(studio.locator("[data-choose-photo]"));await checkPreview();
    await studio.locator("[data-close]").tap();
    assert.deepEqual(await mobile.evaluate(()=>SalesForms.active.data.formPhotos.map(ref=>ref.id)),before);
    await album.locator('[data-kind="vin"]').click();
    await choosePhoto(mobile.getByRole("button",{name:"تبديل الصورة من الجهاز",exact:true}));await checkPreview();
    await studio.locator("[data-accept]").tap();
    assert.equal(await mobile.evaluate(()=>window.cameraCalls),4);
    assert.notEqual(await mobile.evaluate(()=>SalesForms.active.data.formPhotos[1].id),before[1]);
    before=await mobile.evaluate(()=>{window.cameraBlocked=false;return SalesForms.active.data.formPhotos.map(ref=>ref.id);});
    await album.locator('[data-kind="identity"]').first().click();await mobile.getByRole("button",{name:"تبديل الصورة",exact:true}).click();
    await take("identity",false);
    const after=await mobile.evaluate(()=>SalesForms.active.data.formPhotos.map(ref=>ref.id));
    assert.notEqual(before[0],after[0]);assert.deepEqual(before.slice(1),after.slice(1));
    await album.locator('[data-kind="identity"]').last().click();await mobile.evaluate(()=>{Feedback.ask=async()=>true;});
    await mobile.getByRole("button",{name:"حذف الصورة",exact:true}).click();
    await mobile.evaluate(()=>SalesForms.flush());assert.equal(forms.get(ownDraft.id).data.formPhotos.length,2);
    assert.equal(Object.keys(photos.get(ownDraft.id)).length>=2,true);
    await sales.getByRole("button",{name:"رجوع",exact:true}).click();
    await serve.newForm(mobile);
    await sales.locator('[data-key="buyer"]').fill("اختبار النشر من الهاتف");
    const mobileId=await mobile.evaluate(()=>SalesForms.active.id);
    if(await mobile.evaluate(()=>SalesForms.needsSeller(SalesForms.active.data)))
      await sales.getByRole("combobox",{name:"البائع",exact:true}).selectOption("seller-example");
    await view.locator('[data-key="guarantor"]').fill("يبقى عند التبديل");
    await mode.tap();
    const quick=view.locator(".simple-form"),field=key=>view.locator('[data-key="'+key+'"]');
    await quick.waitFor();
    assert.equal(await view.locator(".form-art,.sales-paper").count(),0);
    assert.equal(await field("guarantor").count(),0);
    assert.equal(await buyer.inputValue(),"اختبار النشر من الهاتف");
    assert(await quick.evaluate(el=>el.scrollWidth<=el.clientWidth));
    await field("buyerPhone").fill("07700000000");await field("buyerAddress").fill("عنوان تجريبي");
    await field("car").fill("HUNTER");
    await sales.getByRole("option",{name:/HUNTER/}).first().click();
    await field("vin").fill("TESTCAR1XAB123456");
    await field("plate").fill("٢٢ A 12345");
    await field("mileage").fill("15000");
    await field("noWarranty").check();assert(await field("warrantyYears").isDisabled());
    await field("noWarranty").uncheck();await field("warrantyYears").fill("4");
    const cameraCalls=await mobile.evaluate(()=>window.cameraCalls);
    for(const [i,subject] of ["الهوية","الشاصي","اللوحة"].entries()){
      assert(await quick.getByRole("button",{name:"تصوير "+subject,exact:true}).isVisible());
      await choosePhoto(directPick(quick,subject));await checkPreview();
      if(!i){await choosePhoto(studio.getByText("اختيار صورة أخرى"));await checkPreview();}
      assert.equal(await quick.locator(".form-photo-tile").count(),i);
      await studio.locator("[data-accept]").tap();
    }
    assert.equal(await mobile.evaluate(()=>window.cameraCalls),cameraCalls);
    assert.deepEqual(await mobile.evaluate(()=>SalesForms.active.data.formPhotos.map(ref=>ref.kind)),["identity","vin","vin"]);
    assert(await mobile.evaluate(()=>Object.values(SalesForms.active.photoData).every(jpeg=>jpeg.startsWith("/9j/")&&jpeg.length<=600000)));
    assert.equal(await quick.locator(".form-photo-tile").count(),3);
    for(const [key,value] of Object.entries({total:"26000000",formFees:"100000",deposit:"6000000",payment:"500000",count:"40",notes:"ملاحظة تجريبية"}))
      await field(key).fill(value);
    assert.equal(await field("total").inputValue(),"26,000,000");
    await field("formFees").fill("500");await field("formFees").blur();
    await field("formFees").tap({position:{x:8,y:15}});
    await mobile.keyboard.insertText("0");
    assert.equal(await field("formFees").inputValue(),"5000");
    assert.equal(await mobile.evaluate(()=>SalesForms.active.data.formFees),"5000");
    await field("formFees").fill("100000");await field("formFees").blur();
    await mode.tap();await view.locator(".sales-paper").waitFor();
    assert.equal(await field("guarantor").inputValue(),"يبقى عند التبديل");
    assert.equal(await field("notes").inputValue(),"ملاحظة تجريبية");
    assert.equal(await field("payment").inputValue(),"500,000");
    await field("payment").tap({position:{x:8,y:12}});
    await mobile.keyboard.press("Backspace");
    assert.equal(await field("payment").inputValue(),"50000");
    await mobile.keyboard.insertText("0");await field("payment").blur();
    assert.equal(await field("payment").inputValue(),"500,000");
    assert.equal(await mobile.evaluate(()=>SalesForms.active.data.payment),"500000");
    assert.equal(await view.locator(".form-photo-tile").count(),3);
    await mode.tap();await quick.waitFor();
    await mobile.evaluate(()=>SalesForms.finishDraft());
    await mobile.reload();await quick.waitFor();
    assert.equal(await mobile.evaluate(()=>SalesForms.active.id),mobileId);
    assert.equal(await field("buyerPhone").inputValue(),"07700000000");
    await field("notes").focus();
    await checkPublishControl(sales);
    await publish.tap();await sales.locator(".forms-register").waitFor();
    assert(forms.get(mobileId).published);
    assert.equal(forms.get(mobileId).data.total,"26000000");
    assert.equal(forms.get(mobileId).data.guarantor,"يبقى عند التبديل");
    assert.equal(forms.get(mobileId).data.formPhotos.length,3);
    assert(await mobile.locator("#bkShell .bk-bottom").isVisible());
    assert.equal(await mode.count(),0);
    console.log("PASS mobile form preserves fields, vehicle choices, money, three gallery photos, reload, navigation and publication");
    assert.equal(await sales.locator(".form-phone-submit").count(),0);
    forms.delete(mobileId);photos.delete(mobileId);
    console.log("PASS mobile pinned publish, two camera shapes, multiple photo acceptance, replacement and removal");
    console.log("PASS phone sales form scrolls by touch while editing and the last section is reachable");
  }finally{await phoneContext.close();}
  async function landscapeForm(device,options,viewport,keyboardHeight){
    const touchContext=await browser.newContext({...options,viewport});
    try{
      await touchContext.route("**/functions/v1/contract-access",contractAccess);
      const touchPage=await touchContext.newPage();await touchPage.goto(server.url);
      const auth=touchPage.locator("#startupThread form");
      await auth.locator("[name=username]").fill(dept);await auth.locator("[name=password]").fill("fixture");
      await auth.getByRole("button",{name:"تسجيل الدخول"}).click();
      const sales=touchPage.locator("#salesWorkspace");
      await serve.newForm(touchPage);
      const sheet=sales.locator("form-paper-viewer");
      const base=await sheet.evaluate(v=>v.scale);
      await sales.locator('[data-key="notes"]').focus();
      assert.equal(await sales.locator(".form-mode-toggle,.simple-form").count(),0);
      await touchPage.evaluate(height=>{
        Object.defineProperty(visualViewport,"height",{value:height,configurable:true});
        Object.defineProperty(visualViewport,"offsetTop",{value:96,configurable:true});
        visualViewport.dispatchEvent(new Event("resize"));
      },keyboardHeight);
      await checkPublishControl(sales);
      const visible=async key=>{
        await sales.locator('[data-key="'+key+'"]').focus();
        await touchPage.waitForFunction(([v,k,b])=>{
          const target=v.querySelector('[data-key="'+k+'"]'),field=target.getBoundingClientRect();
          const area=v.area.getBoundingClientRect(),vp=visualViewport;
          return v.scale>b&&field.top>=area.top-1&&field.bottom<=vp.offsetTop+vp.height+1&&
            v.area.clientWidth>=v.clientWidth-1&&document.elementFromPoint(field.x+field.width/2,field.y+field.height/2)===target;
        },[await sheet.elementHandle(),key,base],{timeout:5000});
      };
      await visible("payment");
      await touchPage.evaluate(()=>{
        delete visualViewport.height;delete visualViewport.offsetTop;
        visualViewport.dispatchEvent(new Event("resize"));
      });
      await sales.locator('[data-key="payment"]').blur();
      await touchPage.waitForFunction(([v,b])=>Math.abs(v.scale-b)<.01,[await sheet.elementHandle(),base],{timeout:5000});
      await sales.locator('[data-key="buyer"]').focus();
      await touchPage.setViewportSize({...viewport,height:keyboardHeight});
      await visible("buyer");await visible("vin");await visible("payment");
      await checkPublishControl(sales);
      console.log("PASS",device,"landscape keyboard overlay, resized viewport, active fields and publish action");
    }finally{await touchContext.close();}
  }
  await landscapeForm("iPad",devices["iPad (gen 7)"],{width:1080,height:810},420);
  await landscapeForm("Android tablet",{...devices["Pixel 7"],userAgent:"Mozilla/5.0 (Linux; Android 14; Tablet) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36"},{width:1080,height:720},365);
  await landscapeForm("Phone in desktop mode",{hasTouch:true},{width:860,height:414},224);

  {
    staleForm=ownDraft.id;
    forms.set(staleForm,{...ownDraft,version:2,data:{...ownDraft.data,buyer:"حفظ من نافذة أخرى"}});
    const buyer=panel.getByLabel("المشتري",{exact:true});
    await buyer.fill("تعديل غير محفوظ");
    const copy=panel.getByRole("button",{name:"حفظ التعديلات كمسودة جديدة"});
    await copy.waitFor();
    await buyer.fill("النص المحلي الأخير");
    assert.equal(await page.evaluate(()=>SalesForms.recovered().data.buyer),"النص المحلي الأخير");
    assert.equal(await page.evaluate(()=>SalesForms.flush().catch(e=>e.status)),409);
    assert.equal(await buyer.inputValue(),"النص المحلي الأخير");
    assert.deepEqual(conflictAttempts,["form_save"]);
    await copy.click();
    await page.waitForFunction(()=>SalesForms.active?.version===1&&!SalesForms.active.dirty);
    const id=await page.evaluate(()=>SalesForms.active.id);
    assert.notEqual(id,staleForm);
    assert.equal(forms.get(id).data.buyer,"النص المحلي الأخير");
    assert.equal(forms.get(staleForm).data.buyer,"حفظ من نافذة أخرى");
    forms.delete(id);forms.delete(staleForm);
    await page.evaluate(()=>SalesForms.open("forms"));
    console.log("PASS a stale sales edit is retained and can be saved explicitly as a new draft");
  }
  for(const buyer of ["زبون أول","زبون ثان"]){
   await serve.newForm(page);
   const company=panel.locator('[data-key="companyId"]');
   await company.waitFor();
   assert.equal(await page.getByRole("dialog",{name:"اختر شركة المركبة"}).count(),0);
   assert.equal(await company.inputValue(),"imad");
   assert.equal(await page.evaluate(()=>SalesForms.active.data.plateCompanyMode),"auto");
   if(buyer==="زبون أول"){
     await company.selectOption("bakheet");
     await page.waitForFunction(()=>SalesForms.active.data.plateCompanyMode==="manual");
   }
   {
     const box=k=>panel.locator('[data-key="'+k+'"]');
     const buyerKeys=["buyerAddress","district","street","house"];
     const guarantorKeys=["guarantorAddress","guarantorDistrict","guarantorStreet","guarantorHouse"];
     const source=["بغداد","101","7","5"];
     for(const [i,key] of buyerKeys.entries())await box(key).fill(source[i]);
     await box("guarantorAddress").fill("=");
     assert.deepEqual(await Promise.all(guarantorKeys.map(k=>box(k).inputValue())),source);
     await box("guarantorAddress").fill("النجف");await box("guarantorHouse").fill("2");
     await box("buyerAddress").fill("=");
     assert.deepEqual(await Promise.all(buyerKeys.map(k=>box(k).inputValue())),["النجف","101","7","2"]);
     assert.deepEqual(await page.evaluate(keys=>keys.map(k=>SalesForms.active.data[k]),buyerKeys),["النجف","101","7","2"]);
     for(const key of [...buyerKeys,...guarantorKeys])await box(key).fill("");
     await box("model").fill("٢٠٢٤");
     await box("plate").fill("١١ ب ١٢٣٤");
     assert.equal(await box("plate").inputValue(),"11 ب 1234");
     assert.equal(await box("plate").getAttribute("dir"),"ltr");
     assert.equal(await box("companyId").inputValue(),buyer==="زبون أول"?"bakheet":"imad");
     if(buyer==="زبون ثان"){
       await box("model").fill("۲۰۲۳");assert.equal(await box("companyId").inputValue(),"bakheet");
       await box("model").fill("2024");assert.equal(await box("companyId").inputValue(),"imad");
       await box("plate").fill("۲۲ A1234");assert.equal(await box("companyId").inputValue(),"bakheet");
       await box("plateRegionOverride").selectOption("baghdad");assert.equal(await box("companyId").inputValue(),"imad");
       await box("companyId").selectOption("bakheet");
       await page.waitForFunction(()=>SalesForms.active.data.plateCompanyMode==="manual");
       await box("plate").fill("١١ B1234");assert.equal(await box("companyId").inputValue(),"bakheet");
       assert.equal(await box("plateRegionOverride").inputValue(),"baghdad");
       await box("companyId").selectOption("auto");
       await page.waitForFunction(()=>printedCompany(SalesForms.active.data)==="imad");
       await box("plateRegionOverride").selectOption("");
     }
   }
   if(buyer==="زبون أول"){
     await panel.locator(".sales-paper .form-portrait").first().waitFor();
     assert.equal(await panel.locator('[data-key="depositDate"]').count(),0);
     const field=key=>panel.locator('[data-key="'+key+'"]');
     const due=field("firstDate").locator("xpath=ancestor::*[@role='group']");
     const [automaticStart,expectedStart]=await page.evaluate(()=>{
       const data=SalesForms.active.data;
       return [data.firstDate,addMonths(data.contractDate,1)];
     });
     assert.equal(automaticStart,expectedStart);
     const movePayment=async(key,date)=>{
       await field(key).fill(date);
       await field(key).locator("xpath=ancestor::*[@role='group']").locator('[data-date-part="yyyy"]').press("Tab");
     };
     await field("formFees").fill("500");
     assert.equal(await field("agencyChoice").getAttribute("data-required"),"true");
     await field("vin").fill("LS5A2DKE7SA969756");
     assert.equal(await field("model").inputValue(),"2025");
     await movePayment("extras.0.date","15/09/2029");
     assert.deepEqual(await page.evaluate(()=>{
       const row=SalesForms.active.data;
       return [row.firstAuto,row.firstDate,row.extras[0].date];
     }),[true,automaticStart,"2029-09-15"]);
     await due.getByRole("button",{name:"بداية الأقساط · زيادة الشهر"}).click();
     for(const key of ["dd","mm","yyyy"])await due.locator('[data-date-part="'+key+'"]').fill("");
     await due.locator('[data-date-part="yyyy"]').press("Tab");
     assert.equal(await page.evaluate(()=>SalesForms.active.data.firstDate),automaticStart);
     await field("firstDate").fill("01/02/2027");
     await due.locator('[data-date-part="yyyy"]').press("Tab");
     await movePayment("extras.0.date","20/10/2029");
     assert.equal(await page.evaluate(()=>SalesForms.active.data.firstDate),"2027-02-01");
     await field("phaseEnabled").check();
     await field("phasePayment").fill("1000000");
     assert.deepEqual(await page.evaluate(()=>[SalesForms.active.data.firstAuto,SalesForms.active.data.firstDate]),[false,"2027-02-01"]);
     await field("phasePayment").press("Tab");
     assert.equal(await field("phasePayment").inputValue(),"1,000,000");
     assert.equal(await field("count").count(),0);
     assert.equal(await field("firstDate").count(),1);
     assert.equal(await page.evaluate(()=>SalesForms.active.data.phasePayment),"1000000");
     await field("phasePayment").fill("");
     await field("phaseEnabled").uncheck();
     await field("count").waitFor();
     const camera=panel.locator(".sales-paper .form-portrait").first();await camera.click();
     await page.locator("#customerPhotoFile").setInputFiles({name:"sample.png",mimeType:"image/png",buffer:Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j0KkAAAAASUVORK5CYII=","base64")});
     await page.waitForFunction(()=>SalesForms.active.data.customerPhoto?.startsWith("data:image/jpeg;"));await page.locator("#closeCamera").click();
     await page.evaluate(fakePhotoCamera);
     const deskGallery=panel.locator("form-photo-gallery");
     const viewer=panel.locator("form-paper-viewer.form-writing");
     const floatLayout=()=>viewer.evaluate(view=>{
       const tools=document.querySelector("#workspaceHeader .bk-form-zoom"),paper=view.querySelector(".sales-paper").getBoundingClientRect();
       const publish=tools.querySelector(".form-publish-pinned"),r=publish.getBoundingClientRect();
       const gallery=view.querySelector(".form-photo-gallery").getBoundingClientRect();
       const bar=tools.getBoundingClientRect(),area=view.area.getBoundingClientRect();
       return r.width===r.height&&getComputedStyle(publish).borderRadius==="50%"&&
         view.area.clientWidth>=view.clientWidth-1&&gallery.height<view.clientHeight/2&&
         (bar.right<=paper.left+1||bar.bottom<=area.top+1)&&
         (gallery.left>=paper.right-1||gallery.bottom<=area.top+1)&&
         getComputedStyle(tools).backgroundColor==="rgba(0, 0, 0, 0)"&&
         [view.plus,view.minus].every(node=>getComputedStyle(node).backgroundColor===getComputedStyle(view.fit).backgroundColor);
     });
     await page.mouse.move(0,0);
     assert(await floatLayout());
     await panel.locator("#workspaceHeader").getByRole("button",{name:"تكبير الاستمارة"}).click();
     await page.mouse.move(0,0);
     assert(await floatLayout());
     await panel.locator("#workspaceHeader").getByRole("button",{name:"ملاءمة الورقة للشاشة"}).click();
     const photoFixture=await deskGallery.screenshot();
     for(const subject of ["الهوية","الشاصي","اللوحة"]){
       const pick=deskGallery.getByRole("button",{name:"اختيار صورة "+subject+" من الجهاز",exact:true});
       const [chooser]=await Promise.all([page.waitForEvent("filechooser"),pick.click()]);
       await chooser.setFiles({name:"fixture.png",mimeType:"image/png",buffer:photoFixture});
       await page.locator("#formPhotoCamera .capture-still").waitFor();
       await page.locator("#formPhotoCamera [data-close]").click();
     }
     assert.equal(await page.evaluate(()=>window.cameraCalls),0);
     assert.equal(await deskGallery.locator(".form-photo-tile").count(),0);
     for(const label of ["صورة الهوية الموحدة","صورة الشاصي"]){
       assert.equal(await deskGallery.getByText(label,{exact:true}).count(),1);
       await deskGallery.getByRole("button",{name:label,exact:true}).click();
       await page.locator("#formPhotoCamera .capture-shutter:enabled").click();
       await page.locator("#formPhotoCamera [data-accept]").click();
       assert.equal(await deskGallery.getByText(label,{exact:true}).count(),1);
       assert.equal(await deskGallery.getByRole("button",{name:label,exact:true}).count(),1);
     }
     await panel.locator('[data-key="formSellerId"]').selectOption("seller-original");
     const kind=panel.locator('[data-key="contractType"]'),initial=await kind.inputValue();
     await kind.selectOption("exchange");
     const oldCar=panel.locator('[data-key="oldCar"]'),car=panel.locator('[data-key="car"]');
     await oldCar.click();
     const list=panel.getByRole("listbox",{name:"قائمة المركبات"});
     const colors=await list.evaluate(el=>{
       const style=s=>getComputedStyle(el.querySelector(s));
       return {
         changan:style('[data-brand="changan"]').borderInlineStartColor,deepal:style('[data-brand="deepal"]').borderInlineStartColor,
         cs:style('[data-series="CS"]').backgroundColor,uni:style('[data-series="UNI"]').backgroundColor
       };
     });
     assert.notEqual(colors.changan,colors.deepal);assert.notEqual(colors.cs,colors.uni);
     await list.getByRole("option",{name:/HUNTER.*حمل/}).click();
     const oldValue=await oldCar.inputValue();assert(oldValue.includes("HUNTER"));
     await car.fill("S07");await car.press("ArrowDown");await car.press("Enter");
     assert.deepEqual(await page.evaluate(()=>[SalesForms.active.data.oldCar,SalesForms.active.data.car]),[oldValue,await car.inputValue()]);
     assert((await car.inputValue()).includes("S07"));
     await car.fill("مركبة أخرى");await car.press("Tab");
     assert.equal(await page.evaluate(()=>SalesForms.active.data.car),"مركبة أخرى");
     await kind.selectOption(initial);await oldCar.waitFor({state:"detached"});
   }
   const note=panel.locator('[data-key="notes"]');
   const notePosition=()=>note.evaluate(el=>el.getBoundingClientRect().top-el.closest(".sales-paper").getBoundingClientRect().top);
   const before=await notePosition();
   assert.equal(await panel.locator('[data-key^="extras."][data-key$=".amount"]').count(),4);
   assert.equal(await panel.getByRole("button",{name:"إضافة دفعة"}).count(),0);
   const fourth=panel.locator('[data-key="extras.3.amount"]');
   await fourth.fill("12000");assert(await page.evaluate(()=>SalesForms.active.data.extras[3].enabled));
   await fourth.fill("");assert(!await page.evaluate(()=>SalesForms.active.data.extras[3].enabled));
   assert(Math.abs((await notePosition())-before)<1);
   await panel.getByLabel("المشتري",{exact:true}).fill(buyer);
   await page.waitForFunction(()=>SalesForms.active?.version>0);
   if(buyer==="زبون ثان"){
     const seller=panel.locator('select[data-key="formSellerId"]');
     assert.equal(await seller.inputValue(),"");
     assert.match(await page.evaluate(()=>SalesForms.sellerMessage(SalesForms.active.data)),/اختر موظف المبيعات/);
     await seller.selectOption("seller-example");
     assert.equal(await page.evaluate(()=>SalesForms.sellerMessage(SalesForms.active.data)),"");
   }
   await note.focus();
   await checkPublishControl(panel);
   const finishPublish=hold("form_publish");
   await panel.getByRole("button",{name:"نشر",exact:true}).click();
   const blocker=page.locator("dialog.operation-wait:modal");
   await blocker.waitFor();
   await page.waitForFunction(()=>{
     const el=document.querySelector("dialog.operation-wait:modal");
     return el?.contains(document.elementFromPoint(5,5));
   });
   await page.keyboard.press("Escape");assert(await blocker.isVisible());
   finishPublish();await panel.getByRole("button",{name:buyer,exact:true}).waitFor();
   await blocker.waitFor({state:"detached"});
  }
  await page.reload();await panel.getByRole("button",{name:"زبون أول",exact:true}).waitFor();
  await panel.getByRole("button",{name:"زبون أول",exact:true}).click();
  await panel.getByRole("button",{name:"تعديل استمارتي",exact:true}).click();
  assert(await page.evaluate(()=>{
    const old={contractType:"cash",externalBuyer:"اسم سابق"};
    const next={...old,contractType:"external",buyer:"اسم سابق",externalBuyer:""};
    return [old,next].every(v=>{try{SalesForms.publication(v);return false;}catch(e){return e.message.includes("اسم الزبون");}})&&
      SalesForms.publication({...next,externalBuyer:"المشتري الحالي"}).buyer==="";
  }));
  const sellerEdit=panel.locator('select[data-key="formSellerId"]');
  assert(await sellerEdit.isDisabled());
  const savedSeller=await page.evaluate(()=>({id:SalesForms.active.data.formSellerId,name:SalesForms.active.data.formSellerName}));
  assert(savedSeller.id&&savedSeller.name);
  assert(await sellerEdit.evaluate(el=>el.getBoundingClientRect().top<el.closest(".sales-paper").querySelector('[data-key="buyer"]').getBoundingClientRect().top));
  await panel.locator('[data-key="notes"]').fill("تعديل من موظف المبيعات");
  await page.reload();
  await panel.getByRole("button",{name:"حفظ نسخة جديدة",exact:true}).waitFor();
  assert.equal(await panel.locator('[data-key="notes"]').inputValue(),"تعديل من موظف المبيعات");
  assert.equal(await panel.locator('select[data-key="formSellerId"]').inputValue(),savedSeller.id);
  await panel.getByRole("button",{name:"حفظ نسخة جديدة",exact:true}).click();
  await panel.getByRole("button",{name:"تعديل استمارتي",exact:true}).waitFor();
  assert([...forms.values()].some(f=>f.data.notes==="تعديل من موظف المبيعات"&&f.data.formSellerId===savedSeller.id));
  assert(await page.evaluate(sellerName=>{
    const fields=FormPaper.layout(SalesForms.active).flat(),seller=fields.filter(f=>f.key==="formSellerId");
    const total=fields.find(f=>f.key==="total"),signature=fields.find(f=>f.value==="التوقيع");
    return seller.length===1&&seller[0].y>total.y&&seller[0].y<signature.y&&FormPaper.displayValue(seller[0])===sellerName;
  },savedSeller.name));
  console.log("PASS sales corrects its own form while the assigned seller stays fixed and prints once beside the signature");
  {
    const originalId=await page.evaluate(()=>SalesForms.active.id);
    const original=forms.get(originalId),snapshot=structuredClone(original);
    const copyLabel="كتابة نسخة جديدة";
    await panel.getByRole("button",{name:copyLabel,exact:true}).click();
    await page.waitForFunction(id=>SalesForms.active?.id!==id&&SalesForms.active?.version>0,originalId);
    const draftId=await page.evaluate(()=>SalesForms.active.id),draft=forms.get(draftId);
    assert(!draft.published&&!draft.approved&&!draft.linked);
    assert.equal(draft.branch,original.branch);
    assert.equal(draft.data.buyer,original.data.buyer);
    assert.equal(draft.data.formSellerId,original.data.formSellerId);
    assert.deepEqual(draft.data.extras,original.data.extras);
    assert.equal(draft.data.formPhotos.length,2);
    for(const [i,item] of draft.data.formPhotos.entries()){
      const ref=original.data.formPhotos[i];
      assert.notEqual(item.id,ref.id);
      assert.equal(photos.get(draftId)[item.id],photos.get(originalId)[ref.id]);
    }
    await panel.locator('[data-key="buyer"]').fill("نسخة مستقلة");
    await page.evaluate(()=>SalesForms.finishDraft());
    assert.equal(forms.get(draftId).data.buyer,"نسخة مستقلة");
    assert.deepEqual(forms.get(originalId),snapshot);
    await page.reload();
    await panel.getByRole("button",{name:"نشر",exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>SalesForms.active.id),draftId);
    assert.equal(await panel.locator('[data-key="buyer"]').inputValue(),"نسخة مستقلة");
    assert.equal(await panel.locator(".form-photo-tile").count(),2);
    await page.evaluate(()=>SalesForms.list());
    const linked={...snapshot,id:"published-with-contract",approved:issued,linked:true,
      data:{...snapshot.data,buyer:"نسخ من القائمة",formPhotos:[],recordId:"taken",number:"111",
        repeatFormId:originalId,rewriteRevision:"old",verificationCodes:{demo:"old"},pendingQr:["old"]}};
    forms.set(linked.id,linked);
    await page.evaluate(()=>SalesForms.list());
    await panel.getByRole("button",{name:"إجراءات نسخ من القائمة",exact:true}).click();
    await panel.getByRole("button",{name:copyLabel,exact:true}).click();
    await page.waitForFunction(()=>SalesForms.active?.data.buyer==="نسخ من القائمة"&&SalesForms.active.version>0);
    const second=await page.evaluate(()=>SalesForms.active);
    assert(!second.published&&!second.approved&&!second.linked);
    assert(!second.data.recordId&&!second.data.number&&!second.data.repeatFormId&&!second.data.rewriteRevision);
    assert.deepEqual(second.data.verificationCodes,{});
    assert.deepEqual(second.data.pendingQr,[]);
    for(const id of [linked.id,draftId,second.id]){forms.delete(id);photos.delete(id);}
    console.log("PASS independent form copies from toolbar and register, including photos and detached contract identity");
  }
  await page.evaluate(()=>SalesForms.list());
  await panel.getByLabel("تحديد كل الاستمارات المعروضة").check();
  const other=await ctx.newPage();await other.goto(server.url);await other.locator(".bk-write-form").waitFor();await other.close();
  const ready=page.waitForEvent("download");await panel.getByRole("button",{name:"تنزيل PDF"}).click();const file=await ready;
  const pdf=await PDFDocument.load(fs.readFileSync(await file.path()));assert.ok(pdf.getPageCount()>=2);
  await panel.locator(".workspace-menu summary").click();await panel.getByRole("button",{name:"تسجيل الخروج",exact:true}).click();await page.locator("#startupThread form").waitFor();
  dept="finance";await login(false);
  await panel.getByRole("button",{name:"البائع",exact:true}).waitFor();
  const releaseForm=hold("form_read");
  const started=page.waitForRequest(req=>req.method()==="POST"&&req.postDataJSON()?.action==="form_read");
  await panel.getByRole("button",{name:"زبون أول",exact:true}).click();await started;
  await page.locator("#taskProgress[data-transition]").getByText("جارٍ فتح الاستمارة").waitFor();
  await panel.getByRole("button",{name:"زبون ثان",exact:true}).click();
  await page.waitForFunction(()=>SalesForms.active?.data.buyer==="زبون ثان");releaseForm();
  await panel.locator(".sales-paper .form-art").first().waitFor();
  const paperView=panel.locator("form-paper-viewer").first();
  async function checkWheel(view){
    const area=view.locator(".form-paper-area"),scale=()=>view.evaluate(v=>v.scale);
    await area.hover();await view.evaluate(v=>v.resize());
    const before=await scale(),preview=await page.evaluate(()=>typeof App!=="undefined"?App.scale:null);
    await page.keyboard.down("Control");
    try{
      await page.mouse.wheel(0,-120);await page.waitForFunction(([v,s])=>v.scale>s,[await view.elementHandle(),before]);
      await page.mouse.wheel(0,120);await page.waitForFunction(([v,s])=>Math.abs(v.scale-s)<.001,[await view.elementHandle(),before]);
    }finally{await page.keyboard.up("Control");}
    await page.mouse.wheel(0,80);assert(Math.abs(await scale()-before)<.001);
    assert.equal(await page.evaluate(()=>typeof App!=="undefined"?App.scale:null),preview);
  }
  const fits=()=>paperView.evaluate(view=>{
    const area=view.area.getBoundingClientRect(),paper=view.area.firstElementChild.getBoundingClientRect();
    return {width:paper.width,height:paper.height,inside:paper.width>100&&paper.height>150&&paper.left>=area.left-1&&paper.right<=area.right+1&&paper.top>=0&&paper.bottom<=area.bottom+1&&paper.bottom<=innerHeight+1};
  });
  const desktop=page.viewportSize();
  for(const viewport of [desktop,{width:390,height:844}]){
    await page.setViewportSize(viewport);
    await panel.locator("#workspaceHeader").getByRole("button",{name:"ملاءمة الورقة للشاشة"}).click();
    let dimensions=await fits();assert(dimensions.inside,JSON.stringify({viewport,dimensions}));
    await panel.locator("#workspaceHeader").getByRole("button",{name:"تكبير الاستمارة"}).click();
    await paperView.evaluate(view=>view.zoomEffect?.finished.catch(()=>{}));
    assert((await fits()).width>dimensions.width);
    await panel.locator("#workspaceHeader").getByRole("button",{name:"ملاءمة الورقة للشاشة"}).click();assert((await fits()).inside);
  }
  await page.setViewportSize(desktop);
  await checkWheel(paperView);
  await panel.locator("#workspaceHeader").getByRole("button",{name:"تكبير الاستمارة"}).click();
  const chosenZoom=await paperView.evaluate(v=>v.scale);
  await page.reload();await panel.getByLabel("المشتري",{exact:true}).waitFor({state:"attached"});
  await page.waitForFunction(()=>typeof startReady!=="undefined"&&startReady&&!WorkspacePosition.restoring&&SalesForms.active?.data.buyer==="زبون ثان");
  assert.equal(await paperView.evaluate(v=>v.scale),chosenZoom);
  console.log("PASS published A4 page fits wide and narrow desktop windows; zoom and fit work");
  const approvalLayout=await page.evaluate(async()=>{
    const note="ملاحظة تجريبية",name="معتمد تجريبي";
    const f={...SalesForms.active,approved:true,approved_by:name,approval_note:note};
    const results=[];
    for(const contractType of ["installment","cash","exchange","external"]){
      const sheet=FormPaper.layout({...f,data:{...f.data,contractType}}).flat();
      const stamp=sheet.find(s=>s.kind==="logo"&&s.opacity<1),signer=sheet.find(s=>s.value===name),annotation=sheet.find(s=>s.value===note);
      const band=label=>sheet.find(s=>s.kind==="text"&&s.value===label);
      const total=band("المبلغ الكلي"),received=band("الواصل");
      results.push(!!stamp&&signer.x+signer.w/2===stamp.x+stamp.w/2&&signer.y>=stamp.y+stamp.h-.01&&annotation.x+annotation.w<=signer.x&&
        !sheet.some(s=>s.kind==="rect"&&s.x<=stamp.x&&s.y<=stamp.y&&s.x+s.w>=stamp.x+stamp.w&&s.y+s.h>=stamp.y+stamp.h)&&
        total.x===received.x&&total.w===received.w&&total.h===received.h);
    }
    const stamp=FormPaper.layout(f).flat().find(s=>s.kind==="logo"&&s.opacity<1);
    const svg=FormPaper.screen([stamp],true);
    const patch=async opacity=>{
      const canvas=await FormPaper.draw([{...stamp,x:0,y:0,w:88,h:88,opacity}],true,1);
      return canvas.getContext("2d").getImageData(0,0,88,88).data;
    };
    const translucent=await patch(stamp.opacity),opaque=await patch(1);
    return {layouts:results,svg:Number(svg.querySelector("image").getAttribute("opacity"))===stamp.opacity,
      pdf:translucent.some((value,i)=>i%4!==3&&value>opaque[i]+10)};
  });
  assert.deepEqual(approvalLayout,{layouts:[true,true,true,true],svg:true,pdf:true});
  console.log("PASS colored vehicle choices, matching payment labels and translucent approval on screen and in print");
  assert.equal(await panel.getByLabel("المشتري",{exact:true}).inputValue(),"زبون ثان");
  console.log("PASS slow form shows progress and a late response cannot replace the newer form");
  assert.equal(await panel.getByRole("button",{name:"كتابة نسخة جديدة",exact:true}).count(),0);
  assert.equal(await page.evaluate(()=>SalesForms.canCopyForm(SalesForms.active)),false);
  assert.equal(await panel.getByLabel("المشتري",{exact:true}).isDisabled(),true);
  assert.equal(await panel.getByRole("button",{name:/^(?:نشر|إنشاء عقد|فورمة جديدة)$/}).count(),0);
  assert.equal(await page.evaluate(()=>localStorage.getItem("contract-auth")),null);
  await openForms();
  await panel.locator(".workspace-menu summary").click();await panel.getByRole("button",{name:"تسجيل الخروج",exact:true}).click();await page.locator("#startupThread form").waitFor();
  dept="hr";
  const hrIds=[];
  const baghdad=new Date(Date.parse(issued)+3*3600000);
  const monthSample=Date.UTC(baghdad.getUTCFullYear(),baghdad.getUTCMonth(),2,12);
  for(let i=0;i<105;i++){
    const id="hr-"+i,when=new Date(monthSample+i*1000).toISOString();
    hrIds.push(id);
    forms.set(id,{id,version:1,published:when,changed:when,branch:i%2?"النجف":"الموصل",company:"bakheet",
      seller_login:i%2?"seller.n":"seller.m",seller_name:"بائع الاختبار",kind:"cash",car:"اختبار",vin:"TEST"+i,total:"3,000",
      approved:i%3?null:when,rejected_at:i%3===1?when:null,data:{buyer:"اختبار كشف "+i,contractType:"cash",total:"3,000",car:"اختبار",vin:"TEST"+i}});
  }
  await login(false);await panel.getByRole("heading",{name:"كشف المبيعات"}).waitFor();
  await panel.locator("tbody tr").first().waitFor();
  assert.equal(await panel.locator("tbody tr").count(),25);
  await panel.getByLabel("تاريخ السجل").selectOption("current");
  const publishedCount=[...forms.values()].filter(f=>f.published).length;
  await panel.locator("tbody tr").nth(publishedCount-1).waitFor();
  assert.equal(await panel.locator("tbody tr").count(),publishedCount);
  assert.equal(await panel.getByRole("button",{name:/فورمة جديدة|مسوداتي|المسودات|الأرشيف/}).count(),0);
  const hrExport=async()=>{
    await panel.locator(".workspace-menu summary").click();
    const download=page.waitForEvent("download");
    await panel.getByRole("button",{name:"تنزيل كشف المبيعات (Excel)"}).click();
    const file=await download;
    assert.match(file.suggestedFilename(),/^كشف المبيعات \d{4}-\d{2}\.xlsx$/);
    // The workbook writer stores XML without compression.
    return fs.readFileSync(await file.path(),"utf8");
  };
  const fullStatement=await hrExport();
  assert.equal((fullStatement.match(/اختبار كشف /g)||[]).length,105);
  assert(!fullStatement.includes("بونص"));
  const hrSeller=panel.getByRole("button",{name:"البائع",exact:true});
  await hrSeller.click();
  await panel.getByRole("checkbox",{name:/seller\.n/}).check();
  await page.keyboard.press("Escape");
  const oneSeller=await hrExport();
  assert.equal((oneSeller.match(/اختبار كشف /g)||[]).length,52);
  assert(oneSeller.includes("seller.n")&&!oneSeller.includes("seller.m"));
  assert(oneSeller.includes("<v>3000</v>")&&oneSeller.includes("معتمدة")&&oneSeller.includes("مرفوضة"));
  const orderByTime=panel.locator("thead .date-order");
  const topSeller=panel.locator("tbody tr").first().locator(".forms-name");
  assert.equal(await topSeller.textContent(),"اختبار كشف 103");
  await orderByTime.click();
  assert.equal(await topSeller.textContent(),"اختبار كشف 1");
  await orderByTime.click();
  assert.equal(await topSeller.textContent(),"اختبار كشف 103");
  const hrRow=panel.getByRole("row").filter({has:page.getByRole("button",{name:"اختبار كشف 1",exact:true})});
  await hrRow.locator(".row-more").click();
  assert.deepEqual(await hrRow.locator(".register-action-list button").allTextContents(),["طباعة"]);
  await page.keyboard.press("Escape");
  await hrRow.getByRole("button",{name:"اختبار كشف 1",exact:true}).click();
  await panel.locator(".sales-paper .form-art").first().waitFor();
  assert(await panel.getByLabel("المشتري",{exact:true}).isDisabled());
  assert(await panel.getByRole("button",{name:"طباعة",exact:true}).isVisible());
  await panel.getByRole("button",{name:"طباعة",exact:true}).click();
  await panel.locator("dialog.forms-output iframe").contentFrame().locator("img").first().waitFor();
  await panel.locator("dialog.forms-output").getByRole("button",{name:"إغلاق"}).click();
  await panel.locator(".workspace-menu summary").click();await panel.getByRole("button",{name:"تسجيل الخروج",exact:true}).click();
  await page.locator("#startupThread form").waitFor();
  for(const id of hrIds)forms.delete(id);
  console.log("PASS HR reads, prints and exports all matching publications across pages with seller identities and numeric prices");
  dept="contracts";await login(false);await page.waitForFunction(()=>typeof startReady!=="undefined"&&startReady);
  assert.equal(await page.locator("#setupDialog").isVisible(),false);
  const archiveRow=panel.getByRole("button",{name:"عقد تجريبي مطبوع",exact:true}),viewer=page.locator("#archiveViewer");
  await page.locator("#salesWorkspace.bk-register").waitFor();
  await serve.collection(panel,"عقود");await archiveRow.waitFor();
  await page.waitForFunction(()=>WorkspaceShell.options&&!WorkspacePosition.restoring&&startReady);
  await page.evaluate(async()=>{await SalesForms.settings(SalesForms.currentTab);Workspace.tab("company");});
  const priority=page.getByLabel("الشركة ذات الأولوية عند إضافة استمارة");
  await priority.selectOption("bakheet");await page.waitForFunction(()=>Cloud.account.formBrandPriority==="bakheet");
  assert.equal(brandPriority,"bakheet");
  await page.evaluate(()=>Workspace.tab("device"));
  const branchesSection=page.locator("#settingsDrawer .settings-option:visible").filter({hasText:"وكلاء الفروع"});
  await branchesSection.getByText("صلاحيات الفرع",{exact:true}).click();
  const exchange=branchesSection.getByRole("checkbox",{name:"استبدال",exact:true});
  await exchange.waitFor();assert(await exchange.isChecked());
  await exchange.uncheck();assert(await branchesSection.getByRole("button",{name:"حفظ",exact:true}).isEnabled());
  await exchange.check();assert(await branchesSection.getByRole("button",{name:"حفظ",exact:true}).isDisabled());
  assert.equal(await branchesSection.getByLabel("عرض الأرشيف",{exact:true}).count(),1);
  await page.evaluate(()=>Workspace.tab("staff"));
  const directory=page.locator("#staffSettings");
  const schedule=directory.getByRole("button",{name:"طلب تغيير كلمة المرور"});
  await schedule.waitFor();assert(await schedule.isDisabled());
  await directory.getByRole("button",{name:"صلاحيات الفروع",exact:true}).click();
  const policy=page.getByRole("dialog",{name:"الصلاحيات الافتراضية للفروع"});
  await policy.getByLabel("الفرع",{exact:true}).selectOption("b");
  const cashPolicy=policy.getByLabel("نقدي",{exact:true});
  await cashPolicy.selectOption("deny");
  await policy.getByRole("button",{name:"حفظ",exact:true}).click();
  await policy.getByText("حُفظت الصلاحيات.",{exact:true}).waitFor();
  assert.deepEqual(permissionProfiles.get("b/").rules,{"contract:cash":false});
  await policy.getByRole("button",{name:"رجوع",exact:true}).click();
  await directory.getByRole("button",{name:"صلاحيات موظف one",exact:true}).click();
  const employeePolicy=page.getByRole("dialog",{name:"صلاحيات موظف one"});
  const employeeCash=employeePolicy.getByLabel("نقدي",{exact:true});
  assert.equal(await employeeCash.locator("xpath=following-sibling::small").textContent(),"محجوب");
  await employeeCash.selectOption("allow");
  await employeePolicy.getByLabel("عرض الأرشيف",{exact:true}).selectOption("deny");
  await employeePolicy.getByRole("button",{name:"حفظ",exact:true}).click();
  await employeePolicy.getByText("حُفظت الصلاحيات.",{exact:true}).waitFor();
  assert.deepEqual(permissionProfiles.get("b/one").rules,{archive:false,"contract:cash":true});
  await employeePolicy.getByRole("button",{name:"رجوع",exact:true}).click();
  console.log("PASS stored branch defaults and per-employee overrides for creation and archive");
  await directory.getByLabel("تحديد موظف one لتغيير كلمة المرور").check();
  await directory.getByLabel("تحديد موظف two لتغيير كلمة المرور").check();
  await schedule.click();await page.locator("#feedbackAccept").click();
  await page.waitForFunction(()=>document.querySelector("#staffSettings .staff-status").textContent.includes("تم تأكيد"));
  assert.deepEqual(scheduled,["one","two"]);
  await page.evaluate(()=>document.getElementById("closeSettings").click());
  console.log("PASS administrator selects and confirms a midnight change for two employees");
  assert.equal(await panel.locator(".shell-identity small").textContent(),"موظف");
  const branchFilter=panel.getByRole("button",{name:"سجل الفرع",exact:true});
  assert.equal(await branchFilter.textContent(),"جميع الفروع");
  assert.equal(await panel.getByText("فرع الإنشاء الافتراضي",{exact:true}).count(),0);
  await branchFilter.click();
  await panel.getByRole("checkbox",{name:"البياع",exact:true}).check();
  await page.keyboard.press("Escape");
  await panel.locator(".register-empty").waitFor();
  await openForms();
  await page.waitForFunction(()=>SalesForms.currentTab==="forms"&&SalesForms.listing);
  assert.equal(await branchFilter.textContent(),"البياع");
  await branchFilter.click();
  await panel.getByRole("group",{name:"سجل الفرع"}).getByRole("button",{name:"مسح التحديد"}).click();
  await page.waitForFunction(()=>!SalesForms.registerBranch&&SalesForms.listing);
  await serve.collection(panel,"عقود");await archiveRow.waitFor();
  console.log("PASS common all-branch selection across archive and forms");
  {
    const branchField=panel.locator('select[data-key="branch"]');
    for(const tab of ["عقود","كتب","نقل ملكية","المسودات","الفورمات"]){
      if(tab==="المسودات")await serve.drafts(panel);
      else if(tab==="الفورمات")await openForms();
      else await serve.collection(panel,tab);
      await page.locator(".bk-books").waitFor();
      assert.deepEqual(await createButtons.evaluateAll(list=>list.map(item=>item.ariaLabel||item.textContent)),["فورمة جديدة","إضافة عقد","إضافة كتاب"],tab);
    }
    const permissions=await page.evaluate(()=>{
      const branches=[{id:"1",name:"البياع"},{id:"2",name:"الدورة"},{id:"3",name:"الموصل"}];
      const manager={role:"employee",branches,branchRoles:{"2":"branch_manager","3":"branch_manager"},defaultFormBranch:"3"};
      const checks=[SalesForms.defaultFormBranch(manager).name,SalesForms.defaultFormBranch({...manager,defaultFormBranch:"stale"}).name];
      const member=Cloud.brands.find(c=>c.id==="bakheet"),previous={...member};
      try{
        Object.assign(member,manager);
        const select=document.createElement("select"),form={company:"bakheet",data:{companyId:"bakheet"},branch:"الدورة",version:2};
        SalesForms.configureBranch(select,form);checks.push([...select.options].map(o=>o.value));
        SalesForms.configureBranch(select,{...form,first_release:"yesterday"});checks.push(select.disabled);
        member.branchRoles={};SalesForms.configureBranch(select,form);checks.push(select.disabled);
        return checks;
      }finally{Object.assign(member,previous);}
    });
    assert.deepEqual(permissions,["الموصل","الدورة",["الدورة","الموصل"],true,true]);
    const oldBranch=await page.evaluate(()=>{const previous=cfg.fixed.branch;cfg.fixed.branch="البياع";return previous;});
    const reservation=await page.evaluate(async()=>{
      const sent=BranchNumbers.send,sample={companyId:"bakheet",recordId:"branch-test"};
      try{
        BranchNumbers.send=async data=>data.numberBranch;
        await BranchNumbers.begin(sample);
        return sample.numberBranch;
      }finally{BranchNumbers.send=sent;}
    });
    assert.equal(reservation,"الدورة");
    await serve.collection(panel,"كتب");
    await serve.newForm(page);
    await branchField.waitFor();assert.equal(await branchField.inputValue(),"الدورة");
    const companyField=panel.locator('select[data-key="companyId"]');
    await companyField.selectOption("imad");
    await page.waitForFunction(()=>!Activity.foreground.has("form-fields"));
    assert.equal(await branchField.inputValue(),"الدورة");
    await companyField.selectOption("bakheet");
    await page.waitForFunction(()=>!Activity.foreground.has("form-fields"));
    await branchField.evaluate(select=>{
      select.value="البياع";
      select.dispatchEvent(new Event("input",{bubbles:true}));
      select.value="الدورة";
    });
    await panel.locator('[data-key="buyer"]').fill("تجربة تغيير الفرع");
    await page.waitForFunction(()=>SalesForms.active?.version===1);
    assert(await branchField.isEnabled());
    const id=await page.evaluate(()=>SalesForms.active.id);
    assert.equal(forms.get(id).branch,"الدورة");
    assert.equal(forms.get(id).data.buyer,"تجربة تغيير الفرع");
    const shell=page.locator("#workspaceHeader");
    await shell.locator(".workspace-menu summary").click();
    await shell.getByRole("button",{name:"الأدوات والإعدادات"}).click();
    await page.locator("#settingsDrawer").waitFor();
    assert(await panel.isHidden());
    await shell.getByRole("button",{name:"رجوع",exact:true}).click();
    await branchField.waitFor();
    assert.equal(await page.evaluate(()=>SalesForms.active.id),id);
    assert.equal(await panel.locator('[data-key="buyer"]').inputValue(),"تجربة تغيير الفرع");
    assert.equal(await shell.count(),1);
    await branchField.selectOption("البياع");
    await page.waitForFunction(()=>SalesForms.active?.version===2);
    assert.equal(forms.get(id).branch,"البياع");
    await page.evaluate(()=>SalesForms.open("forms"));
    await page.evaluate(row=>SalesForms.view(row),{...forms.get(id),company:'bakheet'});
    await branchField.waitFor();assert.equal(await branchField.inputValue(),"البياع");
    await branchField.selectOption("الدورة");
    await page.waitForFunction(()=>SalesForms.active?.version===3);
    assert.equal(forms.get(id).branch,"الدورة");
    await shell.getByRole("button",{name:"رجوع",exact:true}).click();
    await page.waitForFunction(()=>SalesForms.listing&&SalesForms.currentTab==="forms");
    assert(await branchField.isHidden());
    await page.evaluate(()=>SalesForms.open("archive"));
    forms.delete(id);await page.evaluate(previous=>{cfg.fixed.branch=previous;},oldBranch);
    console.log("PASS creation actions across registers, administrator defaults, confirmed form branch changes and manager scopes");
  }
  const attentionForms=[
    ["attention-pending","بانتظار مراجعة الاختبار",{}],
    ["attention-returned","استمارة معادة للاختبار",{rejected_at:issued}],
    ["attention-approved","استمارة معتمدة للاختبار",{approved:issued}],
    ["attention-draft","مسودة فلترة الاختبار",{published:null}],
  ];
  {
    await page.evaluate(()=>{
      const begin=BranchNumbers.begin;
      BranchNumbers.begin=async function(...args){
        BranchNumbers.begin=begin;
        await new Promise(resolve=>{window.releaseNewContract=resolve;});
        try{return await begin.apply(this,args);}
        finally{window.oldContractFinished=true;}
      };
      window.navigationRecord=d.recordId;
    });
    await (await serve.rail(page)).getByRole("button",{name:"إضافة عقد أقساط",exact:true}).click();
    await page.waitForFunction(()=>typeof window.releaseNewContract==="function");
    assert(await page.locator("main.workspace").isHidden());
    assert(await page.locator("#toolbar #workspaceHeader").isVisible());
    await openForms();
    await panel.locator(".forms-register").waitFor();
    assert(await page.evaluate(()=>SalesForms.currentTab==="forms"&&d.recordId===window.navigationRecord));
    assert(await page.locator("main.workspace").isHidden());
    await (await serve.rail(page)).getByRole("button",{name:"إضافة كتاب تخويل قيادة",exact:true}).click();
    await page.waitForFunction(()=>String(d.standaloneBook)==="4"&&!Workbench.switching);
    const bookId=await page.evaluate(()=>d.recordId);
    await page.evaluate(()=>window.releaseNewContract());
    await page.waitForFunction(()=>window.oldContractFinished&&!Activity.foreground.has("open-document"));
    assert.equal(await page.evaluate(()=>d.recordId),bookId);
    assert(await page.locator("main.workspace").isVisible());
    assert.equal(await page.locator("#workspaceHeader").count(),1);
    await serve.collection(page.locator("#workspaceHeader"),"عقود");
    await page.waitForFunction(()=>SalesForms.listing&&SalesForms.currentTab==="archive");
    console.log("PASS switching registers during contract creation never reveals the old editor or opens the late contract");
  }
  for(const [id,buyer,extra] of attentionForms) forms.set(id,{id,kind:"cash",company:"bakheet",
    branch:"الدورة",changed:issued,published:issued,version:1,data:{buyer},...extra});
  await openForms();
  await panel.getByRole("button",{name:attentionForms[0][1],exact:true}).waitFor();
  const approvalFilter=panel.getByRole("button",{name:"الاعتماد",exact:true});
  const filterToggle=panel.getByRole("button",{name:"فلترة",exact:true});
  if(await filterToggle.getAttribute("aria-expanded")==="false")await filterToggle.click();
  await approvalFilter.click();
  await panel.getByRole("checkbox",{name:"تحتاج متابعتي"}).check();
  for(const [,buyer] of attentionForms.slice(0,2))await panel.getByRole("button",{name:buyer,exact:true}).waitFor();
  for(const [,buyer] of attentionForms.slice(2))assert.equal(await panel.getByRole("button",{name:buyer,exact:true}).count(),0);
  await panel.getByRole("group",{name:"الاعتماد",exact:true}).getByRole("button",{name:"مسح التحديد"}).click();
  if(await filterToggle.getAttribute("aria-expanded")==="true")await filterToggle.click();
  for(const [id] of attentionForms)forms.delete(id);
  await serve.collection(panel,"عقود");await archiveRow.waitFor();
  if(await filterToggle.getAttribute("aria-expanded")==="false")await filterToggle.click();
  const signedFilter=panel.getByRole("group",{name:"النسخة الموقعة",exact:true});
  await signedFilter.getByRole("radio",{name:"غير مرفوعة"}).check();await archiveRow.waitFor({state:"hidden"});
  await signedFilter.getByRole("radio",{name:"الكل"}).check();await archiveRow.waitFor();
  await filterToggle.click();
  const externalNames=await page.evaluate(()=>{
    const base={contractType:"external",externalBuyer:"زبون مشتري",externalSeller:"زبون بائع",buyer:"حقل سابق"};
    const row=values=>SalesForms.contractRow({data:{...base,...values}}).buyer;
    return [row({externalSellerCompany:"imad"}),row({externalBuyerCompany:"bakheet"}),
      row({externalBuyerCompany:"bakheet",externalSeller:""}),row({})];
  });
  assert.deepEqual(externalNames,["زبون مشتري","زبون بائع","مستند","زبون مشتري"]);
  contractDraft={record:"picker-demo",version:7,changed:issued,draft:{companyId:"bakheet",recordId:"picker-demo",number:"P-12",buyer:"مسودة اختبار",contractType:"cash",numberBranch:"الدورة"}};
  {
  assert.equal(await panel.getByRole("button",{name:"تعديل مسودة"}).count(),0);
  const openPicker=()=>page.evaluate(()=>Workbench.chooseDraft()),picker=page.locator(".draft-picker");
  const own={id:"own-draft",mine:true,branch:"الدورة",kind:"cash",company:"bakheet",version:1,changed:issued,data:{buyer:"مسودتي"}};
  forms.set(own.id,own);forms.set("foreign",{...own,id:"foreign",mine:false,data:{buyer:"غير متاح"}});
  await openPicker();await picker.getByText("P-12").waitFor();
  assert.equal(await picker.getByText("غير متاح").count(),0);
  await picker.getByText("مسودتي",{exact:true}).waitFor();
  forms.delete(own.id);forms.delete("foreign");
  await picker.getByRole("button",{name:"إلغاء"}).click();
  await picker.waitFor({state:"detached"});
  const resumeDrafts=hold("list");
  const requestedDrafts=page.waitForRequest(r=>r.method()==="POST"&&r.postDataJSON()?.action==="list");
  await openPicker();await requestedDrafts;
  await picker.getByText("P-12").waitFor();assert(await picker.getByRole("button",{name:"فتح"}).first().isDisabled());
  await picker.getByRole("button",{name:"إلغاء"}).click();resumeDrafts();
  await picker.waitFor({state:"detached"});
  await page.waitForFunction(()=>Cloud.pendingLists.size===0);
  await archiveRow.waitFor();assert.equal(await page.evaluate(()=>d.recordId==="picker-demo"),false);
  denyDrafts=true;await openPicker();await picker.getByRole("button",{name:"إعادة المحاولة"}).waitFor();
  assert.equal(await picker.locator("tbody tr").count(),0);
  denyDrafts=false;await picker.getByRole("button",{name:"إعادة المحاولة"}).click();
  await picker.getByText("P-12").waitFor();
  await picker.getByRole("button",{name:"فتح"}).click();
  await page.waitForFunction(()=>d.recordId==="picker-demo"&&!Workbench.switching);
  await page.reload();await page.waitForFunction(()=>typeof startReady!=="undefined"&&startReady&&!WorkspacePosition.restoring&&d.recordId==="picker-demo"&&SalesForms.panel.hidden);
  contractDraft=null;await page.reload();await archiveRow.waitFor();
  assert(await page.evaluate(()=>SalesForms.panel.hidden===false&&d.recordId!=="picker-demo"));
  console.log("PASS scoped draft cache, slow navigation, cancellation, denial, retry and explicit selection");
  }
  await page.evaluate(()=>{
    SalesForms.filterState("archive").period="current";
    const fixture=Array.from({length:31},(_,i)=>SalesForms.contractRow({kind:"printed",id:"bulk-"+i,data:{...fresh(),buyer:"تحديد "+i,recordId:"bulk-"+i,number:String(i)},updatedAt:Date.now()}));
    SalesForms.register("archive",fixture);
  });
  await panel.getByLabel("تحديد جميع نتائج الأرشيف").check();await page.waitForFunction(()=>SalesForms.selected.size===31);
  await panel.getByLabel("تحديد جميع نتائج الأرشيف").uncheck();assert.equal(await page.evaluate(()=>SalesForms.selected.size),0);
  await page.evaluate(()=>SalesForms.open("archive"));await archiveRow.waitFor();
  const releasePreview=hold("read");
  const previousSize=page.viewportSize();await page.setViewportSize({width:390,height:844});
  const signedRow=archiveRow.locator("xpath=ancestor::tr"),signedButton=signedRow.locator(".register-upload");
  await signedRow.getByRole("button",{name:/النسخة الموقّعة مرفوعة/}).waitFor();
  assert.equal(await signedRow.locator("td").nth(1).locator(".register-detail").innerText(),"العدد T-100 · نقدي");
  assert.equal(await signedRow.locator("td").nth(3).locator(".register-detail").innerText(),"شانجان");
  const vinCell=signedRow.locator("td").nth(2),search=panel.getByRole("searchbox",{name:"بحث"});
  for(const term of [archived.printed.vin,"TESTCAR1","XAB123456"]){
    await search.fill(term);assert.equal(await vinCell.innerText(),"XAB123456");
  }
  await search.fill("");
  for(const width of [320,390]){
    await page.setViewportSize({width,height:844});
    assert(await signedRow.evaluate(row=>{
      const box=el=>el.getBoundingClientRect(),check=box(row.querySelector("input")),ordinal=box(row.querySelector("td small")),name=box(row.querySelector(".forms-name"));
      const mid=rect=>rect.top+rect.height/2;
      return check.left>=ordinal.right&&ordinal.left>=name.right&&Math.abs(mid(check)-mid(name))<=2&&Math.abs(mid(ordinal)-mid(name))<=2;
    }),"the checkbox, row number and buyer read right to left on one line at "+width);
  }
  async function assertUploadState(signed){
    assert.deepEqual(await signedButton.locator("svg path").evaluateAll(nodes=>nodes.map(node=>node.getAttribute("d"))),
      [await page.evaluate(s=>Archive.paths[s?"check":"upload"],signed)]);
    const rgb=(await signedButton.locator("svg").evaluate(svg=>getComputedStyle(svg).color)).match(/\d+/g).map(Number);
    assert(signed?rgb[1]>rgb[0]:rgb[0]>rgb[1]);
  }
  await assertUploadState(true);
  const uploadBox=await signedButton.boundingBox();
  assert(uploadBox.height>=44&&uploadBox.width>=44,JSON.stringify(uploadBox));
  const moreBox=await signedRow.locator(".row-more").boundingBox();
  assert(Math.abs(moreBox.y-uploadBox.y)<1&&Math.abs(moreBox.height-uploadBox.height)<1,"matching mobile action heights");
  await signedRow.getByRole("checkbox").check();
  assert(!await viewer.isVisible());await signedRow.getByRole("checkbox").uncheck();
  assert.equal(await signedRow.locator(".register-action-list").count(),0);
  const moreButton=signedRow.getByRole("button",{name:"إجراءات عقد تجريبي مطبوع"});
  await moreButton.click();
  const rowMenu=signedRow.locator(".register-action-list");
  for(const name of ["طباعة","تعديل","حذف من الأرشيف"])assert(await rowMenu.getByRole("button",{name,exact:true}).isVisible());
  await page.keyboard.press("Escape");assert(await moreButton.evaluate(b=>document.activeElement===b));
  const mobileHeight=(await signedRow.boundingBox()).height;
  assert(mobileHeight<94,"mobile archive row height "+mobileHeight+"; "+await signedRow.locator("td").evaluateAll(cells=>cells.map(c=>[c.innerText,c.offsetHeight,getComputedStyle(c).lineHeight]).join(" / ")));
  assert.equal(await signedRow.locator("td").nth(2).evaluate(el=>getComputedStyle(el,"::before").content),"none");
  for(const width of [900,1440]){
    await page.setViewportSize({width,height:900});
    const positions=await signedRow.locator(".register-row-actions").evaluate(actions=>{
      const cell=actions.parentElement.getBoundingClientRect(),buttons=[...actions.children].map(b=>b.getBoundingClientRect());
      return buttons.length===2&&buttons.every(b=>b.left>=cell.left&&b.right<=cell.right&&Math.abs(b.y-buttons[0].y)<1&&Math.abs(b.height-buttons[0].height)<1);
    });
    assert(positions,"all desktop actions fit one row at "+width);
  }
  await signedButton.click();await page.locator("#feedbackCancel").click();
  assert.equal(await page.locator("#signedDialog").isVisible(),false);
  await page.setViewportSize(previousSize);
  const reading=page.waitForRequest(req=>req.method()==="POST"&&req.postDataJSON()?.action==="read");
  await signedRow.locator("td").nth(4).click();await reading;await viewer.getByText("جارٍ فتح المستند").waitFor();
  assert(await page.locator("#viewPrint").isDisabled());await page.locator("#viewClose").click();releasePreview();
  failRead=true;await archiveRow.click();await viewer.getByRole("button",{name:"إعادة المحاولة"}).click();
  await viewer.locator("iframe").waitFor();assert(await page.locator("#viewPrint").isEnabled());
  assert(await page.locator("#viewEdit").isHidden());assert.equal(await page.evaluate(()=>ArchiveOutput.file.size),signedPdf.length);
  const historyButton=viewer.getByRole("button",{name:"سجل المستند"});
  await historyButton.click();
  assert.equal(await historyButton.getAttribute("aria-expanded"),"true");
  const historyItems=viewer.locator("#archiveHistoryEntries li");
  assert.equal(await historyItems.count(),2);
  assert.match(await historyItems.first().innerText(),/رفع نسخة موقّعة.*موظف الأرشيف/s);
  await historyButton.click();
  assert.equal(await viewer.locator("#archiveHistory").isVisible(),false);
  console.log("PASS attention filters and authorized document history in the archive preview");
  await page.reload();await viewer.locator("iframe").waitFor();assert.equal(await page.evaluate(()=>ArchiveOutput.entry.data.recordId),archived.record);
  await page.locator("#viewClose").click();
  // An unsigned revision renders its filled sheets. Completing it uploads exactly
  // the chosen PDF and replaces the preview without reopening the archive.
  archived.signed=false;
  await page.evaluate(()=>SalesForms.open("archive"));await assertUploadState(false);
  const uploads=[];
  await ctx.route("**/functions/v1/contract-access?**",async route=>{
    const req=route.request(),params=new URL(req.url()).searchParams;
    assert.equal(params.get("purpose"),"signed_pdf");assert.equal(params.get("revision"),archived.revision);
    storedPdf=req.postDataBuffer();uploads.push(storedPdf);archived.signed=true;
    await route.fulfill({json:true});
  });
  await archiveRow.click();await viewer.locator(".paper").first().waitFor();
  assert.equal(await viewer.locator("iframe").count(),0);
  await page.locator("#viewSigned").click();
  await page.locator("#signedInput").setInputFiles({name:"signed.pdf",mimeType:"application/pdf",buffer:signedPdf});
  await page.locator("#feedbackAccept").click();await viewer.locator("iframe").waitFor();
  assert.equal(await page.evaluate(()=>ArchiveOutput.file.size),signedPdf.length);
  await page.locator("#viewClose").click();
  assert.deepEqual(uploads,[signedPdf]);await assertUploadState(true);
  await signedButton.click();await page.getByRole("button",{name:"إعادة رفع",exact:true}).click();
  await page.locator("#signedClose").click();assert.deepEqual(uploads,[signedPdf]);
  await signedButton.click();await page.getByRole("button",{name:"إعادة رفع",exact:true}).click();
  sample.addPage();const replacement=Buffer.from(await sample.save());
  await page.locator("#signedInput").setInputFiles({name:"corrected.pdf",mimeType:"application/pdf",buffer:replacement});
  await page.locator("#feedbackAccept").click();assert.deepEqual(uploads,[signedPdf,replacement]);
  await archiveRow.click();await viewer.locator("iframe").waitFor();
  assert.equal(await page.evaluate(()=>ArchiveOutput.file.size),replacement.length);
  await viewer.getByRole("button",{name:"عرض الفورمة",exact:true}).click();
  const originalForm=viewer.locator(".archived-form").first();
  await originalForm.waitFor();assert((await originalForm.textContent()).includes(archived.printed.buyer));
  await viewer.getByRole("button",{name:"عرض النسخة الموقّعة",exact:true}).click();
  await viewer.locator("iframe").waitFor();
  assert.equal(await page.evaluate(()=>ArchiveOutput.file.size),replacement.length);
  await page.locator("#viewClose").click();
  console.log("PASS signed upload state, replacement, cancellation and single-line desktop actions");
  const releaseRegister=hold("forms_list");
  const listing=page.waitForRequest(req=>req.method()==="POST"&&req.postDataJSON()?.action==="forms_list");
  await openForms();await listing;
  await panel.locator(".loading-state").filter({hasText:"جارٍ تحميل سجل الاستمارات"}).waitFor();
  await serve.drafts(panel);releaseRegister();
  await panel.getByRole("heading",{name:"مسودات العقود والكتب"}).waitFor();
  console.log("PASS pending register navigation, archive close, retry and signed document display");
  await openForms();
  const row=panel.getByRole("row").filter({has:page.getByRole("button",{name:"زبون أول",exact:true})});
  await row.getByRole("button",{name:"بانتظار الاعتماد"}).click();
  await panel.getByLabel("القرار",{exact:true}).selectOption({label:"رفض"});
  await panel.getByLabel("سبب الرفض").fill("تجربة إلغاء القرار");
  await panel.getByRole("button",{name:"إلغاء",exact:true}).click();
  assert.equal([...forms.values()].some(f=>f.approved||f.rejected_at),false);
  await panel.getByRole("button",{name:"زبون أول",exact:true}).click();
  await panel.getByRole("button",{name:"مراجعة الاستمارة"}).click();await panel.getByLabel("ملاحظة الاعتماد").fill("تم تدقيق الاستمارة");await panel.getByRole("button",{name:"تأكيد الاعتماد"}).click();await panel.getByRole("button",{name:"زبون أول",exact:true}).click();
  await panel.locator("#workspaceHeader").getByRole("button",{name:"كتابة عقد",exact:true}).click();await page.waitForFunction(()=>!Services.home && d.recordId==="fixture-contract");
  const attachments=page.locator("#contractPaper").getByRole("button",{name:"عرض المرفقات"});
  await attachments.click();
  const galleryDialog=page.getByRole("dialog",{name:"مرفقات الاستمارة",exact:true});
  await galleryDialog.locator("img").first().waitFor();assert.equal(await galleryDialog.getByRole("img").count(),2);
  await galleryDialog.getByRole("button",{name:"صورة المركبة",exact:true}).click();await page.locator(".form-photo-inspect img").waitFor();
  assert.equal(await page.locator(".form-photo-inspect").getByRole("button",{name:"تبديل الصورة"}).count(),0);
  await page.locator(".form-photo-inspect").getByRole("button",{name:"رجوع"}).click();await galleryDialog.getByRole("button",{name:"إغلاق"}).click();
  console.log("PASS converted contract opens read-only form photos beside the portrait");
  const sellerBox=page.locator('#contractPaper [data-key="formSellerId"]');
  assert.equal(await sellerBox.inputValue(),savedSeller.id);
  assert.equal(await sellerBox.locator("option:checked").textContent(),savedSeller.name);
  assert(await page.evaluate(name=>cfg.fixed.organizer!==d.formSellerName&&normalizeData(d).formSellerName===name,savedSeller.name));
  console.log("PASS converted contract retains the selected seller independently of its organizer");
  assert.equal(await page.locator("#buyer").inputValue(),"زبون أول");console.log("PASS supervisor approval and populated, editable contract");
  await page.locator('#contractPaper [data-key="companyId"]').selectOption("imad");
  await page.waitForFunction(()=>typeof startReady!=="undefined" && startReady && printedCompany(d)==="imad" && d.companyId==="bakheet" && d.recordId==="fixture-contract");
  assert.equal(await page.locator("#buyer").inputValue(),"زبون أول");
  console.log("PASS changing a contract draft to another authorized company");
  await serve.collection(page,"عقود");
  const tabs=panel.getByRole("navigation",{name:"مساحة العمل"});
  await page.waitForFunction(()=>SalesForms.displayedRows?.some(r=>r.entry?.kind==="printed"));
  const conflict=await page.evaluate(async()=>{
    const row=SalesForms.displayedRows.find(r=>r.entry.kind==="printed"),ask=Feedback.ask;
    Cloud.versions.set(row.entry.data.recordId,97);
    Feedback.ask=async()=>true;
    try{await SalesForms.deleteRows([row],false);}
    catch(error){return error.status;}
    finally{Feedback.ask=ask;}
  });
  assert.equal(conflict,409);assert.deepEqual(removalAttempts,[[archived.revision,archived.version]]);
  await serve.collection(tabs,"نقل ملكية");
  const transferRow=panel.getByRole("row").filter({hasText:"مشتري النقل"});
  await transferRow.waitFor();
  const scanUpload=transferRow.locator(".register-upload");
  assert.equal(await scanUpload.getAttribute("data-signed"),"false");
  await scanUpload.click();
  const scan=page.locator("#signedDialog"),save=scan.locator("#signedFinish"),device=scan.locator("#signedDevice"),block=page.locator(".operation-wait:modal");
  assert((await save.boundingBox()).x>(await device.boundingBox()).x);
  await page.evaluate(()=>{
    const c=document.createElement("canvas");c.width=80;c.height=100;
    ContractFiles.shots=[c.toDataURL("image/jpeg")];ContractFiles.showShots();
  });
  assert((await save.boundingBox()).x>(await device.boundingBox()).x);
  let finishUpload,failScan=true,attempts=0;
  await page.route("**/functions/v1/contract-access?**",async route=>{
    const p=new URL(route.request().url()).searchParams;
    assert.equal(p.get("transfer"),ownership.id);assert.equal(p.get("revision"),"");attempts++;
    await new Promise(r=>{finishUpload=r;});
    await route.fulfill(failScan?{status:503,json:{error:"تعذّر الحفظ"}}:{json:true});
  });
  for(const failed of [true,false]){
    failScan=failed;finishUpload=null;
    await save.click();await block.waitFor();
    const deadline=Date.now()+10000;
    while(!finishUpload&&Date.now()<deadline)await new Promise(r=>setTimeout(r,15));
    assert(finishUpload,"saving a scanned page should start an upload");
    assert(await block.evaluate(el=>el.contains(document.elementFromPoint(innerWidth/2,innerHeight/2))));
    await page.keyboard.press("Escape");assert(await block.isVisible());
    finishUpload();await page.locator("#feedbackAccept").click();await block.waitFor({state:"detached"});
    if(failed){assert(await scan.isVisible());assert.equal(await scan.locator(".capture-thumbnail").count(),1);}
  }
  await page.unroute("**/functions/v1/contract-access?**");
  assert.equal(attempts,2);await scan.waitFor({state:"hidden"});
  assert.equal(await scanUpload.getAttribute("data-signed"),"true");
  console.log("PASS orphan QR upload, blocked publication and scan saving, recoverable failure and confirmation");
  assert.equal(await page.locator(".bk-rail .bk-nested").getByText("نقل الملكية",{exact:true}).locator("..").getAttribute("aria-current"),"page");
  assert.deepEqual(await panel.getByRole("columnheader").allTextContents(),["ت","الزبون","الشاصي","المنظّم","آخر مسح","التاريخ والوقت","الإجراء"]);
  const link=await page.evaluate(()=>{
    const row=SalesForms.displayedRows.find(r=>r.ownership);
    const source={cloudRevision:"rev",data:{companyId:"bakheet",recordId:"variant",standaloneBook:"12001",bookTitle:"نقل ملكية من زبون لآخر"}};
    const variant=SalesForms.ownershipRow({id:"variant-qr",standalone:true,page_id:12001,page_ids:[12001,100000001],revision_id:"rev",sheet_key:"book:12001/100000001",record:"variant",company:"bakheet",branch:"الدورة",fields:[]},source);
    source.cloudSigned=true;
    const unsigned=SalesForms.registerSigned({...variant,ownership:{...variant.ownership,signed:false}});
    return {embedded:row.source,standalone:variant.source===source,usesFullEntry:variant.entry===source,unsigned};
  });
  assert.deepEqual(link,{embedded:null,standalone:true,usesFullEntry:true,unsigned:false});
  await panel.getByRole("searchbox",{name:"بحث"}).fill("TEST-TRANSFER");
  await page.reload();await transferRow.waitFor();
  assert.equal(await panel.getByRole("searchbox",{name:"بحث"}).inputValue(),"TEST-TRANSFER");
  await transferRow.getByRole("button",{name:"معتمد",exact:true}).click();
  await page.getByRole("dialog").getByRole("button",{name:/تأكيد|نعم|موافق/}).click();
  await transferRow.getByRole("button",{name:"غير معتمد",exact:true}).waitFor();
  await panel.getByRole("searchbox",{name:"بحث"}).fill("");
  assert.equal(await page.locator("#manageQr").count(),0);
  console.log("PASS ownership uses archive columns, search and in-row approval");
  await panel.locator(".workspace-menu summary").click();
  await panel.getByRole("button",{name:"ماسح الباركود"}).click();
  const reader=page.locator(".reader-window[open]"),camera=reader.locator(".qr-camera");
  await camera.locator("video[data-playing]").waitFor();
  assert.equal(await reader.locator("iframe").count(),0);
  assert.equal(await camera.getByRole("button").count(),1);
  const originalSize=page.viewportSize();
  for(const size of [originalSize,{width:390,height:800}]){
    await page.setViewportSize(size);
    const geometry=await camera.evaluate(el=>{
      const v=el.querySelector("video"),frame=el.getBoundingClientRect(),video=v.getBoundingClientRect();
      return [getComputedStyle(v).objectFit,getComputedStyle(v).visibility,Math.round(video.width-frame.width),
        Math.round(video.height-frame.height),Math.round(frame.width-innerWidth),Math.round(frame.bottom-innerHeight)];
    });
    assert.deepEqual(geometry,["cover","visible",0,0,0,0]);
    const pixels=(await camera.screenshot()).toString("base64");
    assert(await page.evaluate(async png=>{
      const img=new Image();img.src="data:image/png;base64,"+png;await img.decode();
      const canvas=document.createElement("canvas");canvas.width=canvas.height=50;
      const ctx=canvas.getContext("2d");ctx.drawImage(img,0,0,50,50);
      return [[1,1],[48,1],[48,48]].every(([x,y])=>ctx.getImageData(x,y,1,1).data[0]>230);
    },pixels),"the live feed reaches the corners without black bars");
  }
  await page.setViewportSize(originalSize);
  await page.evaluate(()=>window.paintReaderCode());
  await reader.getByRole("heading",{name:"مرفوض",exact:true}).waitFor();
  assert.equal(scans.length,1);
  assert.match(scans[0].scanId,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  assert.deepEqual(scans[0],{action:"qr_read",company:"bakheet",id:ownership.id,scanId:scans[0].scanId});
  assert.equal(await page.evaluate(()=>window.cameraOpens),1);
  assert.equal(await page.evaluate(()=>window.readerTrack.readyState),"ended");
  const picture=await page.evaluate(()=>window.qrPicture.split(",")[1]);
  const scanImage={name:"code.png",mimeType:"image/png",buffer:Buffer.from(picture,"base64")};
  const standalone=await ctx.newPage();
  await standalone.goto(server.url+"reader/index.html");
  await standalone.getByText(/اسمح باستخدام الكاميرا/).waitFor();
  assert(await standalone.getByRole("button",{name:"قراءة صورة من الجهاز"}).isVisible());
  await standalone.locator("#qrImage").setInputFiles(scanImage);
  await standalone.getByRole("heading",{name:"مرفوض",exact:true}).waitFor();
  await standalone.close();
  const publicPage=await ctx.newPage(),url=server.url+"reader/index.html?id="+ownership.id;
  await publicPage.goto(url);const publicState=publicPage.locator("#verdict");
  assert.equal(await publicPage.getByRole("link").count(),0);
  await publicPage.getByRole("heading",{name:"مرفوض",exact:true}).waitFor();
  assert.equal(await publicPage.evaluate(()=>window.cameraOpens),0);
  const logoPath=async reader=>{
    const logo=reader.locator("#issuer img");
    return logo.evaluate(async img=>{await img.decode();return new URL(img.currentSrc).pathname;});
  };
  const brandAssets=await page.evaluate(()=>Object.fromEntries(seed.config.companies.map(c=>[c.id,c.imageValues.headerLogo])));
  assert((await logoPath(reader)).endsWith("/"+brandAssets.bakheet));
  assert.equal(await logoPath(reader),await logoPath(publicPage));
  ownership.brand={code:"imad",name:"عماد الأرض"};
  const style=el=>{const css=getComputedStyle(el),[r,g]=css.color.match(/\d+/g).map(Number);return [r>g,css.fontWeight,css.fontFamily];};
  assert.deepEqual(await reader.locator("#verdict").evaluate(style),await publicState.evaluate(style));
  assert.equal(await publicPage.locator("#details dd").count(),0);
  const cases=await page.evaluate(()=>{
    return [["نقل ملكية تجار",18003,""],["نقل ملكية من زبون لآخر",12001,"زبون جديد"],["كتاب نقل الملكية",0,"مشتري عادي"]].map(([name,id,buyer])=>{
      const el=document.createElement("div"),node={qrFields:["buyer","vin","model","color","number","plate","cashTransferNote","organizer"]};
      DocumentQR.draw(el,node,id,{externalBuyer:"الطرف السابق",buyer,vin:"TESTVIN12345678901",model:"2026",color:"أبيض",
        number:"71",plate:"11 A12345",cashTransferNote:id===12001?"تُراجع الوكالة":"",organizer:"منظّم تجريبي"},false,{id,name});
      return JSON.parse(el.dataset.qrPayload).fields;
    });
  });
  assert.deepEqual(cases.map(fs=>fs.slice(0,3).map(f=>f.label)),[["التاجر","المشتري","الشاصي"],["المشتري القديم","الزبون الجديد","الشاصي"],["المشتري","الشاصي","الموديل"]]);
  const originalFields=ownership.fields;ownership.approved=true;
  for(const [i,fields] of cases.entries()){
    ownership.fields=fields;await publicPage.reload();await publicPage.getByRole("heading",{name:"معتمد",exact:true}).waitFor();
    const parties=[["فارغ","الطرف السابق"],["زبون جديد","الطرف السابق"],["مشتري عادي"]][i];
    assert.deepEqual(await publicPage.locator("#details dd").allTextContents(),["71",...parties,"11 A12345","TESTVIN12345678901","2026","أبيض",i===1?"تُراجع الوكالة":"-","منظّم تجريبي"]);
    const grid=await publicPage.locator("#details").evaluate(el=>{
      const [number,buyer]=[...el.children].map(child=>child.getBoundingClientRect());
      const [red,green]=getComputedStyle(el.querySelector('[data-field="note"] dd')).color.match(/\d+/g).map(Number);
      return number.top===buyer.top&&number.left>buyer.left&&red>green;
    });
    assert(grid,"number and buyer share the RTL row, and the transfer note is red");
  }
  assert((await logoPath(publicPage)).endsWith("/"+brandAssets.imad));
  ownership.brand={code:"added",name:"شركة اختبار",logo:brandAssets.bakheet};
  await publicPage.reload();await publicPage.getByRole("heading",{name:"معتمد",exact:true}).waitFor();
  assert((await logoPath(publicPage)).endsWith("/"+brandAssets.bakheet));
  await publicPage.goto(server.url+"reader/index.html?id=invalid");assert(await publicPage.locator("#issuer").isHidden());
  delete ownership.brand;
  ownership.approved=false;ownership.fields=originalFields;await publicPage.close();
  assert.equal(scans.length,1,"public image and link checks do not send staff scans");
  const closeScannedReader=async (page,reader)=>{
    const refreshed=page.waitForResponse(r=>r.url().endsWith("/functions/v1/contract-access")&&
      r.request().method()==="POST"&&r.request().postDataJSON().action==="ownership_list");
    await reader.getByRole("button",{name:"العودة للعقود"}).click();
    await refreshed;
  };
  await closeScannedReader(page,reader);
  await page.waitForFunction(()=>SalesForms.listing);await transferRow.waitFor();
  console.log("PASS authenticated camera scan, anonymous public verification and refresh of the same archive");
  await serve.collection(panel,"كتب");
  assert.equal(await archiveRow.count(),0);
  await serve.collection(panel,"عقود");await archiveRow.waitFor();
  await panel.locator(".workspace-menu summary").click();
  await panel.getByRole("button",{name:"سحب كشف",exact:true}).click();
  const report=page.getByRole("dialog",{name:"تصدير كشف"});
  await report.getByRole("button",{name:"السجل",exact:true}).click();
  await report.getByRole("checkbox",{name:"العقود",exact:true}).check();
  await report.getByRole("button",{name:"السجل",exact:true}).click();
  await report.getByLabel("الزبون أو الشاصي أو العدد").fill("عقد تجريبي مطبوع");
  const exported=page.waitForEvent("download");await report.getByRole("button",{name:"تنزيل Excel"}).click();
  const workbook=await exported;assert.equal(workbook.suggestedFilename(),"كشف.xlsx");
  assert(fs.readFileSync(await workbook.path()).includes(Buffer.from("عقد تجريبي مطبوع")));
  const picker=(await serve.rail(page)).locator(".bk-books");
  await picker.getByRole("button",{name:"إضافة كتاب تخويل قيادة"}).waitFor();
  assert.equal(await picker.getByText("كتب معلقة").count(),0);
  assert.deepEqual(await page.locator(".bk-rail .bk-template-list:not(.bk-books) .bk-template").allTextContents(),["كاش","أقساط","استبدال","خارجي","ترشيح"]);
  const desktopSize=page.viewportSize();
  await page.setViewportSize({width:390,height:800});
  const finishNumber=hold("number");
  const startedNumber=page.waitForRequest(req=>req.method()==="POST"&&req.postDataJSON()?.action==="number");
  await (await serve.rail(page)).getByRole("button",{name:"إضافة عقد أقساط",exact:true}).click();
  await startedNumber;assert(await page.locator(".workspace").isHidden());finishNumber();
  await page.waitForFunction(()=>!!d.number&&!Services.home&&SalesForms.panel.hidden);
  await page.locator(".workspace").waitFor();
  await checkNarrowEntry(page.locator("#contractPaper form-paper-viewer"));
  await page.setViewportSize(desktopSize);
  await checkWheel(page.locator("#contractPaper form-paper-viewer"));
  async function copyCurrent(book){
    const oldNumber=await page.evaluate(()=>d.number);
    const original=await page.evaluate(()=>({issued:!!d.rewriteRevision,vin:d.vin}));
    const source=await page.evaluate(async()=>{
      d.vin="ORIGINAL-VIN";d.tableData={sample:[{qty:"2"}]};d.notes="تفاصيل تجريبية";
      await Services.flush();return d.recordId;
    });
    const toggle=page.locator("#workspaceHeader .workspace-menu summary");
    assert.equal(await page.locator("#feedbackDialog[open]").count(),0,
      await page.locator("#feedbackDialog").textContent());
    await toggle.click();
    assert.equal(await page.locator("#documentActions #issueDocument").isVisible(),!original.issued);
    assert.equal(await page.locator("#documentActions").getByRole("button",{name:"تكبير الاستمارة"}).count(),0);
    assert.equal(await page.locator("#paperActionDock").isVisible(),!book);
    assert.equal(await page.locator("#contractPaper form-paper-viewer > nav").count(),0);
    assert.equal(await page.locator("#fillPanel .document-create, #fillPrint, #bookPrint").count(),0);
    await page.locator("#copyDocument").click();
    await page.waitForFunction(id=>d.recordId!==id&&!Workbench.switching,source);
    assert.notEqual(await page.evaluate(()=>d.number),oldNumber);
    assert(await page.evaluate(()=>!d.rewriteRevision&&!$("issueDocument").hidden));
    assert.deepEqual(await page.evaluate(()=>[d.standaloneBook,d.notes,d.vin,d.tableData.sample[0].qty,Object.keys(d.verificationCodes).length,d.pendingQr.length]),[book,"تفاصيل تجريبية","ORIGINAL-VIN","2",0,0]);
    await page.evaluate(()=>{d.vin="COPY-VIN";Services.saveCurrent(d);return Services.flush();});
    const retained=await page.evaluate(id=>Services.library.entries.filter(e=>e.data.recordId===id).map(e=>[e.kind,e.data.vin]),source);
    assert.deepEqual(retained,original.issued?[["printed",original.vin]]:[["draft","ORIGINAL-VIN"]]);
  }
  assert(await page.evaluate(()=>{
    const originalRows=cfg.provinceAgents,branch=d.numberBranch;
    try{
      cfg.provinceAgents=[{branch:"النجف",name:"وكيل تجريبي",agencyNo:"POA-29",agencyDate:"2026-01-23",agencyFrom:"كاتب العدل"}];d.numberBranch="النجف";
      const values=context();d.numberBranch="الدورة";
      return values.agent==="وكيل تجريبي"&&values.agencyNo==="POA-29"&&values.agencyDate===dateLabel("2026-01-23")&&values.agencyFrom==="كاتب العدل"&&!context().agent;
    }finally{cfg.provinceAgents=originalRows;d.numberBranch=branch;}
  }),"contract uses the assigned branch mandate in its printed fields");
  const paper=page.locator("#contractPaper");
  const sellerRules=await page.evaluate(()=>["external","cash","installment","exchange"].map(contractType=>Boolean(SalesForms.sellerMessage({...d,standaloneBook:"",contractType,formSellerId:""}))));
  assert.deepEqual(sellerRules,[false,true,true,true],"only a purchase can proceed without an assigned seller");
  await paper.locator('select[data-key="formSellerId"]').selectOption("seller-example");
  assert.deepEqual(await page.evaluate(()=>[d.formSellerId,d.formSellerName]),["seller-example","بائع تجريبي"]);
  await paper.locator('[data-key="buyer"]').fill("عقد مباشر");await paper.locator('[data-key="buyer"]').press("Tab");
  assert.equal(await page.evaluate(()=>d.buyer),"عقد مباشر");
  await page.evaluate(()=>{
    const frameFor=SalesForms.formPrintFrame;
    SalesForms.formPrintFrame=function(parent,direct){
      const frame=frameFor.call(this,parent,direct);
      if(direct)frame.contentWindow.print=()=>{
        window.editorPrintCalls=(window.editorPrintCalls||0)+1;
        window.readyPrintSheets=[...frame.contentDocument.images].map(img=>img.complete&&img.naturalWidth>0);
      };
      return frame;
    };
    const layout=FormPaper.layout;
    FormPaper.layout=function(form,options){
      if(!options?.contract)window.lastPrintedFormBuyer=form.data.buyer;
      return layout.call(this,form,options);
    };
  });
  const formsBeforePrint=forms.size,issuesBeforePrint=issuedLetters.size;
  const formMenu=page.locator("#workspaceHeader .workspace-menu summary"),formActions=page.locator("#paperActions");
  await formMenu.click();
  assert(await formActions.getByRole("button",{name:"تكبير الاستمارة"}).isVisible());
  assert(await formMenu.evaluate(b=>b.getBoundingClientRect().left<innerWidth/4));
  assert.equal(await page.locator("#canvas .preview-controls, #workspaceHeader .workspace-navigation:visible, #paperActionsToggle:visible").count(),0);
  await formActions.getByRole("button",{name:"طباعة الفورمة",exact:true}).click();
  await page.waitForFunction(()=>window.editorPrintCalls===1);
  assert.equal(await page.evaluate(()=>window.lastPrintedFormBuyer),"عقد مباشر");
  assert(await page.evaluate(()=>window.readyPrintSheets.length>0&&window.readyPrintSheets.every(Boolean)));
  assert.equal(await page.locator("dialog.forms-output").count(),0);
  assert.equal(forms.size,formsBeforePrint);
  assert.equal(issuedLetters.size,issuesBeforePrint);
  assert.equal(await page.locator("#printResultDialog").isVisible(),false);
  await page.locator("iframe.native-form-print").evaluate(f=>f.contentWindow.dispatchEvent(new Event("afterprint")));
  assert.equal(await page.locator("iframe.native-form-print").count(),0);
  console.log("PASS direct editor print opens a single native print dialog with the populated form");
  const editorId=await page.evaluate(()=>d.recordId);
  await formMenu.click();await formActions.getByRole("button",{name:"نشر الفورمة",exact:true}).click();
  await page.waitForFunction(()=>document.querySelector("#saveStatus").textContent.includes("بانتظار الاعتماد"));
  assert.equal(forms.get(editorId).data.buyer,"عقد مباشر");
  const serial=await page.evaluate(()=>d.number);
  forms.get(editorId).approved=issued;
  await paper.locator('[data-key="buyer"]').fill("تصحيح عقد مباشر");
  await formMenu.click();await formActions.getByRole("button",{name:"تحديث الفورمة المنشورة"}).click();
  await page.getByRole("dialog").getByRole("button",{name:/نعم|موافق|تأكيد/}).click();
  await page.waitForFunction(()=>SalesForms.editorPublication.state.version===2);
  assert.equal(forms.get(editorId).approved,null);assert.equal(forms.get(editorId).data.buyer,"تصحيح عقد مباشر");
  assert.equal(forms.size,formsBeforePrint+1);assert.equal(issuedLetters.size,issuesBeforePrint);
  assert.deepEqual(await page.evaluate(()=>[d.recordId,d.number,Services.home]),[editorId,serial,false]);
  console.log("PASS publishing and correcting a direct form stays in the same open contract");

  await paper.locator('[data-key="car"]').click();
  await paper.getByRole("option",{name:/CS15/}).click();
  assert((await page.evaluate(()=>d.car)).includes("CS15"));
  assert.equal(await paper.locator('[data-key^="extras."][data-key$=".amount"]').count(),4);
  const first=paper.locator('[data-key="extras.0.amount"]');await first.fill("90000");await first.press("Tab");assert.equal(await page.evaluate(()=>d.extras[0].amount),"90000");
  await first.fill("");await first.press("Tab");assert.equal(await page.evaluate(()=>d.extras.some(r=>r.enabled)),false);
  await page.evaluate(()=>{cfg.requiredFields=["vin"];Workspace.markMissing(calculate(d));});
  assert.equal(await paper.locator('[data-key="vin"]').getAttribute("aria-invalid"),"true");
  await paper.locator('[data-key="vin"]').fill("DUMMY-VIN");await paper.locator('[data-key="vin"]').press("Tab");
  await page.waitForFunction(()=>!document.querySelector('#contractPaper [data-key="vin"]').hasAttribute("aria-invalid"));
  assert(await paper.locator('[data-key="buyer"]').evaluate(el=>{
    const css=getComputedStyle(el);return css.backgroundImage==="none"&&css.backgroundColor==="rgba(0, 0, 0, 0)";
  }),"paper cells must remain transparent in the active theme");
  const fieldStyles=await page.evaluate(()=>{
    const scope=ContractTemplates.scopeKey(),base=cfg.design.documentLayouts||{},opts=base[scope]||{};
    cfg.design.documentLayouts={...base,[scope]:{...opts,paperFields:{...opts.paperFields,buyer:{label:"المشتري المختار",size:21,ink:"#294555"}}}};
    try{
      const make=contract=>FormPaper.layout({data:d,branch:cfg.fixed.branch},{contract}).flat().find(s=>s.key==="buyer");
      const normal=make(true),sales=make(false);
      return [normal.label,normal.size,normal.ink,sales.label,sales.size,sales.ink];
    }finally{cfg.design.documentLayouts=base;}
  });
  assert.deepEqual(fieldStyles,["المشتري المختار",21,"#294555","المشتري المختار",21,"#294555"]);
  console.log("PASS shared entry labels, font and ink in sales and contract forms");
  console.log("PASS direct creation, archive sections, payment slots and required field validation");
  await copyCurrent("");
  // The built-in print dialog confirms a contract separately from printing the form alone.
  const directRecord=await page.evaluate(()=>d.recordId);
  const submitted=[];
  const captureIssue=req=>{if(req.method()==="POST"&&req.url().includes("/functions/v1/contract-access")){
    const p=req.postDataJSON();if(p.action==="issue"&&p.record===directRecord)submitted.push(p);
  }};
  page.on("request",captureIssue);
  const returnFromPrinter=()=>page.evaluate(()=>{Services.beforePrint();return Services.afterPrint();});
  assert.equal(submitted.length,0);
  numbers.set(directRecord,"805");
  await page.evaluate(async()=>{
    d.numberRequest="804";d.numberUnconfirmed=true;
    await BranchNumbers.verify(d,true);
    clearTimeout(Services.timer);
    Services.pendingData=clone(d);
    Services.draftConflict={record:d.recordId,error:Object.assign(Error("stale draft"),{status:409})};
  });
  assert.equal(await page.evaluate(()=>d.number),"805");
  await returnFromPrinter();
  assert.equal(await page.locator("#printResultDialog").count(),0);
  assert.equal(submitted[0].data.number,"805");assert.match(submitted[0].printRequest,/^[0-9a-f-]{36}$/);
  assert.equal(await page.evaluate(()=>Services.draftConflict),null);
  assert.equal(submitted.length,1);assert.equal(submitted[0].confirmedPrint,true);assert.equal(submitted[0].data.buyer,await page.evaluate(()=>d.buyer));
  assert.equal(await page.evaluate(()=>Services.issueSnapshot().confirmedPrint),false);
  page.off("request",captureIssue);
  console.log("PASS printing auto-publishes the contract form, export alone does not");
  await paper.locator('[data-key="buyer"]').fill("تعديل محفوظ في التبويب");
  await page.reload();
  await page.waitForFunction(record=>typeof startReady!=="undefined"&&startReady&&!WorkspacePosition.restoring&&
    SalesForms.panel.hidden&&d.recordId===record&&d.rewriteRevision==="issued-"+record,directRecord);
  assert.equal(await paper.locator('[data-key="buyer"]').inputValue(),"تعديل محفوظ في التبويب");
  assert(await page.locator("#printShortcut").getAttribute("aria-label").then(s=>s.includes("استبدال")));
  assert.equal(await page.locator("#archiveViewer").isVisible(),false);
  console.log("PASS reloading an issued contract reopens the editor and restores its pending changes");

  await ctx.grantPermissions(["notifications"],{origin:new URL(server.url).origin});
  let sendAlert=false,readThrough=0,alertReads=0,alertHead=9001;
  await ctx.route("**/functions/v1/contract-access",async route=>{
    const msg=route.request().postDataJSON();
    if(msg.action==="alerts_seen"){readThrough=msg.through;return route.fulfill({json:[]});}
    if(msg.action!=="alerts")return route.fallback();
    alertReads++;
    const head=Math.min(alertHead,Number(msg.beforeId||Infinity)-1);
    const list=Array.from({length:Math.max(0,Math.min(25,head-8969))},(_,i)=>({id:head-i,kind:"approved",seen:head-i<=readThrough||head-i<9001,branch:"الدورة",created_at:"2026-11-28T11:00:00Z",details:{publisher:"موظف تجريبي",car:"مركبة "+(head-i),vin:"X1234567LABVIN772",price:"10000"}}));
    for(const r of list)if(r.id===9001||r.id===9000)r.kind=r.id===9001?"updated":"published";
    return route.fulfill({json:sendAlert?list:[]});
  });
  await page.evaluate(async()=>{
    await navigator.serviceWorker.ready;
    FormInbox.installed=()=>true;
    localStorage.setItem(FormInbox.preference(),"on");
    FormInbox.deliveryError="اختبار انقطاع مزود الإشعارات";
    await FormInbox.refresh();
  });
  const worker=ctx.serviceWorkers().find(w=>new URL(w.url()).pathname.endsWith("/sw.js"));
  assert(worker,"notification worker is active");
  await worker.evaluate(()=>{
    self.shownForTest=0;
    const show=self.registration.showNotification.bind(self.registration);
    self.registration.showNotification=async(...args)=>{
      const sent=await show(...args);
      if(args[1]?.tag==="form-alert-9001"){
        self.shownForTest++;
        self.deliveredForTest=args[1].body;
      }
      return sent;
    };
  });
  sendAlert=true;
  await page.evaluate(()=>FormInbox.refresh());
  // Check the successful native delivery even when Windows dismisses it immediately.
  const deliveryDeadline=Date.now()+7000;
  while(!await worker.evaluate(()=>self.shownForTest)&&Date.now()<deliveryDeadline)await page.waitForTimeout(40);
  assert.equal(await worker.evaluate(()=>self.shownForTest),1);
  assert.match(await worker.evaluate(()=>self.deliveredForTest),/^تم تعديل الفورمة · موظف تجريبي/);
  await page.evaluate(async()=>{for(const n of await (await navigator.serviceWorker.ready).getNotifications())n.close();});
  await page.waitForFunction(async()=>(await (await navigator.serviceWorker.ready).getNotifications({tag:"form-alert-9001"})).length===0);
  assert.equal(await page.evaluate(async()=>{await FormInbox.refresh();return FormInbox.lastAlert;}),9001);
  // Delivery providers can repeat an event after dismissal. Measure actual show calls
  // as Windows may briefly report an already-closed notification from its shell.
  await worker.evaluate(()=>displayAlert({id:9001,kind:"approved"}));
  assert.equal(await worker.evaluate(()=>self.shownForTest),1);
  await page.evaluate(()=>FormInbox.open());assert.equal(readThrough,9001);
  assert(await page.locator("[data-alert-count]").evaluateAll(items=>items.every(i=>!i.textContent.trim())));
  const inbox=page.locator("#accountInbox");
  assert.equal(await inbox.locator('.inbox-entry[data-event="updated"] strong').textContent(),"تم تعديل الفورمة");
  assert.equal(await inbox.locator('.inbox-entry[data-event="published"] strong').textContent(),"تم نشر فورمة");
  assert.equal(await inbox.locator(".inbox-entry").count(),10);
  assert.match(await inbox.locator(".inbox-entry small").first().textContent(),/موظف تجريبي/);
  assert(!(await inbox.innerText()).includes("LABVIN772"));
  assert(!(await inbox.innerText()).includes("الشاصي"));assert(!(await inbox.innerText()).includes("السعر"));
  await inbox.getByRole("button",{name:"إظهار المزيد"}).click();assert.equal(await inbox.locator(".inbox-entry").count(),20);
  await inbox.getByRole("button",{name:"إظهار المزيد"}).click();await inbox.locator(".inbox-entry").nth(29).waitFor();assert.equal(await inbox.locator(".inbox-entry").count(),30);
  await page.evaluate(()=>window.firstCard=document.querySelector("#accountInbox .inbox-entry"));
  alertHead++;await page.evaluate(()=>FormInbox.refresh());
  assert(await page.evaluate(()=>document.querySelectorAll("#accountInbox .inbox-entry")[1]===window.firstCard));
  const reads=alertReads;await page.keyboard.press("Escape");await page.evaluate(()=>FormInbox.open());
  assert.equal(alertReads,reads);assert.equal(await inbox.locator(".inbox-entry").count(),10);
  assert.equal(await page.locator("#accountInbox h2,#accountInbox dialog").count(),0);
  await page.keyboard.press("Escape");assert.equal(await page.locator("#accountInbox").count(),0);
  console.log("PASS device notification during provider failure, with no repeat after dismissal");
  await page.evaluate(()=>SalesForms.open("forms"));
  await panel.locator(".workspace-menu summary").click();await panel.getByRole("button",{name:"تسجيل الخروج",exact:true}).click();
  clerk=true;await login(false);
  await page.waitForFunction(()=>typeof startReady!=="undefined"&&startReady&&SalesForms.listing);
  await openForms();
  await serve.newForm(page);
  const clerkCompany=panel.locator('[data-key="companyId"]');
  await clerkCompany.waitFor();
  assert.equal(await clerkCompany.inputValue(),"bakheet");
  assert.equal(await page.getByRole("dialog",{name:"اختر شركة المركبة"}).count(),0);
  const sellerInput=panel.locator('select[data-key="formSellerId"]');
  await sellerInput.waitFor();
  assert(await page.evaluate(()=>!!SalesForms.sellerMessage(SalesForms.active.data)));
  await sellerInput.selectOption("seller-example");
  assert(await page.evaluate(()=>!SalesForms.sellerMessage(SalesForms.active.data)&&SalesForms.active.data.formSellerId==="seller-example"));
  await page.evaluate(()=>SalesForms.open("forms"));
  const linked=panel.getByRole("row").filter({has:page.getByRole("button",{name:"زبون أول",exact:true})});
  const unlinked=panel.getByRole("row").filter({has:page.getByRole("button",{name:"زبون ثان",exact:true})});
  const writeContract=unlinked.getByRole("button",{name:"كتابة عقد",exact:true});
  await writeContract.waitFor();
  for(const viewport of [{width:390,height:844},desktop]){
    await page.setViewportSize(viewport);
    assert(await writeContract.evaluate(button=>{
      const range=document.createRange();range.selectNodeContents(button);
      const glyphs=range.getBoundingClientRect(),box=button.getBoundingClientRect();
      return glyphs.width>0&&box.width>=glyphs.width&&box.width-glyphs.width<32&&glyphs.height<=box.height+1;
    }),"conversion button fits the text on one line");
  }
  await linked.getByRole("button",{name:"فتح العقد",exact:true}).click();
  await viewer.locator("iframe").waitFor();await page.locator("#viewClose").click();
  await panel.getByRole("button",{name:"زبون ثان",exact:true}).click();
  await panel.locator("#workspaceHeader").getByRole("button",{name:"كتابة عقد",exact:true}).waitFor();
  await page.evaluate(()=>SalesForms.open("archive"));
  await (await serve.rail(page)).getByRole("button",{name:"إضافة كتاب نقل ملكية",exact:true}).click();
  await page.waitForFunction(()=>d.standaloneBook==="0"&&!document.documentElement.hasAttribute("data-opening-document"));
  const reservation=await page.evaluate(()=>[d.recordId,d.number]);
  await page.reload();await page.waitForFunction(()=>typeof startReady!=="undefined"&&startReady&&d.standaloneBook==="0"&&!WorkspacePosition.restoring);
  assert.deepEqual(await page.evaluate(()=>[d.recordId,d.number]),reservation);
  await page.evaluate(()=>{window.print=()=>{window.printedId=d.recordId;};Feedback.ask=async()=>true;});
  await page.locator("#printShortcut").click();
  await page.waitForFunction(()=>window.printedId&&window.printedId===d.recordId);
  await page.locator("#bookCompany").selectOption("imad");
  await page.waitForFunction(()=>!Services.changingCompany&&printedCompany(d)==="imad");
  assert.deepEqual(await page.evaluate(()=>[d.recordId,d.number]),reservation);
  await page.evaluate(()=>prepareDocumentOutput(true));
  assert.equal(issuedLetters.get(reservation[0])?.printCompanyId,"imad");
  await page.locator("#bookCompany").selectOption("bakheet");
  await page.waitForFunction(()=>!Services.changingCompany&&printedCompany(d)==="bakheet");
  assert.deepEqual(await page.evaluate(()=>[d.recordId,d.number]),reservation);
  await page.evaluate(()=>{window.printedId=null;});
  await page.locator("#printShortcut").click();
  await page.locator("#archiveRewriteActions").getByRole("button",{name:"طباعة واستبدال",exact:true}).click();
  await page.waitForFunction(()=>window.printedId===d.recordId);
  await page.locator("#bookCompany").selectOption("none");
  await page.waitForFunction(()=>!Services.changingCompany&&d.bookNoCompany);
  await page.locator("#bookCompany").selectOption("bakheet");
  await page.waitForFunction(()=>!Services.changingCompany&&!d.bookNoCompany);
  assert.deepEqual(await page.evaluate(()=>[d.recordId,d.number]),reservation);
  console.log("PASS letterhead changes keep the reservation after issue");
  await copyCurrent("0");
  console.log("PASS contracts employee can open a linked issued contract, write from published forms and print the ownership letter");
  staleContract=await page.evaluate(async()=>{await Services.flush();return d.recordId;});
  await page.evaluate(async()=>{
    d.buyer="تعديل عقد مرفوض";
    saveDraft();
    await Services.flush().catch(e=>{if(e.status!==409)throw e;});
    d.buyer="أحدث تعديل للعقد";
    saveDraft();
    await Services.flush().catch(e=>{if(e.status!==409)throw e;});
  });
  const jsonReady=page.waitForEvent("download");
  await page.evaluate(()=>ContractFiles.save());
  const conflictExport=JSON.parse(fs.readFileSync(await (await jsonReady).path(),"utf8"));
  assert.equal(conflictExport.data.buyer,"أحدث تعديل للعقد");
  assert.equal(conflictExport.data.recordId,staleContract);
  assert.deepEqual(conflictAttempts,["form_save","draft"]);
  await page.waitForFunction(()=>document.getElementById("saveStatus").textContent.includes("تعديلاتك"));
  console.log("PASS a stale contract edit is retained and exported without a second write");
  await page.evaluate(()=>{
    // A pending server save must never prevent a local export of the open editor.
    Services.flush=async()=>{throw Object.assign(Error("Service unavailable"),{status:503});};
    d.buyer="Unsaved offline export";
    Services.pendingData=clone(d);
  });
  const [localDownload]=await Promise.all([
    page.waitForEvent("download"),
    page.evaluate(()=>document.getElementById("exportShortcut").onclick()),
  ]);
  const localExport=JSON.parse(fs.readFileSync(await localDownload.path(),"utf8"));
  assert.equal(localExport.data.buyer,"Unsaved offline export");
  assert.equal(localExport.data.recordId,staleContract);
  assert.equal(await page.evaluate(()=>Services.pendingData?.buyer),"Unsaved offline export");
  console.log("PASS local JSON export retains pending edits when the service is unavailable");
  assert.deepEqual(errors,[]);console.log("PASS sales autosave, publication, remembered login, combined PDF and read-only finance view");
  dept="agent";
  const agentContext=await browser.newContext();
  try{
    await agentContext.route("**/functions/v1/contract-access",contractAccess);
    const agentPage=await agentContext.newPage();
    await agentPage.goto(server.url+"?agent-archive=1");
    const auth=agentPage.locator("#startupThread form");
    await auth.locator("[name=username]").fill("agent");
    await auth.locator("[name=password]").fill("fixture");
    await auth.locator("[name=remember]").check();
    await auth.getByRole("button",{name:"تسجيل الدخول"}).click();
    const agentPanel=agentPage.locator("#salesWorkspace"),agentBranch=agentPanel.getByLabel("تصفية حسب الفرع");
    await agentPanel.getByText("نقل ملكية تجار · النجف",{exact:true}).waitFor();
    await agentPanel.locator("thead .date-order").click();
    assert.equal(await agentPanel.locator("th[aria-sort]").getAttribute("aria-sort"),"ascending");
    assert.equal(await agentBranch.inputValue(),"");
    await agentBranch.selectOption("النجف");
    await agentPage.waitForFunction(()=>SalesForms.agentRows?.length===1&&SalesForms.agentRows[0].branch==="النجف");
    await agentPage.reload();
    await agentPanel.getByText("نقل ملكية · الدورة",{exact:true}).waitFor();
    assert.equal(await agentPanel.locator("th[aria-sort]").getAttribute("aria-sort"),"descending");
    assert.equal(await agentBranch.inputValue(),"");
    assert.equal(await agentPanel.locator("tbody tr").count(),2);
    await agentPage.evaluate(()=>{navigator.mediaDevices.getUserMedia=async()=>{throw new DOMException("denied","NotAllowedError");};});
    await agentPanel.getByRole("button",{name:"قارئ الباركود"}).click();
    const agentReader=agentPage.locator(".reader-window[open]");
    await agentReader.locator("#qrImage").setInputFiles(scanImage);
    await agentReader.getByRole("heading",{name:ownership.approved?"معتمد":"مرفوض",exact:true}).waitFor();
    await closeScannedReader(agentPage,agentReader);
    assert.equal(scans.length,2);
    assert.notEqual(scans[1].scanId,scans[0].scanId,"a new reader session starts a fresh scan");
    assert.equal(await agentBranch.inputValue(),"");
  }finally{await agentContext.close();}
  console.log("PASS agent branch filter starts with all branches and refreshes after a scan even without a filter");
 }finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
