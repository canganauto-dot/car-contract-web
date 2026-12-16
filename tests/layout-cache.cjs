// Exercise the deployed or local assets with a simulated staff API. No API
// requests leave the browser, even in --live mode.
const assert=require("node:assert/strict"),{chromium}=require("playwright");
const {randomUUID,createHash}=require("node:crypto"),fs=require("node:fs");
const serve=require("./server.cjs");
(async()=>{
  const live=process.argv.includes("--live");
  const web=live?null:await serve(process.env.CONTRACT_TEST_BUILD||"dist",{staticHost:true});
  const base=web?.url||"https://canganauto-dot.github.io/car-contract-web/";
  const api="https://qckqgpfwvnzfkkuwgnxh.supabase.co/functions/v1/contract-access";
  const browser=await chromium.launch({channel:process.env.TEST_BROWSER_CHANNEL||"msedge"});
  try{
    const ctx=await browser.newContext({serviceWorkers:"block"});
    const account={userId:"fixture",name:"Test",formsWorkspace:true,documentPages:true,
      companies:[{id:"bakheet",name:"Test",role:"administrator",department:"contracts",branches:[{id:"b",name:"الدورة"}]}]};
    const catalog="contract:template-catalog",cash="contract:cash";
    const versions={[catalog]:randomUUID(),[cash]:randomUUID()};
    let revision=randomUUID(),page,deny=false;
    const issues=[],downloads=[],errors=[];
    await ctx.addInitScript(()=>sessionStorage.setItem("contract-auth",JSON.stringify({
      userId:"fixture",access_token:"fixture",refresh_token:"fixture",expires_at:Date.now()/1000+3600
    })));
    await ctx.route("**/*",async route=>{
      const req=route.request();
      if(req.url().startsWith(base)&&req.method()==="GET")return route.continue();
      if(req.url()!==api||req.method()!=="POST")return route.abort();
      const p=req.postDataJSON();
      if(p.action==="layouts"){
        if(deny)return route.fulfill({status:403,json:{error:"denied"}});
        const layouts={};
        for(const [scope,id] of Object.entries(versions)){
          if(p.layoutVersions?.[scope]===id)continue;
          layouts[scope]={baseHash:await page.evaluate(s=>PagesTemplates.baseHash(s),scope),
            layout:scope===catalog?{retiredTemplates:[],pages:[]}:{pages:[],marker:id,fixture:"x".repeat(480000)}};
        }
        downloads.push(Object.keys(layouts));
        return route.fulfill({json:{versions,layouts,revision}});
      }
      if(p.action==="issue"){
        const revision=randomUUID();
        issues.push({revision,source:p.designVersion,bytes:req.postDataBuffer().length,writer:p.config.fixed.organizer,full:!!p.config.design});
        return route.fulfill({json:{revision,version:1,layoutShared:true,formPublished:true}});
      }
      const answers={session:account,layout_revision:revision,template_catalog:[],paper_fields:{},agent_directory:[],alerts:[],
        form_sellers:[],document_page:{rows:[],more:false,scope:"test"},forms_list:[],diagnostic_report:true};
      return route.fulfill({json:answers[p.action]??[]});
    });
    async function open(){
      await page?.close();
      page=await ctx.newPage();
      page.on("pageerror",e=>errors.push(e.message));
      const entry=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith("/assets/js/hosted-entry.js"));
      await page.goto(base+"?verify-layout-cache="+Date.now(),{waitUntil:"domcontentloaded"});
      if(live){
        const hash=bytes=>createHash("sha256").update(bytes).digest("hex");
        assert.equal(hash(await (await entry).body()),hash(fs.readFileSync("dist/assets/js/hosted-entry.js")));
      }
      await page.waitForFunction(()=>typeof startReady!=="undefined"&&startReady&&SalesForms.listing&&!SharedDefaults.initialHost);
      assert.equal(await page.evaluate(()=>SharedDefaults.unavailable),false);
      assert.equal(await page.evaluate(s=>PagesTemplates.latest.layouts[s]?.layout.marker,cash),versions[cash]);
    }
    const issue=writer=>page.evaluate(writer=>Cloud.issue({companyId:"bakheet",numberBranch:"الدورة",
      recordId:crypto.randomUUID(),contractType:"cash",buyer:"Fixture",total:"500"},[],null,
      {confirmedPrint:true,printRequest:crypto.randomUUID(),settings:{sharedRevision:cfg.sharedRevision,fixed:{organizer:writer},design:{artwork:"x".repeat(3700000)}}}),writer);
    await open();await issue("first");
    await open();await issue("second");
    assert(issues.every(i=>!i.full&&i.bytes<1000&&i.source.endsWith(":"+revision)));
    assert.equal(issues[1].source,issues[0].source);
    assert.equal(issues[1].writer,"second");
    versions[cash]=randomUUID();revision=randomUUID();await open();
    delete versions[cash];revision=randomUUID();await open();
    assert.deepEqual(downloads,[[catalog,cash],[],[cash],[]]);
    await page.evaluate(()=>putDB(PagesTemplates.cacheKey,{json:"{}",hash:"corrupt"}));
    await open();assert.deepEqual(downloads.at(-1),[catalog]);
    deny=true;
    await assert.rejects(page.evaluate(()=>PagesTemplates.read()),/لا تملك صلاحية/);
    assert.deepEqual(errors,[]);
    console.log("PASS",base,"new tab issue bytes",issues.map(i=>i.bytes),"templates downloaded",downloads.map(d=>d.length),"corrupt cache and denied access");
  }finally{await browser.close();web?.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
