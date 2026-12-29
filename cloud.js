// One control per secret. Revealing an input never requests a stored password.
const PasswordEntry = {
  next:0,
  bind(input,eye,description="كلمة المرور"){
    const show=visible=>{
      input.type=visible?"text":"password";
      eye.setAttribute("aria-pressed",String(visible));
      eye.title=eye.ariaLabel=(visible?"إخفاء ":"إظهار ")+description;
    };
    input.spellcheck=false;
    input.autocapitalize="none";
    eye.type="button";
    eye.setAttribute("aria-controls",input.id);
    eye.onmousedown=e=>e.preventDefault();
    eye.onclick=()=>{
      if(input.disabled)return;
      const start=input.selectionStart,end=input.selectionEnd;
      show(input.type==="password");
      if(start!=null)input.setSelectionRange(start,end);
    };
    if(!this.watching){
      this.watching=true;
      const hide=root=>root.querySelectorAll('button[data-eye][aria-pressed="true"]').forEach(btn=>{
        const field=document.getElementById(btn.getAttribute("aria-controls"));
        if(field)field.type="password";
        btn.setAttribute("aria-pressed","false");
        btn.title=btn.ariaLabel=btn.dataset.showPassword;
      });
      document.addEventListener("visibilitychange",()=>{if(document.hidden)hide(document);});
      window.addEventListener("pagehide",()=>hide(document));
      for(const type of ["submit","reset"])document.addEventListener(type,e=>hide(e.target),true);
    }
    show(false);
    eye.dataset.showPassword=eye.ariaLabel;
    return show;
  },
  field(text,input){
    const field=document.createElement("div"),label=document.createElement("label"),
      line=document.createElement("span"),eye=document.createElement("button");
    field.className="password-field";
    line.className="password-entry";
    input.id||="secret-field-"+(++this.next);
    input.dir="ltr";
    label.htmlFor=input.id;label.textContent=text;
    eye.dataset.eye="";
    eye.innerHTML='<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M2 12q10-16 20 0-10 16-20 0Z"/><circle cx="12" cy="12" r="3"/><path class="eye-slash" d="M3 3l18 18"/></svg>';
    this.bind(input,eye,text.replace(/\s*\(اختياري\)$/,""));
    line.append(input,eye);field.append(label,line);
    return field;
  },
  enhance(root){
    for(const input of root.querySelectorAll('label > input[type="password"]')){
      const label=input.parentElement;
      label.replaceWith(this.field(label.textContent.trim(),input));
    }
  }
};

