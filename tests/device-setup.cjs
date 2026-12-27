// Real hosted login and inbox. Intercept installation and push so no real device
// receives a notification and the test never needs a staff account.
const assert=require("node:assert/strict");
const {chromium}=require("playwright"),serve=require("./server.cjs");
(async()=>{
  const web=await serve(process.env.CONTRACT_TEST_BUILD||"dist",{staticHost:true});
  const browser=await chromium.launch(),errors=[];
  async function session({installed=false,role="sales",permission="default",preference,ios=false}={}){
    const page=await browser.newPage({viewport:ios?{width:320,height:580}:{width:1280,height:800},
      ...(ios?{userAgent:"Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile Safari"}:{})});
    page.setDefaultTimeout(8000);
    page.on("pageerror",e=>errors.push(e.message));
    const operations=[];
    const account={userId:role,name:"موظف تجريبي",formsWorkspace:true,companies:[{
      id:"bakheet",sharedBrand:true,name:"البخيت",department:role,role:"employee",
      branches:[{id:"b",name:"الدورة"}],branchRoles:{b:"employee"}
    }]};
    await page.route(/\/(?:functions\/v1|api)\/contract-access$/,async route=>{
      const p=route.request().postDataJSON();
      operations.push(p.action);
      if(p.action==="push_test")await page.evaluate(receipt=>{window.receipt=receipt;},p.receipt);
      const data={login:{sessionKey:"cookie."+"a".repeat(32),account,expires_at:Date.now()/1000+3600},session:account,
        alerts:[],forms_list:[],paper_fields:{},form_sellers:[],list:[],agent_directory:[],template_catalog:[],
        layouts:{revision:"0",layouts:{}},layout_revision:"0",push_key:{key:"YWJj"}};
      return route.fulfill({json:data[p.action]??true});
    });
    await page.addInitScript(({installed,permission,preference,role})=>{
      if(preference)localStorage.setItem("form-device-enabled:"+role,preference);
      Object.defineProperty(navigator,"standalone",{get:()=>installed||!!sessionStorage.getItem("standalone")});
      window.prompts=[];
      window.installEvent=outcome=>{
        const event=new Event("beforeinstallprompt",{cancelable:true});
        event.prompt=()=>{prompts.push("install");};
        event.userChoice=Promise.resolve({outcome});
        return !dispatchEvent(event);
      };
      Object.defineProperty(Notification,"permission",{get:()=>permission});
      Notification.requestPermission=async()=>{
        prompts.push("permission");
        permission=window.block?"denied":"granted";
        return permission;
      };
      const sub={getKey:()=>new Uint8Array(16),endpoint:"https://push.example.invalid/fixture"};
      const reg={pushManager:{getSubscription:async()=>null,subscribe:async()=>sub},
        getNotifications:async({tag})=>window.receipt&&tag==="form-device-"+window.receipt?[{}]:[]};
      navigator.serviceWorker.register=async()=>reg;
      Object.defineProperty(navigator.serviceWorker,"ready",{value:Promise.resolve(reg)});
    },{installed,permission,preference,role});
    const card=page.locator("#deviceSetup"),action=card.locator("[data-setup-action]");
    const ready=()=>page.waitForFunction(()=>typeof startReady!=="undefined"&&startReady);
    const login=async()=>{
      const auth=page.locator("#startupThread form");
      await auth.locator("[name=username]").fill(role);
      await auth.locator("[name=password]").fill("fixture");
      await auth.locator("[name=remember]").check();
      await auth.locator('[type="submit"]').click();
      await ready();
    };
    await page.goto(web.url);
    assert.equal(await card.count(),0);
    return {page,ready,login,card,action,operations};
  }
  try{
    {
      const {page,ready,login,card,action,operations}=await session();
      assert(await page.evaluate(()=>installEvent("accepted")));
      await login();
      await card.waitFor();
      assert.deepEqual(await page.evaluate(()=>prompts),[]);
      assert.equal(await action.innerText(),"تثبيت التطبيق");
      if(process.env.SETUP_SHOTS)await page.screenshot({path:"work/setup-browser.png",animations:"disabled"});
      await action.click();
      assert.deepEqual(await page.evaluate(()=>prompts),["install"]);
      await page.evaluate(()=>dispatchEvent(new Event("appinstalled")));
      assert.match(await card.innerText(),/تم تثبيت التطبيق/);
      await page.reload();await ready();
      assert.equal(await card.count(),0);
      assert(!operations.some(name=>name.startsWith("push_")));
      await page.evaluate(()=>{sessionStorage.clear();sessionStorage.setItem("standalone","1");});
      await page.reload();await ready();
      await card.waitFor();
      assert.equal(await action.innerText(),"تفعيل الإشعارات");
      assert.deepEqual(await page.evaluate(()=>prompts),[]);
      await action.click();
      await page.evaluate(()=>FormInbox.confirmDevice());
      await card.getByText("تم تفعيل الإشعارات").waitFor();
      assert.deepEqual(await page.evaluate(()=>prompts),["permission"]);
      assert.deepEqual(operations.filter(name=>name.startsWith("push_")),["push_key","push_subscribe","push_test"]);
      assert.equal(operations.filter(name=>name==="login").length,1);
      await page.reload();await ready();
      assert.equal(await card.count(),0);
      await page.close();
      console.log("PASS early install event, remembered standalone launch, explicit permission and confirmed delivery");
    }
    {
      const {page,login,card,action}=await session({ios:true});
      await login();await card.waitFor();
      if(process.env.SETUP_SHOTS)await page.screenshot({path:"work/setup-ios.png",animations:"disabled"});
      await action.click();
      assert.match(await card.innerText(),/مشاركة.*إضافة إلى الشاشة الرئيسية/);
      const box=await card.boundingBox();
      assert(box.x>=0&&box.x+box.width<=320&&box.y+box.height<=580);
      await page.keyboard.press("Escape");
      assert.equal(await card.count(),0);
      await page.evaluate(()=>{localStorage.removeItem("contract-auth");sessionStorage.clear();});
      await page.reload();await login();
      assert.equal(await card.count(),0);
      await page.close();
      console.log("PASS manual iPhone instructions, dismiss and second login");
    }
    {
      const {page,login,card,action,operations}=await session({installed:true,ios:true});
      await login();await card.waitFor();
      await page.evaluate(()=>{window.block=true;});
      if(process.env.SETUP_SHOTS)await page.screenshot({path:"work/setup-notify.png",animations:"disabled"});
      await action.click();
      await card.getByText("الإشعارات محظورة").waitFor();
      assert(!operations.some(name=>name.startsWith("push_")));
      await page.close();
      console.log("PASS permission denial never subscribes the device");
    }
    {
      const {page,login,card,action}=await session();
      await login();await card.waitFor();
      assert(await page.evaluate(()=>installEvent("dismissed")));
      assert.equal(await action.innerText(),"تثبيت التطبيق");
      await action.click();
      await card.waitFor({state:"detached"});
      await page.evaluate(()=>{DeviceSetup.offer();});
      assert.equal(await card.count(),0);
      await page.evaluate(()=>{Cloud.account.userId="another";DeviceSetup.start();});
      await card.waitFor();
      await card.locator("[data-setup-close]").click();
      assert.equal(await card.count(),0);
      await page.close();
      console.log("PASS late install event, native dismissal and independent accounts on a shared browser");
    }
    for(const options of [{role:"hr"},{permission:"denied"},{preference:"off"}]){
      const {page,login,card}=await session({installed:true,...options});
      await login();
      assert.equal(await card.count(),0);
      assert.deepEqual(await page.evaluate(()=>prompts),[]);
      await page.close();
    }
    console.log("PASS roles without inbox, disabled notifications and blocked permission do not prompt");
    assert.deepEqual(errors,[]);
  }finally{await browser.close();await web.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
