// Device delivery is optional. The account inbox remains authoritative.
const FormInbox={
  installed(){
    if(window.DeviceSetup)return DeviceSetup.installed();
    return navigator.standalone===true||matchMedia("(display-mode: standalone), (display-mode: window-controls-overlay)").matches;
  },
  names:{published:"تم نشر فورمة",updated:"تم تعديل الفورمة",approved:"اعتُمدت استمارة",rejected:"رُفضت استمارة"},
  async init(ui){
    this.ui=ui;
    if("serviceWorker" in navigator){
      this.registration=window.contractWorker||navigator.serviceWorker.register("./sw.js",{updateViaCache:"none"}).catch(()=>null);
      const prior=localStorage.getItem("form-device-owner");
      if(prior&&!localStorage.getItem(this.preference(prior)))localStorage.setItem(this.preference(prior),"on");
      if(prior&&prior!==Cloud.account.userId){const reg=await this.registration;const sub=await reg?.pushManager?.getSubscription();if(sub)await sub.unsubscribe();localStorage.removeItem("form-device-owner");}
      const renew=()=>{if(this.installed()&&window.Notification?.permission==="granted"&&localStorage.getItem(this.preference())==="on")
        this.device(false).catch(error=>{this.deliveryError=error.message;});};
      renew();
      window.addEventListener("online",renew);
      navigator.serviceWorker.addEventListener("message",e=>{
        if(e.data==="installed-window")e.ports[0]?.postMessage(this.installed());
        if(e.data==="renew-device")renew();
        if(e.data==="refresh-inbox")this.refresh().catch(()=>{});
        if(e.data==="open-inbox"&&this.installed())this.open().catch(e=>ui.status.textContent=e.message);
      });
    }
    const refresh=()=>{if(!document.hidden||this.deliveryError&&window.Notification?.permission==="granted")this.refresh().catch(()=>{});};
    if(Cloud.documentPages)Cloud.watchRefresh("inbox",refresh,()=>this.deliveryError&&window.Notification?.permission==="granted");
    else{document.addEventListener("visibilitychange",refresh);this.timer=setInterval(refresh,45000);}
    refresh();
    if(new URL(location.href).searchParams.has("inbox")){const url=new URL(location.href);url.searchParams.delete("inbox");history.replaceState(null,"",url);if(ui.bar?.isConnected)await this.open();else this.openWhenReady=true;}
  },
  button(ui){
    const btn=ui.tool("الإشعارات","bell",()=>this.open());btn.classList.add("inbox-toggle");btn.setAttribute("aria-expanded","false");btn.setAttribute("aria-controls","accountInbox");
    const badge=ui.el("span");badge.dataset.alertCount="";btn.append(badge);badge.textContent=this.badgeText();return btn;
  },
  badgeText(){const n=this.rows?.[0]?.unread_count??(this.rows||[]).filter(r=>!r.seen).length;const count=n+(this.accounts||[]).filter(q=>!q.seen).length;return count?" "+count:"";},
  updateBadge(){for(const badge of document.querySelectorAll("[data-alert-count]"))badge.textContent=this.badgeText();},
  clear(){
    this.close();this.rows=undefined;this.accounts=[];this.more=false;this.lastAlert=undefined;this.readThrough=0;this.delivered?.clear();
    this.epoch=(this.epoch||0)+1;this.pendingRefresh=null;this.seeing=null;this.updateBadge();
  },
  refresh(){
    if(!this.pendingRefresh){const epoch=this.epoch;
      this.pendingRefresh=this.readInbox().catch(error=>{
        if(epoch===this.epoch&&[401,403].includes(error.status))this.clear();
        throw error;
      }).finally(()=>{if(epoch===this.epoch)this.pendingRefresh=null;});}
    return this.pendingRefresh;
  },
  async readInbox(){
    const owner=Cloud.account.userId,epoch=this.epoch;
    const manager=Cloud.account.companies.some(c=>c.role==="administrator");
    const data=await Cloud.request("alerts",manager?{accounts:true}:{});
    if(Cloud.account?.userId!==owner||epoch!==this.epoch)return;
    const rows=Array.isArray(data)?data:data.items;
    this.accounts=manager?data.accounts||[]:[];
    const previous=this.lastAlert;
    const floor=Number(rows.at(-1)?.id),old=this.rows||[];
    const overlap=old.some(r=>Number(r.id)>=floor);
    const tail=rows.length===25&&overlap?old.filter(r=>Number(r.id)<floor):[];
    this.more=rows.length===25&&(!tail.length||this.more);
    for(const r of rows)if(Number(r.id)<=this.readThrough)r.seen=true;
    if(rows[0]&&Number(rows[0].id)<=this.readThrough)rows[0].unread_count=0;
    this.rows=rows.concat(tail);this.updateBadge();this.redraw?.();
    this.lastAlert=Math.max(previous||0,Number(rows[0]?.id)||0);
    if(previous!==undefined&&this.lastAlert>previous&&!Cloud.account.registerClock){
      this.ui?.registerCache?.clear("forms","home");
    }
    // Tabs and installed windows can share the same service worker. Only use
    // polling for device banners when the installed app could not subscribe.
    if(!this.installed()||!this.deliveryError||previous===undefined||
       window.Notification?.permission!=="granted"||localStorage.getItem(this.preference(owner))!=="on")return;
    const reg=await this.registration;
    if(await reg?.pushManager?.getSubscription()||Cloud.account?.userId!==owner||epoch!==this.epoch)return;
    for(const alert of rows.filter(r=>!r.seen&&Number(r.id)>previous).reverse()){
      if(!reg?.active||this.delivered?.has(alert.id))continue;
      this.delivered??=new Set();if(this.delivered.size>=100)this.delivered.delete(this.delivered.values().next().value);
      this.delivered.add(alert.id);
      reg.active.postMessage({type:"app-inbox-fallback",id:alert.id,kind:alert.kind,details:alert.details?{publisher:alert.details.publisher,branch:alert.branch}:null});
    }
  },
  preference(owner=Cloud.account.userId){return "form-device-enabled:"+owner;},
  device(prompt=true){
    if(this.connecting)return this.connecting;
    this.connecting=this.registerDevice(prompt).finally(()=>{this.connecting=null;});
    return this.connecting;
  },
  async registerDevice(prompt){
    if(!this.installed())throw Error("افتح التطبيق المثبّت لتفعيل إشعارات الجهاز.");
    if(!this.registration||!("Notification" in window))throw Error("إشعارات الجهاز غير متاحة هنا. على iPhone أضف الموقع إلى الشاشة الرئيسية وافتحه منها.");
    const permission=prompt&&Notification.permission==="default"?await Notification.requestPermission():Notification.permission;
    if(permission!=="granted")throw Error("يمكنك السماح بالإشعارات من إعدادات الموقع في المتصفح.");
    if(prompt)localStorage.setItem(this.preference(),"on");
    const {key}=await Cloud.call("push_key");
    if(!key)throw Error("إشعارات الحساب فعّالة. يحتاج الخادم إلى إعداد مفاتيح إشعارات الجهاز.");
    if(!await this.registration)throw Error("تعذّر تشغيل إشعارات الجهاز.");
    const reg=await navigator.serviceWorker.ready;
    if(!reg.pushManager)throw Error("هذا المتصفح لا يدعم إشعارات الجهاز. يمكنك متابعة التحديثات من الجرس داخل الموقع.");
    const bytes=Uint8Array.from(atob(key.replaceAll("-","+").replaceAll("_","/")),c=>c.charCodeAt(0));
    let sub=await reg.pushManager.getSubscription();
    const previousKey=sub?.options?.applicationServerKey;
    if(sub&&(localStorage.getItem("form-device-owner")!==Cloud.account.userId||previousKey&&(
      previousKey.byteLength!==bytes.length||!bytes.every((v,i)=>v===new Uint8Array(previousKey)[i])))){
      await Cloud.request("push_unsubscribe",{endpoint:sub.endpoint}).catch(()=>{});
      if(!await sub.unsubscribe())throw Error("تعذّر تجديد اشتراك الجهاز. أعد المحاولة.");
      sub=null;
    }
    if(!sub){
      try{sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:bytes});}
      catch(error){
        this.deliveryError="تعذّر تسجيل الجهاز لدى خدمة الإشعارات. افتح الموقع في نافذة عادية، واسمح بالإشعارات في المتصفح ونظام الجهاز. تبقى التحديثات متاحة أثناء فتح الموقع.";
        throw new Error(this.deliveryError,{cause:error});
      }}
    const encode=key=>btoa(String.fromCharCode(...new Uint8Array(sub.getKey(key)))).replace(/=/g,"").replace(/\+/g,"-").replace(/\//g,"_");
    await Cloud.call("push_subscribe",{installedApp:true,endpoint:sub.endpoint,p256dh:encode("p256dh"),auth:encode("auth")});
    localStorage.setItem("form-device-owner",Cloud.account.userId);
    localStorage.setItem(this.preference(),"on");this.deliveryError="";
    return sub;
  },
  confirmDevice(){
    // The setup card and the bell can both start a check. A slow push should
    // never cause a second subscription or two test messages.
    if(!this.confirming)this.confirming=this.verifyDevice().finally(()=>{this.confirming=null;});
    return this.confirming;
  },
  async verifyDevice(){
    const sub=await this.device();
    if(!sub)throw Error("تعذّر تسجيل اشتراك الجهاز.");
    const receipt=crypto.randomUUID(),worker=navigator.serviceWorker;
    const registration=await worker.ready;
    let receive,timer,poll;
    const arrived=new Promise(resolve=>{
      receive=e=>{if(e.source?.scriptURL===new URL("./sw.js",document.baseURI).href&&e.data?.type==="push-confirmed"&&e.data.receipt===receipt)resolve(true);};
      worker.addEventListener("message",receive);
      if(registration.getNotifications)poll=setInterval(async()=>{
        try{if((await registration.getNotifications({tag:"form-device-"+receipt})).length)resolve(true);}catch{}
      },1000);
      timer=setTimeout(()=>resolve(false),20000);
    });
    try{
      await Cloud.call("push_test",{installedApp:true,endpoint:sub.endpoint,receipt});
      if(!await arrived)throw Error("سُجّل الجهاز، لكن لم يصل تأكيد الاستلام. راجع إشعارات المتصفح والنظام، ثم أعد التفعيل.");
      this.deliveryError="";
    }catch(error){
      if(error.status===410){await this.detach().catch(()=>{});}
      this.deliveryError=error.message;throw error;
    }finally{clearTimeout(timer);clearInterval(poll);worker.removeEventListener("message",receive);}
  },
  async detach(disable=false){
    await this.connecting?.catch(()=>{});
    if(disable)localStorage.setItem(this.preference(),"off");
    if(!this.registration)return;
    const reg=await this.registration,sub=await reg?.pushManager?.getSubscription();
    if(sub){try{await Cloud.request("push_unsubscribe",{endpoint:sub.endpoint});}finally{await sub.unsubscribe();}}
    localStorage.removeItem("form-device-owner");
  },
  close(){this.dismiss?.();},
  async open(){
    if(this.dismiss){this.close();return;}
    const ui=this.ui;if(!ui)return;if(WorkspaceShell.menuNode)WorkspaceShell.menuNode.open=false;
    const bell=document.querySelector(".inbox-toggle"),box=ui.el("section");box.id="accountInbox";box.className="inbox-list";box.dir="rtl";
    box.setAttribute("aria-label","الإشعارات");box.setAttribute("popover","manual");
    const tools=ui.el("nav"),list=ui.el("div"),status=ui.el("output");status.setAttribute("role","status");
    const action=(title,fn)=>ui.button(title,async()=>{try{await fn();}catch(e){status.textContent=e.message;}});
    const on=action("تفعيل إشعارات الجهاز",async()=>{status.textContent="جارٍ التحقق من وصول الإشعار إلى هذا الجهاز…";await this.confirmDevice();syncTools();status.textContent="وصل إشعار التفعيل إلى هذا الجهاز.";});
    const off=action("إيقاف إشعارات الجهاز",async()=>{await this.detach(true);syncTools();status.textContent="أُوقفت إشعارات الجهاز.";});
    const syncTools=()=>{
      if(!this.installed()){
        tools.replaceChildren(ui.el("span","إشعارات الجهاز متاحة من التطبيق المثبّت فقط."));
        return;
      }
      let active=false;
      try{active=window.Notification?.permission==="granted"&&localStorage.getItem(this.preference())==="on"&&localStorage.getItem("form-device-owner")===Cloud.account.userId&&!this.deliveryError;}catch{}
      tools.replaceChildren(active?off:on);
    };
    syncTools();box.append(tools,status,list);document.body.append(box);
    const abort=new AbortController(),events={signal:abort.signal};
    const place=()=>{const r=bell?.getBoundingClientRect(),z=UIPreferences.zoom,w=Math.min(innerWidth-16,420*z),y=Math.min((r?.bottom||42)+6,innerHeight-80);
      Object.assign(box.style,{width:w/z+"px",left:Math.max(8,Math.min(r?.left||8,innerWidth-w-8))/z+"px",top:y/z+"px",maxHeight:(innerHeight-y-8)/z+"px"});};
    const dismiss=()=>{abort.abort();box.removeAttribute("id");WorkspaceChrome.dismiss(box);bell?.setAttribute("aria-expanded","false");if(this.dismiss===dismiss){this.dismiss=null;this.redraw=null;}};
    this.dismiss=dismiss;bell?.setAttribute("aria-expanded","true");place();
    if(typeof box.showPopover==="function"){box.showPopover();WorkspaceChrome.menu(box,bell);box.addEventListener("toggle",e=>{if(e.newState==="closed")dismiss();},events);}
    document.addEventListener("pointerdown",e=>{if(!box.contains(e.target)&&!bell?.contains(e.target))dismiss();},events);
    document.addEventListener("keydown",e=>{if(e.key==="Escape"){dismiss();bell?.focus();}},events);
    window.addEventListener("resize",place,events);window.addEventListener("scroll",place,{...events,capture:true});
    let limit=10;
    const clock=new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Baghdad",hour:"2-digit",minute:"2-digit"});
    const day=new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Baghdad"});
    const glyph={account:"M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21a8 7 0 0 1 16 0",published:"M12 5v14M5 12h14",approved:"M4 12l5 5L20 6",updated:"M4 20l1-5L16 4l4 4L9 19zM14 6l4 4",rejected:"M6 6l12 12M6 18L18 6"};
    const card=r=>{const d=r.details||{};
        const first=r.request?EmployeeAccount.title(r.request):this.names[r.kind]||"تحديث استمارة";
        const item=r.request?action("",()=>{dismiss();EmployeeAccount.review(r.request);}):r.form_id?action("",async()=>{
          const navigation=ui.navigationRequest;
          await ui.flush();if(navigation!==ui.navigationRequest||!await ui.allowFormExit()||navigation!==ui.navigationRequest)return;
          dismiss();ui.closeSettingsForNavigation();if(ui.panel.hidden)await ui.open("forms");await ui.view({id:r.form_id,company:r.company});}):ui.el("article");
        item.className="inbox-entry";item.dataset.event=r.kind;
        const icon=document.createElementNS("http://www.w3.org/2000/svg","svg"),path=document.createElementNS(icon.namespaceURI,"path");
        icon.setAttribute("viewBox","0 0 24 24");icon.setAttribute("aria-hidden","true");
        path.setAttribute("d",Object.hasOwn(glyph,r.kind)?glyph[r.kind]:glyph.published);
        path.setAttribute("fill","none");path.setAttribute("stroke","currentColor");path.setAttribute("stroke-width","2");path.setAttribute("stroke-linecap","round");icon.append(path);
        const heading=ui.el("div"),time=ui.el("time"),date=new Date(r.created_at);
        heading.append(ui.el("strong",first));
        const context=[d.publisher,r.branch,d.car].filter(Boolean).join(" · ");
        if(context)heading.append(ui.el("small",context));
        if(Number.isFinite(+date)){
          time.dateTime=date.toISOString();time.dir="ltr";time.title=ui.time(r.created_at);
          time.textContent=clock.format(date)+(day.format(date)===day.format(new Date())?"":"\n"+day.format(date).slice(0,5));
        }
        item.append(icon,heading,time);
        return item;
    };
    const more=action("إظهار المزيد",async()=>{
      const last=this.rows.at(-1)?.id;
      if(this.rows.length<limit+10&&this.more&&last!=null){
        const batch=await Cloud.request("alerts",{beforeId:last},true,abort.signal);
        if(!box.isConnected||last!==this.rows.at(-1)?.id)return;
        const ids=new Set(this.rows.map(r=>r.id));this.rows.push(...batch.filter(r=>!ids.has(r.id)));this.more=batch.length===25;
      }
      limit+=10;draw();
    });
    const empty=ui.el("p","لا توجد إشعارات بعد.");more.className='inbox-more';box.append(more);more.hidden=true;
    const cards=new Map();
    const draw=()=>{
      if(!box.isConnected||!this.rows)return;
      const pending=(this.accounts||[]).map(q=>({id:"account-"+q.id,kind:"account",created_at:q.created,request:q,details:{publisher:q.name}}));
      const shown=pending.concat(this.rows).slice(0,limit),ids=new Set(shown.map(r=>r.id));
      for(const [id,c] of cards)if(!ids.has(id)){c.node.remove();cards.delete(id);}
      if(!shown.length){list.replaceChildren(empty);}else{
        if(!cards.size)list.replaceChildren();
        shown.forEach((r,i)=>{
          const key=JSON.stringify([r.kind,r.details,r.branch,r.created_at,r.company,r.form_id]);let c=cards.get(r.id);
          if(c?.key!==key){c?.node.remove();c={key,node:card(r)};cards.set(r.id,c);}
          if(c.node!==list.children[i])list.insertBefore(c.node,list.children[i]||null);
        });
      }
      more.hidden=pending.length+this.rows.length<=limit&&!this.more;
    };
    const mark=async()=>{
      const pending=this.accounts||[];
      if(pending.some(q=>!q.seen)&&!this.markingAccounts){
        this.markingAccounts=true;
        try{
          await Cloud.request("account_seen",{through:pending[0].id});
          for(const q of pending)q.seen=true;
          this.updateBadge();
        }finally{this.markingAccounts=false;}
      }
      const through=this.rows?.[0]?.id;
      if(!through||!this.badgeText()||this.seeing)return;
      const epoch=this.epoch;this.seeing=through;
      try{
        await Cloud.request("alerts_seen",{through});
        if(epoch!==this.epoch)return;
        this.readThrough=Math.max(this.readThrough||0,Number(through));
        for(const r of this.rows)if(Number(r.id)<=Number(through))r.seen=true;
        if(this.rows[0])this.rows[0].unread_count=this.rows.filter(r=>!r.seen).length;
        this.updateBadge();
      }finally{if(epoch===this.epoch)this.seeing=null;}
      if(box.isConnected&&Number(this.rows?.[0]?.id)>Number(through))await mark();
    };
    this.redraw=()=>{draw();mark().catch(e=>{if(box.isConnected)status.textContent=e.message;});};
    const load=async()=>{
      try{if(!this.rows){list.replaceChildren(Activity.indicator("جارٍ التحميل"));await this.refresh();}
        if(box.isConnected){draw();status.textContent=this.deliveryError||"";await mark();}
      }catch(error){if(box.isConnected){status.textContent=error.message;if(!this.rows)list.replaceChildren(action("إعادة المحاولة",load));}}
    };
    await load();
  }
};
