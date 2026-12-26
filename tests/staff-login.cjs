// Hosted sign-in only. Access requests and invalid logins stay in this test.
const {chromium,firefox}=require("playwright");
const assert=require("node:assert/strict");
const path=require("node:path");
const serve=require("./server.cjs");

async function check(browser,site,tag){
  const session=await browser.newContext({viewport:{width:1366,height:800},serviceWorkers:"block"});
  const operations=[],requests=[],errors=[];
  let release;
  const hold=new Promise(resolve=>{release=resolve;});
  await session.route(/\/(?:functions\/v1|api)\/contract-access$/,async route=>{
    const req=route.request();
    if(req.method()==="OPTIONS")return route.fulfill({status:204,headers:{"access-control-allow-origin":new URL(site).origin,"access-control-allow-headers":"content-type"}});
    const p=req.postDataJSON();
    operations.push(p.action);
    if(p.action==="request_access"){requests.push(p);return route.fulfill({json:true});}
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
    assert.equal(await form.locator("select").count(),0);
    const pasteOverflow=locator=>locator.evaluate(el=>{
      const data=new DataTransfer();data.setData("text/plain","Z".repeat(100000));
      const event=new Event("paste",{bubbles:true,cancelable:true});
      Object.defineProperty(event,"clipboardData",{value:data});
      return !el.dispatchEvent(event);
    });
    assert.equal(await form.locator("[name=username]").getAttribute("maxlength"),"40");
    assert.equal(await password.getAttribute("maxlength"),"128");
    assert(await pasteOverflow(password));
    assert.equal(await password.inputValue(),"");
    await form.locator("output").evaluate(el=>el.textContent="");
    await form.getByLabel("اسم المستخدم | Username",{exact:true}).waitFor();
    for(const filename of ["login/uni-t.webp","login/uni-t-cabin.webp","login/uni-t-rear.webp","desk/bakheet.png","desk/cairo.woff2"]){
      assert(await page.evaluate(name=>performance.getEntriesByType("resource")
        .some(item=>new URL(item.name).pathname.endsWith("/assets/"+name)&&item.decodedBodySize>0),filename),tag+" missing "+filename);
    }
    const photos=page.locator(".login-gallery img");
    assert.equal(await photos.count(),3);
    await photos.evaluateAll(items=>Promise.all(items.map(img=>img.decode())));
    for(const [width,height] of [[1366,800],[1920,1080],[1024,768],[820,1180],[390,844],[360,740],[320,568],[844,390],[390,375]]){
      await page.setViewportSize({width,height});
      const sizes=await form.evaluate(f=>{
        const host=f.parentElement,items=[...f.querySelectorAll("input,button")].map(el=>el.getBoundingClientRect());
        return {overflow:host.scrollWidth-host.clientWidth,top:f.getBoundingClientRect().top+host.scrollTop,
          inside:items.every(el=>el.x>=0&&el.right<=innerWidth+1&&el.width>=16&&el.height>=16),
          separate:items[0].bottom<=items[1].top&&items[1].bottom<=items[3].top&&items[3].bottom<=items[4].top};
      });
      assert(sizes.top>=-1&&sizes.overflow<=1&&sizes.inside&&sizes.separate,tag+" "+width+" "+JSON.stringify(sizes));
      const gallery=page.locator(".login-gallery");
      const bounds=await gallery.boundingBox();
      if(height>=700){
        assert(bounds&&bounds.width<=560,tag+" gallery enlarged at "+width);
        if(width<=500)assert(bounds.height<=width*.4,tag+" oversized mobile gallery");
        const fits=await photos.evaluateAll(items=>items.every(img=>{
          const r=img.getBoundingClientRect();
          return r.width>0&&r.height>0&&r.width<=img.naturalWidth&&r.height<=img.naturalHeight&&
            Math.abs(r.width/r.height/(img.naturalWidth/img.naturalHeight)-1)<.08;
        }));
        assert(fits,tag+" excessive cropping at "+width);
      }
      if(height<400)assert.equal(bounds,null,tag+" landscape login must prioritize the form");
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
    const role=form.locator('[name=requestedRole]'),note=form.locator('[name=roleNote]');
    assert.equal(await note.isVisible(),false);
    assert.equal(await role.evaluate(el=>el.validity.valueMissing),true);
    await role.selectOption("other");
    assert(await pasteOverflow(note));
    assert.equal(await note.inputValue(),"");
    await form.locator("output").evaluate(el=>el.textContent="");
    await note.fill("قسم التسليم");
    await note.waitFor();
    if(process.env.LOGIN_SCREENSHOTS)await page.screenshot({path:path.join(process.env.LOGIN_SCREENSHOTS,tag+"-request.png")});
    await role.selectOption("sales");
    assert.equal(await note.isVisible(),false);
    await form.getByRole("button",{name:"إرسال للمدير"}).click();
    await form.locator("output[data-state=success]").waitFor();
    assert.equal(requests[0].requestedRole,"sales");
    assert.equal(Object.hasOwn(requests[0],"roleNote"),false);
    assert.equal(Object.hasOwn(requests[0],"password"),false);
    assert.equal(await password.getAttribute("type"),"password");
    assert.equal(await password.inputValue(),"");
    await password.fill("dummy123");
    await form.locator("[data-eye]").click();
    await form.locator("[name=remember]").check();
    await submit.click();
    await form.locator("[aria-busy=true]").waitFor();
    assert(await submit.locator(".wait-bar").isVisible());
    assert.equal(await submit.locator(".wait-bar").evaluate(el=>getComputedStyle(el,"::before").animationName),"motion-flow");
    assert(await submit.isDisabled());
    assert.equal(await password.getAttribute("type"),"password");
    release();
    await form.locator("output[data-state=error]:not(:empty)").waitFor();
    assert(await submit.isEnabled());
    assert.equal(await submit.locator(".wait-bar").count(),0);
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
      if(process.env.LOGIN_ENGINE&&process.env.LOGIN_ENGINE!==name)continue;
      const browser=await engine.launch(opts);
      try{await check(browser,server.url,name);}finally{await browser.close();}
    }
  }finally{server.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
