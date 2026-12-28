// The local HTML owns the document. Only the hosted application handles authentication.
const OfflineTransfer={
  param:"offline-upload",
  id(){const id=new URLSearchParams(location.search).get(this.param);return /^[\da-f-]{36}$/i.test(id||"")?id:null;},
  site(){return new URL(seed.uploadSite||"https://bakheet-contracts.pages.dev/");},
  send(data){
    if(!data)return;
    const site=this.site(),id=crypto.randomUUID(),url=new URL("./",site);
    url.searchParams.set(this.param,id);
    const target=window.open(url.href,"_blank");
    if(!target){Feedback.notice("اسمح بفتح نافذة الموقع، أو احفظ ملف JSON واستورده من الموقع.");return;}
    const payload=(async()=>{
      try{
        if(data===d){commitDocumentInput();App.commitText();Services.saveCurrent(data);await Services.flush();}
        if(!data.recordId)throw Error("احفظ بيانات المستند أولاً.");
        return {upload:{kind:data.offlineSalesForm?"form":"document",json:ContractFiles.pack(data)}};
      }catch(error){return {error:error.message};}
    })();
    const clear=()=>{clearInterval(watch);removeEventListener("message",receive);};
    const receive=async event=>{
      if(event.source!==target||event.origin!==site.origin||event.data?.id!==id)return;
      if(event.data.type==="offline-received"){clear();return;}
      if(event.data.type==="offline-ready")target.postMessage({type:"offline-file",id,...await payload},site.origin);
    };
    const watch=setInterval(()=>{if(target.closed)clear();},5000);
    addEventListener("message",receive);
  },
  installSender(){
    const menu=$("documentActions"),button=document.createElement("button");
    button.type="button";button.textContent="رفع إلى الموقع";button.onclick=()=>this.send(d);
    menu.append(button);
  },
  validate(upload){
    if(!upload||!["document","form"].includes(upload.kind)||typeof upload.json!=="string"||new Blob([upload.json]).size>15000000)
      throw Error("اختر ملف بيانات صالحاً بحجم لا يتجاوز ١٥ ميغابايت.");
    const file=JSON.parse(upload.json),raw=file?.data;
    if(file.format!=="contracts-data"||file.version!==1||file.origin!=="offline"||!raw||typeof raw!=="object"||Array.isArray(raw)||
       typeof raw.recordId!=="string"||!raw.recordId||raw.recordId.length>160||!raw.companyId||!raw.numberBranch)
      throw Error("بيانات المستند أو الشركة أو الفرع غير مكتملة.");
    if(PrintPlan.isBook(raw)&&upload.kind==="form")throw Error("لا يمكن حفظ الكتاب كاستمارة مبيعات.");
    return raw;
  },
  legacySender(){
    // Cloudflare serves the same control at /offline-send after a redirect.
    try{
      const sender=window.opener?.location.href;
      return ["offline-send.html","offline-send"].some(path=>sender===new URL(path,location.href).href);
    }catch{return false;}
  },
  async collect(id){
    const key="contract-transfer:"+id;
    const saved=sessionStorage.getItem(key);
    if(saved){const upload=JSON.parse(saved);this.validate(upload);return upload;}
    const opener=window.opener;
    if(!opener||window.top!==window)throw Error("افتح المستند من النسخة غير المتصلة واضغط «رفع إلى الموقع».");
    // Older offline editions send from the site's own control. New ones open the site from a local HTML file.
    const legacy=this.legacySender();
    return new Promise((resolve,reject)=>{
      const done=()=>{clearTimeout(timer);removeEventListener("message",receive);};
      const timer=setTimeout(()=>{done();reject(Error("تعذّر استلام الملف. ارجع إلى النسخة غير المتصلة وأعد الرفع."));},25000);
      const receive=e=>{
        if(e.source!==opener||e.data?.type!=="offline-file"||e.data.id!==id)return;
        if(legacy?e.origin!==location.origin:!["null","file://",location.origin].includes(e.origin))return;
        done();
        try{if(e.data.error)throw Error(e.data.error);const upload=e.data.upload;this.validate(upload);
          // If this tab's storage quota is full, the local original can resend after a reload.
          try{sessionStorage.setItem(key,JSON.stringify(upload));if(!legacy)opener.postMessage({type:"offline-received",id},e.origin===location.origin?location.origin:"*");}catch{}
          resolve(upload);
        }catch(error){reject(error);}
      };
      addEventListener("message",receive);opener.postMessage({type:"offline-ready",id},legacy?location.origin:"*");
    });
  },
  async confirm(id,upload){
    const key="contract-transfer:"+id,raw=this.validate(upload);
    if(sessionStorage.getItem(key)&&sessionStorage.getItem(key+":approved")==="1")return true;
    const host=$("startupThread"),old=[...host.childNodes],form=document.createElement("form");
    const heading=document.createElement("h1"),info=document.createElement("p"),yes=document.createElement("button"),cancel=document.createElement("button");
    heading.textContent="هل توافق على رفع الملف إلى الموقع؟";
    const kind=upload.kind==="form"?"استمارة":PrintPlan.isBook(raw)?"كتاب":"عقد";
    info.textContent=[kind,ContractFiles.customer(raw),raw.numberBranch,raw.number].filter(Boolean).join(" · ");
    yes.type="submit";yes.textContent="موافق، ارفع الملف";cancel.type="button";cancel.textContent="إلغاء";
    form.append(heading,info,yes,cancel);host.replaceChildren(form);host.classList.add("cloud-signin");document.body.inert=false;
    const accepted=await new Promise(resolve=>{form.onsubmit=e=>{e.preventDefault();resolve(true);};cancel.onclick=()=>resolve(false);});
    host.replaceChildren(...old);host.classList.remove("cloud-signin");document.body.inert=true;
    if(accepted){if(sessionStorage.getItem(key))sessionStorage.setItem(key+":approved","1");}
    else{sessionStorage.removeItem(key);sessionStorage.removeItem(key+":approved");location.replace(new URL("./",location.href));}
    return accepted;
  },
  async store(upload){
    const raw=this.validate(upload),company=Cloud.account.companies.find(c=>c.id===raw.companyId);
    if(!Cloud.writingBranches(company).some(b=>b.name===raw.numberBranch))throw Error("لا يملك الحساب صلاحية الكتابة في فرع المستند.");
    const restricted=company.role==="employee"&&["agent","finance","sales","hr"].includes(company.department);
    if(restricted&&(upload.kind!=="form"||company.department!=="sales"))throw Error("لا يملك الحساب صلاحية حفظ هذا النوع من المستندات.");
    const data=normalizeData(raw);
    Cloud.applyBranchBrand(data);
    // Always create a private draft. The existing server operations handle exact retries
    // and reject a different payload if an online copy has since been edited or issued.
    if(upload.kind==="form"){
      const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode("offline-form/"+data.recordId));
      const bytes=new Uint8Array(digest).slice(0,16);bytes[6]=(bytes[6]&15)|80;bytes[8]=(bytes[8]&63)|128;
      const hex=Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");
      const id=hex.replace(/^(........)(....)(....)(....)(............)$/,"$1-$2-$3-$4-$5");
      // Keep the customer portrait with the form. Signed scans and verification belong to issued documents.
      for(const key of ["offlineSalesForm","signedFile","pendingQr","verificationCodes","tableData"])delete data[key];
      if(data.customerPhoto)data.customerPhoto=await Services.portraitJPEG(data.customerPhoto);
      const result=await Cloud.call("form_save",{id,company:raw.companyId,branch:raw.numberBranch,version:0,data});
      if(!Number.isSafeInteger(result?.version))throw Error("تعذّر تأكيد حفظ الاستمارة.");
      return "حُفظت الاستمارة في مسودات المبيعات.";
    }
    delete data.offlineSalesForm;
    const notes=[];
    await BranchNumbers.imported(data,true,message=>notes.push(message));
    await DocumentQR.registerPending(data,undefined,message=>notes.push(message));
    const result=await Cloud.call("draft",{company:data.companyId,record:data.recordId,version:0,data});
    if(!Number.isSafeInteger(result?.version))throw Error("تعذّر تأكيد حفظ المستند.");
    return ["حُفظ"+(PrintPlan.isBook(data)?" الكتاب":" العقد")+" في المسودات بالعدد "+data.number+".",...notes].join(" ");
  },
  // Route a transfer to an already signed-in tab without copying its access or refresh tokens.
  listen(){
    navigator.serviceWorker?.addEventListener("message",event=>{
      if(!event.ports[0]||!["offline-account","offline-connect"].includes(event.data?.type))return;
      const port=event.ports[0],user=Cloud.tokens&&startReady?Cloud.account?.userId:null;
      if(event.data.type==="offline-account"){port.postMessage({user});port.close();return;}
      if(!user||event.data.user!==user){port.postMessage({login:true});port.close();return;}
      port.postMessage({ready:true});
      port.onmessage=async e=>{
        try{
          if(!Cloud.tokens||Cloud.account.userId!==user){port.postMessage({login:true});return;}
          const message=await this.store(e.data);port.postMessage({message});
        }catch(error){port.postMessage(error.status===401?{login:true}:{error:error.message});}finally{port.close();}
      };
    });
  },
  async peer(upload){
    let worker;
    try{worker=(await navigator.serviceWorker?.getRegistration("./"))?.active;}catch{return null;}
    if(!worker)return null;
    const channel=new MessageChannel();
    return new Promise((resolve,reject)=>{
      let timer;const end=()=>{clearTimeout(timer);channel.port1.close();};
      const timeout=(ms,fn)=>{clearTimeout(timer);timer=setTimeout(()=>{end();fn();},ms);};
      timeout(2600,()=>resolve(null));
      channel.port1.onmessage=e=>{
        if(e.data?.ready){timeout(90000,()=>reject(Error("لم يصل تأكيد الحفظ. يمكنك إعادة المحاولة.")));channel.port1.postMessage(upload);return;}
        end();if(e.data?.error)reject(Error(e.data.error));else resolve(e.data?.message||null);
      };
      worker.postMessage({type:"offline-find-account"},[channel.port2]);
    });
  },
  screen(message,failed=false){
    document.documentElement.setAttribute("data-starting","");document.body.inert=false;
    const host=$("startupThread"),form=document.createElement("form"),title=document.createElement("h1"),info=document.createElement("p"),go=document.createElement("button");
    host.classList.add("cloud-signin");title.textContent=failed?"تعذّر رفع المستند":"تم الرفع إلى الموقع";info.textContent=message;
    go.type="button";go.textContent="فتح الموقع";go.onclick=()=>location.replace(new URL("./",location.href));
    form.append(title,info);
    if(failed){const retry=document.createElement("button");retry.type="button";retry.textContent="إعادة المحاولة";retry.onclick=()=>location.reload();form.append(retry);}
    form.append(go);host.replaceChildren(form);
  },
  done(id,message){
    sessionStorage.removeItem("contract-transfer:"+id);sessionStorage.removeItem("contract-transfer:"+id+":approved");
    try{if(this.legacySender())window.opener.postMessage({type:"offline-done",id},location.origin);}catch{}
    history.replaceState(null,"",new URL("./",location.href));this.screen(message);
  },
  async finish(upload){
    const id=this.id();try{this.done(id,await this.store(upload));}catch(error){this.screen(error.message,true);}
  }
};
