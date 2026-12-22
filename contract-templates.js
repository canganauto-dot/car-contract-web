const ContractTemplates = {
  scopeKey() { return d.standaloneBook || d.standaloneBook === 0 ? "book:"+d.standaloneBook : "contract:"+(d.templateId||d.contractType||"installment"); },
  repairInstallmentRows(design){
    const page=design?.documentLayouts?.["contract:installment"]?.pages?.find(p=>p.id===1);
    if(!page?.nodes)return;
    // Match the four original misplaced rows individually so a designer's later layout wins.
    const nodes=new Map(page.nodes.map(n=>[n.id,n]));
    const originalLabels=[
      ["extra-label-0",156.87],["extra-label-1",163.68],
      ["node-7fa9d9ed-4b6b-459b-b27f-f9e5da262b46",169.89],
      ["node-f032e34b-5f63-409f-8e60-ab42e669a254",175.86]
    ];
    for(const [i,[id,top]] of originalLabels.entries()){
      const label=nodes.get(id),value=nodes.get("extra-money-"+i);
      const words=nodes.get("extra-words-"+i),date=nodes.get("extra-date-"+i);
      if(label?.x!==180.12||label.w!==14||label.y!==top||value?.x!==163.4||value.w!==19.92||
         words?.x!==123.25||words.w!==39.55||date?.x!==107.2||date.w!==16.38)continue;
      const targetId="extra-label-"+i;
      if(value.y!==date.y||value.y!==words.y||value.h!==5.4||
         label.condition!=="extra-"+Math.min(i,1)||(id!==targetId&&nodes.has(targetId)))continue;
      Object.assign(label,{id:targetId,x:182,y:value.y,h:value.h,condition:"extra-"+i});
      if(label.html==="دفعة"&&/^extraLabel[01]( · نسخة)*$/.test(label.name))
        Object.assign(label,{name:"extraLabel"+i,html:"{{extraLabel"+i+"}}"});
      value.w=18;
      words.x=124.18;words.w=38.62;
    }
  },
  scoped(scene, scope = this.scopeKey()) {
    const {documentLayouts, ...base} = scene;
    const layout = documentLayouts?.[scope];
    const result = { ...base, ...layout };
    // A saved layout owns the edited pages of its template, not the catalog.
    if (base.contractTemplates && layout?.contractTemplates) {
      const own = layout.contractTemplates.find(template => scope === "contract:" + template.id);
      result.contractTemplates = base.contractTemplates.map(template => template.id === own?.id ? own : template);
    }
    const copy=clone(result), heads=this.sheetHeads(scene);
    for(const {page,code} of this.sheets(copy,scope)){
      const head=heads.get(code);
      if(head && Number(head.sheetVersion)>Number(page.sheetVersion||0))this.applySheet(page,head);
      if(code==="ownership-customer-transfer")page.sheetCode=code;
    }
    if(!copy.transferLetter && heads.has("ownership"))copy.transferLetter={...clone(heads.get("ownership")),id:0,addedFor:undefined,sourcePage:undefined,sourceScope:undefined};
    return copy;
  },
  code(page,scope,external=false){
    const id=page.sourcePage??page.id;
    if((page.id===12001||id===12001)&&(!page.sheetCode||["sheet-12001","ownership"].includes(page.sheetCode)))return "ownership-customer-transfer";
    if(page.sheetCode)return page.sheetCode;
    if(id===1)return "face-"+(external?"external":(page.sourceScope||scope||"contract:installment").split(":")[1]);
    if(id===0)return "ownership";
    if(id===4)return "driving";
    if(id===3&&(external||page.sourceScope==="contract:external"))return "external-waiver";
    return "sheet-"+id;
  },
  sheets(scene,scope){
    const result=[];
    const add=(page,slot,external=false)=>{if(page?.nodes)result.push({page,slot,code:this.code(page,scope,external)});};
    for(const key of ["pages","externalPages","companySheets"])for(const page of scene[key]||[]){
      if(key==="pages"&&page.id===1)result.push({page,slot:"pages/1",code:page.sheetCode||"face-installment"});
      else add(page,key+"/"+page.id,key==="externalPages");
    }
    for(const type of ["cash","exchange"]){
      const slot=type+"Template",page=scene[slot];if(page?.nodes)result.push({page,slot,code:page.sheetCode||"face-"+type});
    }
    for(const key of ["transferLetter","scheduleTemplate"])add(scene[key],key);
    for(const template of scene.contractTemplates||[])for(const ref of template.pages||[]){
      if(ref.page?.id===1)result.push({page:ref.page,slot:"template/"+template.id+"/1",code:ref.page.sheetCode||"face-"+template.id});
      else add(ref.page,"template/"+template.id+"/"+ref.id,ref.source==="external");
    }
    return result;
  },
  sheetHeads(scene){
    if(this.cachedDesign===scene&&this.cachedLayouts===scene.documentLayouts)return this.cachedHeads;
    const heads=new Map();
    if(scene.sharedLetterDefaults){
      const layouts=scene.documentLayouts||{};
      // The accepted installment layout supplies common inserts, while standalone books
      // and the cash ownership letter take precedence for their own sheets.
      const sources=[["contract:installment",layouts["contract:installment"]||scene],
        ["contract:external",{externalPages:layouts["contract:external"]?.externalPages}],
        ["contract:cash",{transferLetter:layouts["contract:cash"]?.transferLetter}]];
      for(const [scope,layout] of sources)for(const {page,code} of this.sheets(layout,scope))
        if(code&&!page.addedFor&&page.id!==1)heads.set(code,{...page,sheetCode:code,sheetVersion:1});
      for(const [scope,layout] of Object.entries(layouts))if(scope.startsWith("book:")&&layout.approvedLayout!==false){
        const own=this.sheets(layout,scope).find(s=>s.page.id===Number(scope.slice(5)));
        if(own?.code)heads.set(own.code,{...own.page,sheetCode:own.code,sheetVersion:1});
      }
    }
    for(const [scope,layout] of [["",scene],...Object.entries(scene.documentLayouts||{})]){
      if(layout.approvedLayout===false)continue;
      for(const page of layout.detachedSheetHeads||[])if(page.sheetVersion>(heads.get(page.sheetCode)?.sheetVersion||0))heads.set(page.sheetCode,page);
      for(const {page,code,slot} of this.sheets(layout,scope)){
        if(!code||!(page.sheetVersion>(heads.get(code)?.sheetVersion||0)))continue;
        // A complete saved design also carries unused first pages from other contract types.
        if(scope && page.id===1 && !page.addedFor){
          const owner={"pages/1":"installment","externalPages/1":"external",cashTemplate:"cash",exchangeTemplate:"exchange"}[slot] ||
            (slot.startsWith("template/")?slot.split("/")[1]:null);
          if(owner && scope!=="contract:"+owner)continue;
        }
        heads.set(code,page);
      }
    }
    this.cachedDesign=scene;this.cachedLayouts=scene.documentLayouts;this.cachedHeads=heads;return heads;
  },
  applySheet(target,source){
    const place={id:target.id,addedFor:target.addedFor,sourcePage:target.sourcePage,sourceScope:target.sourceScope,sheetTitle:target.sheetTitle};
    const name=target.sheetTitle||(source.sheetTitle&&target.name);
    delete target.removedBindings;
    delete target.qrRemoved;
    delete target.qrFields;
    delete target.qrAppOnly;
    Object.assign(target,clone(source),place);
    if(name)target.name=name;
  },
  stamp(scene,before,base,scope){
    const heads=this.sheetHeads(base);
    const previous=this.sheets(before,scope);
    const old=new Map(previous.map(v=>[v.slot,v.page]));
    const items=this.sheets(scene,scope),changed=new Map();
    // A fork can replace the only published copy of the previous revision.
    const detached=new Map((scene.detachedSheetHeads||[]).map(p=>[p.sheetCode,p]));
    const nextCodes=new Map(items.map(i=>[i.slot,i.code]));
    for(const {slot,code,page} of previous)if(code&&nextCodes.has(slot)&&nextCodes.get(slot)!==code){
      const head=heads.get(code)||{...page,sheetCode:code,sheetVersion:1};
      detached.set(code,clone(head));
    }
    if(detached.size)scene.detachedSheetHeads=[...detached.values()];
    for(const {page,slot,code} of items){
      if(!code||JSON.stringify(page)===JSON.stringify(old.get(slot)))continue;
      if(!old.has(slot)&&page.sourcePage!=null&&heads.has(code)&&JSON.stringify(page.nodes)===JSON.stringify(heads.get(code).nodes))continue;
      const prior=changed.get(code);
      if(prior&&JSON.stringify(prior.nodes)!==JSON.stringify(page.nodes))throw Error("عُدّلت نسختان مختلفتان للرمز "+code+"؛ أعطِ إحداهما رمزاً مستقلاً.");
      page.sheetVersion=(heads.get(code)?.sheetVersion||0)+1;page.sheetCode=code;changed.set(code,page);
    }
    for(const {code,page} of items)if(changed.has(code)&&changed.get(code)!==page)this.applySheet(page,changed.get(code));
  },
  layoutKeys: ["pages","cashTemplate","exchangeTemplate","externalPages","transferLetter","scheduleTemplate","companySheets","printLayouts","contractTemplates","variableLabels","paperFields","bookFieldsLayout","detachedSheetHeads"],

  find(id = d?.templateId, scene = cfg.design) {
    return !id ? null : scene?.contractTemplates?.find(t => t.id === id);
  },
  list(select, scene = cfg.design, selected = select.value) {
    for (const o of [...select.querySelectorAll("option[data-template]")]) o.remove();
    const available=(id,type)=>!SheetLibrary.retired("contract:"+id,scene)&&!SheetLibrary.pending("contract:"+id,scene)&&
      (select.id!=="archiveContractType"||Cloud.canCreateDocument({companyId:d.companyId,numberBranch:d.numberBranch,
       contractType:type,templateId:id===type?"":id}));
    for (const o of select.options) {
      if (Object.hasOwn(Archive.types,o.value)) o.hidden=o.disabled=o.value!==selected&&!available(o.value,o.value);
    }
    for (const t of scene?.contractTemplates || []) {
      if(t.id!==selected&&!available(t.id,t.baseType))continue;
      const o = new Option(t.name, t.id);
      o.dataset.template = "1";
      select.add(o);
    }
    if(selected)select.value=selected;
  },
  catalog(scene, type) {
    if (type === "external") return External.pages(scene);
    const pages = scene.pages.filter(p => p.id < 12000 && (type !== "cash" || ![3,6,8].includes(p.id)))
      .map(p => p.id !== 1 ? p : type === "cash" ? Cash.template(scene) : type === "exchange" ? Exchange.template(scene) : p);
    if (type !== "cash") pages.push(Schedule.template(scene));
    pages.push(...CompanySheets.pages(scene));
    if (["cash","exchange"].includes(type)) pages.push(TransferLetter.template(scene));
    return pages;
  },
  resolve(scene, ref) {
    if (ref.page) return ref.page;
    return this.catalog(scene, ref.source).find(p => p.id === ref.id);
  },
  pages(scene, standard, design) {
    const template = !d.standaloneBook && d.standaloneBook !== 0 && this.find(d.templateId, scene);
    if (!template) return standard;
    return template.pages.flatMap(ref => {
      if (ref.id === -1) return standard.filter(p => p.id < 0);
      if (!design && d.noWarranty && [2,5].includes(ref.id)) return [];
      const page = this.resolve(scene, ref);
      return page ? [page] : [];
    });
  },
  async open() {
    if(SharedDefaults.initialHost)await SharedDefaults.ready();
    const scene = clone(cfg.design || App.scene);
    const dialog = document.createElement("dialog");
    dialog.className="template-dialog";
    dialog.innerHTML='<form><h3>قالب عقد جديد</h3><label>اسم القالب<input name="title" required maxlength="80"></label><label>نسخ عقد موجود<select name="base"></select></label><div class="template-pages"></div><label>استعارة ورقة من<select name="source"></select></label><div class="template-import"><select name="sheet" aria-label="الورقة"></select><button type="button" name="add">إضافة الورقة</button></div><p role="status"></p><footer><button type="submit">حفظ القالب</button><button type="button" name="cancel">إلغاء</button></footer></form>';
    const form=dialog.firstChild, el=form.elements, status=form.querySelector("[role=status]");
    for(const s of [el.base,el.source]){
      for(const [key,title] of SheetLibrary.catalog().filter(([key])=>key.startsWith("contract:")))
        s.add(new Option(title,key.slice(9)));
    }
    if((cfg.letterTemplates||[]).length) el.source.add(new Option("الكتب الخاصة","books"));
    const sources = new Map();
    const refsFor = id => {
      if (sources.has(id)) return sources.get(id);
      let refs;
      if (id === "books") {
        refs = (cfg.letterTemplates || []).flatMap(t => {
          const page = this.scoped(scene, "book:" + t.id).pages.find(p => p.id === t.id);
          return page ? [{ id: t.id, page }] : [];
        });
      } else {
        const source = this.scoped(scene, "contract:" + id);
        const template = this.find(id, source);
        const pages = template ? template.pages : this.catalog(source, id).map(p => ({ id:p.id, source:id }));
        refs = pages.map(ref => ref.id === -1 ? { ...ref } : { ...ref, page:this.resolve(source, ref) });
      }
      sources.set(id, refs);
      return refs;
    };
    let refs=[];
    const sides=new Map();
    const defaultsFor=id=>PrintPlan.rules(scene.documentLayouts?.["contract:"+id]??scene,{contractType:id}).sides;
    const draw = () => {
      const host=form.querySelector(".template-pages");
      const defaults=defaultsFor(el.base.value);
      host.replaceChildren();
      refs.forEach((ref,i)=>{
        const row=document.createElement("div"), label=document.createElement("span");
        label.textContent=this.resolve(scene,ref)?.name || String(ref.id);
        row.append(label);
        const side=document.createElement("label"),check=document.createElement("input");
        side.className="layout-side";check.type="checkbox";
        check.checked=sides.get(ref)??defaults[ref.id]??
          PrintPlan.singleDefault(ref.id,{contractType:this.find(el.base.value,scene)?.baseType||el.base.value});
        check.onchange=()=>sides.set(ref,check.checked);
        side.append(check,"وجه واحد إجباري");row.append(side);
        for(const [name,delta] of [["رفع",-1],["خفض",1],["حذف",0]]){
          const b=document.createElement("button");
          b.type="button"; b.textContent=name; b.disabled=(!delta && ref.id===1) || i+delta<0 || i+delta>=refs.length;
          b.onclick=()=>{if(delta) [refs[i],refs[i+delta]]=[refs[i+delta],refs[i]];else refs.splice(i,1);draw()};
          row.append(b);
        }
        host.append(row);
      });
    };
    el.base.onchange=()=>{refs=refsFor(el.base.value);draw()};
    el.source.onchange=()=>el.sheet.replaceChildren(...refsFor(el.source.value).map(r=>new Option(this.resolve(scene,r)?.name || String(r.id),r.id)));
    el.add.onclick=()=>{
      const item=refsFor(el.source.value).find(r=>r.id===Number(el.sheet.value));
      if(!item) return;
      const at=refs.findIndex(r=>r.id===item.id);
      if(at<0) refs.push(item); else refs[at]=item;
      draw();
    };
    el.base.onchange(); el.source.onchange();
    el.cancel.onclick=()=>dialog.close();
    form.onsubmit=async e=>{
      e.preventDefault();
      const save=form.querySelector('[type=submit]');
      if(save.disabled)return;
      const name=el.title.value.trim();
      if(!refs.length){status.textContent="أضف ورقة واحدة على الأقل للقالب.";return}
      if(!name || [...el.base.options].some(o=>o.text===name)){status.textContent="اختر اسماً مميزاً للقالب.";return}
      const baseType=this.find(el.base.value,scene)?.baseType || el.base.value;
      const id="template-"+crypto.randomUUID();
      const pages=refs.map(ref=>{
        if(!ref.page&&ref.id!==1)return {...ref};
        const page=clone(this.resolve(scene,ref));
        page.sheetCode||=this.code(page,"contract:"+(ref.source||el.base.value));
        return {...ref,page};
      });
      const template={id,name,baseType,pages};
      const design=cfg.design ||= clone(App.scene);
      (design.contractTemplates ||= []).push(template);
      const defaults=defaultsFor(el.base.value);
      const chosen=Object.fromEntries(refs.filter(r=>sides.has(r)||typeof defaults[r.id]==="boolean")
        .map(r=>[r.id,sides.get(r)??defaults[r.id]]));
      const layout={};
      if(Object.keys(chosen).length)PrintPlan.setSides(layout,{templateId:id},chosen);
      save.disabled=el.cancel.disabled=true;
      dialog.oncancel=event=>event.preventDefault();
      try {await SharedDefaults.stageTemplate("contract:"+id,layout);}
      catch(error){
        design.contractTemplates=design.contractTemplates.filter(t=>t.id!==id);
        status.textContent=error.message;save.disabled=el.cancel.disabled=false;dialog.oncancel=null;
        return;
      }
      dialog.close();
      await WorkspaceShell.openDesign("contract:"+id,name);
    };
    document.body.append(dialog);dialog.onclose=()=>dialog.remove();dialog.showModal();el.title.focus();
  }
};
