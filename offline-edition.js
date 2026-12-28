const OfflineEdition = {
  init() {
    if (seed.offline) {
      document.body.classList.add("offline-edition");
      const home = $("homeScreen");
      const title = document.createElement("h2");
      title.textContent = "إنشاء مستند";
      // Keep archive elements mounted for existing internal refresh handlers.
      const panel = document.createElement("section");
      panel.className = "offline-home";
      panel.append(title,$("workNew").parentElement,$("homeDraft"));
      const openFile=document.createElement("button");
      openFile.type="button";openFile.id="offlineOpenJSON";openFile.textContent="فتح ملف JSON";
      openFile.onclick=()=>$("contractJSON").click();
      panel.append(openFile);
      home.prepend(panel);
      const form=document.createElement("button");form.id="offlineNewForm";form.textContent="فورمة جديدة";
      form.setAttribute("aria-haspopup","dialog");
      form.onclick=()=>SalesForms.startNewForm().catch(error=>Feedback.error(error));
      $("workNew").after(form);this.syncButtons();OfflineTransfer.installSender();
      return;
    }
    const button = document.createElement("button");
    button.id = "offlineEdition";
    button.type = "button";
    button.title = "تنزيل نسخة HTML للعمل بدون إنترنت";
    button.setAttribute("aria-label",button.title);
    button.innerHTML = Archive.icon("download");
    $("loadContract").after(button);
    button.onclick = async () => {
      button.disabled = true;
      try { await this.download(); }
      catch (error) { await Feedback.notice("تعذّر إنشاء النسخة. " + error.message); }
      finally { button.disabled = false; }
    };
  },
  async resource(path) {
    const response = await fetch(path,{cache:"no-store"});
    if (!response.ok) throw Error("تعذّر تحميل " + path);
    return response;
  },
  branches(){
    return [...new Set(Object.values(seed.offlineDocumentAccess||{}).flatMap(byBranch=>Object.keys(byBranch)))];
  },
  async formChoices(){
    const numberBranch=cfg.fixed.branch;
    const brandFor=contractType=>SalesForms.preferredBrand(cfg.companies.filter(c=>
      Cloud.canCreateDocument({companyId:c.id,numberBranch,contractType})));
    const choices=await SalesForms.typeChoices(type=>
      Services.createContract(undefined,false,true,brandFor(type),undefined,type));
    return choices.filter(choice=>brandFor(choice[5]));
  },
  syncButtons(){
    if(!seed.offlineDocumentAccess||!$("offlineNewForm"))return;
    const scopes=seed.offlineDocumentAccess[d.companyId]?.[cfg.fixed.branch]?.allowed||[];
    $("workNew").hidden=!scopes.some(scope=>scope.startsWith("contract:"));
    $("workLetter").hidden=!scopes.some(scope=>scope.startsWith("book:"));
    $("offlineNewForm").hidden=!scopes.some(scope=>scope.startsWith("contract:")&&Object.hasOwn(Archive.types,scope.slice(9)));
  },
  permissions(){
    const scopes=SheetLibrary.sources(),access={},catalog=new Set();
    for(const member of Cloud.brands){
      const companyId=member.id;
      for(const {name:numberBranch} of Cloud.writingBranches(member)){
        if(!Cloud.writingBrands(numberBranch,[member]).length)continue;
        if(member.role!=="administrator"&&!member.documentAccess?.[numberBranch])
          throw Error("تعذّر التحقق من صلاحيات الفرع. حدّث الصفحة ثم أعد المحاولة.");
        const allowed=[];
        for(const [scope,name] of scopes){
          const book=scope.startsWith("book:"),id=scope.slice(book?5:9);
          const template=book?null:ContractTemplates.find(id);
          const data=book?{standaloneBook:id}:{contractType:template?.baseType||id,templateId:template?.id};
          if(!Cloud.canCreateDocument({...data,companyId,numberBranch}))continue;
          if(book&&BookModels.transfer({id:Number(id),name})&&!Cloud.canTransfer(companyId))continue;
          if(book&&BookModels.isBank(data)&&!Cloud.brands.some(b=>b.id==="bakheet"))continue;
          allowed.push(scope);catalog.add(scope);
        }
        if(allowed.length)(access[companyId]??={})[numberBranch]={allowed:allowed.sort()};
      }
    }
    if(!catalog.size)throw Error("لا توجد عقود أو كتب متاحة لهذا الحساب.");
    return {offlineDocumentAccess:access,offlineCatalog:[...catalog].sort()};
  },
  restrict(config,{offlineCatalog,offlineDocumentAccess}){
    const allowed=new Set(offlineCatalog),design=config.design;
    const contacts=config.companies.find(c=>c.id===BranchBrands.cars)?.transferContacts;
    config.companies=config.companies.filter(c=>offlineDocumentAccess[c.id]);
    if(!config.companies.length)throw Error("حدّث بيانات الفروع قبل تنزيل النسخة.");
    // Only the shared directory entry is needed by an ordinary transfer letter.
    // Do not keep a disallowed brand just to render the agent's phone number.
    if(contacts&&!offlineDocumentAccess[BranchBrands.cars])
      config.companies[0].transferContacts={transferSulName:contacts.transferSulName,transferSulPhone:contacts.transferSulPhone};
    config.letterTemplates=config.letterTemplates.filter(t=>allowed.has("book:"+t.id));
    const keepPage=p=>p.addedFor?allowed.has(p.addedFor):p.id<12000||allowed.has("book:"+p.id);
    if(config.extraPages)config.extraPages=config.extraPages.filter(keepPage);
    const contracts=(design.contractTemplates||[]).filter(t=>allowed.has("contract:"+t.id));
    // Copied sheets are part of the permitted document even when their standalone source is restricted.
    const required=new Set(allowed);
    for(const t of contracts){
      required.add("contract:"+t.baseType);
      for(const ref of t.pages||[])if(!ref.page)required.add("contract:"+ref.source);
    }
    design.fieldRegistry=Object.fromEntries(Object.entries(VariableRules.rules(config)).filter(([,f])=>!f.scope||allowed.has(f.scope)||allowed.has("contract:"+f.scope)));
    config.formulas=[];
    const heads=ContractTemplates.sheetHeads(cfg.design);
    for(const key of ["documentLayouts","fillAppearance","printLayouts","fillOrders","bookFillOrders"]){
      for(const scope of Object.keys(design[key]||{})){
        const owner=key==="printLayouts"?scope.replace(/:single$/,""):scope;
        if(/^(book|contract):/.test(owner)&&!allowed.has(owner))delete design[key][scope];
      }
    }
    for(const [scope,layout] of [["",design],...Object.entries(design.documentLayouts||{})]){
      if(layout.contractTemplates)layout.contractTemplates=layout.contractTemplates.filter(t=>allowed.has("contract:"+t.id));
      if(layout.pages)layout.pages=layout.pages.filter(keepPage);
      for(const [key,type] of [["externalPages","external"],["cashTemplate","cash"],["exchangeTemplate","exchange"]])
        if(!required.has("contract:"+type))delete layout[key];
      delete layout.detachedSheetHeads;
      for(const {page,code} of ContractTemplates.sheets(layout,scope)){
        const head=heads.get(code);
        if(head&&head.sheetVersion>(page.sheetVersion||0))ContractTemplates.applySheet(page,head);
      }
      if(!required.has("contract:installment")){
        // Cash and exchange still use the common header from this sheet.
        const face=layout.pages?.find(p=>p.id===1);
        if(face)face.nodes=face.nodes.filter(n=>n.paperHeader||/^hdr-/.test(n.id));
      }
    }
    if(Array.isArray(config.provinceAgents))
      config.provinceAgents=config.provinceAgents.filter(a=>Object.values(offlineDocumentAccess).some(b=>b[a.branch]));
  },
  async download() {
    let permissions={},offlineScope,offlineBranch,current;
    if(Cloud.enabled){
      const userId=Cloud.account?.userId,session=await Cloud.request("session");
      if(!userId||session?.userId!==userId||Cloud.account?.userId!==userId||!session.formsWorkspace)
        throw Error("أعد تسجيل الدخول للتحقق من صلاحيات التنزيل.");
      Cloud.setAccount(session);
      if(Cloud.restricted)throw Error("لا تتوفر نسخة دون اتصال لهذا الحساب.");
      if(Images.pending && !(await Images.pending))return;
      await SharedDefaults.ready();
      const head=Cloud.company.layoutRevision;
      if(head!=null&&(SharedDefaults.unavailable||cfg.sharedRevision?.split(":")[1]!==head)){
        // Fetch a consistent download snapshot without replacing the open draft.
        const base=await SharedDefaults.read();
        current=SharedDefaults.accept(base,cfg,{snapshot:true});
      }
      await Promise.all([Cloud.loadDirectory(),Plate.refreshPreference()]);
      permissions=this.permissions();
      offlineBranch=Cloud.documentBranch(Cloud.company.id);
      offlineScope=await PagesTemplates.hash(new TextEncoder().encode(JSON.stringify([userId,permissions.offlineDocumentAccess])));
    }
    const config = current||clone(cfg);
    if(Cloud.enabled){
      Cloud.prepareBrands(config);
      config.provinceAgents=clone(cfg.provinceAgents||[]);
    }
    if(permissions.offlineCatalog)this.restrict(config,permissions);
    if((permissions.offlineCatalog?.includes("book:"+BankTerms.id)??BookModels.types(config).some(t=>t.id===BankTerms.id)))
      config.bankCatalog=await BankNominations.load();
    else delete config.bankCatalog;
    config.formBrandPriority=Cloud.formsReady?await Cloud.request("form_brand_preference"):SalesForms.preferredBrand();
    config.plateCompanyRouting=Plate.routingEnabled;
    const {minimum,maximum}=AgencyChoice.policy();
    config.agencyFees={minimum,maximum};
    const workspaceCollapsed = false;
    const appearanceId = crypto.randomUUID();
    const transferCompanies=Cloud.formsReady?Cloud.brands.filter(c=>Cloud.canTransfer(c.id)).map(c=>c.id):undefined;
    config.fixed = {...cfg.fixed,...contractAgent(), organizer:"", staffTitle:"", prefix:"", branch:"", nextNumber:1};
    config.setupComplete = false;
    config.design.uiDefaults = clone(UIPreferences.value);
    const html = await (await this.resource("index.html")).text();
    const page = new DOMParser().parseFromString(html,"text/html");
    page.getElementById("staffLogin")?.remove();
    if(permissions.offlineCatalog)for(const option of page.querySelectorAll("#archiveContractType option")){
      if(!permissions.offlineCatalog.includes("contract:"+option.value))option.remove();
    }
    const workspace=page.getElementById("hostedWorkspace"),entry=page.querySelector('script[data-auth]');
    if(workspace&&entry){
      const auth=page.createElement("script");
      auth.src=entry.dataset.auth;
      workspace.replaceWith(auth,workspace.content);
      entry.remove();
    }
    await Promise.all([...page.querySelectorAll('link[rel="stylesheet"][href]')].map(async link => {
      const style = page.createElement("style");
      if (link.id) style.id = link.id;
      style.textContent = await (await this.resource(link.getAttribute("href"))).text();
      link.replaceWith(style);
    }));
    for(const link of page.querySelectorAll('link[rel="manifest"],link[rel="icon"],link[rel="apple-touch-icon"],script[data-hosted-entry]'))link.remove();
    const scripts = [...page.querySelectorAll("script[src]")];
    const contents = await Promise.all(scripts.map(async script => {
      const path = script.getAttribute("src");
      const code = await (await this.resource(path)).text();
      if (!path.split("?")[0].endsWith("/seed.js")) return code;
      const at = code.indexOf("\nconst ContractAssets=");
      if (at < 0) throw Error("تعذرت قراءة موارد القوالب.");
      const uploadSite=Cloud.enabled?new URL("./",location.href).href:"https://bakheet-contracts.pages.dev/";
      return "const ContractSeed=" + JSON.stringify({offline:true,appearanceId,workspaceCollapsed,transferCompanies,...permissions,offlineBranch,offlineScope,uploadSite,localQr:Cloud.enabled&&new URL(Cloud.endpoint).hostname==="127.0.0.1",config}) + ";" + code.slice(at);
    }));
    // Package the same resources used by the running site. Keep executable code
    // intact and resolve its media URLs against the exported asset directory.
    const manifest = await (await this.resource(".web-build.json")).json();
    const notices = page.createElement("template");
    notices.id = "third-party-notices";
    const licenses = manifest.files.filter(path=>path==="assets/desk/LICENSE.txt"||path.startsWith("assets/vendor/") && path.includes("-LICENSE"));
    for(const [path,license] of await Promise.all(licenses.map(async path=>[path,await (await this.resource(path)).text()]))){
      const pre=page.createElement("pre");
      pre.textContent=path.split("/").pop()+"\n"+license;
      notices.content.append(pre);
    }
    page.body.append(notices);
    const resources = new Map();
    const paths = manifest.files.filter(path => path.startsWith("assets/media/") || /^assets\/desk\/.*\.(png|webp|woff2)$/.test(path) ||
      /^assets\/vendor\/.*\.(js|mjs|wasm)$/.test(path));
    await Promise.all(paths.map(async path=>{
      const response = await this.resource(path);
      let blob = await response.blob();
      if (/\.m?js$/.test(path)) blob = new Blob([blob],{type:"text/javascript"});
      if(path.endsWith(".wasm"))blob=new Blob([blob],{type:"application/wasm"});
      const encoded = await new Promise((resolve,reject)=>{
        const reader=new FileReader();
        reader.onload=()=>resolve(reader.result);
        reader.onerror=()=>reject(reader.error);
        reader.readAsDataURL(blob);
      });
      resources.set(path,encoded);
    }));
    // Inline the interface font in the exported stylesheet. Only images need runtime lookup.
    for(const style of page.querySelectorAll("style")){
      if(style.textContent.includes("../desk/"))style.textContent=style.textContent.replace(/\.\.\/desk\/[a-z0-9-]+\.woff2/g,src=>resources.get(src.replace("../","assets/"))||src);
    }
    const urls = Object.fromEntries([...resources].filter(([name])=>!name.endsWith(".woff2")));
    if(!urls["assets/vendor/canvaskit.wasm"]?.startsWith("data:application/wasm;base64,") ||
       !urls["assets/vendor/canvaskit.js"] || !contents.some(code=>code.startsWith('const ContractSeed={"offline":true,')))
      throw Error("ملفات المحرّك أو القوالب غير مكتملة. حدّث الصفحة ثم نزّل النسخة مجدداً.");
    const resourceScript=page.createElement("script");
    resourceScript.textContent="globalThis.contractPack="+JSON.stringify(urls)+";";
    scripts[0].before(resourceScript);
    scripts.forEach((script,i)=>{
      script.removeAttribute("src");
      script.removeAttribute("defer");
      script.removeAttribute("integrity");
      // Keep stock paths short in saved data. Inline paths inside custom markup
      // still need their actual image because the browser resolves that markup.
      const code=contents[i].replace(/assets\/media\/[a-f0-9]{64}\.(?:png|jpg|webp)/g,(path,at,source)=>{
        if(!resources.has(path))throw Error("صورة القالب مفقودة: "+path);
        return source[at-1]==='"' && source[at+path.length]==='"' ? path : resources.get(path);
      });
      script.textContent=code.replace(/<\/script/gi,"<\\/script");
    });
    const file = new Blob(["<!doctype html>\n",page.documentElement.outerHTML],{type:"text/html;charset=utf-8"});
    const link = document.createElement("a");
    link.href = URL.createObjectURL(file);
    link.download = "Contracts-" + today() + ".html";
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),60000);
  }
};
