const BranchNumbers = {
  queue:Promise.resolve(), keys:new Map(),
  get atPrint(){return Cloud.enabled&&!!Cloud.endpoint?.endsWith("/api/contract-access");},
  async send(data,mode,label="",prompt=true) {
    const branch=data.numberBranch || cfg.fixed.branch;
    if(!branch)throw Error("اختَر الفرع أولاً لحجز العدد.");
    if(Cloud.enabled){
      const deal=["verify","print_number"].includes(mode)?this.repeatFields(data):undefined;
      const document={standaloneBook:data.standaloneBook,contractType:data.contractType,templateId:data.templateId,
        printCompanyId:data.printCompanyId,bookNoCompany:data.bookNoCompany};
      const result=await Cloud.call("number",{company:data.companyId,branch,record:data.recordId,mode,label,prefix:"",expected:data.number||"",offline:!!data.offlineNumber,deal,
        ...(data.contractType||PrintPlan.isBook(data)?{document}:{}),
        ...(mode==="print_number"?{editRequested:!!(data.numberUnconfirmed||data.numberRequest)}:{})});
      data.numberBranch=branch;data.numberYear=result.numberYear||data.numberYear||this.year();return result.number;
    }
    const local=!seed.offline && SharedDefaults.enabled && !SharedDefaults.pages;
    const url=local ? "/_numbers" : !seed.offline && PagesTemplates.endpoint && new URL("numbers",PagesTemplates.endpoint).href;
    if(!url)throw Error("حجز عدد الفرع يحتاج اتصال بخدمة الأعداد. يمكنك الاحتفاظ بالمسودة.");
    const payload={branch,record:data.recordId,mode,label,prefix:"",
      start:Math.max(1,Number(cfg.fixed.nextNumber)||1),expected:data.number || "",offline:!!data.offlineNumber};
    let sentKey;
    const call=async()=>{
      const headers={"Content-Type":"application/json"};
      sentKey=this.keys.get(branch);
      if(!local && sentKey)headers.Authorization="Bearer "+sentKey;
      return fetch(url,{method:"POST",headers,body:JSON.stringify(payload),credentials:"omit",cache:"no-store",
        signal:AbortSignal.timeout(10000),redirect:"error"});
    };
    let response=await call();
    if(!local && response.status===401 && prompt){
      const key=await PagesTemplates.editorKey("رمز حجز الأعداد لفرع "+branch);
      if(!key)throw Error("بقيت المسودة بانتظار حجز العدد.");
      this.keys.set(branch,key);
      await this.registerExisting();
      response=await call();
    }
    const reply=await response.json();
    if(!response.ok){
      if(response.status===401 && sentKey && this.keys.get(branch)===sentKey)this.keys.delete(branch);
      throw Object.assign(Error(reply.error || "تعذّر تأكيد العدد لدى الفرع."),{status:response.status,current:reply.current});
    }
    data.numberBranch=branch;
    data.numberYear=reply.numberYear||data.numberYear||this.year();
    return reply.number;
  },
  year(data) {
    // No editable contract date is allowed to reset a counter.
    return Number(data?.numberYear) || (data?.number ? 2026 : Number(today().slice(0,4)));
  },
  taken(data,label) {
    return Services.library.entries.some(({data:other})=>other.recordId!==data.recordId &&
      (other.numberBranch||cfg.fixed.branch)===(data.numberBranch||cfg.fixed.branch) &&
      this.year(other)===this.year(data) && other.number===label);
  },
  async begin(data) {
    data.numberBranch ||= Cloud.enabled?Cloud.documentBranch(data.companyId):cfg.fixed.branch;
    if(this.atPrint)return;
    if(seed.offline){data.offlineNumber=true;data.numberYear=this.year();data.number=(await allocateNumber(data))+"-F";return;}
    try {data.number=await this.send(data,"claim");}
    catch(error){
      if(error.status===403)throw error;
      $("saveStatus").textContent=error.message;
    }
  },
  edit(data,value) {
    this.queue=this.queue.catch(()=>{}).then(async()=>{
      let label=normalizeDigits(value.trim());
      if((data.offlineNumber || seed.offline) && label && !label.endsWith("-F"))label+="-F";
      if(this.atPrint&&!data.number&&!data.offlineNumber){
        if(label&&!/^(?:[^/\\]{1,40}-)?[0-9]{1,9}$/.test(label))throw Error("راجع صيغة العدد.");
        if(data.numberRequest===value){
          data.numberRequest=label;
          data.numberUnconfirmed=!!label;
        }
        if(d===data){this.sync();saveDraft();}
        return;
      }
      if(seed.offline){
        data.numberYear=this.year(data);
        if(!label)label=(await allocateNumber(data))+"-F";
        if(!/^(?:[^/\\]{1,40}-)?[0-9]{1,9}-F$/.test(label))throw Error("عدد النسخة غير المتصلة غير صالح.");
        data.number=label;data.offlineNumber=true;reserveNumber(label,data);
      }else data.number=await this.send(data,"edit",label);
      if(data.numberRequest===value){data.numberRequest="";data.numberUnconfirmed=false;}
      if(d===data){render();saveDraft();}
    });
    return this.queue;
  },
  async verify(data,forPrint=false) {
    await this.queue.catch(()=>{});
    if(data.repeatFormId&&!Cloud.enabled)throw Error("افتح مسودة العقد المرتبط في الموقع للتحقق من اعتمادها قبل الإصدار.");
    if(forPrint && Cloud.enabled && (this.atPrint||!PrintPlan.isBook(data))){
      let label=normalizeDigits(String(data.numberUnconfirmed?data.numberRequest:(data.numberRequest||data.number||"")).trim());
      if(data.offlineNumber && label && !label.endsWith("-F"))label+="-F";
      data.number=await this.send(data,"print_number",label);
      data.numberRequest="";data.numberUnconfirmed=false;
      if(d===data){$("contractNumber").value=data.number;$("contractNumber").removeAttribute("aria-invalid");render();saveDraft();}
      return;
    }
    if(this.atPrint&&!data.number){
      if(data.repeatFormId)await this.send(data,"verify");
      return;
    }
    if(data.numberUnconfirmed || data.numberRequest)throw Error("صحّح العدد المدخل أو امسحه لحجز العدد التالي.");
    if(seed.offline){
      if(!Cloud.canCreateDocument(data))throw Error("هذا النموذج غير متاح ضمن الصلاحيات المحفوظة لهذا الفرع.");
      if(!data.number)await this.begin(data);
      if(!data.number.endsWith("-F"))data.number+="-F";
      data.offlineNumber=true;
      if(d===data){render();saveDraft();}
      return;
    }
    if(!data.number)data.number=await this.send(data,"claim");
    await this.send(data,"verify",String(data.number));
    if(d===data){render();saveDraft();}
  },
  async imported(data,offline,notice=message=>Feedback.notice(message)) {
    data.recordId ||= "contract-"+crypto.randomUUID();
    data.numberBranch ||= cfg.fixed.branch;
    if(Cloud.formsReady&&!Cloud.canCreateDocument(data))throw Error("هذا النموذج غير متاح ضمن صلاحيات الكتابة في فرعك.");
    if(offline || data.offlineNumber || /-F$/i.test(data.number)){
      data.offlineNumber=true;
      if(data.number)data.number=String(data.number).replace(/-F$/i,"")+"-F";
    }
    if(seed.offline){
      if(!Cloud.canCreateDocument(data))throw Error("هذا النموذج غير متاح ضمن الصلاحيات المحفوظة لهذا الفرع.");
      if(!data.offlineNumber){
        // An imported online reservation belongs to the server. Use a distinct
        // local draft, never its pending number change or its issued QR codes.
        data.recordId="offline-"+await PagesTemplates.hash(new TextEncoder().encode(data.recordId));
        data.numberRequest="";data.numberUnconfirmed=false;
        data.verificationCodes={};data.pendingQr=[];
        delete data.rewriteRevision;
        const label=normalizeDigits(String(data.number||"").trim());
        data.numberYear=this.year();
        data.number=label&&!this.taken(data,label+"-F")?label+"-F":"";
        data.offlineNumber=true;
      }
      if(!data.numberYear)data.numberYear=this.year();
      if(!data.number||this.taken(data,data.number))await this.begin(data);
      // A repeat request can be edited offline, but still needs online approval
      // before it can be printed. Keep the repeat link and the print guard.
      reserveNumber(data.number,data);return;
    }
    if(this.atPrint&&!data.number&&!data.offlineNumber)return;
    try{data.number=await this.send(data,"claim",String(data.number || ""));}
    catch(error){
      if(!data.offlineNumber || error.status!==409)throw error;
      if(error.current){data.number=error.current;return;}
      data.number=await this.send(data,"claim");
      await notice("حُجز لهذا المستند المستورد العدد "+data.number+" لأن عدده السابق مستخدم.");
    }
  },
  sync(input) {
    const locked=!d.recordId || !!d.rewriteRevision || App.mode==="design";
    const value=d.numberUnconfirmed?d.numberRequest:d.number;
    for(const field of input?[input]:document.querySelectorAll("[data-document-number]")){
      if(field.readOnly!==locked)field.readOnly=locked;
      if(this.atPrint)field.placeholder=d.number?"":"عند الطباعة";
      if(field!==document.activeElement&&field.value!==value)field.value=value||"";
      if(!d.numberUnconfirmed)field.removeAttribute("aria-invalid");
    }
  },
  bind(input=$("contractNumber")) {
    input.dataset.documentNumber="";
    input.dir="ltr";
    input.maxLength=50;
    input.title="عدد الفرع · اكتب عدداً لتغييره، أو امسحه لحجز التالي";
    this.sync(input);
    input.onfocus=()=>{if(!input.readOnly)input.select();};
    input.oninput=()=>{
      d.numberUnconfirmed=input.value!==d.number;
      d.numberRequest=d.numberUnconfirmed?input.value:"";
      this.sync();
    };
    input.onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();input.blur();}};
    input.onchange=()=>{
      const data=d, value=input.value;
      if(input.readOnly||!data.recordId||data.rewriteRevision)return;
      if(value===data.number){data.numberRequest="";data.numberUnconfirmed=false;this.sync();return;}
      this.edit(data,value).then(()=>input.removeAttribute("aria-invalid")).catch(error=>{if(data===d){input.setAttribute("aria-invalid","true");saveDraft();Feedback.error(error);}});
    };
  },
  readyToPrint(data) {
    if(data.repeatFormId&&!Cloud.enabled)return false;
    return !data.numberUnconfirmed && !data.numberRequest && !!data.number && (seed.offline && data.number.endsWith("-F") ||
      this.printing===this.signature(data));
  },
  repeatFields(data){
    return Object.fromEntries("contractType buyer buyerId externalBuyer externalBuyerId externalBuyerCompany vin car plate model color oldVin oldCar oldPlate oldModel oldColor total exchangePayer".split(" ").map(key=>[key,data[key]]));
  },
  repeatSignature(data){return data.repeatFormId?JSON.stringify(this.repeatFields(data)):"";},
  signature(data){return JSON.stringify([data.recordId,data.companyId,!!data.bookNoCompany,data.numberBranch,data.number,this.repeatSignature(data)]);},
  async registerExisting() {
    if(Cloud.enabled || seed.offline || !cfg.setupComplete || (!PagesTemplates.endpoint && SharedDefaults.pages))return;
    if(SharedDefaults.pages && !this.keys.has(cfg.fixed.branch))return;
    const items=[...Services.library.entries].sort((a,b)=>Number(b.kind==="printed")-Number(a.kind==="printed"));
    const seen=new Set();
    const synced=await getDB("branch-number-history") || {};
    for(const entry of items){
      const data=entry.data;
      if(!data?.number || !data.recordId || seen.has(data.recordId) || data.numberBranch && data.numberBranch!==cfg.fixed.branch)continue;
      seen.add(data.recordId);
      const branch=data.numberBranch || Services.library.configs?.[entry.configKey]?.fixed?.branch || cfg.fixed.branch;
      const mark=JSON.stringify([branch,data.number,entry.kind,data.offlineNumber || false]);
      if(synced[data.recordId]===mark)continue;
      try{await this.send({...data,numberBranch:branch},entry.kind==="printed"?"verify":"claim",String(data.number),false);synced[data.recordId]=mark;}
      catch(error){$("saveStatus").textContent=error.message;}
    }
    await putDB("branch-number-history",synced);
  }
};
