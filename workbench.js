// Order the editable variables on the actual letter, independently of node stacking
// order and of the document that happened to be opened first on this device.
const BookEntry = {
  get sections(){return [
    ["document","بيانات الكتاب",["companyId","branch","number","contractDate","contractTime","bookTitle","bankName"]],
    ...(BankTerms.is(d)?[["bank","المصرف والتمويل",BankNominations.entryKeys]]:[]),
    ["parties","الأطراف",["externalSeller","externalBuyer","buyer","buyerPhone","buyerPhone2","buyerId","buyerIdDate","buyerIdFrom","buyerAddress","district","street","house",...dataDefs.guarantorInputs.map(([key])=>key)]],
    ["oldVehicle","المركبة القديمة",dataDefs.oldVehicleInputs.map(([key])=>key)],
    ["vehicle","المركبة",["car","model","color","plate","mileage","vin","brand","externalKeys","warrantyYears"]],
    ["payment","الدفع",["total","deposit","cashReceived","cashDueDate","payment","count","firstDate"]],
    ["content","تفاصيل الكتاب",["bookBody"]],
    ["notes","الملاحظات",["cashTransferNote","notes","note"]],
    ["signatures","التوقيع",["manager","organizer","agent","agencyNo","agencyDate","agencyFrom"]]
  ];},
  arrange(fields,page) {
    const roles=DocumentQR.parties(page)||{};
    const usage=page?.id===12002||page?.sourcePage===12002;
    const driving=page?.id===4||page?.sourcePage===4;
    const captions={contractDate:"تاريخ الكتاب",contractTime:"وقت الكتاب",car:"نوع المركبة",
      ...(BankTerms.is(d)?{buyer:"اسم الزبون",buyerPhone:"الهاتف",notes:"ملاحظات العقد الابتدائي"}:{}),
      ...(BookModels.isSettlement(d)?{total:"المبلغ المتبقي",buyer:"اسم الزبون"}:{}),
      ...(driving?{buyer:"المخوّل بالقيادة"}:usage?{buyer:"اسم المستخدم",field_5e73409a8a:"تاريخ انتهاء الاستخدام"}:{}),...roles};
    const groups=this.sections.map(([id,title,keys])=>({id,title,keys,fields:[]}));
    const bank=groups.find(g=>g.id==="bank");
    if(bank)for(const key of bank.keys){
      this.nativeKeys.add(key);
      bank.fields.push({key,label:BankNominations.titles[key],wide:key==="nomFinance"});
    }
    const fallback={buyerInputs:"parties",guarantorInputs:"parties",carInputs:"vehicle",oldVehicleInputs:"oldVehicle",
        noteInputs:"vehicle",paymentInputs:"payment",installmentInputs:"payment",financialNotes:"notes"};
    for(const field of fields){
      const {key,spec}=field;
      const id=usage&&key==="field_5e73409a8a"?"document":null;
      const group=groups.find(group=>group.id===id||group.keys.includes(key))||
        groups.find(group=>group.id===(/^external(?:Seller|Buyer)/.test(key)?"parties":fallback[spec?.group]))||
        groups.find(group=>group.id==="content");
      if(captions[key])field.label=captions[key];
      group.fields.push(field);
    }
    for(const group of groups){
      const rank=key=>{const idx=group.keys.indexOf(key);return idx<0?group.keys.length:idx;};
      group.fields.sort((a,b)=>rank(a.key)-rank(b.key));
    }
    const layout=this.layout();
    if(layout){
      const saved=new Map(layout.rows.map((r,i)=>[r.key,{...r,i}]));
      const all=groups.flatMap(g=>g.fields.map(f=>({...f,group:g.id})));
      for(const g of groups)g.fields=[];
      for(const f of all){
        const r=saved.get(f.key);
        if(r?.hidden&&!this.required(f.key))continue;
        const target=f.group==="bank"||r?.group==="bank"?f.group:r?.group;
        const g=groups.find(x=>x.id===target)||groups.find(x=>x.id===f.group);
        g.fields.push({...f,label:r?.label||f.label,wide:r?.wide??f.wide});
      }
      for(const g of groups)g.fields.sort((a,b)=>(saved.get(a.key)?.i??Infinity)-(saved.get(b.key)?.i??Infinity));
    }
    return groups.filter(g=>g.id==="document"||g.fields.length);
  },
  required(key){
    if(BookModels.isSettlement(d)&&["buyer","total"].includes(key))return true;
    return ["branch","number","companyId","contractDate","nomBank","nomBranch","nomMargin"].includes(key);
  },
  layout(){
    const layout=this.draft||cfg.design?.documentLayouts?.[ContractTemplates.scopeKey()]?.bookFieldsLayout;
    return layout?.version===2&&Array.isArray(layout.rows)?layout:null;
  },
  section(panel,group){
    const section=document.createElement("section"),title=document.createElement("h2"),grid=document.createElement("div");
    section.className="book-entry-section";section.id="bookSection-"+group.id;
    title.textContent=group.title;grid.className="book-entry-grid";grid.id=section.id+"-fields";
    section.append(title,grid);panel.append(section);return grid;
  },
  edit(){
    if(this.draft)return;
    const scope=ContractTemplates.scopeKey(),rows=this.groups.flatMap(g=>g.fields.map(f=>({key:f.key,label:f.label,group:g.id,wide:!!f.wide})));
    const existing=this.layout()?.rows||[];
    for(const row of rows)row.extra=existing.find(x=>x.key===row.key)?.extra||!(this.nativeKeys?.has(row.key));
    rows.push(...existing.filter(x=>x.hidden&&!this.required(x.key)).map(x=>({...x})));
    this.draft={version:2,rows};
    const dlg=document.createElement("dialog");dlg.className="template-dialog book-order-editor";dlg.dir="rtl";
    const heading=document.createElement("h3");heading.textContent="ترتيب خانات الكتاب";
    const list=document.createElement("div"),footer=document.createElement("footer"),surface=document.createElement("div");
    const host=$("bookFields"),anchor=document.createComment("book entry"),pick=document.createElement("select");
    host.before(anchor);surface.className="book-editor-surface";surface.append(host);
    list.className="book-editor-properties";pick.ariaLabel="الخانة المحددة";
    let selected=rows[0]?.key;
    const redraw=()=>{Workbench.bookSchema=null;Workbench.form();decorate();};
    const move=(source,group,target)=>{
      const i=rows.findIndex(r=>r.key===source);if(i<0||source===target||(rows[i].group==="bank")!==(group==="bank"))return;
      const [r]=rows.splice(i,1);r.group=group;selected=r.key;
      const next=rows.findIndex(r=>r.key===target);rows.splice(next<0?rows.length:next,0,r);draw();redraw();
    };
    const decorate=()=>{
      for(const label of host.querySelectorAll("label")){
        const key=label.querySelector("select,input,textarea")?.id;
        label.dataset.bookKey=key==="bookCompany"?"companyId":key?.replace(/^bookInput-/,"")||"";
        if(!rows.some(r=>r.key===label.dataset.bookKey)){delete label.dataset.bookKey;continue;}
        label.draggable=true;label.classList.toggle("book-selected",label.dataset.bookKey===selected);
        for(const input of label.querySelectorAll("input,select,textarea"))input.inert=true;
      }
    };
    const choose=key=>{selected=key;draw();decorate();};
    surface.onclick=e=>{const row=e.target.closest("[data-book-key]");if(row){e.preventDefault();choose(row.dataset.bookKey);}};
    surface.ondragstart=e=>{const row=e.target.closest("[data-book-key]");if(row)e.dataTransfer.setData("text/plain",row.dataset.bookKey);};
    surface.ondragover=e=>{if(e.target.closest(".book-entry-section"))e.preventDefault();};
    surface.ondrop=e=>{
      e.preventDefault();const section=e.target.closest(".book-entry-section");
      if(section)move(e.dataTransfer.getData("text/plain"),section.id.slice("bookSection-".length),e.target.closest("[data-book-key]")?.dataset.bookKey);
    };
    const draw=()=>{
      list.replaceChildren(pick);pick.replaceChildren(...rows.map(r=>new Option(r.label,r.key)));
      const r=rows.find(x=>x.key===selected);if(!r)return;pick.value=r.key;
      const line=document.createElement("div"),name=document.createElement("input"),to=document.createElement("select");
      line.dataset.key=r.key;name.value=r.label;name.ariaLabel="عنوان الخانة";
      name.onchange=()=>{r.label=name.value.trim()||r.label;pick.selectedOptions[0].textContent=r.label;redraw();};
      for(const [id,title] of this.sections)if((id==="bank")===(r.group==="bank"))to.add(new Option(title,id));
      to.value=r.group;to.ariaLabel="القسم";
      to.onchange=()=>move(r.key,to.value);
      const visible=document.createElement("input");visible.type="checkbox";visible.checked=!r.hidden;visible.ariaLabel="إظهار الخانة";
      visible.onchange=()=>{r.hidden=!visible.checked;draw();redraw();};
      const wide=document.createElement("button");wide.type="button";wide.textContent=r.wide?"سطر كامل":"نصف سطر";wide.title="تغيير عرض الخانة";
      wide.onclick=()=>{r.wide=!r.wide;draw();redraw();};
      const field=(title,control)=>{const label=document.createElement("label");label.append(title,control);line.append(label);};
      field("العنوان",name);
      if(to.length>1)field("القسم",to);
      if(!this.required(r.key))field("إظهار الخانة",visible);
      const actions=document.createElement("footer");actions.append(wide);
      const members=rows.filter(x=>x.group===r.group),index=members.indexOf(r);
      for(const [symbol,step] of [["↑",-1],["↓",1]]){
        const btn=document.createElement("button");btn.type="button";btn.textContent=symbol;btn.ariaLabel=step<0?"نقل لأعلى":"نقل لأسفل";btn.disabled=!members[index+step];
        btn.onclick=()=>{if(step<0)move(r.key,r.group,members[index-1].key);else{move(members[index+1].key,r.group,r.key);choose(r.key);}};actions.append(btn);
      }
      const linked=BookEntry.nativeKeys.has(r.key);
      if(r.extra&&!linked){
        const remove=document.createElement("button");remove.type="button";remove.textContent="حذف الخانة";
        remove.onclick=()=>{rows.splice(rows.indexOf(r),1);selected=rows[0]?.key;draw();redraw();};actions.append(remove);
      }else if(!this.required(r.key)){
        const toggle=document.createElement("button");toggle.type="button";
        toggle.textContent=r.hidden?"إعادة إلى الملء":"إزالة من الملء";
        toggle.title="يبقى المتغيّر في تصميم الورقة";
        toggle.onclick=()=>{r.hidden=!r.hidden;draw();redraw();};actions.append(toggle);
      }
      const binding=document.createElement("code");binding.dir="ltr";binding.textContent="{{"+r.key+"}}";binding.title="المتغير المرتبط بالخانة";
      line.append(binding,actions);list.append(line);
    };
    pick.onchange=()=>choose(pick.value);
    const save=document.createElement("button"),cancel=document.createElement("button");save.textContent="اعتماد الترتيب";cancel.textContent="رجوع";
    cancel.onclick=()=>dlg.close();
    save.onclick=async()=>{
      const before=cfg.design,current=before.documentLayouts?.[scope]||{};
      try{save.disabled=true;await Activity.blocking("جارٍ اعتماد التصميم",async()=>{
        SharedDefaults.requirePublisher();
        cfg.design={...before,documentLayouts:{...before.documentLayouts,[scope]:{...current,approvedLayout:true,pages:current.pages||before.pages,bookFieldsLayout:clone(this.draft)}}};
        await saveConfig(scope);
      });dlg.close("approved");
      }catch(e){cfg.design=before;save.disabled=false;Feedback.error(e);}
    };
    dlg.onclose=()=>{this.draft=null;anchor.replaceWith(host);dlg.remove();Workbench.bookSchema=null;Workbench.form();EntryDates.sync(host);WorkspaceShell.restorePreview(dlg.returnValue==="approved");};
    const add=document.createElement("button");add.textContent="إضافة خانة";
    add.onclick=()=>{const key="field_"+crypto.randomUUID().replaceAll("-","").slice(0,10);rows.push({key,label:"خانة جديدة",group:"content",extra:true});selected=key;draw();redraw();list.querySelector('[data-key="'+key+'"] input:not([type=checkbox])')?.focus();};
    footer.append(add,save,cancel);dlg.append(heading,surface,list,footer);document.body.append(dlg);draw();redraw();dlg.showModal();
  }
};
const Workbench = {
  archiveKind: "contracts",
  ready: false,
  async init() {
    const rail = document.createElement("div");
    rail.className="document-create";
    rail.innerHTML='<button id="workNew">إضافة عقد</button><button id="workLetter">إضافة كتاب</button>';
    this.documentMenu(rail);
    this.paperMenu();
    $("workNew").onclick = () => Services.startContract();
    $("workLetter").onclick = () => this.choose();
    rail.setAttribute("aria-label", "مساحة العمل");
    for (const method of ["createContract", "openEntry"]) {
      const original = Services[method].bind(Services);
      Services[method] = async (...args) => {
        const current=method==="openEntry"?args[1]:args[4];
        if(this.switching&&(!this.switchingCurrent||this.switchingCurrent()))return;
        const owner=this.switching=Symbol();
        this.switchingCurrent=current;
        this.lockForm(true);
        try {
          const label=method==="openEntry"?"جارٍ فتح المسودة":Number.isInteger(args[0])?"جارٍ إعداد الكتاب":"جارٍ إعداد العقد";
          return await Activity.transition("workbench",label,()=>original(...args));
        } finally {
          if(this.switching===owner)this.lockForm(false);
        }
      };
    }
    if(!Cloud.formsReady)this.initLocalArchive();
    $("homeDraft").onclick=()=>this.chooseDraft();
    this.ready = true;
    this.form();
    Archive.refresh();
    EntryDates.sync();
  },
  paperMenu(){
    const trigger=$("paperActionsToggle"),menu=$("paperActions"),publish=$("publishEditorForm"),print=$("printForm");
    Archive.labelButton(trigger,"more","خيارات الفورمة");
    publish.insertAdjacentHTML("afterbegin",Archive.icon("upload"));print.insertAdjacentHTML("afterbegin",Archive.icon("print"));
    const place=()=>UIPreferences.placeOverlay(menu,trigger.getBoundingClientRect());
    const viewport=window.visualViewport;
    menu.addEventListener("toggle",()=>{
      const open=menu.matches(":popover-open");
      trigger.setAttribute("aria-expanded",String(open));
      if(open){
        place();SalesForms.editorPublicationOptions();
        window.addEventListener("resize",place);window.addEventListener("scroll",place,true);
        viewport?.addEventListener("resize",place);viewport?.addEventListener("scroll",place);
      }else{
        window.removeEventListener("resize",place);window.removeEventListener("scroll",place,true);
        viewport?.removeEventListener("resize",place);viewport?.removeEventListener("scroll",place);
      }
    });
    print.onclick=()=>{
      if(this.switching||Services.home||d.standaloneBook)return;
      if(menu.matches(":popover-open"))menu.hidePopover();
      Activity.run(()=>SalesForms.printEditorForm(),trigger).catch(error=>Feedback.error(error));
    };
    publish.onclick=()=>{
      if(this.switching||Services.home||d.standaloneBook||publish.disabled)return;
      if(!SalesForms.editorPublication?.state){SalesForms.editorPublicationOptions();return;}
      if(menu.matches(":popover-open"))menu.hidePopover();
      const source=d;
      SalesForms.publishEditorForm().catch(error=>ContractFiles.outputError(error,source,"form_publish"));
    };
  },
  documentMenu(rail){
    const trigger=document.createElement("button"),menu=document.createElement("div");
    trigger.type="button";trigger.id="documentActionsToggle";
    trigger.innerHTML='<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="19" cy="12" r="1.7"/></svg>';
    trigger.title=trigger.ariaLabel="إجراءات المستند";trigger.setAttribute("aria-expanded","false");
    menu.id="documentActions";menu.popover="auto";menu.dir="rtl";
    trigger.setAttribute("popovertarget",menu.id);
    $("printShortcut").after(trigger,menu);
    const position=()=>{
      const rect=trigger.getBoundingClientRect();
      const bounds=WorkspaceChrome.bounds(menu),scale=bounds.width/menu.offsetWidth||1;
      menu.style.left=Math.max(6,Math.min(innerWidth-bounds.width-6,rect.right-bounds.width))/scale+"px";
      menu.style.top=Math.max(4,Math.min(innerHeight-bounds.height-4,rect.bottom+4))/scale+"px";
      WorkspaceChrome.menu(menu,trigger);
    };
    menu.addEventListener("toggle",()=>{
      const open=menu.matches(":popover-open");
      trigger.setAttribute("aria-expanded",String(open));
      if(open){position();window.addEventListener("resize",position);window.addEventListener("scroll",position,true);}
      else{window.removeEventListener("resize",position);window.removeEventListener("scroll",position,true);}
    });
    menu.addEventListener("click",e=>{
      if(e.target.closest("button")&&menu.matches(":popover-open"))menu.hidePopover();
    },true);
    menu.append(ContractFiles.downloadButton(),rail);
    if(Cloud.formsReady){
      rail.querySelector("#workNew").insertAdjacentHTML("afterbegin",Archive.icon("face"));
      rail.querySelector("#workLetter").insertAdjacentHTML("afterbegin",Archive.icon("clipboard"));
    }
    const item=(id,label,run)=>{
      const b=document.createElement("button");b.type="button";b.id=id;b.textContent=label;
      if(Cloud.formsReady)b.insertAdjacentHTML("afterbegin",Archive.icon(({copyDocument:"sheets",issueDocument:"archiveBox",issueTransferQr:"scan"})[id]));
      b.onclick=()=>run().catch(error=>Feedback.error(error));menu.append(b);return b;
    };
    item("copyDocument","إنشاء نسخة من المستند",()=>Services.createContract(undefined,true));
    if(Cloud.enabled)item("issueDocument",BranchNumbers.atPrint?"طباعة المستند وأرشفته":"إصدار المستند وأرشفته",
      ()=>prepareDocumentOutput(!BranchNumbers.atPrint));
    item("issueTransferQr","إصدار باركود الصفحات المحددة",async()=>{
      commitDocumentInput();
      const source=d,signature=BranchNumbers.signature(source);
      if(source.repeatFormId)await BranchNumbers.verify(source);
      if(d===source&&BranchNumbers.signature(source)===signature)await DocumentQR.issueSelected();
      ContractFiles.paintTransferQrAction();
    }).hidden=true;
  },
  rewriteActions(){
    if(document.getElementById("archiveRewriteActions"))return;
    const source=d,dlg=document.createElement("dialog");
    dlg.id="archiveRewriteActions";dlg.className="template-dialog";dlg.dir="rtl";
    const title=document.createElement("h3");title.id="rewriteActionsTitle";
    title.textContent="تعديل المستند المؤرشف · "+source.number;
    dlg.setAttribute("aria-labelledby",title.id);dlg.append(title);
    const note=document.createElement("p");
    note.textContent="«طباعة واستبدال» تحفظ التغييرات حتى عند إلغاء الطباعة. «تصدير فقط» يحدّث المستند دون طباعة. «طباعة فقط» تطبع الصفحات المحددة دون تغيير الأرشيف أو نشر الفورمة.";
    dlg.append(note);
    for(const [label,run] of [
      ["طباعة واستبدال",()=>prepareDocumentOutput(false)],
      ["طباعة بعدد جديد",()=>Archive.printAsNew()],
      ["تصدير فقط",()=>prepareDocumentOutput(true)],
      ["تصدير JSON",()=>ContractFiles.save(source)],
      ["طباعة فقط",()=>prepareDocumentOutput(false,true)],
      ["رجوع",null]
    ]){
      const button=document.createElement("button");button.type="button";button.textContent=label;
      button.onclick=async()=>{dlg.close();if(run&&source===d)try{await run();}catch(error){await Feedback.error(error);}};
      dlg.append(button);
    }
    dlg.onclose=()=>dlg.remove();document.body.append(dlg);dlg.showModal();
  },
  initLocalArchive(){
    const brand=$("homeScreen").querySelector(".contracts-mark");
    if(brand)brand.replaceChildren(BakheetDesk.logo());
    const refresh = Archive.refresh.bind(Archive);
    Archive.refresh = () => {
      refresh();
      this.labels();
    };
    const tabs = document.createElement("div");
    tabs.id = "archiveKinds";
    tabs.innerHTML =
      '<button data-kind="contracts">أرشيف العقود</button><button data-kind="books">أرشيف الكتب</button>';
    const books=BookModels.types();
    if(books.some(t=>BookModels.isSettlementId(t.id)))tabs.insertAdjacentHTML("beforeend",'<button data-kind="settlements">التسويات</button>');
    if(books.some(t=>t.id===BankTerms.id))tabs.insertAdjacentHTML("beforeend",'<button data-kind="banks">المصارف</button>');
    $("archiveSearch").closest("div").before(tabs);
    for (const b of tabs.querySelectorAll("[data-kind]"))
      b.onclick = () => {
        this.archiveKind = b.dataset.kind;
        Archive.selected.clear();
        Archive.refresh();
      };
  },
  lockForm(locked){
    if(!locked){this.switching=false;this.switchingCurrent=null;}
    $("cards").inert=locked;if($("contractPaper"))$("contractPaper").inert=locked;
    $("archiveContractType").disabled=locked;
    if($("bookType"))$("bookType").disabled=locked;
  },
  labels() {
    for (const [id, label] of [
      ["printedArchive", "المطبوعة"],
      ["draftArchive", "المعلقة"],
    ]) {
      const h = $(id).parentElement.querySelector("h2");
      const heading = ({banks:"الترشيحات",settlements:"التسويات",books:"الكتب"}[this.archiveKind]||"العقود") + " " + label + " ";
      for (const n of h.childNodes)
        if (n.nodeType === 3 && n.textContent !== heading) n.textContent = heading;
    }
    for (const b of document.querySelectorAll("[data-kind]"))
      b.classList.toggle("active", b.dataset.kind === this.archiveKind);
  },
  start(id,current,branch) { return Services.createContract(id,false,false,undefined,current,undefined,branch); },
  picker(title, choices) {
    const dialog=document.createElement("dialog");
    dialog.className="letter-picker";dialog.dir="rtl";dialog.ariaLabel=title;
    const heading=document.createElement("h3"),options=document.createElement("div"),close=document.createElement("button");
    heading.textContent=title;options.className="letter-options";close.className="close";close.textContent="رجوع";
    for(const [label,action,preferred,color] of choices){
      const button=document.createElement("button");button.type="button";button.textContent=label;
      if(color)SheetLibrary.markBook(button,color);
      if(preferred){button.classList.add("primary");button.autofocus=true;}
      button.onclick=()=>{dialog.close();Activity.run(action).catch(error=>Feedback.error(error));};
      options.append(button);
    }
    close.onclick=()=>dialog.close();dialog.onclose=()=>dialog.remove();
    dialog.append(heading,options,close);document.body.append(dialog);dialog.showModal();
  },
  draftCompany(id){
    return (Cloud.enabled?Cloud.brands:cfg.companies).find(c=>c.id===id)?.name||id;
  },
  draftEntry(entry){
    const v=entry.data,book=v.standaloneBook;
    const kind=v.offlineSalesForm?"استمارة مبيعات":book!=null && book!==false && book!==""?(cfg.letterTemplates?.find(t=>String(t.id)===String(book))?.name||({"0":"نقل ملكية","4":"تخويل قيادة"}[book])||"كتاب"):
      cfg.design.contractTemplates?.find(t=>t.id===v.templateId)?.name||Archive.types[v.contractType]||"عقد";
    return {entry,kind,number:v.number,buyer:ContractFiles.customer(v),company:this.draftCompany(printedCompany(v)),branch:v.numberBranch,when:entry.updatedAt};
  },
  draftForm(form){
    return {form,kind:"استمارة "+(SalesForms.types[form.kind]||""),number:form.number||form.id,
      buyer:form.buyer,company:this.draftCompany(form.company),branch:form.branch,when:form.changed};
  },
  async readDraftPage(cursor,signal,dates){
    const {rows,next}=await Cloud.documentPage({mode:"picker",size:100,...dates},cursor,signal);
    return {next,rows:rows.map(row=>{
      if(row.type!=="form")return this.draftEntry(Cloud.documentEntry(row,true));
      const v=row.data;
      return this.draftForm({id:row.record,kind:v.contractType,number:v.number,company:row.company,branch:row.branch,
        changed:row.changed,buyer:ContractFiles.customer(v)});
    })};
  },
  async readDraftRows(signal){
    const readForms=async()=>{
      const result=[];
      if(!Cloud.formsReady)return result;
      let cursor={};
      for(;;){
        const batch=await Cloud.request("forms_list",{scope:"active",...cursor},true,signal);
        signal.throwIfAborted();
        for(const form of batch){
          if(!form.mine||form.published||form.removed_at)continue;
          result.push(this.draftForm(form));
        }
        if(batch.length<100)return result;
        const last=batch.at(-1);cursor={before:last.changed,cursor:last.id};
      }
    };
    const contracts=Cloud.restricted?{entries:[]}:Cloud.enabled?Cloud.archive(signal,false):Services.library;
    const [library,forms]=await Promise.all([contracts,readForms()]);
    return library.entries.filter(entry=>entry.kind==="draft").map(entry=>this.draftEntry(entry)).concat(forms);
  },
  chooseDraft(){
    if(Cloud.agent || Cloud.restricted && Cloud.company.department!=="sales")return;
    if(this.draftDialog?.open)return;
    const dialog=this.draftDialog=document.createElement("dialog"), ui=SalesForms;
    dialog.className="letter-picker draft-picker";dialog.dir="rtl";dialog.ariaLabel="تعديل مسودة";
    const cancel=ui.el("button","إلغاء"),search=ui.el("input"),type=ui.select("نوع المستند",[["","كل الأنواع"]],"");
    search.type="search";search.placeholder=search.ariaLabel="بحث في المسودات";
    const sort=ui.select("ترتيب المسودات",[["new","الأحدث أولاً"],["old","الأقدم أولاً"],["number","حسب العدد"]],"new");
    const head=ui.el("header"),controls=ui.el("div"),status=ui.el("output"),list=ui.el("div");
    const state=ui.filterState("draftPicker"),{period,pick,range}=ui.periodControls(state,()=>load());
    head.append(ui.el("h3","تعديل مسودة"),cancel);controls.append(search,type,sort,period,pick);
    status.setAttribute("role","status");dialog.append(head,controls,range,status,list);
    const controller=new AbortController(),signal=controller.signal;
    const scope=Cloud.enabled?Cloud.accessScope():null;
    const paged=Cloud.documentPages;
    const cacheKey=()=>JSON.stringify([scope,ui.registerDates(state)]);
    const matchesSearch=rowSearch(r=>[r.kind,r.number,r.buyer,r.company,r.branch,ui.time(r.when)]);
    let rows=[],ready=false,opening=false,request;
    const active=()=>dialog.open && !signal.aborted && (!scope||scope===Cloud.accessScope());
    const paint=()=>{
      const term=searchKey(search.value);
      const shown=rows.filter(r=>(!r.entry||Cloud.canEditDocument(r.entry))&&(!type.value||type.value===r.kind)&&matchesSearch(r,term));
      shown.sort((a,b)=>sort.value==="number"?String(a.number||"").localeCompare(String(b.number||""),"ar",{numeric:true}):(sort.value==="old"?1:-1)*(new Date(a.when)-new Date(b.when)));
      list.replaceChildren();
      if(!shown.length && (ready||rows.length))list.append(ui.el("p",rows.length?"لا توجد مسودات مطابقة.":"لا توجد مسودات محفوظة."));
      const table=ui.el("table"),titles=table.createTHead().insertRow();
      for(const label of ["نوع المستند","العدد","الزبون","الشركة","الفرع","آخر تعديل",""])titles.append(ui.el("th",label));
      const body=table.createTBody();
      for(const row of shown){
        const tr=body.insertRow();
        for(const value of [row.kind,row.number,row.buyer,row.company,row.branch,ui.time(row.when)])tr.insertCell().textContent=value||"—";
        const button=ui.el("button","فتح");button.disabled=!ready||opening;
        button.onclick=async()=>{
          if(!active()||!ready||opening)return;
          opening=true;paint();
          try{
            if(row.form){dialog.close();await ui.view(row.form);return;}
            const entry=await Cloud.hydrateDocument(row.entry,signal);
            if(!active())return;
            await ui.launchDocument("جارٍ فتح المسودة",ready=>Services.openEntry(entry,()=>active()&&ready()),active);
            if(active())dialog.close();
          }catch(error){
            if(active()){
              if([401,403].includes(error.status)){rows=[];ready=false;update();}
              status.textContent=error.message;
            }else if(row.form && ui.panel&&!ui.panel.hidden)ui.status.textContent=error.message;
          }
          finally{opening=false;if(active())paint();}
        };
        const actions=tr.insertCell();actions.append(button);
        if(seed.offline&&row.entry){const upload=ui.button("رفع إلى الموقع",()=>OfflineTransfer.send(row.entry.data));actions.append(upload);}
      }
      if(shown.length)list.append(table);
    };
    const update=()=>{
      const selected=type.value;type.replaceChildren(new Option("كل الأنواع",""));
      for(const kind of new Set(rows.map(r=>r.kind).concat(paged&&selected?[selected]:[])))type.add(new Option(kind,kind));
      type.value=[...type.options].some(o=>o.value===selected)?selected:"";paint();
    };
    const load=async()=>{
      if(!active())return;
      request?.abort();request=new AbortController();const pending=request.signal;
      const key=cacheKey();
      rows=!paged&&scope&&this.draftCache?.key===key?this.draftCache.rows:[];
      ready=false;update();status.replaceChildren(Activity.indicator("جارٍ تحميل المسودات"));
      try{
        const dates=ui.registerDates(state);
        const next=paged?await ui.collectPages(cursor=>this.readDraftPage(cursor,pending,dates),pending,row=>row.entry?.id||"form:"+row.form.id):await this.readDraftRows(pending);
        if(pending.aborted||!active())return;
        const from=dates.from?Date.parse(dates.from):-Infinity,until=dates.until?Date.parse(dates.until):Infinity;
        rows=next.filter(row=>{const time=new Date(row.when).getTime();return time>=from&&time<until;});
        if(!paged&&scope)this.draftCache={key,rows:rows.map(({entry,form,...metadata})=>metadata)};
        ready=true;status.replaceChildren();
      }catch(error){
        if(pending.aborted||!active())return;
        if([401,403].includes(error.status)){this.draftCache=null;rows=[];}
        status.replaceChildren(document.createTextNode(error.message),ui.button("إعادة المحاولة",load));
      }finally{if(!pending.aborted&&active())update();}
    };
    search.oninput=type.onchange=sort.onchange=paint;
    dialog.onclose=()=>{controller.abort();request?.abort();dialog.remove();if(this.draftDialog===dialog)this.draftDialog=null;};
    const trigger=document.activeElement;
    document.body.append(dialog);dialog.show();search.focus();
    document.addEventListener("pointerdown",e=>{if(active()&&!dialog.contains(e.target))dialog.close();},{capture:true,signal});
    document.addEventListener("focusin",e=>{if(active()&&!dialog.contains(e.target))dialog.close();},{signal});
    dialog.onkeydown=e=>{if(e.key==="Escape"){e.preventDefault();dialog.close();trigger?.focus();}};
    cancel.onclick=()=>{dialog.close();trigger?.focus();};
    update();load();
  },
  async choose() {
    const navigation=SalesForms.navigationRequest,record=d;
    if(SharedDefaults.initialHost)await SharedDefaults.ready();
    if(navigation!==SalesForms.navigationRequest||record!==d)return;
    this.picker("إضافة كتاب",this.bookChoices());
  },
  bookChoices(branch){
    return BookModels.available().filter(t=>Cloud.canCreateDocument({companyId:d.companyId,numberBranch:branch,standaloneBook:t.id})).map(t=>[t.name,()=>
      SalesForms.launchDocument("جارٍ إعداد الكتاب",active=>this.start(t.id,active,branch)),false,SheetLibrary.bookColor(t.id),null,t.id]);
  },
  pages(pages, scene) {
    for (const page of pages) {
      if (
        page.id === 1 &&
        d.contractType === "cash" &&
        !page.cashHeaderSynced
      ) {
        const source = scene.pages.find((p) => p.id === 1);
        const headers =
          source?.nodes.filter((n) => /^hdr-.*-name-[012]$/.test(n.id)) || [];
        if (headers.length) {
          page.nodes = page.nodes.filter(
            (n) => !/^hdr-.*-name-[012]$/.test(n.id),
          );
          page.nodes.push(...clone(headers));
        } else
          page.nodes.push(
            ...PaperLayout.header("cash").filter((n) =>
              /-name-[012]$/.test(n.id),
            ),
          );
        page.cashHeaderSynced = true;
      }
    }
  },
  switchBook(id) {
    const type=BookModels.available().find(t=>t.id===id);
    if(!type||!Cloud.canCreateDocument({...d,standaloneBook:id}))return;
    App.commitText();
    // Keep type-specific free text and all shared/hidden values, including table data.
    d.bookBodies ||= {};
    d.bookBodies[d.standaloneBook] = d.bookBody || "";
    d.templateId = "";
    if(String(d.standaloneBook)!==String(id)&&Cloud.enabled)d.verificationCodes={};
    d.standaloneBook = String(id);
    d.bookTitle = type.name;
    d.bookBody = d.bookBodies[id] ?? type.body ?? "";
    d.contractType = id === 0 ? "cash" : "installment";
    d.pages = [id];
    BookModels.applyDefaults(d);
    App.page = id;
    App.scene = null;
    render();
    this.routeBook();
    saveDraft();
    $("saveStatus").textContent =
      "تم تغيير الكتاب؛ البيانات الأخرى محفوظة عند الرجوع إليه";
  },
  form() {
    const replacing=!!d.rewriteRevision&&App.mode!=="design";
    const shortcut=$("printShortcut");
    shortcut.ariaLabel=replacing?"خيارات الطباعة والاستبدال":"طباعة";
    shortcut.title=replacing||seed.offline?shortcut.ariaLabel:"تتم الأرشفة عند إغلاق نافذة الطباعة حتى عند الإلغاء";
    let caption=shortcut.querySelector(".rewrite-caption");
    if(replacing&&!caption){
      caption=document.createElement("span");caption.className="rewrite-caption";caption.textContent="طباعة";shortcut.append(caption);
    }else if(!replacing&&caption)caption.remove();
    BranchNumbers.sync();
    if($("issueDocument"))$("issueDocument").hidden=replacing;
    if(Cloud.formsReady&&SalesForms.bar?.parentElement===$("toolbar")){
      const heading=SalesForms.bar.querySelector("h1");if(heading)heading.textContent=d.standaloneBook?"تعبئة كتاب":"تعبئة عقد";
    }
    const buttons=$("workNew")?.parentElement,target=Services.home&&!Cloud.formsReady?(document.querySelector(".offline-home")||$("homeScreen")):$("documentActions");
    if(buttons&&buttons.parentElement!==target){
      if(target.matches(".offline-home"))$("homeDraft").before(buttons);else target.prepend(buttons);
    }
    const isBook = !!d.standaloneBook;
    $("printForm").hidden=isBook||Services.home||App.mode==="design"||!!WorkspaceShell.previewContext;
    $("archiveContractType").closest("label").hidden = isBook;
    let bookType = $("bookType");
    if (!bookType) {
      const label = document.createElement("label");
      label.className = "book-type-control";
      const caption=document.createElement("span");caption.className="type-caption";caption.textContent="نوع الكتاب";
      label.append(caption);
      bookType = document.createElement("select");
      bookType.id = "bookType";
      label.append(bookType);
      $("archiveContractType").closest("label").after(label);
      bookType.onchange = () => {
        const id=Number(bookType.value),record=d;
        return Activity.transition("contract-type","جارٍ تغيير نوع الكتاب",()=>{
          if(d===record&&!this.switching)this.switchBook(id);
        }).catch(e=>Feedback.error(e));
      };
    }
    bookType.closest("label").hidden = !isBook;
    if (isBook) {
      const types=BookModels.available(cfg,String(d.standaloneBook))
        .filter(t=>Cloud.canCreateDocument({...d,standaloneBook:t.id}));
      if (bookType.length !== types.length || types.some((t,i) =>
          bookType.options[i].value !== String(t.id) || bookType.options[i].text !== t.name))
        bookType.replaceChildren(...types.map(t => new Option(t.name, t.id)));
      bookType.value = d.standaloneBook;
      SheetLibrary.markBook(bookType,SheetLibrary.bookColor(d.standaloneBook));
      for(const option of bookType.options){
        const color=SheetLibrary.bookColor(option.value);
        option.style.backgroundColor=color?"color-mix(in srgb,"+color+" 26%,white)":"";
        option.style.color=color?"#152030":"";
      }
    }
    document.body.classList.toggle("book-work", isBook && !Services.home);
    let panel = $("bookFields");
    if (!isBook) {
      panel?.remove();
      this.bookPanel=null; this.bookSchema=null;
      return;
    }
    if (!panel) {
      panel = document.createElement("section");
      panel.id = "bookFields";
      $("cards").before(panel);
    }
    const page = App.displayPages?.find(
      (p) => p.id === Number(d.standaloneBook),
    );
    const keys = new Set(["branch", "number", "contractDate"]);
    const settlement=BookModels.isSettlement(d),debtOnly=BookModels.debtOnly(d),bill=BookModels.withBill(d);
    if(settlement){keys.add("total");keys.add("buyer");}
    const pages=[page,...(App.displayPages||[]).filter(p=>p.addedFor||bill&&p.id===7)].filter(Boolean);
    const scope=ContractTemplates.scopeKey(),rules=FieldStudio.fields();
    for(const p of pages)for(const key of documentVariables(p))
      keys.add(key === "date" ? "contractDate" : key);
    for(const key of VariableRules.fieldsFor(keys,rules,scope))keys.add(key);
    const detached=FieldStudio.detached(pages,scope,rules,keys);
    const labels = {};
    for (const defs of Object.values(dataDefs))
      for (const [key, label] of defs) labels[key] = label;
    Object.assign(labels, cfg.variableLabels, App.scene?.variableLabels);
    const values = context();
    BookEntry.nativeKeys=new Set([...keys,"companyId"]);
    const layout=BookEntry.layout();
    for(const row of layout?.rows||[])if(row.extra&&!detached.has(row.key))keys.add(row.key);
    // Once migrated, the saved rows replace legacy additions. Replaying both
    // would bring a removed extra back every time the editor is opened.
    const legacy=cfg.design?.fillAppearance?.[scope]||{};
    for(const [id,spec] of Object.entries(legacy)){
      if(spec?.kind!=="field")continue;
      const key=spec.binding||id;
      if(!layout&&!detached.has(key))keys.add(key);
      labels[key]=spec.title||labels[key];
    }
    const fields = [];
    for (const key of FieldStudio.sorted(keys)) {
      if(key==="transferAddressee")continue;
      if(debtOnly&&settlementVehicleFields.includes(key))continue;
      if(key==="nomPledge"||BankTerms.is(d)&&Object.hasOwn(BankNominations.titles,key))continue;
      if(BookModels.settlementPart(key)||VariableWording.isPart(key))continue;
      if(SmartTables.variableLabel(key,pages))continue;
      if(key==="branch"){fields.push({key,label:"الفرع"});continue;}
      if(key==="numberBranch")continue;
      const spec=key==="bankName"&&BookModels.isBank(d)
        ?{label:"المصرف",source:"input",value:values.bankName||BookModels.defaultBank(d)}:FieldStudio.fields()[key];
      const fillable=VariableRules.hasInput(spec);
      if (!FieldStudio.applies(spec) || spec?.hidden || (spec?.source && spec.source!=="native" && !fillable)) continue;
      const dynamic = !(key in d) && (fillable || !(key in values) || Object.hasOwn(d.bookValues || {},key));
      if (
        (!(key in d) && !dynamic) ||
        typeof d[key] === "object" ||
        typeof d[key] === "boolean" ||
        ["companyId", "standaloneBook"].includes(key)
      )
        continue;
      fields.push({ key, spec, dynamic, label:FieldStudio.label(key,spec?.label||labels[key]) });
    }
    const inputs=Cloud.formsReady&&App.mode==="fill"?fields.filter(f=>!["contractDate","contractTime"].includes(f.key)):fields;
    const groups=BookEntry.groups=BookEntry.arrange([{key:"companyId",label:"الشركة"},...inputs],page);
    const bankScope=BankTerms.is(d)?JSON.stringify([d.recordId,d.numberBranch,Cloud.account&&Cloud.accessScope()]):null;
    const brands=Cloud.writingBrands(d.numberBranch||cfg.fixed.branch,cfg.companies);
    const schema = JSON.stringify([scope, d.bookTitle,bankScope,d.numberBranch,
      settlement?[d.recordId,BookModels.mode(d),d.extraSlotsShown,d.contractDate,debtOnly,bill,BookModels.withWaiver(d)]:null,brands.map(c => [c.id,c.name]),
      groups.map(g=>[g.id,g.fields.map(({key,label,spec,dynamic,wide})=>[key,label,spec?.source,dynamic,wide])])]);
    const fieldValue = ({key,spec,dynamic}) => key==="branch"?values.branch:key==="total"&&BookModels.isSettlement(d) ? (amount(d.total)>0?money(amount(d.total)):"") : (key==="number" && d.numberUnconfirmed ? d.numberRequest :
      dynamic ? d.bookValues?.[key] ?? spec?.value : d[key]) ?? "";
    if (this.bookPanel === panel && this.bookSchema === schema) {
      if($("bookCompany"))$("bookCompany").value = d.bookNoCompany ? "none" : printedCompany(d);
      for (const field of fields) {
        const input = $("bookInput-" + field.key);
        if (!input || document.activeElement === input) continue;
        if(field.key==="plate"||field.key==="oldPlate")Plate.setInput(input,fieldValue(field));
        else if (field.spec?.source === "toggle") input.checked = !!d.bookValues?.[field.key];
        else if (input.value !== String(fieldValue(field))) input.value = fieldValue(field);
      }
      this.updateSettlement(values);
      if(BankTerms.is(d))BankNominations.sync();
      return;
    }
    // Switching the preliminary sheet can rebuild the form. Keep this editor's loaded catalog.
    const prices=bankScope&&this.bankScope===bankScope&&BankNominations.mounted()?BankNominations.ui.banks:null;
    this.bookPanel=panel; this.bookSchema=schema;this.bankScope=bankScope;
    panel.replaceChildren();
    const company = document.createElement("select");
    company.id="bookCompany";
    if(brands.length>1&&!BookModels.isBank(d)&&!BankDelivery.is(d))company.add(new Option("بدون شركة", "none"));
    for (const c of brands)if(!BookModels.isBank(d)||c.id==="bakheet")company.add(new Option(BranchBrands.choice(c,brands),c.id));
    company.disabled=BookModels.isBank(d)||brands.length<2;
    if(company.disabled)company.style.appearance="none";
    if(!company.disabled&&BranchBrands.canRoute(brands)&&fields.some(field=>["plate","oldPlate"].includes(field.key))){
      company.add(new Option("الاختيار التلقائي","auto"));
      company.add(new Option("تثبيت الشركة الحالية","pin"));
    }
    company.value = d.bookNoCompany ? "none" : printedCompany(d);
    company.onchange=()=>{
      if(company.value==="auto"){
        d.plateCompanyMode="auto";d.bookNoCompany=false;
        this.routeBook();updateInputPreview();return;
      }
      if(company.value==="pin")return Services.selectCompany(printedCompany(d),d.bookNoCompany);
      return Services.selectCompany(company.value==="none"?printedCompany(d):company.value,company.value==="none");
    };
    const title = document.createElement("h3");
    title.textContent = d.bookTitle;
    const companyLabel=document.createElement("label"), companyCaption=document.createElement("span");
    companyCaption.className="book-row-title";companyCaption.textContent="الشركة";companyLabel.append(companyCaption,company);panel.append(title);
    if(settlement&&App.mode==="fill"&&!BookEntry.draft)this.settlementOptions(panel);
    for(const group of groups){
      const grid=BookEntry.section(panel,group);
      if(group.id==="bank"){BankNominations.mount(grid,group.fields,prices);continue;}

      for (const field of group.fields) {
        const {key,spec,dynamic} = field;
        if(key==="companyId"){companyCaption.textContent=field.label;companyLabel.classList.toggle("book-wide",!!field.wide);grid.append(companyLabel);continue;}
        const l = document.createElement("label");
        l.classList.toggle("book-wide",field.wide??(BankTerms.is(d)&&["buyer","buyerAddress","vin"].includes(key)));
        const caption=document.createElement("span");caption.className="book-row-title";caption.textContent=field.label;l.append(caption);
        const input = document.createElement(
          (key==="bookBody"||group.id==="notes")&&spec?.source!=="toggle" ? "textarea" : "input",
        );
        input.id = "bookInput-" + key;
        input.value = fieldValue(field);
        if(BankTerms.is(d)&&["buyerPhone","buyerPhone2"].includes(key)){input.type="tel";input.dir="ltr";}
        if(key==="branch"||BankDelivery.is(d)&&["nomNumber","nomBank","nomBranch"].includes(key)){
          input.readOnly=true;input.tabIndex=-1;
          input.title=key==="branch"?"اختير الفرع عند إنشاء الكتاب وحُجز العدد ضمن تسلسله":"من الترشيح المصرفي";
          l.append(input);grid.append(l);continue;
        }
        if (/Date$/.test(key)) input.type = "date";
        EntryLimits.apply(input,dynamic?"bookValues."+key:key);
        if(key==="plate"||key==="oldPlate")Plate.bind(input);
        if(key==="car"&&BankTerms.is(d))Workspace.bindChoices(input,query=>BankNominations.cars(query));
        else if(key==="model"&&BankTerms.is(d)){
          input.inputMode="numeric";input.maxLength=4;
          Workspace.bindChoices(input,query=>BankNominations.years(query));
        }
        else if(key==="car"||key==="oldCar")Workspace.bindCar(input);
        if(key==="buyerAddress"||key==="guarantorAddress")input.oninput=()=>{
          if(copyPartyAddress(key,d,input,k=>$("bookInput-"+k)))updateInputPreview();
        };
        if(key==="total"&&BookModels.isSettlement(d))input.inputMode="numeric";
        if (spec?.source === "toggle") {input.type="checkbox"; input.checked=!!d.bookValues?.[key];}
        input.onchange = () => {
          if(key==="contractDate"){
            $("contractDate").value=input.value;
            $("contractDate").onchange();
            return;
          }
          const modelBefore=d.model;
          if (spec?.source === "toggle") (d.bookValues ||= {})[key]=input.checked;
          else if (dynamic) (d.bookValues ||= {})[key] = input.value;
          else d[key] = input.value;
          if(key==="vin"||key==="oldVin"){
            const year=VehicleYear.apply(d,key),target=$("bookInput-"+(key==="vin"?"model":"oldModel"));
            if(year!==null&&target)target.value=year;
          }
          if(BankTerms.is(d)&&(key==="car"||modelBefore!==d.model))BankNominations.vehicleChanged();
          if(["plate","model","oldPlate","oldModel","vin","oldVin"].includes(key))this.routeBook();
          updateInputPreview();
        };
        l.append(input);
        if(key==="number")BranchNumbers.bind(input);
        grid.append(l);
      }
      if(BankTerms.is(d)&&group.id==="parties"){
        grid.classList.toggle("bank-default-parties",!BookEntry.layout());
        BankNominations.groupPhones(grid);
      }
      if(group.id==="payment"&&settlement)this.settlementControls(grid,values);
    }
    if(settlement&&!groups.some(g=>g.id==="payment"))
      this.settlementControls(BookEntry.section(panel,{id:"payment",title:"الدفع"}),values);
  },
  routeBook(){
    const key=$("bookInput-plate")?"plate":$("bookInput-oldPlate")?"oldPlate":null;
    if(key)Plate.routeDocument(d,key).catch(error=>Feedback.error(error));
  },
  updateSettlement(values){
    const output=$("settlementTotals");
    if(!output)return;
    const {errors}=BookModels.repayment(d,false);
    output.textContent=errors[0]||values.settlementSummary||"";
  },
  settlementOptions(panel){
    const options=document.createElement("div");
    options.className="settlement-options";
    options.setAttribute("role","group");
    options.setAttribute("aria-label","خيارات التسوية");
    const option=(key,title)=>{
      const label=document.createElement("label"),input=document.createElement("input");
      input.id=key;input.type="checkbox";input.checked=d.bookValues[key]===true;
      input.onchange=()=>{
        d.bookValues[key]=input.checked;
        if(key==="settlementBill"&&!input.checked&&App.page===7)App.page=Number(d.standaloneBook);
        render();
        $(key)?.focus({preventScroll:true});
      };
      label.append(input,title);options.append(label);
    };
    option("settlementNoVehicle","تسوية بدون مركبة");
    if(!BookModels.debtOnly(d))option("settlementWaiver","إظهار فقرة التنازل");
    option("settlementBill","طباعة كمبيالة");
    panel.append(options);
  },
  settlementControls(grid,values){
    const make=(tag,label)=>{
      const node=document.createElement(tag);if(label)node.textContent=label;return node;
    };
    const section=make("div");section.className="settlement-controls book-wide";
    const modes=make("div");modes.className="settlement-modes";
    const mode=BookModels.mode(d);
    for(const [value,title] of [["manual","وصف السداد"],["installments","أقساط شهرية"],["payments","دفعات"]]){
      const button=make("button",title);button.type="button";button.setAttribute("aria-pressed",String(mode===value));
      button.onclick=()=>{d.bookValues.settlementMode=value;updateInputPreview();};modes.append(button);
    }
    section.append(modes);
    const lines=make("div");lines.className="settlement-inputs";section.append(lines);
    const field=(parent,title,value,onChange,type="text")=>{
      const label=make("label"),heading=make("span",title),input=make(type==="textarea"?"textarea":"input");
      if(type!=="textarea")input.type=["money","count"].includes(type)?"text":type;
      if(type==="money"||type==="count")input.inputMode="numeric";
      EntryLimits.apply(input,type,type);
      heading.className="book-row-title";label.append(heading,input);parent.append(label);
      input.value=type==="money"&&amount(value)>0?money(amount(value)):value||"";
      input.onchange=()=>{onChange(input.value);if(type==="money"&&amount(input.value)>0)input.value=money(amount(input.value));updateInputPreview();};
      return label;
    };
    if(mode==="installments"){
      field(lines,"قيمة القسط الاعتيادي",d.payment,value=>{d.payment=value;},"money");
      field(lines,"عدد الأقساط مع الأخير",d.count,value=>{d.count=normalizeDigits(value);},"count");
      const first=field(lines,"تاريخ أول قسط",d.firstDate,value=>{
        first.querySelector("input").value=syncInstallmentStart(d,value);
      },"date");
    }
    if(mode==="payments"){
      const slots=Math.min(4,Math.max(d.extraSlotsShown||0,d.extras.findLastIndex(item=>item.enabled||amount(item.amount)>0)+1));
      for(let i=0;i<slots;i++){
        const item=d.extras[i],line=make("div");line.className="settlement-payment";
        field(line,"قيمة الدفعة "+(i+1),item.amount,value=>{item.amount=value;item.enabled=true;},"money");
        field(line,"تاريخها",item.date,value=>{item.date=value;item.enabled=true;},"date");
        const remove=make("button","حذف");remove.type="button";remove.ariaLabel="حذف الدفعة "+(i+1);
        remove.onclick=()=>{d.extras.splice(i,1);d.extras.push({label:"",amount:"",date:"",enabled:false});d.extraSlotsShown=slots-1;updateInputPreview();};
        line.append(remove);lines.append(line);
      }
      if(slots<4){
        const add=make("button","إضافة دفعة");add.type="button";add.onclick=()=>{
          d.extras[slots]={label:"",amount:"",date:d.contractDate||today(),enabled:true};d.extraSlotsShown=slots+1;updateInputPreview();
        };lines.append(add);
      }
    }
    const notes=field(section,mode==="manual"?"طريقة السداد":"تفاصيل إضافية",d.bookValues.settlementText,value=>{d.bookValues.settlementText=value;},"textarea");
    notes.classList.add("settlement-note");
    if(mode==="manual")notes.querySelector("textarea").placeholder=values.settlementManual||BookModels.defaultTerm;
    const output=make("output");output.id="settlementTotals";output.setAttribute("aria-live","polite");section.append(output);
    grid.append(section);this.updateSettlement(values);
  },
};
