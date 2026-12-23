// Hosted sign-in only. Access requests and invalid logins stay in this test.
const {chromium,firefox}=require("playwright");
const assert=require("node:assert/strict");
const path=require("node:path");
const serve=require("./server.cjs");

async function check(browser,site,tag){
  const session=await browser.newContext({viewport:{width:1366,height:800},serviceWorkers:"block"});
  const operations=[],errors=[];
  let release;
  const hold=new Promise(resolve=>{release=resolve;});
  await session.route(/\/(?:functions\/v1|api)\/contract-access$/,async route=>{
    const req=route.request();
    if(req.method()==="OPTIONS")return route.fulfill({status:204,headers:{"access-control-allow-origin":new URL(site).origin,"access-control-allow-headers":"content-type"}});
    const p=req.postDataJSON();
    operations.push(p.action);
    if(p.action==="request_access")return route.fulfill({json:true});
    if(p.action==="login")await hold;
    return route.fulfill({status:401,json:{error:"تعذر تسجيل الدخول بالحساب التجريبي"}});
  });
  const page=await session.newPage();
  page.setDefaultTimeout(10000);
  page.on("pageerror",e=>errors.push(e.message));
  const form=page.locator("#startupThread form"),password=form.locator("[name=password]"),submit=form.locator("button[type=submit]");
  try{
    await page.goto(site,{waitUntil:"networkidle"});
    assert(await page.evaluate(async()=> (await document.fonts.load('600 16px "Cairo"', 'تسجيل الدخول')).some(face=>face.status==="loaded")));
    assert.match(await form.evaluate(f=>getComputedStyle(f).fontFamily),/Cairo/);
    for(const filename of ["login/uni-t.webp","login/uni-v.webp","desk/bakheet.png","desk/cairo.woff2"]){
      assert(await page.evaluate(name=>performance.getEntriesByType("resource")
        .some(item=>new URL(item.name).pathname.endsWith("/assets/"+name)&&item.decodedBodySize>0),filename),tag+" missing "+filename);
    }
    for(const [width,height] of [[1366,800],[1920,1080],[1024,768],[820,1180],[390,844],[360,740],[320,568],[844,390],[390,375]]){
      await page.setViewportSize({width,height});
      const sizes=await form.evaluate(f=>{
        const host=f.parentElement,items=[...f.querySelectorAll("input,button")].map(el=>el.getBoundingClientRect());
        return {overflow:host.scrollWidth-host.clientWidth,top:f.getBoundingClientRect().top+host.scrollTop,
          inside:items.every(el=>el.x>=0&&el.right<=innerWidth+1&&el.width>=16&&el.height>=16),
          separate:items[0].bottom<=items[1].top&&items[1].bottom<=items[3].top&&items[3].bottom<=items[4].top};
      });
      assert(sizes.top>=-1&&sizes.overflow<=1&&sizes.inside&&sizes.separate,tag+" "+width+" "+JSON.stringify(sizes));
      if(process.env.LOGIN_SCREENSHOTS&&[1366,390,820,1024,844,1920].includes(width)&&height>=390)
        await page.screenshot({path:path.join(process.env.LOGIN_SCREENSHOTS,tag+"-"+width+".png"),animations:"disabled"});
    }
    await page.setViewportSize({width:390,height:844});
    await form.locator("[name=username]").fill("tester");
    await password.fill("dummy123");
    await form.locator("[data-eye]").click();
    assert.equal(await password.getAttribute("type"),"text");
    assert.deepEqual(operations,[]);
    await form.locator("[data-request]").click();
    await form.locator("input[name=name]").fill("موظف تجريبي");
    await form.locator("input[name=username]").fill("test");
    await form.locator("input[name=phone]").fill("0770 123 4567");
    await form.getByRole("button",{name:"إرسال للمدير"}).click();
    await form.locator("output[data-state=success]").waitFor();
    assert.equal(await password.getAttribute("type"),"password");
    assert.equal(await password.inputValue(),"");
    await password.fill("dummy123");
    await form.locator("[data-eye]").click();
    await form.locator("[name=remember]").check();
    await submit.click();
    await form.locator("[aria-busy=true]").waitFor();
    assert(await submit.isDisabled());
    assert.equal(await password.getAttribute("type"),"password");
    release();
    await form.locator("output[data-state=error]:not(:empty)").waitFor();
    assert(await submit.isEnabled());
    assert.deepEqual(operations,["request_access","login"]);
    assert.equal(await page.evaluate(()=>localStorage.getItem("contract-auth")||sessionStorage.getItem("contract-auth")),null);
    assert.deepEqual(errors,[]);
    console.log("PASS",tag,"nine viewport sizes, font, account request, password visibility, failed sign-in, private storage");
  }finally{release();await session.close();}
}
(async()=>{
  const server=await serve(process.env.CONTRACT_TEST_BUILD||path.resolve("dist"),{staticHost:true});
  try{
    for(const [engine,opts,name] of [[chromium,{channel:process.env.TEST_BROWSER_CHANNEL||"msedge"},"edge"],[firefox,{},"firefox"]]){
      const browser=await engine.launch(opts);
      try{await check(browser,server.url,name);}finally{await browser.close();}
    }
  }finally{server.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
