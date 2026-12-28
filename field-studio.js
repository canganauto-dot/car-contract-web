const FieldStudio = {
  label(key,preferred,config=cfg,scene=App.scene){
    if(key==="competentCourt")return "المحكمة المختصة";
    if(typeof TransferLetter!=="undefined"&&Object.hasOwn(TransferLetter.contactFields||{},key))return TransferLetter.contactFields[key];
    if(VariableWording.isPart(key))return VariableWording.parts[key][0];
    this.baseLabels??=Object.fromEntries([...Object.values(dataDefs).flat(),...fixedDefs,["buyerPhone2","الهاتف الثاني"]].map(([k,title])=>[k,title]));
    const named=[preferred,scene?.variableLabels?.[key],VariableRules.rules(config)[key]?.label,config.variableLabels?.[key],
      config.companyFields?.find(f=>f.key===key)?.label,config.formulas?.find(f=>f.key===key)?.label,this.baseLabels[key],this.titles[key],VariableRules.titles[key],BankNominations.titles[key]];
    const title=named.find(value=>typeof value==="string"&&value.trim()&&value.trim().toLowerCase()!==String(key).toLowerCase());
    if(title)return title;
    const tableLabel=SmartTables.variableLabel(key);if(tableLabel)return tableLabel;
    const parts=/^(.+?)(\d+)$/.exec(key);
    return parts&&this.titles[parts[1]]?this.titles[parts[1]]+" "+(Number(parts[2])+1):"حقل إضافي";
  },
  titles:{cashTransferNote:"ملاحظة نقل الملكية",transferAddressee:"الوكيل المخاطب",number:"العدد",date:"التاريخ",day:"اليوم",contractDate:"تاريخ العقد",contractTime:"وقت العقد",bookBody:"محتوى الكتاب",bookTitle:"عنوان الكتاب",cashStatus:"حالة السداد",cashReceived:"المبلغ الواصل",cashDueDate:"تاريخ السداد",exchangePaymentText:"تفاصيل دفع الفرق",company:"اسم الشركة",shortCompany:"الشركة",manager:"المدير المفوض",phone:"هاتف الشركة",address:"عنوان الشركة",headerCompany:"اسم الشركة في الترويسة",remainingWords:"المتبقي كتابةً",depositWords:"الواصل كتابةً",totalWords:"المبلغ الكلي كتابةً",paymentWords:"القسط كتابةً",lastWords:"القسط الأخير كتابةً",last:"القسط الأخير",remaining:"المبلغ المتبقي",duration:"مدة الأقساط",firstDate:"تاريخ أول قسط",lastDate:"تاريخ آخر قسط",phaseFirstLine:"أقساط المرحلة الأولى",phaseSecondLine:"أقساط المرحلة الثانية",externalKeys:"بصمة / مفتاح",externalPurchaseDate:"تاريخ الشراء",externalWaiverDate:"تاريخ التنازل",externalWaiverPerson:"المتنازل",externalBuyer:"المشتري",externalBuyerName:"اسم المشتري",externalBuyerAddress:"عنوان المشتري",externalBuyerIdentity:"هوية المشتري",externalBuyerPhone:"هاتف المشتري",externalSeller:"البائع",externalSellerName:"اسم البائع",externalSellerAddress:"عنوان البائع",externalSellerIdentity:"هوية البائع",externalSellerPhone:"هاتف البائع",oldCar:"المركبة القديمة",oldColor:"لون المركبة القديمة",oldMileage:"عداد المركبة القديمة",oldModel:"موديل المركبة القديمة",oldPlate:"لوحة المركبة القديمة",oldVin:"شاصي المركبة القديمة",note:"الملاحظة",warrantyText:"الضمان والصيانة",bill:"مبلغ الكمبيالة",billWords:"مبلغ الكمبيالة كتابةً",cashDate:"تاريخ الدفعة",cashValue:"مبلغ الدفعة",cashWords:"الدفعة كتابةً",extraDate:"تاريخ الدفعة",extraMoney:"مبلغ الدفعة",extraWords:"الدفعة كتابةً",scheduleLabel:"تسلسل القسط",scheduleDate:"تاريخ القسط",scheduleValue:"مبلغ القسط",scheduleCheck:"تأشير التسديد",schedulePage:"صفحة الأقساط",scheduleIntro:"تفاصيل جدول الأقساط",field_5e73409a8a:"تاريخ انتهاء الاستخدام"},
  fields() { return VariableRules.rules(); },
  groups: {buyerInputs:"الزبون",guarantorInputs:"الكفيل",carInputs:"المركبة",oldVehicleInputs:"المركبة القديمة",paymentInputs:"الدفع",installmentInputs:"الأقساط",financialNotes:"الملاحظات",noteInputs:"الضمان"},
  sorted(keys) { return [...keys].sort((a,b)=>(this.fields()[a]?.order??999)-(this.fields()[b]?.order??999)); },
  applies(spec,scope=ContractTemplates.scopeKey()) {
    if(!spec?.scope)return true;
    return scope===spec.scope || scope==="contract:"+spec.scope;
  },
  // Remember intentional removals on the sheet, never on the global variable
  // definition. Other uses, including references inside formulas, take priority.
  removedFrom(page, keys) {
    if (!keys.size) return;
    const remaining=documentVariables(page), removed=new Set(page.removedBindings);
    for (const key of keys) if (!remaining.has(key) && VariableRules.validKey(key)) removed.add(key);
    if (removed.size) page.removedBindings=[...removed];
  },
  detached(pages,scope,rules=this.fields(),active=null) {
    const removed=pages.flatMap(p=>p.removedBindings||[]);
    if (!removed.length) return new Set();
    const unused=VariableRules.fieldsFor(removed,rules,scope);
    active??=VariableRules.fieldsFor(pages.flatMap(p=>[...documentVariables(p)]),rules,scope);
    for(const key of active)unused.delete(key);
    return unused;
  },
  contractDetached(scope) {
    // Resolve linked sheets only when the approved design changes, not on each keystroke.
    const design=cfg.design;
    if(!design)return new Set();
    if(this.referenceCache?.design!==design || this.referenceCache.layouts!==design.documentLayouts)
      this.referenceCache={design,layouts:design.documentLayouts,byScope:new Map()};
    const cache=this.referenceCache.byScope;
    if(!cache.has(scope))cache.set(scope,this.detached(SheetLibrary.pages(scope),scope));
    return cache.get(scope);
  },
  inputValues(pages=App.displayPages) {
    const values=Object.entries(d.bookValues || {});
    const rules=this.fields();
    return Object.fromEntries(values.filter(([key])=>VariableRules.validKey(key)&&!Object.hasOwn(d,key)
      &&this.applies(rules[key])&&!SmartTables.variableLabel(key,pages)));
  },
  applyForm() {
    if(d.standaloneBook)return;
    const fields=Object.assign(Object.create(null),this.fields());
    const managed=FillLayout.bindings();
    const template=ContractTemplates.find();
    if(template && !d.standaloneBook){
      const known=context(), scene=ContractTemplates.scoped(cfg.design);
      for(const ref of ContractTemplates.find(d.templateId,scene).pages){
        const page=ContractTemplates.resolve(scene,ref);
        for(const key of documentVariables(page)){
          if(SmartTables.variableLabel(key))continue;
          if((!Object.hasOwn(known,key) || Object.hasOwn(d.bookValues||{},key)) && !Object.hasOwn(fields,key) && !(key in {}))
            fields[key]={label:this.label(key),source:"input",group:"buyerInputs",order:999};
        }
      }
    }
    for (const key of this.sorted(Object.keys(fields))) {
      const f=fields[key], host=$(f.group),fillable=VariableRules.hasInput(f);
      if(!this.applies(f) || managed.has(key) || (!fillable&&f.source!=="native"))continue;
      if(f.source==="native"&&!f.group)continue;
      if(f.source!=="native"&&this.contractDetached(ContractTemplates.scopeKey()).has(key))continue;
      if (!host) continue;
      let label=$(key)?.closest("label");
      if (!label && fillable) {
        label=document.createElement("label");
        const span=document.createElement("span"), input=document.createElement("input");
        input.id=key; input.dataset.field=key; label.dataset.field=key;
        input.type=f.source==="toggle"?"checkbox":"text";
        EntryLimits.apply(input,"bookValues."+key);
        input.value=d.bookValues?.[key]??f.value??""; input.checked=!!d.bookValues?.[key];
        input.onchange=()=>{(d.bookValues ||= {})[key]=input.type==="checkbox"?input.checked:input.value; render();saveDraft();};
        if(key==="number"){input.type="text";input.value=d.number;BranchNumbers.bind(input);}
        label.append(span,input);label.style.setProperty("--entry-span","span 6");
      }
      if(!label || !label.closest("#cards") && label.isConnected) continue;
      if(f.hidden){label.hidden=true;continue;}
      if(label.querySelector("span")) label.querySelector("span").textContent=this.label(key,f.label);
      label.hidden=false;
      const before=[...host.children].filter(n=>n!==label)[Math.max(0,(f.order||1)-1)];
      host.insertBefore(label,before||null);
    }
  },
  dialog(title) {
    const dialog=document.createElement("dialog");
    dialog.className="studio-dialog";
    const h=document.createElement("h3");h.textContent=title;dialog.append(h);
    document.body.append(dialog);dialog.onclose=()=>dialog.remove();
    return dialog;
  },
  button(host,title,click) {
    const b=document.createElement("button");b.type="button";b.textContent=title;b.onclick=click;host.append(b);return b;
  },
  async book() {
    await SharedDefaults.ready();
    const dlg=this.dialog("قالب كتاب جديد");
    dlg.insertAdjacentHTML("beforeend",'<label>اسم الكتاب<input maxlength="80"></label><label>ابدأ من صفحة<select></select></label>');
    const title=dlg.querySelector("input"),select=dlg.querySelector("select"),scene=cfg.design;
    const pages=[{name:"كتاب فارغ",page:null}];
    for(const [type,label] of Object.entries(Archive.types)) for(const page of ContractTemplates.catalog(scene,type))
      pages.push({name:label+" · "+page.name,page});
    for(const t of scene.contractTemplates||[]) for(const ref of t.pages){
      const page=ContractTemplates.resolve(scene,ref);
      if(page)pages.push({name:t.name+" · "+page.name,page});
    }
    for(const t of cfg.letterTemplates||[]) {
      if(SheetLibrary.retired("book:"+t.id))continue;
      const page=scene.documentLayouts?.["book:"+t.id]?.pages?.find(p=>p.id===t.id)||scene.pages.find(p=>p.id===t.id);
      if(page)pages.push({name:t.name,page});else pages.push({name:t.name,page:null,body:t.body});
    }
    pages.forEach((p,i)=>select.add(new Option(p.name,i)));
    const member=Cloud.formsReady&&Cloud.company.role==="administrator"?Cloud.company:null;
    let target,checks=[];
    if(member){
      const label=document.createElement("label"),choices=document.createElement("div");
      target=document.createElement("select");target.ariaLabel="إتاحة الكتاب";
      target.add(new Option("جميع الفروع حسب صلاحياتها","all"));target.add(new Option("فروع محددة","selected"));
      label.append("إتاحة الكتاب",target);choices.className="book-branches";choices.hidden=true;
      for(const branch of member.branches){
        const line=document.createElement("label"),box=document.createElement("input");
        box.type="checkbox";box.value=branch.id;line.append(box,branch.name);choices.append(line);
        box.onchange=()=>target.setCustomValidity("");checks.push(box);
      }
      target.onchange=()=>{target.setCustomValidity("");choices.hidden=target.value!=="selected";};
      dlg.append(label,choices);
    }
    const save=this.button(dlg,"حفظ القالب",async e=>{
      const name=title.value.trim();
      if(!name || BookModels.types().some(t=>t.name===name&&!SheetLibrary.expired("book:"+t.id))){title.setCustomValidity("أدخل اسماً فريداً");title.reportValidity();return;}
      const branches=target?.value==="selected"?checks.filter(box=>box.checked).map(box=>box.value):"all";
      if(!branches.length){target.setCustomValidity("اختر فرعاً واحداً على الأقل.");target.reportValidity();return;}
      if(scene!==cfg.design){await Feedback.error(Error("تغيّرت القوالب. أعد فتح إضافة كتاب."));return;}
      // Concurrent local drafts must not claim the same next book number.
      // Keep IDs below the range reserved for extra sheets.
      const used=new Set([...scene.pages,...(cfg.letterTemplates||[])].map(t=>Number(t.id)));
      let id;
      do{id=1000000+crypto.getRandomValues(new Uint32Array(1))[0]%99000000;}
      while(used.has(id)||scene.documentLayouts?.["book:"+id]);
      const scope="book:"+id,source=pages[select.value];
      save.disabled=cancel.disabled=true;
      dlg.oncancel=event=>event.preventDefault();
      const previous=cfg.letterTemplates;
      cfg.letterTemplates=[...(previous||[]),{id,name,body:source.body||""}];
      try {
        const page=source.page?{...clone(source.page),id,name,sheetTitle:name}:Letters.pages({pages:[...scene.pages]},[],String(id))[0];
        delete page.addedFor;
        const layout={pages:[page]};
        if(member)layout.initialBranches=branches;
        await SharedDefaults.stageTemplate(scope,layout);
      }catch(err){
        cfg.letterTemplates=previous;
        save.disabled=cancel.disabled=false;dlg.oncancel=null;
        await Feedback.error(err);
        return;
      }
      dlg.close();
      await WorkspaceShell.openDesign(scope,name);
    });
    title.oninput=()=>title.setCustomValidity("");
    const cancel=this.button(dlg,"إغلاق",()=>dlg.close());dlg.showModal();
  },
  open(key){return VariableStudio.open(key).catch(e=>Feedback.error(e));},
  init(){
    if(seed.offline)return;
    this.button($("fieldActions"),"تحرير المتغيرات والمعادلات",()=>this.open());
    if(Cloud.formsReady)return;
    const b=this.button($("draftCount").parentElement,"",async()=>{
      if(Archive.busy)return;
      const ids=new Set(Archive.selectedRows().filter(e=>e.kind==="draft").map(e=>e.id));
      if(!ids.size || !await Feedback.askDelete("حذف المعلّقات المحددة ("+ids.size+")؟"))return;
      await Services.flush();
      if(Cloud.enabled){try{for(const e of Services.library.entries.filter(e=>ids.has(e.id)))await Cloud.write("remove",e.data);}catch(error){Services.library=await Cloud.archive();Archive.refresh();await Feedback.error(error);return;}}
      if(ids.has("draft:"+d.recordId)){d=fresh();await putDB("draft",clone(d));}
      Services.library.entries=Services.library.entries.filter(e=>e.kind!=="draft" || !ids.has(e.id));
      await Services.persistLibrary();Archive.refresh();
    });
    b.id="deletePickedDrafts";b.className="danger";b.title="حذف المعلّقات المحددة";
    b.setAttribute("aria-label",b.title);b.innerHTML=Archive.icon("trash");
    $("draftCount").after(b);Archive.selectionState();
  }
};
