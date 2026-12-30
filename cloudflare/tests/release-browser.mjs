// Integration check for the Pages bundle, session cookie, gateway and Worker
// business operations, with an in-memory database and no network forwarding.
import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import bcrypt from "bcryptjs";
import { issue } from "../worker/issue.mjs";
import { agencies } from "../worker/agencies.mjs";
import { changeForm } from "../worker/form-changes.mjs";
import BankTerms from "../../bank-terms.js";
import { bankOperation } from "../worker/banks.mjs";
import { PDFDocument } from "pdf-lib";
import { dailyLimitResponse } from "../worker/diagnostics.mjs";
import { openLogin, signIn } from "./browser-session.mjs";
import { staging } from "./db.mjs";

const root = resolve(process.env.CONTRACT_TEST_BUILD || "work/cf-demo");
const origin = "https://bakheet-contracts.pages.dev";
// Some tests replace the initial empty archive using a mock HTTP handler
// after login. Announce that fixture change just like a committed server edit.
async function replaceArchiveFixture(DB,page){
  DB.db.exec("UPDATE cf_register_clock SET documents=hex(randomblob(12)) WHERE id=1");
  await page.evaluate(()=>Cloud.registerCache.check());
}
const seller = "11111111-1111-4111-8111-111111111111";

test("a quota response keeps a remembered session and allows immediate recovery without re-entering credentials", async (t) => {
  const DB=staging(t), password=crypto.randomUUID();
  DB.db.prepare("UPDATE auth__users SET encrypted_password=? WHERE id='demo'").run(bcrypt.hashSync(password,4));
  const {page,ready,errors}=await signIn(t,DB,"demofixture",password);
  let blocked=true, attempts=0;
  await page.route("**/api/contract-access",async route=>{
    const action=route.request().postDataJSON().action;
    if(!blocked||!["session","refresh"].includes(action))return route.fallback();
    attempts++;
    const response=dailyLimitResponse(Error("D1_ERROR: Your account has exceeded D1's free tier daily row read limit."));
    return route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()});
  });
  await page.reload();
  await page.getByText(/يتجدد الحد الساعة ٣ فجراً/).waitFor();
  assert.ok(await page.evaluate(()=>localStorage.getItem("contract-auth")));
  assert.equal(attempts,1);
  blocked=false;
  await page.getByRole("button",{name:"إعادة الاتصال"}).click();
  await ready();
  assert.deepEqual(errors,[]);
});

test("a throttled browser keeps its session without a retry loop", async t => {
  const DB=staging(t), password=crypto.randomUUID();
  DB.db.prepare("UPDATE auth__users SET encrypted_password=? WHERE id='demo'").run(bcrypt.hashSync(password,4));
  const {page,ready,errors}=await signIn(t,DB,"demofixture",password);
  let blocked=true, attempts=0;
  await page.route("**/api/contract-access",async route=>{
    if(!blocked||!["session","refresh"].includes(route.request().postDataJSON().action))return route.fallback();
    attempts++;
    return route.fulfill({status:429,headers:{"Retry-After":"10"},json:{code:"rate_limit",retryAfter:10,error:"طلبات كثيرة. انتظر قليلاً."}});
  });
  await page.reload();
  await page.getByText(/طلبات كثيرة/).waitFor({timeout:8000});
  await page.evaluate(()=>window.dispatchEvent(new Event("online")));
  await page.waitForTimeout(2100);
  assert.equal(attempts,1);
  assert.ok(await page.evaluate(()=>localStorage.getItem("contract-auth")));
  blocked=false;
  await page.getByRole("button",{name:"إعادة الاتصال"}).click();
  await ready();
  assert.deepEqual(errors,[]);
});

test("staff signs in, resumes a draft, issues once, reads the original form and signs out", async (t) => {
  const DB = staging(t);
  const password = crypto.randomUUID();
  DB.db
    .prepare("UPDATE auth__users SET encrypted_password=? WHERE id='demo'")
    .run(bcrypt.hashSync(password, 4));
  DB.db.exec(`
    INSERT INTO auth__users(id,is_sso_user,is_anonymous) VALUES('${seller}',0,0);
    INSERT INTO app__employees VALUES('${seller}','بائع تجريبي',1,CURRENT_TIMESTAMP);
    INSERT INTO app__company_memberships VALUES('test','${seller}','staff',1,1,'sales');
    INSERT INTO app__branch_memberships VALUES('test','br','${seller}','employee',1);
  `);
  const {page, ready, errors, calls} = await signIn(t, DB, "demofixture", password);
  const draft = await page.evaluate(async (seller) => {
    const record = crypto.randomUUID(),
      company = "bakheet";
    const { number, numberYear } = await Cloud.request("number", {
      company,
      record,
      mode: "claim",
      branch: "A",
    });
    const data = {
      recordId: record,
      companyId: company,
      numberBranch: "A",
      number,
      numberYear,
      contractType: "cash",
      buyer: "تجريبي",
      formSellerId: seller,
      vin: "SAMPLE-005",
      cashReceived: "500",
      total: "500",
      formFees: "525",
      contractDate: new Date().toISOString().slice(0, 10),
    };
    const saved = await Cloud.write("draft", data);
    return { record, number, version: saved.version };
  }, seller);
  assert.ok(draft.number && draft.version > 0);
  DB.db.exec("UPDATE cf_sessions SET expires=0");
  await page.reload();
  await ready();
  assert.equal(calls.filter((a) => a === "login").length, 1);
  assert.equal(calls.filter((a) => a === "refresh").length, 1);
  const result = await page.evaluate(async (draft) => {
    const doc = await Cloud.getDocument(draft.record, "draft");
    if (
      !doc ||
      doc.data.buyer !== "تجريبي" ||
      doc.cloudVersion !== draft.version
    )
      throw Error("draft mismatch");
    const extra = {
      confirmedPrint: true,
      printRequest: crypto.randomUUID(),
      config: { design: {} },
    };
    const first = await Cloud.write("issue", doc.data, extra);
    const replay = await Cloud.write("issue", doc.data, extra);
    const archived = await Cloud.getDocument(
      draft.record,
      "printed",
      first.revision,
    );
    return {
      first: first.revision,
      second: replay.revision,
      number: archived?.data.number,
      buyer: archived?.data.buyer,
      seller: archived?.data.formSellerId,
    };
  }, draft);
  assert.ok(result.first);
  assert.equal(result.first, result.second);
  assert.equal(result.number, draft.number);
  assert.equal(result.buyer, "تجريبي");
  assert.equal(result.seller, seller);
  for (const name of [
    "issued_forms",
    "print_confirmations",
    "sales_forms",
    "agency_items",
  ]) {
    assert.equal(
      DB.db.prepare("SELECT count(*) n FROM contract_private__" + name).get().n,
      1,
      name,
    );
  }
  // Revoke archive rights while the tab still holds its original profile.
  // The current server-side grant must also govern a direct document read.
  DB.db.exec(
    `INSERT INTO contract_private__branch_document_defaults VALUES('br','{"archive":false}',1)`,
  );
  const afterRevoke = await page.evaluate(
    async ({ record, revision }) => {
      const register = await Cloud.request("document_page", {
        mode: "archive",
        company: "bakheet",
      });
      let denied;
      try {
        await Cloud.request("read", { company: "bakheet", record, revision });
      } catch (error) {
        denied = error.status;
      }
      return {
        rows: register.rows.length,
        denied,
        employee: (await Cloud.request("session")).userId,
      };
    },
    { record: draft.record, revision: result.first },
  );
  assert.deepEqual(afterRevoke, { rows: 0, denied: 403, employee: "demo" });
  assert.equal(calls.filter((a) => a === "refresh").length, 1);
  await page
    .evaluate(() => Cloud.logout())
    .catch((e) => {
      if (!/navigation|destroyed/.test(e.message)) throw e;
    });
  await page.locator("[name=username]").waitFor();
  assert.equal(DB.db.prepare("SELECT count(*) n FROM cf_sessions").get().n, 0);
  assert.deepEqual(errors, []);
});

for (const flagged of [true, false]) {
  const kind = flagged ? "flagged" : "legacy unflagged";
  test(`a scanned image appears in the signed-in transfer archive without a page reload (${kind})`,
    t => checkTransferScan(t, flagged));
}

test("register cache reopens expanded pages, resumes cursors, and respects reload, changes and access",async t=>{
  const {DB,password}=await printWorkspace(t);
  const {page,errors,ready,calls}=await signIn(t,DB,"demofixture",password);
  const rows=page.locator("#salesWorkspace .forms-lists tbody tr");
  const pages=[],changed=new Date().toISOString();
  const docs=Array.from({length:64},(_,i)=>({
    company:"bakheet",branch:"A",type:"printed",record:"cached-"+i,changed,
    data:{buyer:"اختبار "+i,number:String(i+1),contractType:"cash"}
  }));
  await page.route("**/api/contract-access",async route=>{
    const p=route.request().postDataJSON();
    if(p.action!=="document_page"||p.mode!=="archive"||p.collection&&p.collection!=="contracts")return route.fallback();
    const first=docs.findIndex(r=>r.record===p.cursor)+1;
    pages.push(first);
    return route.fulfill({json:{scope:"sample",rows:docs.slice(first,first+p.size),more:first+p.size<docs.length}});
  });
  const archive=()=>page.evaluate(()=>SalesForms.visit("archive","contracts"));
  const forms=()=>page.evaluate(()=>SalesForms.visit("forms"));
  const more=()=>page.locator("#salesWorkspace .register-more").click();
  await page.evaluate(()=>SalesForms.open("archive"));
  await more();await rows.nth(49).waitFor();
  const top=await page.evaluate(()=>SalesForms.registerScroller.scrollTop=350);
  await forms();
  const baseline=calls.length;
  await archive();
  assert.equal(await rows.count(),50);
  assert.equal(await page.evaluate(()=>SalesForms.registerScroller.scrollTop),top);
  assert.deepEqual(pages,[0,25]);
  await more();await rows.nth(63).waitFor();
  await forms();
  assert.ok(!calls.slice(baseline).includes("forms_list"));
  await archive();
  assert.equal(await rows.count(),64);
  assert.deepEqual(pages,[0,25,50]);
  await page.reload();await ready();
  assert.deepEqual(pages,[0,25,50]);
  assert.equal(await rows.count(),64);
  await page.evaluate(()=>{window.oldRow=SalesForms.content.querySelector("tbody tr");return SalesForms.open("archive",false,true);});
  assert.equal(await page.evaluate(()=>window.oldRow.isConnected),true);
  docs[0].data.buyer="بعد التحديث";
  DB.db.exec("UPDATE cf_register_clock SET documents=hex(randomblob(12)) WHERE id=1");
  await page.evaluate(()=>SalesForms.refreshButton.click());
  await rows.first().getByText("بعد التحديث").waitFor();
  await forms();
  const before=pages.length;
  await page.evaluate(()=>{const other=new BroadcastChannel("bk-register-changes");other.postMessage(["contracts"]);other.close();});
  await page.waitForFunction(()=>!SalesForms.registerSlot("archive","contracts").value);
  await archive();
  assert.equal(pages.length,before+1);
  assert.equal(await page.evaluate(()=>{
    const slot=SalesForms.registerSlot("archive","contracts");
    if(!slot.value)return false;
    Cloud.clearRegisterAccess();
    slot.put({rows:[]});
    return !SalesForms.registerSlot("archive","contracts").value;
  }),true);
  assert.deepEqual(errors,[]);
});

test("the session heartbeat skips unchanged lists and picks up other employees' edits",async t=>{
  const {DB,password}=await printWorkspace(t);
  const {page,calls,errors}=await signIn(t,DB,"demofixture",password);
  const requests=()=>calls.filter(a=>["forms_list","ownership_list","document_page"].includes(a)).length;
  await page.evaluate(()=>SalesForms.visit("forms"));
  const baseline=requests();
  const tick=()=>page.evaluate(async()=>{
    SalesForms.listUpdated=Date.now()-46000;
    Cloud.refreshJobs.get("staff-session").run();
    await Cloud.refreshJobs.get("register").run();
    return !!Cloud.account.registerClock?.forms;
  });
  assert.equal(await tick(),true);
  assert.equal(requests(),baseline);
  const insert=DB.db.prepare("INSERT INTO contract_private__sales_forms(id,company_id,branch_id,author,data,version,changed,created_at,published,editor_origin) VALUES(?,'test','br','demo',?,1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,0)");
  const id=crypto.randomUUID(),body=JSON.stringify({buyer:"تغيير من جهاز آخر",contractType:"cash"});
  DB.db.exec("BEGIN");insert.run(id,body);DB.db.exec("ROLLBACK");
  await tick();
  assert.equal(requests(),baseline,"a rollback must leave the cache valid");
  insert.run(id,body);
  await tick();
  const entry=page.locator("#salesWorkspace .forms-lists").getByText("تغيير من جهاز آخر",{exact:true});
  await entry.waitFor();
  assert.equal(requests(),baseline+1);
  await tick();
  assert.equal(requests(),baseline+1);
  DB.db.prepare("UPDATE contract_private__sales_forms SET removed_at=CURRENT_TIMESTAMP WHERE id=?").run(id);
  await tick();
  await entry.waitFor({state:"detached"});
  assert.equal(requests(),baseline+2);
  assert.deepEqual(errors,[]);
});

test("a slow refresh cannot block a cached table or replace the next screen",async t=>{
  const {DB,password}=await printWorkspace(t);
  const {page,errors}=await signIn(t,DB,"demofixture",password);
  await page.evaluate(async()=>{
    await SalesForms.visit("forms");
    // Simulate a missed heartbeat and an entry older than the short reuse window.
    RegisterCache.checkedAt=0;
    const cached=SalesForms.registerSlot("archive","contracts");
    cached.put(cached.value,Date.now()-65000);
  });
  let resume;
  const held=new Promise(resolve=>resume=resolve);
  await page.route("**/api/contract-access",async route=>{
    const p=route.request().postDataJSON();
    if(p.action!=="document_page"||p.mode!=="archive")return route.fallback();
    await held;
    await route.fulfill({json:{rows:[],more:false}});
  });
  try{
    const requested=page.waitForRequest(req=>req.url().endsWith("/api/contract-access")&&req.postDataJSON()?.action==="document_page");
    const enter=page.evaluate(()=>SalesForms.visit("archive","contracts"));
    await requested;
    await page.waitForFunction(()=>SalesForms.listing&&SalesForms.currentTab==="archive"&&
      SalesForms.content.querySelector(".forms-register")&&!Activity.foreground.has("workspace")&&!Activity.pending,null,{timeout:2000});
    await enter;
    await page.evaluate(()=>SalesForms.visit("forms"));
  }finally{resume();}
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.equal(await page.evaluate(()=>SalesForms.currentTab),"forms");
  assert.deepEqual(errors,[]);
});

test("a full tab storage quota falls back to memory without mixing employees or branches",async t=>{
  const {DB,password}=await printWorkspace(t);
  const {page,calls,errors}=await signIn(t,DB,"demofixture",password);
  await page.evaluate(async()=>{
    const set=Storage.prototype.setItem;
    Storage.prototype.setItem=function(key,value){
      if(key.startsWith(Cloud.registerPrefix))throw new DOMException("Full","QuotaExceededError");
      return set.call(this,key,value);
    };
    RegisterCache.clear();
    await SalesForms.open("archive");
    await SalesForms.visit("forms");
  });
  const baseline=calls.length;
  const result=await page.evaluate(async()=>{
    await SalesForms.visit("archive","contracts");
    const slot=()=>SalesForms.registerSlot("archive","contracts");
    const cached=!!slot().value;
    SalesForms.selectedBranches=["A","B"];
    const otherBranches=!!slot().value;
    SalesForms.selectedBranches=[];
    Cloud.tokens.generation=crypto.randomUUID();
    const otherLogin=!!slot().value;
    return {cached,otherBranches,otherLogin};
  });
  assert.deepEqual(result,{cached:true,otherBranches:false,otherLogin:false});
  assert.ok(!calls.slice(baseline).includes("document_page"));
  assert.deepEqual(errors,[]);
});

test("contract archive filters unassigned sales across pages without including purchases or third-party deals",async t=>{
  const DB=staging(t),password=crypto.randomUUID();
  DB.db.prepare("UPDATE auth__users SET encrypted_password=? WHERE id='demo'").run(bcrypt.hashSync(password,4));
  const {page,errors}=await signIn(t,DB,"demofixture",password);
  const panel=page.locator("#salesWorkspace"),rows=panel.locator(".forms-lists tbody tr");
  const button=name=>panel.getByRole("button",{name,exact:true});
  const changed=new Date().toISOString();
  const docs=Array.from({length:33},(_,i)=>({
    company:"bakheet",branch:"A",record:"doc-"+i,type:"printed",changed,
    seller:i===0?"بائع أول":i<25?"بائع ثان":i===25?"  ":null,
    data:{buyer:"زبون "+i,number:String(i+1),contractType:i>=31?"external":"cash",
      ...(i===30?{externalBuyerCompany:"bakheet"}:i===32?{externalSellerCompany:"bakheet",externalBuyer:"زبون خارجي"}:{})}
  }));
  docs[29].data.buyer=await page.evaluate(()=>Cloud.company.name);
  const pages=[];
  await page.route("**/api/contract-access",async route=>{
    const p=route.request().postDataJSON();
    if(p.action!=="document_page"||p.mode!=="archive")return route.fallback();
    const start=docs.findIndex(r=>r.record===p.cursor)+1,end=start+p.size;
    pages.push(start);
    return route.fulfill({json:{scope:"contracts",rows:docs.slice(start,end),more:end<docs.length}});
  });
  await replaceArchiveFixture(DB,page);
  await page.evaluate(()=>SalesForms.open("archive"));
  await rows.nth(24).waitFor();
  await button("فلترة").click();
  await button("البائع").click();
  const choices=panel.getByRole("group",{name:"البائع",exact:true});
  const missing=choices.getByRole("checkbox",{name:"غير محدد",exact:true});
  assert.equal(await missing.count(),1);
  assert.deepEqual(pages,[0]);
  await missing.check();
  await rows.nth(4).waitFor();
  assert.deepEqual(pages,[0,25]);
  assert.equal(await rows.count(),5);
  assert.match(await rows.last().innerText(),/زبون خارجي/);
  assert.equal(await rows.filter({hasText:"غير محدد"}).count(),5);
  await choices.getByRole("checkbox",{name:"بائع أول",exact:true}).check();
  assert.equal(await rows.count(),6);
  await page.keyboard.press("Escape");
  await button("إزالة البائع · غير محدد").click();
  assert.equal(await rows.count(),1);
  await button("مسح الكل").click();
  assert.equal(await rows.count(),25);
  await page.setViewportSize({width:390,height:800});
  await button("البائع").click();
  await missing.check();
  await page.keyboard.press("Escape");
  await button("نوع المستند").click();
  await panel.getByRole("checkbox",{name:"نقدي",exact:true}).check();
  assert.equal(await rows.count(),4);
  await page.keyboard.press("Escape");
  await page.evaluate(()=>SalesForms.setArchiveCollection("letters"));
  assert.deepEqual(await page.evaluate(()=>SalesForms.filterState("archive").seller),[]);
  assert.deepEqual(errors,[]);
});

test("كتب filters by one or more document types including those beyond the first page", async t => {
  const DB=staging(t), password=crypto.randomUUID();
  DB.db.prepare("UPDATE auth__users SET encrypted_password=? WHERE id='demo'").run(bcrypt.hashSync(password,4));
  const {page,errors}=await signIn(t,DB,"demofixture",password);
  const panel=page.locator("#salesWorkspace"), rows=panel.locator(".forms-lists tbody tr");
  const button=name=>panel.getByRole("button",{name,exact:true});
  const types=[[4,"تخويل قيادة"],[3,"التنازل"],[184101,"فتح حساب"],[184102,"غلق حساب"],
    [184103,"تعهد استلام مركبة"],[184104,"تعهد تسليم مركبة"],[184106,"عرض | نقل"],[99001,"كتاب مخصص"]];
  const pages=[], changed=new Date().toISOString();
  const letters=Array.from({length:28},(_,i)=>{
    const [id,name]=types[i===25?7:i===26?0:i===27?1:i%7];
    return {type:"printed",company:"bakheet",branch:"A",record:"letter-"+i,changed,signed:i===25,
      data:{buyer:"مستفيد "+i,number:String(i+1),standaloneBook:i===26?"4":id,
        bookTitle:i===26?"تخويل سابق":name,contractType:"cash"}};
  });
  await page.route("**/api/contract-access",async route=>{
    const p=route.request().postDataJSON();
    if(p.action!=="document_page"||p.collection!=="letters")return route.fallback();
    pages.push(p.cursor);
    const start=letters.findIndex(r=>r.record===p.cursor)+1, end=start+p.size;
    return route.fulfill({json:{scope:"letters",rows:letters.slice(start,end),more:end<letters.length}});
  });
  const visit=async label=>{
    const rail=page.locator(".bk-rail");
    const mobile=await page.locator(".bk-bottom").isVisible();
    if(mobile)await page.locator(".bk-bottom").getByRole("button",{name:"الأرشيف",exact:true}).click();
    const menu=mobile?page.getByRole("dialog",{name:"الأرشيف"}):rail;
    await menu.getByRole("button",{name:"ال"+label,exact:true}).click();
    // Both archives use the same filter label. Wait for the requested table.
    if(label==="كتب")await button("مستفيد 0").waitFor();
    else await panel.locator(".document-register:not(.vehicle-register)").waitFor({state:"attached"});
  };
  await visit("كتب");
  await button("فلترة").click();
  const kind=button("نوع المستند"), choices=panel.getByRole("group",{name:"نوع المستند",exact:true});
  assert.equal(await kind.count(),1);
  assert.deepEqual(pages,[undefined]);
  await kind.click();
  const custom=choices.getByRole("checkbox",{name:"كتاب مخصص"});
  await custom.waitFor();
  assert.equal(await choices.getByRole("checkbox").count(),8);
  assert.deepEqual(pages,[undefined,"letter-24"]);
  const search=choices.getByRole("searchbox");
  await search.fill("مخصص");
  assert.equal(await choices.getByRole("checkbox").count(),1);
  await search.press("ArrowDown");
  await page.keyboard.press("Space");
  assert.equal(await custom.isChecked(),true);
  assert.equal(await rows.count(),1);
  assert.match(await rows.innerText(),/مستفيد 25/);
  await search.fill("");
  await choices.getByRole("checkbox",{name:"تخويل قيادة"}).check();
  assert.equal(await rows.count(),6);
  assert.match(await rows.last().innerText(),/تخويل سابق/);
  await page.keyboard.press("Escape");
  await panel.getByRole("radio",{name:"مرفوعة",exact:true}).check();
  assert.equal(await rows.count(),1);
  await panel.getByRole("radio",{name:"الكل",exact:true}).check();
  await button("إزالة نوع المستند · كتاب مخصص").click();
  assert.equal(await rows.count(),5);
  await button("مسح الكل").click();
  assert.equal(await rows.count(),25);
  await page.setViewportSize({width:390,height:800});
  await kind.click();
  await custom.waitFor();
  assert.ok(await choices.evaluate(el=>el.getBoundingClientRect().left>=0&&el.getBoundingClientRect().right<=innerWidth+1));
  await custom.check();
  await page.keyboard.press("Escape");
  assert.deepEqual(pages,[undefined,"letter-24"]);
  await page.evaluate(()=>SalesForms.backToRegister());
  assert.equal(await page.evaluate(()=>SalesForms.filterState("archive").kind.length),0);
  await visit("كتب");
  await kind.click();
  await custom.check();
  await page.keyboard.press("Escape");
  await visit("عقود");
  assert.equal(await page.evaluate(()=>SalesForms.filterState("archive").kind.length),0);
  assert.deepEqual(errors,[]);
});

test("settlements have their own archive, search, cached navigation and export without duplicating books",async t=>{
  const DB=staging(t),password=crypto.randomUUID();
  DB.db.prepare("UPDATE auth__users SET encrypted_password=? WHERE id='demo'").run(bcrypt.hashSync(password,4));
  for(const [record,number,standaloneBook,bookTitle,buyer] of [
    ["agreement","2","184105","تسوية","اسم التجربة"],["other","3",4,"تخويل قيادة","اسم آخر"]
  ]){
    DB.db.prepare("INSERT INTO contract_private__reservations VALUES(?,'test','br','demo','A',?,0,?,0,2026)").run(record,Number(number),number);
    await issue(DB,"demo",{action:"issue",record,version:0,company:"bakheet",printRequest:crypto.randomUUID(),
      config:{design:{},fixed:{organizer:"منظّم تجريبي"}},data:{number,standaloneBook,bookTitle,buyer,recordId:record,
        contractType:"cash",companyId:"bakheet",numberBranch:"A",contractDate:"2026-12-19",total:"1250000",vin:"TEST123456789"}});
  }
  const {page,errors,calls,ready}=await signIn(t,DB,"demofixture",password);
  const visit=name=>page.locator(".bk-rail").getByRole("button",{name,exact:true}).click();
  const panel=page.locator("#salesWorkspace"),rows=panel.locator(".forms-lists tbody tr");
  const check=async name=>{await rows.getByRole("button",{name,exact:true}).waitFor();assert.equal(await rows.count(),1);};
  await visit("الكتب");await check("اسم آخر");
  await visit("التسويات");await check("اسم التجربة");
  assert.match(await rows.innerText(),/1,250,000/);
  assert.match(await panel.locator(".forms-lists thead").innerText(),/مبلغ التسوية/);
  const search=panel.getByRole("searchbox",{name:"بحث",exact:true});
  await search.fill("اسم آخر");assert.equal(await rows.count(),0);
  await search.fill("123456789");await check("اسم التجربة");await search.fill("");
  const baseline=calls.length;
  await visit("الكتب");await check("اسم آخر");
  await visit("التسويات");await check("اسم التجربة");
  assert.ok(!calls.slice(baseline).includes("document_page"));
  await page.reload();await ready();await check("اسم التجربة");
  const report=await page.evaluate(async()=>{
    const result=await SalesForms.reportRows(["letters","settlements"],[],"","",new AbortController().signal);
    return result.map(r=>[r.scope,r.recordId,r.settlementAmount]);
  });
  assert.deepEqual(report.sort(),[["letters","other",null],["settlements","agreement",1250000]]);
  await page.evaluate(()=>SalesForms.exportArchive());
  const dialog=page.locator(".report-picker");
  await dialog.getByRole("button",{name:"السجل",exact:true}).click();
  await dialog.getByRole("checkbox",{name:"التسويات",exact:true}).check();
  await page.keyboard.press("Escape");
  await dialog.getByRole("button",{name:"أعمدة الكشف",exact:true}).click();
  assert.equal(await dialog.getByRole("checkbox",{name:/مبلغ التسوية/}).count(),1);
  await page.keyboard.press("Escape");
  const saved=page.waitForEvent("download");
  await dialog.getByRole("button",{name:"تنزيل Excel"}).click();
  const workbook=await readFile(await (await saved).path());
  assert.ok(workbook.includes(Buffer.from("اسم التجربة")));
  assert.ok(workbook.includes(Buffer.from("1250000")));
  assert.ok(!workbook.includes(Buffer.from("اسم آخر")));
  const oldFilters=await page.evaluate(()=>{
    const selections=[];
    for(const kind of [["184105"],["4","184105"]]){
      WorkspacePosition.register({filters:{archive:{collection:"letters",kind}}});
      const state=SalesForms.filterState("archive");
      selections.push([state.collection,state.kind]);
    }
    return selections;
  });
  assert.deepEqual(oldFilters,[["settlements",[]],["letters",["4"]]]);
  assert.deepEqual(errors,[]);
});

