// Static deployments read the published build. An optional HTTPS service stores later approvals.
const PagesTemplates = {
  request(url,options={}) {
    return fetch(url,{cache:"no-store",credentials:"omit",redirect:"error",
      signal:AbortSignal.timeout(15000),...options});
  },
  async hash(bytes) {
    const digest=await crypto.subtle.digest("SHA-256",bytes);
    return Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,"0")).join("");
  },
  async baseHash(scope) {
    if(!this.hashes.has(scope)){
      const design=this.base.design, layout=design.documentLayouts?.[scope] || {};
      const effective=Object.fromEntries(ContractTemplates.layoutKeys.map(k=>[k,layout[k] ?? design[k]]));
      effective.contractTemplates=effective.contractTemplates?.filter(t=>scope==="contract:"+t.id);
      this.hashes.set(scope,await this.hash(new TextEncoder().encode(JSON.stringify(effective))));
    }
    return this.hashes.get(scope);
  },
  async descriptor() {
    const response=await this.request("assets/template-sync.json");
    if(!response.ok)throw Error("تعذرت قراءة إصدار القوالب المنشور.");
    const {build,endpoint}=await response.json();
    if(!/^[a-f0-9]{64}$/.test(build))throw Error("إصدار القوالب غير صالح.");
    if(endpoint){
      const url=new URL(endpoint);
      if(url.username || url.password || url.search || url.hash ||
          !(url.protocol==="https:" || url.protocol==="http:" && ["localhost","127.0.0.1"].includes(url.hostname)))
        throw Error("عنوان خدمة التصاميم غير صالح.");
    }
    return {build,endpoint:Cloud.enabled ? Cloud.endpoint : endpoint};
  },
  approvedKey(){
    return "approved-layouts:"+JSON.stringify([Cloud.endpoint,Cloud.storageKey()]);
  },
  async approvedLayouts(key) {
    // Only send opaque version IDs. Authorization and the set of available
    // scopes are checked by the server on every load, including a warm start.
    let cached=this.latest;
    if(!cached?.versions){
      try{
        const saved=await getDB(key);
        if(saved?.json && await this.hash(new TextEncoder().encode(saved.json))===saved.hash)
          cached=JSON.parse(saved.json);
      }catch{} // Private browsing or an unreadable cache uses a full fetch.
    }
    const known=cached?.versions||{};
    const response=await Cloud.call("layouts",{layoutVersions:known,printBuild:this.build});
    if(!response?.versions)return response; // Older deployments return the full set.
    const entries=[];
    for(const [scope,id] of Object.entries(response.versions)){
      const record=response.layouts[scope] ?? (known[scope]===id && cached?.layouts?.[scope]);
      if(!record?.layout)return Cloud.call("layouts");
      entries.push([scope,record]);
    }
    const result={...response,layouts:Object.fromEntries(entries)};
    const changed=cached?.revision!==result.revision || Object.keys(response.layouts).length ||
      Object.keys(known).length!==entries.length;
    if(changed && typeof putDB==="function"){
      const json=JSON.stringify(result);
      const hash=await this.hash(new TextEncoder().encode(json));
      if(key===this.approvedKey())putDB(key,{json,hash}).catch(()=>{});
    }
    return result;
  },
  async read(previous) {
    const initial=Cloud.enabled&&!this.build&&document.querySelector('meta[name="contract-seed-build"]')?.content;
    const {build,endpoint}=initial?{build:initial,endpoint:Cloud.endpoint}:await this.descriptor();
    if(this.build!==build){
      if(document.querySelector('meta[name="contract-seed-build"]')?.content===build){
        this.base=seed.config;
      }else{
        const url="assets/js/seed.js?v="+build.slice(0,12);
        const cached=await this.request(url,{mode:"same-origin",cache:"only-if-cached"}).catch(()=>null);
        let bytes=cached?.ok ? await cached.arrayBuffer() : null;
        if(!bytes || await this.hash(bytes)!==build){
          const response=await this.request("assets/js/seed.js?v="+build);
          if(!response.ok)throw Error("تعذرت قراءة التصاميم المنشورة.");
          bytes=await response.arrayBuffer();
          if(await this.hash(bytes)!==build)throw Error("تحديث ملفات القوالب جارٍ. ستُعاد المحاولة تلقائياً.");
        }
        const script=new TextDecoder().decode(bytes), start="const ContractSeed=", end=script.indexOf(";\nconst ContractAssets=");
        if(!script.startsWith(start) || end<0)throw Error("ملف القوالب غير صالح.");
        this.base=JSON.parse(script.slice(start.length,end)).config;
      }
      this.build=build;
      this.hashes=new Map();
    }
    if(this.endpoint!==endpoint){this.endpoint=endpoint;this.latest=null;}
    if(Cloud.enabled){
      const key=this.approvedKey();
      if(this.cacheKey!==key){this.cacheKey=key;this.latest=null;previous=null;}
      // Print editions can be registered without changing the template revision.
      if(previous&&this.latest&&this.latest.printAvailable!==false&&previous===build+":"+this.latest.revision){
        const head=await Cloud.request("layout_revision");if(String(head)===String(this.latest.revision))return null;
      }
      const layouts=await this.approvedLayouts(key);
      if(this.cacheKey!==key || key!==this.approvedKey())
        throw Error("تغيّرت صلاحيات الحساب. أعد تحميل القوالب.");
      // A brand-only update also advances the layout head. Refresh its matching
      // profile before installing the revision, without polling full images.
      if(Cloud.company?.layoutRevision!=null && Cloud.company.layoutRevision!==layouts.revision){
        const user=Cloud.account.userId, account=await Cloud.request("session");
        if(account?.userId!==user||user!==Cloud.account?.userId)throw Error("تغيّرت جلسة الدخول.");
        Cloud.setAccount(account);
        if(Cloud.company.layoutRevision!==layouts.revision||key!==this.approvedKey())
          throw Error("تغيّرت صور الشركة أثناء التحديث. أعد المحاولة.");
      }
      this.latest=layouts;
    }else if(endpoint){
      const headers=this.latest?{"If-None-Match":'"'+this.latest.revision+'"'}:{};
      const response=await this.request(endpoint,{headers});
      if(response.status!==304){
        if(!response.ok)throw Error("تعذّر الاتصال بخدمة اعتماد التصاميم.");
        const data=await response.json();
        if(!data.revision || !data.layouts || typeof data.layouts!=="object")throw Error("استجابة خدمة التصاميم غير صالحة.");
        this.latest=data;
      }
    }
    const revision=build+":"+(this.latest?.revision || "0");
    if(previous===revision)return null;
    const base=clone(this.base);
    for(const [scope,record] of Object.entries(this.latest?.layouts || {})){
      if(!/^(?:contract|book):/.test(scope))continue;
      const layout=record.layout;
      if(scope==="contract:image-library"){
        if(layout?.imageLibrary)Object.assign(base,clone(layout.imageLibrary),{imageSeparationVersion:1});
        continue;
      }
      // The catalog controls visibility, independently of changes to bundled designs.
      if(scope===SheetLibrary.catalogScope){
        if(Array.isArray(layout?.retiredTemplates))(base.design.documentLayouts ||= {})[scope]={
          pages:[],retiredTemplates:layout.retiredTemplates,retiredAt:layout.retiredAt||{},bookColors:layout.bookColors||{},variableRules:layout.variableRules,
        };
        continue;
      }
      if(record.baseHash!==await this.baseHash(scope))continue;
      (base.design.documentLayouts ||= {})[scope]=clone(layout);
      for(const {id,name,addedFor} of layout.pages || []){
        if(addedFor)continue;
        if(id>8 && !(base.extraPages || []).some(p=>p.id===id))
          (base.extraPages ||= []).push({id,name});
      }
      if(scope.startsWith("contract:template-")){
        const template=layout.contractTemplates?.find(t=>scope==="contract:"+t.id);
        if(template && !(base.design.contractTemplates||[]).some(t=>t.id===template.id))
          (base.design.contractTemplates ||= []).push(clone(template));
      }
      if(scope.startsWith("book:")){
        const id=Number(scope.slice(5)), page=layout.pages?.find(p=>p.id===id);
        if(id>=12000 && page && !(base.letterTemplates || []).some(t=>t.id===id))
          (base.letterTemplates ||= []).push({id,name:page.name,body:""});
      }
    }
    return {...base,sharedRevision:revision};
  },
  editorKey(title="رمز اعتماد التصاميم") {
    const dialog=document.createElement("dialog");
    dialog.className="app-ui studio-dialog";dialog.dir="rtl";
    dialog.innerHTML='<form method="dialog"><label>رمز اعتماد التصاميم<input type="password" autocomplete="off" required></label><footer><button value="publish" class="primary">اعتماد</button><button value="cancel" formnovalidate>إلغاء</button></footer></form>';
    document.body.append(dialog);
    dialog.querySelector("label").firstChild.textContent=title;
    PasswordEntry.enhance(dialog);
    return new Promise(resolve=>{
      dialog.addEventListener("close",()=>{
        const key=dialog.returnValue==="publish" ? dialog.querySelector("input").value.trim() : "";
        dialog.remove();resolve(key);
      },{once:true});
      dialog.showModal();dialog.querySelector("input").focus();
    });
  },
  async publish(scope,layout,expected) {
    const {build,endpoint}=await this.descriptor();
    const [base,revision]=expected.split(":");
    if(base!==build || this.endpoint!==endpoint)throw Error("نُشر إصدار جديد للموقع. حدّث الصفحة وراجع مسودتك قبل الاعتماد.");
    if(!endpoint)throw Error("خدمة اعتماد التصاميم غير مربوطة بهذا الموقع.");
    if(Cloud.enabled){
      const baseHash=await this.baseHash(scope);
      if(Cloud.company.role!=="administrator"){
        await Cloud.call("propose",{expected:revision,scope,layout,baseHash});
        throw Error("أُرسل التصميم للمدير وبقيت مسودتك محفوظة إلى حين الموافقة.");
      }
      const result=await Cloud.call("publish",{expected:revision,scope,layout,baseHash,printBuild:build});
      delete layout.initialBranches;
      if(scope===SheetLibrary.catalogScope&&result.retiredAt){
        layout.retiredAt=result.retiredAt;
        SheetLibrary.catalogLayout().retiredAt=result.retiredAt;
      }
      this.latest={revision:result.revision,printAvailable:result.printAvailable,layouts:{...this.latest?.layouts,[scope]:{baseHash,layout:clone(layout)}}};
      return build+":"+result.revision;
    }
    const key=await this.editorKey();
    if(!key)throw Error("بقي تعديلك محفوظاً كمسودة.");
    const baseHash=await this.baseHash(scope);
    const response=await this.request(endpoint,{method:"PUT",
      headers:{"Authorization":"Bearer "+key,"If-Match":'"'+revision+'"',"Content-Type":"application/json"},
      body:JSON.stringify({scope,baseHash,layout})});
    if(response.status===401 || response.status===403)throw Error("لم تسمح خدمة التصاميم بالاعتماد. تحقق من رمز الاعتماد وعنوان الموقع.");
    if(response.status===409)throw Error("اعتمد مستخدم آخر نسخة أحدث. حدّث الصفحة وراجع مسودتك.");
    if(!response.ok)throw Error("تعذّر نشر التصميم. مسودتك محفوظة.");
    const result=await response.json();
    this.latest={revision:result.revision,layouts:{...this.latest?.layouts,[scope]:{baseHash,layout:clone(layout)}}};
    return build+":"+result.revision;
  },
};
