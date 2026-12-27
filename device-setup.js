// Hosted entry only. The scanner can offer installation without loading the
// workspace, the inbox or any account data beyond the current session.
window.DeviceSetup = {
  direct: ["inbox","verify","offline-upload"].some(key=>new URLSearchParams(location.search).has(key)),
  display: matchMedia("(display-mode: standalone), (display-mode: window-controls-overlay)"),
  installed(){return navigator.standalone===true||this.display.matches;},
  seen(key){
    try{return localStorage.getItem(key);}catch{return null;}
  },
  remember(key){
    try{localStorage.setItem(key,"1");}catch{}
  },
  start(){
    if(this.direct||!Cloud.account?.userId||!Cloud.formsReady||window.top!==window.self)return;
    this.owner=Cloud.account.userId;
    this.inbox=!Cloud.agent&&!Cloud.hr&&typeof FormInbox!=="undefined"?FormInbox:null;
    // A desktop install can move this very tab into an app window.
    this.display.addEventListener?.("change",()=>{
      if(this.installed()){this.close();this.offer();}
    });
    this.offer();
  },
  offer(){
    if(this.owner!==Cloud.account?.userId||this.card||document.querySelector("dialog[open]"))return;
    if(document.hidden){
      document.addEventListener("visibilitychange",()=>this.offer(),{once:true});
      return;
    }
    const app=this.installed();
    const key=(app?"bk-notify-offered:":"bk-install-offered:")+this.owner;
    if(app){
      this.remember("bk-app-installed");
      // Keep a previous opt-out and leave subscription renewal to FormInbox.
      if(!this.inbox?.registration||!window.Notification?.requestPermission||
        Notification.permission==="denied"||this.seen(this.inbox.preference()))return;
    }else if(!window.contractInstallPrompt&&(this.seen("bk-app-installed")||this.seen("form-device-owner")))return;
    if(this.seen(key))return;
    const card=document.getElementById("staffLogin")?.content.getElementById("deviceSetup")?.cloneNode(true);
    if(!card)return;
    this.card=card;
    this.action=card.querySelector("[data-setup-action]");
    this.skip=card.querySelector("[data-setup-close]");
    this.skip.onclick=()=>this.close();
    this.events=new AbortController();
    const opts={capture:true,signal:this.events.signal};
    document.addEventListener("pointerdown",e=>{if(!card.contains(e.target))this.close();},opts);
    document.addEventListener("keydown",e=>{if(e.key==="Escape")this.close();},opts);
    if(app){
      card.querySelector("path").setAttribute("d","M18 9a6 6 0 0 0-12 0c0 6-3 6-3 8h18c0-2-3-2-3-8M10 21h4");
      this.render("إشعارات الجهاز","فعّل الإشعارات لمتابعة تحديثات حسابك حتى عندما يكون التطبيق مغلقاً.","تفعيل الإشعارات",()=>this.enable(card));
    }else{
      this.render("تثبيت تطبيق العقود",this.inbox?
        "افتح التطبيق من أيقونته بعد التثبيت لتفعيل إشعارات هذا الجهاز.":
        "افتح المنظومة مباشرة من أيقونتها على جهازك.",
        window.contractInstallPrompt?"تثبيت التطبيق":"طريقة التثبيت",()=>this.install());
    }
    document.body.append(card);
    this.remember(key);
  },
  close(){
    this.events?.abort();
    this.card?.remove();
    this.card=this.action=this.skip=null;
  },
  render(title,message,label,run){
    this.card.querySelector("strong").textContent=title;
    this.card.querySelector("p").textContent=message;
    this.action.hidden=!label;
    this.skip.textContent=label?"تخطّي":"إغلاق";
    if(label){
      this.action.textContent=label;
      this.action.onclick=run;
    }
  },
  installReady(){
    if(this.card&&!this.installed())this.render("تثبيت تطبيق العقود",
      this.card.querySelector("p").textContent,"تثبيت التطبيق",()=>this.install());
  },
  installedHere(){
    window.contractInstallPrompt=null;
    this.remember("bk-app-installed");
    if(this.card&&!this.installed())this.render("تم تثبيت التطبيق",
      this.inbox?"افتح «العقود» من أيقونته لتفعيل الإشعارات.":"يمكنك الآن فتح «العقود» من أيقونته.");
  },
  async install(){
    const card=this.card,prompt=window.contractInstallPrompt;
    if(this.installed())return Feedback.notice("التطبيق مثبّت على هذا الجهاز.");
    if(prompt){
      window.contractInstallPrompt=null;
      if(card)this.action.disabled=true;
      try{
        const result=await prompt.prompt();
        const choice=await prompt.userChoice||result;
        if(!card||this.card!==card||this.installed())return;
        if(choice?.outcome==="accepted"){
          if(!this.seen("bk-app-installed"))this.render("أكمل التثبيت",
            this.inbox?"افتح «العقود» من أيقونته لتفعيل الإشعارات.":"افتح «العقود» من أيقونته بعد اكتمال التثبيت.");
        }else this.close();
        return;
      }catch{ /* An expired event cannot be reused. Show the manual steps. */ }
      finally{if(card&&card===this.card)this.action.disabled=false;}
    }
    const apple=/iPhone|iPad|iPod/.test(navigator.userAgent)||navigator.platform==="MacIntel"&&navigator.maxTouchPoints>1;
    const help=apple?"افتح الموقع في سفاري، ثم اختر «مشاركة» و«إضافة إلى الشاشة الرئيسية» واضغط «إضافة».":
      "من قائمة المتصفح اختر «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية». إذا لم يظهر الخيار، افتح الموقع في كروم أو إيدج.";
    if(!card)return Feedback.notice(help);
    if(this.card===card)this.render("طريقة التثبيت",help+(this.inbox?" ثم افتح التطبيق لتفعيل الإشعارات.":""));
  },
  async enable(card){
    if(this.card!==card||this.owner!==Cloud.account?.userId||this.action.disabled)return;
    this.action.disabled=true;
    this.action.textContent="جارٍ التحقّق…";
    this.skip.textContent="إغلاق";
    card.querySelector("p").textContent="اسمح بالإشعارات عند الطلب. سنرسل إشعاراً للتأكد من وصوله.";
    try{
      // Called directly from the tap. Do not await a network request before permission.
      await this.inbox.confirmDevice();
      if(this.card===card)this.render("تم تفعيل الإشعارات","وصل إشعار التفعيل إلى هذا الجهاز.");
    }catch(error){
      if(this.card!==card)return;
      const denied=Notification.permission==="denied";
      this.action.disabled=false;
      this.render(denied?"الإشعارات محظورة":"لم يتأكّد التفعيل",error.message,
        denied?null:"إعادة المحاولة",()=>this.enable(card));
    }
  }
};
window.addEventListener("appinstalled",()=>DeviceSetup.installedHere());
