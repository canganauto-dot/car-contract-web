// Two windows share the same origin, permission and subscription, as on Windows.
const assert=require("node:assert/strict");
const {chromium}=require("playwright");
const serve=require("./server.cjs");
(async()=>{
  const server=await serve(process.env.CONTRACT_TEST_BUILD||"dist",{staticHost:true});
  const browser=await chromium.launch({executablePath:process.env.TEST_BROWSER_PATH});
  try{
    const context=await browser.newContext();
    await context.route("**/app-check.html",r=>r.fulfill({contentType:"text/html; charset=utf-8",body:'<span data-alert-count></span>'}));
    const create=async installed=>{
      const p=await context.newPage();
      await p.goto(server.url+"app-check.html");
      await p.addScriptTag({url:server.url+"assets/js/form-inbox.js"});
      await p.evaluate(async installed=>{
        if(installed){
          const media=matchMedia.bind(window);
          window.matchMedia=query=>query.includes("display-mode: standalone")?{matches:true}:media(query);
        }
        Object.defineProperty(Notification,"permission",{get:()=>"granted"});
        window.calls=[];window.banners=[];window.items=[];
        const sub={endpoint:"fixture",getKey:()=>new Uint8Array(16),unsubscribe:()=>{throw Error("shared subscription removed");}};
        window.shared=sub;
        const reg={pushManager:{getSubscription:async()=>window.shared},active:{postMessage:msg=>banners.push(msg)}};
        window.contractWorker=Promise.resolve(reg);
        Object.defineProperty(navigator.serviceWorker,"ready",{value:window.contractWorker});
        window.Cloud={account:{userId:"staff",companies:[]},documentPages:true,watchRefresh(){},
          request:async action=>{if(action==="alerts")return items;throw Error(action);},
          call:async(action,p)=>{calls.push({action,p});return action==="push_key"?{key:"AQID"}:true;}};
        localStorage.setItem("form-device-owner","staff");
        localStorage.setItem(FormInbox.preference(),"on");
        await FormInbox.init({});
        await FormInbox.connecting;
        await FormInbox.refresh();
      },installed);
      return p;
    };
    const tab=await create(false),app=await create(true);
    assert.deepEqual(await tab.evaluate(()=>calls),[]);
    assert.equal(await app.evaluate(()=>calls.filter(c=>c.action==="push_subscribe"&&c.p.installedApp).length),1);
    await assert.rejects(tab.evaluate(()=>FormInbox.device()),/التطبيق المثبّت/);
    for(const p of [tab,app]){
      const result=await p.evaluate(async()=>{
        items=[{id:90,kind:"updated"}];await FormInbox.refresh();
        const badge=document.querySelector("[data-alert-count]").textContent.trim();
        const healthy=banners.length;
        FormInbox.deliveryError="offline";
        items.unshift({id:91,kind:"approved"});await FormInbox.refresh();
        const subscribed=banners.length;
        window.shared=null;
        items.unshift({id:92,kind:"approved"});await FormInbox.refresh();await FormInbox.refresh();
        return {badge,healthy,subscribed,events:banners.map(b=>[b.type,b.id])};
      });
      assert.deepEqual(result,{badge:"1",healthy:0,subscribed:0,events:p===tab?[]:[["app-inbox-fallback",92]]});
    }
    console.log("PASS Browser inbox stays active, only the installed app registers, fallback is limited to missing push subscriptions");
  }finally{await browser.close();await server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
