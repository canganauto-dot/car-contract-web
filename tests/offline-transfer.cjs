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
   await page.locator("#setupForm button").click();return page;
 }
 async function edit(page,type,name){
   await page.evaluate(async({type,name})=>{await Services.createContract(type==="book"?4:undefined,false,type==="form");d.buyer=name;d.vin="DUMMY123456789";buildInputs();render();},{type,name});
 }
 async function send(page){
   const menu=page.locator("#documentActions");
   if(!await menu.evaluate(el=>el.matches(":popover-open")))await page.locator("#documentActionsToggle").click();
   const click=menu.frameLocator("iframe").getByRole("button",{name:/رفع .* إلى الموقع|تم الرفع إلى الموقع/});
   const opened=page.context().waitForEvent("page");await click.click();return await opened;
 }
 const success=p=>p.getByRole("heading",{name:"تم الرفع إلى الموقع",exact:true}).waitFor({timeout:45000});
 try{
   const ctx=await context(),site=await ctx.newPage();await site.goto(server.url);await login(site);
   await site.waitForFunction(()=>typeof startReady!=="undefined"&&startReady);await site.evaluate(()=>navigator.serviceWorker.ready);
   const next=site.waitForEvent("download");await site.evaluate(()=>OfflineEdition.download());const file=path.join(temp,"contracts.html");await (await next).saveAs(file);
   const off=await local(ctx,file);await edit(off,"book","كتاب تجريبي");
   const letter=await send(off);await success(letter);await letter.close();assert.equal(logins,1);
   const book=[...writes.values()][0];assert.equal(book.data.standaloneBook,"4");assert.equal(book.data.buyer,"كتاب تجريبي");assert(book.data.number.endsWith("-F"));
   const repeated=await send(off);await success(repeated);await repeated.close();assert.equal(writes.size,1);
   console.log("PASS signed-in workspace receives a file-origin book and repeat without another login or duplicate");
   const guest=await context(),other=await local(guest,file);await edit(other,"form","استمارة تجريبية");
   const form=await send(other);await form.getByLabel("اسم المستخدم",{exact:true}).waitFor();assert.equal(writes.size,1);
   await form.reload();await login(form,true);await success(form);await form.close();assert.equal(logins,2);
   const sale=[...writes.values()].find(x=>x.action==="form_save");assert.equal(sale.data.buyer,"استمارة تجريبية");assert.equal(sale.branch,"الدورة");
   await edit(other,"contract","عقد تجريبي");const contract=await send(other);await success(contract);await contract.close();assert.equal(logins,2);
   assert.equal(writes.size,3);assert([...writes.values()].some(p=>p.action==="draft"&&p.data.buyer==="عقد تجريبي"&&!p.data.standaloneBook));
   console.log("PASS login resumes the same form after reload; remembered session uploads a contract");
   await edit(other,"contract","مسودة لاختبار إعادة المحاولة");rejectDraft=true;
   const denied=await send(other);await denied.getByRole("heading",{name:"تعذّر رفع المستند"}).waitFor();assert.equal(writes.size,3);
   rejectDraft=false;await denied.getByRole("button",{name:"إعادة المحاولة",exact:true}).click();await success(denied);await denied.close();assert.equal(writes.size,4);
   console.log("PASS failed save reports no success and retries the original draft after recovery");
   const forged=await guest.newPage();await forged.goto(server.url+"index.html?offline-upload=00000000-0000-4000-8000-000000000001");
   await forged.getByRole("heading",{name:"تعذّر رفع المستند"}).waitFor();assert.equal(writes.size,4);
   console.log("PASS unsolicited upload link creates no record");
 }finally{await browser.close();server.close();await fs.rm(temp,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
