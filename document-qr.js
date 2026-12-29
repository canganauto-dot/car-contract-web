/* Public QR snapshots are issued by the server. A scan URL contains only its UUID. */
const DocumentQR={
  uuid:/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
  labels:{buyer:"المشتري",vin:"الشاصي",number:"العدد",date:"التاريخ",car:"المركبة",plate:"اللوحة",model:"الموديل",color:"اللون",shortCompany:"الشركة",manager:"المدير المفوض",organizer:"المنظّم",cashTransferNote:"ملاحظة نقل الملكية"},
  clean(source){
    const result={};
    for(const [key,v] of Object.entries(source||{})){
      if(!/^[-\d]{1,12}$/.test(key)||!this.uuid.test(v?.id)||typeof v.signature!=="string"||v.signature.length>=80000)continue;
      const code={id:v.id,signature:v.signature,local:v.local===true,pending:v.pending===true};
      if(v.appOnly===true)code.appOnly=true;
      if(this.uuid.test(v.change))code.change=v.change;
      if(v.privateUnverified===true){
        code.privateUnverified=true;
        if(typeof v.registeredSignature==="string"&&v.registeredSignature.length<80000)code.registeredSignature=v.registeredSignature;
      }
      result[key]=code;
    }
    return result;
  },
  mandatory(page){return page.id===0||page.sourcePage===0||page.id===12001||page.sourcePage===12001||/نقل\s+(?:ال)?ملكية/.test(page.name||"")||!!this.parties(page);},
  parties(page){
    if(!page)return null;
    const titles=[page.name,cfg.letterTemplates?.find(t=>String(t.id)===String(page.id))?.name];
    if(page.sourcePage!=null)titles.push(cfg.letterTemplates?.find(t=>String(t.id)===String(page.sourcePage))?.name);
    for(const title of titles){
      const name=String(title||"").replace(/[\u064b-\u065f\u0640]/g,"");
      if(!/نقل\s+(?:ال)?ملكية/.test(name))continue;
      if(/تجار|تاجر/.test(name))return {externalBuyer:"التاجر",buyer:"المشتري"};
      if(/من\s+(?:ال)?زبون|زبون\s+(?:إلى|الى|ل)[آأا]خر/.test(name))return {externalBuyer:"المشتري القديم",buyer:"الزبون الجديد"};
    }
    if(page.id===12004||page.sourcePage===12004||page.sheetCode==="sheet-12004nim")return {externalBuyer:"التاجر",buyer:"المشتري"};
    if(page.id===12001||page.sourcePage===12001||page.sheetCode==="ownership-customer-transfer")
      return {externalBuyer:"المشتري القديم",buyer:"الزبون الجديد"};
    return null;
  },
  transferBook(data){
    const key=data?.standaloneBook;
    return key!=null && key!=="" && key!==false && this.mandatory({id:Number(key),name:data.bookTitle});
  },
  selection(page,node){
    const saved=[page?.qrFields,node?.qrFields].find(Array.isArray);
    if(saved)return saved.filter(key=>key!=="transferAddressee");
    return page&&this.mandatory(page)
      ?["number","buyer","car","plate","vin","cashTransferNote","organizer"]:["buyer","vin"];
  },
  make(page){
    const n={id:"verification-"+page.id,type:"image",name:"رمز التحقق",binding:"documentQR",w:30,h:30,x:12,y:101,z:50,fit:"contain",lockAspect:true,qrFields:[...this.selection(page)]};
    const obstacles=page.nodes.filter(o=>o.w<200&&o.h<275&&!o.firstFormHeader);
    for(let y=42;y<=243;y+=4)for(const x of [10,170,48,132,90]){
      if(!obstacles.some(o=>x<o.x+o.w+2&&x+32>o.x&&y<o.y+o.h+2&&y+32>o.y))return {...n,x,y};
    }
    return n;
  },
  ensure(page){
    const codes=page.nodes.filter(n=>n.binding==="documentQR");
    if(codes.length>1){
      // A placeholder with no disclosure settings must not discard the configured node.
      const keep=codes.find(n=>Array.isArray(n.qrFields))||codes[0];
      page.nodes=page.nodes.filter(n=>n===keep||n.binding!=="documentQR");
    }else if(!codes.length&&!page.qrRemoved&&this.mandatory(page))page.nodes.push(this.make(page));
  },
  remove(page){
    const existing=page.nodes.find(n=>n.binding==="documentQR");
    if(existing)page.qrFields=[...this.selection(page,existing)];
    page.qrRemoved=true;
    page.nodes=page.nodes.filter(n=>n.binding!=="documentQR");
  },
  options(page,selected=[]){
    const all={...this.labels},names={...cfg.variableLabels,...App.scene?.variableLabels};
    for(const key of [...documentVariables(page),...selected])if(/^[A-Za-z][A-Za-z0-9_]{0,64}$/.test(key)&&!Object.hasOwn(all,key))all[key]=FieldStudio.label(key,names[key]);
    return {...all,...this.parties(page)};
  },
  dialog(title){
    const dlg=document.createElement("dialog");dlg.className="template-dialog verification-dialog";dlg.dir="rtl";
    const h=document.createElement("h3");h.textContent=title;dlg.append(h);document.body.append(dlg);dlg.onclose=()=>dlg.remove();return dlg;
  },
  button(title,fn){const b=document.createElement("button");b.type="button";b.textContent=title;b.onclick=fn;return b;},
  settings(editor){
    editor.commitText();const p=editor.current();if(!p)return;
    const current=p.nodes.find(n=>n.binding==="documentQR"),dlg=this.dialog("الباركود · "+p.name);
    const dealerBook=this.parties(p)?.externalBuyer==="التاجر"&&String(d.standaloneBook)===String(p.id);
    const note=document.createElement("p");note.textContent=dealerBook
      ?"عند اعتماد التصميم تظهر الخانات المحددة عند مسح باركود هذا الكتاب، بما في ذلك نسخه المطبوعة سابقاً."
      :"المعلومات التي تظهر للزائر عند مسح الرمز";dlg.append(note);
    const grid=document.createElement("div");grid.className="qr-choices";
    const parties=this.parties(p)||{},selected=this.selection(p,current);
    for(const [key,label] of Object.entries(this.options(p,selected))){const l=document.createElement("label"),i=document.createElement("input");i.type="checkbox";i.value=key;i.disabled=Object.hasOwn(parties,key);i.checked=i.disabled||selected.includes(key);l.append(i,document.createTextNode(label));grid.append(l);}
    const lock=document.createElement("input"),setting=document.createElement("label");lock.type="checkbox";lock.checked=(p.qrAppOnly??current?.qrAppOnly)!==false;
    setting.append(lock,document.createTextNode("قفل الباركود · القراءة داخل التطبيق فقط"));dlg.append(setting);
    const foot=document.createElement("footer");
    foot.append(this.button(current?"حفظ":"إضافة باركود",()=>{const fields=[...grid.querySelectorAll(":checked")].map(i=>i.value);
      if(fields.length>24){note.textContent="اختر 24 خانة كحد أقصى.";return;}
      const page=editor.current(p.id);
      if(!page||page.id!==p.id)return;
      editor.checkpoint();
      page.qrFields=fields;page.qrAppOnly=lock.checked;
      const n=page.nodes.find(node=>node.binding==="documentQR")||this.make(page);
      if(!page.nodes.includes(n))page.nodes.push(n);
      delete page.qrRemoved;n.qrFields=[...fields];n.qrAppOnly=lock.checked;editor.selection=new Set([n.id]);editor.render();editor.persist();dlg.close();
      $("saveStatus").textContent=dealerBook?"حُفظ اختيار الخانات. اعتمد التصميم لتحديث نتيجة المسح.":"حُفظ اختيار الحقول في المسودة. اعتمد التصميم لتطبيقه على الإصدارات الجديدة."; }));
    if(current)foot.append(this.button("حذف الباركود",()=>{editor.checkpoint();this.remove(p);editor.selection.clear();editor.render();editor.persist();dlg.close();}));
    foot.append(this.button("إلغاء",()=>dlg.close()));dlg.append(grid,foot);dlg.showModal();
  },
  scanUrl(code){if(code.appOnly)return code.id;return code.local?"http://127.0.0.1:8088/?verify="+code.id:"https://bakheet-contracts.pages.dev/reader/?id="+code.id;},
  cache:new Map(),
  picture(code){
    const url=this.scanUrl(code);if(this.cache.has(url))return this.cache.get(url);
    const qr=qrcode(0,"M");qr.addData(url);qr.make();const size=qr.getModuleCount(),canvas=document.createElement("canvas"),k=6;
    canvas.width=canvas.height=(size+8)*k;const g=canvas.getContext("2d");g.fillStyle="white";g.fillRect(0,0,canvas.width,canvas.height);g.fillStyle="black";
    for(let y=0;y<size;y++)for(let x=0;x<size;x++)if(qr.isDark(y,x))g.fillRect((x+4)*k,(y+4)*k,k,k);
    const src=canvas.toDataURL("image/png");if(this.cache.size>=64)this.cache.delete(this.cache.keys().next().value);this.cache.set(url,src);return src;
  },
  mark(el,code,ready=true){
    const img=new Image();img.alt="باركود تحقق";img.src=this.picture(code);img.style.cssText="width:100%;height:100%;object-fit:contain;image-rendering:pixelated";el.replaceChildren(img);
    if(ready)el.dataset.issued=code.id;
    else{delete el.dataset.issued;img.title="تبقى بيانات الباركود السابقة حتى تأكيد الاستبدال.";}
    if(code.pending){const status=document.createElement("small");status.className="qr-pending";status.textContent="بانتظار التسجيل";el.append(status);}},
  draw(el,n,pageId,values,frozen,page){
    const labels=this.labels,parties=this.parties(page)||{};
    const selected=this.selection(page,n),keys=[...new Set([...Object.keys(parties),...selected])];
    const field=(key,label)=>{
      let value=String(values[key]??"").replace(/[\u2066-\u2069]/g,"");
      if(key==="plate"&&!value.trim())value=String(d.bookValues?.plate||d.plate||"").replace(/[\u2066-\u2069]/g,"");
      return {key,label:label||String(FieldStudio.label(key,labels[key])).slice(0,80),value};
    };
    const fields=keys.map(key=>field(key,parties[key]));
    if(parties.externalBuyer&&(d.pendingQr?.length||d.verificationCodes?.[pageId]?.privateUnverified))
      el.dataset.previousQrFields=JSON.stringify(selected.map(key=>field(key)));
    const payload={company:d.companyId,printCompanyId:d.printCompanyId,bookNoCompany:d.bookNoCompany,
      branch:d.numberBranch||cfg.fixed.branch,record:d.recordId,sheet:ContractTemplates.scopeKey()+"/"+pageId,fields};
    if((page?.qrAppOnly??n.qrAppOnly)!==false)payload.appOnly=true;
    if(page&&this.mandatory(page)){
      payload.ownership=true;
      payload.vehicleVin=String(d.vin||"").trim().toUpperCase();
      if(this.transferBook(d)||String(d.standaloneBook)===String(pageId))payload.transferBook=String(d.standaloneBook);
      payload.letter=Object.entries(labels).filter(([key])=>!keys.includes(key)).map(([key,label])=>({key,label,value:field(key,label).value.slice(0,2000)}));
      // A customer transfer can put its only QR on the attached regular letter.
      // Keep these snapshots private, independent of the public field selection.
      const remember=(key,label)=>{
        if(!keys.includes(key))payload.letter.push({key,label,value:field(key,label).value.slice(0,2000)});
      };
      if(printedCompany(d)===BranchBrands.cars&&!d.bookNoCompany)remember("company","الشركة");
      if(String(d.standaloneBook)==="12001")remember("externalBuyer","المشتري القديم");
    }
    el.dataset.qrPayload=JSON.stringify(payload);el.dataset.qrPage=pageId;
    const code=d.verificationCodes?.[pageId];
    if(code&&(frozen||code.signature===el.dataset.qrPayload)){this.mark(el,code);return;}
    // Keep the printed symbol in the preview. Only the server can stage its
    // updated fields, so do not mark this page ready for printing yet.
    if(code&&d.rewriteRevision&&payload.ownership&&!code.pending){this.mark(el,code,false);return;}
    const placeholder=document.createElement("span");placeholder.className="qr-placeholder";placeholder.textContent=d.rewriteRevision&&payload.ownership?"QR · عند الاستبدال":"QR · عند الإصدار";el.append(placeholder);
  },
  selected(){return [...$("pages").querySelectorAll("[data-qr-payload]")].filter(el=>Schedule.enabled(Number(el.closest(".paper").dataset.page)));},
  needsIssue(){return this.selected().some(el=>!el.dataset.issued);},
  async issue(elements,data){
    const pages=Array.from(elements,el=>({el,p:JSON.parse(el.dataset.qrPayload)}));
    const book=data.standaloneBook===false?"":String(data.standaloneBook??"");
    // A two-page transfer may carry its only QR on an attachment. Send all
    // selected QR positions, including unchanged ones, in a stable order.
    const transferPages=data.rewriteRevision&&book
      ?[...new Set(pages.filter(({p})=>p.ownership).map(({el})=>String(el.dataset.qrPage)))]
        .sort((a,b)=>Number(b===book)-Number(a===book))
      :undefined;
    for(const {el,p} of pages){
      if(el.dataset.issued)continue;
      p.record=data.recordId||p.record;
      if(!Cloud.enabled&&!p.record)p.record=data.recordId="contract-"+crypto.randomUUID();
      if(!p.branch?.trim())throw Error("اختر فرع المستند قبل إصدار الباركود.");
      if(!p.record)throw Error("احفظ المستند قبل إصدار الباركود.");
      if(p.fields.length>24)throw Error("عدد خانات الباركود يتجاوز 24 مع أسماء الأطراف. قلّل الخانات الاختيارية في إعدادات الباركود.");
      if(p.fields.some(f=>f.value.length>2000))throw Error("إحدى قيم الباركود تتجاوز 2000 حرف.");
      const id=el.dataset.qrPage,signature=JSON.stringify(p),existing=data.verificationCodes?.[id];
      if(existing?.signature===signature){this.mark(el,existing);continue;}
      if(!Cloud.enabled){
        const ledger=data.pendingQr||=[],previous=ledger.find(q=>q.signature===signature);
        const code=previous||{id:crypto.randomUUID(),signature,appOnly:p.appOnly===true,local:!!seed.localQr,pending:true};
        if(!previous)ledger.push(code);data.pendingQr=ledger;(data.verificationCodes||={})[id]=code;this.mark(el,code);continue;
      }
      // The revision guards the request, not the printable data. Never attach
      // it to the signature or an imported offline receipt.
      const baseRevision=p.ownership&&data.rewriteRevision;
      const r=await Cloud.call("qr_issue",baseRevision?{...p,baseRevision,transferPages}:p);
      if(!this.uuid.test(r?.id))throw Error("تعذّر تأكيد إصدار الرمز.");
      if(baseRevision&&data.rewriteRevision!==baseRevision)throw Error("تغيّر المستند أثناء تحديث الباركود. أعد فتحه من الأرشيف.");
      if(data.recordId!==p.record||data.companyId!==p.company)throw Error("تغيّرت شركة المستند أثناء إصدار الباركود. أعد الطباعة.");
      if(p.appOnly&&r.appOnly!==true)throw Error("حدّث خدمة الباركود قبل طباعة رمز مقفل.");
      const code={id:r.id,signature,appOnly:r.appOnly===true,...(r.change?{change:r.change}:{}),local:new URL(Cloud.endpoint).hostname==="127.0.0.1"};
      (data.verificationCodes||={})[id]=code;this.mark(el,code);
    }
  },
  matchesHistoricalPrint(issued,element){
    const current=JSON.parse(element.dataset.qrPayload);
    if(["record","company","branch","sheet"].some(key=>issued[key]!==current[key]))return false;
    // The server verified the original public receipt. Match its selected fields,
    // even when the current template selects a different set. The workstation
    // organizer and the reserved offline number can change during import.
    const alternatives=element.dataset.previousQrFields?JSON.parse(element.dataset.previousQrFields):[];
    const values=[...current.fields,...(current.letter||[]),...alternatives];
    return issued.fields.every(field=>values.some(now=>now.key===field.key&&now.label===field.label&&
      (now.value===field.value||field.key==="organizer"||field.key==="number")));
  },
  async registerPending(data,config,notice=message=>Feedback.notice(message)){
    const savedCodes=Object.values(data.verificationCodes||{});
    let warn=savedCodes.some(code=>code.privateUnverified);
    const local=Cloud.enabled && new URL(Cloud.endpoint).hostname==="127.0.0.1";
    const pending=data.pendingQr||[];
    const retries=savedCodes.filter(v=>v.privateUnverified&&!pending.some(q=>q.id===v.id));
    let rendered;
    for(const code of Cloud.enabled ? pending.concat(retries) : []){
      if(!!code.local!==local)throw Error("ملف الباركود تابع لبيئة مختلفة. استورده في الموقع الذي صدرت منه نسخته.");
      const registeredSignature=code.registeredSignature||code.signature;
      const p=JSON.parse(registeredSignature);if(!p.record||p.record!==data.recordId)throw Error("بيانات الباركود لا تطابق رقم المستند.");
      const registered=await Cloud.call("qr_issue",{...p,reserved:code.id,acceptPublicOnly:true,historicalOnly:savedCodes.some(saved=>saved.id===code.id&&saved.privateUnverified)});if(registered.id!==code.id||p.appOnly&&registered.appOnly!==true)throw Error("تعذّر تسجيل الرمز المطبوع.");
      if(registered.privateUnverified){
        warn=true;
        rendered??=await ArchiveOutput.readyPapers({kind:"draft",data,config},false);
        const match=[...rendered.querySelectorAll("[data-qr-payload]")].find(el=>this.matchesHistoricalPrint(p,el));
        if(!match)throw Error("الحقول العامة للمستند لا تطابق السجل التاريخي للرمز المطبوع.");
        const previous=data.verificationCodes[match.dataset.qrPage];
        if(previous && previous.id!==code.id)throw Error("رمز المستند لا يطابق الرمز التاريخي المطبوع.");
        // Reuse this UUID for the imported print. Future edits still invalidate its signature.
        data.verificationCodes[match.dataset.qrPage]={id:code.id,signature:match.dataset.qrPayload,registeredSignature,local,appOnly:registered.appOnly===true,pending:false,privateUnverified:true};
      }
      for(const saved of savedCodes)if(saved.id===code.id){
        saved.pending=false;
      }
    }
    if(Cloud.enabled)data.pendingQr=[];
    if(warn)await notice("تنبيه: السجل التاريخي لهذا الرمز يتضمن الحقول العامة فقط. تعذّر التحقق تاريخياً من الحقول الخاصة الواردة في الملف. تبقى حالة الرمز كما هي.");
  },
  async issueSelected(){
    document.activeElement?.blur();flushInputPreview();App.commitText();const data=d,identity=BranchNumbers.signature(data);
    const scoped=el=>{const p=JSON.parse(el.dataset.qrPayload);return p.company===data.companyId && p.record===data.recordId && p.branch===(data.numberBranch||cfg.fixed.branch);};
    let elements=this.selected();
    if(elements.some(el=>!scoped(el))){render({persist:false});DocumentInk.drain();elements=this.selected();}
    if(elements.some(el=>!scoped(el)))throw Error("تعذّر تحديث الباركود للشركة المختارة. أعد فتح المستند.");
    if(!elements.length)return;
    await this.issue(elements,data);
    if(d!==data||BranchNumbers.signature(data)!==identity)throw Error("تغيّر المستند المفتوح أثناء الإصدار.");
    if(elements.some(el=>!el.isConnected)){render();if(this.needsIssue())throw Error("تغيّرت بيانات الكتاب أثناء الإصدار. راجعها وأعد الطباعة.");}
    Services.saveCurrent(data);await Services.flush();await Promise.all(this.selected().flatMap(el=>[...el.querySelectorAll("img")].map(img=>img.decode())));
    $("saveStatus").textContent=data.pendingQr?.length?"الباركود بانتظار استيراد ملف JSON في الموقع":
      data.rewriteRevision&&elements.some(el=>data.verificationCodes?.[el.dataset.qrPage]?.change)
        ?"تتحدّث بيانات الباركود عند تأكيد الاستبدال.":"باركود التحقق جاهز";
  },
  verifyLocal(){
    location.replace("./reader/?id="+encodeURIComponent(new URLSearchParams(location.search).get("verify")||""));
  }
};
