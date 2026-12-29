const SheetLibrary = {
  isAdded(id){return Number.isSafeInteger(id) && id>=100000000;},
  catalogScope:"contract:template-catalog",
  pending(scope,design=cfg.design){
    return design?.documentLayouts?.[scope]?.approvedLayout===false;
  },
  retired(scope,design=cfg.design){
    return design?.documentLayouts?.[this.catalogScope]?.retiredTemplates?.includes(scope) ?? false;
  },
  catalogLayout(design=cfg.design){return design?.documentLayouts?.[this.catalogScope]||{};},
  recoveryPeriod:72*3600000,
  expired(scope,layout=this.catalogLayout()){
    return layout.retiredTemplates?.includes(scope)&&Number.isFinite(layout.retiredAt?.[scope])
      &&Date.now()>=layout.retiredAt[scope]+this.recoveryPeriod;
  },
  bookColor(id,design=cfg.design){
    const color=this.catalogLayout(design).bookColors?.["book:"+id];
    if(/^#[0-9a-f]{6}$/i.test(color))return color;
    const model=BookModels.types().find(item=>String(item.id)===String(id));
    if(!model)return "";
    return ["#ba8050","#30897c","#5379ba","#a85868","#8272ae"][BookModels.priority(model,cfg)]||"#8272ae";
  },
  markBook(el,color){
    el.classList.toggle("has-book-color",!!color);
    if(color)el.style.setProperty("--book-color",color);else el.style.removeProperty("--book-color");
  },
  catalog(){
    return [...Object.entries(Archive.types).filter(([key])=>["cash","exchange","installment","external"].includes(key)).map(([id,name])=>["contract:"+id,name]),
      ...(cfg.design.contractTemplates||[]).map(t=>["contract:"+t.id,t.name]),
      ...BookModels.types().map(t=>["book:"+t.id,t.name])];
  },
  sources({drafts=false}={}){
    return this.catalog().filter(([key])=>!this.retired(key)&&(drafts||!this.pending(key))&&
      (!seed.offlineCatalog||seed.offlineCatalog.includes(key)));
  },
  async loadCatalog(){
    const retiredTemplates=await Cloud.request("template_catalog");
    if(Array.isArray(retiredTemplates))(cfg.design.documentLayouts||={})[this.catalogScope]={...this.catalogLayout(),pages:[],retiredTemplates};
  },
  canManage(){
    return !seed.offline&&(!Cloud.enabled||Cloud.company?.role==="administrator");
  },
  unlimitedRecovery(){
    return Cloud.enabled&&Cloud.company?.role==="administrator";
  },
  async manage(){
    if(!this.canManage())return;
    await SharedDefaults.ready();
    const dialog=document.createElement("dialog"),body=document.createElement("div");
    dialog.className="template-dialog template-manager";dialog.dir="rtl";
    dialog.setAttribute("aria-labelledby","templateManagerTitle");
    dialog.innerHTML='<h3 id="templateManagerTitle">إدارة القوالب</h3><footer><button type="button">رجوع</button></footer>';
    dialog.lastElementChild.before(body);
    dialog.querySelector("footer button").onclick=()=>dialog.close();
    const draw=(focused)=>{
      clearTimeout(dialog.expiryTimer);
      let nextExpiry=Infinity;
      body.replaceChildren();
      const catalog=this.catalog(),unlimited=this.unlimitedRecovery();
      for(const [kind,label] of [["contract:","قوالب العقود"],["book:","قوالب الكتب"]]){
        const section=document.createElement("section"),heading=document.createElement("h4");
        heading.textContent=label;section.append(heading);
        for(const [scope,name] of catalog.filter(([key])=>key.startsWith(kind))){
          if(!unlimited&&this.expired(scope))continue;
          const row=document.createElement("div"),title=document.createElement("span"),button=document.createElement("button");
          const retired=this.retired(scope),verb=retired?"استعادة":"حذف";
          row.className="template-manager-row";
          title.textContent=name;button.type="button";button.textContent=verb;
          button.setAttribute("aria-label",verb+" قالب "+name);
          button.onclick=async()=>{
            if(!await Feedback.ask(retired?"استعادة قالب «"+name+"» وإتاحته للمستندات الجديدة؟":
              "حذف قالب «"+name+"» من خيارات الإضافة؟ "+(unlimited?"يمكنك استعادته لاحقاً.":"يمكن استعادته خلال ٣ أيام فقط.")+" تبقى المستندات المحفوظة قابلة للفتح والطباعة.",verb,{destructive:!retired}))return;
            try{
              await Activity.blocking(retired?"جارٍ استعادة القالب":"جارٍ حذف القالب",()=>this.setRetired(scope,!retired));
              draw(scope);
            }catch(error){await Feedback.error(error);}
          };
          row.append(title);
          if(retired){
            const removed=this.catalogLayout().retiredAt?.[scope];
            const until=document.createElement("small");
            if(unlimited)until.textContent=Number.isFinite(removed)?"حُذف في "+SalesForms.time(removed):"محذوف";
            else{
              const expiry=removed+this.recoveryPeriod;
              until.textContent=Number.isFinite(expiry)?"متاح للاستعادة حتى "+SalesForms.time(expiry):"مهلة الاستعادة ٣ أيام";
              if(Number.isFinite(expiry))nextExpiry=Math.min(nextExpiry,expiry);
            }
            title.append(until);
          }else if(kind==="book:"){
            const color=document.createElement("input");
            color.type="color";color.className="book-color";color.value=this.bookColor(scope.slice(5));
            color.title="لون "+name;color.setAttribute("aria-label",color.title);
            color.onchange=async()=>{
              const value=color.value;
              try{
                await Activity.blocking("جارٍ حفظ لون الكتاب",()=>this.changeCatalog(layout=>{
                  layout.bookColors={...layout.bookColors,[scope]:value};
                }));
              }catch(error){await Feedback.error(error);}
              draw(scope);
            };
            row.append(color);
          }
          row.append(button);section.append(row);
          if(scope===focused)queueMicrotask(()=>button.focus());
        }
        body.append(section);
      }
      if(Number.isFinite(nextExpiry))dialog.expiryTimer=setTimeout(()=>draw(),Math.max(10,nextExpiry-Date.now()+10));
    };
    draw();document.body.append(dialog);dialog.onclose=()=>{clearTimeout(dialog.expiryTimer);dialog.remove();};dialog.showModal();
  },
  async setRetired(scope,retired){
    if(!this.canManage())throw Error("لا تملك صلاحية إدارة القوالب.");
    const catalog=this.catalog(),entry=catalog.find(([key])=>key===scope);
    if(!entry)throw Error("القالب غير موجود.");
    if(!retired&&this.expired(scope)&&!this.unlimitedRecovery())throw Error("انتهت مهلة استعادة هذا القالب.");
    // An older book's name may have been reused after the original recovery window.
    if(!retired&&scope.startsWith("book:")&&catalog.some(([key,name])=>
      key!==scope&&key.startsWith("book:")&&name===entry[1]&&!this.retired(key)))
      throw Error("يوجد قالب كتاب نشط بهذا الاسم. غيّر اسمه قبل الاستعادة.");
    return this.changeCatalog(layout=>{
      const hidden=new Set(layout.retiredTemplates);
      layout.retiredAt={...layout.retiredAt};
      if(retired){
        if(!hidden.has(scope))layout.retiredAt[scope]=Date.now();
        hidden.add(scope);
      }else{hidden.delete(scope);delete layout.retiredAt[scope];}
      layout.retiredTemplates=[...hidden].sort();
    });
  },
  async changeCatalog(change){
    if(!this.canManage())throw Error("لا تملك صلاحية إدارة القوالب.");
    const before=cfg.design,layouts=before.documentLayouts||{};
    const layout={retiredTemplates:[],...layouts[this.catalogScope],approvedLayout:true,pages:[]};
    change(layout);
    const design={...before,documentLayouts:{...layouts,[this.catalogScope]:layout}};
    cfg.design=design;
    try{await saveConfig(this.catalogScope);}
    catch(error){if(cfg.design===design)cfg.design=before;throw error;}
    if($("bookType")&&PrintPlan.isBook(d))this.markBook($("bookType"),this.bookColor(d.standaloneBook));
    ContractTemplates.list($("archiveContractType"),cfg.design,d.templateId||d.contractType);
  },
  pages(scope,editor){
    if(editor&&scope===ContractTemplates.scopeKey())return editor.displayPages.filter(p=>p.tableParent==null);
    const scene=ContractTemplates.scoped(cfg.design,scope),[kind,key]=scope.split(":");
    let pages;
    if(kind==="book"){
      const basic=Number(key)===0?[TransferLetter.template(scene)]:scene.pages;
      pages=Letters.pages(scene,basic,key);
      if(BookModels.isSettlement({standaloneBook:key}))pages.push(BookModels.scheduleTemplate(scene));
    }else{
      const t=ContractTemplates.find(key,scene);
      pages=t?t.pages.map(r=>ContractTemplates.resolve(scene,r)).filter(Boolean):ContractTemplates.catalog(scene,key);
    }
    const result=[...pages.filter(p=>!p.addedFor),...scene.pages.filter(p=>p.addedFor===scope)];
    for(const page of result)TransferLetter.upgradeAddressee(page);
    if(scope==="book:"+BankDelivery.id)for(const page of result)BankDelivery.addPledge(page);
    return result;
  },
  identities(editor){
    const scope=ContractTemplates.scopeKey(),design=cfg.design;
    const codes=new Set(ContractTemplates.sheetHeads(design).keys());
    let maxId=100000000;
    for(const [key,layout] of [["",design],...Object.entries(design.documentLayouts||{}),[scope,editor.scene]]){
      for(const {page,code} of ContractTemplates.sheets(layout,key)){
        codes.add(code);maxId=Math.max(maxId,page.id);
      }
    }
    for(const [key] of this.catalog()){
      const [kind,id]=key.split(":");
      if(kind==="contract")codes.add("face-"+id);
      else codes.add(ContractTemplates.code({id:Number(id)},key));
    }
    for(const page of editor.displayPages)codes.add(ContractTemplates.code(page,scope,External.active()));
    return {codes,id:maxId+1};
  },
  validCode(input,inherited,identities){
    const code=input.value.trim().normalize("NFC");
    const valid=/^[\p{L}\p{N}_-]{1,64}$/u.test(code);
    const duplicate=code!==inherited&&identities.codes.has(code);
    input.setCustomValidity(!valid?"اكتب رمزاً من حروف أو أرقام أو شرطة.":duplicate?"هذا الرمز يخص صفحة أخرى. اختر رمزاً جديداً، أو انسخ الصفحة الأصلية للربط بها.":"");
    return input.reportValidity()?code:null;
  },
  open(editor){
    editor.commitText();
    const dlg=document.createElement("dialog");dlg.className="template-dialog sheet-library";dlg.dir="rtl";
    dlg.innerHTML='<form><h3>إدارة الصفحات</h3><label>العملية<select name="operation"><option value="add">إضافة صفحة</option><option value="edit">تعديل الصفحة الحالية</option></select></label><label>المصدر<select name="source"><option value="">صفحة فارغة</option></select></label><label hidden>الصفحة<select name="page"></select></label><label>اسم الصفحة<input name="title" required maxlength="80"></label><label>رمز الصفحة<input name="code" dir="auto" required maxlength="64"></label><label class="layout-side"><input type="checkbox" name="single">وجه واحد إجباري عند الطباعة على الوجهين</label><small>تشترك النسخ التي تحمل الرمز نفسه في التصميم. اكتب رمزاً جديداً لفصل هذه الصفحة.</small><footer><button type="submit">إضافة</button><button type="button" name="cancel">إلغاء</button></footer></form>';
    const form=dlg.firstChild,{operation,source,page,title,code,cancel,single}=form.elements;
    const {sides}=PrintPlan.rules(editor.scene,d);
    const submit=form.querySelector("[type=submit]"),scope=ContractTemplates.scopeKey(),current=editor.current();
    const identities=this.identities(editor),suggested="sheet-"+identities.id;
    const blankCode=identities.codes.has(suggested)?"sheet-"+crypto.randomUUID():suggested;
    if(current){
      const label=document.createElement("label"),value=document.createElement("output");
      value.dir="auto";value.textContent=ContractTemplates.code(current,scope,External.active());
      label.append("رمز الصفحة الحالية",value);operation.parentElement.after(label);
      operation.addEventListener("change",()=>{label.hidden=operation.value==="edit";});
    }
    for(const [key,label] of this.sources())source.add(new Option((key.startsWith("book:")?"كتاب · ":"عقد · ")+label,key));
    let choices=[],inherited;
    const refresh=()=>{
      const editing=operation.value==="edit",selected=editing?current:choices[page.selectedIndex];
      source.parentElement.hidden=editing;page.parentElement.hidden=editing||!source.value;
      title.value=selected?.name||"صفحة إضافية";
      const id=editing?current.id:identities.id;
      single.checked=sides[id]??PrintPlan.singleDefault(id,d);
      const target=editing?scope:source.value;
      inherited=selected?ContractTemplates.code(selected,target,target==="contract:external"):null;
      code.value=inherited||blankCode;code.setCustomValidity("");submit.textContent=editing?"حفظ التعديل":"إضافة";
    };
    operation.options[1].disabled=!current;
    source.onchange=()=>{
      choices=source.value?this.pages(source.value,editor):[];
      page.replaceChildren(...choices.map((p,i)=>new Option(p.name,String(i))));refresh();
    };
    operation.onchange=page.onchange=refresh;code.oninput=()=>code.setCustomValidity("");
    source.onchange();cancel.onclick=()=>dlg.close();
    form.onsubmit=e=>{
      e.preventDefault();
      const editing=operation.value==="edit",original=editing?current:choices[page.selectedIndex];
      const name=title.value.trim(),newCode=this.validCode(code,inherited,identities);
      if(!newCode||!name||(!editing&&source.value&&!original))return;
      editor.checkpoint();
      const sheet=editing?current:original?clone(original):{nodes:[]};
      if(!editing){
        if(original){sheet.sourcePage=original.sourcePage??original.id;sheet.sourceScope=original.sourceScope||source.value;}
        Object.assign(sheet,{id:identities.id,addedFor:scope});
        editor.scene.pages.push(sheet);
      }
      if(newCode!==inherited)delete sheet.sheetVersion;
      sheet.sheetCode=newCode;sheet.name=name;
      sheet.sheetTitle=name;
      PrintPlan.setSides(editor.scene,d,{...sides,[sheet.id]:single.checked});
      editor.page=sheet.id;editor.selection.clear();editor.render();
      $("pagePreview").value=String(sheet.id);editor.changePage();editor.persist();dlg.close();
    };
    document.body.append(dlg);dlg.onclose=()=>dlg.remove();dlg.showModal();
  }
};
