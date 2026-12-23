const assert=require("node:assert/strict");
const path=require("node:path");
const {chromium}=require("playwright");
const serve=require("./server.cjs");

(async()=>{
  const server=await serve(process.env.CONTRACT_TEST_BUILD||path.resolve(__dirname,"../dist"),{staticHost:true});
  // Playwright's shell-only executable denies notification permission in the
  // service worker even after the page grants it. Use the full browser.
  const browser=await chromium.launch({channel:process.env.TEST_BROWSER_CHANNEL||"chromium"});
  try{
    const page=await browser.newPage(),context=page.context(),session=await context.newCDPSession(page);
    await context.grantPermissions(["notifications"],{origin:server.url});
    let registration;
    session.on("ServiceWorker.workerRegistrationUpdated",event=>{
      registration=event.registrations.find(r=>r.scopeURL===server.url&&!r.isDeleted)?.registrationId||registration;
    });
    await session.send("ServiceWorker.enable");
    await page.route("**/inbox-check.html",r=>r.fulfill({contentType:"text/html; charset=utf-8",body:"<meta charset=utf-8><title>Device check</title>"}));
    await page.goto(server.url+"inbox-check.html");
    await page.addScriptTag({url:server.url+"assets/js/form-inbox.js"});
    await page.evaluate(async()=>{
      await navigator.serviceWorker.register("./sw.js");await navigator.serviceWorker.ready;
      FormInbox.device=async()=>({endpoint:"fixture"});
      window.Cloud={call:async(action,p)=>{if(action!=="push_test")throw Error(action);window.receipt=p.receipt;}};
    });
    const worker=context.serviceWorkers().find(w=>new URL(w.url()).pathname.endsWith("/sw.js"));
    assert.equal(await worker.evaluate(()=>self.Notification.permission),"granted","Worker needs local notification permission");
    async function start(){
      await page.evaluate(()=>{window.receipt="";window.confirmed=null;FormInbox.confirmDevice().then(()=>window.confirmed=true,e=>window.confirmed=e.message);});
      await page.waitForFunction(()=>!!window.receipt);
    }
    async function deliver(receipt){
      assert(registration);
      await session.send("ServiceWorker.deliverPushMessage",{origin:new URL(server.url).origin,registrationId:registration,data:JSON.stringify({kind:"test",receipt})});
    }
    await start();
    assert.equal(await page.evaluate(()=>window.confirmed),null);
    await deliver("another-tab");await page.waitForFunction(async()=>(await (await navigator.serviceWorker.ready).getNotifications({tag:"form-device-another-tab"})).length>0);
    assert.equal(await page.evaluate(()=>window.confirmed),null);
    await deliver(await page.evaluate(()=>window.receipt));await page.waitForFunction(()=>window.confirmed===true);
    await page.evaluate(()=>{const timeout=window.setTimeout;window.setTimeout=(fn,ms,...args)=>timeout(fn,ms===20000?200:ms,...args);});
    await start();await page.waitForFunction(()=>typeof window.confirmed==="string");
    assert.match(await page.evaluate(()=>window.confirmed),/لم يصل/);
    console.log("PASS device confirmation requires its own displayed push, provider acceptance alone times out");
    // The OS can dismiss a notification before the page asks for it. Record the
    // options in the worker, only after the browser has accepted the display.
    await worker.evaluate(()=>{
      const show=self.registration.showNotification.bind(self.registration);
      self.displayed=new Map();
      self.registration.showNotification=async(title,options)=>{
        await show(title,options);
        self.displayed.set(options.tag,{body:options.body,icon:options.icon});
      };
    });
    for(const [kind,id,label] of [["published",81,"تم نشر فورمة"],["updated",82,"تم تعديل الفورمة"]]){
      const payload={kind,id,details:{publisher:"موظف تجريبي",branch:"الدورة",vin:"not-on-lockscreen",price:"440000"}};
      await session.send("ServiceWorker.deliverPushMessage",{origin:new URL(server.url).origin,registrationId:registration,data:JSON.stringify(payload)});
      const tag="form-alert-"+id;
      const notice=await worker.evaluate(async tag=>{
        for(let i=0;i<100;i++){
          if(self.displayed.has(tag))return self.displayed.get(tag);
          await new Promise(resolve=>setTimeout(resolve,50));
        }
        throw Error("Missing notification "+tag);
      },tag);
      assert.equal(notice.body,label+" · موظف تجريبي · الدورة");
      assert.match(notice.icon,/icon-192\.png\?v=[a-f0-9]{12}$/);
    }
    console.log("PASS new publication and correction have different device messages and a versioned application icon");
    await page.evaluate(async()=>{
      const reg=await navigator.serviceWorker.ready;
      reg.active.postMessage({type:"inbox-notification",id:83,kind:"published"});
      reg.active.postMessage({type:"app-inbox-fallback",id:84,kind:"published"});
    });
    const tags=await worker.evaluate(async()=>{
      for(let i=0;i<100&&!self.displayed.has("form-alert-84");i++)await new Promise(resolve=>setTimeout(resolve,40));
      return [...self.displayed.keys()];
    });
    assert.ok(!tags.includes("form-alert-83")&&tags.includes("form-alert-84"));
    console.log("PASS service worker ignores notifications from previously loaded browser tabs");
  }finally{await browser.close();await server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
