// Real file: page, hosted origin, login screen and service worker. Only the API is a fixture.
const assert=require("node:assert/strict"),fs=require("node:fs/promises"),os=require("node:os"),path=require("node:path");
const {pathToFileURL}=require("node:url"),{chromium}=require("playwright"),serve=require("./server.cjs");
(async()=>{
 const server=await serve(path.resolve(process.env.CONTRACT_TEST_BUILD||"dist"),{cleanUrls:process.env.TEST_CLOUDFLARE==="1"}),temp=await fs.mkdtemp(path.join(os.tmpdir(),"contracts-offline-upload-"));
 const browser=await chromium.launch({channel:process.env.TEST_BROWSER_CHANNEL||"msedge"});
 const writes=new Map(),numbers=new Map();let logins=0,rejectDraft=false;
 const account={userId:"employee",name:"موظف تجريبي",formsWorkspace:true,companies:[{id:"bakheet",name:"لؤلؤة البخيت",sharedBrand:true,role:"administrator",department:"contracts",branches:[{id:"branch",name:"الدورة"}],branchRoles:{}}]};
 async function context(){
   const ctx=await browser.newContext({acceptDownloads:true});
   await ctx.route("**/*",route=>route.request().url().startsWith(server.url)||route.request().url().startsWith("file:")?route.continue():route.abort());
   await ctx.route(/\/(?:functions\/v1|api)\/contract-access$/,async route=>{
     const p=route.request().postDataJSON();let result;
     const cookie=route.request().url().endsWith("/api/contract-access"),sessionKey="cookie."+"a".repeat(32);
     if(p.action==="login"){logins++;result={account,...(cookie?{sessionKey}:{access_token:"fixture",refresh_token:"refresh"}),expires_at:Date.now()/1000+3600};}
     else if(p.action==="session")result=account;
     else if(p.action==="number"){assert.equal(p.offline,true);if(!numbers.has(p.record))numbers.set(p.record,p.label||"1-F");result={number:numbers.get(p.record)};}
     else if(["draft","form_save"].includes(p.action)){
       assert.equal(route.request().headers().authorization,"Bearer "+(cookie?sessionKey:"fixture"));assert.equal(p.version,0);
       if(rejectDraft)return route.fulfill({status:403,json:{error:"لا يملك الحساب صلاحية حفظ المستند."}});
       const key=p.record||p.id;if(writes.has(key))assert.deepEqual({...p.data,updatedAt:0},{...writes.get(key).data,updatedAt:0});
       writes.set(key,p);result={version:1};
     }else if(["forms_list","list","alerts","agent_directory","form_sellers"].includes(p.action))result=[];
     else if(p.action==="form_brand_preference")result="imad";
     else if(p.action==="layouts")result={revision:"0",layouts:{}};
     else if(p.action==="layout_revision")result="0";
     else result={};
     await route.fulfill({json:result});
   });
   return ctx;
 }
 async function login(page,remember=false){
   const f=page.locator("#startupThread form");await f.locator("[name=username]").fill("employee");await f.locator("[name=password]").fill("fixture123");
   if(remember)await f.locator("[name=remember]").check();
   await f.getByRole("button",{name:"تسجيل الدخول",exact:true}).click();
 }
 async function local(ctx,file){
   const page=await ctx.newPage();await page.goto(pathToFileURL(file).href);await page.waitForFunction(()=>typeof startReady!=="undefined"&&startReady);
   await page.locator("#setupBranch").fill("الدورة");await page.locator("#setupOrganizer").fill("موظف تجريبي");await page.locator("#setupTitle").fill("العقود");
   await page.locator("#setupForm button").click();
   await page.locator("#setupDialog").waitFor({state:"hidden"});return page;
 }
 async function edit(page,type,name){
   if(type==="form"){
     await page.locator("#offlineNewForm").click();
     const picker=page.getByRole("dialog",{name:"فورمة جديدة"});
     await picker.locator(".bk-quick-option").first().waitFor();
     assert.deepEqual(await picker.locator(".bk-quick-option").allTextContents(),["نقد","أقساط","استبدال","خارجي"]);
     await picker.getByRole("button",{name:"استبدال"}).click();
     await page.locator('#contractPaper [data-key="buyer"]').waitFor();
     assert(await page.evaluate(()=>d.offlineSalesForm&&d.contractType==="exchange"&&d.plateCompanyMode==="auto"&&d.companyId===SalesForms.preferredBrand()));
   }else await page.evaluate(type=>Services.createContract(type==="book"?4:undefined),type);
   await page.evaluate(name=>{d.buyer=name;d.vin="DUMMY123456789";buildInputs();render();},name);
 }
 async function send(page){
   const menu=page.locator("#documentActions");
   if(!await menu.evaluate(el=>el.matches(":popover-open")))await page.locator("#documentActionsToggle").click();
   const [opened]=await Promise.all([page.context().waitForEvent("page"),menu.getByRole("button",{name:"رفع إلى الموقع",exact:true}).click()]);
   await opened.getByRole("heading",{name:"هل توافق على رفع الملف إلى الموقع؟"}).waitFor();
   return opened;
 }
 const approve=page=>page.getByRole("button",{name:"موافق، ارفع الملف",exact:true}).click();
 const success=p=>p.getByRole("heading",{name:"تم الرفع إلى الموقع",exact:true}).waitFor({timeout:45000});
 try{
   const ctx=await context(),site=await ctx.newPage();await site.goto(server.url);await login(site);
   await site.waitForFunction(()=>typeof startReady!=="undefined"&&startReady);await site.evaluate(()=>navigator.serviceWorker.ready);
   await assert.rejects(site.evaluate(()=>OfflineTransfer.validate({kind:"form",json:JSON.stringify({
     format:"contracts-data",version:1,origin:"offline",
     data:{companyId:"bakheet",numberBranch:"الدورة",recordId:"transfer",standaloneBook:0}
   })})),/لا يمكن حفظ الكتاب/);
   const [download]=await Promise.all([site.waitForEvent("download"),site.evaluate(()=>OfflineEdition.download())]);const file=path.join(temp,"contracts.html");await download.saveAs(file);
   const off=await local(ctx,file);await edit(off,"book","كتاب تجريبي");
   assert(await off.evaluate(async()=>{
     const [font]=await document.fonts.load('600 16px "Cairo"',"المركبة");
     const vehicle=BakheetDesk.vehicle("شانجان UNI-T",true),logo=BakheetDesk.logo();
     await Promise.all([vehicle.decode(),logo.decode()]);
     return font?.status==="loaded"&&[vehicle,logo].every(img=>img.src.startsWith("data:")&&img.naturalWidth>0);
   }),"offline edition embeds its workspace font, logo and car photos");
   const rollover=await off.evaluate(async()=>{
     const original=today;
     try{
       const claim=async(recordId,numberBranch)=>{
         const data={recordId,numberBranch,contractDate:"2026-12-30"};
         await BranchNumbers.begin(data);
         return [data.number,data.numberYear];
       };
       today=()=>"2080-12-31";
       const first=await claim("year-a","الدورة");
       const second=await claim("year-b","الدورة");
       today=()=>"2081-01-01";
       return [first,second,await claim("year-c","الدورة"),await claim("year-d","النجف")];
     }finally{today=original;}
   });
   assert.deepEqual(rollover,[["1-F",2080],["2-F",2080],["1-F",2081],["1-F",2081]]);
   console.log("PASS offline counters reset by branch and Baghdad year without using document dates");
   const cancelled=await send(off);assert.equal(writes.size,0);assert.equal(numbers.size,0);
   await cancelled.getByRole("button",{name:"إلغاء",exact:true}).click();await cancelled.waitForURL(server.url);await cancelled.close();
   assert.equal(writes.size,0);assert.equal(numbers.size,0);
   const letter=await send(off);await letter.getByText(/كتاب تجريبي/).waitFor();await approve(letter);await success(letter);await letter.close();assert.equal(logins,1);
   const book=[...writes.values()][0];assert.equal(book.data.standaloneBook,"4");assert.equal(book.data.buyer,"كتاب تجريبي");assert(book.data.number.endsWith("-F"));
   const repeated=await send(off);await approve(repeated);await success(repeated);await repeated.close();assert.equal(writes.size,1);
   console.log("PASS confirmation and cancellation before write; signed-in workspace receives a file-origin book and repeat without another login or duplicate");
   const guest=await context(),other=await local(guest,file);await edit(other,"form","استمارة تجريبية");
   const paper=other.locator("#contractPaper");
   assert.equal(await paper.locator('[data-key="contractType"]').inputValue(),"exchange");
   await paper.locator('[data-key="exchangeOldDebt"]').fill("ذمة تجريبية");
   await paper.locator('[data-key="formInstallmentNote"]').fill("اختبار بداية الجدول");
   assert(await paper.locator('[data-key="firstDate"]').isVisible());
   assert(await paper.locator('[data-key="formSellerName"]').isEditable());
   assert.equal(await paper.locator('[data-key="exchangeTransferLetter"]').count(),0);
   await paper.locator('[data-key="formInstallmentNote"]').blur();
   const form=await send(other);await approve(form);await form.getByLabel("اسم المستخدم | Username",{exact:true}).waitFor();assert.equal(writes.size,1);
   await form.reload();await login(form,true);await success(form);await form.close();assert.equal(logins,2);
   const sale=[...writes.values()].find(x=>x.action==="form_save");assert.equal(sale.data.buyer,"استمارة تجريبية");assert.equal(sale.branch,"الدورة");assert.equal(sale.data.contractType,"exchange");assert.equal(sale.data.exchangeOldDebt,"ذمة تجريبية");assert.equal(sale.data.formInstallmentNote,"اختبار بداية الجدول");
   await edit(other,"contract","عقد تجريبي");const contract=await send(other);await approve(contract);await success(contract);await contract.close();assert.equal(logins,2);
   assert.equal(writes.size,3);assert([...writes.values()].some(p=>p.action==="draft"&&p.data.buyer==="عقد تجريبي"&&!p.data.standaloneBook));
   console.log("PASS login resumes the same form after reload; remembered session uploads a contract");
   await edit(other,"contract","مسودة لاختبار إعادة المحاولة");rejectDraft=true;
   const denied=await send(other);await approve(denied);await denied.getByRole("heading",{name:"تعذّر رفع المستند"}).waitFor();assert.equal(writes.size,3);
   rejectDraft=false;await denied.getByRole("button",{name:"إعادة المحاولة",exact:true}).click();await success(denied);await denied.close();assert.equal(writes.size,4);
   console.log("PASS failed save reports no success and retries the original draft after recovery");
   const forged=await guest.newPage();await forged.goto(server.url+"index.html?offline-upload=00000000-0000-4000-8000-000000000001");
   await forged.getByRole("heading",{name:"تعذّر رفع المستند"}).waitFor();assert.equal(writes.size,4);
   console.log("PASS unsolicited upload link creates no record");
   await guest.close();
   // Previously downloaded HTML opens the same site through its embedded upload control.
   await off.evaluate(site=>{
     const frame=document.createElement("iframe");frame.id="oldEdition";frame.src=site+"offline-send.html";
     frame.style.cssText="position:fixed;inset:0;z-index:99999";document.body.append(frame);
     addEventListener("message",event=>{
       if(event.source!==frame.contentWindow||event.origin!==new URL(site).origin)return;
       if(event.data.type==="offline-control-ready")frame.contentWindow.postMessage({type:"offline-label",label:"رفع الكتاب القديم"},event.origin);
       if(event.data.type==="offline-request")frame.contentWindow.postMessage({type:"offline-snapshot",id:event.data.id,upload:{kind:"document",json:ContractFiles.pack(d)}},event.origin);
     });
   },server.url);
   const [legacy]=await Promise.all([ctx.waitForEvent("page"),off.frameLocator("#oldEdition").getByRole("button",{name:"رفع الكتاب القديم"}).click()]);
   await legacy.getByRole("heading",{name:"هل توافق على رفع الملف إلى الموقع؟"}).waitFor();
   await approve(legacy);await success(legacy);assert.equal(writes.size,4);
   await legacy.close();
   console.log("PASS previously downloaded offline edition confirms the same JSON import");
   // An employee reopens a converted draft and loses connectivity while printing.
   // Exercise the actual download buttons and the generated standalone HTML.
   const recovery=await context();
   try{
     const editor=await recovery.newPage(),offline=await local(recovery,file);
     // The offline copy opened last. Drive the same foreground tab a user
     // would see so the browser schedules animation frames for the menu.
     await editor.bringToFront();
     const draft={recordId:"from-form",companyId:"bakheet",numberBranch:"الدورة",number:"327",
       // Compare snapshots of the same document, even across a minute boundary.
       contractTime:"10:00",manualContractTime:true,contractDate:"2026-12-16",manualContractDate:true,
       contractType:"installment",buyer:"مسودة من فورمة",vin:"DUMMYVIN123",total:"22000000",deposit:"10000000",
       payment:"500000",count:"24",formSellerName:"البائع التجريبي",formSellerId:"employee",
       firstDate:"2027-01-16",firstAuto:false,plateCompanyMode:"auto"};
     let release,started,requests=0,receipt;
     const sending=new Promise(resolve=>started=resolve);
     const stalled=new Promise(resolve=>release=resolve);
     await editor.route(/\/(?:functions\/v1|api)\/contract-access$/,async route=>{
       const p=route.request().postDataJSON();
       if(p.action==="list")return route.fulfill({json:[{record:draft.recordId,draft,changed:new Date().toISOString(),version:1}]});
       if(p.action==="form_convert")return route.fulfill({json:{record:draft.recordId,state:"draft"}});
       if(p.action==="draft")return route.fulfill({json:{version:p.version+1}});
       if(p.action==="issue"){
         requests++;started();await stalled;
         assert(p.printRequest&&p.confirmedPrint);
         receipt??=p.printRequest;assert.equal(p.printRequest,receipt);assert.equal(p.data.number,"327");
         return route.fulfill({status:requests===1?503:504,json:{}});
       }
       return route.fallback();
     });
     await editor.goto(server.url);await login(editor);await editor.waitForFunction(()=>typeof startReady!=="undefined"&&startReady);
     await editor.evaluate(()=>SalesForms.openConverted({id:"f1",company:"bakheet",version:1}));
     await editor.evaluate(()=>SalesForms.open("drafts"));
     await editor.locator("#salesWorkspace .forms-name").filter({hasText:draft.buyer}).click();
     const customer=editor.locator('#contractPaper [data-key="buyer"]');
     await customer.fill("آخر تعديل قبل الطباعة");
     const downloadFrom=async parent=>{
       const [file]=await Promise.all([editor.waitForEvent("download",{timeout:4000}),parent.getByRole("button",{name:"تنزيل JSON",exact:true}).click({timeout:3500})]);
       return JSON.parse(await fs.readFile(await file.path(),"utf8"));
     };
     await editor.locator("#workspaceHeader .workspace-menu > summary").click();
     const fromMenu=await downloadFrom(editor.locator("#documentActions"));
     assert.equal(fromMenu.data.buyer,"آخر تعديل قبل الطباعة");
     await editor.evaluate(()=>{Services.beforePrint();Services.afterPrint();});
     assert.equal(await editor.locator("#printResultDialog").count(),0);
     await Promise.race([sending,new Promise((_,reject)=>{setTimeout(()=>reject(Error("Issue did not start")),10000).unref();})]);
     const pending=editor.locator(".operation-wait:modal");
     assert(await pending.isVisible());assert.equal(await pending.locator(".document-json").count(),0);
     assert.equal(requests,1);
     release();
     const error=editor.locator("#feedbackDialog:modal");
     await error.waitFor();assert.match(await error.innerText(),/الخدمة غير متاحة/);
     await recovery.setOffline(true);
     const failed=await downloadFrom(error);
     assert.deepEqual(failed,fromMenu);assert.equal(requests,1);
     await recovery.setOffline(false);
     await error.getByRole("button",{name:"إعادة المحاولة",exact:true}).click();
     await error.getByText(/انتهت المهلة قبل تأكيد الأرشفة/).waitFor();
     assert.equal(requests,2);
     await error.locator("#feedbackCancel").click();
     await recovery.setOffline(true);
     await editor.evaluate(()=>Services.printPending);
     await customer.fill("آخر تعديل دون اتصال");
     await editor.locator("#workspaceHeader .workspace-menu > summary").click();
     const copy=await downloadFrom(editor.locator("#documentActions"));
     assert.equal(copy.data.buyer,"آخر تعديل دون اتصال");
     await offline.bringToFront();
     const chooser=offline.waitForEvent("filechooser");
     await offline.locator("#offlineOpenJSON").click();
     await (await chooser).setFiles({name:"export.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(copy))});
     await offline.waitForFunction(()=>!Services.home&&d.number==="327-F",{},{timeout:5000});
     const imported=await offline.evaluate(async()=>{
       let printed=false;
       window.print=()=>{printed=true;};Feedback.ask=async()=>true;Feedback.notice=async msg=>{throw Error(msg);};
       await prepareDocumentOutput(false);
       return {data:d,ready:BranchNumbers.readyToPrint(d),printed};
     });
     assert(imported.printed);
     assert(imported.ready);assert.notEqual(imported.data.recordId,draft.recordId);
     for(const [key,v] of Object.entries(draft))if(!["recordId","number","buyer"].includes(key))assert.equal(imported.data[key],v,key);
     assert.equal(imported.data.buyer,copy.data.buyer);
     console.log("PASS clean waiting screen, JSON available after failure, same receipt after 503, 504 and offline -F printing");
   }finally{await recovery.close();}
   // Rights can change while the download menu is open. Use the server's current grants.
   const member=account.companies[0];
   member.role="employee";
   member.documentAccess={"الدورة":{archive:false,defaults:{contracts:false,books:false},overrides:{"contract:cash":true,"book:184101":true}}};
   await site.evaluate(()=>{
     const layouts=cfg.design.documentLayouts??={};
     layouts[SheetLibrary.catalogScope]={...SheetLibrary.catalogLayout(),pages:[],variableRules:{
       previewCash:{label:"قيمة تجريبية",scope:"contract:cash",source:"formula",expression:"total - deposit",format:"money"},
       previewExternal:{label:"للخارجي فقط",source:"text",scope:"contract:external",text:"خارجي"},
       vin:{label:"الشاصي",source:"native",text:"{{value}} {{previewCash}}",marks:[{start:10,end:25,bold:true,color:"#aa2434"}]}
     }};
   });
   const [limited]=await Promise.all([site.waitForEvent("download"),site.evaluate(()=>OfflineEdition.download())]);
   const limitedFile=path.join(temp,"limited.html");await limited.saveAs(limitedFile);
   const restricted=await local(ctx,limitedFile);
   assert.deepEqual(await restricted.evaluate(()=>seed.offlineCatalog),["book:184101","contract:cash"]);
   assert.deepEqual(await restricted.evaluate(()=>Object.keys(seed.config.design.documentLayouts)),["contract:cash"]);
   assert.deepEqual(await restricted.evaluate(()=>seed.config.extraPages.map(p=>p.id)),[]);
   assert.deepEqual(await restricted.evaluate(()=>Array.from($("archiveContractType").options,o=>o.value)),["cash"]);
   assert.deepEqual(await restricted.evaluate(()=>BookModels.types().map(b=>b.id)),[184101]);
   assert.deepEqual(await restricted.evaluate(()=>Workbench.bookChoices().map(b=>b[0])),["فتح حساب"]);
   assert.notEqual(await restricted.evaluate(()=>KEY),await off.evaluate(()=>KEY));
   await restricted.locator("#offlineNewForm").click();
   const allowedForms=restricted.getByRole("dialog",{name:"فورمة جديدة"});
   await allowedForms.locator(".bk-quick-option").first().waitFor();
   assert.deepEqual(await allowedForms.locator(".bk-quick-option").allTextContents(),["نقد"]);
   await allowedForms.getByRole("button",{name:"إغلاق"}).click();
   assert.ok(await restricted.evaluate(()=>Services.home));
   await restricted.locator("#workNew").click();
   await restricted.waitForFunction(()=>d.contractType==="cash"&&!Services.home);
   assert.deepEqual(await restricted.evaluate(()=>{
     const prior=d;try{
       d={...prior,total:"900000",cashReceived:"400000",vin:"TEST"};
       const values=context();
       return [Object.hasOwn(VariableRules.rules(),"previewExternal"),values.vin,
         values[VariableRules.ink]?.vin?.at(-1)?.bold,values[VariableRules.ink]?.vin?.at(-1)?.color];
     }finally{d=prior;}
   }),[false,"TEST 500,000",true,"#aa2434"]);
   console.log("PASS downloaded cash template resolves its permitted display formulas, bold and color and omits restricted rules");
   assert(await restricted.evaluate(()=>App.displayPages.some(p=>p.id===1&&p.nodes.length>10)));
   assert.deepEqual(await restricted.evaluate(()=>Array.from($("archiveContractType").options).filter(o=>!o.hidden&&!o.disabled).map(o=>o.value)),["cash"]);
   assert.equal(await restricted.evaluate(()=>Cloud.canCreateDocument({...d,numberBranch:"فرع غير مخول"})),false);
   await assert.rejects(restricted.evaluate(()=>Services.createContract(4)),/غير متاح/);
   await assert.rejects(restricted.evaluate(()=>BranchNumbers.verify({...d,offlineSalesForm:true,contractType:"installment"})),/غير متاح/);
   await restricted.evaluate(()=>Services.createContract(184101));
   await restricted.locator("#bookInput-bankName").waitFor();
   assert.equal(await restricted.locator("#bookInput-bankName").inputValue(),"مصرف نور العراق الاسلامي");
   await restricted.evaluate(()=>Services.createContract(undefined,false,true));
   await restricted.locator('#contractPaper [data-key="buyer"]').waitFor();
   assert.equal(await restricted.evaluate(()=>d.contractType),"cash");
   assert.deepEqual(await restricted.locator('#contractPaper [data-key="contractType"] option').evaluateAll(options=>options.map(o=>o.value)),["cash"]);
   member.documentAccess["الدورة"].overrides={};
   await assert.rejects(site.evaluate(()=>OfflineEdition.download()),/لا توجد عقود/);
   member.documentAccess["الدورة"].overrides={"book:4":true};
   const [booksOnly]=await Promise.all([site.waitForEvent("download"),site.evaluate(()=>OfflineEdition.download())]);
   const bookFile=path.join(temp,"books.html");await booksOnly.saveAs(bookFile);
   const writer=await local(ctx,bookFile);
   assert(await writer.locator("#workNew").isHidden());
   assert(await writer.locator("#offlineNewForm").isHidden());
   assert(await writer.locator("#workLetter").isVisible());
   await writer.evaluate(()=>Services.createContract(4));
   assert.equal(await writer.locator("#bookType option").count(),1);
   assert.deepEqual(await writer.evaluate(()=>[App.displayPages[0].id,d.standaloneBook]),[4,"4"]);
   console.log("PASS refreshed permissions, employee override, restricted file and forms, isolated drafts, empty grants");
 }finally{await browser.close();server.close();await fs.rm(temp,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