// Hosted workspace only. Offline exports and the local editor keep their own storage.
const Activity = {
  pending:0,
  foreground:new Map(),
  screen(){
    if(!document.getElementById("settingsDrawer")?.hidden)return document.getElementById("settingsContent");
    if(document.body.classList.contains("forms-workspace"))return document.querySelector("#salesWorkspace .forms-register")?.parentElement||SalesForms.content;
    if(document.body.classList.contains("home-mode"))return document.getElementById("homeScreen");
    return document.querySelector("main.workspace");
  },
  motion(panel){
    return panel?.isConnected&&panel.animate&&document.visibilityState!=="hidden"&&matchMedia("screen and (prefers-reduced-motion: no-preference)").matches;
  },
  reveal(panel){
    if(!this.motion(panel))return;
    if(this.entrance?.effect?.target===panel&&this.entrance.playState==="running")return;
    this.entrance=panel.animate([{opacity:0},{opacity:1}],{duration:165,easing:"ease-out"});
  },
  departures:new WeakMap(),
  async fadeOut(panel){
    if(!this.motion(panel))return;
    if(this.departures.has(panel))return this.departures.get(panel);
    const fade=panel.animate([{opacity:1},{opacity:0}],{duration:85,easing:"ease-in"});
    const finish=()=>{if(document.hidden)fade.cancel();};
    document.addEventListener("visibilitychange",finish);
    const done=fade.finished.catch(()=>{});this.departures.set(panel,done);
    try{await done;}finally{document.removeEventListener("visibilitychange",finish);this.departures.delete(panel);}
  },
  async dismiss(dialog){
    await this.fadeOut(dialog);
    if(dialog.open)dialog.close();
  },
  afterPaint(){
    // A timer also releases the task when a background tab stops receiving frames.
    return new Promise(resolve=>{
      if(document.hidden){resolve();return;}
      const fallback=setTimeout(finish,100);
      const frame=requestAnimationFrame(()=>setTimeout(finish,0));
      function finish(){clearTimeout(fallback);cancelAnimationFrame(frame);resolve();}
    });
  },
  bar(){return document.querySelector("#taskProgress .wait-bar").cloneNode(true);},
  indicator(label){
    const box=document.createElement("div");box.className="loading-state";box.setAttribute("role","status");
    box.append(this.bar(),document.createTextNode(label));
    return box;
  },
  sync(){
    const host=document.getElementById("taskProgress"),label=[...this.foreground.values()].at(-1)?.label;
    if(!this.caption){this.caption=document.createElement("span");host.append(this.caption);}
    this.caption.textContent=label||"";
    host.toggleAttribute("data-transition",!!label);
    document.documentElement.toggleAttribute("data-opening-document",
      ["workbench","open-document","design","contract-type","conversion"].some(key=>this.foreground.has(key)&&!this.foreground.get(key).departing));
    host.setAttribute("aria-label",label||"جارٍ تنفيذ الطلب");
  },
  lock(label){
    const dialog=document.createElement("dialog");
    dialog.className="operation-wait";dialog.dir="rtl";dialog.ariaLabel=label;
    const indicator=this.indicator(label);
    dialog.append(indicator);dialog.oncancel=event=>event.preventDefault();
    const trap=event=>{
      // Allow an authorization dialog opened above the wait screen to receive input.
      if(!dialog.contains(event.target)&&event.target.closest?.("dialog[open]"))return;
      event.stopImmediatePropagation();if(["Escape","Tab","Enter"," "].includes(event.key))event.preventDefault();
    };
    window.addEventListener("keydown",trap,true);
    document.body.append(dialog);dialog.showModal();
    const release=()=>{window.removeEventListener("keydown",trap,true);dialog.close();dialog.remove();};
    release.dialog=dialog;
    release.update=text=>{indicator.lastChild.textContent=text;dialog.ariaLabel=text;};
    return release;
  },
  async blocking(label,work,button){
    const release=this.lock(label);
    let progress;
    try{
      if(button)progress=WorkspaceLoading.progress(button,label,release.dialog);
      await this.afterPaint();
      const result=await work(release.update,progress?.update);
      progress?.success();
      return result;
    }finally{progress?.end();release();}
  },
  async transition(scope,label,work){
    const navigates=["workspace","workbench","open-document","design","contract-type","conversion","home","settings"].includes(scope);
    const from=navigates&&this.screen(),task={label,departing:!!from};
    this.foreground.delete(scope);this.foreground.set(scope,task);this.sync();
    try{return await (task.done=this.run(async()=>{
      await Promise.all([this.afterPaint(),this.fadeOut(from)]);
      if(this.foreground.get(scope)!==task)return;
      task.departing=false;this.sync();
      return work();
    }));}finally{
      if(this.foreground.get(scope)===task){
        this.foreground.delete(scope);this.sync();
        if(navigates&&!this.foreground.size)this.reveal(this.screen());
      }
    }
  },
  async documentReady(){
    for(;;){
      const active=["contract-type","workbench"].map(scope=>this.foreground.get(scope)?.done).filter(Boolean);
      if(!active.length)return;
      await Promise.all(active);
    }
  },
  async run(work,button){
    this.pending++;document.documentElement.dataset.working="";
    if(button){button.disabled=true;button.setAttribute("aria-busy","true");}
    try{
      return await work();
    }finally{
      if(button){button.disabled=false;button.removeAttribute("aria-busy");}
      if(--this.pending===0)delete document.documentElement.dataset.working;
    }
  }
};
// Keep native clicks synchronous for the camera, file pickers and printing.
// Track the actual Promise returned by older editor and settings buttons.
document.addEventListener("click",event=>{
  const button=event.target.closest?.("button");
  if(!button||button.closest("#salesWorkspace")||button.form||!button.onclick)return;
  if(button.dataset.actionPending){event.preventDefault();event.stopImmediatePropagation();return;}
  if(button.onclick.tracksActivity)return;
  const handler=button.onclick;
  function tracked(e){
    const result=handler.call(this,e);
    if(result && typeof result.then==="function"){
      button.dataset.actionPending="1";button.setAttribute("aria-busy","true");
      const finish=()=>{delete button.dataset.actionPending;button.removeAttribute("aria-busy");};
      Activity.run(()=>result).then(finish,error=>{finish();console.error(error);});
    }
    return result;
  }
  tracked.tracksActivity=true;button.onclick=tracked;
},true);
const Cloud = {
  // Request labels are shown to the reviewer. Membership is assigned separately.
  accessRoles:Object.freeze({
    sales:"المبيعات",contracts:"العقود",finance:"المالية",hr:"الموارد البشرية",
    agent:"وكيل نقل الملكية",branch_manager:"مسؤول فرع",administrator:"مدير الشركة",other:"أخرى"
  }),
  registerPrefix:"bk-register-v2:",
  dropStoredRegisters(groups=[]){
    try{
      for(let i=sessionStorage.length-1;i>=0;i--){
        const key=sessionStorage.key(i);
        if(key?.startsWith(this.registerPrefix)&&(!groups.length||groups.some(g=>key.startsWith(this.registerPrefix+g+":"))))
          sessionStorage.removeItem(key);
      }
    }catch{}
  },
  get enabled(){return (typeof seed==="undefined"||!seed.offline) && !!document.querySelector('meta[name="contract-cloud"]');},
  get endpoint(){return document.querySelector('meta[name="contract-cloud"]').content;},
  get company(){return this.account?.companies?.find(c=>c.sharedBrand && c.id==="bakheet") || this.account?.companies.find(c=>c.id===sessionStorage.getItem("contract-company")) || this.account?.companies[0];},
  get brands(){return this.company?.sharedBrand?this.account.companies.filter(c=>c.sharedBrand):[this.company];},
  duties(member=this.company){
    if(!member)return [];
    if(member.readAs)return [member.readAs];
    return member.departments?.length?member.departments:[member.department||"contracts"];
  },
  // HR reviews published forms across branches. Agents only read transfers.
  // Their views never contribute branches to the employee's normal workspace.
  get otherViews(){
    const c=this.company;
    if(!c||!c.departments?.length)return [];
    if(c.readAs)return [["","العودة إلى عملي"]];
    return [["hr","كشف مبيعات الفروع"],["agent","نقل الملكية بصفة وكيل"]]
      .filter(([key])=>c.department!==key&&c.departments.includes(key));
  },
  async switchView(key){
    if(!this.otherViews.some(([value])=>value===key))return;
    document.activeElement?.blur();
    if(typeof SalesForms!=="undefined"&&SalesForms.active)await SalesForms.flush();
    else if(!this.restricted&&typeof Services!=="undefined"&&!Services.home)await Services.flush();
    location.assign(location.pathname+(key?"?duty="+key:""));
  },
  async saveBrand(brand){
    await SharedDefaults.ready();
    SharedDefaults.requirePublisher();
    const [printBuild,expected]=SharedDefaults.revision.split(":");
    const member=this.brands.find(b=>b.id===brand.id);
    SharedDefaults.pendingWrites++;
    try{
      // The same letterhead can occupy several MB. Persist its canonical source once.
      const profile=clone(brand);
      if(profile.background && profile.imageValues?.letterhead===profile.background)
        delete profile.imageValues.letterhead;
      const result=await this.call("brand_save",{brand:profile,expected,printBuild});
      if(!result?.revision)throw Error("تعذّر تأكيد إصدار صور الشركة. حدّث الصفحة للتحقق قبل الطباعة.");
      if(member)Object.assign(member,{brandProfile:clone(brand),name:brand.name});
      else this.setAccount(await this.call("session"));
      PagesTemplates.latest={...PagesTemplates.latest,revision:result.revision,printAvailable:result.printAvailable};
      SharedDefaults.recordRevision(printBuild+":"+result.revision);
    }finally{SharedDefaults.pendingWrites--;}
  },
  call(action,data={},authenticated=true,signal){return Activity.run(()=>this.request(action,data,authenticated,signal));},
  requestTimeout(action){
    return ["issue","draft","form_save","form_publish","form_correct"].includes(action)?180000:30000;
  },
  readTimeout(signal,ms){
    if(typeof AbortSignal.timeout!=="function")return signal;
    const timeout=AbortSignal.timeout(ms);
    if(!signal)return timeout;
    return AbortSignal.any?AbortSignal.any([signal,timeout]):signal;
  },
  pendingLists:new Map(),
  refreshJobs:new Map(),
  watchRefresh(name,run,hidden){
    this.refreshJobs.set(name,{run,hidden,due:this.refreshDue||Date.now()+45000});
    if(this.refreshDue)return;
    this.refreshDue=Date.now()+45000;
    const tick=(event)=>{
      const now=Date.now();
      if(now<this.backgroundPauseUntil||now<this.ratePauseUntil)return;
      if(now>=this.refreshDue)this.refreshDue=now+45000;
      for(const job of this.refreshJobs.values()){
        if(now<job.due||document.hidden&&!job.hidden?.())continue;
        job.due=now+45000;
        job.run(event?.type==="focus"||event?.type==="visibilitychange");
      }
    };
    addEventListener("focus",tick);
    document.addEventListener("visibilitychange",tick);
    setInterval(tick,45000);
  },
  async request(action,data={},authenticated=true,signal){
    const lifetime=this.requestTimeout(action)+30000;
    if(authenticated && this.tokens && (this.tokens.rotation||this.tokens.expires_at*1000 < Date.now()+lifetime))await this.renew(lifetime);
    signal?.throwIfAborted();
    const token=authenticated||action==="refresh"&&this.tokens?.cookie?this.tokens?.access_token:undefined;
    if(action==="login"||action==="refresh")data={...data,remember:!!this.remember};
    if(["login","session","refresh","password_status"].includes(action)&&this.endpoint.endsWith("/api/contract-access"))
      data={...data,registerClock:true,encryptedRegisters:true};
    // Agency saves carry the tenant in workspace. An omitted company keeps the
    // existing choice on inline edits, and an empty code means a typed name.
    const company=action==="agency_save"&&data.workspace?data.company:data.company||this.company?.id;
    if(this.company?.readAs&&["forms_list","form_read","form_photo","form_approve","form_reject","ownership_list","ownership_open","ownership_branches","qr_read"].includes(action))
      data={...data,readAs:this.company.readAs};
    const body=JSON.stringify({...data,company,action});
    if(token&&["list","forms_list","document_page","ownership_list","alerts"].includes(action))return this.sharedList(body,token,signal,action);
    const changes=/^(?:form_(?:save|publish|delete|withdraw|correct|reject|remove_published|approve|convert)|assign_form_seller|repeat_create|ownership_(?:remove|correct)|draft|remove|remove_issued|issue|update|move_contract|qr_change|qr_read|bank_append|agency_(?:save|confirm|delete|delete_item|cancel|settings)|trash_(?:restore|purge|staff_draft)|document_permissions_save|logout)$/.test(action);
    if(changes||action==="alerts_seen")this.pendingLists.clear();
    let result;
    try{result=await this.send(body,token,authenticated,signal,action);}
    catch(error){
      if(changes&&(error.status===409||["network","response"].includes(error.diagnostic)))this.registerCache?.invalidate(action);
      // Only print confirmations with server receipts can retry a lost reply.
      // Keep the very same request (including the version and number).
      if(!((action==="issue"&&data.printRequest)||(action==="agency_confirm"&&data.request))||signal?.aborted||navigator.onLine===false||
        !["network","response"].includes(error.diagnostic))throw error;
      await new Promise(resolve=>setTimeout(resolve,1500));
      if(navigator.onLine===false||token!==this.tokens?.access_token)throw error;
      result=await this.send(body,token,authenticated,signal,action);
    }
    if(action==="alerts_seen")this.pendingLists.clear();
    if(changes){
      this.pendingLists.clear();
      if(typeof SalesForms!=="undefined")SalesForms.registerCache?.invalidate(action);
      if(typeof Workbench!=="undefined")Workbench.draftCache=null;
    }
    return result;
  },
  // The server sends no-store for responses. A request cache bypass would also
  // disable Chromium preflight reuse.
  // A tab may wake with an expired access credential, or receive a late 401
  // from a request sent before a different tab rotated the same cookie.
  async withSession(token,signal,send){
    const prior=this.tokens;
    const response=await send();
    if(response.status!==401||!prior?.cookie||prior.access_token!==token)return response;
    const sameLogin=()=>this.tokens?.access_token===token&&this.tokens.userId===prior.userId;
    if(!sameLogin())return response;
    await response.body?.cancel();
    signal?.throwIfAborted();
    if(this.tokens.generation===prior.generation)await this.renew(60000,prior);
    signal?.throwIfAborted();
    if(!sameLogin())throw Error("تغيّرت جلسة الدخول.");
    // Only an explicit authentication rejection is retried, once. The browser
    // supplies the current HttpOnly cookie under the same session selector.
    return send();
  },
  serviceFailure(status,result,action){
    if(status===429){
      const seconds=Math.max(1,Math.min(3600,Math.ceil(Number(result?.retryAfter)||60)));
      if(this.tokens&&action!=="request_access")this.ratePauseUntil=Math.max(this.ratePauseUntil||0,Date.now()+seconds*1000);
      return Object.assign(Error(result?.error||"طلبات كثيرة. أعد المحاولة بعد "+seconds+" ثانية."),{
        status,retryAfter:seconds,diagnostic:"request",reported:true,rateLimited:true
      });
    }
    if(status===503&&result?.code==="daily_limit"){
      // Keep the session and the document. Do not queue more reports to an
      // exhausted database. Manual retry must work immediately after recovery.
      this.backgroundPauseUntil=Date.now()+120000;
      return Object.assign(Error("بلغت خدمة البيانات الحد اليومي. يتجدد الحد الساعة ٣ فجراً بتوقيت بغداد. إذا كانت لديك تغييرات لم تُحفظ، أبقِ الصفحة مفتوحة."),{
        status,diagnostic:"server",reported:true,dailyLimit:true
      });
    }
    return Diagnostics.failure(Object.assign(Error(result?.error||""),{status}),action);
  },
  async send(body,token,authenticated,signal,action=JSON.parse(body).action){
    // Large snapshots and photographs may need minutes to upload. Keep list
    // lookups responsive. Only direct callers omit the precomputed action.
    const timeout=this.requestTimeout(action);
    try{
      const send=()=>fetch(this.endpoint,{method:"POST",headers:{"Content-Type":"application/json",...(token?{Authorization:"Bearer "+token}:{})},
        credentials:"same-origin",redirect:"error",signal:this.readTimeout(signal,timeout),body});
      // These actions can reject a password in an otherwise valid session.
      const sessionRequest=authenticated&&!["password","account_request","account_apply","rename_self","reset","logout"].includes(action);
      const response=sessionRequest?await this.withSession(token,signal,send):await send();
      let result;
      try{result=await response.json();}catch(error){
        if(error.name==="TimeoutError"||error.name==="AbortError")throw error;
        if(response.ok)throw Object.assign(Error(),{diagnostic:"response"});
      }
      if(!response.ok){
        if(response.status===409&&Number.isSafeInteger(result?.archiveDraftVersion))
          throw Object.assign(Error(result.error),{status:409,archiveDraftVersion:result.archiveDraftVersion,reported:true});
        const error=this.serviceFailure(response.status,result,action);
        if(sessionRequest&&response.status===401&&this.tokens&&!this.tokens.cookie&&this.tokens.access_token===token){
          const saved=this.remember&&JSON.parse(localStorage.getItem("contract-auth")||"null");
          if(saved&&saved.userId===this.tokens.userId&&saved.access_token!==token)this.tokens=saved;
          else if(!this.refreshing && !this.tokens.rotation){this.clearLogin();location.reload();}
        }
        throw error;
      }
      if(this.backgroundPauseUntil&&action!=="push_key")this.backgroundPauseUntil=0;
      return result;
    }catch(e){
      if(signal?.aborted)throw e;
      throw Diagnostics.failure(e,action);
    }
  },
  async sharedList(body,token,signal,action){
    const key=JSON.stringify([this.endpoint,token,body]);
    let pending=this.pendingLists.get(key);
    if(!pending){
      const controller=new AbortController();
      pending={controller,readers:0,result:this.send(body,token,true,controller.signal,action)};
      this.pendingLists.set(key,pending);
      const forget=()=>{if(this.pendingLists.get(key)===pending)this.pendingLists.delete(key);};
      pending.result.then(forget,forget);
    }
    if(++pending.readers>1)pending.shared=true;
    let cancel;
    const result=signal?Promise.race([pending.result,new Promise((_,reject)=>{
      cancel=()=>reject(signal.reason);
      signal.addEventListener("abort",cancel,{once:true});
    })]):pending.result;
    try{
      const value=await result;
      return pending.shared?clone(value):value;
    }
    finally{
      if(signal)signal.removeEventListener("abort",cancel);
      if(--pending.readers===0){
        if(this.pendingLists.get(key)===pending)this.pendingLists.delete(key);
        pending.controller.abort();
      }
    }
  },
  get formsReady(){return this.enabled && this.account?.formsWorkspace===true;},
  get documentPages(){return this.formsReady && this.account?.documentPages===true;},
  ruleAllowed({defaults={},overrides={}},keys,fallback=true){
    for(const rules of [overrides,defaults])
      for(const key of keys)if(typeof rules[key]==="boolean")return rules[key];
    return fallback;
  },
  writingBranches(member){
    const branches=member?.branches||[];
    // Sessions without an explicit policy retain the existing membership grants.
    if(member?.role==="administrator"||member?.writingBranchIds==null)return branches;
    const allowed=new Set(member.writingBranchIds);
    return branches.filter(b=>allowed.has(b.id));
  },
  documentBranch(company){
    const member=this.account?.companies.find(c=>c.id===company);
    // Browsing a different archive must never change the sequence used for writing.
    return member?SalesForms.defaultFormBranch(member)?.name||"":cfg.fixed.branch;
  },
  get archiveBrands(){
    return this.brands.filter(c=>c.id!==BranchBrands.cars||c.role==="administrator"||
      this.agent||c.branches.some(b=>BranchBrands.eligible(c.id,b.name)));
  },
  writingBrands(branch,brands=this.formsReady?this.brands:cfg.companies){
    if(!branch)return brands;
    if(this.formsReady){
      return brands.filter(c=>{
        const member=this.account.companies.find(m=>m.id===c.id);
        return member&&this.writingBranches(member).some(b=>b.name===branch)&&
          BranchBrands.allows(member.documentAccess?.[branch]?.defaults,c.id,branch);
      });
    }
    return seed.offlineDocumentAccess?brands.filter(c=>seed.offlineDocumentAccess[c.id]?.[branch]):brands;
  },
  applyBranchBrand(data,branch=data.numberBranch||this.documentBranch(data.companyId)){
    const available=this.writingBrands(branch);
    if(!available.length)throw Error("لا توجد شركة متاحة للكتابة في هذا الفرع. راجع صلاحيات الفرع.");
    const current=printedCompany(data);
    if(available.length===1)data.bookNoCompany=false;
    if(available.some(c=>c.id===current))return;
    const next=SalesForms.preferredBrand(available);
    if(!this.enabled)data.companyId=next;
    if(data.companyId===next)delete data.printCompanyId;
    else data.printCompanyId=next;
  },
  canCreateDocument(data){
    const book=PrintPlan.isBook(data),company=data.companyId||this.company?.id||cfg.companies[0]?.id;
    const branch=data.numberBranch||this.documentBranch(company);
    if(book&&!BranchBrands.canUseBook(branch,data.standaloneBook))return false;
    let access;
    if(this.formsReady){
      const member=this.account.companies.find(c=>c.id===company);
      const branches=this.writingBranches(member);
      if(!branches?.some(b=>b.name===branch))return false;
      if(book&&BranchBrands.requiresBakheet(data)&&
          !this.writingBrands(branch).some(c=>c.id==="bakheet"))return false;
      if(member.role==="administrator")return true;
      if(!["contracts","management"].includes(member.department))return false;
      if(!book&&(!Object.hasOwn(Archive.types,data.contractType)||
          data.templateId&&ContractTemplates.find(data.templateId)?.baseType!==data.contractType))return false;
      if(book&&!/^(0|[1-9][0-9]{0,15})$/.test(String(data.standaloneBook)))return false;
      if(member.documentAccess&&!member.documentAccess[branch])return false;
      access=member.documentAccess?.[branch]||{};
      if(Array.isArray(access.allowed)){
        const key=book?"book:"+data.standaloneBook:"contract:"+(data.templateId||data.contractType);
        return access.allowed.includes(key);
      }
    }else{
      if(!seed.offlineDocumentAccess)return true;
      access=seed.offlineDocumentAccess[company]?.[branch];
      if(!access)return false;
      if(seed.offlineCatalog){
        if(!book&&data.templateId&&ContractTemplates.find(data.templateId)?.baseType!==data.contractType)return false;
        const scope=book?"book:"+data.standaloneBook:"contract:"+(data.templateId||data.contractType);
        return access.allowed?.includes(scope)===true;
      }
    }
    const base="contract:"+data.contractType;
    const keys=book?["book:"+data.standaloneBook,"books"]:[...(data.templateId?["contract:"+data.templateId]:[]),base,"contracts"];
    return this.ruleAllowed(access,keys);
  },
  get bankBranches(){
    return [...new Set(this.brands.flatMap(c=>c.bankBranches??
      c.branches.filter(b=>this.canBrowseArchive(c.id,b.name)).map(b=>b.name)))].sort((a,b)=>a.localeCompare(b,"ar"));
  },
  canBrowseArchive(company,branch,section){
    if(!this.formsReady||this.agent)return true;
    return this.account.companies.some(member=>(!company||member.id===company)&&
      (member.role==="administrator"||["contracts","management"].includes(member.department))&&
      member.branches.some(b=>(!branch||b.name===branch)&&member.documentAccess?.[b.name]?.archive!==false&&
        (!section||member.role==="administrator"||member.documentAccess?.[b.name]?.defaults?.[section]!==false)));
  },
  canTransfer(company){
    if(!this.formsReady)return !Array.isArray(seed.transferCompanies)||seed.transferCompanies.includes(company);
    const membership=this.account.companies.find(c=>c.id===company);
    return !!membership&&(membership.role==="administrator"||membership.department==="contracts"||
      membership.canTransfer===true&&!["sales","finance","agent","hr"].includes(membership.department));
  },
  get agent(){return this.company?.department==="agent"&&this.company.role==="employee";},
  canEditDocument(entry){
    if(!entry||entry.foreignDraft)return false;
    if(!this.enabled)return true;
    if(!this.canCreateDocument(entry.data))return false;
    if(entry.kind==="draft")return true;
    if(!this.canBrowseArchive(entry.data.companyId,entry.data.numberBranch))return false;
    const membership=this.account?.companies.find(c=>c.id===entry.data.companyId);
    const branch=membership?.branches.find(b=>b.name===entry.data.numberBranch);
    return !!membership&&(membership.role==="administrator"||!!branch&&(membership.department==="contracts"||
      membership.department==="management"&&membership.branchRoles?.[branch.id]==="branch_manager"));
  },
  checkReplacement(data,forPrint=false){
    if(this.enabled&&data.rewriteRevision)return this.call("archive_edit_check",{
      company:data.companyId,record:data.recordId,revision:data.rewriteRevision,forPrint
    });
  },
  get hr(){return this.company?.department==="hr"&&this.company.role==="employee";},
  get readOnlyForms(){return this.hr||this.company?.department==="finance";},
  get restricted(){return ["agent","sales","finance","hr"].includes(this.company?.department) && this.company?.role==="employee";},
  clearLogin(){
    clearTimeout(this.passwordTimer);
    if(typeof StaffConsole!=="undefined"&&StaffConsole.panel)StaffConsole.revoke();
    sessionStorage.removeItem("contract-print-layout");
    this.pendingLists.clear();
    this.clearRegisterAccess();
    if(typeof WorkspacePosition!=="undefined")WorkspacePosition.forget();
    else{
      const key="contract-position-v1:"+location.pathname;
      sessionStorage.removeItem(key);sessionStorage.removeItem(key+":editor");
    }
    sessionStorage.removeItem("contract-auth");if(this.remember)localStorage.removeItem("contract-auth");this.tokens=null;},
  clearRegisterAccess(){
    this.registerCache?.close();
    // Login can expire before the authenticated workspace bundle is loaded.
    if(typeof SalesForms==="undefined"){this.dropStoredRegisters();return;}
    SalesForms.registerCache?.clear();
    SalesForms.rows=[];SalesForms.displayedRows=[];SalesForms.agentRows=[];
    if(typeof FormInbox==="undefined")return;
    if(typeof BakheetDesk!=="undefined")BakheetDesk.clearScope();
    FormInbox.clear();
    Workbench.draftCache=null;
    Workbench.draftDialog?.close();
    document.querySelector("dialog.blank-model[open]")?.close();
    this.pendingLists.clear();
    if(!SalesForms.panel||SalesForms.panel.hidden||SalesForms.active)return;
    SalesForms.navigationRequest?.abort();
    SalesForms.listTicket=null;
    SalesForms.selected.clear();
    if(SalesForms.content){
      SalesForms.showContent(null);
      SalesForms.status.replaceChildren(SalesForms.button("تحديث السجل",()=>SalesForms.open(SalesForms.currentTab)));
    }
  },
  setAccount(value){
    const previous=this.documentPages&&this.company?this.accessScope():null;
    const priorCompany=this.company;
    const {registerKey,...profile}=value;
    this.account=this.profile(profile);Diagnostics.schedule();
    // Initial authentication runs before the workspace loads. prepare() sets its first branch.
    if(typeof startReady!=="undefined"&&startReady&&this.formsReady&&this.company&&cfg?.fixed)
      cfg.fixed.branch=this.documentBranch(this.company.id);
    if(value.passwordRotation)this.watchPasswordDeadline(value.passwordChangeAt,value.passwordClock);
    const reset=previous&&previous!==this.accessScope();
    if(reset){
      this.clearRegisterAccess();
      if(typeof SettingsBackups!=="undefined"&&!SettingsBackups.allowed)SettingsBackups.hide();
      if(typeof StaffConsole!=="undefined"&&StaffConsole.panel&&
        (priorCompany?.id!==this.company?.id||priorCompany?.memberId!==this.company?.memberId||
         priorCompany?.role==="administrator"&&this.company?.role!=="administrator"))StaffConsole.revoke();
    }
    if(typeof RegisterCache!=="undefined")RegisterCache.configure(registerKey,value.registerClock);
    return this.account;
  },
  async refreshStaffSession(){
    const account=this.account;
    const updated=await this.request("session");
    if(!this.tokens||this.account!==account||updated.userId!==account?.userId)return;
    const before=this.accessScope();
    const visible=typeof SalesForms!=="undefined"&&SalesForms.listing&&!SalesForms.panel?.hidden&&!SalesForms.active;
    this.setAccount(updated);
    if(Cloud.formsReady&&!Cloud.agent)AgencyChoice.refresh();
    if(this.restricted&&cfg?.companies)this.prepareBrands(cfg);
    if(this.accessScope()===before||!this.documentPages||typeof SalesForms==="undefined")return;
    if(visible&&!SalesForms.listTicket)return SalesForms.open(SalesForms.currentTab);
    if(SalesForms.active?.published&&!SalesForms.active.revising&&!SalesForms.panel?.hidden)return SalesForms.edit();
    if(!SalesForms.panel?.hidden||Services.home||App.mode!=="fill"||WorkspaceShell.previewContext||SalesForms.settingsReturn)return;
    if(!this.canCreateDocument(d)||d.rewriteRevision&&!this.canBrowseArchive(d.companyId,d.numberBranch)){
      // A background permission change must also revoke an open editor.
      // Leave saved drafts intact, and never retry a disallowed autosave.
      Services.home=true;
      Workbench.lockForm(true);
      clearTimeout(Services.timer);
      SalesForms.mountRegister();
      await SalesForms.open(this.restricted?"forms":"archive");
      SalesForms.status.textContent="تغيّرت صلاحياتك. لم يعد هذا النموذج متاحاً للكتابة.";
      return;
    }
    ContractTemplates.list($("archiveContractType"),cfg.design,d.templateId||d.contractType);
    Workbench.form();
    ContractPaper.refresh(true);
  },
  watchPasswordDeadline(dueAt,serverClock=Date.now()){
    clearTimeout(this.passwordTimer);
    this.passwordDue=dueAt?Date.now()+(Date.parse(dueAt)-serverClock):0;
    const expire=()=>{this.clearLogin();location.reload();};
    const check=async()=>{
      if(!this.tokens)return;
      if(this.passwordDue&&this.passwordDue<=Date.now()){expire();return;}
      try{const state=await this.call("password_status");this.watchPasswordDeadline(state.dueAt,state.passwordClock);}
      catch{if(this.tokens)this.passwordTimer=setTimeout(check,30000);}
    };
    const now=new Date(serverClock);
    const [h,m,s]=new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Baghdad",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"}).format(now).split(":").map(Number);
    const midnight=((24-h)*3600-m*60-s)*1000-now.getMilliseconds()+200;
    this.passwordTimer=setTimeout(check,this.passwordDue?Math.max(0,this.passwordDue-Date.now()):midnight);
    if(!this.passwordWatching){
      this.passwordWatching=true;
      document.addEventListener("visibilitychange",()=>{if(!document.hidden&&this.tokens&&this.passwordDue&&this.passwordDue<=Date.now())expire();});
      this.watchRefresh("staff-session",()=>{
        if(!this.tokens||!this.account?.passwordRotation)return;
        // Check list changes with the existing permissions / password heartbeat.
        this.staffCheck=this.checkStaff().catch(()=>{});
      });
    }
  },
  async checkStaff(){
    if(this.documentPages&&!this.restricted&&this.company?.role!=="administrator")
      return this.refreshStaffSession();
    const account=this.account;
    const r=await this.request("password_status");
    if(!this.tokens||this.account!==account)return;
    this.watchPasswordDeadline(r.dueAt,r.passwordClock);
    if(r.registerClock&&r.registerClock.access!==account.registerClock?.access)
      return this.refreshStaffSession();
    account.registerClock=r.registerClock;
    if(typeof SalesForms!=="undefined"&&SalesForms.panel)SalesForms.registerCache?.verify(r.registerClock);
  },
  askNewPassword(login,username,current){
    const form=document.createElement("form");
    form.innerHTML='<h1>تغيير كلمة المرور</h1><p>اختر كلمة مرور جديدة من ٨ أحرف على الأقل، تتضمن حرفاً ورقماً.</p><label>كلمة المرور الجديدة<input name="next" type="password" autocomplete="new-password" required minlength="8" maxlength="128"></label><label>تأكيد كلمة المرور<input name="repeat" type="password" autocomplete="new-password" required maxlength="128"></label><button>حفظ ومتابعة</button><button type="button">رجوع</button><output role="status"></output>';
    PasswordEntry.enhance(form);
    login.replaceWith(form);form.elements.next.focus();
    return new Promise(resolve=>{
      const back=form.querySelector(':scope > button[type="button"]'),save=form.querySelector(":scope > button:not([type=button])"),note=form.querySelector("output");
      const finish=result=>{form.reset();form.replaceWith(login);resolve(result);};
      back.onclick=()=>finish(null);
      form.onsubmit=async e=>{e.preventDefault();const next=form.elements.next.value;
        if([...next].length<8||!(/\p{L}/u.test(next)&&/\p{Nd}/u.test(next))||next===current){note.textContent="اختر كلمة مختلفة تتضمن حرفاً ورقماً وطولها ٨ على الأقل.";return;}
        if(next!==form.elements.repeat.value){note.textContent="كلمتا المرور غير متطابقتين.";return;}
        save.disabled=back.disabled=true;
        try{
          await this.call("rotate_password",{username,password:current,newPassword:next},false);
          finish(next);
        }catch(error){note.textContent=error.message;}
        finally{save.disabled=back.disabled=false;}
      };
    });
  },
  accept(s){
    this.tokens=s.sessionKey?{userId:s.account.userId,cookie:true,access_token:s.sessionKey,expires_at:s.expires_at,generation:crypto.randomUUID()}:
      {userId:s.account.userId,access_token:s.access_token,refresh_token:s.refresh_token,expires_at:s.expires_at};
    (this.remember?localStorage:sessionStorage).setItem("contract-auth",JSON.stringify(this.tokens));
    this.setAccount(s.account);
  },
  async rotateSession(){
    const current=this.tokens;
    if(current.cookie){
      const recover=!!current.rotation;
      current.rotation??=Array.from(crypto.getRandomValues(new Uint8Array(32)),v=>v.toString(16).padStart(2,"0")).join("");
      (this.remember?localStorage:sessionStorage).setItem("contract-auth",JSON.stringify(current));
      return this.call("refresh",{rotation:current.rotation,recover},false);
    }
    if(!this.endpoint.endsWith("/api/contract-access")||!crypto.subtle)
      return this.call("refresh",{refresh_token:current.refresh_token},false);
    const storage=this.remember?localStorage:sessionStorage;
    const hex=bytes=>Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");
    // Save the candidate before sending. If the response is lost, either
    // the previous or the next token is valid. Never log either value.
    const attempt=async (token,rotation)=>{
      const input=new TextEncoder().encode("bakheet-refresh-v1:"+token+":"+rotation);
      const next=hex(new Uint8Array(await crypto.subtle.digest("SHA-256",input)));
      if(this.tokens!==current)throw Error("تغيّرت جلسة الدخول.");
      Object.assign(current,{refresh_token:token,rotation,next});
      storage.setItem("contract-auth",JSON.stringify(current));
      return this.call("refresh",{refresh_token:token,rotation},false);
    };
    const random=()=>hex(crypto.getRandomValues(new Uint8Array(32)));
    const pending=current.rotation;
    try{return await attempt(current.refresh_token,pending||random());}
    catch(error){
      if(!pending||error.status!==401)throw error;
      return attempt(current.next,random());
    }
  },
  renew(lifetime=60000,rejected=null){
    if(!this.refreshing){
      const refresh=async()=>{
        if(this.remember){
          const saved=JSON.parse(localStorage.getItem("contract-auth")||"null");
          if(!saved||saved.userId!==this.tokens?.userId||
            (this.tokens.cookie&&saved.access_token!==this.tokens.access_token))throw Error("تغيّرت جلسة الدخول.");
          this.tokens=saved;
          const fresh=!rejected||saved.generation!==rejected.generation;
          if(fresh&&!saved.rotation&&(saved.cookie||!this.endpoint.endsWith("/api/contract-access"))&&saved.expires_at*1000>Date.now()+lifetime)return;
        }
        const started=this.tokens;
        const active=()=>{
          if(this.tokens!==started)return false;
          if(!this.remember)return true;
          const saved=JSON.parse(localStorage.getItem("contract-auth")||"null");
          return saved?.access_token===started.access_token&&saved.generation===started.generation;
        };
        try{
          let result;
          try{result=await this.rotateSession();}
          catch(error){
            if(!active() || !this.tokens?.rotation || navigator.onLine===false || !["network","timeout","response","server"].includes(error.diagnostic))throw error;
            result=await this.rotateSession();
          }
          if(!active())throw Error("Session changed");
          this.accept(result);
          // Let the browser publish the localStorage snapshot before another
          // tab acquires the lock and decides whether it needs to rotate.
          if(this.remember&&navigator.locks)await new Promise(resolve=>setTimeout(resolve,0));
        }
        catch(error){if(active()&&[400,401,403].includes(error.status)){this.clearLogin();location.reload();}throw error;}
        return true;
      };
      this.refreshing=(this.remember && navigator.locks?navigator.locks.request("contracts-auth-refresh",refresh):refresh()).finally(()=>{this.refreshing=null;});
    }
    return this.refreshing;
  },
  async gate(){
    if(!this.enabled)return;
    this.remember=!sessionStorage.getItem("contract-auth") && !!localStorage.getItem("contract-auth");
    window.addEventListener("storage",event=>{
      if(!this.remember||event.key!=="contract-auth")return;
      const next=JSON.parse(event.newValue||"null");
      if(!next||next.userId!==this.tokens?.userId){this.clearRegisterAccess();location.reload();}
      else if(!this.refreshing)this.tokens=next;
    });
    try{this.tokens=JSON.parse((this.remember?localStorage:sessionStorage).getItem("contract-auth")||"null");}catch{this.tokens=null;}
    // Old saved logins belong to the previous provider. Keep the user's work
    // intact and ask for a fresh sign-in without forwarding any legacy token.
    if(this.tokens && this.endpoint.endsWith("/api/contract-access") &&
      !(this.tokens.cookie&&/^cookie\.[0-9a-f]{32}$/.test(this.tokens.access_token))&&
      ![this.tokens.access_token,this.tokens.refresh_token].every(t=>typeof t==="string"&&/^[0-9a-f]{64}$/.test(t))){
      sessionStorage.removeItem("contract-auth");localStorage.removeItem("contract-auth");this.tokens=null;
    }
    // Upgrade a saved session on first visit without discarding drafts.
    if(this.tokens&&!this.tokens.cookie&&this.endpoint.endsWith("/api/contract-access"))this.tokens.expires_at=0;
    let firstAttempt=true;
    while(this.tokens){
      try{
        const refreshed=(this.tokens.rotation||this.tokens.expires_at*1000<Date.now()+60000) && await this.renew();
        if(!refreshed)this.setAccount(await this.call("session"));
        if(this.company)return;
        break;
      }catch(error){
        if(!this.tokens||[400,401,403].includes(error.status))break;
        if(!error.rateLimited&&!["offline","network","server","timeout","response"].includes(error.diagnostic))throw error;
        if(!await this.retrySession(error,firstAttempt&&!error.dailyLimit&&!error.rateLimited))break;
        firstAttempt=false;
      }
    }
    this.clearLogin();
    const host=document.getElementById("startupThread"),early=host.querySelector("form"),slot=host.querySelector(".login-gallery");
    const old=[...host.childNodes].filter(node=>node!==early&&node!==slot);
    document.body.inert=false;host.classList.add("cloud-signin");
    const template=document.getElementById("staffLogin").content;
    const form=early||template.querySelector(".staff-login").cloneNode(true);
    if(!early){
      // A saved session expired. The early sign-in script left its styles in the template.
      const style=template.querySelector("style");
      if(style)document.head.append(style);
      host.replaceChildren(form);
    }
    const request=form.querySelector("[data-request]"),pending=form.dataset.pending;
    const password=form.elements.password,eye=form.querySelector("[data-eye]");
    const setVisible=PasswordEntry.bind(password,eye);
    const note=form.querySelector("output");
    const inform=(message,state="error")=>{note.dataset.state=state;note.textContent=message;};
    delete form.dataset.pending;
    // A remembered session or an already queued login can go straight to the scanner.
    let photoSizes;
    const decorate=()=>{
      if(host.querySelector(".login-gallery img"))return;
      const gallery=template.querySelector(".login-gallery").cloneNode(true);
      if(slot)slot.replaceWith(gallery);else host.append(gallery);
      // Some browsers alias thin lines at large reductions. Smooth only small
      // thumbnails at the screen's actual pixel density, using the decoded photo.
      if(!window.ResizeObserver)return;
      photoSizes=new ResizeObserver(entries=>{
        for(const {target:photo,contentRect} of entries){
          const w=Math.round(contentRect.width*devicePixelRatio),h=Math.round(contentRect.height*devicePixelRatio);
          const prior=gallery.querySelector("canvas."+photo.className);
          const scale=Math.max(w/photo.naturalWidth,h/photo.naturalHeight);
          if(!w||!h||scale>=.75){prior?.remove();continue;}
          if(prior?.width===w&&prior.height===h)continue;
          const tile=prior||document.createElement("canvas");
          tile.className=photo.className;
          tile.width=w;tile.height=h;
          const ctx=tile.getContext("2d");
          if(!ctx)continue;
          ctx.imageSmoothingQuality="high";
          const sw=photo.naturalWidth*scale,sh=photo.naturalHeight*scale;
          ctx.drawImage(photo,(w-sw)/2,(h-sh)/2,sw,sh);
          if(!prior)gallery.append(tile);
        }
      });
      for(const photo of gallery.querySelectorAll("img")){
        if(photo.complete&&photo.naturalWidth)photoSizes.observe(photo);
        else photo.onload=()=>{if(photo.isConnected)photoSizes.observe(photo);};
      }
    };
    if(pending!=="login")decorate();
    for(const button of form.querySelectorAll("button"))button.disabled=false;
    const changed=sessionStorage.getItem("contract-credential-changed");
    sessionStorage.removeItem("contract-credential-changed");
    if(changed)inform("حُفظ التغيير. سجّل الدخول ببياناتك الجديدة.","success");
    else inform("");
    request.onclick=()=>{
      setVisible(false);
      password.value="";
      inform("");
      const apply=template.querySelector(".staff-request").cloneNode(true);
      const {requestedRole,roleNote,username}=apply.elements;
      const back=apply.querySelector('[type="button"]'),submit=apply.querySelector('[type="submit"]');
      const status=apply.querySelector("output");
      for(const [key,title] of Object.entries(this.accessRoles))requestedRole.add(new Option(title,key));
      requestedRole.onchange=()=>{
        roleNote.disabled=roleNote.closest("label").hidden=requestedRole.value!=="other";
      };
      requestedRole.onchange();
      back.onclick=()=>{apply.replaceWith(form);request.focus();};
      apply.onsubmit=async ev=>{
        ev.preventDefault();
        if(submit.disabled)return;
        status.textContent="";
        username.value=username.value.trim().toLowerCase();
        if(!/^[a-z0-9][a-z0-9_.-]{2,39}$/.test(username.value)){
          status.textContent="استخدم ٣ إلى ٤٠ حرفاً إنجليزياً أو رقماً. يمكن إضافة نقطة أو شرطة أو شرطة سفلية بعد الحرف الأول.";
          username.focus();return;
        }
        const fields=Object.fromEntries(new FormData(apply));
        if(!fields.name.trim()){
          status.textContent="أدخل اسمك الكامل.";
          apply.elements.name.focus();return;
        }
        if(["sales","branch_manager","administrator"].includes(fields.requestedRole)&&
          !/^[^\s0-9٠-٩]+(?:\s+[^\s0-9٠-٩]+)+$/u.test(fields.name.trim())){
          status.textContent="أدخل الاسم الأول واسم الأب أو العائلة.";
          apply.elements.name.focus();return;
        }
        submit.disabled=back.disabled=true;submit.setAttribute("aria-busy","true");
        try{
          await this.call("request_access",fields,false);
          apply.replaceWith(form);
          form.elements.username.value=fields.username;
          inform("إذا كان اسم المستخدم متاحاً، يراجع المدير طلبك ويسلّمك كلمة المرور بعد الموافقة.","success");
        }catch(e){status.textContent=e.message;}
        finally{submit.disabled=back.disabled=false;submit.removeAttribute("aria-busy");}
      };
      form.replaceWith(apply);apply.elements.name.focus({preventScroll:true});host.scrollTop=0;
    };
    if(!form.contains(document.activeElement)&&!pending&&matchMedia("(pointer:fine)").matches)form.elements.username.focus({preventScroll:true});
    await new Promise(resolve=>{form.onsubmit=async e=>{e.preventDefault();const button=form.querySelector('[type="submit"]');if(button.disabled)return;
      for(const input of [form.elements.username,password])if(input.value.length>input.maxLength){
        inform("تجاوزت الخانة الحدّ المسموح به وهو "+input.maxLength+" حرفاً.");input.focus();return;
      }
      inform("");setVisible(false);
      request.disabled=eye.disabled=button.disabled=true;
      button.setAttribute("aria-busy","true");
      const bar=Activity.bar();button.append(bar);
      try{
        this.remember=form.elements.remember.checked;
        const username=form.elements.username.value,current=form.elements.password.value;
        let session=await this.call("login",{username,password:current},false);
        if(session.passwordChangeRequired){
          decorate();
          form.elements.password.value="";
          const next=await this.askNewPassword(form,username,current);
          if(!next){form.elements.password.focus();return;}
          inform("تم تغيير كلمة المرور.","success");
          session=await this.call("login",{username,password:next},false);
        }
        if(session.sessionKey){
          const verify=await this.send(JSON.stringify({action:"session"}),session.sessionKey,false,undefined,"session").catch(e=>{
            if(e.status===401)throw Error("تعذّر حفظ الجلسة. اسمح بملفات تعريف الارتباط لهذا الموقع ثم أعد المحاولة.");
            throw e;
          });
          if(verify.userId!==session.account.userId)throw Error("تغيّرت جلسة الدخول. أعد المحاولة.");
        }
        this.accept(session);form.elements.password.value="";resolve();
      }
      catch(error){decorate();inform(error.message);form.elements.password.select();}
      finally{bar.remove();request.disabled=eye.disabled=button.disabled=false;button.removeAttribute("aria-busy");}
    };
      if(pending==="login")form.requestSubmit();else if(pending==="request")request.click();
    });
    photoSizes?.disconnect();
    document.body.inert=true;host.classList.remove("cloud-signin");host.replaceChildren(...old);
  },
  retrySession(error,automatic){
    const host=document.getElementById("startupThread"),old=[...host.childNodes],form=document.createElement("form");
    const note=document.createElement("p"),retry=document.createElement("button"),login=document.createElement("button");
    note.textContent=error.message;retry.textContent="إعادة الاتصال";login.type="button";login.textContent="الدخول بحساب آخر";
    form.append(note,retry,login);host.classList.add("cloud-signin");host.replaceChildren(form);document.body.inert=false;
    return new Promise(resolve=>{
      let timer;
      const finish=again=>{
        clearTimeout(timer);window.removeEventListener("online",online);
        host.classList.remove("cloud-signin");host.replaceChildren(...old);document.body.inert=true;resolve(again);
      };
      const online=()=>finish(true);
      form.onsubmit=e=>{e.preventDefault();finish(true);};login.onclick=()=>finish(false);
      if(!error.rateLimited)window.addEventListener("online",online,{once:true});
      if(automatic&&navigator.onLine!==false)timer=setTimeout(online,1800);
    });
  },
  async logout(){
    document.activeElement?.blur();
    if(typeof SalesForms!=="undefined"){
      if(SalesForms.active)await SalesForms.flush();
      else if(!this.restricted&&!Services.home)await Services.flush();
    }
    try{
      if(typeof FormInbox!=="undefined")await FormInbox.detach().catch(()=>{});
      await this.call("logout");
    }finally{
      this.clearLogin();sessionStorage.removeItem("contract-company");location.reload();
    }
  },
  async switchCompany(id){
    if(this.company?.id===id || !this.account.companies.some(c=>c.id===id))return;
    try{document.activeElement?.blur();if(SalesForms.active || this.restricted)await SalesForms.flush();else await Services.flush();sessionStorage.setItem("contract-company",id);location.reload();}
    catch(error){await Feedback.error(error);}
  },
  accessScope(){
    const companies=this.account.companies.map(c=>[c.id,c.role,c.department,c.departments,c.readAs,c.sharedBrand,c.canTransfer,
      Object.entries(c.branchRoles||{}).sort(([a],[b])=>a.localeCompare(b)),c.branches.map(b=>b.id).sort(),
      this.writingBranches(c).map(b=>b.id).sort(),c.defaultFormBranch,c.documentAccess,c.bankBranches,c.agencyAccess]);
    return JSON.stringify([this.account.userId,this.company.id,companies.sort(([a],[b])=>a.localeCompare(b))]);
  },
  storageKey(){
    const c=this.company;
    return "contracts-online-"+JSON.stringify([this.account.userId,c.id,c.role,...(this.restricted?[c.department]:[]),[...c.branches.map(b=>b.id)].sort()]);
  },
  profile(account){
    if(!account?.userId||!Array.isArray(account.companies)||!account.companies.length)throw Error("لا توجد عضوية شركة نشطة لهذا الحساب.");
    const companies=account.companies.map(c=>({...c,branches:Array.isArray(c.branches)?c.branches:[]}));
    const view=new URLSearchParams(location.search).get("duty");
    if(["hr","agent"].includes(view)){
      const eligible=companies.filter(c=>c.department!==view&&c.departments?.includes(view));
      if(eligible.length)return {...account,companies:eligible.map(c=>({...c,readAs:view,department:view,role:"employee",
        branchIds:[],branchRoles:{},branches:[],writingBranchIds:[],defaultFormBranch:null,
        canTransfer:false,documentAccess:{},bankBranches:[],companies:[]}))};
    }
    return {...account,companies};
  },
  async paperSettings(config){
    const forms=await this.request("paper_fields");if(config!==cfg)return;
    for(const [key,paperFields] of Object.entries(forms||{}))if(key.startsWith("contract:")){
      const layouts=config.design.documentLayouts??={};layouts[key]={...layouts[key],paperFields};
    }
  },
  async loadDirectory(){
    const config=cfg;
    if(this.directoryConfig===config&&Date.now()-this.directoryTime<60000)return config.provinceAgents;
    if(!this.pendingDirectory)this.pendingDirectory=this.request("agent_directory").then(rows=>{
      if(cfg===config){config.provinceAgents=rows;this.directoryConfig=config;this.directoryTime=Date.now();}
      return rows;
    }).finally(()=>{this.pendingDirectory=null;});
    return this.pendingDirectory;
  },
  prepareBrands(config){
    // Image values come from the same baseline as the worker's print edition.
    config.companies=this.brands.map(b=>{
      const base=seed.config.companies.find(c=>c.id===b.id);
      const profile=b.brandProfile||{};
      return {...clone(config.companies.find(c=>c.id===b.id)||base||{}),...profile,id:b.id,name:b.name,
        background:profile.background??base?.background??"",
        imageValues:clone(profile.imageValues??base?.imageValues??{})};
    });
  },
  prepare(cfg){
    const c=this.company;
    if(!c)throw Error("الحساب بلا شركة.");
    this.prepareBrands(cfg);
    const options=this.writingBranches(c).map(b=>new Option(b.name,b.name));
    document.getElementById("setupBranches").replaceChildren(...options);
    cfg.fixed.branch=this.documentBranch(c.id);
    cfg.setupComplete=true;cfg.offlineAgentConfigured=false;
    cfg.fixed.organizer=this.account.name;
    cfg.fixed.staffTitle=c.role==="administrator"?"المدير العام":c.branchRoles?.[c.branches.find(b=>b.name===cfg.fixed.branch)?.id]==="branch_manager"?"مسؤول الفرع":({sales:"موظف المبيعات",finance:"موظف المالية",hr:"الموارد البشرية",contracts:"موظف العقود"}[c.department]||"موظف");
    if(!branchHasAgent(cfg.fixed.branch))cfg.fixed.hasAgent=false;
  },
  versions:new Map(), writes:Promise.resolve(),
  serialize(fn){const task=this.writes.then(fn);this.writes=task.catch(()=>{});return task;},
  async documentPage(filters,cursor,signal){
    const result=await this.request("document_page",{...filters,...cursor},true,signal);
    signal?.throwIfAborted();
    if(result.scopeChanged)throw Object.assign(Error("تغيّرت صلاحيات السجل. حدّث القائمة."),{status:403});
    if(result.figures)return result;
    const end=result.rows.at(-1);
    return {...result,next:result.more&&end?{before:end.changed,cursor:end.record,cursorKind:end.type,scope:result.scope}:null};
  },
  documentEntry(row,summary){
    return {
      bankUpdate:row.bankUpdate,linkedSeller:row.linkedSeller,
      summary,foreignDraft:!!row.foreignDraft,kind:row.type,id:row.type+":"+row.record,cloudVersion:row.version,cloudRevision:row.revision,
      cloudSigned:row.signed,last_scan:row.last_scan,seller:row.seller,publisher:row.publisher,organizer:row.organizer,updatedAt:Date.parse(row.changed),qrIds:row.codes,
      data:{...row.data,recordId:row.record,companyId:row.company,numberBranch:row.branch}
    };
  },
  async getDocument(record,kind,revision,signal){
    const {rows}=await this.documentPage({mode:"entry",record,kind,revision},null,signal);
    return rows.length?this.documentEntry(rows[0],false):null;
  },
  async hydrateDocument(entry,signal){
    if(!entry.summary)return entry;
    const loaded=await this.getDocument(entry.data.recordId,entry.kind,entry.cloudRevision,signal);
    if(!loaded)throw Object.assign(Error("المستند لم يعد متاحاً. حدّث القائمة."),{status:403});
    return loaded;
  },
  async archive(signal,rememberVersions=true){
    const entries=[], versions=rememberVersions ? new Map() : null;let after="";
    for(;;){
      const batch=await this.call("list",{after},true,signal);
      for(const row of batch){
        versions?.set(row.record,row.version);
        if(row.draft)entries.push({kind:"draft",id:"draft:"+row.record,cloudVersion:row.version,data:row.draft,seller:row.seller,updatedAt:Date.parse(row.changed)});
        if(row.printed)entries.push({kind:"printed",id:"printed:"+row.record,cloudVersion:row.version,data:row.printed,seller:row.seller,updatedAt:Date.parse(row.issuedAt),cloudRevision:row.revision,cloudSigned:row.signed,last_scan:row.last_scan});
      }
      if(batch.length<16)break;
      after=batch[batch.length-1].record;
    }
    signal?.throwIfAborted();
    if(versions)this.versions=versions;
    return {entries:entries.sort((a,b)=>b.updatedAt-a.updatedAt),configs:{},version:1};
  },
  write(action,data,extra={}){
    const record=data.recordId;
    return this.serialize(async()=>{
      const {rewriteRevision,...issued}=data;
      const result=await this.call(action,{company:data.companyId,record,data:action==="remove_issued"||action==="remove"?undefined:action==="issue"?issued:data,
        ...(rewriteRevision&&["draft","issue"].includes(action)?{baseRevision:rewriteRevision}:{}),
        version:this.versions.get(record)||0,...extra});
      if(result.version!=null&&!result.superseded)this.versions.set(record,result.version);return result;
    });
  },
  async fileResponse(entry,purpose,blob,signal,upload){
    const lifetime=blob?210000:120000;
    if(this.tokens.rotation||this.tokens.expires_at*1000<Date.now()+lifetime)await this.renew(lifetime);
    const meta={company:entry.data.companyId,record:entry.data.recordId,revision:entry.cloudRevision||"",purpose,...(entry.transferId?{transfer:entry.transferId}:{})};
    const url=new URL(this.endpoint);
    if(blob){
      if(blob.size>15000000)throw Error("حجم النسخة يتجاوز ١٥ ميغابايت.");
      url.search=new URLSearchParams({...meta,request:upload?.request||crypto.randomUUID(),...(upload?.append?{append:"1"}:{})});
    }
    const token=this.tokens.access_token;
    const response=await this.withSession(token,signal,()=>fetch(url,{method:"POST",credentials:"same-origin",redirect:"error",signal:this.readTimeout(signal,blob?180000:90000),
      headers:{Authorization:"Bearer "+token,"Content-Type":blob?"application/pdf":"application/json"},
      body:blob||JSON.stringify({...meta,action:"file"})})).catch(e=>{throw Diagnostics.failure(e,blob?"upload":"download");});
    if(!response.ok&&(blob||response.status!==404))throw this.serviceFailure(response.status,await response.json().catch(()=>null)||{error:"تعذّر نقل نسخة المستند."},blob?"upload":"download");
    if(blob)this.registerCache?.changed("contracts","letters","settlements","ownership","banks","agent","home");
    return response;
  },
  async file(entry,purpose,blob,signal,upload){
    const response=await this.fileResponse(entry,purpose,blob,signal,upload);
    return blob?true:response.ok?response.blob():null;
  },
  async materialize(entry,previewSignal){
    if(!entry.cloudRevision)return;
    const meta={company:entry.data.companyId,record:entry.data.recordId,revision:entry.cloudRevision,
      ...(previewSignal&&entry.kind==="printed"?{includeTimeline:true}:{})};
    const read=await this.call("read",meta,true,previewSignal);
    entry.repeatFormId=read.repeatFormId;
    entry.config=read.config;
    if(read.transferExcluded)entry.data={...entry.data,transferExcluded:true};
    entry.history=read.history.map(r=>({kind:"printed",id:"revision:"+r.revision,data:r.data,cloudRevision:r.revision,cloudSigned:r.signed,updatedAt:Date.parse(r.changed)}));
    if(entry.regenerated)return;
    const file=(read.signed??entry.cloudSigned??true)?await this.file(entry,"signed_pdf",undefined,previewSignal):null;
    entry.cloudSigned=!!file;
    delete entry.signedFile;
    if(previewSignal)return {file,signed:!!file,timeline:read.timeline,issuedAt:read.issuedAt};
    if(file){
      entry.signedFile=await this.fileDataURL(file);
    }
  },
  fileDataURL(file){
    return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(reader.error);reader.readAsDataURL(file);});
  },
  designVersion(settings){
    const key=settings?.sharedRevision;
    if(!key || !/^[a-f0-9]{64}:(?:0|[a-f0-9-]{36})$/i.test(key) ||
        (typeof PagesTemplates!=="undefined" && PagesTemplates.latest?.printAvailable===false))
      throw Error("نسخة التصميم المعتمدة غير متاحة. حدّث الصفحة قبل الطباعة.");
    return key;
  },
  async issue(data,ownershipPages,bookPages,{confirmedPrint=false,settings:printSettings=cfg,version,printRequest}={}){
    const designVersion=this.designVersion(printSettings);
    const {fixed,printSides}=printSettings;
    const provinceAgents=printSettings.provinceAgents?.filter(row=>row.branch===(data.numberBranch||fixed?.branch));
    // Per-document values only. The server pins the approved design even
    // on the first print on a new device. Never retry with a layout upload.
    const config={fixed,printSides,provinceAgents,issuedOwnershipPages:ownershipPages||[],...(bookPages?{issuedBookPages:bookPages}:{})};
    const intent={...(confirmedPrint?{printRequest}:{}),...(confirmedPrint&&!PrintPlan.isBook(data)?{confirmedPrint:true}:{}),...(version!=null?{version}:{})};
    const receipt=await this.write("issue",data,{...intent,config,designVersion});
    if(!receipt?.revision)throw Object.assign(Error("لم يصل تأكيد حفظ المستند في الأرشيف."),{diagnostic:"response"});
    return receipt;
  },
  staff(){
    return {session:()=>Cloud.call("session"),logout:()=>Cloud.logout(),
      members:c=>Cloud.call("members",{company:c.id}),
      save:async(c,m,changes)=>{
        const {password,...fields}=changes;
        const data={...fields,company:c.id,username:fields.email,target:m?.id,version:m?.version};
        if(!m)return Cloud.call("create",{...data,password});
        const result=await Cloud.call("update",password?{...data,newPassword:password}:data);
        if(password&&!result?.passwordChanged)throw Error("حُفظت بيانات الموظف دون تغيير كلمة المرور. حدّث الصفحة وأعد المحاولة.");
      }};
  }
};
