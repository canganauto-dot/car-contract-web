// Only the empty public entry page is stored. It contains no account or document data.
const shellPrefix="contracts-shell:"+self.registration.scope+":";
const shellCache=shellPrefix+"__CONTRACT_SHELL_RELEASE__";
const shellURL=new URL("index.html",self.registration.scope).href;
function isShell(response){
  return response?.ok && !response.redirected && response.headers.get("content-type")?.includes("text/html");
}
async function saveShell(response){
  if(isShell(response))await (await caches.open(shellCache)).put(shellURL,response);
}
self.addEventListener("install",event=>event.waitUntil((async()=>{
  // Pages redirects /index.html to the directory. Fetch the canonical URL and
  // keep the existing cache key so the first visit also primes the fallback.
  try{await saveShell(await fetch(self.registration.scope,{cache:"no-cache",credentials:"omit"}));}catch{}
  await self.skipWaiting();
})()));
self.addEventListener("activate",event=>event.waitUntil((async()=>{
  try{
    if(await caches.match(shellURL,{cacheName:shellCache})){
      for(const key of await caches.keys())if(key.startsWith(shellPrefix)&&key!==shellCache)await caches.delete(key);
    }
  }catch{}
  await self.clients.claim();
})()));

// Reuse the browser's HTTP cache only for the public release files. Every
// authenticated operation still goes to the server, including session checks.
const publicAsset=/^(?:reader\/(?:capture\.js|reader\.css)|assets\/(?:js\/(?:seed|contract-math|workspace-tools|app-state|workspace|hosted-entry)\.js|css\/(?:contract-font|theme)\.css|vendor\/canvaskit\.(?:js|wasm)))\?v=[a-f0-9]{12}$/;
self.addEventListener("fetch",event=>{
  const request=event.request,scope=self.registration.scope;
  if(request.method!=="GET" || !request.url.startsWith(scope) ||
     request.headers.has("authorization") || request.headers.has("range") ||
     request.cache==="no-store" || request.cache==="only-if-cached")return;
  const path=request.url.slice(scope.length);
  if(publicAsset.test(path)){
    event.respondWith(fetch(request,{cache:"force-cache"}));
  }else if(request.mode==="navigate" && (path===""||path==="index.html")){
    // Prefer an up-to-date shell. A repeat visitor can start from its cached
    // public HTML if the connection is stalled. Keep checking for updates.
    const live=fetch(request,{cache:"no-cache"});
    event.waitUntil(live.then(response=>saveShell(response.clone())).catch(()=>{}));
    event.respondWith((async()=>{
      let timer;
      try{
        const fresh=await Promise.race([live.catch(()=>null),new Promise(resolve=>{timer=setTimeout(()=>resolve(null),2500);})]);
        if(fresh && fresh.status<500)return fresh;
        const cached=await caches.match(shellURL,{cacheName:shellCache}).catch(()=>null);
        if(cached)return cached;
        return fresh||await live;
      }finally{clearTimeout(timer);}
    })());
  }
});
// Session-only logins stay in their original tab. Pass a private port to one matching workspace.
self.addEventListener("message",event=>{
  if(event.data?.type!=="offline-find-account"||!event.source?.url||!event.ports[0])return;
  const source=new URL(event.source.url),scope=new URL(self.registration.scope),port=event.ports[0];
  const isApp=url=>url.origin===scope.origin&&[scope.pathname,scope.pathname+"index.html"].includes(url.pathname);
  if(!isApp(source)||!source.searchParams.has("offline-upload"))return;
  event.waitUntil((async()=>{
    const clients=await self.clients.matchAll({type:"window",includeUncontrolled:true});
    const candidates=clients.filter(c=>{const url=new URL(c.url);return c.id!==event.source.id&&["top-level","auxiliary"].includes(c.frameType)&&isApp(url)&&!url.searchParams.has("offline-upload");});
    const offers=await Promise.all(candidates.map(c=>new Promise(resolve=>{
      const channel=new MessageChannel();
      const done=user=>{clearTimeout(timer);channel.port1.close();resolve(user?{c,user}:null);};
      const timer=setTimeout(()=>done(null),1200);
      channel.port1.onmessage=e=>done(e.data?.user);c.postMessage({type:"offline-account"},[channel.port2]);
    })));
    const available=offers.filter(Boolean);
    if(new Set(available.map(o=>o.user)).size===1){
      const {c,user}=available.find(o=>o.c.focused)||available[0];
      c.postMessage({type:"offline-connect",user},[port]);
    }else{port.postMessage({login:true});port.close();}
  })().catch(()=>{port.postMessage({login:true});port.close();}));
});
const displayedIds=new Set();
async function displayAlert(info){
  const id=Number(info.id);
  if(id&&displayedIds.has(id))return;
  if(id){if(displayedIds.size>=256)displayedIds.delete(displayedIds.values().next().value);displayedIds.add(id);}
  try{
  let body={account:"طلب تعديل حساب موظف بانتظار المراجعة",test:"تم التحقق من وصول إشعارات منظومة العقود إلى هذا الجهاز",published:"تم نشر فورمة",updated:"تم تعديل الفورمة",approved:"تم اعتماد استمارة",rejected:"رُفضت استمارة"}[info.kind]||"لديك تحديث في سجل الاستمارات";
  const d=info.details;if(d){
    if(d.publisher)body+=" · "+d.publisher;
    if(d.branch)body+=" · "+d.branch;
  }
  const tag=info.kind==="test"&&info.receipt?"form-device-"+info.receipt:"form-alert-"+(info.id||"inbox");
  await self.registration.showNotification("منظومة العقود",{body,lang:"ar",dir:"rtl",icon:"./icon-192.png",tag});
  }catch(error){if(id)displayedIds.delete(id);throw error;}
}
self.addEventListener("message",event=>{
  if(event.data?.type==="app-inbox-fallback"&&event.source?.url?.startsWith(self.registration.scope)&&Number(event.data.id)>0)
    event.waitUntil(displayAlert(event.data));
});
self.addEventListener("push",event=>{
  let info={};try{info=event.data?.json()||{};}catch{}
  event.waitUntil((async()=>{
    await displayAlert(info);
    const confirmation=info.kind==="test"&&typeof info.receipt==="string";
    for(const tab of await self.clients.matchAll({type:"window",includeUncontrolled:true})){
      if(tab.url.startsWith(self.registration.scope))tab.postMessage(confirmation?{type:"push-confirmed",receipt:info.receipt}:"refresh-inbox");
    }
  })());
});
self.addEventListener("notificationclick",event=>{
  event.notification.close();event.waitUntil((async()=>{
    const scope=new URL(self.registration.scope);
    const views=(await self.clients.matchAll({type:"window",includeUncontrolled:true})).filter(view=>{
      const url=new URL(view.url);
      return url.origin===scope.origin&&[scope.pathname,scope.pathname+"index.html"].includes(url.pathname);
    });
    const apps=await Promise.all(views.map(view=>new Promise(resolve=>{
      const channel=new MessageChannel();
      const finish=installed=>{clearTimeout(timer);channel.port1.close();resolve(installed?view:null);};
      const timer=setTimeout(()=>finish(false),500);
      channel.port1.onmessage=e=>finish(e.data===true);
      try{view.postMessage("installed-window",[channel.port2]);}catch{finish(false);}
    })));
    const app=apps.find(Boolean);
    if(app){await app.focus();app.postMessage("open-inbox");return;}
    await self.clients.openWindow(new URL("./?inbox=1",scope).href);
  })());
});

self.addEventListener("pushsubscriptionchange",event=>{
  event.waitUntil(self.clients.matchAll({type:"window",includeUncontrolled:true}).then(tabs=>tabs.forEach(tab=>tab.postMessage("renew-device"))));
});