test("dashboard seller links follow the published contracts when both live forms show the same name", async t=>{
  const DB=staging(t),q=DB.db,password=crypto.randomUUID();
  q.prepare("UPDATE auth__users SET encrypted_password=? WHERE id='demo'").run(bcrypt.hashSync(password,4));
  q.exec(`
    UPDATE app__branch_memberships SET role='branch_manager' WHERE employee_id='demo';
    INSERT INTO app__contracts(id,company_id,branch_id,kind,created_by,created_at,client_key)
      VALUES('second','test','br','cash','demo',CURRENT_TIMESTAMP,'second');
    INSERT INTO app__revisions(id,contract_id,company_id,branch_id,revision_no,state,lock_version,template_version_id,
      contract_date,contract_time,date_manually_set,time_manually_set,timezone,company_snapshot,organizer_snapshot,
      notes,transfer_note,no_warranty,custom_fields,print_options,calculation_version,finalized_by,finalized_at)
      SELECT 'rev2','second',company_id,branch_id,revision_no,state,lock_version,template_version_id,contract_date,
      contract_time,date_manually_set,time_manually_set,timezone,company_snapshot,organizer_snapshot,notes,transfer_note,
      no_warranty,custom_fields,print_options,calculation_version,finalized_by,finalized_at FROM app__revisions WHERE id='rev';
    UPDATE app__contracts SET current_revision_id='rev2' WHERE id='second';
  `);
  const names=["البائع الأول","البائع الثاني"];
  for(const [i,record] of ["archived","second"].entries()){
    q.prepare("INSERT INTO contract_private__reservations VALUES(?,'test','br','demo','A',?,0,?,1,2026)")
      .run(record,i+1,String(i+1));
    q.prepare("INSERT INTO contract_private__workspace_records(client_key,version,modified) VALUES(?,1,CURRENT_TIMESTAMP)").run(record);
    q.prepare("INSERT INTO cf_revision_index(revision_id,fields) VALUES(?,?)").run(i?"rev2":"rev",JSON.stringify({
      contractType:"cash",buyer:"عميل "+record,number:String(i+1),total:2000-i*1000,formSellerId:"seller"+i,formSellerName:names[i]}));
    q.prepare(`INSERT INTO contract_private__sales_forms
      (id,company_id,branch_id,author,data,version,changed,contract_key,author_label,created_at,editor_origin)
      VALUES(?,'test','br','demo','{"formSellerId":"seller1"}',1,CURRENT_TIMESTAMP,?,?,CURRENT_TIMESTAMP,0)`)
      .run("form-"+i,record,names[1]);
  }
  const {page,errors}=await signIn(t,DB,"demofixture",password);
  for(const [i,record] of ["archived","second"].entries()){
    await page.locator(".bk-rail").getByRole("button",{name:"الرئيسية",exact:true}).click();
    const rows=page.locator('[data-widget="sellers"] li');
    await rows.first().waitFor();
    assert.deepEqual(await rows.locator("strong").allTextContents(),names);
    await rows.nth(i).getByRole("button",{name:names[i]}).click();
    const list=page.locator("#salesWorkspace .forms-lists tbody tr");
    await list.first().waitFor();
    assert.equal(await list.count(),1);
    assert.ok((await list.innerText()).includes("عميل "+record));
  }
  assert.deepEqual(errors,[]);
});

test("the monthly dashboard counts issued sales once and keeps search and branch filters across device sizes", async t=>{
  const DB=staging(t),password=crypto.randomUUID();
  DB.db.prepare("UPDATE auth__users SET encrypted_password=? WHERE id='demo'").run(bcrypt.hashSync(password,4));
  DB.db.exec("UPDATE app__company_memberships SET role='administrator' WHERE employee_id='demo'");
  for(const [i,branch,name,model] of [[0,"br","الاختبار الأول","شانجان UNI-T"],[1,"br2","الاختبار الثاني","شانجان CS95 Plus"]]){
    DB.db.prepare("INSERT INTO contract_private__sales_forms(id,company_id,branch_id,author,data,version,changed,created_at,published,editor_origin) VALUES(?,'test',?,'demo',?,1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,0)")
      .run(crypto.randomUUID(),branch,JSON.stringify({contractType:"cash",buyer:name,car:model,vin:"TEST-VIN-"+i}));
  }
  const {page,errors}=await signIn(t,DB,"demofixture",password);
  const rail=page.locator(".bk-rail");
  assert.equal(await page.evaluate(()=>SalesForms.currentTab),"archive");
  await page.locator("#workspaceHeader .register-search input").waitFor();
  assert.equal(await page.locator(".bk-main").count(),0);
  assert.deepEqual(await rail.locator(".bk-nested button").allTextContents(),["العقود","نقل الملكية","الكتب","التسويات","المصارف","الوكالات"]);
  await rail.locator(".bk-template").first().waitFor();
  assert.deepEqual(await rail.locator(".bk-template-list").first().locator(".bk-template").allTextContents(),["كاش","أقساط","استبدال","خارجي","ترشيح"]);
  await rail.getByRole("button",{name:"الرئيسية",exact:true}).click();
  await page.evaluate(async()=>document.fonts.ready);
  assert.equal(await page.locator(".bk-new,.bk-plus,.shell-create-group,#bkNewMenu,.bk-add-form").count(),0);
  assert.ok(await rail.getByRole("button",{name:"فورمة جديدة",exact:true}).isVisible());
  await page.locator(".bk-metrics").waitFor();
  const totals=()=>page.locator(".bk-metrics strong").allTextContents();
  assert.deepEqual(await totals(),["0","0"],"published forms alone are not issued sales");
  await replaceArchiveFixture(DB,page);
  await page.evaluate(async()=>{
    const issued=["cash","exchange","installment","external"].map((contractType,i)=>({
      seller:i?"الاختبار الثاني":"الاختبار الأول",branch:i?"B":"A",
      data:{contractType,total:String(2000+i*1000),buyer:"شركة زبون"}
    }));
    issued.push(
      {seller:null,branch:"A",data:{contractType:"cash",buyer:"مشتري فرد",total:"3000",vin:"RESOLD"}},
      {seller:null,branch:"A",data:{contractType:"external",externalSellerCompany:Cloud.company.id,externalBuyer:"مشتري خارجي",total:"2000"}},
      {seller:"  ",branch:"A",data:{contractType:"installment",buyer:"زبون آخر",total:"1000"}},
      {seller:null,branch:"A",data:{contractType:"external",externalBuyerCompany:Cloud.company.id,vin:"RESOLD",total:"30000000"}},
      {seller:null,branch:"B",data:{contractType:"installment",buyer:"شركة "+Cloud.company.name,total:"60000000"}},
      {seller:"الاختبار الثاني",branch:"B",data:{contractType:"exchange",externalBuyerCompany:Cloud.company.id,total:"20000000"}},
      {seller:"الاختبار الأول",branch:"A",data:{contractType:"cash",buyer:Cloud.company.name,total:"15000000"}}
    );
    const changed=new Date().toISOString();
    Cloud.documentPage=async()=>({rows:issued.map((r,i)=>({...r,record:"fixture-"+i,type:"printed",changed,company:Cloud.company.id}))});
    await SalesForms.open("home");
  });
  const rows=page.locator(".bk-analysis > .bk-ranking li");
  assert.deepEqual(await totals(),["15,000","6"]);
  assert.equal(await rows.count(),3);
  const unassigned=rows.filter({hasText:"غير محدد"});
  assert.equal(await unassigned.locator(".bk-sold").textContent(),"3 من 6");
  assert.match(await unassigned.locator(".bk-amount").textContent(),/^6,000 /);
  assert.deepEqual(await page.locator(".bk-distribution .bk-ranking").first().locator(".bk-sold").allTextContents(),["2 من 6","2 من 6","1 من 6","1 من 6"]);
  await page.locator(".bk-branch select").selectOption("B");
  assert.deepEqual(await totals(),["7,000","2"]);
  assert.equal(await rows.count(),1);
  assert.match(await rows.first().innerText(),/الثاني/);
  await page.locator(".bk-branch select").selectOption("");
  await page.keyboard.press("Control+k");
  const search=page.locator(".bk-find input");
  assert.ok(await search.evaluate(el=>document.activeElement===el));
  await search.fill("الأول");
  assert.equal(await rows.count(),1);
  for(const [width,height] of [[390,780],[568,320],[1366,768]]){
    await page.setViewportSize({width,height});
    // Wait for the rail to finish collapsing before checking the usable width.
    await page.waitForFunction(()=>{
      const panel=document.querySelector(".bk-main");
      return panel.clientWidth>=280&&panel.scrollWidth<=panel.clientWidth+1;
    });
  }
  // Firefox can classify a protocol reload as a fresh navigation, skipping tab restoration.
  await Promise.all([page.waitForEvent("load"),page.evaluate(()=>location.reload())]);
  await page.waitForFunction(()=>typeof SalesForms!=="undefined"&&SalesForms.listing&&!WorkspacePosition.restoring);
  assert.equal(await search.inputValue(),"الأول");
  await page.locator(".bk-drill").click();
  await page.locator("#workspaceHeader .register-search input").waitFor();
  assert.equal(await page.locator("dialog.bk-sheet[open]").count(),0);
  await page.locator(".bk-rail").getByRole("button",{name:"المظهر الداكن"}).click();
  assert.equal(await page.locator("html").getAttribute("data-theme"),"dark");
  await page.setViewportSize({width:390,height:780});
  await page.locator(".bk-bottom").getByRole("button",{name:"الفورمات"}).click();
  await page.locator(".forms-register").waitFor();
  await page.locator(".bk-bottom").getByRole("button",{name:"فورمة جديدة",exact:true}).waitFor();
  await page.setViewportSize({width:1440,height:900});
  const inline=rail.locator(".bk-create-list");
  await inline.waitFor();
  const books=inline.locator(".bk-books .bk-templates");
  await books.locator(".bk-template").first().waitFor();
  // The visible catalogue depends on the employee. Use a long list for both viewport sizes.
  const shown=()=>books.evaluate(list=>{
    while(list.children.length<20)list.append(list.firstElementChild.cloneNode(true));
    return list.clientHeight/list.firstElementChild.getBoundingClientRect().height;
  });
  const tall=await shown();
  assert.ok(tall>=5,"The book list should fill the space below contracts and banks");
  await page.setViewportSize({width:1366,height:768});
  const short=await shown();
  assert.ok(short>=5&&short<tall,`Expected the book list to grow between 768px and 900px, got ${short} and ${tall}`);
  assert.ok(await books.evaluate(list=>{
    const menu=list.closest(".bk-links");
    list.scrollTop=list.scrollHeight;
    return list.scrollTop>0&&menu.scrollTop===0&&list.lastElementChild.getBoundingClientRect().bottom<=list.getBoundingClientRect().bottom+1;
  }),"Only the books scroll, up to the last option");
  await page.setViewportSize({width:1440,height:900});
  assert.equal(await page.locator("#bkNewMenu:popover-open").count(),0);
  assert.ok(await inline.evaluate(group=>{
    const children=[...group.querySelectorAll("button.bk-template:not([hidden])")];
    return children.length>0&&children.every(el=>el.getBoundingClientRect().left>=group.getBoundingClientRect().left-1);
  }));
  assert.deepEqual(errors,[]);
});

test("archive and forms scroll through the last record above the phone bar and keyboard, including after show more", async t => {
  const DB=staging(t),password=crypto.randomUUID();
  DB.db.prepare("UPDATE auth__users SET encrypted_password=? WHERE id='demo'").run(bcrypt.hashSync(password,4));
  const {page,errors}=await signIn(t,DB,"demofixture",password);
  const panel=page.locator("#salesWorkspace"),rows=panel.locator(".forms-lists tbody tr");
  const records=Array.from({length:53},(_,i)=>({
    record:"doc-"+i,company:"test",branch:"A",type:"printed",changed:new Date(Date.now()-i*1000).toISOString(),
    seller:"بائع",organizer:"كاتب",data:{buyer:"مستفيد "+i,number:i+1,vin:"VIN"+i,contractType:"cash",total:"1000000"}
  }));
  await page.route("**/api/contract-access",async route=>{
    const req=route.request(),p=req.method()==="POST"?req.postDataJSON():{};
    if(p.action==="forms_list")return route.fulfill({json:records.map(r=>({
      ...r.data,id:r.record,company:r.company,branch:r.branch,changed:r.changed,
      seller_name:r.seller,kind:"cash",published:r.changed
    }))});
    if(p.action!=="document_page"||p.mode!=="archive")return route.fallback();
    const start=records.findIndex(r=>r.record===p.cursor)+1,end=start+p.size;
    return route.fulfill({json:{rows:records.slice(start,end),more:end<records.length}});
  });
  await replaceArchiveFixture(DB,page);
  // Dismiss the first-login install prompt before checking which element receives taps.
  await page.keyboard.press("Escape");
  const viewport=async(width,height,visible,scale)=>{
    await page.setViewportSize({width,height});
    await page.evaluate(({visible,scale})=>{
      document.documentElement.style.setProperty("--ui-scale",scale);
      // On some mobile browsers only the visual viewport shrinks, not innerHeight.
      Object.defineProperty(visualViewport,"height",{configurable:true,value:visible});
      visualViewport.dispatchEvent(new Event("resize"));
    },{visible,scale});
  };
  for(const [tab,width,height,visible,scale] of [["archive",1280,680,520,1.3],["forms",390,680,390,1.25]]){
    await viewport(width,height,visible,scale);
    await page.evaluate(tab=>SalesForms.open(tab),tab);
    const more=panel.locator(".register-more");
    for(const count of [25,50,53]){
      await rows.nth(count-1).waitFor();
      await viewport(width,height,visible,scale);
      await page.mouse.move(width/2,visible/2);
      await page.mouse.wheel(0,250);
      await page.waitForFunction(()=>SalesForms.registerScroller.scrollTop>0);
      const target=count===53?rows.last():more;
      // A shrunken viewport can hide the bottom navigation and mask an overlap.
      // Check the whole target after the keyboard closes too, before any auto-scroll.
      for(const keyboard of [true,false]){
        if(!keyboard)await viewport(390,680,680,count===25?1:scale);
        await page.evaluate(()=>{const host=SalesForms.registerScroller;host.scrollTop=host.scrollHeight;});
        assert.ok(await target.evaluate(el=>{
          const r=el.getBoundingClientRect(),bar=document.getElementById("workspaceHeader").getBoundingClientRect();
          const nav=document.querySelector("#bkShell .bk-bottom").getBoundingClientRect();
          const end=nav.height?Math.min(visualViewport.height,nav.top):visualViewport.height;
          return r.top>=bar.bottom-1&&r.bottom<=end+1&&
            el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
        }),tab+" "+count+" keyboard="+keyboard);
      }
      if(count<53)await more.click();
    }
    assert.equal(await more.count(),0);
    assert.equal(await rows.count(),53);
    await viewport(width,height,visible,scale);
    await rows.last().locator(".row-more").click();
    const menu=panel.locator("#registerRowActions");
    await menu.waitFor();
    assert.ok(await menu.evaluate(el=>el.getBoundingClientRect().bottom<=visualViewport.height+1));
    await page.keyboard.press("Escape");
  }
  assert.deepEqual(errors,[]);
});

