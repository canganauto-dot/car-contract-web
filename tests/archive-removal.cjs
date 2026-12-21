// Exercise the archive buttons against the migrated database. Each RPC gets
// its own transaction and the same database role as the hosted staff API.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const { PGlite } = require("@electric-sql/pglite");
const { chromium } = require("playwright");
const serve = require("./server.cjs");

(async () => {
  let actor;
  const db = new PGlite(),
    admin = randomUUID(),
    company = "bakheet",
    branch = "الدورة";
  const build = process.env.CONTRACT_TEST_BUILD || path.resolve(__dirname, "../dist");
  const server = await serve(build, { staticHost: true });
  const browser = await chromium.launch(
    process.env.TEST_BROWSER_CHANNEL ? { channel: process.env.TEST_BROWSER_CHANNEL } : {},
  );
  try {
    await db.exec(fs.readFileSync("tests/hosted-bootstrap.sql", "utf8"));
    for (const file of fs.readdirSync("supabase/migrations").sort())
      await db.exec(fs.readFileSync(path.join("supabase/migrations", file), "utf8"));
    await db.query("insert into auth.users(id,email) values($1,'fixture@dummy.invalid')", [admin]);
    await db.exec(
      "insert into contract_private.initial_access(singleton,digest,companies,expires_at) values(true,encode(sha256(convert_to('fixture','UTF8')),'hex'),ARRAY['bakheet'],now()+interval '5 min')",
    );
    await db.query("select public.contract_portal(null,'bootstrap',$1)", [
      { target: admin, secret: "fixture" },
    ]);
    actor=admin;
    const staff=randomUUID(),seller=randomUUID();
    const {rows:[office]}=await db.query("select b.id from app.branches b join app.companies c on c.id=b.company_id where c.code=$1 and b.name=$2",[company,branch]);
    await db.query("insert into auth.users(id,email) values($1,'contracts@dummy.invalid')",[staff]);
    await db.query("select public.contract_staff_assignment($1,'create',$2)",[admin,{company,target:staff,username:"contracts",name:"موظف اختبار",department:"contracts",role:"employee",active:true,branchRoles:{[office.id]:"employee"}}]);
    await db.query("insert into auth.users(id,email) values($1,'seller@dummy.invalid')",[seller]);
    await db.query("select public.contract_staff_assignment($1,'create',$2)",[admin,{company,target:seller,username:"dealer",name:"بائع تجريبي",department:"sales",role:"employee",active:true,branchRoles:{[office.id]:"employee"}}]);
    const archive = (action, payload) =>
      db.transaction(async (tx) => {
        await tx.exec("set local role service_role");
        assert.equal(
          (await tx.query("select nullif(current_setting('contract.actor_id',true),'') as actor")).rows[0]
            .actor,
          null,
        );
        return (
          await tx.query("select public.contract_archive($1,$2,$3) as result", [actor, action, payload])
        ).rows[0].result;
      });
    const names = ["عقد اختبار", "كتاب تجريبي أول", "كتاب تجريبي ثان"];
    const contractDate = new Date().toLocaleDateString("sv-SE");
    const managedBuyer="عميل نقدي تجريبي",managedKey="archive-test-3";
    for (const [i, buyer] of [...names,managedBuyer].entries()) {
      const record = "archive-test-" + i;
      const { number } = (
        await db.query("select public.contract_number($1,$2) as result", [
          admin,
          { record, company, branch, mode: "claim" },
        ])
      ).rows[0].result;
      const data = {
        recordId: record,
        companyId: company,
        numberBranch: branch,
        number,
        buyer,
        contractDate,
        contractType: "cash",
        standaloneBook: i===1||i===2 ? "4" : "",
      };
      if(i===0)Object.assign(data,{contractType:"external",externalBuyer:"مدير تجريبي",externalBuyerCompany:company,
        externalSeller:buyer,externalSellerCompany:""});
      else if(!data.standaloneBook)data.formSellerId=seller;
      const payload = {
        company,
        record,
        data,
        ...(i===0?{issuedFormData:{contractType:"external",externalSeller:buyer,externalBuyer:data.externalBuyer}}:{}),
        version: 0,
        config: {},
        finance: {
          mode: data.contractType,
          total: 500,
          deposit: 500,
          depositDate: data.contractDate,
          count: 0,
          payment: 0,
          interval: 1,
          earlyCount: 0,
          earlyPayment: 0,
          split: false,
          rows: [{ kind: "initial", label: "واصل", amount: 500, date: data.contractDate }],
        },
      };
      const draft = await archive("draft", payload);
      const issued=await archive("issue", { ...payload, version: draft.version });
      if(record===managedKey){
        const corrected={...data,notes:"إصدار ثانٍ"};
        const amended=await archive("issue",{...payload,data:corrected,version:issued.version});
        await archive("draft",{...payload,data:{...corrected,notes:"مسودة خاصة"},version:amended.version});
        await db.query("insert into public.ownership_qr(id,buyer,vin,company,issued_by,branch_id,record_key,sheet_key,details) select gen_random_uuid(),'','', $1,$2,$3,$4,'fixture/'||n,'[]' from generate_series(1,3) n",[company,admin,office.id,record]);
      }
    }
    const summary=(await db.query("select public.workspace_documents($1,$2) as page",
      [admin,{company,mode:"archive",collection:"contracts"}])).rows[0].page.rows.find(r=>r.record==="archive-test-0").data;
    assert.equal(summary.externalBuyerCompany,company);assert.equal(summary.externalSellerCompany,"");
    actor=staff;
    // This temporary database has no overrides. Register its bundled pages
    // before login so archive replacements use the real version lookup.
    const seed = fs.readFileSync(path.join(build, "assets/js/seed.js"), "utf8");
    const printBuild = createHash("sha256").update(seed).digest("hex");
    const {config} = JSON.parse(seed.slice("const ContractSeed=".length, seed.indexOf(";\nconst ContractAssets=")));
    delete config.fixed;
    await db.query("insert into contract_private.print_seeds(build,settings) values ($1,$2)", [printBuild,{config,hashes:{}}]);
    const account = {
      ...(await db.query("select public.contract_portal($1,'session','{}') as result", [actor])).rows[0]
        .result,
      formsWorkspace: true,documentPages:true,
    };
    const page = await browser.newPage();
    page.setDefaultTimeout(15_000);
    page.on("pageerror",error=>console.error("Browser:",error.message));
    const failures = [];
    await page.route("**/functions/v1/contract-access", async (route) => {
      const p = route.request().postDataJSON();
      try {
        if(p.action==="diagnostic_report")return route.fulfill({json:true});
        const fixtures = {
          login: {
            access_token: "fixture",
            refresh_token: "fixture",
            expires_at: Date.now() / 1000 + 3600,
            account,
          },
          session: account,
          paper_fields: {},
          agent_directory: [],
          alerts: [],
          form_sellers: [],
        };
        if(p.action==="layouts"||p.action==="layout_revision"){
          const {rows:[{v}]}=await db.query("select public.contract_portal($1,$2,$3) v",[actor,p.action,p]);
          if(p.action==="layouts")assert.equal(v.printAvailable,true);
          return route.fulfill({json:v});
        }
        if(p.action==="issue"){
          assert(p.designVersion.startsWith(printBuild+":"));
          assert(!p.config.design&&!p.layoutFrom);
        }
        if(p.action==="issue"&&p.record==="draft-print"){
          const {contractType,buyer,formSellerId,total,cashReceived,contractDate}=p.data;
          p.issuedFormData={contractType,buyer,formSellerId,total,cashReceived,contractDate};
          p.finance={mode:"cash",total:500,deposit:0,count:0,payment:0,interval:1,earlyCount:0,earlyPayment:0,split:false,rows:[]};
        }
        if(p.action==="confirm_archive_print"){
          const {rows:[{v}]}=await db.query("select public.workspace_documents($1,$2) v",[actor,{...p,mode:"entry",kind:"printed"}]);
          const d=v.rows[0].data;
          p.issuedFormData={contractType:d.contractType,externalBuyer:d.externalBuyer,externalSeller:d.externalSeller};
        }
        const sql={document_page:"select public.workspace_documents($1,$2) v",number:"select public.contract_number($1,$2) v",
          forms_list:"select public.sales_forms($1,'forms_list',$2) v",
          archive_edit_check:"select public.workspace_tools($1,'archive_edit_check',$2) v"};
        const result = p.action.startsWith("trash_")?(await db.query("select public.workspace_trash($1,$2,$3) v",[actor,p.action,p])).rows[0].v:
          Object.hasOwn(fixtures,p.action)?fixtures[p.action]:sql[p.action]?
          (await db.query(sql[p.action],[actor,p])).rows[0].v:await archive(p.action,p);
        if(result?.code==="archive_confirm_draft")
          return route.fulfill({status:409,json:{error:"للمستند مسودة موظف آخر.",archiveDraftVersion:result.version}});
        if(result?.code==="archive_open_draft")
          return route.fulfill({status:409,json:{error:"للمستند تعديل مفتوح."}});
        await route.fulfill({ json: result });
      } catch (error) {
        failures.push(p.action+" "+error.message);console.error("Fixture RPC:",failures.at(-1));
        await route.fulfill({ status: 403, json: { error: error.message } });
      }
    });
    await page.goto(server.url);
    await page.locator("[name=username]").fill("admin");
    await page.locator("[name=password]").fill("fixture");
    await page.getByRole("button", { name: "تسجيل الدخول", exact: true }).click();
    await page.waitForFunction(()=>typeof startReady!=="undefined"&&startReady);
    const register = page.locator("#salesWorkspace");
    const row = register.getByRole("row").filter({ hasText: names[0] });
    const {rows:[publisher]}=await db.query("select display_name from app.employees where id=$1",[admin]);
    const writer=row.locator('td[data-label="البائع"] small.register-detail');
    await writer.waitFor();
    assert.equal(await writer.textContent(),publisher.display_name);
    // Exercise the hosted cursor without creating dozens of physical contracts.
    await page.evaluate(()=>{
      const original=Cloud.documentPage;
      window.pagedFixture={sizes:[],restore:()=>{Cloud.documentPage=original;}};
      Cloud.documentPage=async function(filters,cursor,signal){
        if(filters.mode!=="archive")return original.call(this,filters,cursor,signal);
        window.pagedFixture.sizes.push(filters.size);
        const offset=cursor?.offset||0, end=Math.min(58,offset+filters.size);
        const rows=Array.from({length:end-offset},(_,n)=>({record:"fixture-"+(n+offset),type:"printed",
          changed:new Date().toISOString(),branch:"الدورة",company:"bakheet",
          data:{buyer:"شخص "+(n+offset),contractType:"cash",vin:"test-"+(n+offset)}}));
        return {rows,next:end<58?{offset:end}:null};
      };
      return SalesForms.open("archive");
    });
    const more=register.getByRole("button",{name:"إظهار المزيد",exact:true});
    const visible=register.locator("tbody tr");
    assert.equal(await visible.count(),25);
    assert.deepEqual(await page.evaluate(()=>window.pagedFixture.sizes),[25]);
    await more.click();await visible.nth(49).waitFor();assert.equal(await visible.count(),50);
    await register.getByRole("searchbox",{name:"بحث",exact:true}).fill("شَـخ ص٥٧");
    await register.getByText("شخص 57",{exact:true}).waitFor();
    assert.equal(await visible.count(),1);
    await register.getByRole("searchbox",{name:"بحث",exact:true}).fill("");
    await more.click();await more.click();assert.equal(await visible.count(),58);
    assert.equal(await more.count(),0);
    await page.evaluate(()=>{window.pagedFixture.restore();return SalesForms.open("archive");});
    await writer.waitFor();
    console.log("PASS lazy archive pages, complete search and final partial page");
    assert.equal(await register.getByRole("columnheader",{name:"كاتب العقد",exact:true}).count(),0);
    const viewport=page.viewportSize();
    await page.setViewportSize({width:390,height:844});
    assert(await writer.evaluate(detail=>getComputedStyle(detail).display==="block"&&
      parseFloat(getComputedStyle(detail).fontSize)<parseFloat(getComputedStyle(detail.parentElement).fontSize)));
    await page.setViewportSize(viewport);
    // Only the native print dialogue is simulated. The application renders
    // the archived pages and handles confirmation against the migrated database.
    await page.evaluate(()=>{
      const print=ArchiveOutput.printFile;
      ArchiveOutput.printFile=function(){
        const printer=this.printFrame.contentWindow;
        printer.print=()=>printer.dispatchEvent(new Event("afterprint"));
        return print.call(this);
      };
    });
    const formState=async()=>(await db.query("select id,version,published from contract_private.sales_forms where contract_key='archive-test-0'")).rows;
    const [privateForm]=await formState();assert.equal(privateForm.published,null);
    await row.getByRole("button",{name:"إجراءات "+names[0]}).click();
    await row.getByRole("button",{name:"طباعة",exact:true}).click();
    await page.locator("#cancelPrinted").click();assert.deepEqual(await formState(),[privateForm]);
    await page.locator("#viewPrint").click();await page.locator("#confirmPrinted").click();
    await page.locator("#printResultDialog").waitFor({state:"hidden"});
    const [published]=await formState();assert.equal(published.id,privateForm.id);assert(published.published);
    await page.locator("#viewPrint").click();await page.locator("#confirmPrinted").click();
    await page.locator("#printResultDialog").waitFor({state:"hidden"});
    assert.deepEqual(await formState(),[published]);
    await page.locator("#viewClose").click();
    await register.getByRole("button",{name:"الفورمات",exact:true}).click();
    const publishedRow=register.getByRole("table",{name:"سجل الاستمارات"}).getByRole("row").filter({hasText:"بانتظار الاعتماد"});
    await publishedRow.waitFor();assert.equal(await publishedRow.count(),1);
    assert((await publishedRow.innerText()).includes("مدير تجريبي")||(await publishedRow.innerText()).includes(names[0]));
    await serve.collection(register,"عقود");
    console.log("PASS confirmed archive reprint appears once in published forms, cancellation leaves the form private");
    await row.getByRole("button",{name:"إجراءات "+names[0]}).click();
    await row.getByRole("button", { name: "حذف من الأرشيف" }).click();
    const reply = page.waitForResponse(
      (r) => r.request().method() === "POST" && r.request().postDataJSON().action === "remove_issued",
    );
    await page.locator("#feedbackAccept").click();
    assert.equal((await reply).status(), 200, failures.join("\n"));
    await row.waitFor({ state: "detached" });
    await serve.collection(register,"كتب");
    const key="archive-test-1";
    const revisions=async()=> (await db.query("select r.id,contract_private.revision_data(r) data,r.previous_revision_id from app.revisions r join app.contracts c on c.id=r.contract_id where c.client_key=$1 order by r.revision_no",[key])).rows;
    const [original]=await revisions();
    await register.getByRole("button",{name:"إجراءات "+names[1],exact:true}).click();
    await register.getByRole("button",{name:"تعديل",exact:true}).click();
    await page.waitForFunction(id=>!Services.home&&d.rewriteRevision===id,original.id);
    assert.equal(await page.evaluate(()=>d.number),original.data.number);
    await page.evaluate(()=>{
      d.notes="تعديل الكتاب بعد الإصدار";Services.saveCurrent(d);
      window.print=()=>{Services.beforePrint();Services.afterPrint();};
    });
    await page.evaluate(()=>{saveDraft();return Services.flush();});
    assert.equal((await db.query("select draft from contract_private.workspace_records where client_key=$1",[key])).rows[0].draft,null);
    const choose=async label=>{
      await page.locator("#printShortcut").click();
      const options=page.locator("#archiveRewriteActions");
      await options.waitFor();
      assert.deepEqual((await options.getByRole("button").allTextContents()).slice(0,2),
        ["طباعة واستبدال","طباعة بعدد جديد"]);
      await options.getByRole("button",{name:label,exact:true}).click();
    };
    const exported=page.waitForEvent("download");await choose("تصدير JSON");await exported;
    assert.equal((await revisions()).length,1);
    await page.evaluate(()=>{window.originalFixtureAsk=Feedback.ask;Feedback.ask=async()=>true;});
    await choose("طباعة واستبدال");
    await page.locator("#printResultDialog").waitFor();
    await page.locator("#cancelPrinted").click();
    assert.equal((await revisions()).length,1);
    const issued=page.waitForResponse(r=>r.request().method()==="POST"&&r.request().postDataJSON()?.action==="issue"&&r.request().postDataJSON().record===key);
    await choose("استبدال فقط");assert.equal((await issued).status(),200,failures.join("\n"));
    await page.waitForFunction(id=>d.rewriteRevision&&d.rewriteRevision!==id,original.id);
    const history=await revisions();assert.equal(history.length,2);assert.equal(history[1].data.number,original.data.number);
    assert.equal(history[1].previous_revision_id,original.id);assert.equal(history[1].data.notes,"تعديل الكتاب بعد الإصدار");
    await page.evaluate(()=>{d.notes="تعديل مطبوع";Services.saveCurrent(d);});
    await choose("طباعة واستبدال");
    await page.locator("#confirmPrinted").click();
    await page.waitForFunction(id=>d.rewriteRevision!==id,history[1].id);
    const final=await revisions();
    assert.equal(final.length,3);assert.equal(final[2].previous_revision_id,history[1].id);
    assert.equal(final[2].data.notes,"تعديل مطبوع");assert.equal(final[2].data.number,original.data.number);
    await page.evaluate(()=>{Feedback.ask=window.originalFixtureAsk;return SalesForms.open("archive");});
    await serve.collection(register,"كتب");
    for (const name of names.slice(1))
      await register.getByRole("checkbox", { name: "تحديد " + name, exact: true }).check();
    await register.getByRole("button", { name: "حذف المحدد" }).click();
    await page.locator("#feedbackAccept").click();
    await register
      .getByRole("checkbox", { name: "تحديد " + names[2], exact: true })
      .waitFor({ state: "detached" });
    assert.equal((await archive("list",{company})).length,1);
    await serve.collection(register,"عقود");
    const managedRow=register.getByRole("row").filter({hasText:managedBuyer});
    const startRemoval=async()=>{
      await managedRow.locator(".row-more").click();
      await managedRow.getByRole("button",{name:"حذف من الأرشيف"}).click();
      await page.locator("#feedbackAccept").click();
    };
    // A contracts clerk cannot close a colleague's draft.
    await startRemoval();
    await page.getByText("للمستند تعديل مفتوح.",{exact:true}).waitFor();
    await page.locator("#feedbackAccept").click();
    assert(await managedRow.isVisible());
    // Grant branch management to the fixture. The server now requests confirmation for this draft.
    await db.query("update app.branch_memberships set role='branch_manager' where branch_id=$1 and employee_id=$2",[office.id,staff]);
    const confirm=page.getByRole("button",{name:"إغلاق المسودة وحذف المستند",exact:true});
    await startRemoval();await confirm.waitFor();assert((await page.locator("#feedbackMessage").innerText()).includes(managedBuyer));
    await page.locator("#feedbackCancel").click();
    assert(await managedRow.isVisible());assert.equal((await archive("list",{company})).length,1);
    await startRemoval();await confirm.click();await managedRow.waitFor({state:"detached"});
    assert.deepEqual(await archive("list", { company }), []);
    const saved=await db.query(`select w.draft is null closed,w.deleted_draft->>'notes' notes,
      (select count(*)::int from app.revisions r join app.contracts c on c.id=r.contract_id where c.client_key=w.client_key) revisions,
      (select count(*)::int from public.ownership_qr q where q.record_key=w.client_key and q.archive_removed_at is not null) retired
      from contract_private.workspace_records w where w.client_key=$1`,[managedKey]);
    assert.deepEqual(saved.rows,[{closed:true,notes:"مسودة خاصة",revisions:2,retired:3}]);
    assert.deepEqual(failures, []);
    const audit = await db.query(
      `
      select c.client_key from app.contracts c
      join app.revisions r on r.id = c.current_revision_id
      where c.archive_removed_at is not null and r.state = 'finalized'
        and (select count(distinct e.action) from app.audit_events e
             where e.entity_type = 'contracts' and e.entity_id = c.id::text
               and e.actor_id = $1 and e.action in ('UPDATE', 'remove_issued')) = 2
    `,
      [actor],
    );
    assert.equal(audit.rows.length, 4);
    await page.locator(".workspace-menu summary:visible").click();
    await page.getByRole("button",{name:"المحذوفات",exact:true}).click();
    const bin=page.getByRole("dialog",{name:"المحذوفات"});
    const archived=bin.locator(".recycle-item").filter({hasText:managedBuyer}).filter({hasText:"مستند"});
    assert.equal(await bin.getByRole("button",{name:"حذف نهائي"}).count(),0);
    await archived.getByRole("button",{name:"استعادة"}).click();
    await page.locator("#feedbackAccept").click();
    await archived.waitFor({state:"detached"});
    await bin.getByRole("button",{name:"إغلاق"}).click();
    await managedRow.waitFor();
    actor=admin;assert((await archive("list",{company})).some(row=>row.record===managedKey));
    // Print directly from the drafts register before the contract has any archive revision.
    actor=staff;
    const draftNumber=(await db.query("select public.contract_number($1,$2) as r",[staff,{company,branch,record:"draft-print",mode:"claim"}])).rows[0].r.number;
    await archive("draft",{company,record:"draft-print",version:0,data:{contractType:"cash",recordId:"draft-print",companyId:company,numberBranch:branch,number:draftNumber,
      buyer:"طباعة من المسودات",formSellerId:seller,total:"500",cashReceived:"0",contractDate,brand:"changan",cashTransferLetter:false}});
    await serve.drafts(register);
    const draftRow=register.getByRole("row").filter({hasText:"طباعة من المسودات"});
    await draftRow.locator(".row-more").click();await draftRow.getByRole("button",{name:"طباعة",exact:true}).click();
    await page.locator("#confirmPrinted").click();
    await page.locator("#printResultDialog").waitFor({state:"hidden"});
    assert.deepEqual((await db.query("select c.current_revision_id is not null issued,f.published is not null published from app.contracts c join contract_private.sales_forms f on f.contract_key=c.client_key where c.client_key='draft-print'")).rows,[{issued:true,published:true}]);
    await page.locator("#viewClose").click();
    const bookRecord="draft-book-print",bookBuyer="تخويل تجريبي من المسودات";
    const bookNumber=(await db.query("select public.contract_number($1,$2) as r",
      [staff,{company,branch,record:bookRecord,mode:"claim"}])).rows[0].r.number;
    await archive("draft",{company,record:bookRecord,version:0,data:{recordId:bookRecord,companyId:company,
      numberBranch:branch,number:bookNumber,buyer:bookBuyer,contractDate,standaloneBook:"4",pages:[4]}});
    await page.evaluate(()=>SalesForms.open("drafts"));
    const bookRow=register.getByRole("row").filter({hasText:bookBuyer});
    await bookRow.locator(".row-more").click();
    await bookRow.getByRole("button",{name:"طباعة",exact:true}).click();
    const confirmation=page.locator("#printResultDialog");
    await confirmation.waitFor({timeout:8000});
    assert(!((await confirmation.locator("p").textContent()).includes("فورمته")));
    await confirmation.locator("#confirmPrinted").click();
    await confirmation.waitFor({state:"hidden"});
    assert.deepEqual((await db.query("select c.kind,c.display_number from app.contracts c where client_key=$1 and current_revision_id is not null",
      [bookRecord])).rows,[{kind:"letter",display_number:bookNumber}]);
    assert.equal((await db.query("select id from contract_private.sales_forms where contract_key=$1",[bookRecord])).rows.length,0);
    console.log("PASS printing a book from drafts archives it under the reserved number without creating a sales form");
    await page.locator("#viewClose").click();
    await serve.collection(register,"عقود");
    const issuedFromDraft=register.getByRole("row").filter({hasText:"طباعة من المسودات"});
    await issuedFromDraft.waitFor();
    await register.getByRole("button",{name:"فلترة",exact:true}).click();
    const writerFilter=register.getByRole("button",{name:"كاتب العقد",exact:true});
    const writerMenu=register.getByRole("group",{name:"كاتب العقد",exact:true});
    await writerFilter.click();
    const {rows:[staffWriter]}=await db.query("select display_name from app.employees where id=$1",[staff]);
    const staffChoice=writerMenu.getByRole("checkbox",{name:staffWriter.display_name,exact:true});
    const publisherChoice=writerMenu.getByRole("checkbox",{name:publisher.display_name,exact:true});
    await staffChoice.check();
    assert(await issuedFromDraft.isVisible());
    assert.equal(await managedRow.count(),0);
    await publisherChoice.check();
    assert(await issuedFromDraft.isVisible()&&await managedRow.isVisible());
    assert(await staffChoice.isChecked()&&await publisherChoice.isChecked());
    await staffChoice.uncheck();
    assert(await managedRow.isVisible());
    assert.equal(await issuedFromDraft.count(),0);
    await writerMenu.getByRole("button",{name:"مسح التحديد"}).click();
    assert(await issuedFromDraft.isVisible()&&await managedRow.isVisible());
    console.log("PASS writer appears beneath the seller and filters the contracts archive by employee");
    assert.deepEqual(failures,[]);
    console.log("PASS printing a contract from the drafts register archives the printed snapshot and publishes the form");
    console.log("PASS manager cancellation and confirmed deletion of an issued cash contract with another employee’s private draft, two revisions and three QR codes");
    console.log(
      "PASS single and bulk archive removal from the register under the API role, same-number replacement, cancelled printing, export and contracts staff attribution",
    );
  } finally {
    await browser.close();
    await server.close();
    await db.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
