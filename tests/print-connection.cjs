// Local browser test. Only dummy data is sent to the intercepted API.
const assert=require("node:assert/strict"),{chromium}=require("playwright"),serve=require("./server.cjs");
const {randomUUID}=require("node:crypto");
(async()=>{
  const web=await serve(process.env.CONTRACT_TEST_BUILD||"dist",{staticHost:true});
  const browser=await chromium.launch({channel:process.env.TEST_BROWSER_CHANNEL||"msedge"});
  try{
    const page=await browser.newPage(),errors=[],calls=[];
    let renewals=0;
    const account={userId:"local",name:"منظّم تجريبي",formsWorkspace:true,companies:[{
      id:"bakheet",name:"شـركة تجريبية",sharedBrand:true,role:"administrator",department:"contracts",
      branches:[{id:"test",name:"الدورة"}],branchRoles:{}
    }]};
    page.on("pageerror",e=>errors.push(e.message));
    const attempts=id=>calls.filter(c=>c.record===id);
    const revisions={slow:randomUUID(),lost:randomUUID(),partial:randomUUID(),fallback:randomUUID()};
    await page.route("**/functions/v1/contract-access",async route=>{
      const p=route.request().postDataJSON();
      let result={};
      if(p.action==="login")result={account,access_token:"fixture",refresh_token:"fixture",expires_at:Date.now()/1000+150};
      if(p.action==="refresh"){renewals++;result={account,access_token:"renewed",refresh_token:"fixture",expires_at:Date.now()/1000+3600};}
      if(p.action==="session")result=account;
      if(["list","forms_list","alerts","agent_directory","form_sellers"].includes(p.action))result=[];
      if(p.action==="layouts")result={revision:"0",layouts:{}};
      if(p.action==="layout_revision")result="0";
      if(p.action==="issue"){
        assert.equal(route.request().headers().authorization,"Bearer renewed");
        calls.push(p);
        if(p.record==="slow")await new Promise(resolve=>setTimeout(resolve,32000));
        if(p.record==="lost"&&attempts("lost").length===1)return route.abort("connectionreset");
        if(p.record==="partial"&&attempts("partial").length===1)return route.fulfill({status:503,json:{}});
        if(p.record==="fallback"&&p.layoutFrom)return route.fulfill({json:{needsLayout:true}});
        if(p.record==="denied")return route.fulfill({status:403,json:{}});
        if(p.record==="incomplete")return route.fulfill({json:{}});
        result={revision:revisions[p.record],version:p.version+1,layoutShared:true};
      }
      return route.fulfill({json:result});
    });
    await page.goto(web.url);
    const form=page.locator("#startupThread form");
    await form.locator("[name=username]").fill("local");
    await form.locator("[name=password]").fill("fixture123");
    await form.getByRole("button",{name:"تسجيل الدخول",exact:true}).click();
    await page.waitForFunction(()=>typeof startReady!=="undefined"&&startReady);
    await page.evaluate(()=>{
      window.printFixture=id=>({data:{companyId:"bakheet",recordId:id,numberBranch:"الدورة",number:"101",
        contractType:"cash",standaloneBook:"4",buyer:"زبون اختباري"},version:1,
        settings:{fixed:{organizer:"منظّم تجريبي"},design:{fixture:"x".repeat(100000)}}});
      const jobs=["slow","lost","partial"].map(id=>({draft:printFixture(id),entry:{kind:"draft"},printRequest:crypto.randomUUID()}));
      ArchiveOutput.printJobs=jobs.slice();
      Services.printCandidate={archiveJobs:jobs};Services.afterPrint();
    });
    await page.locator("#confirmPrinted").click();
    const wait=page.locator(".operation-wait:modal");
    await wait.getByText(/ما زلنا ننتظر تأكيد الأرشفة.*1 من 3/).waitFor({timeout:17000});
    assert.equal(await wait.locator("button").count(),0);
    const feedback=page.locator("#feedbackDialog:modal");
    await feedback.getByText(/الخدمة غير متاحة/).waitFor({timeout:40000});
    assert.deepEqual(calls.map(x=>x.record),["slow","lost","lost","partial"]);
    assert.equal(renewals,1);
    assert.deepEqual(calls[1],calls[2]);assert.equal(calls[1].layoutFrom,revisions.slow);
    assert(!calls[1].config.design);assert(!calls[0].confirmedPrint&&calls[0].printRequest);
    await feedback.getByRole("button",{name:"إعادة المحاولة"}).click();
    await page.locator("#printResultDialog").waitFor({state:"hidden",timeout:7000});
    assert.deepEqual(calls[3],calls[4]);assert.equal(calls.length,5);
    console.log("PASS 32-second reply, progress without JSON, dropped response, partial batch restart, no duplicate book or form");
    // Simulate the in-memory cache being lost on reload. Verify the server
    // can decline the reused pointer and receive a full layout instead.
    const send=id=>page.evaluate(async id=>{
      const {data,settings}=printFixture(id);
      Cloud.issuedLayout=null;
      return Cloud.issue(data,[],null,{confirmedPrint:true,printRequest:crypto.randomUUID(),settings});
    },id);
    await send("fallback");
    const [fast,full]=attempts("fallback");
    assert.equal(fast.layoutFrom,revisions.partial);assert(!fast.config.design);
    assert.equal(full.printRequest,fast.printRequest);assert.equal(full.config.design.fixture.length,100000);
    await assert.rejects(send("denied"));assert.equal(attempts("denied").length,1);
    await assert.rejects(send("incomplete"),/تأكيد حفظ المستند/);
    assert.deepEqual(errors,[]);
    console.log("PASS reusable layout after memory reset, full resend only when required, no retry on denial");
  }finally{await browser.close();web.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
