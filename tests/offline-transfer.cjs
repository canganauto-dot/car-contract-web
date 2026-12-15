// Real file: page, hosted origin, login screen and service worker. Only the API is a fixture.
const assert=require("node:assert/strict"),fs=require("node:fs/promises"),os=require("node:os"),path=require("node:path");
const {pathToFileURL}=require("node:url"),{chromium}=require("playwright"),serve=require("./server.cjs");
(async()=>{
 const server=await serve(path.resolve(process.env.CONTRACT_TEST_BUILD||"dist")),temp=await fs.mkdtemp(path.join(os.tmpdir(),"contracts-offline-upload-"));
 const browser=await chromium.launch({channel:process.env.TEST_BROWSER_CHANNEL||"msedge"});
 const writes=new Map(),numbers=new Map();let logins=0,rejectDraft=false;
 const account={userId:"employee",name:"موظف تجريبي",formsWorkspace:true,companies:[{id:"bakheet",name:"لؤلؤة البخيت",sharedBrand:true,role:"administrator",department:"contracts",branches:[{id:"branch",name:"الدورة"}],branchRoles:{}}]};
 async function context(){
   const ctx=await browser.newContext({acceptDownloads:true});
   await ctx.route("**/functions/v1/contract-access",async route=>{
     const p=route.request().postDataJSON();let result;
     if(p.action==="login"){logins++;result={account,access_token:"fixture",refresh_token:"refresh",expires_at:Date.now()/1000+3600};}
     else if(p.action==="session")result=account;
     else if(p.action==="number"){assert.equal(p.offline,true);if(!numbers.has(p.record))numbers.set(p.record,p.label||"1-F");result={number:numbers.get(p.record)};}
     else if(["draft","form_save"].includes(p.action)){
       assert.equal(route.request().headers().authorization,"Bearer fixture");assert.equal(p.version,0);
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
     await page.locator('#contractPaper [data-key="buyer"]').waitFor();
     assert(await page.evaluate(()=>d.offlineSalesForm&&d.plateCompanyMode==="auto"&&d.companyId===SalesForms.preferredBrand()));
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
   const [download]=await Promise.all([site.waitForEvent("download"),site.evaluate(()=>OfflineEdition.download())]);const file=path.join(temp,"contracts.html");await download.saveAs(file);
   const off=await local(ctx,file);await edit(off,"book","كتاب تجريبي");
   const cancelled=await send(off);assert.equal(writes.size,0);assert.equal(numbers.size,0);
   await cancelled.getByRole("button",{name:"إلغاء",exact:true}).click();await cancelled.waitForURL(server.url);await cancelled.close();
   assert.equal(writes.size,0);assert.equal(numbers.size,0);
   const letter=await send(off);await letter.getByText(/كتاب تجريبي/).waitFor();await approve(letter);await success(letter);await letter.close();assert.equal(logins,1);
   const book=[...writes.values()][0];assert.equal(book.data.standaloneBook,"4");assert.equal(book.data.buyer,"كتاب تجريبي");assert(book.data.number.endsWith("-F"));
   const repeated=await send(off);await approve(repeated);await success(repeated);await repeated.close();assert.equal(writes.size,1);
   console.log("PASS confirmation and cancellation before write; signed-in workspace receives a file-origin book and repeat without another login or duplicate");
   const guest=await context(),other=await local(guest,file);await edit(other,"form","استمارة تجريبية");
   const paper=other.locator("#contractPaper");
   await paper.locator('[data-key="contractType"]').selectOption("exchange");
   await paper.locator('[data-key="exchangeOldDebt"]').fill("ذمة تجريبية");
   await paper.locator('[data-key="formInstallmentNote"]').fill("اختبار بداية الجدول");
   assert(await paper.locator('[data-key="firstDate"]').isVisible());
   assert(await paper.locator('[data-key="formSellerName"]').isEditable());
   assert.equal(await paper.locator('[data-key="exchangeTransferLetter"]').count(),0);
   await paper.locator('[data-key="formInstallmentNote"]').blur();
   const form=await send(other);await approve(form);await form.getByLabel("اسم المستخدم",{exact:true}).waitFor();assert.equal(writes.size,1);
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
   console.log("PASS previously downloaded offline edition confirms the same JSON import");
   // Rights can change while the download menu is open. Use the server's current grants.
   const member=account.companies[0];
   member.role="employee";
   member.documentAccess={"الدورة":{archive:false,defaults:{contracts:false,books:false},overrides:{"contract:cash":true,"book:184101":true}}};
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
   await restricted.locator("#workNew").click();
   await restricted.waitForFunction(()=>d.contractType==="cash"&&!Services.home);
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
