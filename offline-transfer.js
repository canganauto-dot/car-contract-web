// The local HTML owns the document. Only the hosted application handles authentication.
const OfflineTransfer={
  param:"offline-upload",
  id(){const id=new URLSearchParams(location.search).get(this.param);return /^[\da-f-]{36}$/i.test(id||"")?id:null;},
  site(){return new URL(seed.uploadSite||"https://canganauto-dot.github.io/car-contract-web/");},
  control(getData,kind){
    const wrap=document.createElement("div"),frame=document.createElement("iframe"),retry=document.createElement("button");
    const label=()=>kind==="form"||getData()?.offlineSalesForm?"رفع الاستمارة إلى الموقع":getData()?.standaloneBook?"رفع الكتاب إلى الموقع":"رفع العقد إلى الموقع";
    wrap.className="offline-send";frame.title="رفع إلى الموقع";frame.dataset.offlineUpload="";frame.referrerPolicy="no-referrer";
    frame.snapshot=async()=>{
      const data=getData();if(!data)throw Error("اختر مستنداً أولاً.");
      if(data===d){commitDocumentInput();App.commitText();Services.saveCurrent(d);await Services.flush();}
      if(!data.recordId)throw Error("احفظ بيانات المستند أولاً.");
      return {kind:kind==="form"||data.offlineSalesForm?"form":"document",json:ContractFiles.pack(data)};
    };
    frame.updateLabel=()=>frame.contentWindow?.postMessage({type:"offline-label",label:label()},this.site().origin);
    retry.type="button";retry.textContent="إعادة الاتصال بالموقع";retry.hidden=true;
    const connect=()=>{retry.hidden=true;frame.hidden=false;frame.paired=false;frame.src=new URL("offline-send.html",this.site()).href;
      clearTimeout(frame.wait);frame.wait=setTimeout(()=>{if(!frame.paired){frame.hidden=true;retry.hidden=false;}},8000);};
    retry.onclick=connect;wrap.append(frame,retry);connect();return wrap;
  },
  installSender(){
    addEventListener("message",async e=>{
      if(e.origin!==this.site().origin)return;
      const frame=[...document.querySelectorAll("iframe[data-offline-upload]")].find(f=>f.contentWindow===e.source);
      if(!frame)return;const msg=e.data;
      if(msg?.type==="offline-control-ready"){clearTimeout(frame.wait);frame.paired=true;frame.hidden=false;frame.nextElementSibling.hidden=true;frame.updateLabel();}
      if(msg?.type==="offline-popup-blocked")Feedback.notice("اسمح بفتح نافذة الموقع ثم أعد الضغط على زر الرفع.");
      if(msg?.type==="offline-request"){
        const reply={type:"offline-snapshot",id:msg.id};
        try{reply.upload=await frame.snapshot();}catch(error){reply.error=error.message;}
        frame.contentWindow?.postMessage(reply,e.origin);
      }
    });
    const menu=$("documentActions");let control;
    menu.addEventListener("toggle",()=>{
      if(!menu.matches(":popover-open"))return;
      if(!control){control=this.control(()=>d);menu.append(control);}
      else control.querySelector("iframe").updateLabel();
    });
  },
  forEntry(entry){
    const dialog=document.createElement("dialog"),close=document.createElement("button");
    dialog.dir="rtl";dialog.ariaLabel="رفع إلى الموقع";close.textContent="رجوع";close.onclick=()=>dialog.close();
    dialog.append(this.control(()=>entry.data),close);dialog.onclose=()=>dialog.remove();document.body.append(dialog);dialog.showModal();
  },
  validate(upload){
    if(!upload||!["document","form"].includes(upload.kind)||typeof upload.json!=="string"||new Blob([upload.json]).size>15000000)
      throw Error("اختر ملف بيانات صالحاً بحجم لا يتجاوز ١٥ ميغابايت.");
    const file=JSON.parse(upload.json),raw=file?.data;
    if(file.format!=="contracts-data"||file.version!==1||file.origin!=="offline"||!raw||typeof raw!=="object"||Array.isArray(raw)||
       typeof raw.recordId!=="string"||!raw.recordId||raw.recordId.length>160||!raw.companyId||!raw.numberBranch)
      throw Error("بيانات المستند أو الشركة أو الفرع غير مكتملة.");
    if(raw.standaloneBook&&upload.kind==="form")throw Error("لا يمكن حفظ الكتاب كاستمارة مبيعات.");
    return raw;
  },
  async collect(id){
    const key="contract-transfer:"+id;
    const saved=sessionStorage.getItem(key);
    if(saved){const upload=JSON.parse(saved);this.validate(upload);return upload;}
    // Accept only the website's own visible send control as the opener.
    const opener=window.opener,control=new URL("offline-send.html",location.href);
    let trusted=false;try{trusted=opener&&opener.location.origin===control.origin&&opener.location.pathname===control.pathname;}catch{}
    if(!trusted)throw Error("افتح المستند من النسخة غير المتصلة واضغط «رفع إلى الموقع».");
    return new Promise((resolve,reject)=>{
      const done=()=>{clearTimeout(timer);removeEventListener("message",receive);};
      const timer=setTimeout(()=>{done();reject(Error("تعذّر استلام الملف. ارجع إلى النسخة غير المتصلة وأعد الرفع."));},25000);
      const receive=e=>{
        if(e.origin!==location.origin||e.source!==opener||e.data?.type!=="offline-file"||e.data.id!==id)return;
        done();
        try{if(e.data.error)throw Error(e.data.error);const upload=e.data.upload;this.validate(upload);
          // If this tab's storage quota is full, the local original can resend after a reload.
          try{sessionStorage.setItem(key,JSON.stringify(upload));}catch{}
          resolve(upload);
        }catch(error){reject(error);}
      };
      addEventListener("message",receive);opener.postMessage({type:"offline-ready",id},location.origin);
    });
  },
  async store(upload){
    const raw=this.validate(upload),company=Cloud.account.companies.find(c=>c.id===raw.companyId);
    if(!company||!company.branches.some(b=>b.name===raw.numberBranch))throw Error("لا يملك الحساب صلاحية الحفظ في شركة المستند وفرعه.");
    const restricted=company.role==="employee"&&["agent","finance","sales"].includes(company.department);
    if(restricted&&(upload.kind!=="form"||company.department!=="sales"))throw Error("لا يملك الحساب صلاحية حفظ هذا النوع من المستندات.");
    const data=normalizeData(raw);
    // Always create a private draft. The existing server operations handle exact retries
    // and reject a different payload if an online copy has since been edited or issued.
    if(upload.kind==="form"){
      const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode("offline-form/"+data.recordId));
      const bytes=new Uint8Array(digest).slice(0,16);bytes[6]=(bytes[6]&15)|80;bytes[8]=(bytes[8]&63)|128;
      const hex=Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");
      const id=hex.replace(/^(........)(....)(....)(....)(............)$/,"$1-$2-$3-$4-$5");
      // Keep the customer portrait with the form. Signed scans and verification belong to issued documents.
      for(const key of ["signedFile","pendingQr","verificationCodes","tableData"])delete data[key];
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
    return ["حُفظ"+(data.standaloneBook?" الكتاب":" العقد")+" في المسودات بالعدد "+data.number+".",...notes].join(" ");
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
    sessionStorage.removeItem("contract-transfer:"+id);window.opener?.postMessage({type:"offline-done",id},location.origin);
    history.replaceState(null,"",new URL("./",location.href));this.screen(message);
  },
  async finish(upload){
    const id=this.id();try{this.done(id,await this.store(upload));}catch(error){this.screen(error.message,true);}
  }
};
