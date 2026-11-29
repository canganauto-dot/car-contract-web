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
  open(editor){
    const dlg=document.createElement("dialog");dlg.className="template-dialog sheet-library";dlg.dir="rtl";
    dlg.innerHTML='<form><h3>إضافة صفحة</h3><label>المصدر<select name="source"><option value="">صفحة فارغة</option></select></label><label hidden>الصفحة<select name="page"></select></label><label>اسم الصفحة<input name="title" required maxlength="80"></label><label>رمز الربط<input name="code" dir="ltr" maxlength="64" pattern="(?:[a-zA-Z0-9_]|-){1,64}" title="حروف لاتينية وأرقام وشرطة"></label><footer><button>إضافة</button><button type="button" name="cancel">إلغاء</button></footer></form>';
    const form=dlg.firstChild,{source,page,title,cancel}=form.elements;
    for(const [key,label] of this.sources())source.add(new Option((key.startsWith("book:")?"كتاب · ":"عقد · ")+label,key));
    let choices=[];
    const name=()=>{const selected=choices[page.selectedIndex];title.value=selected?.name||"صفحة إضافية";
      form.elements.code.value=selected?ContractTemplates.code(selected,source.value,source.value==="contract:external")||"":"";
    };
    source.onchange=()=>{choices=source.value?this.pages(source.value,editor):[];page.replaceChildren(...choices.map((p,i)=>new Option(p.name,String(i))));page.parentElement.hidden=!source.value;name();};
    page.onchange=name;source.onchange();cancel.onclick=()=>dlg.close();
    form.onsubmit=e=>{e.preventDefault();if(!title.value.trim()||(source.value&&!choices[page.selectedIndex]))return;
      const original=choices[page.selectedIndex],sheet=original?clone(original):{nodes:[]};
      const id=Math.max(100000000,...editor.scene.pages.map(p=>p.id))+1;
      if(original){sheet.sourcePage=original.sourcePage??original.id;sheet.sourceScope=original.sourceScope||source.value;}
      Object.assign(sheet,{id,name:title.value.trim(),addedFor:ContractTemplates.scopeKey()});
      sheet.sheetCode=form.elements.code.value.trim()||"sheet-"+id;
      const head=ContractTemplates.sheetHeads(cfg.design).get(sheet.sheetCode);
      if(head)ContractTemplates.applySheet(sheet,head);
      editor.checkpoint();editor.scene.pages.push(sheet);editor.page=id;editor.selection.clear();editor.render();
      $("pagePreview").value=String(id);editor.changePage();editor.persist();dlg.close();};
    const current=editor.current(),currentCode=current&&ContractTemplates.code(current,ContractTemplates.scopeKey(),External.active());
    if(currentCode){
      const line=document.createElement("label"),input=document.createElement("input"),apply=document.createElement("button");
      line.textContent="رمز الصفحة الحالية";input.dir="ltr";input.value=currentCode;input.maxLength=64;
      apply.type="button";apply.textContent="تغيير رمز الصفحة الحالية";apply.onclick=()=>{
        const code=input.value.trim();if(!/^[A-Za-z0-9_-]{1,64}$/.test(code)){input.setCustomValidity("استخدم حروفاً لاتينية أو أرقاماً أو شرطة.");input.reportValidity();return;}
        editor.checkpoint();const head=ContractTemplates.sheetHeads(cfg.design).get(code);
        if(head&&code!==currentCode)ContractTemplates.applySheet(current,head);
        current.sheetCode=code;editor.persist();editor.render();dlg.close();
      };input.oninput=()=>input.setCustomValidity("");line.append(input);form.append(line,apply);
    }
    document.body.append(dlg);dlg.onclose=()=>dlg.remove();dlg.showModal();
  }
};