test("Excel report filters select exact sellers across pages and share one snapshot", async t => {
  const DB=staging(t),password=crypto.randomUUID();
  DB.db.prepare("UPDATE auth__users SET encrypted_password=? WHERE id='demo'").run(bcrypt.hashSync(password,4));
  const {page,errors}=await signIn(t,DB,"demofixture",password);
  const panel=page.locator("#salesWorkspace");
  await page.locator(".bk-rail").getByRole("button",{name:"العقود",exact:true}).click();
  await panel.locator(".workspace-menu summary").click();
  await panel.getByRole("button",{name:"سحب كشف",exact:true}).click();
  const picker=page.locator("dialog.report-picker");
  const button=name=>picker.getByRole("button",{name,exact:true});
  const check=name=>picker.getByRole("checkbox",{name,exact:true}).check();
  const rows=Array.from({length:26},(_,i)=>({
    type:"printed",record:"sample-"+i,company:"test",branch:"A",changed:new Date().toISOString(),
    seller:i===0?"علي حسن":i===1?"علي حسن محمود":i===25?"حسين سالم":"بائع "+i,organizer:"كاتب العقد",
    data:{buyer:"مستفيد "+i+" تجريبي",number:i+1,vin:"VIN"+i,contractType:"cash",total:"1000000"}
  }));
  const pages=[];
  await page.route("**/api/contract-access",async route=>{
    const req=route.request(),args=req.method()==="POST"?req.postDataJSON():{};
    if(args.action!=="document_page"||args.mode!=="archive"||!args.bulk)return route.fallback();
    pages.push(args.collection);
    return route.fulfill({json:{rows:args.cursor?rows.slice(25):rows.slice(0,25),more:!args.cursor}});
  });
  await button("السجل").click();
  await check("العقود");
  await button("السجل").click();
  assert.deepEqual(pages,[]);
  await button("البائع").click();
  await picker.getByRole("searchbox",{name:"بحث في البائع"}).fill("علي");
  await check("علي حسن");
  await picker.getByRole("searchbox",{name:"بحث في البائع"}).fill("حسين");
  await check("حسين سالم");
  await page.keyboard.press("Escape");
  await button("المنظّم").click();
  await check("كاتب العقد");
  await page.keyboard.press("Escape");
  await page.setViewportSize({width:390,height:780});
  await page.evaluate(()=>document.documentElement.style.setProperty("--ui-scale",1.25));
  assert.ok(await picker.evaluate(el=>{
    const r=el.getBoundingClientRect();
    return r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight;
  }));
  assert.ok(await picker.locator(".report-fields").evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await button("البائع").click();
  assert.equal(await picker.getByRole("checkbox",{checked:true}).count(),2);
  await page.keyboard.press("Escape");
  await button("أعمدة الكشف").click();
  await check("الزبون");
  await check("الشاصي");
  await page.keyboard.press("Escape");
  const saved=page.waitForEvent("download");
  await button("تنزيل Excel").click();
  const workbook=await readFile(await (await saved).path());
  for(const i of [0,25])assert.ok(workbook.includes(Buffer.from("مستفيد "+i+" تجريبي")));
  assert.ok(!workbook.includes(Buffer.from("مستفيد 1 تجريبي")));
  assert.ok(workbook.includes(Buffer.from("VIN25")));
  assert.ok(!workbook.includes(Buffer.from("كاتب العقد")));
  assert.deepEqual(pages,["contracts","contracts"]);
  await panel.locator(".workspace-menu summary").click();
  await panel.getByRole("button",{name:"سحب كشف",exact:true}).click();
  await button("السجل").click();
  await check("الاستمارات المنشورة");
  await page.keyboard.press("Escape");
  assert.equal(await button("النسخة الموقعة").count(),0);
  await button("السجل").click();
  await check("نقل الملكية");
  await page.keyboard.press("Escape");
  await button("الاعتماد").click();
  await check("غير معتمد");
  await check("مرفوضة");
  await page.keyboard.press("Escape");
  await button("مسح الكل").click();
  assert.equal(await picker.locator(".filter-select.has-selection").count(),0);
  await button("رجوع").click();
  assert.deepEqual(errors,[]);
});

async function checkTransferScan(t, flagged) {
  const DB = staging(t), password = crypto.randomUUID(), id = crypto.randomUUID();
  DB.db.exec("UPDATE app__branch_memberships SET role='branch_manager' WHERE employee_id='demo'");
  DB.db.prepare("UPDATE auth__users SET encrypted_password=? WHERE id='demo'")
    .run(bcrypt.hashSync(password, 4));
  DB.db.exec(`
    INSERT INTO contract_private__reservations VALUES('archived','test','br','demo','A',1,0,'1',1,2026);
    INSERT INTO contract_private__workspace_records(client_key,version,modified) VALUES('archived',1,CURRENT_TIMESTAMP);
    INSERT INTO contract_private__transfer_prints VALUES('rev',0,'نقل ملكية','unit');
  `);
  DB.db.prepare(`INSERT INTO public__ownership_qr
    (id,buyer,vin,company,issued_by,issued_at,branch_id,record_key,sheet_key,approved,hidden_keys,revision,ownership_letter,app_only,details)
    VALUES(?,'زبون تجريبي','TESTVIN','bakheet','demo',CURRENT_TIMESTAMP,'br','archived','contract:cash/0',1,'[]',1,?,1,?)`)
    .run(id,+flagged,JSON.stringify([{key:"buyer",label:"المشتري",value:"زبون تجريبي"}]));
  if (!flagged) DB.db.prepare("INSERT INTO cf_revision_index(revision_id,fields) VALUES('rev',?)")
    .run(JSON.stringify({verificationCodes:{0:{id}}}));
  const {page, errors, calls} = await signIn(t, DB, "demofixture", password);
  const panel = page.locator("#salesWorkspace");
  const openAt = calls.length;
  await page.locator(".bk-rail").getByText("نقل الملكية",{exact:true}).click();
  await panel.getByRole("button",{name:"زبون تجريبي",exact:true}).waitFor();
  const row = panel.getByRole("row").filter({hasText:"زبون تجريبي"});
  assert.equal(await row.locator(".form-state").innerText(),"معتمد");
  assert.deepEqual(calls.slice(openAt).filter(action=>["ownership_list","document_page"].includes(action)),["ownership_list"]);
  assert.equal(await panel.locator(".register-scan").count(),0);
  const picture = await page.evaluate(id=>{
    const qr=window.qrcode(0,"M");
    qr.addData(id);qr.make();
    return qr.createDataURL(8,32).split(",")[1];
  }, id);
  await panel.locator(".workspace-menu summary").click();
  await panel.getByRole("button",{name:"ماسح الباركود"}).click();
  const reader = page.locator(".reader-window[open]");
  await reader.locator("#qrImage").setInputFiles({
    name:"test.gif", mimeType:"image/gif", buffer:Buffer.from(picture,"base64")
  });
  await reader.getByRole("heading",{name:"معتمد",exact:true}).waitFor();
  await reader.getByRole("button",{name:"العودة للعقود"}).click();
  const last = panel.getByRole("button",{name:/سجل مسح الباركود/});
  await last.waitFor();
  assert.match(await last.innerText(),/موظف تجريبي/);
  await last.click();
  const dialog = page.getByRole("dialog",{name:"سجل مسح الباركود"});
  await dialog.getByText("موظف تجريبي",{exact:true}).waitFor();
  assert.equal(await dialog.locator("li").count(),1);
  assert.equal(calls.filter(action=>action==="qr_read").length,1);
  assert.equal(calls.filter(action=>action==="ownership_scans").length,1);
  await dialog.evaluate(el=>el.close());
  await page.evaluate(id=>Cloud.request("qr_read",{id}),id);
  assert.equal(DB.db.prepare("SELECT count(*) n FROM app__audit_events WHERE action='qr_read'").get().n,2);
  await page.locator(".bk-rail").getByRole("button",{name:"الرئيسية"}).click();
  const scans=page.locator('[data-widget="ownership"] .dash-num');
  await scans.first().waitFor();
  assert.deepEqual(await scans.allTextContents(),["1","1","0"]);
  assert.deepEqual(errors,[]);
}

test("admin can immediately change photo and background again and recover an old template", async t=>{
  const DB=staging(t),password=crypto.randomUUID();
  const build=JSON.parse(await readFile(resolve(root,"assets/template-sync.json"),"utf8")).build;
  DB.db.prepare("INSERT INTO contract_private__print_seeds VALUES(?,?,CURRENT_TIMESTAMP)").run(build,
    JSON.stringify({config:{design:{}},hashes:{"*":"f".repeat(64)}}));
  DB.db.exec(`UPDATE app__company_memberships SET role='administrator' WHERE employee_id='demo';
    UPDATE app__employees SET display_name='مدير تجريبي' WHERE id='demo'`);
  DB.db.prepare("UPDATE auth__users SET encrypted_password=? WHERE id='demo'").run(bcrypt.hashSync(password,4));
  DB.db.prepare("INSERT INTO cf_employee_profiles(employee,avatar,tone,avatar_at) VALUES('demo','uni-v','ruby',?)").run(Date.now());
  const {page,errors,ready}=await signIn(t,DB,"demofixture",password);
  const dlg=page.locator("dialog.employee-account");
  const btn=name=>dlg.getByRole("button",{name,exact:true});
  await page.locator(".bk-profile").click();
  for(const [label,tone] of [["أزرق","ocean"],["ذهبي","gold"]]){
    await btn("تغيير الصورة").click();
    assert.doesNotMatch(await dlg.innerText(),/سبعة أيام/);
    await btn("EADO Plus").click();
    await btn(label).click();
    await btn("حفظ الصورة").click();
    await dlg.locator(`.person-bio [data-car=eado-plus][data-tone=${tone}]`).waitFor();
    assert.ok(await btn("تغيير الصورة").isEnabled());
    assert.doesNotMatch(await dlg.innerText(),/يتاح التغيير/);
  }
  await btn("تغيير كلمة المرور").click();
  assert.doesNotMatch(await dlg.innerText(),/سبعة أيام/);
  await btn("إغلاق").click();
  await page.reload();await ready();
  await page.locator(".bk-profile").click();
  await dlg.locator(".person-bio [data-car=eado-plus][data-tone=gold]").waitFor();
  assert.ok(await btn("تغيير الصورة").isEnabled());
  await btn("إغلاق").click();
  const name=await page.evaluate(async()=>{
    await SharedDefaults.ready();
    const key="contract:cash";
    (cfg.design.documentLayouts||={})[SheetLibrary.catalogScope]={pages:[],retiredTemplates:[key],retiredAt:{[key]:Date.now()-10*86400000}};
    await SheetLibrary.manage();
    return SheetLibrary.catalog().find(([k])=>k===key)[1];
  });
  const catalog=page.locator(".template-manager[open]");
  await catalog.getByRole("button",{name:"استعادة قالب "+name,exact:true}).waitFor();
  assert.doesNotMatch(await catalog.innerText(),/مهلة الاستعادة|متاح للاستعادة حتى/);
  await catalog.getByRole("button",{name:"استعادة قالب "+name,exact:true}).click();
  await page.locator("#feedbackAccept").click();
  await catalog.getByRole("button",{name:"حذف قالب "+name,exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>SheetLibrary.retired("contract:cash")),false);
  assert.deepEqual(errors,[]);
});

async function checkPasswordControls(root,expected){
  const fields=root.locator("button[data-eye]:visible");
  await fields.first().waitFor({timeout:5000});
  assert.equal(await fields.count(),expected);
  for(let i=0;i<expected;i++){
    const eye=fields.nth(i),id=await eye.getAttribute("aria-controls"),input=root.locator("#"+id);
    assert.equal(await input.getAttribute("type"),"password");
    await eye.click();
    assert.equal(await input.getAttribute("type"),"text");
    assert.equal(await root.locator('button[data-eye][aria-pressed="true"]').count(),1);
    assert.match(await eye.getAttribute("aria-label"),/^إخفاء /);
    const button=await eye.boundingBox(),box=await input.boundingBox();
    assert.ok(button.width>=30&&button.height>=28&&button.x>=box.x-1&&button.x+button.width<=box.x+box.width+1);
    await eye.click();
    assert.equal(await input.getAttribute("type"),"password");
  }
}
test("temporary password controls work for first login, confirmation and design approval",async t=>{
  const DB=staging(t),password="Initial1-"+crypto.randomUUID(),next="Changed2-"+crypto.randomUUID();
  DB.db.prepare("UPDATE auth__users SET encrypted_password=? WHERE id='demo'").run(bcrypt.hashSync(password,4));
  DB.db.exec("INSERT INTO contract_private__staff_password_deadlines(employee,company_id,due_at) VALUES('demo','test','2025-01-01T00:00:00Z')");
  const {page,errors,ready}=await openLogin(t,DB);
  await page.setViewportSize({width:375,height:760});
  await page.locator("[name=username]").fill("demofixture");
  await page.locator("[name=password]").fill(password);
  await checkPasswordControls(page.locator(".staff-login"),1);
  await page.getByRole("button",{name:"تسجيل الدخول",exact:true}).click();
  await page.locator("[name=next]").fill(next);
  await page.locator("[name=repeat]").fill(next);
  await checkPasswordControls(page.locator("#startupThread form"),2);
  await page.getByRole("button",{name:"حفظ ومتابعة",exact:true}).click();
  await ready();
  await page.evaluate(()=>{window.designApproval=PagesTemplates.editorKey();});
  const design=page.locator(".studio-dialog[open]");
  await checkPasswordControls(design,1);
  await design.getByRole("button",{name:"إلغاء"}).click();
  assert.equal(await page.evaluate(()=>window.designApproval),"");
  assert.deepEqual(errors,[]);
});
test("admin login changes require current password, clear the session cookie and allow immediate sign-in",async t=>{
  const DB=staging(t),password="Test1-"+crypto.randomUUID(),next="New2-"+crypto.randomUUID();
  DB.db.exec("UPDATE app__company_memberships SET role='administrator' WHERE employee_id='demo'");
  DB.db.prepare("UPDATE auth__users SET encrypted_password=? WHERE id='demo'").run(bcrypt.hashSync(password,4));
  const {page,errors,ready,calls}=await signIn(t,DB,"demofixture",password);
  const dlg=page.locator("dialog.employee-account");
  const btn=name=>dlg.getByRole("button",{name,exact:true});
  const change=async isPassword=>{
    await page.locator(".bk-profile").click();
    await btn(isPassword?"تغيير كلمة المرور":"تغيير اسم المستخدم").click();
    assert.match(await dlg.innerText(),/يسري التغيير فوراً/);
    const current=dlg.locator("[autocomplete=current-password]");
    const submit=btn("حفظ التغيير");
    await checkPasswordControls(dlg,isPassword?3:1);
    if(isPassword){
      await dlg.locator("[autocomplete=new-password]").first().fill(next);
      await dlg.locator("[autocomplete=new-password]").last().fill(next);
    }else{
      await dlg.locator("[autocomplete=username]").fill("newadmin");
      await current.fill("wrong");
      await submit.click();
      await dlg.locator("output").filter({hasText:/غير صحيحة/}).waitFor();
      assert.equal(DB.db.prepare("SELECT count(*) n FROM cf_sessions").get().n,1);
    }
    await current.fill(password);
    await submit.click();
    const login=page.locator('#startupThread form:visible');
    await login.locator('output').filter({hasText:/حُفظ التغيير/}).waitFor();
    assert.equal((await page.context().cookies()).filter(c=>c.name.startsWith("__Host-bakheet-")).length,0);
    assert.equal(DB.db.prepare("SELECT count(*) n FROM cf_sessions").get().n,0);
    await login.locator("[name=username]").fill("newadmin");
    await login.locator("[name=password]").fill(isPassword?next:password);
    await login.getByRole("button",{name:"تسجيل الدخول",exact:true}).click();
    await ready();
  };
  await change(false);
  await change(true);
  assert.equal(calls.includes("account_request"),false);
  assert.equal(DB.db.prepare("SELECT count(*) n FROM cf_account_changes").get().n,0);
  assert.deepEqual(errors,[]);
});

test("a saved profile loads only its car and hidden print previews wait for settings",async t=>{
  const DB=staging(t),password=crypto.randomUUID();
  DB.db.prepare("UPDATE auth__users SET encrypted_password=? WHERE id='demo'").run(bcrypt.hashSync(password,4));
  DB.db.exec(`UPDATE app__company_memberships SET role='administrator' WHERE employee_id='demo';
    INSERT INTO cf_employee_profiles(employee,avatar,tone) VALUES('demo','eado-plus','forest');`);
  const {page,carImages,errors}=await signIn(t,DB,"demofixture",password);
  await page.locator(".bk-profile [data-car=eado-plus] img").first().evaluate(img=>img.decode());
  assert.deepEqual([...carImages],["/assets/avatars/eado-plus.webp"]);
  const previews=page.locator("#vehicleImageValues img[src]");
  assert(await previews.count()>0);
  assert(await previews.evaluateAll(images=>images.every(img=>!img.naturalWidth)));
  await page.locator(".bk-rail").getByRole("button",{name:"الإعدادات",exact:true}).click();
  await page.locator("#settingsDrawer").getByRole("button",{name:"المركبات والأسعار",exact:true}).click();
  // Reading the shared settings can redraw the vehicle list after it opens.
  await page.waitForFunction(()=>{
    const image=document.querySelector("#vehicleImageValues img[src]");
    if(!image?.getClientRects().length)return false;
    image.scrollIntoView({block:"center",behavior:"instant"});
    return image.naturalWidth>0;
  });
  assert.deepEqual(errors,[]);
});

test("a new employee can request another role and sign in only after an administrator assigns the department, branch and password",async t=>{
  const DB=staging(t),password=crypto.randomUUID(),firstPassword=crypto.randomUUID();
  DB.db.exec(`
    INSERT INTO auth__users(id,is_sso_user,is_anonymous) VALUES('manager',0,0);
    INSERT INTO app__employees VALUES('manager','مدير تجريبي',1,CURRENT_TIMESTAMP);
    INSERT INTO contract_private__handles VALUES('manager','profileadmin');
    INSERT INTO app__company_memberships VALUES('test','manager','administrator',1,1,'contracts');
  `);
  DB.db.prepare("UPDATE auth__users SET encrypted_password=? WHERE id='manager'").run(bcrypt.hashSync(password,4));
  const applicant=await openLogin(t,DB),page=applicant.page;
  await page.setViewportSize({width:375,height:760});
  await page.getByRole("button",{name:"طلب حساب موظف"}).click();
  const form=page.locator(".staff-request");
  await form.locator("[name=name]").fill("طلب تجريبي");
  await form.locator("[name=username]").fill("rejected.request");
  assert.equal(await form.locator("[name=phone]").evaluate(input=>input.required),false);
  await form.locator("[name=requestedRole]").selectOption("branch_manager");
  await form.getByRole("button",{name:"إرسال للمدير"}).click();
  await page.locator(".staff-login output[data-state=success]").waitFor();
  await page.getByRole("button",{name:"طلب حساب موظف"}).click();
  await form.locator("[name=name]").fill("موظف تجريبي");
  await form.locator("[name=username]").fill("Sales.Request");
  await form.locator("[name=phone]").fill("٠٧٧٠ ١٢٣ ٤٥٦٧");
  await form.locator("[name=requestedRole]").selectOption("other");
  await form.locator("[name=roleNote]").fill("  تنسيق مبيعات الفرع  ");
  await form.getByRole("button",{name:"إرسال للمدير"}).click();
  await page.locator(".staff-login output[data-state=success]").waitFor();
  const state=()=>DB.db.prepare("SELECT state FROM contract_private__approvals WHERE subject='sales.request'").get()?.state;
  assert.equal(state(),"pending");
  assert.equal(DB.db.prepare("SELECT count(*) n FROM contract_private__handles WHERE username='sales.request'").get().n,0);
  const admin=await signIn(t,DB,"profileadmin",password);
  await admin.page.locator(".bk-rail").getByRole("button",{name:"الإعدادات",exact:true}).click();
  const settings=admin.page.locator("#settingsDrawer");
  await settings.getByRole("button",{name:"المستخدمون والصلاحيات",exact:true}).click();
  const review=admin.page.locator(".review-dialog[open]");
  const denied=settings.locator(".staff-directory li").filter({hasText:"rejected.request"});
  await denied.getByRole("button",{name:"مراجعة الطلب"}).click();
  await review.getByLabel("القرار").selectOption({label:"رفض الطلب"});
  await review.getByRole("button",{name:"تأكيد الرفض"}).click();
  await denied.waitFor({state:"hidden"});
  assert.equal(DB.db.prepare("SELECT state FROM contract_private__approvals WHERE subject='rejected.request'").get().state,"rejected");
  assert.equal(DB.db.prepare("SELECT count(*) n FROM contract_private__handles WHERE username='rejected.request'").get().n,0);
  const row=settings.locator(".staff-directory li").filter({hasText:"sales.request"});
  await row.getByText(/تنسيق مبيعات الفرع/).waitFor();
  await row.getByRole("button",{name:"مراجعة الطلب"}).click();
  assert.match(await review.locator("p").textContent(),/أخرى.*تنسيق مبيعات الفرع/s);
  if(process.env.LOGIN_SCREENSHOTS)await review.screenshot({path:resolve(process.env.LOGIN_SCREENSHOTS,"review.png"),animations:"disabled"});
  await review.getByRole("button",{name:"تحديد الصلاحيات وكلمة المرور"}).click();
  const editor=admin.page.locator(".staff-dialog[open]");
  await editor.waitFor();
  assert.equal(state(),"pending");
  assert.equal(await editor.locator("[name=phone]").inputValue(),"07701234567");
  await editor.locator("[name=phone]").clear();
  await checkPasswordControls(editor,1);
  assert.equal(await editor.getByLabel("الدور",{exact:true}).inputValue(),"employee");
  await editor.getByRole("checkbox",{name:"المبيعات",exact:true}).check();
  await editor.getByRole("checkbox",{name:"A",exact:true}).check();
  if(process.env.LOGIN_SCREENSHOTS)await editor.screenshot({path:resolve(process.env.LOGIN_SCREENSHOTS,"approve.png"),animations:"disabled"});
  const save=editor.getByRole("button",{name:"اعتماد وإنشاء الحساب"});
  await editor.locator('[type=password]').fill("short");
  await save.click();
  assert.equal(state(),"pending");
  await editor.locator('[type=password]').fill(firstPassword);
  await save.click();
  await editor.waitFor({state:"hidden"});
  await row.waitFor({state:"hidden"});
  assert.equal(state(),"accepted");
  assert.equal(await page.locator(".staff-login [name=username]").inputValue(),"sales.request");
  await page.locator(".staff-login [name=password]").fill(firstPassword);
  await page.getByRole("button",{name:"تسجيل الدخول",exact:true}).click();
  await applicant.ready();
  assert.deepEqual(await page.evaluate(()=>[Cloud.company.role,Cloud.company.department,Cloud.company.branchIds,SalesForms.currentTab]),["employee","sales",["br"],"forms"]);
  assert.deepEqual([...admin.errors,...applicant.errors],[]);
});

test("branch settings pin the only allowed brand, react to form branch changes and keep routing elsewhere",async t=>{
  const DB=staging(t),password=crypto.randomUUID();
  DB.db.prepare("UPDATE auth__users SET encrypted_password=? WHERE id='demo'").run(bcrypt.hashSync(password,4));
  DB.db.exec(`UPDATE app__company_memberships SET role='administrator' WHERE employee_id='demo';
    UPDATE app__companies SET plate_company_routing=1 WHERE id='test';
    INSERT INTO app__companies(id,code,name,legal_name,active,created_at,shared_brand,brand_profile,plate_company_routing)
      VALUES('second','imad','عماد الأرض','عماد الأرض',1,CURRENT_TIMESTAMP,1,'{}',1);
    INSERT INTO app__branches(id,company_id,code,name,active)
      SELECT 'imad-'||id,'second',code,name,active FROM app__branches WHERE company_id='test';
    INSERT INTO app__company_memberships VALUES('second','demo','administrator',1,1,'contracts');`);
  const {page,errors}=await signIn(t,DB,"demofixture",password);
  await page.evaluate(async()=>{await SharedDefaults.ready();StaffConsole.editDocumentPermissions(Cloud.company);});
  const modal=page.locator("dialog.document-permissions[open]");
  await modal.locator('input[value="bakheet"]').uncheck();
  await modal.locator('input[value="imad"]').uncheck();
  const save=modal.getByRole("button",{name:"حفظ",exact:true});
  assert.ok(await save.isDisabled());
  await modal.locator('input[value="imad"]').check();
  await save.click();
  await modal.getByText("حُفظت الصلاحيات.").waitFor();
  await modal.getByRole("button",{name:"رجوع"}).click();
  await page.setViewportSize({width:375,height:740});
  await page.evaluate(()=>{
    Object.defineProperty(navigator,"userAgent",{value:"iPhone Mobile"});
    SalesForms.newForm(crypto.randomUUID(),"bakheet","cash","A");
  });
  const company=page.locator('form-paper-viewer select[data-key="companyId"]').first();
  assert.equal(await company.inputValue(),"imad");
  assert.ok(await company.isDisabled());
  assert.deepEqual(await page.evaluate(()=>{
    const data={plate:"22 A 12345",model:"2026",plateCompanyMode:"auto"};
    const tools=document.querySelector("#workspaceHeader .shell-commands");
    return [Plate.suggestedCompany(data,"plate","A"),Plate.suggestedCompany(data,"plate","B"),
      tools.scrollWidth<=tools.clientWidth,document.querySelector("#workspaceHeader .workspace-menu").getBoundingClientRect().x>280];
  }),["","bakheet",true,true]);
  await page.locator('form-paper-viewer select[data-key="branch"]').first().selectOption({label:"B"});
  await page.waitForFunction(()=>!document.querySelector('form-paper-viewer select[data-key="companyId"]')?.disabled);
  assert.deepEqual(errors,[]);
});

test("northern staff see exactly two transfers on desk and in the book editor",async t=>{
  const DB=staging(t),password=crypto.randomUUID();
  const cars="bakheet_auto";
  DB.db.prepare("UPDATE auth__users SET encrypted_password=? WHERE id='demo'").run(bcrypt.hashSync(password,4));
  DB.db.exec(`UPDATE app__branches SET name='دهوك',code='دهوك' WHERE id='br';
    INSERT INTO app__companies(id,code,name,legal_name,active,created_at,shared_brand,brand_profile,plate_company_routing)
      VALUES('cars','bakheet_auto','شركة السيارات','شركة السيارات',1,CURRENT_TIMESTAMP,1,'{"manager":"مدير السيارات","address":"","imageValues":{"headerLogo":""}}',1);
    INSERT INTO app__branches(id,company_id,code,name,active) VALUES('cars-br','cars','دهوك','دهوك',1);
    INSERT INTO app__company_memberships VALUES('cars','demo','staff',1,1,'contracts');
    INSERT INTO app__branch_memberships VALUES('cars','cars-br','demo','employee',1);
    INSERT INTO contract_private__branch_document_defaults VALUES
    ('br','{"brand:bakheet_auto":true,"brand:bakheet":false,"archive":true,"bankAll":false,"forms":false,"agencies":false,"contracts":false,"books":false,"book:0":true,"book:12001":true}',1)`);
  const {page,errors}=await signIn(t,DB,"demofixture",password);
  const desktop=page.locator(".bk-create-list");
  await desktop.locator(".bk-template").first().waitFor({timeout:5000});
  assert.equal(await desktop.locator(".bk-template").count(),2);
  assert.deepEqual(await page.evaluate(()=>[
    Workbench.bookChoices().map(b=>b[5]).sort(),SalesForms.canCreateForm,AgencyRegister.allowed(),
    Cloud.canBrowseArchive("bakheet","دهوك"),Cloud.canBrowseArchive("bakheet","B"),
    Cloud.canCreateDocument({standaloneBook:"12003"}),Cloud.canCreateDocument({contractType:"cash"})
  ]),[[0,12001],false,false,true,false,false,false]);
  assert.equal(await page.locator(".bk-write-form").count(),0);
  await desktop.locator(".bk-template").filter({hasText:/زبون/}).click();
  await page.waitForFunction(()=>String(d.standaloneBook)==="12001",null,{timeout:7000});
  await page.locator("#bookType option").first().waitFor({state:"attached"});
  assert.deepEqual(await page.locator("#bookType option").evaluateAll(opts=>opts.map(o=>o.value).filter(Boolean).sort()),["0","12001"]);
  assert.deepEqual(await page.evaluate(async()=>{
    Object.assign(d,{plate:"11 ق 61460",model:"2025",plateCompanyMode:"auto"});
    await Plate.routeDocument(d);
    return [printedCompany(d),co().manager,VariableRules.companyText("address",co()),$("bookCompany").disabled,
      [...$("bookCompany").options].map(o=>o.value),Plate.suggestedCompany(d),await Services.selectCompany("bakheet")];
  }),[cars,"مدير السيارات","",true,[cars],"",false]);
  assert.deepEqual(await page.evaluate(()=>{
    const background={type:"image",id:"transfer-letterhead",binding:"company",w:210,h:297,x:0,y:0};
    const page={id:100000001,sourcePage:0,name:"نقل ملكية",nodes:[background]};
    const box=document.createElement("div");
    const values={...ctx,externalBuyer:"المالك الأول"};
    DocumentQR.draw(box,{qrFields:["buyer","vin"]},page.id,values,false,page);
    const payload=JSON.parse(box.dataset.qrPayload);
    const privateValues=Object.fromEntries(payload.letter.map(f=>[f.key,f.value]));
    const title=App.renderNode(background,page.id,false,page).textContent;
    return [payload.fields.map(f=>f.key),privateValues.company,privateValues.manager,
      privateValues.externalBuyer,title.trim(),page.nodes.length];
  }),[["buyer","vin"],"شركة السيارات","مدير السيارات","المالك الأول","شركة السيارات",1]);
  await page.setViewportSize({width:390,height:780});
  const tools=page.locator("#workspaceHeader .workspace-menu");
  await tools.locator("summary").click();
  await tools.locator(":scope > div").evaluate(el=>Promise.allSettled(el.getAnimations().map(a=>a.finished)).then(()=>true));
  const popup=await tools.locator(":scope > div").boundingBox(),button=await tools.locator("summary").boundingBox();
  assert.ok(button.x>300&&popup.x>=0&&Math.abs(button.x+button.width-popup.x-popup.width)<3,JSON.stringify({button,popup}));
  assert.deepEqual(errors,[]);
});

test("employee selection follows the writer across branches on desktop and phone without changing archive grants",async t=>{
  const DB=staging(t),password=crypto.randomUUID();
  DB.db.exec(`
    INSERT INTO auth__users(id,is_sso_user,is_anonymous) VALUES('manager',0,0);
    INSERT INTO app__employees VALUES('manager','مدير تجريبي',1,CURRENT_TIMESTAMP);
    INSERT INTO contract_private__handles VALUES('manager','profileadmin');
    INSERT INTO app__company_memberships VALUES('test','manager','administrator',1,1,'contracts');
    UPDATE app__branches SET name='البياع' WHERE id='br';
    UPDATE app__branches SET name='الدورة' WHERE id='br2';
    INSERT INTO app__branch_memberships VALUES('test','br2','demo','employee',1);
    INSERT INTO contract_private__branch_document_defaults VALUES
      ('br','{"archive":false,"contract:cash":false}',1),('br2','{"contract:exchange":false}',1);
  `);
  DB.db.prepare("UPDATE auth__users SET encrypted_password=?").run(bcrypt.hashSync(password,4));
  const staff=await signIn(t,DB,"demofixture",password);
  const {page,errors}=await signIn(t,DB,"profileadmin",password);
  const desk=staff.page.locator(".bk-create-list");
  await desk.locator(".bk-template").first().waitFor();
  assert.equal(await desk.locator(".bk-template").filter({hasText:"استبدال"}).count(),0);
  await page.locator(".bk-rail").getByRole("button",{name:"الإعدادات",exact:true}).click();
  await page.locator("#settingsDrawer").getByRole("button",{name:"المستخدمون والصلاحيات",exact:true}).click();
  await page.getByRole("button",{name:"صلاحيات موظف تجريبي",exact:true}).click();
  const dialog=page.locator("dialog.document-permissions[open]");
  const mode=dialog.getByLabel("صلاحية الكتابة",{exact:true});
  await mode.waitFor();
  assert.equal(await dialog.locator('select[aria-label="الفرع"]').inputValue(),"br2");
  assert.equal(await mode.inputValue(),"branch");
  assert.equal(await dialog.locator('[value="contract:exchange"]').isChecked(),false);
  await mode.selectOption("custom");
  await dialog.locator('[value="contract:cash"]').check();
  await dialog.locator("summary").filter({hasText:"إصدار الكتب"}).click();
  await dialog.locator('[value="book:0"]').check();
  const save=async()=>{
    await dialog.getByRole("button",{name:"حفظ",exact:true}).click();
    await dialog.locator("output").filter({hasText:"حُفظت"}).waitFor();
    await staff.page.evaluate(()=>Cloud.checkStaff());
  };
  await save();
  const verify=async()=>{
    await staff.page.waitForFunction(()=>document.querySelectorAll(".bk-create-list .bk-template").length===2);
    const labels=await desk.locator(".bk-template").allTextContents();
    assert.equal(labels[0],"كاش");
    assert.match(labels[1],/ملكية/);
    assert.deepEqual(await staff.page.evaluate(()=>["البياع","الدورة"].map(name=>Cloud.canBrowseArchive("bakheet",name))),[false,true]);
  };
  await verify();
  await staff.page.evaluate(()=>BlankModel.open());
  const blank=staff.page.locator("dialog.blank-model[open]");
  assert.deepEqual(await blank.locator('[name=scope] option:not([disabled])').evaluateAll(items=>items.map(o=>o.value).sort()),["book:0","contract:cash"]);
  assert.deepEqual(await staff.page.evaluate(()=>OfflineEdition.permissions().offlineCatalog),["book:0","contract:cash"]);
  await blank.getByRole("button",{name:"إغلاق"}).click();
  await desk.getByLabel("فرع الإنشاء").selectOption("البياع");
  await staff.page.waitForFunction(()=>!document.querySelector(".bk-choices[aria-busy]"));
  await verify();
  await staff.page.setViewportSize({width:390,height:820});
  await verify();
  assert.equal(await staff.page.evaluate(async()=>{
    try{await Services.openEntry({kind:"draft",data:{companyId:"bakheet",contractType:"exchange",numberBranch:"الدورة"}});return false;}
    catch(e){return e.message.includes("صلاحيات الكتابة");}
  }),true);
  assert.equal(await staff.page.evaluate(()=>SalesForms.canOpenContract({company:"bakheet",published:true,kind:"exchange",branch:"الدورة"})),false);
  await staff.page.evaluate(()=>SalesForms.directContract("cash","الدورة"));
  await staff.page.waitForFunction(()=>SalesForms.panel.hidden&&d.contractType==="cash");
  assert.deepEqual(await staff.page.evaluate(()=>[...$("archiveContractType").options].filter(o=>!o.hidden&&!o.disabled).map(o=>o.value)),["cash"]);
  await dialog.locator('[value="contract:cash"]').uncheck();
  await save();
  await staff.page.waitForFunction(()=>!SalesForms.panel.hidden&&document.querySelectorAll(".bk-create-list .bk-template").length===1);
  assert.equal(await desk.locator(".bk-template").filter({hasText:"كاش"}).count(),0);
  await dialog.locator('select[aria-label="الفرع"]').selectOption("br");
  await mode.waitFor();
  assert.equal(await mode.inputValue(),"custom");
  assert.equal(await dialog.locator('[value="contract:cash"]').isChecked(),false);
  assert.equal(await dialog.locator('[value="book:0"]').isChecked(),true);
  await mode.selectOption("branch");
  await save();
  await staff.page.waitForFunction(()=>document.querySelectorAll(".bk-create-list .bk-template").length>2);
  await staff.page.evaluate(()=>SalesForms.directContract("installment","الدورة"));
  await staff.page.waitForFunction(()=>SalesForms.panel.hidden&&d.contractType==="installment"&&!$("archiveContractType").disabled);
  assert.equal(await staff.page.evaluate(()=>$("archiveContractType").querySelector('[value="exchange"]').hidden),true);
  assert.deepEqual(errors.concat(staff.errors),[]);
});

test("employee changes avatar and requests a new username from the account panel for admin review", async t=>{
  const DB=staging(t),password=crypto.randomUUID();
  DB.db.exec(`
    INSERT INTO auth__users(id,is_sso_user,is_anonymous) VALUES('manager',0,0);
    INSERT INTO app__employees VALUES('manager','مدير تجريبي',1,CURRENT_TIMESTAMP);
    INSERT INTO contract_private__handles VALUES('manager','profileadmin');
    INSERT INTO app__company_memberships VALUES('test','manager','administrator',1,1,'contracts');
  `);
  DB.db.prepare("UPDATE auth__users SET encrypted_password=? WHERE id IN ('demo','manager')").run(bcrypt.hashSync(password,4));
  const admin=await signIn(t,DB,"profileadmin",password);
  await admin.page.locator(".bk-rail").getByRole("button",{name:"الإعدادات",exact:true}).click();
  const settings=admin.page.locator("#settingsDrawer");
  await settings.getByRole("button",{name:"المستخدمون والصلاحيات",exact:true}).click();
  const row=settings.locator(".staff-table tr").filter({hasText:"demofixture"});
  await row.getByRole("button",{name:"تعديل",exact:true}).click();
  const editor=admin.page.locator(".staff-dialog[open]");
  await editor.locator('[name="phone"]').fill("٠٧٧٠ ١٢٣ ٤٥٦٧");
  await editor.getByRole("button",{name:"حفظ",exact:true}).click();
  await row.getByText("07701234567",{exact:true}).waitFor();
  await admin.page.locator("#closeSettings").click();
  const staff=await signIn(t,DB,"demofixture",password);
  const {page}=staff;
  await page.locator(".bk-profile").click();
  const dlg=page.locator("dialog.employee-account");
  const btn=name=>dlg.getByRole("button",{name,exact:true});
  await dlg.getByText("07701234567",{exact:true}).waitFor();
  assert.equal(staff.carImages.size,0,"opening the profile must not fetch the gallery");
  await btn("تغيير الصورة").click();
  assert.match(await dlg.innerText(),/سبعة أيام/);
  const gallery=dlg.getByRole("group",{name:"السيارة",exact:true});
  const requested=new Set();
  for(const [brand,count] of [["شانجان",9],["ديبال",3],["أفاتار",4]]){
    await btn(brand).click();
    const images=await gallery.locator("img").evaluateAll(async cars=>Promise.all(cars.map(async img=>{
      await img.decode();
      const canvas=document.createElement("canvas");
      canvas.width=64;canvas.height=32;
      const ctx=canvas.getContext("2d");
      ctx.drawImage(img,0,0,64,32);
      const pixels=ctx.getImageData(0,0,64,32).data;
      return pixels[3]===0&&pixels[pixels.length-1]===0&&pixels.some((n,i)=>i%4===3&&n>245);
    })));
    assert.equal(images.length,count);
    assert.ok(images.every(Boolean),brand+" must have transparent car cutouts");
    for(const src of await gallery.locator("img").evaluateAll(list=>list.map(img=>new URL(img.src).pathname)))
      requested.add(src);
    assert.deepEqual(staff.carImages,requested,"only load brands the employee has visited");
  }
  await btn("AVATR 12").click();
  await btn("ديبال").click();
  await btn("أفاتار").click();
  assert.equal(await btn("AVATR 12").getAttribute("aria-pressed"),"true");
  await btn("شانجان").click();
  await btn("EADO Plus").click();
  // Transparent corners alone did not catch the strip below the EADO's doors.
  const eado=gallery.locator('[data-car="eado-plus"]');
  const rendered=await eado.screenshot({style:'.person-cars [data-car="eado-plus"] {background:#192032!important;width:84px!important;max-width:none!important}'});
  const clear=await page.evaluate(async src=>{
    const img=new Image();
    img.src="data:image/png;base64,"+src;
    await img.decode();
    const canvas=document.createElement("canvas"),ctx=canvas.getContext("2d");
    ctx.drawImage(img,0,0);
    const strip=ctx.getImageData(34,35,16,4).data;
    return strip.every((n,i)=>Math.abs(n-[25,32,50,255][i%4])<6);
  },rendered.toString("base64"));
  assert.ok(clear,"EADO should expose the selected background between the tyres");
  const preview=dlg.locator(".person-preview .person-picture");
  const original=await preview.locator("img").elementHandle();
  const background=await preview.evaluate(el=>getComputedStyle(el).backgroundColor);
  await btn("أزرق").click();
  assert.notEqual(await preview.evaluate(el=>getComputedStyle(el).backgroundColor),background);
  assert(await original.evaluate(img=>img.isConnected&&getComputedStyle(img).filter==="none"&&
    getComputedStyle(img.parentElement,"::after").content==="none"));
  await btn("حفظ الصورة").click();
  await dlg.locator(".person-bio [data-tone=ocean] img").waitFor();
  assert.ok(await btn("تغيير الصورة").isDisabled());
  await btn("تغيير اسم المستخدم").click();
  assert.match(await dlg.innerText(),/سبعة أيام/);
  await dlg.locator("[autocomplete=current-password]").fill(password);
  await dlg.locator("[autocomplete=username]").fill("demoupdated");
  await btn("إرسال الطلب").click();
  await dlg.locator(".person-state").waitFor();
  assert.ok(await btn("تغيير كلمة المرور").isDisabled());
  assert.equal(DB.db.prepare("SELECT username FROM contract_private__handles WHERE employee='demo'").get().username,"demofixture");
  await btn("إغلاق").click();
  await admin.page.evaluate(()=>FormInbox.refresh());
  await admin.page.locator(".inbox-toggle").click();
  await admin.page.locator("#accountInbox [data-event=account]").click();
  await admin.page.locator(".review-dialog button[type=submit]").click();
  await admin.page.locator(".review-dialog[open]").waitFor({state:"hidden"});
  assert.equal(DB.db.prepare("SELECT username FROM contract_private__handles WHERE employee='demo'").get().username,"demoupdated");
  assert.equal(DB.db.prepare("SELECT count(*) AS n FROM cf_sessions WHERE employee='demo'").get().n,0);
  assert.deepEqual([...staff.errors,...admin.errors],[]);
});

test("brand and vehicle pictures sync across accounts with only the current print edition", async t => {
  const DB=staging(t), password=crypto.randomUUID();
  const build=JSON.parse(await readFile(resolve(root,"assets/template-sync.json"),"utf8")).build;
  DB.db.exec(`
    INSERT INTO auth__users(id,is_sso_user,is_anonymous) VALUES('manager',0,0);
    INSERT INTO app__employees VALUES('manager','مدير تجريبي',1,CURRENT_TIMESTAMP);
    INSERT INTO contract_private__handles VALUES('manager','brandmanager');
    INSERT INTO app__company_memberships VALUES('test','manager','administrator',1,1,'contracts');
  `);
  DB.db.prepare("UPDATE auth__users SET encrypted_password=? WHERE id IN ('demo','manager')").run(bcrypt.hashSync(password,4));
  DB.db.prepare("INSERT INTO contract_private__print_seeds VALUES(?,?,CURRENT_TIMESTAMP)").run(build,
    JSON.stringify({config:{design:{}},hashes:{"*":"f".repeat(64)}}));
  const admin=await signIn(t,DB,"brandmanager",password);
  const staff=await signIn(t,DB,"demofixture",password);
  await staff.page.evaluate(async()=>{await SharedDefaults.ready();});
  const saved=await admin.page.evaluate(async()=>{
    await SharedDefaults.ready();
    Feedback.error=error=>{throw error;};
    const image=document.createElement("canvas");
    image.width=image.height=10;
    const ctx=image.getContext("2d");
    function sample(color){
      ctx.fillStyle=color;ctx.fillRect(0,0,10,10);
      return image.toDataURL("image/png");
    }
    const logo=sample("#b1ac11"),receipt=sample("#cc7733"),base=sample("#1c6648");
    const car=cfg.cars.find(c=>c.brand==="deepal");
    await Images.setCompany("bakheet","headerLogo",logo);
    await Images.setVehicle("deepal","receipt",base);
    await Images.setVehicle("car:"+car.id,"receipt",receipt);
    return {logo,receipt,base,car:car.name,key:cfg.sharedRevision};
  });
  // Download directly from the stale tab before any polling refreshes it.
  const [download]=await Promise.all([
    staff.page.waitForEvent("download"),
    staff.page.evaluate(()=>OfflineEdition.download()),
  ]);
  const html=await readFile(await download.path(),"utf8");
  const seedStart='const ContractSeed={"offline":true,';
  const start=html.indexOf(seedStart);
  assert.ok(start>=0,"missing offline seed");
  const end=html.indexOf(";\nconst ContractAssets=",start);
  assert.ok(end>start);
  const copy=JSON.parse(html.slice(start+"const ContractSeed=".length,end)).config;
  assert.equal(copy.sharedRevision,saved.key);
  assert.equal(copy.companies.find(b=>b.id==="bakheet").imageValues.headerLogo,saved.logo);
  assert.equal(copy.vehicleImages["car:"+copy.vehicleImageModels[0].id].receipt,saved.receipt);
  const read=()=>staff.page.evaluate(async(name)=>{
    await SharedDefaults.ready();
    await SharedDefaults.refresh();
    Object.assign(d,{companyId:"bakheet",printCompanyId:"",standaloneBook:"",brand:"auto",car:name});
    return {logo:Images.source({binding:"companySlot",slot:"headerLogo"}),receipt:Images.source({binding:"receipt"}),
      base:cfg.vehicleImages.deepal.receipt,car:d.car,key:cfg.sharedRevision};
  },saved.car);
  assert.deepEqual(await read(),saved);
  await staff.page.reload();
  await staff.ready();
  assert.deepEqual(await read(),saved);
  const rolledBack=await admin.page.evaluate(async()=>{
    const previous=cfg.sharedRevision, old=cfg.vehicleImages.deepal.receipt;
    const call=Cloud.call, notice=Feedback.notice;
    let refused=false;
    try{
      Cloud.call=async action=>{if(action==="publish")throw Object.assign(Error(),{status:409});throw Error(action);};
      Feedback.notice=()=>{refused=true;};
      const changed=await Images.setVehicle("deepal","receipt","");
      return refused&&!changed&&!Images.pending&&previous===cfg.sharedRevision&&old===cfg.vehicleImages.deepal.receipt;
    }finally{Cloud.call=call;Feedback.notice=notice;}
  });
  assert.ok(rolledBack,"a rejected update must not alter the preview or print version");
  const next=await admin.page.evaluate(async()=>{
    await Images.deleteSlot("headerLogo");
    return cfg.sharedRevision;
  });
  assert.notEqual(next,saved.key);
  assert.deepEqual(await read(),{...saved,key:next,logo:""});
  const { jsonObject }=await import("../worker/data.mjs");
  assert.equal(DB.db.prepare("SELECT 1 FROM contract_private__print_editions WHERE version_key=?").get(saved.key),undefined);
  const current=await jsonObject(DB, DB.db.prepare(
    "SELECT settings FROM contract_private__print_editions JOIN contract_private__print_layouts USING(company_id,digest) WHERE version_key=?"
  ).get(next).settings);
  assert.equal(current.companies.find(c=>c.id==="bakheet").imageValues.headerLogo,"");
  assert.equal(current.vehicleImages["car:"+current.vehicleImageModels[0].id].receipt,saved.receipt);
  assert.deepEqual([...admin.errors,...staff.errors],[]);
});

test("one-column published schedules expand for installment and exchange sheets, including reprints",async t=>{
  const DB=staging(t),password=crypto.randomUUID();
  DB.db.prepare("UPDATE auth__users SET encrypted_password=? WHERE id='demo'").run(bcrypt.hashSync(password,4));
  const {page,errors}=await signIn(t,DB,"demofixture",password);
  const results=await page.evaluate(async()=>{
    await DocumentInk.ready();
    const host=document.createElement("div");
    host.style.cssText="position:fixed;top:0;left:0;pointer-events:none";
    document.body.append(host);
    const inspect=papers=>{
      host.replaceChildren(...papers.querySelectorAll(".schedule-page"));
      return [...host.children].map(sheet=>{
        let right=Infinity;
        return [...sheet.querySelectorAll('[data-type="table"]')].map(box=>{
          const bounds=box.getBoundingClientRect();
          if(bounds.right>right||box.querySelector("table").getBoundingClientRect().bottom>bounds.bottom+1)
            throw Error("Schedule table overlaps or clips its last row");
          right=bounds.left;
          const rows=[...box.querySelectorAll("tbody tr")].filter(row=>row.textContent.trim());
          if(rows.some(row=>row.cells.length!==4||row.cells[3].textContent.trim()))
            throw Error("Payment check column must be blank");
          return rows.length;
        });
      });
    };
    const out={};
    for(const type of ["installment","exchange"]){
      Object.assign(d,fresh(),{contractType:type,payment:"500000",firstDate:"2026-12-26",deposit:"0"});
      const scene=ContractTemplates.scoped(cfg.design,"contract:"+type);
      const sheet=Schedule.template(scene);
      sheet.nodes=sheet.nodes.filter(n=>!/^schedule-col-[12]$/.test(n.id));
      Object.assign(sheet.nodes.find(n=>n.id==="schedule-col-0"),{x:139.07,y:50.22,w:61.49,h:217.72});
      sheet.sheetVersion=2;
      const archived=clone(scene);
      const counts=out[type]={};
      for(const count of [36,37,72,73,108,109,120]){
        d.count=String(count);d.total=String(count*500000);
        counts[count]=inspect(App.documentPages(clone(scene),false,id=>id<0).papers);
      }
      counts.reprint=inspect(ArchiveOutput.papers({kind:"printed",data:clone(d),config:{design:archived}},false,true));
    }
    host.remove();
    return out;
  });
  for(const counts of Object.values(results))assert.deepEqual(counts,{
    36:[[36]],37:[[36,1]],72:[[36,36]],73:[[36,36,1]],108:[[36,36,36]],
    109:[[36,36,36],[1]],120:[[36,36,36],[12]],reprint:[[36,36,36],[12]]
  });
  assert.deepEqual(errors,[]);
});

test("branch managers cannot create, export or restore settings backups",async t=>{
  const DB=staging(t),password=crypto.randomUUID();
  DB.db.prepare("UPDATE auth__users SET encrypted_password=? WHERE id='demo'").run(bcrypt.hashSync(password,4));
  DB.db.exec("UPDATE app__branch_memberships SET role='branch_manager' WHERE employee_id='demo'");
  const {page,errors,calls}=await signIn(t,DB,"demofixture",password);
  await page.locator(".bk-rail").getByRole("button",{name:"الإعدادات",exact:true}).click();
  assert.equal(await page.locator("#tab-storage,#storageSettings,#saveBound,#downloadBackup,#exportHTML").count(),0);
  assert.equal(await page.evaluate(async()=>{
    WorkspaceShell.settingsView.show("storage");
    await saveConfig();
    await SettingsBackups.remember(cfg);
    return WorkspaceShell.settingsView.current;
  }),"appearance");
  assert.equal(await page.evaluate(()=>getDB("backups")),undefined);
  // Catch inside the page so Firefox doesn't report the expected denial as
  // an unhandled page error while passing the exception back to Playwright.
  const denials=await page.evaluate(async()=>{
    const denied=async run=>{try{await run();return "";}catch(error){return error.message;}};
    return [await denied(()=>settingsJSON()),await denied(()=>SettingsBackups.restore(cfg))];
  });
  for(const message of denials)assert.match(message,/مدير النظام/);
  assert.deepEqual(await page.evaluate(async()=>{
    await removeDB("settingsHistoryVersion");
    await putDB("backups",[{config:cfg,id:"old",time:new Date().toISOString(),data:{buyer:"OLD-PRIVATE"}}]);
    await SettingsBackups.migrate();
    return [(await SettingsBackups.list()).length,JSON.stringify(await getDB("backups")).includes("OLD-PRIVATE")];
  }),[0,false]);
  assert.ok(!calls.includes("publish")&&!calls.includes("propose"));
  assert.deepEqual(errors,[]);
});

test("settings backups strip legacy and current customer data without changing the open document",async t=>{
  const DB=staging(t),password=crypto.randomUUID();
  DB.db.exec("UPDATE app__company_memberships SET role='administrator' WHERE employee_id='demo'");
  DB.db.prepare("UPDATE auth__users SET encrypted_password=? WHERE id='demo'").run(bcrypt.hashSync(password,4));
  const {page,errors,calls,ready}=await signIn(t,DB,"demofixture",password);
  await page.evaluate(async()=>{
    await SharedDefaults.ready();
    const data={buyer:"OLD-PRIVATE",vin:"OLD-PRIVATE-VIN",customerPhoto:"OLD-PRIVATE-IMAGE"};
    const config={...cfg,pin:"OLD-PRIVATE-PIN",fixed:{organizer:"OLD-PRIVATE"},draft:data,archive:[data]};
    await putDB("settingsHistoryVersion",1);
    await putDB("backups",["old","older"].map(id=>({id,time:new Date().toISOString(),config,data})));
    await putDB("beforeApprovalBackup",{config,data,time:Date.now()});
  });
  await page.reload();
  await ready();
  await page.locator(".bk-rail").getByRole("button",{name:"الإعدادات",exact:true}).click();
  await page.locator("#tab-storage").click();
  await page.locator('#backupList option[value="old"]').waitFor({state:"attached"});
  const {build,hash}=await page.evaluate(async()=>{
    Object.assign(d,{buyer:"NEW-PRIVATE",vin:"NEW-PRIVATE-VIN",number:"NEW-PRIVATE-NUMBER"});
    return {build:PagesTemplates.build,hash:await PagesTemplates.baseHash(ContractTemplates.scopeKey())};
  });
  DB.db.prepare("INSERT INTO contract_private__print_seeds VALUES(?,?,CURRENT_TIMESTAMP)")
    .run(build,JSON.stringify({config:{design:{}},hashes:{"*":hash}}));
  await page.locator("#saveBound").click();
  await page.waitForFunction(()=>$("backupList").options.length===1 && $("backupList").value!=="old");
  assert.deepEqual(await page.evaluate(async()=>{
    const items=await getDB("backups"),previous=await getDB("beforeApprovalBackup");
    return [items.map(item=>Object.keys(item).sort()),Object.keys(previous),JSON.stringify([items,previous]).includes("PRIVATE")];
  }),[[["config","id","time"]],["time"],false]);
  const download=async selector=>{
    const pending=page.waitForEvent("download");
    await page.locator(selector).click();
    const file=await pending;
    return JSON.parse(await readFile(await file.path(),"utf8"));
  };
  for(const selector of ["#exportHTML","#downloadBackup"]){
    const json=await download(selector);
    assert.deepEqual(Object.keys(json).sort(),["format","layout","schemaVersion"]);
    assert.equal(json.format,"contract-settings");
    assert.equal(json.schemaVersion,4);
    assert.ok(json.layout.design && json.layout.companies.length);
    assert.ok(!json.layout.fixed&&!json.layout.pin&&!JSON.stringify(json).includes("PRIVATE"));
  }
  assert.equal(calls.includes("publish"),false);
  await page.evaluate(async()=>{
    const ask=Feedback.ask;
    Feedback.ask=async()=>true;
    try { await $("restoreBackup").onclick(); } finally { Feedback.ask=ask; }
  });
  assert.equal(calls.filter(action=>action==="publish").length,1);
  assert.deepEqual(await page.evaluate(()=>[d.buyer,d.vin,d.number,$("backupStatus").textContent]),
    ["NEW-PRIVATE","NEW-PRIVATE-VIN","NEW-PRIVATE-NUMBER","استُعيدت النسخة السابقة."]);
  assert.deepEqual(await page.evaluate(async()=>{
    const legacy={schemaVersion:4,layout:cfg,data:{buyer:"OLD-PRIVATE"}};
    const ask=Feedback.ask;
    let prompt;
    Feedback.ask=async text=>{prompt=text;return false;};
    try {
      await ContractFiles.load(new File([JSON.stringify(legacy)],"contract-backup.json"));
    } finally { Feedback.ask=ask; }
    return [prompt?.includes("استعادة التصميم"),d.buyer,d.number];
  }),[true,"NEW-PRIVATE","NEW-PRIVATE-NUMBER"]);
  assert.deepEqual(await page.evaluate(async()=>{
    const save=$("saveBound").onclick;
    Cloud.setAccount({...Cloud.account,companies:Cloud.account.companies.map(c=>({...c,role:"employee"}))});
    await save();
    return [!!$("tab-storage"),!!$("storageSettings"),(await SettingsBackups.list()).length];
  }),[false,false,0]);
  assert.deepEqual(errors,[]);
});

test("settings directory filters sections and keeps staged changes on navigation and resize",async t=>{
  const DB=staging(t),password=crypto.randomUUID();
  DB.db.exec("UPDATE app__company_memberships SET role='administrator' WHERE employee_id='demo'");
  DB.db.prepare("UPDATE auth__users SET encrypted_password=? WHERE id='demo'").run(bcrypt.hashSync(password,4));
  const {page,errors}=await signIn(t,DB,"demofixture",password);
  await page.locator(".bk-rail").getByRole("button",{name:"الإعدادات",exact:true}).click();
  const search=page.locator(".settings-find input"),links=page.locator("#settingsTabs .settings-link:visible");
  await search.fill("سيارات");
  assert.equal(await links.count(),1);
  await search.press("Enter");
  const rows=page.locator("#catalogRows tr"),cars=await rows.count();
  assert(cars>1);
  await rows.first().locator("[data-k=name]").fill("طراز تجريبي");
  await page.locator("#addCar").click();
  assert.equal(await rows.count(),cars+1);
  await page.locator("#catalogSearch").fill("سيارة جديدة");
  await page.locator("#catalogRows tr:visible [data-remove-car]").click();
  assert.equal(await rows.count(),cars);
  await page.locator("#catalogSearch").clear();
  await page.locator("#tab-agencies").click();
  await page.locator(".agency-settings [name=title]").fill("طلب اختبار");
  await page.setViewportSize({width:375,height:710});
  const back=page.locator(".settings-sections:visible");
  await back.click();
  await page.locator("#tab-vehicle").click();
  assert.equal(await rows.first().locator("[data-k=name]").inputValue(),"طراز تجريبي");
  assert.notEqual(await page.evaluate(()=>cfg.cars[0].name),"طراز تجريبي");
  await back.click();
  await page.locator("#tab-agencies").click();
  assert.equal(await page.locator(".agency-settings [name=title]").inputValue(),"طلب اختبار");
  assert.deepEqual(errors,[]);
});

test("agency branch labels and company suggestions are editable without transferring ownership",async t=>{
  const DB=staging(t),password=crypto.randomUUID();
  DB.db.prepare("UPDATE auth__users SET encrypted_password=? WHERE id='demo'").run(bcrypt.hashSync(password,4));
  DB.db.exec("INSERT INTO app__branch_memberships VALUES('test','br2','demo','employee',1)");
  const {page,errors}=await signIn(t,DB,"demofixture",password);
  await page.locator(".bk-rail").getByText("الوكالات",{exact:true}).click();
  const register=page.locator(".agency-register"),dialog=page.locator(".agency-dialog[open]");
  const add=page.getByRole("button",{name:"+ وكالة",exact:true});
  const branch=dialog.locator("[name=branchLabel]"),company=dialog.locator("[name=companyName]");
  const save=async()=>{
    await dialog.getByRole("button",{name:"حفظ",exact:true}).click();
    await dialog.waitFor({state:"hidden"});
  };
  await register.waitFor();
  await page.locator(".bk-lookup select").selectOption("A");
  await add.click();
  assert.equal(await branch.inputValue(),"A");
  await branch.click();
  await dialog.getByRole("option",{name:"B",exact:true}).click();
  assert.equal(await branch.inputValue(),"B");
  await dialog.locator("[name=name]").fill("وكالة اختبار");
  await company.fill("شركة تجريبية");
  await dialog.locator("[name=vin]").fill("TEST123");
  await dialog.locator("[name=received]").check();
  await save();
  const row=register.locator(".agency-item");
  assert.equal(await row.locator(".agency-branch").textContent(),"B");
  assert.equal(await row.locator(".agency-brand").textContent(),"شركة تجريبية");
  await page.setViewportSize({width:390,height:844});
  await row.locator(".agency-details").click();
  await branch.fill("الكرادة");
  await save();
  await row.locator(".agency-branch").filter({hasText:"الكرادة"}).waitFor();
  assert.equal(await row.locator(".agency-branch").textContent(),"الكرادة");
  await row.locator(".agency-note-text").click();
  await row.getByRole("button",{name:"نقص بالرسوم",exact:true}).click();
  await row.getByRole("button",{name:"حفظ",exact:true}).click();
  await row.locator(".agency-note-text").filter({hasText:"نقص بالرسوم"}).waitFor();
  const record=await page.evaluate(async()=>(await Cloud.request("agency_list",{workspace:"bakheet",branch:"A"})).items[0]);
  assert.equal(record.branch,"A");
  assert.equal(record.branchLabel,"الكرادة");
  assert.equal(record.companyName,"شركة تجريبية");
  assert.deepEqual(await page.evaluate(row=>{
    const columns=SalesForms.reportColumns(["agencies"],Cloud.brands);
    return columns.filter(([key])=>["branch","company"].includes(key)).map(([, ,get])=>get({...row,scope:"agencies"}));
  },record),["الكرادة","شركة تجريبية"]);
  await add.click();
  await company.fill("تجريبية");
  await dialog.getByRole("option",{name:"شركة تجريبية"}).waitFor();
  await company.press("ArrowDown");
  await company.press("Enter");
  assert.equal(await company.inputValue(),"شركة تجريبية");
  await dialog.getByRole("button",{name:"إغلاق"}).click();
  await page.getByRole("button",{name:"إصدار طلب وكالات",exact:true}).click();
  await page.locator(".agency-pick").getByText("الكرادة").waitFor();
  await page.getByRole("button",{name:"معاينة الطلب (1)"}).click();
  const frame=page.locator(".agency-preview").frameLocator("iframe");
  await frame.locator(".agency-row").waitFor();
  assert.deepEqual((await frame.locator(".agency-row td").allTextContents()).slice(2,4),["الكرادة","شركة تجريبية"]);
  assert.match(await frame.locator("header").textContent(),/فرع الكرادة/);
  assert.deepEqual(errors,[]);
});

test("the director can compare both agency registers and export only the visible one, with branch labels on mobile",async t=>{
  const DB=staging(t),password=crypto.randomUUID();
  DB.db.prepare("UPDATE auth__users SET encrypted_password=? WHERE id='demo'").run(bcrypt.hashSync(password,4));
  DB.db.exec(`
    UPDATE app__branches SET name='الموصل',code='الموصل' WHERE id='br';
    UPDATE app__branches SET name='الدورة',code='الدورة' WHERE id='br2';
    UPDATE app__company_memberships SET role='administrator',department='management' WHERE employee_id='demo';
    INSERT INTO app__companies(id,code,name,legal_name,active,created_at,shared_brand,brand_profile,plate_company_routing)
      VALUES('north','bakheet_auto','شركة السيارات','شركة السيارات',1,CURRENT_TIMESTAMP,1,'{}',1);
    INSERT INTO app__branches(id,company_id,code,name,active) VALUES('n','north','الموصل','الموصل',1);
    INSERT INTO app__company_memberships VALUES('north','demo','administrator',1,1,'management');
  `);
  for(const [company,branch] of [["bakheet","الدورة"],["bakheet_auto","الموصل"]]){
    await agencies(DB,"demo",{action:"agency_save",workspace:"bakheet",company,registry:company==="bakheet"?"regular":company,
      name:"اختبار "+branch,branch,vin:"TEST1234",received:true});
    DB.db.prepare(`INSERT INTO contract_private__sales_forms(id,company_id,branch_id,author,data,version,changed,published,created_at,editor_origin)
      SELECT ?,'test',id,'demo',?,1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,0 FROM app__branches
      WHERE code=? AND company_id='test'`).run(crypto.randomUUID(),JSON.stringify({buyer:"مشتري",contractType:"cash",companyId:"bakheet",printCompanyId:company}),branch);
  }
  const {page,errors}=await signIn(t,DB,"demofixture",password);
  await page.locator(".bk-rail").getByText("الوكالات",{exact:true}).click();
  const regular=["bakheet"],north=["bakheet_auto"],all=[...regular,...north];
  for(const [label,companies] of [["وكالات أحمد شهاب",north],["السجلّان معاً",all],["الوكالات العامة",regular],["وكالات أحمد شهاب",north]]){
    await page.locator(".agency-registers").getByText(label,{exact:true}).click();
    await page.waitForFunction(label=>document.querySelector(".agency-registers button[aria-pressed=true]")?.textContent===label,label);
    assert.equal(await page.locator(".agency-item").count(),companies.length);
    assert.equal(await page.locator(".agency-details").count(),companies===all?0:1);
    const rows=await page.evaluate(async()=> (await SalesForms.reportRows(["agencies"],[],"","",new AbortController().signal)).map(r=>r.company).sort());
    assert.deepEqual(rows,companies);
  }
  await page.evaluate(()=>SalesForms.open("forms"));
  await page.locator(".branch-line").first().waitFor();
  for(const width of [1350,390]){
    await page.setViewportSize({width,height:850});
    const tags=await page.locator(".branch-line .branch-tag").evaluateAll(tags=>tags.map(b=>[
      b.textContent,getComputedStyle(b).getPropertyValue("--branch-color"),b.offsetWidth>0&&b.scrollWidth<=b.clientWidth+1
    ]));
    assert.deepEqual(tags.map(t=>t[0]).sort(),["الدورة","الموصل"]);
    assert.equal(new Set(tags.map(t=>t[1])).size,2);
    assert.ok(tags.every(t=>t[2]));
  }
  assert.deepEqual(errors,[]);
});

test("agency notes combine presets and manual entry independently of the request checkbox",async t=>{
  const DB=staging(t),password=crypto.randomUUID();
  DB.db.prepare("UPDATE auth__users SET encrypted_password=? WHERE id='demo'").run(bcrypt.hashSync(password,4));
  const {page,calls,errors}=await signIn(t,DB,"demofixture",password);
  await page.locator(".bk-rail").getByText("الوكالات",{exact:true}).click();
  const register=page.locator(".agency-register"),dialog=page.locator(".agency-dialog[open]");
  const save=scope=>scope.getByRole("button",{name:"حفظ",exact:true}).click();
  const presets=["واصل","غير واصل","يسدد عند الاستلام","نقص بالرسوم","إلا بأمر الإدارة","واصل بأمر الإدارة","بدون ملاحظة","ملاحظة يدوية"];
  const choose=(scope,name)=>scope.locator(".agency-memo-options").getByRole("button",{name,exact:true}).click();
  const text=scope=>scope.locator('textarea[name="memo"]');
  await page.getByRole("button",{name:"+ وكالة",exact:true}).click();
  await dialog.locator("[name=name]").fill("وكالة تجريبية");
  await dialog.locator("[name=vin]").fill("TEST123");
  const options=dialog.locator(".agency-memo-options button");
  assert.deepEqual(await options.allTextContents(),presets);
  assert.equal(await options.evaluateAll(items=>new Set(items.map(b=>getComputedStyle(b).backgroundColor)).size),presets.length);
  await choose(dialog,"واصل");
  assert(await text(dialog).isHidden());
  assert.equal(await dialog.locator("[name=received]").isChecked(),false);
  await save(dialog);
  const row=register.locator(".agency-item"),note=row.locator(".agency-note-text");
  const issue=page.getByRole("button",{name:"إصدار طلب وكالات",exact:true});
  const included=row.locator(".agency-include input");
  assert.equal(await note.textContent(),"واصل");
  assert(await issue.isDisabled());
  await note.click();
  assert(await text(row).isHidden());
  await choose(row,"إلا بأمر الإدارة");
  await row.getByRole("button",{name:"إلغاء",exact:true}).click();
  assert.equal(await note.textContent(),"واصل");
  assert.equal(calls.filter(k=>k==="agency_save").length,1);
  await row.locator(".agency-details").click();
  assert(await text(dialog).isHidden());
  await choose(dialog,"واصل");
  await choose(dialog,"نقص بالرسوم");
  await choose(dialog,"يسدد عند الاستلام");
  await choose(dialog,"ملاحظة يدوية");
  await text(dialog).fill("يراجع غداً");
  await save(dialog);
  await row.getByText(/يراجع غداً/).waitFor();
  const pair="نقص بالرسوم، يسدد عند الاستلام";
  assert.equal(await note.textContent(),pair+"\nيراجع غداً");
  await page.setViewportSize({width:390,height:844});
  await note.click();
  assert.equal(await row.locator('.agency-memo-options [aria-pressed="true"]').count(),3);
  assert(await text(row).isHidden());
  await choose(row,"ملاحظة يدوية");
  assert.equal(await text(row).inputValue(),"يراجع غداً");
  await choose(row,"بدون ملاحظة");
  assert.equal(await row.locator('.agency-memo-options [aria-pressed="true"]').textContent(),"بدون ملاحظة");
  await choose(row,"نقص بالرسوم");
  await choose(row,"يسدد عند الاستلام");
  assert(await text(row).isHidden());
  assert(await row.evaluate(n=>n.scrollWidth<=n.clientWidth+1));
  const memo=pair;
  await save(row);
  await row.getByText(memo,{exact:true}).waitFor();
  const stored=DB.db.prepare("SELECT memo,received FROM contract_private__agency_items").get();
  assert.equal(stored.memo,memo);
  assert.equal(stored.received,0);
  await included.check();
  await register.locator(".agency-item:not([data-saving]) .agency-include input:checked").waitFor();
  assert(await issue.isEnabled());
  await included.uncheck();
  await register.locator(".agency-item:not([data-saving]) .agency-include input:not(:checked)").waitFor();
  assert(await issue.isDisabled());
  await included.check();
  await issue.click();
  await page.getByRole("button",{name:"معاينة الطلب (1)"}).click();
  const cell=page.locator(".agency-preview").frameLocator("iframe").locator(".agency-row td:last-child");
  assert.equal(await cell.textContent(),memo);
  assert.equal(await cell.evaluate(n=>getComputedStyle(n).fontSize),"16px");
  assert.ok(Math.abs(await cell.evaluate(n=>parseFloat(getComputedStyle(n).lineHeight))-14.4)<0.05);
  assert.equal(DB.db.prepare("SELECT received FROM contract_private__agency_items").get().received,1);
  assert.deepEqual(errors,[]);
});

test("agency check order survives rapid taps and reload, then prints the chosen annual number on mobile",async t=>{
  const DB=staging(t),password=crypto.randomUUID();
  DB.db.prepare("UPDATE auth__users SET encrypted_password=? WHERE id='demo'").run(bcrypt.hashSync(password,4));
  DB.db.exec("INSERT INTO app__branch_memberships VALUES('test','br2','demo','employee',1)");
  const {page,ready,errors,calls}=await signIn(t,DB,"demofixture",password);
  const names=["نور","حيدر","سيف","مريم"];
  await page.evaluate(async names=>{
    for(const [i,name] of names.entries())await Cloud.request("agency_save",{
      workspace:"bakheet",branch:i%2?"B":"A",company:"bakheet",name,vin:"TEST-000"+i,received:false
    });
  },names);
  await page.locator(".bk-rail").getByText("الوكالات",{exact:true}).click();
  const register=page.locator(".agency-register"),picker=page.locator(".agency-pick");
  const issue=register.getByRole("button",{name:"إصدار طلب وكالات"});
  const row=name=>register.locator(".agency-item").filter({hasText:name});
  await row("نور").waitFor();
  await register.evaluate((el,names)=>{
    for(const name of names)el.querySelector('input[aria-label="إدراج '+name+' في الطلب"]').click();
  },["حيدر","سيف","نور"]);
  const idle=()=>page.locator(".agency-register:not([data-changing])").waitFor();
  await idle();
  assert.equal(calls.filter(c=>c==="agency_save").length,7);
  assert.deepEqual(await Promise.all(names.map(n=>row(n).locator(".agency-rank").textContent())),["3","1","2",""]);
  await row("سيف").locator(".agency-include input").uncheck();await idle();
  await row("سيف").locator(".agency-include input").check();await idle();
  await page.reload();await ready();
  await issue.waitFor();
  await page.setViewportSize({width:375,height:765});
  await issue.click();
  assert.deepEqual(await picker.locator("strong").allTextContents(),["حيدر","نور","سيف"]);
  const number=page.getByRole("textbox",{name:"عدد الطلب"});
  assert.equal(await number.inputValue(),"1");
  const first=picker.locator("input").first();
  await first.uncheck();await first.check();
  assert.deepEqual(await picker.locator(".agency-rank").allTextContents(),["3","1","2"]);
  const preview=page.getByRole("button",{name:"معاينة الطلب (3)"});
  await number.fill("٠");await preview.click();
  assert.equal(await number.getAttribute("aria-invalid"),"true");
  assert.equal(calls.filter(c=>c==="agency_preview").length,0);
  await number.fill("٣٧");
  assert(await number.evaluate(el=>{const d=el.closest("dialog");return d.scrollWidth<=d.clientWidth+1;}));
  await preview.click();
  const sheet=page.locator(".agency-preview").frameLocator("iframe").locator("body");
  await sheet.locator("tbody tr").first().waitFor();
  assert.match(await sheet.locator("header").innerText(),/العدد\s+37\s*\//);
  assert.deepEqual(await sheet.locator(".agency-row td:nth-child(2)").allTextContents(),["نور","سيف","حيدر"]);
  await sheet.evaluate(el=>{el.ownerDocument.defaultView.print=()=>{};});
  await page.getByRole("button",{name:"طباعة الطلب",exact:true}).click();
  await page.getByRole("button",{name:"تمت الطباعة",exact:true}).click();
  await register.getByText(/طلب رقم 37/).waitFor();
  await register.getByRole("button",{name:"تعديل الطلب",exact:true}).click();
  await picker.waitFor();
  assert.equal(await number.count(),0);
  assert.deepEqual(await picker.locator("strong").allTextContents(),["نور","سيف","حيدر"]);
  await page.locator(".agency-dialog").getByRole("button",{name:"إغلاق",exact:true}).click();
  await row("مريم").locator(".agency-include input").check();await idle();
  await issue.click();
  assert.equal(await number.inputValue(),"38");
  await number.fill("36");
  assert.equal(await number.getAttribute("aria-invalid"),"true");
  assert.deepEqual(errors,[]);
});

test("a single agency uses a separate hold action on mobile and restores from trash",async t=>{
  const DB=staging(t),password=crypto.randomUUID();
  DB.db.prepare("UPDATE auth__users SET encrypted_password=? WHERE id='demo'").run(bcrypt.hashSync(password,4));
  const {page,calls,errors}=await signIn(t,DB,"demofixture",password);
  await page.evaluate(async()=>{
    const send=(action,p)=>Cloud.request("agency_"+action,{workspace:"bakheet",...p});
    const rows=[];
    for(const name of ["نور","آدم","ليث"])rows.push(await send("save",{branch:"A",company:"bakheet",vin:"TEST"+rows.length,name,received:true}));
    const ids=rows.slice(0,2).map(r=>r.id);
    const {token}=await send("preview",{ids});
    const job={ids,token,request:crypto.randomUUID()};
    await send("prepare",job);await send("confirm",job);
  });
  const rail=page.locator(".bk-rail"),register=page.locator(".agency-register");
  await rail.getByText("الوكالات",{exact:true}).click();
  const remove=name=>register.getByRole("button",{name:"حذف وكالة "+name,exact:true});
  await remove("ليث").waitFor();
  assert.equal(await register.locator(".agency-remove").count(),3);
  await page.setViewportSize({width:375,height:745});
  await remove("ليث").click();
  const prompt=page.locator(".agency-dialog[open]");
  await prompt.locator(".delete-hold").click();
  assert(!calls.includes("agency_delete_item"));
  await prompt.locator(".delete-hold").click({delay:1700});
  await remove("ليث").waitFor({state:"detached"});
  await remove("نور").click();
  assert.match(await prompt.innerText(),/يبقى العدد/);
  await prompt.locator(".delete-hold").click({delay:1700});
  await register.getByText("تعديل 1",{exact:false}).waitFor();
  await remove("آدم").click();
  assert.match(await prompt.innerText(),/الوكالة الوحيدة/);
  await prompt.getByRole("button",{name:"إلغاء"}).click();
  assert.equal(calls.filter(a=>a==="agency_delete_item").length,2);
  assert(!calls.includes("agency_delete"));
  await page.setViewportSize({width:1280,height:820});
  await rail.getByText("المحذوفات",{exact:true}).click();
  const trash=page.locator(".recycle-dialog"),entry=trash.locator(".recycle-item").filter({hasText:"نور"});
  await entry.waitFor();
  assert.match(await entry.innerText(),/وكالة/);
  await entry.getByRole("button",{name:"استعادة"}).click();
  await page.locator("#feedbackAccept").click();
  await entry.waitFor({state:"detached"});
  await trash.getByRole("button",{name:"إغلاق"}).click();
  await remove("نور").waitFor();
  assert.equal(await register.locator(".agency-item").count(),2);
  assert.equal(await register.locator(".agency-group").filter({hasText:"طلب رقم 1"}).count(),1);
  assert.deepEqual(errors,[]);
});

test("agency sheets centre short lists, fill longer ones and keep a fixed footer on each A4",async t=>{
  const DB=staging(t),password=crypto.randomUUID();
  DB.db.prepare("UPDATE auth__users SET encrypted_password=? WHERE id='demo'").run(bcrypt.hashSync(password,4));
  const {page,errors}=await signIn(t,DB,"demofixture",password);
  const print=await page.context().newPage();
  await print.emulateMedia({media:"print"});
  let footer;
  for(const n of [4,30,58,120]){
    await page.setViewportSize({width:n%4?375:1320,height:785});
    const html=await page.evaluate(async n=>{
      const dlg=document.createElement("dialog"),frame=document.createElement("iframe");
      dlg.className="agency-dialog agency-preview";document.body.append(dlg);dlg.showModal();
      dlg.append(frame);
      await new Promise(resolve=>{frame.onload=resolve;frame.srcdoc="<!doctype html><html><head></head><body></body></html>";});
      await AgencyRegister.sheet(frame,{year:2026,number:1,date:"2026-12-01",rows:Array.from({length:n},(_,i)=>({
        name:"اسم تجريبي",branch:"الدورة",companyName:"لؤلؤة البخيت",vin:"LAA00ADV169301234",plate:"11 A 54321",
        memo:n===120&&i%7===0?"ملاحظة للمتابعة وتدقيق بيانات الوكالة ".repeat(3):"واصل"
      }))});
      const result=frame.contentDocument.documentElement.outerHTML;
      dlg.close();dlg.remove();return result;
    },n);
    await print.setContent("<!doctype html>"+html);
    const sizes=await print.evaluate(async()=>{
      await Promise.all([document.fonts.load("700 12pt Alyamama"),document.fonts.ready,...Array.from(document.images,i=>i.decode())]);
      return Array.from(document.querySelectorAll("article"),p=>{
        const rect=sel=>p.querySelector(sel).getBoundingClientRect();
        return {
          rows:Array.from(p.querySelectorAll(".agency-row"),row=>Number(row.cells[0].textContent)),
          top:rect("table").top-rect("section").top,bottom:rect("section").bottom-rect("table").bottom,
          gap:rect("footer").top-rect("table").bottom,ratio:rect("table").height/rect("section").height,
          footer:rect("footer").bottom-rect("main").top
        };
      });
    });
    assert.deepEqual(sizes.flatMap(s=>s.rows),Array.from({length:n},(_,i)=>i+1));
    if(n===4)assert(sizes[0].ratio<.5);
    if(n===30)assert(sizes[0].ratio>.97);
    if(n===58)assert.equal(sizes.length,2);
    for(const s of sizes){
      footer??=s.footer;
      assert(s.rows.length>1&&s.gap>12&&s.top>=0&&Math.abs(s.top-s.bottom)<1);
      assert(Math.abs(s.footer-footer)<1&&s.footer>1080);
    }
    if(!process.env.TEST_FIREFOX){
      const pdf=await PDFDocument.load(await print.pdf({format:"A4",preferCSSPageSize:true,printBackground:true}));
      assert.equal(pdf.getPageCount(),sizes.length);
    }
  }
  assert.deepEqual(errors,[]);
});

test("admin can preview a revision of an older agency request without changing the printed revision",async t=>{
  const DB=staging(t),password=crypto.randomUUID();
  DB.db.exec("UPDATE app__company_memberships SET role='administrator' WHERE employee_id='demo'");
  DB.db.prepare("UPDATE auth__users SET encrypted_password=? WHERE id='demo'").run(bcrypt.hashSync(password,4));
  const {page,errors}=await signIn(t,DB,"demofixture",password);
  await page.evaluate(async()=>{
    const send=(op,p)=>Cloud.request("agency_"+op,{workspace:"bakheet",...p});
    const row=await send("save",{branch:"A",company:"bakheet",name:"وكالة قديمة",vin:"TEST123",received:true});
    const ids=[row.id],{token}=await send("preview",{ids});
    const job={ids,token,request:crypto.randomUUID()};
    await send("prepare",job);
    await send("confirm",job);
  });
  DB.db.exec("UPDATE contract_private__agency_batches SET created_at='2000-01-01 12:00:00+00',issue_year=2000");
  await page.locator(".bk-rail").getByText("الوكالات",{exact:true}).click();
  const register=page.locator(".agency-register");
  await register.getByRole("button",{name:"تعديل بيانات وكالة قديمة"}).click();
  const dialog=page.locator(".agency-dialog[open]");
  assert.doesNotMatch(await dialog.innerText(),/خلال أسبوع/);
  await dialog.getByRole("button",{name:"إغلاق",exact:true}).click();
  await register.getByRole("button",{name:"تعديل الطلب",exact:true}).click();
  await page.getByRole("button",{name:"معاينة الطلب (1)"}).click();
  const preview=page.locator(".agency-preview");
  const body=preview.frameLocator("iframe").locator("body");
  await body.locator("tbody tr").first().waitFor();
  assert.match(await body.locator("header").innerText(),/العدد\s+1\s*\/\s*2000/);
  await preview.getByRole("button",{name:"إغلاق",exact:true}).click();
  assert.equal(DB.db.prepare("SELECT revision FROM contract_private__agency_batches").get().revision,1);
  assert.deepEqual(errors,[]);
});

test("agency requests can be cancelled or deleted as a whole from a filtered register on mobile", async t=>{
  const DB=staging(t), password=crypto.randomUUID();
  DB.db.prepare("UPDATE auth__users SET encrypted_password=? WHERE id='demo'").run(bcrypt.hashSync(password,4));
  DB.db.exec("INSERT INTO app__branch_memberships VALUES('test','br2','demo','employee',1)");
  const {page,calls,errors}=await signIn(t,DB,"demofixture",password);
  await page.evaluate(async()=>{
    const send=(op,p)=>Cloud.request("agency_"+op,{workspace:"bakheet",...p});
    for(let number=1;number<=3;number++){
      const rows=[];
      for(const branch of number===3?["A","B"]:["A"]){
        rows.push(await send("save",{branch,company:"bakheet",name:"اختبار "+number+branch,vin:"TEST"+number+branch,received:true}));
      }
      const ids=rows.map(row=>row.id), {token}=await send("preview",{ids});
      const job={ids,token,request:crypto.randomUUID()};
      await send("prepare",job);
      await send("confirm",job);
      if(number===3)await send("save",{id:rows[1].id,branch:"B",version:2,completed:true,memo:"تمت المتابعة"});
    }
  });
  await page.locator(".bk-rail").getByText("الوكالات",{exact:true}).click();
  const register=page.locator(".agency-register");
  const remove=register.getByRole("button",{name:/حذف الطلب رقم 3/});
  await remove.waitFor();
  assert.equal(await register.locator(".agency-delete").count(),2);
  assert.equal(await register.getByRole("button",{name:/حذف الطلب رقم 1/}).count(),0);
  await page.setViewportSize({width:375,height:765});
  await page.locator(".bk-lookup select").selectOption("A");
  await remove.click();
  const prompt=page.getByRole("dialog",{name:/حذف الطلب رقم 3/});
  assert.match(await prompt.innerText(),/2 وكالة · (A، B|B، A)/);
  assert.match(await prompt.innerText(),/العدد 3/);
  await prompt.getByRole("button",{name:"إلغاء",exact:true}).click();
  assert(!calls.includes("agency_delete"));
  await remove.click();
  assert.equal(await prompt.locator("footer button").count(),2);
  await prompt.locator(".delete-hold").click();
  assert(!calls.includes("agency_delete"));
  await prompt.locator(".delete-hold").click({delay:1700});
  await register.getByText("بانتظار الطلب",{exact:true}).waitFor();
  assert.equal(calls.filter(c=>c==="agency_delete").length,1);
  assert.equal(await register.locator(".agency-delete").count(),1);
  await page.locator(".bk-lookup select").selectOption("");
  await register.getByText("منجزة دون طلب",{exact:true}).waitFor();
  assert.equal(await register.locator(".agency-item").count(),4);
  await register.getByRole("button",{name:/حذف الطلب رقم 2/}).click();
  assert.match(await page.getByRole("dialog",{name:/حذف الطلب رقم 2/}).innerText(),/لن يتغيّر تسلسل الأعداد/);
  DB.db.exec("UPDATE contract_private__agency_batches SET revision=revision+1 WHERE seq=2");
  await page.getByRole("dialog",{name:/حذف الطلب رقم 2/}).locator(".delete-hold").click({delay:1700});
  await page.locator("#feedbackDialog").getByText(/تغيّر الطلب/).waitFor();
  await page.locator("#feedbackAccept").click();
  await register.locator(".agency-group").filter({hasText:"تعديل 1"}).waitFor();
  await register.getByRole("button",{name:"إصدار طلب وكالات"}).click();
  assert.equal(await page.locator(".agency-pick input:checked").count(),1);
  await page.getByRole("button",{name:"معاينة الطلب (1)"}).click();
  const preview=page.locator(".agency-preview");
  const printBody=preview.frameLocator("iframe").locator("body");
  await printBody.locator("tbody tr").first().waitFor();
  assert.match(await printBody.locator("header").innerText(),/العدد\s+3\s*\//);
  assert.equal(await printBody.locator("tbody tr.agency-row").count(),1);
  await printBody.evaluate(el=>{el.ownerDocument.defaultView.print=()=>{};});
  await preview.getByRole("button",{name:"طباعة الطلب",exact:true}).click();
  await preview.getByRole("button",{name:"تمت الطباعة",exact:true}).click();
  await remove.waitFor();
  assert.equal(await register.locator(".agency-group").filter({hasText:"طلب رقم 3"}).count(),1);
  assert.equal(DB.db.prepare("SELECT count(*) n FROM contract_private__agency_batches WHERE seq=3").get().n,1);
  assert.deepEqual(errors,[]);
});

test("a missing print edition recovers without a template edit or signing in again", async t=>{
  const {DB,password}=await printWorkspace(t);
  const {version_key}=DB.db.prepare("SELECT version_key FROM contract_private__print_editions WHERE company_id='test'").get();
  DB.db.prepare("DELETE FROM contract_private__print_editions WHERE company_id='test'").run();
  const {page,errors}=await signIn(t,DB,"demofixture",password);
  assert.equal(await page.evaluate(async()=>{
    await SharedDefaults.ready();
    return PagesTemplates.latest.printAvailable;
  }),false);
  DB.db.prepare("INSERT INTO contract_private__print_editions VALUES('test',?,X'01')").run(version_key);
  assert.equal(await page.evaluate(async()=>{
    await PagesTemplates.read(SharedDefaults.revision);
    return Cloud.designVersion(cfg);
  }),version_key);
  assert.deepEqual(errors,[]);
});

async function printWorkspace(t){
  const DB=staging(t), password=crypto.randomUUID();
  const build=JSON.parse(await readFile(resolve(root,"assets/template-sync.json"),"utf8")).build;
  DB.db.prepare("UPDATE auth__users SET encrypted_password=? WHERE id='demo'").run(bcrypt.hashSync(password,4));
  DB.db.prepare("INSERT INTO contract_private__print_layouts VALUES('test',X'01',?)").run(JSON.stringify({design:{}}));
  DB.db.prepare("INSERT INTO contract_private__print_editions VALUES('test',?,X'01')").run(build+":0");
  return {DB,password};
}

test("bank handovers print the receipt and attachments per nomination and keep both branch histories",async t=>{
  const {DB,password}=await printWorkspace(t);
  DB.db.exec(`
    UPDATE app__companies SET name='لؤلؤة البخيت' WHERE id='test';
    UPDATE app__company_memberships SET role='administrator' WHERE employee_id='demo';
    INSERT INTO app__companies(id,code,name,legal_name,active,created_at,shared_brand,brand_profile,plate_company_routing)
      VALUES('second','imad','عماد الأرض','عماد الأرض',1,CURRENT_TIMESTAMP,1,'{}',1);
    INSERT INTO app__branches(id,company_id,code,name,active)
      SELECT 's-'||id,'second',code,name,active FROM app__branches WHERE company_id='test';
    INSERT INTO app__company_memberships VALUES('second','demo','administrator',1,1,'contracts');
  `);
  const bank={id:"demo-bank",name:"مصرف النهرين",prices:[{car:"شانجان UNI-T",year:"",price:28000000}],
    branches:[{branch:"A",name:"A"},{branch:"B",name:"B"}]};
  const other={...bank,id:"other-bank",name:"مصرف دجلة",requiresPreliminary:false,vehicleLien:true};
  const company="bakheet",nominees=new Map(),now=new Date();
  await bankOperation(DB,"demo",{action:"bank_catalog_save",company,version:0,banks:[bank,other]});
  for(const [i,branch] of ["A","B"].entries()){
    const record=crypto.randomUUID(),number=String(11+i);
    DB.db.prepare("INSERT INTO contract_private__reservations VALUES(?,'test',?,'demo',?,?,0,?,0,?)")
      .run(record,i?"br2":"br",branch,+number,number,now.getFullYear());
    const data={recordId:record,companyId:company,printCompanyId:"bakheet",number,numberBranch:branch,
      contractDate:now.toISOString().slice(0,10),contractType:"installment",buyer:"ترشيح تجريبي "+i,car:"شانجان UNI-T",
      buyerPhone:"0770000000"+i,model:"2026",vin:"LS5A2DK7X7B03765"+i,total:"28000000",standaloneBook:String(BankTerms.id),bookTitle:"ترشيح مصرفي",
      bookValues:{nomBankId:bank.id,nomBank:bank.name,nomBranch:branch,nomPrice:"28000000",nomMargin:"2000000"}};
    if(i)Object.assign(data.bookValues,{nomBankId:other.id,nomBank:other.name,...BankTerms.policy(other)});
    await issue(DB,"demo",{action:"issue",record,company,version:0,data,config:{design:{}},printRequest:crypto.randomUUID()});
    nominees.set(record,data);
  }
  const {page,errors,calls}=await signIn(t,DB,"demofixture",password);
  await page.locator(".bk-rail").getByRole("button",{name:"المصارف",exact:true}).click();
  const choices=page.locator(".register-index input");
  await choices.first().waitFor();
  assert.equal(await choices.count(),2);
  assert.equal(await page.locator(".bank-phone button").count(),2);
  const summary=await page.evaluate(async()=>(await Cloud.documentPage({
    mode:"archive",collection:"banks",overview:true,bulk:true
  })).rows);
  assert.equal(summary.length,2);
  assert.ok(summary.every(r=>[bank.name,other.name].includes(r.data.bookValues.nomBank)&&!r.data.buyerPhone&&!r.data.buyer));
  const bankRows=await page.evaluate(async()=>{
    const rows=await SalesForms.reportRows(["banks"],[],"","",new AbortController().signal);
    return rows.map(r=>[r.buyerPhone,r.bank[0],r.bank[4]]).sort();
  });
  assert.deepEqual(bankRows,[["07700000000",bank.name,26000000],["07700000001",other.name,26000000]]);
  const start=calls.length;
  const prints=await page.evaluate(async()=>{
    const print=ArchiveOutput.printFile,pages=[];
    try{
      ArchiveOutput.printFile=function(){
        pages.push([...this.printFrame.contentDocument.querySelectorAll(".paper[data-page]")].map(el=>Number(el.dataset.page)));
        if(this.printJobs.length)throw Error("An archived nomination entered the issue queue");
      };
      for(const mode of ["face","print"])await SalesForms.documentOutput(SalesForms.displayedRows,mode);
      return pages;
    }finally{ArchiveOutput.printFile=print;$("archiveViewer").close();}
  });
  assert.deepEqual(prints[0],[BankTerms.id,BankTerms.id]);
  assert.deepEqual(prints[1].sort((a,b)=>a-b),[BankTerms.id,BankTerms.id,BankTerms.preliminary]);
  assert.deepEqual(calls.slice(start).filter(a=>["issue","confirm_archive_print","qr_issue","number","draft","bank_append"].includes(a)),[]);
  await page.locator(".bank-register .row-more").first().click();
  await page.locator("#registerRowActions").getByRole("button",{name:"تسليم",exact:true}).waitFor();
  await page.keyboard.press("Escape");
  await choices.first().check();
  await page.locator(".bank-deliver").click();
  await page.locator("#bookCompany").selectOption("bakheet");
  await page.waitForFunction(()=>printedCompany(d)==="bakheet"&&App.displayPages.length===5);
  await page.locator("#bookCompany").selectOption("imad");
  await page.waitForFunction(()=>document.querySelector('#pages [data-page="918410700"]')?.transferValues?.shortCompany==="عماد الأرض");
  const preview=await page.evaluate(()=>{
    const papers=[...document.querySelectorAll("#pages .paper")];
    return {
      pledge:papers[1].querySelector('[data-node="bank-delivery-pledge"]')?.textContent,
      lien:d.bookValues.nomLien,bank:d.bookValues.nomBank,
      duplicates:document.querySelectorAll('#pages [data-node="bank-delivery-pledge"]').length,
      brands:papers.slice(0,2).map(p=>p.transferValues.shortCompany),
      distinctLetterheads:papers[0].querySelector("img").src!==papers[1].querySelector("img").src,
      controls:document.querySelectorAll("#workspaceHeader .preview-controls").length,
      extraBar:document.querySelectorAll(".preview-controls:not(#workspaceHeader *)").length,
    };
  });
  assert.deepEqual(preview.brands,["لؤلؤة البخيت","عماد الأرض"]);
  if(process.env.BANK_SCREENSHOTS)await page.locator('#pages [data-page="918410700"]').screenshot({path:resolve(process.env.BANK_SCREENSHOTS,"bank-receipt.png")});
  assert.equal(preview.duplicates,1);
  assert.ok(preview.pledge.includes(preview.bank),preview.pledge);
  assert.equal(preview.pledge.includes("الحجز المروري"),preview.lien);
  assert.deepEqual(await page.evaluate(async()=>{
    const legacy=clone(d);
    delete legacy.bookValues.nomLien;
    const ordinary={...legacy,standaloneBook:"184103",pages:[184103],bookValues:{}};
    const contains=async data=>{
      const pages=await ArchiveOutput.readyPapers({kind:"printed",data,config:clone(cfg)},false);
      return !!pages.querySelector('[data-node="bank-delivery-pledge"]')||pages.textContent.includes("إشارة الحجز المروري");
    };
    const hasField=scope=>SheetLibrary.pages(scope).some(p=>documentVariables(p).has("nomPledge"));
    return [await contains(legacy),await contains(ordinary),hasField("book:"+BankDelivery.id),hasField("book:184103"),
      !!document.querySelector("#bookInput-nomPledge")];
  }),[false,false,true,false,false]);
  assert.ok(preview.distinctLetterheads);
  assert.equal(preview.controls,1);
  assert.equal(preview.extraBar,0);
  assert.equal(await page.locator("#workspaceHeader .workspace-navigation").isVisible(),false);
  await page.locator("#workspaceHeader .shell-back").click();
  await choices.first().waitFor();
  // The two banks swap lien policies after the nominations were issued.
  await bankOperation(DB,"demo",{action:"bank_catalog_save",company,version:1,
    banks:[{...bank,vehicleLien:true},{...other,vehicleLien:false}]});
  await choices.first().check();
  await choices.last().check();
  await page.evaluate(()=>{
    Feedback.ask=async()=>true;
    ArchiveOutput.printFile=()=>{window.handoversReady=true;};
  });
  await page.locator(".bank-deliver").click();
  await page.waitForFunction(()=>window.handoversReady);
  const result=await page.evaluate(async()=>{
    const jobs=ArchiveOutput.printJobs,data=jobs.map(job=>job.draft.data);
    const papers=ArchiveOutput.printFrame.contentDocument.querySelectorAll(".paper[data-page]");
    const pages=Array.from(papers,p=>Number(p.dataset.page)).filter(Boolean);
    await ArchiveOutput.confirmJobs(jobs);
    const printed=[];
    for(const item of data){
      const stored=await Cloud.getDocument(item.recordId,"printed");
      const history=await BankNominations.events({data:{recordId:item.bookValues.nomRecord,companyId:item.companyId}});
      const copies=await ArchiveOutput.readyPapers(stored,false);
      const pledge=copies.querySelector('[data-page="918410700"] [data-node="bank-delivery-pledge"]')?.textContent;
      printed.push({data:stored.data,note:history.updates[0].note,pledge});
    }
    return {pages,printed};
  });
  const packet=[BankTerms.delivery,918410700,918410701,918410702,918410703];
  assert.deepEqual(result.pages,packet.concat(packet));
  assert.equal(result.printed.length,2);
  for(const {data,note,pledge} of result.printed){
    const source=nominees.get(data.bookValues.nomRecord);
    assert.equal(data.bookValues.nomLien,source.bookValues.nomBankId===bank.id);
    assert.match(pledge,/السنوية/);
    assert.ok(pledge.includes(source.bookValues.nomBank),pledge);
    assert.equal(pledge.includes("الحجز المروري"),data.bookValues.nomLien);
    assert.equal(data.numberBranch,source.numberBranch);
    assert.equal(data.vin,source.vin);
    assert.equal(data.printCompanyId||data.companyId,source.printCompanyId);
    assert.equal(data.standaloneBook,String(BankTerms.delivery));
    assert.notEqual(data.recordId,source.recordId);
    assert.ok(note.includes("صدر محضر تسليم بالعدد "+data.number+" "));
    nominees.delete(source.recordId);
  }
  assert.equal(nominees.size,0);
  assert.deepEqual(errors,[]);
});

test("staff can edit the reserved number on a new contract and its saved draft",async t=>{
  const {DB,password}=await printWorkspace(t);
  const {page,errors}=await signIn(t,DB,"demofixture",password);
  await page.evaluate(()=>SalesForms.directContract("cash","A"));
  const header=page.locator("#contractNumber");
  const paper=page.locator('#contractPaper [data-key="number"]');
  const record=await page.evaluate(()=>d.recordId);
  const edit=async (input,value,expected)=>{
    assert.ok(await input.isEditable());
    await input.click();
    await input.pressSequentially(value);
    assert.equal(await input.inputValue(),value);
    assert.equal(await header.inputValue(),value);
    assert.equal(await paper.inputValue(),value);
    await input.press("Tab");
    await page.evaluate(()=>Services.flush());
    assert.equal(await header.inputValue(),expected);
    assert.equal(await paper.inputValue(),expected);
    assert.equal(await page.evaluate(()=>d.number),expected);
    assert.equal(DB.db.prepare("SELECT label FROM contract_private__reservations WHERE client_key=?").get(record).label,expected);
  };
  await edit(paper,"7741","7741");
  await page.evaluate(async()=>Services.openEntry(await Cloud.getDocument(d.recordId,"draft")));
  assert.equal(await paper.inputValue(),"7741");
  await edit(header,"٧٧٤٢","7742");
  await paper.fill("");
  await paper.press("Enter");
  await page.evaluate(()=>Services.flush());
  const automatic=await page.evaluate(()=>d.number);
  assert.ok(automatic&&Number(automatic)<7741);
  assert.equal(await header.inputValue(),automatic);
  assert.equal(await paper.inputValue(),automatic);
  await page.route("**/api/contract-access",async route=>{
    const body=route.request().postDataJSON();
    if(body.action==="number"&&body.mode==="edit")await new Promise(resolve=>setTimeout(resolve,250));
    await route.fallback();
  });
  await paper.fill("8812");
  await page.locator("#workspaceHeader .shell-back").click();
  await page.locator("#salesWorkspace").waitFor({state:"visible"});
  const saved=await page.evaluate(async id=>(await Cloud.getDocument(id,"draft")).data.number,record);
  assert.equal(saved,"8812");
  assert.deepEqual(errors,[]);
});

test("contract entry keeps one editable classification beside the vehicle",async t=>{
  const {DB,password}=await printWorkspace(t);
  const {page,errors}=await signIn(t,DB,"demofixture",password);
  await page.evaluate(()=>SalesForms.directContract("cash","A"));
  const car=page.locator('#contractPaper [data-key="car"]');
  const brand=page.locator('#contractPaper select[data-key="brand"]');
  await car.fill("Kia Sorento");
  await car.press("Tab");
  assert.equal(await brand.getAttribute("aria-label"),"تصنيف السيارة");
  assert.ok(await brand.isVisible());
  assert.equal(await brand.inputValue(),"auto");
  await brand.selectOption("deepal");
  assert.deepEqual(await page.evaluate(()=>[d.car,d.brand]),["Kia Sorento","deepal"]);
  await brand.selectOption("auto");
  assert.equal(await page.evaluate(()=>d.brand),"auto");
  const issues=await page.evaluate(()=>{
    const failed=[];
    for(const contractType of ["cash","installment","exchange","external"])for(const phone of [true,false]){
      const f={data:{...d,contractType,templateId:""},branch:"A"};
      const fields=FormPaper.layout(f,{contract:true,editing:true,phone}).flat().filter(s=>s.kind==="field");
      const car=fields.find(s=>s.key==="car"),brands=fields.filter(s=>s.key==="brand");
      if(brands.length!==1||brands[0].y!==car.y||brands[0].x+brands[0].w>car.x||brands[0].w<80||
          fields.some(s=>s.key==="oldBrand")||FormPaper.layout(f,{phone}).flat().some(s=>s.key==="brand"))
        failed.push({contractType,phone});
    }
    return failed;
  });
  assert.deepEqual(issues,[]);
  assert.deepEqual(errors,[]);
});

function addPrintSeller(DB){
  DB.db.exec(`
    INSERT INTO auth__users(id,is_sso_user,is_anonymous) VALUES('${seller}',0,0);
    INSERT INTO app__employees VALUES('${seller}','بائع تجريبي',1,CURRENT_TIMESTAMP);
    INSERT INTO app__company_memberships VALUES('test','${seller}','staff',1,1,'sales');
    INSERT INTO app__branch_memberships VALUES('test','br','${seller}','employee',1);
  `);
}
test("instalment overage warns before printing and keeps the final date without requiring review",async t=>{
  const {DB,password}=await printWorkspace(t);
  addPrintSeller(DB);
  const {page,errors}=await signIn(t,DB,"demofixture",password);
  await page.evaluate(async seller=>{
    await SalesForms.directContract("installment","A");
    Object.assign(d,{buyer:"تجربة أقساط",formSellerId:seller,car:"شانجان",vin:"TEST0002",plate:"11A45678",model:"2026",
      total:"5500000",deposit:"1000000",payment:"2500000",count:"3",phaseEnabled:false,
      firstDate:"2030-01-31",firstAuto:false,intervalMonths:1,extras:[]});
    render();saveDraft();await Services.flush();
    window.printCount=0;
    window.print=()=>{
      window.printCount++;
      window.dispatchEvent(new Event("beforeprint"));
      window.dispatchEvent(new Event("afterprint"));
    };
  },seller);
  DB.db.prepare("UPDATE contract_private__print_layouts SET settings=? WHERE company_id='test' AND digest=X'01'")
    .run(await page.evaluate(()=>JSON.stringify({design:cfg.design})));
  assert.deepEqual(await page.evaluate(()=>{
    const values=context(),rows=Schedule.rows(d);
    const old=Schedule.entries;Schedule.entries=rows;
    const grid=Schedule.values({id:-1});Schedule.entries=old;
    return [values.last,values.lastWords,values.lastDate,grid.scheduleValue3,grid.scheduleDate3,
      BakheetDesk.moneyPlan({...d,total:Number(d.total),kind:d.contractType}).review];
  }),["—","—","31/03/2030","—","31/03/2030",false]);
  const print=page.locator("#printShortcut"),notice=page.locator("#feedbackDialog[open]");
  await print.click();await notice.waitFor();
  assert.match(await notice.innerText(),/500,000.*31\/03\/2030/);
  await notice.locator("#feedbackCancel").click();
  assert.equal(await page.evaluate(()=>window.printCount),0);
  await print.click();await notice.locator("#feedbackAccept").click();
  await page.waitForFunction(()=>!!document.querySelector("#feedbackDialog[open]")||d.rewriteRevision&&!Services.printPending);
  assert.deepEqual(await notice.allTextContents(),[]);
  assert.equal(await page.evaluate(()=>window.printCount),1);
  const revision=await page.evaluate(()=>d.rewriteRevision);
  assert.deepEqual(DB.db.prepare("SELECT amount FROM app__payment_schedule WHERE revision_id=? ORDER BY ordinal").all(revision).map(r=>r.amount),[1000000,2500000,2500000]);
  const {revisionData}=await import("../worker/archive.mjs");
  const saved=await revisionData(DB,DB.db.prepare("SELECT * FROM app__revisions WHERE id=?").get(revision));
  assert.deepEqual(await page.evaluate(raw=>{
    const archived=normalizeData(raw,{archived:true});
    const historical=normalizeData({...raw,omitFinalAmount:undefined},{archived:true});
    const last=Schedule.rows(archived).at(-1);
    return [last.date,last.value,calculate(historical).last];
  },saved),["2030-03-31",null,2500000]);
  assert.deepEqual(errors,[]);
});

test("converting an approved cash form and printing it without edits keeps the approval", async t => {
  const {DB,password}=await printWorkspace(t);
  addPrintSeller(DB);
  DB.db.exec("INSERT INTO cf_employee_departments VALUES('test','demo','sales')");
  const {page,errors}=await signIn(t,DB,"demofixture",password);
  const form={id:crypto.randomUUID(),company:"bakheet",branch:"A",data:await page.evaluate(seller=>
    SalesForms.publication({...fresh(),companyId:"bakheet",contractType:"cash",buyer:"تجربة البيع",
      formSellerId:seller,car:"شانجان",vin:"TEST0002",plate:"11A45678",model:"2026",
      total:"5500000",cashReceived:"1000000"}),seller)};
  await changeForm(DB,seller,{...form,version:0,action:"form_save"});
  await changeForm(DB,seller,{...form,version:1,action:"form_publish"});
  DB.db.exec("UPDATE contract_private__sales_forms SET approved=CURRENT_TIMESTAMP");
  const sale=()=>DB.db.prepare("SELECT data,approved,version FROM contract_private__sales_forms WHERE id=?").get(form.id);
  await page.evaluate(async form=>{
    await SalesForms.convert({...form,published:true,version:2});
    Feedback.ask=async()=>true;
    window.print=()=>{
      window.dispatchEvent(new Event("beforeprint"));
      window.dispatchEvent(new Event("afterprint"));
    };
  },form);
  const before=sale();
  const sellerInput=page.locator('form-paper-viewer select[data-key="formSellerId"]:visible');
  assert.equal(await sellerInput.inputValue(),seller);
  assert.ok(await sellerInput.isDisabled());
  DB.db.prepare("UPDATE contract_private__print_layouts SET settings=? WHERE company_id='test' AND digest=X'01'")
    .run(await page.evaluate(()=>JSON.stringify({design:cfg.design})));
  await page.locator("#printShortcut").click();
  await page.waitForFunction(()=>!!document.querySelector("#feedbackDialog[open]")||
    (d.rewriteRevision&&!Services.printPending),null,{timeout:10000});
  assert.deepEqual(await page.locator("#feedbackDialog[open]").allTextContents(),[]);
  const after=sale();
  assert.deepEqual(JSON.parse(after.data),JSON.parse(before.data));
  assert.deepEqual(after,before);
  assert.ok(await sellerInput.isDisabled());
  assert.equal(await page.evaluate(()=>d.formSellerId),seller);
  assert.deepEqual(errors,[]);
});

test("contract print archives immediately, export replaces and a new number creates a separate record", async t => {
  const {DB,password}=await printWorkspace(t);
  const revisions=()=>new Map(DB.db.prepare("SELECT client_key,current_revision_id FROM app__contracts WHERE current_revision_id IS NOT NULL")
    .all().map(row=>[row.client_key,row.current_revision_id]));
  const existing=revisions();
  addPrintSeller(DB);
  const {page,errors,calls}=await signIn(t,DB,"demofixture",password);
  await page.evaluate(async seller=>{
    await SalesForms.directContract("cash","A");
    Object.assign(d,{buyer:"تجربة بيع",formSellerId:seller,car:"شانجان",vin:"TEST0002",plate:"11A45678",
      model:"2026",total:"5500000",cashReceived:"1000000",cashTransferLetter:false});
    render();saveDraft();await Services.flush();
    Feedback.ask=async()=>true;
    window.printCount=0;
    window.printedForms=[];
    window.print=()=>{
      window.printCount++;
      window.dispatchEvent(new Event("beforeprint"));
      window.printedForms.push(document.querySelectorAll("#pages .archived-form").length);
      window.dispatchEvent(new Event("afterprint"));
      window.dispatchEvent(new Event("afterprint"));
    };
  },seller);
  DB.db.prepare("UPDATE contract_private__print_layouts SET settings=? WHERE company_id='test' AND digest=X'01'")
    .run(await page.evaluate(()=>JSON.stringify({design:cfg.design})));
  const issue=async (previous,label)=>{
    await page.locator("#printShortcut").click();
    if(label)await page.locator("#archiveRewriteActions").getByRole("button",{name:label,exact:true}).click();
    await page.waitForFunction(old=>!!document.querySelector("#feedbackDialog[open]")||
      (d.rewriteRevision&&d.rewriteRevision!==old&&!Services.printPending),previous?.revision,{timeout:10000});
    assert.deepEqual(await page.locator("#feedbackDialog[open]").allTextContents(),[]);
    return page.evaluate(()=>({record:d.recordId,number:d.number,revision:d.rewriteRevision,prints:window.printCount}));
  };
  const first=await issue();
  assert.equal(await page.locator("#contractNumber").isEditable(),false);
  assert.ok(await page.locator('#contractPaper select[data-key="formSellerId"]:visible').isDisabled());
  assert.equal(await page.locator('#contractPaper [data-key="number"]').isEditable(),false);
  assert.equal(first.prints,1);
  assert.equal(calls.filter(k=>k==="issue").length,1);
  assert.equal(DB.db.prepare("SELECT count(*) n FROM contract_private__sales_forms WHERE published IS NOT NULL").get().n,1);
  assert.deepEqual(revisions(),new Map(existing).set(first.record,first.revision));
  // A single-page reprint must not issue, republish, reserve a number or
  // stage a QR, even when afterprint fires twice (also happens on cancel).
  const start=calls.length;
  const saved=DB.db.prepare("SELECT version,published,data FROM contract_private__sales_forms WHERE contract_key=?").get(first.record);
  await page.evaluate(()=>{
    window.fullPages=d.pages;
    d.pages=[4];d.skipCompanySheets="9002";d.notes="نسخة ورقية فقط";
    render();
    window.addEventListener("beforeprint",()=>{
      window.printOnlyPages=[...document.querySelectorAll("#pages .paper[data-page]")].map(p=>p.dataset.page);
    },{once:true});
  });
  await page.locator("#printShortcut").click();
  const choices=page.locator("#archiveRewriteActions");
  assert.deepEqual((await choices.getByRole("button").allTextContents()).slice(-2),["طباعة فقط","رجوع"]);
  await choices.getByRole("button",{name:"طباعة فقط",exact:true}).click();
  await page.waitForFunction(()=>window.printCount===2||!!document.querySelector("#feedbackDialog[open]"));
  assert.deepEqual(await page.locator("#feedbackDialog[open]").allTextContents(),[]);
  assert.deepEqual(await page.evaluate(()=>[...new Set(window.printOnlyPages)]),["4"]);
  assert.deepEqual(await page.evaluate(async()=>{await Services.printPending;return [d.number,d.rewriteRevision];}),[first.number,first.revision]);
  assert.deepEqual(calls.slice(start).filter(a=>["issue","confirm_archive_print","number","draft","qr_issue","upload"].includes(a)),[]);
  assert.deepEqual(revisions(),new Map(existing).set(first.record,first.revision));
  assert.deepEqual(DB.db.prepare("SELECT version,published,data FROM contract_private__sales_forms WHERE contract_key=?").get(first.record),saved);
  await page.evaluate(()=>{d.pages=window.fullPages;d.skipCompanySheets="";d.notes="تحديث دون طباعة";render();});
  const exported=await issue(first,"تصدير فقط");
  assert.deepEqual({...exported,revision:first.revision},{...first,prints:2});
  assert.deepEqual(revisions(),new Map(existing).set(first.record,exported.revision));
  assert.deepEqual(DB.db.prepare("SELECT version,published,data FROM contract_private__sales_forms WHERE contract_key=?").get(first.record),saved);
  await page.evaluate(()=>{d.pages=[4];d.skipCompanySheets="9002";d.notes="تحديث مع الطباعة";render();});
  const replacement=await issue(exported,"طباعة واستبدال");
  assert.deepEqual({...replacement,revision:first.revision},{...first,prints:3});
  assert.deepEqual(await page.evaluate(()=>window.printedForms),[0,0,0]);
  const archiveStart=calls.length;
  const beforeReprint=DB.db.prepare("SELECT version,published,data FROM contract_private__sales_forms WHERE contract_key=?").get(first.record);
  assert.equal(beforeReprint.version,saved.version+1);
  assert.equal(beforeReprint.published,saved.published);
  assert.equal(JSON.parse(beforeReprint.data).notes,"تحديث مع الطباعة");
  assert.equal(JSON.parse(beforeReprint.data).formSellerId,seller);
  assert.equal(DB.db.prepare("SELECT count(*) n FROM contract_private__sales_forms").get().n,1);
  const sheets=await page.evaluate(async ({record,revision})=>{
    const row=await Cloud.getDocument(record,"printed",revision);
    await ArchiveOutput.view(row);
    const preview=[...$("archiveViewBody").querySelectorAll(".paper[data-page]")].map(p=>p.dataset.page);
    if(!preview.length)throw Error($("archiveViewBody").innerText);
    const oldPrint=ArchiveOutput.printFile;
    try{
      const batches=[];
      ArchiveOutput.printFile=function(){
        const printer=this.printFrame.contentWindow;
        printer.print=()=>{
          batches.push({pages:[...printer.document.querySelectorAll(".paper[data-page]")].map(p=>p.dataset.page),
            forms:printer.document.querySelectorAll(".archived-form").length,jobs:this.printJobs.length,handler:!!printer.onafterprint});
          printer.dispatchEvent(new Event("afterprint"));
          printer.dispatchEvent(new Event("afterprint"));
        };
        oldPrint.call(this);
      };
      for(const action of ["print","face"]){
        await ArchiveOutput.fromArchive(action==="print"?ArchiveOutput.rows:[row],action);
        await Services.printPending;
        document.dispatchEvent(new KeyboardEvent("keydown",{key:"p",ctrlKey:true,bubbles:true,cancelable:true}));
        await Services.printPending;
      }
      return {preview,batches};
    }finally{ArchiveOutput.printFile=oldPrint;$("archiveViewer").close();}
  },replacement);
  assert(sheets.preview.includes("1")&&sheets.preview.includes("4"));
  assert.equal(sheets.batches.length,4);
  for(const [index,batch] of sheets.batches.entries()){
    assert.equal(batch.forms,0);
    if(index<2)assert(batch.pages.includes("1")&&batch.pages.includes("4"));
    else assert.deepEqual([...new Set(batch.pages)],["1"]);
    assert.equal(batch.jobs,0);
    assert.equal(batch.handler,false);
  }
  assert.deepEqual(calls.slice(archiveStart).filter(a=>["issue","confirm_archive_print","qr_issue","number","draft","upload","form_publish","form_save"].includes(a)),[]);
  assert.equal(calls.slice(archiveStart).filter(a=>a==="read").length,2,"one read for the preview, one independent print from the list");
  assert.deepEqual(DB.db.prepare("SELECT version,published,data FROM contract_private__sales_forms WHERE contract_key=?").get(first.record),beforeReprint);
  assert.deepEqual(revisions(),new Map(existing).set(first.record,replacement.revision));
  const reopened=await page.evaluate(async ({record,revision})=>{
    const row=await Cloud.getDocument(record,"printed",revision);
    await Archive.rewrite(row);
    return {stored:row.data.pages,full:d.pages.includes(1)&&d.pages.includes(4),skip:d.skipCompanySheets,notes:d.notes};
  },replacement);
  assert.deepEqual(reopened,{stored:[4],full:true,skip:"",notes:"تحديث مع الطباعة"});
  const copy=await issue(replacement,"طباعة بعدد جديد");
  assert.equal(copy.prints,4);
  assert.notEqual(copy.number,first.number);
  assert.notEqual(copy.record,first.record);
  assert.equal(calls.filter(k=>k==="issue").length,4);
  assert.deepEqual(revisions(),new Map(existing).set(first.record,replacement.revision).set(copy.record,copy.revision));
  assert.deepEqual(errors,[]);
});

test("mandatory site update waits for signed pages and keeps the session on return to the register",async t=>{
  const {DB,password}=await printWorkspace(t);
  const {page,ready,calls,errors}=await signIn(t,DB,"demofixture",password);
  const marker=await readFile(resolve(root,"release.txt"),"utf8");
  const next=marker==="a".repeat(16)?"b".repeat(16):"a".repeat(16);
  let checks=0,release;
  const held=new Promise(resolve=>{release=resolve;});
  await page.route("**/release.txt",async route=>{
    checks++;
    assert.equal(route.request().headers().cookie,undefined);
    await held;
    return route.fulfill({body:next});
  });
  const resume=()=>page.evaluate(()=>window.dispatchEvent(new Event("online")));
  await page.waitForFunction(()=>!Activity.pending&&!document.querySelector("dialog[open]"));
  const started=page.waitForRequest("**/release.txt");
  await resume();await started;
  await page.evaluate(()=>$("signedDialog").showModal());
  const response=page.waitForResponse("**/release.txt");
  release();await response;
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert(await page.locator("#signedDialog").isVisible());
  await page.locator("#signedClose").click();
  await page.locator("#signedDialog").waitFor({state:"hidden"});
  await page.route(origin+"/",async route=>{
    const html=await readFile(resolve(root,"index.html"),"utf8");
    return route.fulfill({contentType:"text/html",body:html.replace('data-release="'+marker+'"','data-release="'+next+'"')});
  });
  await Promise.all([page.waitForEvent("load"),resume()]);
  await ready();
  assert.equal(await page.locator("[data-release]").first().getAttribute("data-release"),next);
  assert.equal(calls.filter(k=>k==="login").length,1);
  assert.equal(checks,2);
  assert.deepEqual(errors,[]);
});

test("editing archived transfer data preserves its printed code, while a separate number gets a new code", async t => {
  const {DB,password}=await printWorkspace(t);
  const {page,errors,calls,objects}=await signIn(t,DB,"demofixture",password);
  const bar=page.locator("#workspaceHeader");
  await page.locator(".bk-rail").getByRole("button",{name:"إضافة كتاب نقل ملكية",exact:true}).click();
  const number=page.locator("#bookInput-number");
  await number.fill("8065");
  await number.press("Enter");
  await page.waitForFunction(()=>d.number==="8065"&&!d.numberUnconfirmed);
  assert.equal(await page.locator("#contractNumber").inputValue(),"8065");
  const fill=async (buyer,vin)=>{
    for(const [key,value] of [["buyer",buyer],["vin",vin]]){
      const field=page.locator("#bookInput-"+key);
      await field.fill(value);
      await field.press("Tab");
    }
  };
  await fill("المشتري الأول","TEST0001");
  // Replace the system print dialog only. Decode the image actually sent to print.
  await page.addScriptTag({url:origin+"/reader/decoder.js"});
  await page.evaluate(()=>{
    Feedback.ask=async()=>true;
    window.print=()=>{
      const img=document.querySelector('#pages [data-qr-page="'+d.standaloneBook+'"] img');
      const canvas=document.createElement("canvas"), ctx=canvas.getContext("2d");
      canvas.width=img.naturalWidth; canvas.height=img.naturalHeight;
      ctx.drawImage(img,0,0);
      const {data,width,height}=ctx.getImageData(0,0,canvas.width,canvas.height);
      window.lastPrinted=window.jsQR(data,width,height)?.data;
      Services.beforePrint();
      if(!window.holdPreview)Services.afterPrint();
    };
  });
  const print=page.locator("#printShortcut");
  const state=()=>page.evaluate(()=>({
    record:d.recordId,number:d.number,revision:d.rewriteRevision,id:d.verificationCodes?.[d.standaloneBook]?.id,
    printed:window.lastPrinted
  }));
  const finish=async previous=>{
    await page.waitForFunction(old=>d.rewriteRevision&&d.rewriteRevision!==old,previous);
    await page.locator(".operation-wait").waitFor({state:"hidden"});
    assert.equal(await page.locator("#printResultDialog").isVisible(),false);
    assert.equal(await page.evaluate(()=>Services.printCandidate),null);
    return state();
  };
  await print.click();
  const initial=await finish();
  assert.ok(initial.id&&initial.revision);
  assert.equal(initial.printed,initial.id);
  const scan=id=>page.evaluate(async id=>{
    const info=await Cloud.request("qr_read",{id,scanId:crypto.randomUUID()});
    const values=Object.fromEntries([...info.fields,...(info.staffFields||[])].map(f=>[f.key,f.value]));
    return [values.buyer,values.vin];
  },id);
  assert.deepEqual(await scan(initial.id),["المشتري الأول","TEST0001"]);
  await bar.locator(".shell-back").click();
  await page.locator(".bk-rail").getByRole("button",{name:"نقل الملكية",exact:true}).click();
  const list=page.locator("#salesWorkspace");
  await list.getByRole("button",{name:/سجل مسح الباركود/}).waitFor();
  const row=list.getByRole("row").filter({hasText:"المشتري الأول"});
  const openRow=async(signed=false)=>{
    const before=calls.length;
    await row.locator("td").nth(2).click();
    const dlg=page.locator("dialog.ownership-verdict");
    if(signed){
      const viewer=page.locator("#archiveViewer[data-read-only]");
      await viewer.locator(".archive-scan canvas").first().waitFor();
      assert.equal(await dlg.isVisible(),false);
      assert.deepEqual(calls.slice(before).filter(k=>["read","ownership_open","file","ownership_file","qr_read"].includes(k)),["ownership_file"]);
      await viewer.locator("#viewClose").click();
      return;
    }
    await dlg.getByRole("heading",{name:"معتمد",exact:true}).waitFor();
    assert.equal(await dlg.locator("[data-field=vin] dd").innerText(),"TEST0001");
    assert.equal(await page.locator("#archiveViewer").isVisible(),false);
    await dlg.getByRole("button",{name:"إغلاق"}).click();
    assert.deepEqual(calls.slice(before).filter(k=>["read","ownership_open","file","ownership_file","qr_read"].includes(k)),[]);
  };
  await openRow();
  await page.evaluate(()=>ContractFiles.camera.start=()=>{});
  const signed=row.locator(".register-upload");
  const uploadPage=async(mode,width)=>{
    await signed.click();
    if(mode)await page.locator("#feedbackDialog").getByRole("button",{name:mode,exact:true}).click();
    await page.locator("#signedDialog").waitFor();
    const doc=await PDFDocument.create();doc.addPage([width,800]);
    await page.locator("#signedInput").setInputFiles({name:"test.pdf",mimeType:"application/pdf",buffer:Buffer.from(await doc.save())});
    await page.locator("#feedbackAccept").click();
    assert.deepEqual(errors,[]);
    await page.locator("#signedDialog").waitFor({state:"hidden"});
    assert.equal(await signed.getAttribute("data-signed"),"true");
    return (await PDFDocument.load([...objects.values()].at(-1))).getPages().map(p=>p.getWidth());
  };
  assert.deepEqual(await uploadPage("",402),[402]);
  await openRow(true);
  assert.deepEqual(await uploadPage("إضافة صفحة",403),[402,403]);
  assert.deepEqual(await uploadPage("إعادة رفع",404),[404]);
  assert.deepEqual(calls.filter(k=>["upload","append"].includes(k)),["upload","append","upload"]);
  await openRow(true);
  const beforePrint=calls.length;
  await page.evaluate(()=>{
    ArchiveOutput.printFile=function(){
      const doc=this.printFrame.contentDocument;
      window.reprintCode=doc.querySelector("[data-issued]")?.dataset.issued;
    };
  });
  await list.getByRole("button",{name:"إجراءات المشتري الأول",exact:true}).click();
  await list.getByRole("button",{name:"طباعة",exact:true}).click();
  await page.waitForFunction(()=>window.reprintCode);
  assert.equal(await page.evaluate(()=>window.reprintCode),initial.id);
  assert.deepEqual(calls.slice(beforePrint).filter(k=>["read","ownership_open","file","ownership_file","qr_read","issue"].includes(k)),["ownership_open"]);
  await page.locator("#viewClose").click();
  await list.getByRole("button",{name:"إجراءات المشتري الأول",exact:true}).click();
  await list.getByRole("button",{name:"تعديل",exact:true}).click();
  await page.waitForFunction(rev=>!Services.home&&d.rewriteRevision===rev,initial.revision);
  await fill("المشتري الثاني","TEST0002");
  const choose=async name=>{
    await print.click();
    await page.locator("#archiveRewriteActions").getByRole("button",{name,exact:true}).click();
  };
  await page.evaluate(()=>{window.holdPreview=true;});
  await choose("طباعة واستبدال");
  await page.waitForFunction(()=>Services.printCandidate?.confirmedPrint);
  assert.equal((await state()).printed,initial.printed);
  assert.deepEqual(await scan(initial.id),["المشتري الأول","TEST0001"]);
  const beforeDismiss=calls.length;
  await page.evaluate(async()=>{
    window.holdPreview=false;
    await Promise.all([Services.afterPrint(),Services.afterPrint()]);
  });
  const replacement=await finish(initial.revision);
  assert.equal(calls.slice(beforeDismiss).filter(k=>k==="issue").length,1);
  assert.notEqual(replacement.revision,initial.revision);
  assert.deepEqual({...replacement,revision:initial.revision},initial);
  assert.deepEqual(await scan(initial.id),["المشتري الثاني","TEST0002"]);
  const history=await page.evaluate(async()=>{
    const rows=await Cloud.request("ownership_list",{company:d.companyId});
    const row=rows.find(r=>r.record===d.recordId);
    const scans=await Cloud.request("ownership_scans",{company:row.company,id:row.unit_id});
    return [rows.length,row.id,scans.rows.length];
  });
  assert.deepEqual(history,[1,initial.id,3]);
  await fill("المشتري الثالث","TEST0003");
  await print.click();
  await page.locator("#archiveRewriteActions").getByRole("button",{name:"تصدير فقط",exact:true}).click();
  await page.waitForFunction(old=>d.rewriteRevision&&d.rewriteRevision!==old,replacement.revision);
  const third=await state();
  assert.deepEqual(await scan(initial.id),["المشتري الثالث","TEST0003"]);
  await bar.locator(".workspace-menu summary").click();
  await page.locator("#bookType").selectOption("12001");
  await page.keyboard.press("Escape");
  await page.waitForFunction(()=>d.standaloneBook==="12001");
  await fill("المشتري الرابع","TEST0004");
  await choose("طباعة واستبدال");
  const variant=await finish(third.revision);
  assert.deepEqual({...variant,revision:initial.revision},initial);
  assert.deepEqual(await scan(initial.id),["المشتري الرابع","TEST0004"]);
  await fill("المشتري الخامس","TEST0005");
  await choose("طباعة بعدد جديد");
  const copy=await finish(variant.revision);
  assert.ok(copy.id&&copy.revision);
  assert.notEqual(copy.record,initial.record);
  assert.notEqual(copy.id,initial.id);
  assert.notEqual(copy.number,initial.number);
  assert.equal(copy.printed,copy.id);
  assert.deepEqual(await scan(copy.id),["المشتري الخامس","TEST0005"]);
  assert.deepEqual(await scan(initial.id),["المشتري الرابع","TEST0004"]);
  assert.equal(DB.db.prepare("SELECT count(*) AS n FROM public__ownership_qr").get().n,2);
  await bar.locator(".shell-back").click();
  await page.locator(".bk-rail").getByRole("button",{name:"إضافة كتاب نقل ملكية",exact:true}).click();
  await number.fill(initial.number);
  await number.press("Enter");
  await page.waitForFunction(n=>d.number===n&&!d.numberUnconfirmed,initial.number);
  await fill("مستند بعدد مكرر","TEST0006");
  await print.click();
  const repeated=await finish();
  assert.equal(repeated.number,initial.number);
  assert.notEqual(repeated.record,initial.record);
  assert.notEqual(repeated.id,initial.id);
  assert.equal(repeated.printed,repeated.id);
  assert.deepEqual(await scan(repeated.id),["مستند بعدد مكرر","TEST0006"]);
  assert.deepEqual(await scan(initial.id),["المشتري الرابع","TEST0004"]);
  assert.equal(DB.db.prepare("SELECT count(*) AS n FROM public__ownership_qr").get().n,3);
  assert.deepEqual(errors,[]);
});

test("dashboard uses original installment terms and keeps report-only details out of the summary",async t=>{
  const DB=staging(t),password=crypto.randomUUID();
  DB.db.exec("UPDATE app__branch_memberships SET role='branch_manager' WHERE employee_id='demo'");
  DB.db.prepare("UPDATE auth__users SET encrypted_password=? WHERE id='demo'").run(bcrypt.hashSync(password,4));
  DB.db.exec(`
    INSERT INTO contract_private__reservations VALUES('archived','test','br','demo','A',1,0,'1',1,2026);
    INSERT INTO contract_private__workspace_records(client_key,version,modified) VALUES('archived',1,CURRENT_TIMESTAMP);
    INSERT INTO cf_revision_index(revision_id,fields) VALUES('rev','{"contractType":"installment","total":"8000"}');
  `);
  const day=new Date(Date.now()+10800000).toISOString().slice(0,10);
  const doc={contractType:"installment",buyer:"عميل",number:"55",vin:"TEST",total:"8000",deposit:"2000",count:"3",
    firstDate:day,contractDate:day,intervalMonths:2,payment:"2000",buyerPhone:"private",notes:"private"};
  DB.db.prepare("UPDATE app__revisions SET custom_fields=? WHERE id='rev'").run(JSON.stringify(doc));
  const {page,errors}=await signIn(t,DB,"demofixture",password);
  const data=await page.evaluate(async()=>(await Cloud.documentPage({mode:"archive",collection:"contracts",dashboard:true})).rows[0].data);
  assert.equal(data.plan.intervalMonths,2);
  assert.equal(data.plan.firstDate,day);
  assert.ok(!JSON.stringify(data).includes("private"));
  // The frozen form and its overrides must agree with the inline legacy plan.
  DB.db.prepare("INSERT INTO contract_private__form_sources(id,sealed) VALUES('source',?)").run(JSON.stringify({...doc,payment:"99000"}));
  DB.db.exec(`
    INSERT INTO contract_private__issued_forms(id,company_id,branch_id,source_id,omitted,fields,created_xid)
      VALUES('issued','test','br','source','[]','{"payment":"2000"}','fixture');
    UPDATE app__revisions SET issued_form_id='issued',custom_fields='{}' WHERE id='rev';
  `);
  await page.locator(".bk-rail").getByRole("button",{name:"الرئيسية"}).click();
  const figures=page.locator('[data-widget="finance"] .dash-num');
  await figures.first().waitFor();
  assert.deepEqual(await figures.allTextContents(),["2,000 د.ع","6,000 د.ع","0 د.ع"]);
  await page.locator(".dash-attention").getByRole("button",{name:/مبيعات بدون بائع/}).click();
  const panel=page.locator("#salesWorkspace");
  await panel.getByRole("button",{name:/إزالة الرئيسية/}).waitFor();
  assert.equal(await panel.locator(".forms-lists tbody tr").count(),1);
  assert.deepEqual(errors,[]);
});

test("phone archive picker switches collections without opening the full drawer or a staff dashboard",async t=>{
  const DB=staging(t),password=crypto.randomUUID();
  DB.db.prepare("UPDATE auth__users SET encrypted_password=? WHERE id='demo'").run(bcrypt.hashSync(password,4));
  const {page,errors}=await signIn(t,DB,"demofixture",password);
  assert.equal(await page.locator("#bkShell button[title=الرئيسية]").count(),0);
  await page.setViewportSize({width:390,height:780});
  const bar=page.locator(".bk-bottom"),picker=page.getByRole("dialog",{name:"الأرشيف",exact:true});
  const trigger=bar.getByRole("button",{name:"الأرشيف",exact:true});
  const names=["العقود","نقل الملكية","الكتب","التسويات","المصارف","الوكالات"];
  const keys=["contracts","ownership","letters","settlements","banks","agencies"];
  for(const index of [1,2,3,4,5,0]){
    if(index===4)await page.setViewportSize({width:654,height:320});
    await trigger.click();
    await picker.waitFor();
    assert.deepEqual(await picker.locator(".bk-quick-option").allTextContents(),names);
    assert.ok(await picker.evaluate(el=>el.scrollHeight<=el.clientHeight));
    assert.equal(await page.locator(".bk-rail").isVisible(),false);
    assert.equal(await picker.locator('[aria-current="page"]').count(),1);
    await picker.getByRole("button",{name:names[index],exact:true}).click();
    await page.waitForFunction(key=>SalesForms.registerLocation?.collection===key&&SalesForms.listing,keys[index]);
    assert.equal(await picker.count(),0);
  }
  await trigger.click();await page.keyboard.press("Escape");await picker.waitFor({state:"hidden"});
  const toggle=bar.getByRole("button",{name:"المزيد"});
  assert.ok((await toggle.boundingBox()).x>195);
  await toggle.click();
  await page.locator(".bk-rail").waitFor();
  await page.keyboard.press("Escape");
  await trigger.click();await page.setViewportSize({width:1180,height:800});
  await picker.waitFor({state:"hidden"});
  await page.evaluate(async()=>{
    SalesForms.setArchiveCollection("banks");
    WorkspacePosition.saved={tab:"home",desk:{explicit:true}};
    await WorkspacePosition.restore();
  });
  assert.deepEqual(await page.evaluate(()=>[SalesForms.currentTab,SalesForms.registerLocation.collection,!!BakheetDesk.dashboard]),["archive","contracts",false]);
  assert.deepEqual(errors,[]);
});

test("desktop and phone contract staff pick the type before opening a new form",async t=>{
  const DB=staging(t),password=crypto.randomUUID();
  DB.db.prepare("UPDATE auth__users SET encrypted_password=? WHERE id='demo'").run(bcrypt.hashSync(password,4));
  const {page,errors,calls}=await signIn(t,DB,"demofixture",password);
  const rail=page.locator(".bk-rail"),bar=page.locator(".bk-bottom");
  const menu=page.getByRole("dialog",{name:"فورمة جديدة",exact:true});
  const pick=async root=>{
    const button=root.getByRole("button",{name:"فورمة جديدة",exact:true});
    await button.click();
    await menu.locator(".bk-quick-option").first().waitFor();
    assert.equal(await button.getAttribute("aria-haspopup"),"dialog");
    assert.deepEqual(await menu.locator(".bk-quick-option").allTextContents(),["نقد","أقساط","استبدال","خارجي"]);
    assert.ok(await page.evaluate(()=>!SalesForms.active));
  };
  await pick(rail);
  assert.ok(await menu.evaluate(el=>Math.abs(el.getBoundingClientRect().top+el.offsetHeight/2-innerHeight/2)<20));
  await page.keyboard.press("Escape");
  await menu.waitFor({state:"hidden"});
  assert.equal(await page.evaluate(()=>SalesForms.currentTab),"archive");
  assert.ok(!calls.includes("form_save"));
  await pick(rail);
  await menu.getByRole("button",{name:"خارجي",exact:true}).click();
  const field=page.locator('form-paper-viewer select[data-key="contractType"]');
  await field.waitFor({state:"attached"});
  assert.equal(await field.inputValue(),"external");
  await page.locator("#workspaceHeader .shell-back").click();
  await page.setViewportSize({width:390,height:780});
  await bar.getByRole("button",{name:"الفورمات",exact:true}).click();
  await pick(bar);
  await menu.getByRole("button",{name:"نقد",exact:true}).click();
  await field.waitFor({state:"attached"});
  assert.equal(await field.inputValue(),"cash");
  assert.deepEqual(errors,[]);
});

test("phone sales staff pick a form type before creation and keep its seller and writing branch",async t=>{
  const DB=staging(t),password=crypto.randomUUID();
  DB.db.prepare("UPDATE auth__users SET encrypted_password=? WHERE id='demo'").run(bcrypt.hashSync(password,4));
  DB.db.exec("UPDATE app__company_memberships SET department='sales' WHERE employee_id='demo'");
  const {page,errors}=await signIn(t,DB,"demofixture",password);
  await page.setViewportSize({width:375,height:740});
  const create=page.locator(".bk-bottom").getByRole("button",{name:"فورمة جديدة",exact:true});
  const menu=page.getByRole("dialog",{name:"فورمة جديدة",exact:true});
  const types={"نقد":"cash","أقساط":"installment","استبدال":"exchange","خارجي":"external"};
  await create.click();await menu.locator(".bk-quick-option").first().waitFor();
  assert.deepEqual(await menu.locator(".bk-quick-option").allTextContents(),Object.keys(types));
  await menu.getByRole("button",{name:"إغلاق"}).click();
  assert.ok(await page.evaluate(()=>!SalesForms.active));
  for(const [name,type] of Object.entries(types)){
    await create.click();
    await menu.getByRole("button",{name,exact:true}).click();
    const input=page.locator('form-paper-viewer select[data-key="contractType"]');
    await input.waitFor({state:"attached"});
    assert.equal(await input.inputValue(),type);
    assert.deepEqual(await page.evaluate(()=>[SalesForms.active.data.contractType,SalesForms.active.branch,SalesForms.active.data.formSellerId]),[type,"A","demo"]);
    await page.locator("#workspaceHeader .shell-back").click();
    await create.waitFor();
  }
  assert.deepEqual(errors,[]);
});

test("HR can decide published forms and export the reviewer, time and notes with the decision",async t=>{
  const DB=staging(t),password=crypto.randomUUID();
  DB.db.prepare("UPDATE auth__users SET encrypted_password=?").run(bcrypt.hashSync(password,4));
  DB.db.exec(`
    UPDATE app__employees SET display_name='مراجع المبيعات' WHERE id='demo';
    UPDATE app__company_memberships SET role='staff',department='hr' WHERE employee_id='demo';
    UPDATE app__branch_memberships SET role='employee' WHERE employee_id='demo';
  `);
  addPrintSeller(DB);
  const insert=DB.db.prepare(`INSERT INTO contract_private__sales_forms
    (id,company_id,branch_id,author,data,version,changed,published,first_release,created_at,editor_origin)
    VALUES(?,'test',?,?,?,1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,0)`);
  for(const [buyer,branch] of [["الزبون الأول","br"],["الزبون الثاني","br2"],["الزبون الثالث","br"]])
    insert.run(crypto.randomUUID(),branch,seller,JSON.stringify({buyer,contractType:"cash",formSellerId:seller,total:"30000000"}));
  const {page,errors}=await signIn(t,DB,"demofixture",password);
  const dialog=page.locator(".review-dialog[open]");
  for(const [buyer,choice,note,status] of [
    ["الزبون الأول","اعتماد","تم التحقق","معتمدة"],
    ["الزبون الثاني","رفض","مرفق غير واضح","مرفوضة"]
  ]){
    const row=page.locator("tr").filter({hasText:buyer});
    if(choice==="رفض"){
      await page.setViewportSize({width:390,height:824});
      await row.getByRole("button",{name:buyer,exact:true}).click({timeout:5000});
      await page.getByRole("button",{name:"مراجعة الاستمارة",exact:true}).click({timeout:5000});
    }else await row.locator("button.form-state").click({timeout:5000});
    await dialog.getByLabel("القرار").selectOption({label:choice});
    await dialog.locator("textarea").fill(note);
    await dialog.locator("button[type=submit]").click();
    await row.locator(".form-state").filter({hasText:status}).waitFor({timeout:5000});
  }
  await page.setViewportSize({width:1280,height:900});
  assert.equal(await page.locator('button[aria-label*="حذف الاستمارة"]').count(),0);
  const downloading=page.waitForEvent("download",{timeout:5000});
  await page.locator(".workspace-menu summary:visible").click();
  await page.getByRole("button",{name:"تنزيل كشف المبيعات (Excel)"}).click({timeout:5000});
  const file=await downloading;
  assert.match(file.suggestedFilename(),/^كشف المبيعات .*\.xlsx$/);
  // ExcelExport stores the worksheet XML uncompressed. Inspect the actual download.
  const contents=await readFile(await file.path(),"utf8");
  const report=Array.from(contents.matchAll(/<row [^>]*>(.*?)<\/row>/g),
    row=>Array.from(row[1].matchAll(/<(?:t|v)>(.*?)<\/(?:t|v)>/g),cell=>cell[1]));
  assert.deepEqual(report[0].slice(10),["الاعتماد","اسم المراجع","تاريخ القرار (بغداد)","ملاحظة الاعتماد أو سبب الرفض"]);
  assert.equal(report.length,4);
  const find=buyer=>report.find(row=>row[5]===buyer).slice(10);
  for (const [buyer,status,note] of [["الزبون الأول","معتمدة","تم التحقق"],["الزبون الثاني","مرفوضة","مرفق غير واضح"]]){
    const values=find(buyer);
    assert.deepEqual(values,[status,"مراجع المبيعات",values[2],note]);
    assert.match(values[2],/\d{2}:\d{2}/);
  }
  assert.deepEqual(find("الزبون الثالث"),["بانتظار الاعتماد","","",""]);
  assert.deepEqual(errors,[]);
});

test("staff directory keeps the name readable, scopes bulk actions and closes stale edits",async t=>{
  const DB=staging(t),password=crypto.randomUUID();
  DB.db.exec(`
    INSERT INTO auth__users(id,is_sso_user,is_anonymous) VALUES('manager',0,0);
    INSERT INTO app__employees VALUES('manager','مدير تجريبي',1,CURRENT_TIMESTAMP);
    INSERT INTO contract_private__handles VALUES('manager','profileadmin');
    INSERT INTO app__company_memberships VALUES('test','manager','administrator',1,1,'contracts');
    INSERT INTO cf_employee_profiles(employee,phone) VALUES('demo','+9647701234567');
    UPDATE app__employees SET display_name='موظف فرع' WHERE id='demo';
  `);
  DB.db.prepare("UPDATE auth__users SET encrypted_password=?").run(bcrypt.hashSync(password,4));
  const {page,errors,calls}=await signIn(t,DB,"profileadmin",password);
  await page.locator(".bk-rail").getByRole("button",{name:"الإعدادات",exact:true}).click();
  await page.locator("#tab-staff").click();
  const root=page.locator("#staffSettings"),row=root.locator("tbody tr").filter({hasText:"demofixture"});
  const select=row.locator(".staff-selectable input"),schedule=root.locator(".staff-schedule");
  await select.waitFor();
  await page.evaluate(()=>document.fonts.ready);
  for(const [width,scale] of [[1320,100],[1024,100],[760,100],[320,130],[375,100]]){
    await page.setViewportSize({width,height:820});
    await page.evaluate(scale=>UIPreferences.apply({...UIPreferences.value,scale}),scale);
    const fits=await row.evaluate(el=>{
      const rect=s=>el.querySelector(s).getBoundingClientRect();
      const name=rect("strong"),phone=rect(".staff-phone"),actions=rect(".staff-actions");
      return {name:name.width>=100&&name.height<48,phone:phone.width>80,
        fits:el.scrollWidth<=el.clientWidth+1,separate:actions.top>=phone.bottom||actions.right<=phone.left};
    });
    assert.ok(Object.values(fits).every(Boolean),width+" "+JSON.stringify(fits));
  }
  const search=root.locator('input[type="search"]');
  await search.fill("٠٧٧٠ ١٢٣ ٤٥٦٧");
  assert.equal(await row.count(),1);
  await select.check();
  assert.ok(await schedule.isEnabled());
  await search.fill("profileadmin");
  assert.equal(await row.count(),0);
  assert.ok(await schedule.isDisabled());
  await root.locator(".staff-reset").click();
  assert.ok(!await select.isChecked());
  await root.locator(".staff-filter-toggle").click();
  await root.getByLabel("تصفية القسم").selectOption("contracts");
  assert.equal(await row.count(),1);
  await root.getByLabel("ترتيب الموظفين").selectOption("status");
  const edit=row.getByRole("button",{name:"تعديل",exact:true});
  await edit.click();
  const editor=page.locator(".staff-dialog[open]");
  await editor.locator('input[autocomplete="new-password"]').fill(crypto.randomUUID());
  await editor.locator("form").evaluate(form=>{form.requestSubmit();form.requestSubmit();});
  await editor.waitFor({state:"hidden",timeout:5000});
  await edit.waitFor();
  assert.deepEqual(calls.filter(c=>["update","reset"].includes(c)),["update"]);
  await edit.click();
  await page.evaluate(()=>Cloud.setAccount({...Cloud.account,companies:Cloud.account.companies.map(c=>({...c,role:"employee"}))}));
  assert.equal(await editor.count(),0);
  assert.equal(await root.locator(".staff-table").count(),0);
  assert.deepEqual(errors,[]);
});

test("combined departments can be assigned, filtered, reopened on a phone and used in one session",async t=>{
  const DB=staging(t),password=crypto.randomUUID();
  DB.db.exec(`
    INSERT INTO auth__users(id,is_sso_user,is_anonymous) VALUES('manager',0,0);
    INSERT INTO app__employees VALUES('manager','مدير تجريبي',1,CURRENT_TIMESTAMP);
    INSERT INTO contract_private__handles VALUES('manager','profileadmin');
    INSERT INTO app__company_memberships VALUES('test','manager','administrator',1,1,'contracts');
    INSERT INTO contract_private__branch_document_defaults VALUES('br','{"contract:exchange":false}',1);
  `);
  DB.db.prepare("UPDATE auth__users SET encrypted_password=?").run(bcrypt.hashSync(password,4));
  const admin=await signIn(t,DB,"profileadmin",password);
  await admin.page.locator(".bk-rail").getByRole("button",{name:"الإعدادات",exact:true}).click();
  const settings=admin.page.locator("#settingsDrawer");
  await settings.getByRole("button",{name:"المستخدمون والصلاحيات",exact:true}).click();
  const row=settings.locator(".staff-table tr").filter({hasText:"demofixture"});
  const edit=row.getByRole("button",{name:"تعديل",exact:true});
  await edit.click();
  const editor=admin.page.locator(".staff-dialog[open]");
  const box=name=>editor.getByRole("checkbox",{name,exact:true});
  assert.ok(await box("العقود").isChecked());
  for(const name of ["المبيعات","المالية","الموارد البشرية","وكيل نقل الملكية"])await box(name).check();
  await editor.getByRole("button",{name:"حفظ",exact:true}).click();
  await row.getByText(/العقود، المبيعات، المالية/).waitFor();
  const duties=["contracts","sales","finance","hr","agent"];
  for(const key of duties){
    await settings.getByLabel("تصفية القسم").selectOption(key);
    assert.equal(await row.count(),1);
  }
  await admin.page.setViewportSize({width:390,height:824});
  await edit.click();
  assert.deepEqual(await editor.locator("[name=departments]:checked").evaluateAll(list=>list.map(i=>i.value)),duties);
  assert.ok(await editor.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  assert.deepEqual(admin.errors,[]);

  const {page,ready,errors}=await signIn(t,DB,"demofixture",password);
  assert.deepEqual(await page.evaluate(()=>[
    SalesForms.currentTab,Cloud.restricted,SalesForms.canCreateForm,Cloud.duties(),
    ...["cash","exchange"].map(contractType=>Cloud.canCreateDocument({contractType,numberBranch:"A"})),
    Cloud.canCreateDocument({contractType:"cash",numberBranch:"B"}),Cloud.otherViews.map(v=>v[0])
  ]),["archive",false,true,duties,true,false,false,["hr","agent"]]);
  await page.evaluate(async()=>{await SalesForms.open("forms");SalesForms.newForm(undefined,Cloud.company.id,"cash","A");});
  await page.locator('form-paper-viewer select[data-key="contractType"]').waitFor({state:"attached"});
  assert.equal(await page.evaluate(()=>SalesForms.active.data.formSellerId),"demo");
  await page.locator("#workspaceHeader .shell-back").click();
  await page.locator(".bk-rail").getByText("كشف مبيعات الفروع",{exact:true}).click();
  await page.waitForURL(/duty=hr/);await ready();
  assert.deepEqual(await page.evaluate(()=>[Cloud.hr,SalesForms.canCreateForm,Cloud.otherViews.map(v=>v[0])]),[true,false,[""]]);
  await page.locator(".bk-rail").getByText("العودة إلى عملي",{exact:true}).click();
  await page.waitForURL(origin+"/");await ready();
  assert.deepEqual(await page.evaluate(()=>Cloud.duties()),duties);
  await page.goto(origin+"/?duty=agent&agent-archive=1");
  await page.waitForFunction(()=>typeof SalesForms!=="undefined"&&Cloud.agent&&SalesForms.agentRows);
  assert.deepEqual(await page.evaluate(()=>[Cloud.agent,SalesForms.canCreateForm,Cloud.otherViews.map(v=>v[0])]),[true,false,[""]]);
  assert.deepEqual(errors,[]);
});

for(const department of ["contracts","sales"]){
  test("combined departments with finance on mobile keep "+department+" writing rights",async t=>{
    const DB=staging(t),password=crypto.randomUUID();
    DB.db.prepare("UPDATE auth__users SET encrypted_password=? WHERE id='demo'").run(bcrypt.hashSync(password,4));
    DB.db.prepare("UPDATE app__company_memberships SET department=? WHERE employee_id='demo'").run(department);
    DB.db.exec("INSERT INTO cf_employee_departments VALUES('test','demo','finance')");
    const {page,errors}=await signIn(t,DB,"demofixture",password);
    await page.setViewportSize({width:390,height:824});
    assert.deepEqual(await page.evaluate(()=>[
      SalesForms.currentTab,Cloud.restricted,SalesForms.canCreateForm,SalesForms.ownSalesForms,
      Cloud.canCreateDocument({contractType:"cash",numberBranch:"A"}),Cloud.duties()
    ]),[department==="contracts"?"archive":"forms",department==="sales",true,false,department==="contracts",[department,"finance"]]);
    assert.deepEqual(errors,[]);
  });
}

test("combined departments filter personal sales by owner even when two sellers have the same name",async t=>{
  const DB=staging(t),password=crypto.randomUUID();
  DB.db.prepare("UPDATE auth__users SET encrypted_password=? WHERE id='demo'").run(bcrypt.hashSync(password,4));
  DB.db.exec(`
    UPDATE app__company_memberships SET department='sales' WHERE employee_id='demo';
    INSERT INTO cf_employee_departments VALUES('test','demo','finance');
    INSERT INTO app__branch_memberships VALUES('test','br2','demo','employee',1);
    INSERT INTO auth__users(id,is_sso_user,is_anonymous) VALUES('second',0,0);
    INSERT INTO app__employees SELECT 'second',display_name,1,CURRENT_TIMESTAMP FROM app__employees WHERE id='demo';
    INSERT INTO app__company_memberships VALUES('test','second','employee',1,1,'sales');
    INSERT INTO app__branch_memberships VALUES('test','br','second','employee',1);
  `);
  for(const [buyer,author,formSellerId] of [["المشتري الأول","second","demo"],["المشتري الثاني","demo","second"]]){
    DB.db.prepare(`INSERT INTO contract_private__sales_forms
      (id,company_id,branch_id,author,data,version,changed,published,first_release,created_at,editor_origin)
      VALUES(?,'test','br',?,?,1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,0)`)
      .run(crypto.randomUUID(),author,JSON.stringify({buyer,formSellerId,contractType:"cash"}));
  }
  const {page,errors}=await signIn(t,DB,"demofixture",password);
  const rows=page.locator(".forms-lists tbody tr");
  await rows.nth(1).waitFor();
  assert.deepEqual(await page.evaluate(()=>SalesForms.displayedRows.map(r=>[r.mine,SalesForms.canCorrect(r),SalesForms.canDeleteIssued(r),SalesForms.canCopyForm(r)]).sort()),
    [[false,false,false,false],[true,true,true,true]]);
  await page.locator(".published-seller .filter-select").click();
  await page.getByRole("checkbox",{name:"فورماتي",exact:true}).check();
  await page.keyboard.press("Escape");
  assert.equal(await rows.count(),1);
  assert.match(await rows.first().innerText(),/المشتري الأول/);
  await page.evaluate(()=>SalesForms.newForm(undefined,Cloud.company.id,"cash","A"));
  await page.locator('form-paper-viewer select[data-key="branch"]').selectOption({label:"B"});
  await page.waitForFunction(()=>SalesForms.active?.branch==="B");
  assert.equal(await page.evaluate(()=>SalesForms.active.data.formSellerId),"demo");
  assert.deepEqual(errors,[]);
});

test("dashboard is scoped to managed branches even when the archive grants more branches",async t=>{
  const DB=staging(t),password=crypto.randomUUID();
  DB.db.prepare("UPDATE auth__users SET encrypted_password=? WHERE id='demo'").run(bcrypt.hashSync(password,4));
  DB.db.exec("UPDATE app__branch_memberships SET role='branch_manager'; INSERT INTO app__branch_memberships VALUES('test','br2','demo','employee',1)");
  const {page,errors}=await signIn(t,DB,"demofixture",password);
  const scopes=[];
  page.on("request",req=>{
    if(req.method()!=="POST")return;
    const p=req.postDataJSON();
    if(p?.overview)scopes.push([p.action,p.branches??[p.branch]]);
  });
  await page.locator(".bk-rail").getByRole("button",{name:"الرئيسية",exact:true}).click();
  await page.waitForFunction(()=>SalesForms.listing&&BakheetDesk.dashboard?.ownership&&BakheetDesk.dashboard?.banks);
  assert.deepEqual(await page.evaluate(()=>[SalesForms.registerBranches("archive"),SalesForms.registerBranches("home")]),[["A","B"],["A"]]);
  assert.deepEqual(await page.locator(".bk-branch option").allTextContents(),["A"]);
  assert.equal(scopes.length,3);
  assert.ok(scopes.every(([,branches])=>branches?.join()==="A"));
  DB.db.exec("UPDATE app__branch_memberships SET role='employee'");
  await page.evaluate(()=>Cloud.refreshStaffSession());
  await page.waitForFunction(()=>SalesForms.listing&&SalesForms.currentTab==="archive");
  assert.equal(await page.locator(".bk-metrics,#bkShell button[title=الرئيسية]").count(),0);
  assert.deepEqual(errors,[]);
});

for(const department of ["sales","finance"])test("ordinary "+department+" staff return to forms instead of the management dashboard",async t=>{
  const DB=staging(t),password=crypto.randomUUID();
  DB.db.prepare("UPDATE auth__users SET encrypted_password=? WHERE id='demo'").run(bcrypt.hashSync(password,4));
  DB.db.prepare("UPDATE app__company_memberships SET department=? WHERE employee_id='demo'").run(department);
  DB.db.prepare("INSERT INTO contract_private__sales_forms(id,company_id,branch_id,author,data,version,changed,created_at,published,editor_origin) VALUES(?,'test','br','demo',?,1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,0)")
    .run(crypto.randomUUID(),JSON.stringify({buyer:"زبون",total:"8000",cashReceived:"5000",contractType:"cash",vin:"TEST"}));
  const {page,errors,calls}=await signIn(t,DB,"demofixture",password);
  const at=calls.length;
  await page.evaluate(()=>SalesForms.open("home"));
  assert.equal(await page.evaluate(()=>SalesForms.currentTab),"forms");
  assert.equal(await page.locator("#bkShell button[title=الرئيسية],.bk-metrics").count(),0);
  await page.locator(".forms-lists tbody tr").first().waitFor();
  assert.ok(!calls.slice(at).some(k=>["document_page","ownership_list"].includes(k)));
  assert.deepEqual(errors,[]);
});

test("dashboard bank outcomes, scan counts, date ranges, saved layout and archive drill-down",async t=>{
  const DB=staging(t),password=crypto.randomUUID();
  DB.db.exec("UPDATE app__branch_memberships SET role='branch_manager' WHERE employee_id='demo'");
  DB.db.prepare("UPDATE auth__users SET encrypted_password=? WHERE id='demo'").run(bcrypt.hashSync(password,4));
  const {page,errors}=await signIn(t,DB,"demofixture",password);
  const changed=new Date().toISOString(),vin="WBA8D9G5X12345678";
  const statuses=["مرشّح","تم تسليم المركبة","ملغاة","مرفوضة","بانتظار نقل الملكية","مقبولة","تم نقل الملكية"];
  const rows=statuses.map((status,i)=>({record:"bank"+i,company:"bakheet",branch:"A",changed,type:"printed",bankUpdate:{status},
    data:{standaloneBook:BankTerms.id,number:String(30+i),buyer:"عميل "+i,bookValues:{nomBank:i<5?"الرافدين":"الرشيد"}}}));
  const docs=[
    {contractType:"external",externalBuyerCompany:"bakheet",externalSeller:"بائع",vin,total:"4000"},
    {contractType:"cash",buyer:"عميل",vin,cashReceived:"6000",total:"6000"},
    {contractType:"external",externalBuyer:"طرف",externalSeller:"طرف آخر",total:"2000"}
  ].map((data,i)=>({record:"doc"+i,type:"printed",branch:"A",company:"bakheet",changed:i?changed:new Date(Date.now()-1).toISOString(),data:{...data,number:String(i+1)}}));
  await page.route("**/api/contract-access",route=>{
    const p=route.request().postDataJSON();
    if(p.action==="document_page"&&p.mode==="archive")
      return route.fulfill({json:{rows:p.collection==="banks"?rows:docs,scope:"mock",more:false}});
    if(p.action==="ownership_list")return route.fulfill({json:{items:[0,1,2].map(i=>({
      id:"q"+i,unit_id:"o"+i,branch:"A",company:"bakheet",issued_at:changed,approved:i!==0,fields:[],
      last_scan:i?{actor:"موظف",at:changed}:null
    })),links:{rows:[],scope:"mock"}}});
    return route.fallback();
  });
  const home=page.locator(".bk-rail").getByRole("button",{name:"الرئيسية"});
  const main=page.locator(".bk-main"),bank=main.locator('[data-widget="banks"]'),transfer=main.locator('[data-widget="ownership"]');
  await home.click();await bank.locator("tfoot button").first().waitFor();
  assert.deepEqual(await bank.locator("tfoot button").allTextContents(),["7","3","2","1","1"]);
  assert.deepEqual(await bank.locator("tbody tr").first().locator("button").allTextContents(),["5","2","1","1","1"]);
  await transfer.locator(".dash-num").first().waitFor();
  assert.deepEqual(await transfer.locator(".dash-num").allTextContents(),["3","2","1"]);
  assert.equal(await main.getByText("نقل ملكية بانتظار الاعتماد").count(),0);
  assert.equal(await main.locator(".dash-attention .dash-line").count(),4);
  assert.deepEqual(await main.locator(".bk-metrics strong").allTextContents(),["6,000","1"]);
  assert.deepEqual(await main.locator('[data-widget="branches"] thead th').allTextContents(),
    ["الفرع","العقود","القيمة · د.ع","الحصة"]);
  const finance=main.locator('[data-widget="finance"]');
  assert.deepEqual(await finance.locator(".dash-num").allTextContents(),["6,000 د.ع","0 د.ع","4,000 د.ع"]);
  await finance.getByRole("button",{name:/مشتريات الشركة/}).click();
  await page.locator(".forms-lists tbody tr").first().waitFor();
  assert.deepEqual(await page.evaluate(()=>SalesForms.filterState("archive").desk.ids),["doc0"]);
  await home.click();
  await bank.getByRole("button",{name:/الرافدين · المسلّمة/}).click();
  const list=page.locator(".forms-lists tbody tr");
  await list.nth(1).waitFor();
  assert.equal(await list.count(),2);
  await page.getByRole("button",{name:/إزالة الرئيسية/}).click();
  assert.equal(await list.count(),7);
  await home.click();
  await transfer.getByRole("button",{name:/تم مسح الباركود/}).click();
  await list.nth(1).waitFor();
  assert.equal(await list.count(),2);
  await home.click();await bank.waitFor();
  const click=async name=>{
    await main.getByRole("button",{name,exact:true}).click();
    if(!["تخصيص","فترة مخصصة"].includes(name))
      await main.getByRole("button",{name,exact:true,pressed:true}).waitFor();
  };
  for(const name of ["اليوم","هذا الأسبوع","هذه السنة","هذا الشهر"]){
    await click(name);await bank.waitFor();
    assert.equal(await main.locator('[aria-pressed="true"]').innerText(),name);
  }
  await click("فترة مخصصة");
  const inputs=page.locator(".dash-sheet input");
  assert.equal(await inputs.first().inputValue(),await page.evaluate(()=>BakheetDesk.day()));
  await inputs.first().fill("2020-01-02");await inputs.last().fill("2020-01-01");
  await page.getByRole("button",{name:"تطبيق الفترة"}).click();
  assert.ok(await page.locator(".dash-sheet").isVisible());
  await inputs.last().fill("2020-01-02");
  await page.getByRole("button",{name:"تطبيق الفترة"}).click();
  await main.getByRole("button",{name:"فترة مخصصة",pressed:true}).waitFor();
  assert.equal(await main.locator(".bk-metrics strong").first().innerText(),"0");
  await click("هذا الشهر");await bank.waitFor();
  await click("تخصيص");
  const options=page.locator(".dash-options");
  await options.locator('[data-widget="banks"]').dragTo(options.locator('[data-widget="metrics"]'));
  assert.equal(await options.locator("li").first().getAttribute("data-widget"),"banks");
  await options.getByRole("checkbox",{name:"نقل الملكية"}).uncheck();
  await options.getByRole("button",{name:"رفع النظرة المالية"}).click();
  await page.getByRole("button",{name:"حفظ الترتيب"}).click();
  await page.waitForFunction(()=>document.querySelector(".bk-analysis")?.firstChild.dataset.widget==="banks");
  assert.equal(await transfer.count(),0);
  await page.evaluate(()=>{BakheetDesk.layout=null;return SalesForms.open("home");});
  assert.deepEqual((await main.locator("[data-widget]").evaluateAll(items=>items.map(i=>i.dataset.widget))).slice(0,3),["banks","finance","metrics"]);
  for(const width of [320,390,760,1100]){
    await page.setViewportSize({width,height:780});
    await page.waitForFunction(()=>{
      const panel=document.querySelector(".bk-main");
      return panel.clientWidth>=280&&panel.scrollWidth<=panel.clientWidth+1;
    });
  }
  assert.deepEqual(errors,[]);
});

test("dashboard shows sales without waiting for transfers and ignores a late response after navigation",async t=>{
  const DB=staging(t),password=crypto.randomUUID();
  DB.db.exec("UPDATE app__branch_memberships SET role='branch_manager' WHERE employee_id='demo'");
  DB.db.prepare("UPDATE auth__users SET encrypted_password=? WHERE id='demo'").run(bcrypt.hashSync(password,4));
  const {page,errors}=await signIn(t,DB,"demofixture",password);
  await page.evaluate(()=>{
    const load=SalesForms.reportRows.bind(SalesForms);
    SalesForms.reportRows=(scopes,...args)=>scopes.includes("ownership")
      ?new Promise(resolve=>{window.finishTransfers=resolve;})
      :load(scopes,...args);
  });
  const rail=page.locator(".bk-rail");
  await rail.getByRole("button",{name:"الرئيسية",exact:true}).click();
  await page.locator(".bk-metrics").waitFor();
  const widget=page.locator('[data-widget="ownership"]');
  assert.ok(await widget.locator(".loading-state").isVisible());
  assert.equal(await widget.locator(".dash-num").count(),0);
  await page.locator(".bk-drill").click();
  await page.locator(".forms-register").waitFor();
  await page.evaluate(()=>window.finishTransfers([]));
  assert.equal(await page.locator(".bk-main").count(),0);
  assert.equal(await page.evaluate(()=>SalesForms.currentTab),"archive");
  assert.deepEqual(errors,[]);
});
