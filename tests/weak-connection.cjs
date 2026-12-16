// Exercise the real hosted build and service worker. Only the staff API is a fixture.
const assert=require("node:assert/strict"),http=require("node:http"),path=require("node:path");
const {gzipSync}=require("node:zlib"),{chromium}=require("playwright"),serve=require("./server.cjs");
const QRCode=require("../vendor/qrcode-generator.js");
const gate=()=>{let open;const wait=new Promise(resolve=>{open=resolve;});return {wait,open};};

(async()=>{
  const upstream=await serve(path.resolve(process.env.CONTRACT_TEST_BUILD||"dist"),{staticHost:true});
  const scripts=gate(),layouts=gate(),navigation=gate();
  const calls=[],assets=[],errors=[],issues=[];
  let forgetLayout=false;
  let holdNavigation=false,navigationHeld=false,sessionStatus=200,failEngine=false,dropFirstTheme=true;
  const account={userId:"dummy",name:"موظف الاختبار",formsWorkspace:true,documentPages:true,
    companies:[{id:"bakheet",name:"شركة تجريبية",role:"administrator",department:"contracts",branches:[{id:"b",name:"الدورة"}]}]};
  const host=http.createServer(async(req,res)=>{
    try{
      const loc=new URL(req.url,"http://localhost");
      if(loc.pathname==="/staff"){
        const chunks=[];for await(const chunk of req)chunks.push(chunk);
        const p=JSON.parse(Buffer.concat(chunks));calls.push(p.action);
        const send=(status,data)=>res.writeHead(status,{"Content-Type":"application/json","Cache-Control":"no-store"}).end(JSON.stringify(data));
        if(p.action==="session"&&sessionStatus!==200)return send(sessionStatus,{});
        if(p.action==="issue"){
          issues.push({source:p.layoutFrom,bytes:Buffer.byteLength(JSON.stringify(p)),organizer:p.config.fixed.organizer,
            design:!!p.config.design,request:p.printRequest});
          if(forgetLayout&&p.layoutFrom){forgetLayout=false;return send(200,{needsLayout:true});}
          return send(200,{revision:require("node:crypto").randomUUID(),layoutShared:true});
        }
        if(p.action==="layouts")await layouts.wait;
        const answers={login:{account,access_token:"fixture",refresh_token:"fixture",expires_at:Date.now()/1000+3600},
          session:account,layouts:{revision:"1",layouts:{}},layout_revision:"1",agent_directory:[],form_sellers:[],alerts:[],
          document_page:{rows:[],more:false,scope:"test"},forms_list:[],draft:{version:1},number:{number:"1"},diagnostic_report:true,
          qr_read:{approved:true,fields:[{key:"buyer",label:"المشتري",value:"عميل الفحص"}]}};
        return Object.hasOwn(answers,p.action)?send(200,answers[p.action]):send(400,{});
      }
      const entry=["/","/index.html"].includes(loc.pathname),style=loc.pathname.startsWith("/assets/css/");
      assets.push(loc.pathname);
      if(entry&&holdNavigation){navigationHeld=true;await navigation.wait;}
      if(style||["/assets/js/workspace.js","/assets/js/hosted-entry.js"].includes(loc.pathname))await scripts.wait;
      if(loc.pathname.endsWith("/theme.css")&&dropFirstTheme){
        dropFirstTheme=false;return res.writeHead(503,{"Cache-Control":"no-store"}).end();
      }
      if(failEngine&&loc.pathname.endsWith(".wasm"))return res.writeHead(503,{"Cache-Control":"no-store"}).end();
      const from=await fetch(new URL(loc.pathname+loc.search,upstream.url));
      let body=Buffer.from(await from.arrayBuffer());
      if(entry)body=Buffer.from(body.toString().replace(/(<meta name="contract-cloud" content=")[^"]+/, '$1/staff'));
      const headers={"Content-Type":from.headers.get("content-type")||"text/plain",
        "Cache-Control":entry?"no-cache":"public, max-age=600"};
      if(body.length>1024){body=gzipSync(body);headers["Content-Encoding"]="gzip";}
      res.writeHead(from.status,headers).end(body);
    }catch(error){res.destroy(error);}
  });
  await new Promise(resolve=>host.listen(0,"127.0.0.1",resolve));
  const url="http://127.0.0.1:"+host.address().port+"/";
  const browser=await chromium.launch({channel:process.env.TEST_BROWSER_CHANNEL,
    args:["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost"]});
  try{
    const ctx=await browser.newContext({viewport:{width:390,height:844}});
    const page=await ctx.newPage();page.setDefaultTimeout(15000);page.on("pageerror",e=>errors.push(e.message));
    const cdp=await ctx.newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions",{offline:false,latency:350,downloadThroughput:50*1024,uploadThroughput:16*1024});
    await page.goto(url,{waitUntil:"commit"});
    const login=page.locator("#startupThread form");
    await login.locator("[name=username]").fill("dummy");
    await login.locator("[name=password]").fill("fixture");
    await login.locator("[name=remember]").check();
    await login.getByRole("button",{name:"تسجيل الدخول",exact:true}).click();
    assert.equal(await login.getAttribute("data-pending"),"login");
    assert.deepEqual(calls,[]);
    scripts.open();
    const ready=()=>page.waitForFunction(()=>typeof startReady!=="undefined"&&startReady&&SalesForms.listing,null,{timeout:60000});
    await ready();
    assert.equal(calls.filter(x=>x==="login").length,1);
    assert.equal(assets.filter(x=>x.endsWith(".wasm")).length,0);
    assert.equal(assets.filter(x=>x.endsWith("/seed.js")).length,1);
    assert.equal(assets.filter(x=>x.endsWith("/theme.css")).length,2);
    assert(await page.evaluate(()=>document.getElementById("workspaceTheme").sheet.cssRules.length>0));
    assert.equal(await page.locator("script[defer][src]").count(),6);
    console.log("PASS cold sign-in accepts input before scripts and styles; archive opens on throttled 400 Kbit/s with templates held and no renderer");
    layouts.open();
    await page.waitForFunction(()=>!SharedDefaults.initialHost);
    await cdp.send("Network.emulateNetworkConditions",{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1});
    await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
    const issue=(name,branch="الدورة",layout=1)=>page.evaluate(({name,branch,layout})=>{
      const settings={fixed:{organizer:name},design:{layout,artwork:"a".repeat(3700000)}};
      return Cloud.issue({companyId:"bakheet",numberBranch:branch,recordId:name,contractType:"cash"},[],null,
        {settings,confirmedPrint:true,printRequest:crypto.randomUUID()});
    },{name,branch,layout});
    const first=await issue("first");
    holdNavigation=true;sessionStatus=503;
    await page.reload({waitUntil:"commit",timeout:12000});
    assert(navigationHeld,"the server received the stalled navigation");
    await page.getByRole("button",{name:"إعادة الاتصال"}).waitFor();
    assert.equal(await page.locator("#salesWorkspace").count(),0);
    assert.equal(await page.locator("#startupThread [name=password]").count(),0);
    const viewCount=assets.filter(x=>x==="/").length;
    sessionStatus=200;holdNavigation=false;navigation.open();
    await page.getByRole("button",{name:"إعادة الاتصال"}).click();
    await ready();
    assert.equal(assets.filter(x=>x==="/").length,viewCount);
    assert.equal(calls.filter(x=>x==="login").length,1);
    console.log("PASS warm shell opens during a stalled navigation; saved session retries in place and private register waits for verification");
    await issue("second");
    console.log("Print upload bytes before and after reload",issues[0].bytes,issues[1].bytes);
    assert.equal(issues[1].source,first.revision);
    assert(issues[0].design&&issues[0].bytes>3700000&&!issues[1].design&&issues[1].bytes<1000);
    assert.equal(issues[1].organizer,"second");
    const saved=await page.evaluate(()=>JSON.parse(sessionStorage.getItem("contract-print-layout")));
    assert.deepEqual(Object.keys(saved).sort(),["revision","signature"]);
    assert.match(saved.signature,/^[a-f0-9]{64}$/);
    forgetLayout=true;
    await issue("retry");
    assert(issues[2].source&&!issues[2].design&&issues[3].design&&!issues[3].source);
    assert.equal(issues[2].request,issues[3].request);
    await issue("other","النجف");
    await issue("changed","النجف",2);
    assert(issues[4].design&&issues[5].design);
    console.log("PASS scoped layout reuse after reload, stale reference fallback and changed print settings");
    failEngine=true;
    const failed=await page.evaluate(async()=>{try{await Services.createContract(4);return "";}catch(e){return e.diagnostic;}});
    assert.equal(failed,"server");assert(!calls.includes("number"));
    failEngine=false;
    await page.evaluate(()=>Services.createContract(4));
    assert(await page.locator("#pages .document-ink").count()>0);
    assert.equal(assets.filter(x=>x.endsWith(".wasm")).length,2);
    assert.deepEqual(errors,[]);
    console.log("PASS document download can fail and retry without reloading or reserving an extra number; restored renderer paints the letter");
    sessionStatus=401;
    await page.reload({waitUntil:"commit"});
    await login.locator("[name=username]").waitFor();
    assert.equal(await page.evaluate(()=>localStorage.getItem("contract-auth")),null);
    assert.equal(await page.evaluate(()=>sessionStorage.getItem("contract-print-layout")),null);
    assert.equal(await page.locator("#salesWorkspace").count(),0);
    const cached=await page.evaluate(async()=>{
      const cache=(await caches.keys()).find(name=>name.startsWith("contracts-shell:"));
      return (await (await caches.open(cache)).keys()).map(req=>new URL(req.url).pathname);
    });
    assert.deepEqual(cached,["/index.html"]);
    console.log("PASS a revoked session returns to sign-in; only the public HTML is in service-worker storage");

    sessionStatus=200;account.companies[0].role="employee";account.companies[0].department="agent";
    const agentContext=await browser.newContext({viewport:{width:360,height:720},serviceWorkers:"block"});
    try{
      await agentContext.addInitScript(()=>{
        navigator.mediaDevices.getUserMedia=async()=>{
          window.captureRequested=true;
          throw new DOMException("Permission denied","NotAllowedError");
        };
      });
      const agent=await agentContext.newPage(),requests=[],start=calls.length;
      agent.on("request",req=>requests.push(new URL(req.url()).pathname));
      const agentNetwork=await agentContext.newCDPSession(agent);
      await agentNetwork.send("Network.enable");
      await agentNetwork.send("Network.emulateNetworkConditions",{offline:false,latency:350,downloadThroughput:20*1024,uploadThroughput:8*1024});
      await agent.goto(url,{waitUntil:"commit"});
      const signIn=agent.locator("#startupThread form");
      await signIn.locator("[name=username]").fill("agent");
      await signIn.locator("[name=password]").fill("fixture");
      await signIn.getByRole("button",{name:"تسجيل الدخول",exact:true}).click();
      await agent.locator(".agent-scan .qr-view").waitFor();
      await agent.waitForFunction(()=>window.captureRequested);
      assert.equal(await agent.locator(".qr-pick").isVisible(),true);
      assert.equal(await agent.getByRole("link",{name:"الأرشيف",exact:true}).getAttribute("href"),"?agent-archive=1");
      assert(!requests.some(p=>/\/(?:assets\/(?!js\/hosted-entry)|seed\.js$|workspace\.js$)/.test(p)),requests.join(", "));
      assert.deepEqual(calls.slice(start),["login"]);
      const qr=QRCode(0,"M");qr.addData("7268d5c9-83a2-4f86-b551-997981474510");qr.make();
      const image=Buffer.from(qr.createDataURL(8).split(",")[1],"base64");
      await agent.locator('.qr-view input[type="file"]').setInputFiles({name:"proof.gif",mimeType:"image/gif",buffer:image});
      await agent.getByRole("heading",{name:"معتمد",exact:true}).waitFor();
      assert.equal(await agent.getByText("عميل الفحص",{exact:true}).isVisible(),true);
      assert.deepEqual(calls.slice(start),["login","qr_read"]);
      console.log("PASS agent starts the camera and verifies a QR image over a slow connection without loading workspace assets or archive data");
    }finally{await agentContext.close();}

  }finally{
    scripts.open();layouts.open();navigation.open();
    await browser.close();host.closeAllConnections();await new Promise(resolve=>host.close(resolve));await upstream.close();
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
