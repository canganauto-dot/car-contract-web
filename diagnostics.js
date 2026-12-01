// Only bounded categories and operation names leave the browser. Never send payloads or stack traces.
const Diagnostics={
  stages:{startup:"بدء التشغيل",font:"خط المستند",renderer:"عرض المستند",runtime:"تشغيل الواجهة",login:"تسجيل الدخول",refresh:"تجديد الجلسة",session:"الجلسة",document_page:"فتح المستند",draft:"حفظ المسودة",issue:"إصدار المستند",read:"قراءة الأرشيف",download:"تنزيل ملف",upload:"رفع ملف",layouts:"تحميل القوالب",forms_list:"عرض الاستمارات",form_publish:"نشر استمارة",form_save:"حفظ استمارة",number:"حجز العدد",qr_issue:"إصدار باركود",list:"عرض الأرشيف",print:"طباعة",request:"طلب الخدمة"},
  categories:{offline:"الاتصال بالإنترنت مقطوع. تحقق من الشبكة ثم أعد المحاولة.",timeout:"استغرق الاتصال بالخادم وقتاً طويلاً. أعد المحاولة.",network:"تعذّر الوصول إلى الخدمة. تحقق من الاتصال ثم أعد المحاولة.",session:"انتهت جلسة الدخول. سجّل الدخول مجدداً.",denied:"لا تملك صلاحية هذه العملية.",server:"الخدمة غير متاحة مؤقتاً. أعد المحاولة.",response:"وصل رد غير مكتمل من الخادم. أعد المحاولة.",font:"تعذّرت قراءة خط المستند.",renderer:"تعذّر تشغيل محرّك عرض المستند في هذا المتصفح.",storage:"تعذّر الوصول إلى مساحة الحفظ في المتصفح.",other:"تعذّر إكمال العملية.",conflict:"تغيّرت البيانات منذ فتحها. حدّث السجل ثم أعد المحاولة.",request:"تعذّر تنفيذ الطلب."},
  identify(e,stage){
    if(navigator.onLine===false&&(typeof seed==="undefined"||!seed.offline))return "offline";
    if(e?.diagnostic)return e.diagnostic;
    if(e?.name==="TimeoutError")return "timeout";
    const code=e?.status;
    if(code===401)return stage==="login"?"request":"session";if(code===403)return "denied";if(code===409)return "conflict";
    if(code>=500)return "server";if(code>=400)return "request";
    if(e?.name==="NetworkError"||/failed to fetch|network error|networkerror|load failed|fetch failed/i.test(e?.message||""))return "network";
    if(["QuotaExceededError","InvalidStateError"].includes(e?.name))return "storage";
    return this.categories[stage]?stage:"other";
  },
  failure(e,stage){
    if(e?.name==="AbortError")return e;
    if(e?.reported)return e;
    const category=this.identify(e,stage),detail=typeof e?.message==="string"&&/[\u0600-\u06ff]/.test(e.message)?e.message:"";
    const message=(detail&&["request","denied","other","conflict","renderer","font"].includes(category))?detail:this.categories[category];
    const error=Object.assign(Error(message),{diagnostic:category,status:e?.status,reported:true});
    this.record(stage,category);return error;
  },
  async load(stage,ready){
    let timer;
    try{
      return await Promise.race([ready,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new DOMException("deadline","TimeoutError")),75000);})]);
    }catch(e){throw this.failure(e,stage);}finally{clearTimeout(timer);}
  },
  pendingKey(){return "contract-diagnostics:"+(Cloud.account?.userId||Cloud.tokens?.userId||"startup");},
  queue(key){try{return JSON.parse(sessionStorage.getItem(key)||"[]");}catch{return [];}},
  store(key,items){try{sessionStorage.setItem(key,JSON.stringify(items));}catch{}},
  record(stage,category){
    if(typeof Cloud==="undefined"||!Cloud.enabled||stage.startsWith("diagnostic_"))return;
    if(!Object.hasOwn(this.stages,stage))stage="request";
    const key=this.pendingKey(),items=this.queue(key),minute=Math.floor(Date.now()/60000);
    if(items.some(x=>x.minute===minute&&x.stage===stage&&x.category===category))return;
    items.push({minute,stage,category});this.store(key,items.slice(-40));this.schedule();
  },
  schedule(){if(this.timer||!Cloud.account||navigator.onLine===false)return;this.timer=setTimeout(()=>{this.timer=null;this.flush();},750);},
  async flush(){
    if(this.sending||!Cloud.company||navigator.onLine===false)return;
    this.sending=true;
    try{for(const key of [this.pendingKey(),"contract-diagnostics:startup"]){
      const batch=this.queue(key);if(!batch.length)continue;
      await Cloud.request("diagnostic_report",{events:batch,branch:Cloud.company.branches?.find(b=>typeof cfg!=="undefined"&&b.name===cfg?.fixed?.branch)?.id});
      const sent=new Set(batch.map(x=>JSON.stringify(x)));this.store(key,this.queue(key).filter(x=>!sent.has(JSON.stringify(x))));
    }}catch{/* The pending batch is retained until connectivity or session resumes. */}
    finally{this.sending=false;}
  },
  async show(){
    const rows=await Cloud.call("diagnostic_list"),dlg=document.createElement("dialog"),heading=document.createElement("h3"),list=document.createElement("div"),close=document.createElement("button");
    dlg.className="template-dialog";dlg.dir="rtl";heading.textContent="سجل الأخطاء";close.textContent="إغلاق";close.onclick=()=>dlg.close();
    for(const r of rows){const row=document.createElement("p");row.textContent=[new Date(r.at).toLocaleString("ar-IQ"),r.branch,this.stages[r.stage],this.categories[r.category]].filter(Boolean).join(" · ");list.append(row);}
    if(!rows.length)list.textContent="لا توجد أخطاء مسجّلة.";dlg.append(heading,list,close);document.body.append(dlg);dlg.onclose=()=>dlg.remove();dlg.showModal();
  }
};
window.addEventListener("online",()=>Diagnostics.schedule());
window.addEventListener("focus",()=>Diagnostics.schedule());
window.addEventListener("unhandledrejection",e=>{if(e.reason?.name!=="AbortError"&&!e.reason?.reported)Diagnostics.record("runtime",Diagnostics.identify(e.reason));});
window.addEventListener("error",e=>{if(e.error&&!e.error.reported)Diagnostics.record("runtime",Diagnostics.identify(e.error));});
