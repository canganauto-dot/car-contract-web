// No private pages, API responses, credentials or PDFs are cached.
self.addEventListener("install",event=>event.waitUntil(self.skipWaiting()));
self.addEventListener("activate",event=>event.waitUntil(self.clients.claim()));
const displayedIds=new Set();
async function displayAlert(info){
  const id=Number(info.id);
  if(id&&displayedIds.has(id))return;
  if(id){if(displayedIds.size>=256)displayedIds.delete(displayedIds.values().next().value);displayedIds.add(id);}
  try{
  let body={test:"تم التحقق من وصول إشعارات منظومة العقود إلى هذا الجهاز",published:"نُشرت استمارة جديدة",approved:"تم اعتماد استمارة",rejected:"رُفضت استمارة"}[info.kind]||"لديك تحديث في سجل الاستمارات";
  const d=info.details;if(d){
    const date=d.created_at&&new Date(d.created_at),when=date&&Number.isFinite(+date)?date.toLocaleString("en-GB",{timeZone:"Asia/Baghdad",dateStyle:"short",timeStyle:"short"}):"";
    if(info.kind==="published"&&d.publisher)body="نشر "+d.publisher+" استمارة";
    else if(d.publisher)body+=" · "+d.publisher;
    body+=[d.branch,when].filter(Boolean).map(v=>" · "+v).join("")+"\n"+[[d.car,d.model].filter(Boolean).join(" "),d.vin&&"الشاصي "+d.vin,d.price&&"السعر "+d.price+" د.ع"].filter(Boolean).join(" · ");
  }
  const tag=info.kind==="test"&&info.receipt?"form-device-"+info.receipt:"form-alert-"+(info.id||"inbox");
  await self.registration.showNotification("منظومة العقود",{body,lang:"ar",dir:"rtl",icon:"./icon-192.png",tag});
  }catch(error){if(id)displayedIds.delete(id);throw error;}
}
self.addEventListener("message",event=>{
  if(event.data?.type==="inbox-notification"&&event.source?.url?.startsWith(self.registration.scope)&&Number(event.data.id)>0)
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
    for(const view of await self.clients.matchAll({type:"window",includeUncontrolled:true})){
      const url=new URL(view.url);if(url.origin===scope.origin&&url.pathname===scope.pathname){
        await view.focus();view.postMessage("open-inbox");return;
      }
    }
    await self.clients.openWindow(new URL("./?inbox=1",scope).href);
  })());
});

self.addEventListener("pushsubscriptionchange",event=>{
  event.waitUntil(self.clients.matchAll({type:"window",includeUncontrolled:true}).then(tabs=>tabs.forEach(tab=>tab.postMessage("renew-device"))));
});
