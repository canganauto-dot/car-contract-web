// The optional Pages run fetches public application assets only. All account,
// configuration and document traffic terminates in a fresh in-process database.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const {randomUUID} = require("node:crypto");
const {PGlite} = require("@electric-sql/pglite");
const {chromium} = require("playwright");
const serve = require("./server.cjs");

(async()=>{
  const pages = process.env.TEST_PUBLIC_PAGES === "1";
  const server = pages ? null : await serve(process.env.CONTRACT_TEST_BUILD||"dist",{staticHost:true});
  const url = server?.url || "https://canganauto-dot.github.io/car-contract-web/";
  const browser=await chromium.launch({channel:process.env.TEST_BROWSER_CHANNEL||undefined});
  const db=new PGlite();
  const admin=randomUUID(),company="bakheet",errors=[];
  const run = async(sql,params=[]) => (await db.query(sql,params)).rows[0]?.value;
  const portal = (actor,action,p={})=>run("select public.contract_portal($1,$2,$3) value",[actor,action,{company,...p}]);
  const policy = (actor,action,p)=>run("select public.branch_document_permissions($1,$2,$3) value",[actor,action,{company,...p}]);
  const documents = (actor,p)=>run("select public.workspace_documents($1,$2) value",[actor,{company,...p}]);
  const session = async actor=>({...await portal(actor,"session"),formsWorkspace:true,documentPages:true,passwordRotation:true,passwordClock:Date.now()});
  const btn=(page,name)=>page.getByRole("button",{name,exact:true});
  const label=(page,name)=>page.getByLabel(name,{exact:true});
  try{
    await db.exec(fs.readFileSync("tests/hosted-bootstrap.sql","utf8"));
    for(const file of fs.readdirSync("supabase/migrations").sort())
      await db.exec(fs.readFileSync("supabase/migrations/"+file,"utf8"));
    await db.query("insert into auth.users(id,email) values($1,'owner@test.invalid')",[admin]);
    await db.exec("insert into contract_private.initial_access(singleton,digest,companies,expires_at) values(true,encode(sha256(convert_to('fixture','UTF8')),'hex'),ARRAY['bakheet'],now()+interval '5 min')");
    await portal(null,"bootstrap",{target:admin,secret:"fixture"});
    const branches=(await session(admin)).companies.find(c=>c.id===company).branches;
    const main=branches.find(b=>b.name==="الدورة"),other=branches.find(b=>b.name==="البياع");
    const create=async(username,name,branch)=>{
      const target=randomUUID();
      await db.query("insert into auth.users(id,email) values($1,$2)",[target,username+"@test.invalid"]);
      await db.query("select public.contract_staff_assignment($1,'create',$2)",[admin,{
        company,target,username,name,role:"employee",department:"contracts",active:true,branchRoles:{[branch.id]:"employee"}
      }]);
      return target;
    };
    const first=await create("fixturea","موظف أول",main);
    const peer=await create("fixtureb","موظف ثان",main);
    const outside=await create("fixturec","موظف ثالث",other);
    const multi=await create("multitest","موظف متعدد",main);
    const writingBranch=(actor,brand,branch,expected)=>run("select public.set_writing_branch($1,$2,$3,$4) value",[actor,brand,branch,expected]);
    const adminBefore=await session(admin);
    assert.equal(adminBefore.companies.find(c=>c.id===company).defaultFormBranch,main.id);
    assert.equal(await run("select has_function_privilege('authenticated','public.set_writing_branch(uuid,text,uuid,uuid)','EXECUTE') value"),false);
    await assert.rejects(writingBranch(first,company,other.id,null),{code:"42501"});
    await assert.rejects(writingBranch(admin,company,randomUUID(),main.id),{code:"22023"});
    const secondAdmin=randomUUID();
    await db.query("insert into auth.users(id,email) values($1,'secondadmin@test.invalid')",[secondAdmin]);
    const staff={company,target:secondAdmin,username:"secondadmin",role:"administrator",name:"مدير ثان",active:true,department:"contracts",branchRoles:{}};
    await db.query("select public.contract_staff_assignment($1,'create',$2)",[admin,staff]);
    const readSecond=async()=>(await portal(admin,"members")).find(m=>m.id===secondAdmin);
    const initialAdmin=await readSecond();
    assert.equal(initialAdmin.defaultFormBranch,main.id);
    await db.query("select public.contract_staff_assignment($1,'update',$2)",[admin,{...staff,version:initialAdmin.version,defaultFormBranch:other.id}]);
    assert.equal((await readSecond()).defaultFormBranch,other.id);
    for(const c of (await session(secondAdmin)).companies)assert.equal(c.defaultFormBranch,c.branches.find(b=>b.name===other.name).id);
    assert.equal((await session(admin)).companies.find(c=>c.id===company).defaultFormBranch,main.id);
    console.log("PASS independent administrator writing preferences and staff editor, unauthorized and invalid selections rejected");
    const book={standaloneBook:"4",contractType:"installment"},contract={contractType:"exchange"};
    const nextNumber=(actor,branch,document,record=randomUUID())=>run("select public.contract_number($1,$2) value",
      [actor,{company,branch:branch.name,record,mode:"claim",document}]);
    for(const branch of [main,other]){
      const record=randomUUID(),{number}=await nextNumber(admin,branch,book,record);
      const day=new Date().toLocaleDateString("sv-SE",{timeZone:"Asia/Baghdad"});
      const payload={company,record,version:0,config:{},data:{...book,contractDate:day,number,
        recordId:record,companyId:company,numberBranch:branch.name,buyer:"كتاب اختبار "+branch.name},
        finance:{mode:"cash",total:500,deposit:500,depositDate:day,count:0,payment:0,interval:1,earlyCount:0,
          earlyPayment:0,split:false,rows:[{kind:"initial",label:"واصل",amount:500,date:day}]}};
      for(const op of ["draft","issue"]){
        const result=await run("select public.contract_archive($1,$2,$3) value",[admin,op,payload]);
        payload.version=result.version;
      }
    }
    const archives=new Map();
    const staffNumber=await nextNumber(first,main,contract);
    const otherNumber=await nextNumber(admin,other,book);
    const managerNumber=await nextNumber(admin,main,book);
    const peerNumber=await nextNumber(peer,main,contract);
    assert.equal(+managerNumber.number,+staffNumber.number+1);
    assert.equal(+peerNumber.number,+managerNumber.number+1);
    assert.equal(+otherNumber.number,+staffNumber.number);
    await assert.rejects(nextNumber(first,other,book),{code:"42501"});
    console.log("PASS staff and admin share a sequence across letters and contracts, isolated by branch");
    const archive=async(actor,branch,visible)=>{
      const rows=(await documents(actor,{mode:"archive",collection:"letters"})).rows;
      assert.deepEqual(rows.map(row=>row.branch),visible?[branch.name]:[]);
      if(visible)archives.set(branch.name,rows[0].record);
      const profile=await session(actor);
      for(const brand of profile.companies.filter(c=>c.sharedBrand)){
        assert.equal(brand.documentAccess[branch.name].archive,visible);
        assert.deepEqual(brand.documentAccess[branch.name],profile.companies.find(c=>c.id===company).documentAccess[branch.name]);
      }
      const entry=await documents(actor,{mode:"entry",kind:"printed",record:archives.get(branch.name)});
      assert.equal(entry.rows.length,visible?1:0);
      if(visible)assert.equal(entry.rows[0].data.buyer,"كتاب اختبار "+branch.name);
      const foreign=archives.get(branch===main?other.name:main.name);
      if(foreign)assert.equal((await documents(actor,{mode:"entry",kind:"printed",record:foreign})).rows.length,0);
    };
    const login=async(actor,mobile=false)=>{
      const ctx=await browser.newContext({serviceWorkers:"block",viewport:mobile?{width:390,height:844}:{width:1440,height:900}});
      const page=await ctx.newPage();
      page.setDefaultTimeout(13000);
      page.on("pageerror",err=>errors.push(err.message));
      await ctx.route("**/*",async route=>{
        const req=route.request(),u=new URL(req.url());
        if(["GET","HEAD"].includes(req.method())&&u.href.startsWith(url))return route.continue();
        if(u.pathname!=="/functions/v1/contract-access")return route.abort();
        if(req.method()==="OPTIONS")return route.fulfill({status:204,headers:{"access-control-allow-origin":"*","access-control-allow-headers":"*"}});
        const p=req.postDataJSON();
        try{
          let data;
          switch(p.action){
            case "login":
              data={access_token:"local-fixture",refresh_token:"local-fixture",expires_at:Date.now()/1000+3600,account:await session(actor)};break;
            case "session":data=await session(actor);break;
            case "writing_branch":data=await writingBranch(actor,p.company,p.defaultFormBranch,p.expected);break;
            case "update":data=await run("select public.contract_staff_assignment($1,'update',$2) value",[actor,p]);break;
            case "form_brand_preference":data=(await session(actor)).plateCompanyRouting;break;
            case "number":data=await run("select public.contract_number($1,$2) value",[actor,p]);break;
            case "members":case "layouts":data=await portal(actor,p.action,p);break;
            case "agency_settings":case "agency_list":case "agency_save":case "agency_preview":
            case "agency_prepare":case "agency_confirm":case "agency_cancel":
              data=await run("select public.agency_register($1,$2,$3) value",[actor,p.action,p]);break;
            case "document_page":data=await documents(actor,p);break;
            case "document_permissions_get":case "document_permissions_save":data=await policy(actor,p.action,p);break;
            case "agent_directory":case "alerts":case "pending":case "form_sellers":case "forms_list":case "template_catalog":data=[];break;
            case "layout_revision":data="0";break;
            case "paper_fields":data={};break;
            case "password_status":data={passwordClock:Date.now()};break;
            case "diagnostic_report":data=true;break;
            default:throw Error("Unexpected operation "+p.action);
          }
          await route.fulfill({json:data,headers:{"access-control-allow-origin":"*"}});
        }catch(error){
          errors.push(p.action+" "+error.message);
          await route.fulfill({status:403,json:{error:"خطأ في الاختبار"}}).catch(()=>{});
        }
      });
      await page.goto(url);
      await page.locator("[name=username]").fill("fixture");
      await page.locator("[name=password]").fill("local-fixture");
      await btn(page,"تسجيل الدخول").click();
      await page.waitForFunction(()=>typeof startReady!=="undefined"&&startReady&&SalesForms.listing).catch(async error=>{
        console.error("Login fixture",errors,(await page.locator("body").innerText()).slice(0,400));
        throw error;
      });
      return page;
    };
    const choices=async(page,trigger)=>{
      await btn(page,trigger).click();
      const menu=page.locator(".shell-dropdown:popover-open");
      await menu.locator("button").first().waitFor();
      const names=await menu.locator("button").allTextContents();
      await page.keyboard.press("Escape");
      return names;
    };
    const check=async(page,allowContract,allowBook,archiveVisible=true)=>{
      const contracts=await choices(page,"+ عقد"),books=await choices(page,"+ كتاب");
      assert.equal(contracts.includes("استبدال"),allowContract,JSON.stringify(contracts));
      assert.equal(books.includes("تخويل قيادة"),allowBook,JSON.stringify(books));
      assert(contracts.includes("كاش")&&books.includes("التنازل"));
      assert.equal(await btn(page,"الأرشيف").isVisible(),archiveVisible);
      if(!pages){
        const offline=await page.evaluate(()=>{
          const {offlineDocumentAccess}=OfflineEdition.permissions(),company=Cloud.company.id;
          const grants=offlineDocumentAccess[company][Cloud.documentBranch(company)].allowed;
          return [grants.includes("contract:exchange"),grants.includes("book:4")];
        });
        assert.deepEqual(offline,[allowContract,allowBook]);
      }
    };
    if(!pages){
      const tester=await login(admin);
      await require("./agency-ui.cjs")(tester,async payload=>run("select public.agency_register($1,'agency_save',$2) value",[admin,{workspace:company,...payload}]));
      await tester.context().close();
    }
    const [owner,one,two,third]=await Promise.all([login(admin),login(first),login(peer,true),login(outside)]);
    if(!pages){
      await btn(owner,"سجل الفرع").click();
      await owner.getByRole("group",{name:"سجل الفرع"}).getByRole("checkbox",{name:other.name,exact:true}).check();
      await owner.keyboard.press("Escape");
      await owner.waitForFunction(b=>SalesForms.listing&&SalesForms.registerBranch===b,other.name);
      const picker=owner.locator(".shell-dropdown:popover-open");
      const branch=label(picker,"فرع الكتابة");
      for(const title of ["+ عقد","+ فورمة","+ كتاب"]){
        await btn(owner,title).click();
        await branch.waitFor();assert.equal(await branch.inputValue(),main.name);
        if(title!=="+ كتاب")await owner.keyboard.press("Escape");
      }
      await branch.selectOption(other.name);
      await btn(picker,"تخويل قيادة").click();
      const field=owner.locator("#bookInput-branch");
      await field.waitFor();
      assert.equal(await field.inputValue(),other.name);
      assert(await field.evaluate(i=>i.readOnly));
      const reserved=await owner.evaluate(()=>[d.numberBranch,ctx.branch,d.number,d.recordId]);
      assert.deepEqual(reserved.slice(0,3),[other.name,other.name,String(+otherNumber.number+1)]);
      assert.equal(await run("select branch_name value from contract_private.reservations where client_key=$1",[reserved[3]]),other.name);
      await btn(owner.locator("#workspaceHeader"),"رجوع").click();
      await owner.waitForFunction(()=>SalesForms.listing);
      await btn(owner,"+ عقد").click();
      await btn(picker,"كاش").click();
      await owner.waitForFunction(()=>!Services.home&&!d.standaloneBook&&d.contractType==="cash"&&d.number);
      assert.deepEqual(await owner.evaluate(()=>[d.numberBranch,d.number]),[main.name,String(+peerNumber.number+1)]);
      await btn(owner.locator("#workspaceHeader"),"رجوع").click();
      await owner.waitForFunction(()=>SalesForms.listing);
      await btn(one,"+ كتاب").click();
      await btn(one.locator(".shell-dropdown:popover-open"),"تخويل قيادة").waitFor();
      assert.equal(await label(one,"فرع الكتابة").count(),0);
      await one.keyboard.press("Escape");
      console.log("PASS branch choice before reservation, Dora default independent of archive and fixed single branch");
      await btn(owner,"الأدوات والإعدادات").click();
      const staffSettings=owner.locator("#settingsDrawer");
      await staffSettings.locator("summary:visible").filter({hasText:"المستخدمون والصلاحيات"}).click();
      const me=staffSettings.locator("tbody tr").filter({has:owner.getByText("admin",{exact:true})});
      const dialog=owner.locator("dialog.staff-dialog[open]");
      const pref=label(dialog,"الفرع الافتراضي للكتابة");
      const worker=staffSettings.locator("tbody tr").filter({has:owner.getByText("multitest",{exact:true})});
      const editWorker=()=>btn(worker,"تعديل").click();
      const saveWorker=async()=>{
        await btn(dialog,"حفظ").click();
        await dialog.waitFor({state:"hidden"});
        await worker.waitFor();
      };
      await editWorker();
      const writeMain=label(dialog,"السماح بالكتابة في "+main.name);
      const writeOther=label(dialog,"السماح بالكتابة في "+other.name);
      assert(await writeMain.isChecked());
      assert(!await writeOther.isVisible());
      await dialog.locator("fieldset:not(.staff-writing) input[value='"+other.id+"']").check();
      assert(await writeOther.isVisible());
      assert(!await writeOther.isChecked());
      assert.match(await pref.locator("option:checked").innerText(),/الدورة/);
      await writeMain.uncheck();
      await btn(dialog,"حفظ").click();
      await dialog.getByText(/اختر فرعاً واحداً على الأقل لصلاحية الكتابة/).waitFor();
      await writeMain.check();
      await saveWorker();
      const bothArchives=async()=>{
        const {rows}=await documents(multi,{mode:"archive",collection:"letters"});
        assert.deepEqual(new Set(rows.map(r=>r.branch)),new Set([main.name,other.name]));
      };
      await bothArchives();
      const employee=await login(multi,true);
      const checkMenus=async(writable,expected)=>{
        for(const name of ["+ عقد","+ كتاب","+ فورمة"]){
          await btn(employee,name).click();
          const menu=employee.locator(".shell-dropdown:popover-open");
          await menu.locator("button").first().waitFor();
          const choice=label(menu,"فرع الكتابة");
          if(writable.length===1)assert.equal(await choice.count(),0);
          else {
            assert.equal(await choice.inputValue(),expected);
            assert.deepEqual(new Set(await choice.locator("option").allTextContents()),new Set(writable));
          }
          await employee.keyboard.press("Escape");
        }
        const grants=await employee.evaluate(()=>{
          const {offlineDocumentAccess}=OfflineEdition.permissions();
          return Cloud.brands.map(c=>[Cloud.documentBranch(c.id),Object.keys(offlineDocumentAccess[c.id])]);
        });
        for(const [branch,names] of grants){
          assert.equal(branch,expected);
          assert.deepEqual(new Set(names),new Set(writable));
        }
      };
      await checkMenus([main.name],main.name);
      assert(await employee.evaluate(branch=>{
        SalesForms.keep({id:"unsynced",branch,version:0,data:{companyId:Cloud.company.id,buyer:"تجربة مسودة"}});
        return SalesForms.recovered()===null;
      },other.name));
      await assert.rejects(nextNumber(multi,other,contract),{code:"42501"});
      await editWorker();
      await writeOther.check();
      assert.match(await pref.locator("option:checked").innerText(),/الدورة/);
      await saveWorker();
      const reloadEmployee=async()=>{
        await employee.reload();
        await employee.waitForFunction(()=>typeof startReady!=="undefined"&&startReady&&SalesForms.listing);
      };
      await reloadEmployee();
      await checkMenus([main.name,other.name],main.name);
      assert.equal(await employee.evaluate(()=>SalesForms.recovered()?.branch),other.name);
      await employee.evaluate(()=>sessionStorage.removeItem(SalesForms.recoveryKey));
      await editWorker();
      await pref.selectOption(other.id);
      await saveWorker();
      await reloadEmployee();
      await checkMenus([main.name,other.name],other.name);
      await bothArchives();
      await employee.context().close();
      console.log("PASS staff writing subset, independent archive, three menus, offline grants, automatic Dora and explicit default after reload");
      await btn(me,"تعديل").click();
      assert.equal(await pref.inputValue(),main.id);
      await pref.selectOption(other.id);
      assert.equal(await label(dialog,"كلمة المرور الحالية").isVisible(),false);
      await btn(dialog,"حفظ").click();
      await dialog.waitFor({state:"hidden"});
      await owner.waitForFunction(name=>cfg.fixed.branch===name,other.name);
      const savedAdmin=await session(admin);
      for(const c of savedAdmin.companies){
        const before=adminBefore.companies.find(b=>b.id===c.id);
        assert.equal(c.defaultFormBranch,c.branches.find(b=>b.name===other.name).id);
        assert.deepEqual(c.branchRoles,before.branchRoles);
        assert.deepEqual(c.documentAccess,before.documentAccess);
      }
      await assert.rejects(writingBranch(admin,company,main.id,main.id),{code:"PT409"});
      await owner.locator("#closeSettings").click();
      await owner.reload();
      await owner.waitForFunction(()=>typeof startReady!=="undefined"&&startReady&&SalesForms.listing);
      for(const title of ["+ فورمة","+ كتاب","+ عقد"]){
        await btn(owner,title).click();
        await branch.waitFor();assert.equal(await branch.inputValue(),other.name);
        if(title!=="+ عقد")await owner.keyboard.press("Escape");
      }
      await btn(picker,"كاش").click();
      await owner.waitForFunction(()=>!Services.home&&!d.standaloneBook&&d.contractType==="cash"&&d.number);
      assert.deepEqual(await owner.evaluate(()=>[d.numberBranch,d.number]),[other.name,String(+reserved[2]+1)]);
      await btn(owner.locator("#workspaceHeader"),"رجوع").click();
      await owner.waitForFunction(()=>SalesForms.listing);
      console.log("PASS own writing branch survives reload across brands and all three creation menus, reserved number matches branch, access unchanged");
    }
    await check(one,true,true);await check(two,true,true);await check(third,true,true);
    await archive(first,main,true);await archive(peer,main,true);await archive(outside,other,true);
    console.log("PASS initial choices, distinct branch archives and desktop/phone sessions");
    await btn(owner,"الأدوات والإعدادات").click();
    const settings=owner.locator("#settingsDrawer");
    await settings.getByText("الفروع",{exact:true}).click();
    await settings.getByText("صلاحيات الفرع",{exact:true}).click();
    const group=settings.locator(".branch-option.document-permissions");
    if(await label(group,"الفرع").inputValue()!==main.id)await label(group,"الفرع").selectOption(main.id);
    await label(group,"استبدال").uncheck();
    await label(group,"تخويل قيادة").uncheck();
    await btn(group,"حفظ").click();
    await group.getByText("حُفظت الصلاحيات.",{exact:true}).waitFor();
    const saved=await policy(admin,"document_permissions_get",{branch:main.id});
    assert.deepEqual(saved.rules,{"contract:exchange":false,"book:4":false});
    const refresh=async page=>{
      const ready=page.waitForResponse(r=>r.request().method()==="POST"&&r.request().postDataJSON()?.action==="document_page");
      await btn(page,"تحديث").click();await ready;
      await page.waitForFunction(()=>SalesForms.listing);
    };
    for(const page of [one,two,third])await refresh(page);
    await check(one,false,false);await check(two,false,false);await check(third,true,true);
    await checkAfterArchive(two,main);
    async function checkAfterArchive(page,branch){
      await serve.collection(page,"كتب");
      await btn(page,"كتاب اختبار "+branch.name).waitFor();
      assert.equal(await page.locator(".document-register tbody tr").count(),1);
    }
    for(const actor of [first,peer]){
      await archive(actor,main,true);
      for(const doc of [book,contract])await assert.rejects(nextNumber(actor,main,doc),{code:"42501"});
    }
    await assert.rejects(policy(peer,"document_permissions_save",{branch:main.id,employee:peer,version:0,rules:{"book:4":true}}),{code:"42501"});
    console.log("PASS a denied contract and book disappear in one branch only, prior issue stays readable, number reservations denied");
    await settings.locator("summary:visible").filter({hasText:"المستخدمون والصلاحيات"}).click();
    const individual=async changes=>{
      await btn(settings,"صلاحيات موظف أول").click();
      const dialog=owner.getByRole("dialog",{name:"صلاحيات موظف أول"});
      await dialog.getByText("إصدار الكتب",{exact:true}).click();
      for(const [name,value] of Object.entries(changes))await label(dialog,name).selectOption(value);
      await btn(dialog,"حفظ").click();
      await dialog.getByText("حُفظت الصلاحيات.",{exact:true}).waitFor();
      await btn(dialog,"رجوع").click();
    };
    await individual({"تخويل قيادة":"allow"});
    if(process.env.TEST_ACCESS_REFRESH==="1"){
      const start=Date.now();
      await one.waitForFunction(()=>Cloud.company.documentAccess["الدورة"].overrides["book:4"]===true&&SalesForms.listing,null,{timeout:100000});
      console.log("PASS open staff session picked up grant automatically in",Math.round((Date.now()-start)/1000),"s");
    }else await refresh(one);
    await refresh(two);
    await check(one,false,true);await check(two,false,false);
    await archive(first,main,true);await archive(peer,main,true);
    assert((await nextNumber(first,main,book)).number);
    await assert.rejects(nextNumber(first,main,contract),{code:"42501"});
    await individual({"استبدال":"allow"});
    await refresh(one);await refresh(two);
    await check(one,true,true);await check(two,false,false);await check(third,true,true);
    assert((await nextNumber(first,main,contract)).number);
    await assert.rejects(nextNumber(peer,main,book),{code:"42501"});
    await assert.rejects(nextNumber(peer,main,contract),{code:"42501"});
    await archive(first,main,true);await archive(peer,main,true);
    for(const [page,expected] of [[one,true],[two,false]]){
      const allowed=await page.evaluate(branch=>Cloud.brands.map(b=>SalesForms.canOpenContract({
        kind:"exchange",company:b.id,branch,published:"fixture"})),main.name);
      assert(allowed.length>=2&&allowed.every(value=>value===expected));
    }
    console.log("PASS independent individual exceptions, peer denied and archive preserved");
    await individual({"عرض الأرشيف":"deny","تخويل قيادة":""});
    await refresh(one);
    await check(one,true,false,false);await archive(first,main,false);
    await individual({"تخويل قيادة":"allow"});
    await refresh(one);
    await check(one,true,true,false);await archive(first,main,false);
    await archive(peer,main,true);
    await individual({"عرض الأرشيف":"","استبدال":"","تخويل قيادة":""});
    await one.reload();await one.waitForFunction(()=>typeof startReady!=="undefined"&&startReady&&SalesForms.listing);
    await check(one,false,false);await archive(first,main,true);
    assert.deepEqual((await policy(admin,"document_permissions_get",{branch:main.id})).rules,saved.rules);
    const archiveOff={...saved.rules,archive:false,"book:0":false};
    await policy(admin,"document_permissions_save",{branch:main.id,version:saved.version,rules:archiveOff});
    await individual({"تخويل قيادة":"allow","استبدال":"allow"});
    await refresh(one);await refresh(two);
    await check(one,true,true,false);await check(two,false,false,false);
    assert(!(await choices(one,"+ كتاب")).includes("نقل ملكية"));
    const sanitized=await one.evaluate(branch=>{
      const data={...fresh(),companyId:"bakheet",numberBranch:branch,contractType:"cash",total:"100",cashReceived:"100",
        cashTransferLetter:true,verificationCodes:{"0":{id:"unused"},"4":{id:"retained"}},pendingQr:[{id:"unused"},{id:"retained"}]};
      const request=TransferLetter.forIssue(data,[]);
      return [TransferLetter.canIssue(data),request.cashTransferLetter,request.cashSkipPaidTransfer,
        Object.keys(request.verificationCodes),request.pendingQr.map(q=>q.id),data.cashTransferLetter];
    },main.name);
    assert.deepEqual(sanitized,[false,false,true,["4"],["retained"],true]);
    await archive(first,main,false);await archive(peer,main,false);
    await individual({"عرض الأرشيف":"allow"});
    await refresh(one);await refresh(two);
    await check(one,true,true,true);await check(two,false,false,false);
    await archive(first,main,true);await archive(peer,main,false);
    await check(third,true,true);await archive(outside,other,true);
    console.log("PASS branch archive denial and separate per-staff archive grant, including transfer book id zero");
    assert.deepEqual(errors,[]);
    console.log("PASS archive denial survives creation grants; restoring inheritance revokes the exceptions after reload");
  }finally{await browser.close();await db.close();await server?.close();}
})().catch(e=>{console.error(e.stack,e.where||"");process.exitCode=1;});
