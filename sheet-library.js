const SheetLibrary = {
  isAdded(id){return Number.isSafeInteger(id) && id>=100000000;},
  sources(){
    return [...Object.entries(Archive.types).filter(([key])=>["cash","exchange","installment","external"].includes(key)).map(([id,name])=>["contract:"+id,name]),
      ...(cfg.design.contractTemplates||[]).map(t=>["contract:"+t.id,t.name]),
      ...[{id:0,name:"نقل ملكية"},{id:4,name:"تخويل قيادة"},...(cfg.letterTemplates||[])].map(t=>["book:"+t.id,t.name])];
  },
  pages(scope,editor){
    if(editor&&scope===ContractTemplates.scopeKey())return editor.displayPages.filter(p=>p.tableParent==null);
    const scene=ContractTemplates.scoped(cfg.design,scope),[kind,key]=scope.split(":");
    let pages;
    if(kind==="book"){
      const basic=Number(key)===0?[TransferLetter.template(scene)]:scene.pages;
      pages=Letters.pages(scene,basic,key);
    }else{
      const t=ContractTemplates.find(key,scene);
      pages=t?t.pages.map(r=>ContractTemplates.resolve(scene,r)).filter(Boolean):ContractTemplates.catalog(scene,key);
    }
    return [...pages.filter(p=>!p.addedFor),...scene.pages.filter(p=>p.addedFor===scope)];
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
    for(const [key] of this.sources()){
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
    dlg.innerHTML='<form><h3>إدارة الصفحات</h3><label>العملية<select name="operation"><option value="add">إضافة صفحة</option><option value="edit">تعديل الصفحة الحالية</option></select></label><label>المصدر<select name="source"><option value="">صفحة فارغة</option></select></label><label hidden>الصفحة<select name="page"></select></label><label>اسم الصفحة<input name="title" required maxlength="80"></label><label>رمز الصفحة<input name="code" dir="auto" required maxlength="64"></label><small>تشترك النسخ التي تحمل الرمز نفسه في التصميم. اكتب رمزاً جديداً لفصل هذه الصفحة.</small><footer><button type="submit">إضافة</button><button type="button" name="cancel">إلغاء</button></footer></form>';
    const form=dlg.firstChild,{operation,source,page,title,code,cancel}=form.elements;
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
      editor.page=sheet.id;editor.selection.clear();editor.render();
      $("pagePreview").value=String(sheet.id);editor.changePage();editor.persist();dlg.close();
    };
    document.body.append(dlg);dlg.onclose=()=>dlg.remove();dlg.showModal();
  }
};
