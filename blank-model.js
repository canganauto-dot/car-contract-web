// Render from the approved template and an empty record, never from an archive snapshot.
const BlankModel={
  allowed(scope,companyId){
    if(!Cloud.formsReady&&!seed.offlineCatalog)return true;
    const [kind,id]=scope.split(":"),template=kind==="contract"&&ContractTemplates.find(id);
    const member=Cloud.formsReady&&Cloud.brands.find(c=>c.id===companyId);
    const numberBranch=member?(SalesForms.panel?.hidden&&!Services.home&&d.numberBranch||BakheetDesk.writingBranch(member)):cfg.fixed.branch;
    const type=kind==="book"?{standaloneBook:id}:{contractType:template?.baseType||id,templateId:template?.id};
    return Cloud.writingBrands(numberBranch).some(c=>c.id===companyId)&&
      Cloud.canCreateDocument({companyId,numberBranch,...type});
  },
  sheets(scope,company){
    if(!this.allowed(scope,company))return [];
    const allowTransfer=this.allowed("book:0",company);
    const prior={data:d,values:ctx,parents:SmartTables.parents,entries:Schedule.entries,errors:Services.formulaErrors};
    try{
      const [kind,id]=scope.split(":");
      d=fresh();d.companyId=company;d.warrantyYears="……";
      if(kind==="book"){
        d.standaloneBook=id;d.bookTitle=new Map(SheetLibrary.sources()).get(scope);
        BookModels.applyDefaults(d);
      }
      else{const t=ContractTemplates.find(id);d.contractType=t?.baseType||id;d.templateId=t?id:"";}
      SmartTables.parents=new Map();
      const standard=context();
      ctx=Object.fromEntries(["company","shortCompany","manager","competentCourt","address","phone","warrantyText"].map(k=>[k,standard[k]]));
      PaperLayout.companyLines(co()).forEach((line,i)=>ctx["headerCompany"+i]=line);
      ctx.scheduleIntro="تدفع أقساط شهرية عددها (        ) تبدأ بتاريخ …………";
      const scene=ContractTemplates.scoped(cfg.design,scope);
      const pages=SheetLibrary.pages(scope).map(p=>clone(p)),heads=ContractTemplates.sheetHeads(cfg.design);
      if(kind==="contract"&&id==="external"&&!pages.some(p=>p.id===0))pages.push(clone(TransferLetter.template(scene)));
      const order=scene.printLayouts?.[PrintPlan.layoutKey(d)]||[];
      const index=p=>{const i=order.indexOf(p.id+":1");return i<0?Infinity:i;};
      pages.sort((a,b)=>index(a)-index(b));
      const results=[];
      for(const page of pages){
        const head=heads.get(ContractTemplates.code(page,scope,id==="external"));
        if(head&&head.sheetVersion>(page.sheetVersion||0))ContractTemplates.applySheet(page,head);
        if(DocumentQR.mandatory(page)&&(!Cloud.canTransfer(company)||kind==="contract"&&!allowTransfer))continue;
        TransferLetter.updateAgentRows(page);
        EditorEnhancements.upgradePage(page);PaperLayout.apply(page);
        const paper=document.createElement("article");paper.className="paper scene-page";paper.dataset.page=page.id;
        for(const node of [...page.nodes].sort((a,b)=>(a.z||0)-(b.z||0))){
          if(node.binding==="documentQR"||node.binding==="customerPhoto"||node.binding==="customer"||node.condition==="phase")continue;
          const el=App.renderNode(node,page.id,true,page);
          if(node.clauseNumber){el.dataset.clauseNumber=node.clauseDash||id==="installment"?"-":Number(node.clauseNumber).toLocaleString("ar-IQ")+".";DocumentInk.ordinal(el,node);}
          paper.append(el);
        }
        results.push({name:page.name,paper});
      }
      return results;
    }finally{d=prior.data;ctx=prior.values;SmartTables.parents=prior.parents;Schedule.entries=prior.entries;Services.formulaErrors=prior.errors;}
  },
  async open(){
    if(SharedDefaults.initialHost)await SharedDefaults.ready();
    const dlg=document.createElement("dialog");dlg.className="template-dialog blank-model";dlg.dir="rtl";dlg.ariaLabel="طباعة نموذج فارغ";
    dlg.innerHTML='<h3>طباعة نموذج فارغ</h3><label>القالب<select name="scope"><option disabled selected value="">اختر العقد أو الكتاب</option></select></label><label>الشركة<select name="company"></select></label><label>الطباعة<select name="sides"><option value="simplex">وجه واحد</option><option value="duplex">وجهان</option></select></label><div class="blank-pages"><label><input type="checkbox" name="all"> تحديد الكل</label><div class="blank-options"></div></div><footer><button name="print" disabled>طباعة المحدد</button><button name="close">إغلاق</button></footer>';
    const get=name=>dlg.querySelector('[name="'+name+'"]'),scope=get("scope"),company=get("company"),all=get("all"),print=get("print"),list=dlg.querySelector(".blank-options");
    const branch=Cloud.formsReady?(SalesForms.panel?.hidden&&!Services.home&&d.numberBranch||BakheetDesk.writingBranch(Cloud.company)):cfg.fixed.branch;
    const brands=Cloud.writingBrands(branch,cfg.companies);
    for(const c of brands)company.add(new Option(BranchBrands.choice(c,brands),c.id));
    company.disabled=company.options.length<2;
    const initialCompany=printedCompany(d);
    if([...company.options].some(o=>o.value===initialCompany))company.value=initialCompany;
    const choices=()=>{
      const current=scope.value;
      scope.length=1;
      for(const [key,name] of SheetLibrary.sources()){
        if(this.allowed(key,company.value))scope.add(new Option((key.startsWith("book:")?"كتاب · ":"عقد · ")+name,key));
      }
      scope.selectedIndex=Math.max(0,[...scope.options].findIndex(o=>o.value===current));
    };
    choices();
    get("sides").value=PrintPlan.mode();
    let sheets=[],frame;
    const checks=()=>[...list.querySelectorAll("input")];
    const state=()=>{const items=checks(),count=items.filter(x=>x.checked).length;all.checked=count>0&&count===items.length;all.indeterminate=!!count&&!all.checked;all.disabled=!items.length;print.disabled=!count;};
    let selection=0;
    const render=async()=>{const ticket=++selection;list.replaceChildren();sheets=[];state();if(!scope.value)return;
      list.append(Activity.indicator("جارٍ تجهيز صفحات النموذج"));
      try{await DocumentInk.ready();if(ticket!==selection||!dlg.open)return;
        list.replaceChildren();sheets=this.sheets(scope.value,company.value);
        for(const [i,s] of sheets.entries()){
          const label=document.createElement("label"),check=document.createElement("input"),thumb=document.createElement("span"),caption=document.createElement("span");
          check.type="checkbox";check.checked=true;check.onchange=state;thumb.className="blank-thumb";thumb.setAttribute("aria-hidden","true");thumb.append(s.paper.cloneNode(true));caption.textContent=(i+1)+" · "+s.name;
          label.append(check,thumb,caption);list.append(label);
        }state();
      }catch(e){if(ticket===selection&&dlg.open){list.replaceChildren();Feedback.notice(Diagnostics.failure(e,"print").message);}}
    };
    let preferredCompany=company.value;
    scope.onchange=()=>{
      const [kind,id]=scope.value.split(":");
      if(!company.disabled)preferredCompany=company.value;
      const fixed=kind==="book"&&BookModels.isBank({standaloneBook:id});
      company.disabled=fixed||company.options.length<2;
      company.value=fixed?"bakheet":preferredCompany;
      return render();
    };
    company.onchange=()=>{preferredCompany=company.value;choices();return render();};
    all.onchange=()=>{for(const x of checks())x.checked=all.checked;state();};
    print.onclick=async()=>{print.disabled=true;try{
      if(!this.allowed(scope.value,company.value))return Feedback.notice("لم يعد هذا النموذج متاحاً في فرعك.");
      frame?.remove();frame=document.createElement("iframe");frame.className="blank-print-frame";frame.title="طباعة نموذج فارغ";dlg.append(frame);
      const doc=frame.contentDocument;doc.documentElement.dir="rtl";doc.documentElement.lang="ar";
      const style=doc.createElement("style");style.textContent=WebResources.styles()+" @media print{html,body{margin:0!important;padding:0!important;display:block!important;height:auto!important;overflow:visible!important}.paper{margin:0!important;translate:none!important;break-after:page}.paper:last-child{break-after:auto}.blank-image{visibility:hidden}}";doc.head.append(style);
      const [kind,id]=scope.value.split(":"), template=kind==="contract"&&ContractTemplates.find(id);
      const data=kind==="book"?{standaloneBook:id}:{contractType:template?.baseType||id,templateId:template?id:""};
      const rules=PrintPlan.rules(ContractTemplates.scoped(cfg.design,scope.value),data);
      const chosen=checks().flatMap((x,i)=>x.checked?[sheets[i].paper]:[]);
      doc.body.append(...PrintPlan.selected(chosen,data,get("sides").value,rules));
      await WebResources.preparePrintLogos(doc);
      await Promise.all([WebResources.loadDocumentFont(doc),...[...doc.images].map(img=>img.decode())]);
      if(dlg.open&&frame.isConnected){frame.contentWindow.focus();frame.contentWindow.print();}
    }catch(e){Feedback.notice(Diagnostics.failure(e,"print").message);}finally{state();}};
    get("close").onclick=()=>dlg.close();dlg.onclose=()=>dlg.remove();document.body.append(dlg);dlg.showModal();state();scope.focus();
  }
};
