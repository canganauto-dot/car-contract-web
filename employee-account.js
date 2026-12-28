// Account settings live outside every document, including the offline data export.
const EmployeeAccount={
  cars:AvatarModels,
  tones:{original:"لؤلؤي",silver:"فضي",ocean:"أزرق",forest:"أخضر",ruby:"أحمر",gold:"ذهبي"},
  picture(data){
    const slot=DeskControls.el("span","person-picture");
    slot.setAttribute("aria-hidden","true");
    if(!Object.hasOwn(this.cars,data?.avatar)){
      slot.textContent=Cloud.account.name.trim().split(/\s+/).slice(0,2).map(w=>w[0]).join("");
      return slot;
    }
    const img=document.createElement("img");
    img.alt="";img.decoding="async";img.draggable=false;
    img.src=this.cars[data.avatar][2];
    slot.dataset.car=data.avatar;
    slot.dataset.tone=Object.hasOwn(this.tones,data.tone)?data.tone:"original";
    slot.append(img);return slot;
  },
  title(q){return q.kind==="password"?"تغيير كلمة المرور":"تغيير اسم المستخدم";},
  review(q,after){
    const decide=accept=>Cloud.call("account_review",{requestId:q.id,accept});
    ReviewDialog.open({title:this.title(q),subject:q.name+" · "+q.username+(q.handle?" ← "+q.handle:""),
      choices:[{name:"الموافقة على الطلب",apply:()=>decide(true)},{name:"رفض الطلب",apply:()=>decide(false)}],
      after:async()=>{
        FormInbox.accounts=FormInbox.accounts?.filter(row=>row.id!==q.id);
        FormInbox.updateBadge();FormInbox.redraw?.();
        await after?.();
      }});
  },
  async open(){
    if(!Cloud.account||document.querySelector(".employee-account[open]"))return;
    const el=DeskControls.el,owner=Cloud.account.userId,dlg=el("dialog","employee-account");
    const action=(name,key,run,cls,only)=>DeskControls.action(name,key,run,cls,only);
    const close=action("إغلاق","close",()=>dlg.close(),"person-close",true);
    const head=el("header"),heading=el("h2",null,"حسابي"),body=el("div","person-content"),msg=el("output");
    dlg.dir="rtl";dlg.ariaLabel="حسابي";msg.setAttribute("role","status");
    head.append(heading,close);dlg.append(head,body,msg);
    const stop=new AbortController();
    dlg.onclose=()=>{stop.abort();dlg.remove();};
    const live=()=>dlg.open&&Cloud.account?.userId===owner;
    document.body.append(dlg);dlg.showModal();
    let info,offset=0,busy=false;
    dlg.oncancel=e=>{if(busy)e.preventDefault();};
    const save=async(name,data,success)=>{
      if(busy)return;
      busy=true;msg.textContent="جارٍ الحفظ…";body.inert=close.disabled=true;
      try{
        if(name==="account_apply"){
          if(SalesForms.active?.correctionDirty)throw Error("احفظ تصحيح الاستمارة قبل تغيير بيانات الدخول.");
          if(SalesForms.active)await SalesForms.finishDraft();
          else if(!Cloud.restricted&&!Services.home)await Services.flush();
          if(!live())return;
        }
        const result=await Cloud.call(name,data);
        if(!live())return;
        if(name==="account_apply"&&result.applied){
          dlg.close();
          Cloud.clearLogin();
          sessionStorage.removeItem("contract-company");
          sessionStorage.setItem("contract-credential-changed","1");
          location.reload();
          return;
        }
        Object.assign(info,result);offset=result.clock-Date.now();
        if(name==="account_avatar"){
          Object.assign(Cloud.account,{avatar:result.avatar,tone:result.tone,avatarAt:result.avatarAt});
          document.querySelectorAll(".bk-profile .person-picture").forEach(p=>p.replaceWith(this.picture(info)));
        }
        home();msg.textContent=success;
      }catch(error){msg.textContent=error.message;}
      finally{body.inert=close.disabled=busy=false;}
    };
    const back=()=>action("رجوع","right",home,"person-back");
    const logout=()=>action("تسجيل الخروج","enter",()=>{dlg.close();return Cloud.logout();},"person-row person-exit");
    const date=n=>new Intl.DateTimeFormat("ar-IQ-u-nu-latn",{timeZone:"Asia/Baghdad",day:"numeric",month:"long",hour:"2-digit",minute:"2-digit"}).format(new Date(n));
    const home=()=>{
      msg.textContent="";heading.textContent="حسابي";
      const bio=el("div","person-bio"),identity=el("div"),now=Date.now()+offset;
      identity.append(el("strong",null,Cloud.account.name),el("bdi",null,info.username));
      if(info.phone){const phone=el("bdi",null,info.phone);phone.dir="ltr";identity.append(phone);}
      bio.append(this.picture(info),identity);body.replaceChildren(bio);
      const avatar=action("تغيير الصورة","car",gallery,"person-row");
      avatar.disabled=info.nextAvatar>now;body.append(avatar);
      if(avatar.disabled)body.append(el("small",null,"يتاح التغيير في "+date(info.nextAvatar)));
      for(const key of ["username","password"]){
        const btn=action(this.title({kind:key}),key==="username"?"user":"lock",()=>change(key),"person-row");
        btn.disabled=!info.directChange&&(info.state==="pending"||info.nextRequest>now);body.append(btn);
      }
      const statuses={pending:"قيد المراجعة",rejected:"مرفوض",accepted:"مقبول",superseded:"أُلغي بعد تحديث الحساب"};
      if(info.state&&(!info.directChange||info.state==="pending")){
        const state=el("small","person-state","طلب "+this.title(info)+" "+statuses[info.state]+(info.handle?" · "+info.handle:""));
        if(info.state!=="pending"&&info.nextRequest>now)state.append(el("span",null,"يمكنك تقديم طلب جديد في "+date(info.nextRequest)));
        body.append(state);
      }
      body.append(logout());
    };
    const gallery=()=>{
      heading.textContent="صورة الحساب";msg.textContent="";
      const next={avatar:Object.hasOwn(this.cars,info.avatar)?info.avatar:"uni-t",tone:Object.hasOwn(this.tones,info.tone)?info.tone:"original"};
      const preview=el("div","person-preview"),cars=el("div","person-cars"),colors=el("div","person-tones");
      const brands=el("div","person-brands"),choices=new Map();
      // The standalone scanner loads this panel without the workspace bundle.
      const glide=typeof WorkspaceChrome!=="undefined" && WorkspaceChrome.segment(brands,"button[aria-pressed=true]");
      brands.setAttribute("role","group");brands.ariaLabel="العلامة التجارية";
      preview.setAttribute("role","img");
      cars.setAttribute("role","group");cars.ariaLabel="السيارة";
      const palette=el("div","person-palette"),paletteTitle=el("strong",null,"لون الخلفية"),tone=el("span");
      colors.setAttribute("role","group");colors.ariaLabel=paletteTitle.textContent;
      palette.append(paletteTitle,tone,colors);
      const submit=action("حفظ الصورة",null,()=>save("account_avatar",next,"حُفظت صورة الحساب."),"person-primary");
      const sync=()=>{
        if(preview.firstElementChild?.dataset.car!==next.avatar)preview.replaceChildren(this.picture(next));
        else preview.firstElementChild.dataset.tone=next.tone;
        tone.textContent=this.tones[next.tone];
        const [brand,model]=this.cars[next.avatar];
        preview.ariaLabel=brand+" "+model+"، لون الخلفية "+tone.textContent;
        choices.set(brand,next.avatar);
        for(const b of brands.querySelectorAll("button"))b.setAttribute("aria-pressed",String(b.value===brand));
        if(glide)glide();
        for(const b of cars.children)b.setAttribute("aria-pressed",String(b.value===next.avatar));
        for(const b of colors.children)b.setAttribute("aria-pressed",String(b.value===next.tone));
        submit.disabled=next.avatar===info.avatar&&next.tone===info.tone;
      };
      const showBrand=brand=>{
        if(cars.dataset.brand===brand)return;
        cars.dataset.brand=brand;
        cars.replaceChildren();
        for(const [key,[make,label]] of Object.entries(this.cars)){
          if(make!==brand)continue;
          const b=action(label,null,()=>{next.avatar=key;sync();});
          b.value=key;b.prepend(this.picture({avatar:key}));cars.append(b);
        }
        next.avatar=choices.get(brand)||cars.firstElementChild.value;
        sync();
      };
      for(const brand of new Set(Object.values(this.cars).map(([make])=>make))){
        const b=action(brand,null,()=>showBrand(brand));
        b.value=brand;brands.append(b);
      }
      for(const [key,label] of Object.entries(this.tones)){
        const b=action(label,null,()=>{next.tone=key;sync();},"person-color",true);
        b.value=b.dataset.tone=key;colors.append(b);
      }
      const footer=el("footer");footer.append(back(),submit);
      body.replaceChildren(preview,brands,cars,palette);
      if(!info.noWeeklyLimit)body.append(el("small",null,"يمكن تغيير الصورة أو خلفيتها مرة كل سبعة أيام."));
      body.append(footer);
      const brand=this.cars[next.avatar][0];
      choices.set(brand,next.avatar);
      showBrand(brand);
    };
    const change=kind=>{
      const password=kind==="password";
      heading.textContent=this.title({kind});msg.textContent="";
      const form=el("form");form.method="post";
      const field=(label,type,autocomplete)=>{
        const wrap=el("label",null,label),input=el("input");input.required=true;input.type=type;
        input.dir="ltr";input.autocomplete=autocomplete;input.maxLength=type==="text"?40:72;
        if(type==="password")form.append(PasswordEntry.field(label,input));
        else{wrap.append(input);form.append(wrap);}
        return input;
      };
      const current=field("كلمة المرور الحالية","password","current-password");
      const next=field(password?"كلمة المرور الجديدة":"اسم المستخدم الجديد",password?"password":"text",password?"new-password":"username");
      next.minLength=password?8:3;
      const confirm=password?field("تأكيد كلمة المرور الجديدة","password","new-password"):null;
      form.append(el("small",null,password?"ثمانية محارف على الأقل، تتضمن حروفاً وأرقاماً.":"استخدم حروفاً إنجليزية وأرقاماً، ويمكن إضافة نقطة أو شرطة أو شرطة سفلية."));
      const wait=info.noWeeklyLimit?"":"يُسمح بطلب واحد كل سبعة أيام. ";
      const note=info.directChange
        ?"يسري التغيير فوراً وسيتم تسجيل خروجك من جميع الأجهزة. احفظ عملك أولاً."+(info.state==="pending"?" سيُلغى طلبك المعلّق.":"")
        :wait+"تبقى بياناتك الحالية سارية حتى موافقة "+(info.noWeeklyLimit?"مدير آخر":"المدير")+"، ثم تسجّل الدخول بالبيانات الجديدة.";
      form.append(el("p",null,note));
      const footer=el("footer"),submit=el("button","person-primary",info.directChange?"حفظ التغيير":"إرسال الطلب");
      submit.type="submit";footer.append(back(),submit);form.append(footer);
      form.onsubmit=async e=>{
        e.preventDefault();
        if(confirm&&confirm.value!==next.value){msg.textContent="كلمتا المرور غير متطابقتين.";confirm.focus();return;}
        await save(info.directChange?"account_apply":"account_request",{kind,current:current.value,[kind]:next.value},"أُرسل الطلب إلى الإدارة.");
      };
      body.replaceChildren(form);current.focus();
    };
    const loadInfo=async()=>{
      msg.textContent="";body.replaceChildren(Activity.indicator("جارٍ تحميل الحساب"));
      try{
        info=await Cloud.request("account_info",{},true,stop.signal);
        if(!live())return;
        offset=info.clock-Date.now();home();
      }catch(e){
        if(!live())return;
        body.replaceChildren(action("إعادة المحاولة",null,loadInfo,"person-row"),logout());msg.textContent=e.message;
      }
    };
    await loadInfo();
  }
};
