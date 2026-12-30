// Use the hosted UI against a local archive fixture. No camera or real account required.
const assert=require("node:assert/strict"),path=require("node:path");
const {chromium}=require("playwright"),serve=require("./server.cjs");

(async()=>{
  const server=await serve(process.env.CONTRACT_TEST_BUILD||path.resolve(__dirname,"../dist"),{staticHost:true});
  const browser=await chromium.launch(process.env.TEST_BROWSER_CHANNEL?{channel:process.env.TEST_BROWSER_CHANNEL}:{});
  try{
    const page=await browser.newPage({serviceWorkers:"block"}),calls=[],errors=[];
    page.setDefaultTimeout(10000);
    page.on("pageerror",error=>errors.push(error.message));
    const company="bakheet",branch="الدورة",changed=new Date().toISOString();
    const account={formsWorkspace:true,documentPages:true,userId:"staff",name:"منظّم العقد",
      companies:[{id:company,name:"شركة تجريبية",department:"contracts",role:"employee",
        branches:[{id:"b",name:branch}],branchRoles:{b:"employee"}}]};
    const latest={actor:"حسين حامد",at:"2026-11-12T22:15:00Z",approved:true};
    const prior={actor:"عباس محمد",at:"2026-11-12T14:10:00Z",approved:false};
    const data={companyId:company,numberBranch:branch,buyer:"زبون العقد",number:"124",vin:"CAR123456789",
      contractType:"cash",contractDate:changed.slice(0,10),pages:[1]};
    const contract={company,branch,changed,data,type:"printed",record:"contract",revision:"issued",signed:false,
      seller:"البائع",organizer:"منظّم العقد",last_scan:prior};
    const letter={...contract,record:"letter",data:{...data,buyer:"زبون الكتاب",standaloneBook:"12002",bookTitle:"تخويل قيادة"},last_scan:latest};
    const transfer={company,branch,record:"contract",id:"code",unit_id:"unit",title:"نقل ملكية",issued_at:changed,
      fields:[{key:"buyer",value:"زبون النقل"},{key:"number",value:"67"}],approved:true,last_scan:latest};
    const unscanned={...transfer,id:"other",unit_id:"unscanned",fields:[{key:"buyer",value:"بلا مسح"}],last_scan:undefined};
    const timeline=[{...latest,kind:"qr_read"},{...prior,kind:"qr_read_rejected"},{kind:"issued",actor:"منظّم العقد",at:changed}];
    const history=()=>calls.filter(p=>p.action==="ownership_scans"),cursor="9007199254740997";
    let retryOlder=true;
    // Keep the Cloudflare and legacy hosted builds on the same local fixture.
    await page.route(/\/(?:api|functions\/v1)\/contract-access(?:\?.*)?$/,async route=>{
      const p=route.request().postDataJSON();calls.push(p);
      const fixtures={
        login:{account,access_token:"dummy",refresh_token:"dummy",expires_at:Date.now()/1000+3600},
        session:account,layouts:{revision:"0",layouts:{}},layout_revision:"0",paper_fields:{},diagnostic_report:true,
        agent_directory:[],alerts:[],forms_list:[],form_sellers:[],ownership_list:[transfer,unscanned],
        document_page:{scope:"authorized",more:false,rows:p.collection==="letters"?[letter]:[contract]},
        ownership_scans:p.before?{rows:[prior],more:false,before:null}:{rows:[latest],more:true,before:cursor}
      };
      if(p.action==="ownership_scans"&&p.before&&retryOlder){
        retryOlder=false;return route.fulfill({status:503,json:{error:"تعذّر الاتصال بالخادم"}});
      }
      if(p.action==="read")return route.fulfill({json:{config:await page.evaluate(()=>cfg),history:[],timeline,signed:false}});
      if(!Object.hasOwn(fixtures,p.action))return route.fulfill({status:404,json:{error:"Unexpected "+p.action}});
      await route.fulfill({json:fixtures[p.action]});
    });
    await page.goto(server.url);
    await page.locator("[name=username]").fill("fixture");
    await page.locator("[name=password]").fill("dummy");
    await page.getByRole("button",{name:"تسجيل الدخول",exact:true}).click();
    const register=page.locator("#salesWorkspace"),viewer=page.locator("#archiveViewer");
    const row=buyer=>register.locator("tbody tr").filter({has:page.getByRole("button",{name:buyer,exact:true})});
    await row(data.buyer).waitFor();
    await serve.collection(page,"نقل ملكية");
    const scan=row("زبون النقل").getByRole("button",{name:/سجل مسح الباركود/});
    await scan.waitFor();
    assert.equal(history().length,0,"listing transfers must not fetch individual histories");
    assert.equal(await register.getByRole("columnheader",{name:"آخر مسح",exact:true}).count(),1);
    assert.equal(await row("زبون النقل").locator('[data-column=scan] bdi').textContent(),latest.actor);
    assert.doesNotMatch(await row("زبون النقل").locator('[data-column=seller]').innerText(),/حسين حامد/);
    assert.equal(await row("بلا مسح").locator('[data-column=scan]').innerText(),"—");
    assert.match(await scan.innerText(),/حسين حامد/);
    assert.equal(await scan.locator("time").innerText(),"13/11/2026, 01:15");
    assert.equal(await row("بلا مسح").locator(".register-scan").count(),0,"a different sheet must not inherit its parent contract’s scan");
    for(const width of [1280,1000,820,790,390,320]){
      await page.setViewportSize({width,height:760});
      if(width<=760)assert(await register.evaluate(el=>Math.abs(el.getBoundingClientRect().right-innerWidth)<1),
        "the mobile archive immediately reclaims the desktop sidebar at "+width);
      assert(await scan.evaluate(el=>{
        const box=el.getBoundingClientRect(),parent=el.closest("tr").getBoundingClientRect();
        const date=el.closest("tr").querySelector('[data-column=date]').getBoundingClientRect();
        const inside=box.left>=parent.left-1&&box.right<=parent.right+1&&box.height<54&&el.scrollWidth<=el.clientWidth+1;
        return inside && el.querySelector("span").scrollWidth<=el.querySelector("span").clientWidth+1 && box.width>0 && box.height>0 && (box.top>=date.bottom-1||box.left>=date.right-1);
      }),"scan metadata fits within a compact row at "+width);
    }
    await scan.click();
    const dialog=page.getByRole("dialog",{name:"سجل مسح الباركود"});
    await dialog.getByText(latest.actor,{exact:true}).waitFor();
    assert.deepEqual(history(),[{action:"ownership_scans",company,id:"unit"}]);
    assert.equal(calls.some(p=>p.action==="ownership_open"||p.action==="read"),false,"history must not open the document");
    assert(await viewer.isHidden());
    await dialog.getByRole("button",{name:"إظهار المزيد"}).click();
    await dialog.getByRole("button",{name:"إعادة المحاولة"}).click();
    await dialog.getByText(prior.actor,{exact:true}).waitFor();
    assert.deepEqual(history().map(p=>p.before),[undefined,cursor,cursor]);
    assert.deepEqual(await dialog.locator("li bdi").allTextContents(),[latest.actor,prior.actor]);
    assert.deepEqual(await dialog.locator("li .form-state").allTextContents(),["معتمد","غير معتمد"]);
    assert.equal(await dialog.getByRole("button",{name:"إظهار المزيد"}).count(),0);
    await dialog.getByRole("button",{name:"إغلاق"}).click();
    await page.setViewportSize({width:1280,height:760});
    await serve.collection(page,"كتب");
    await row("زبون الكتاب").locator(".register-scan").getByText(latest.actor).waitFor();
    await serve.collection(page,"عقود");
    await row(data.buyer).locator(".register-scan").getByText(prior.actor).waitFor();
    await row(data.buyer).locator(".archive-open").click();
    await viewer.getByRole("button",{name:"سجل المستند"}).click();
    const events=await viewer.locator("#archiveHistoryEntries li").allTextContents();
    assert.match(events[0],/مسح الباركود.*حسين حامد/);
    assert.match(events[1],/مسح باركود غير معتمد.*عباس محمد/);
    assert.match(events[2],/إصدار المستند.*منظّم العقد/);
    await viewer.locator("#viewClose").click();
    await serve.collection(page,"نقل ملكية");
    await scan.click();
    await dialog.getByText(latest.actor,{exact:true}).waitFor();
    await page.evaluate(()=>Cloud.clearRegisterAccess());
    await register.locator("dialog.ownership-scans").waitFor({state:"detached"});
    assert.equal(await register.getByText(latest.actor,{exact:true}).count(),0);
    assert.deepEqual(errors,[]);
    console.log("PASS staff archive scan names, Baghdad time, transfer history pagination and supported document timeline events");
  }finally{await browser.close();server.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
