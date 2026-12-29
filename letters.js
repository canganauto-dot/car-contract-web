const BookModels = {
  templates:[
    {id:184101,name:"فتح حساب",bank:true},
    {id:184102,name:"غلق حساب",bank:true},
    {id:184103,name:"تعهد استلام مركبة"},
    {id:184104,name:"تعهد تسليم مركبة"},
    {id:184105,name:"تسوية"},
    {id:BankTerms.id,name:"ترشيح مصرفي",bank:true},
    {id:BankTerms.delivery,name:"محضر تسليم مصرفي"},
  ],
  types(config=cfg){
    const books=[{id:0,name:"نقل ملكية"},{id:4,name:"تخويل قيادة"},{id:3,name:"التنازل"},...(config.letterTemplates||[])];
    return seed.offlineCatalog?books.filter(t=>seed.offlineCatalog.includes("book:"+t.id)):books;
  },
  model(id){return this.templates.find(model=>model.id===Number(id));},
  isBank(data){return this.model(data.standaloneBook)?.bank===true;},
  isSettlementId(id){return String(id)==="184105";},
  isSettlement(data){return BookModels.isSettlementId(data.standaloneBook);},
  debtOnly(data){return this.isSettlement(data)&&data.bookValues?.settlementNoVehicle===true;},
  withBill(data){return this.isSettlement(data)&&data.bookValues?.settlementBill===true;},
  withWaiver(data){return !this.debtOnly(data)&&!!data.bookValues?.settlementWaiver;},
  archiveCollection(data){
    if(!PrintPlan.isBook(data))return "contracts";
    if(this.isSettlement(data))return "settlements";
    if(BankTerms.is(data))return "banks";
    return DocumentQR.transferBook(data)?"ownership":"letters";
  },
  transfer(template,config=cfg){
    const scope="book:"+template.id,design=config.design;
    const page=(design?.documentLayouts?.[scope]?.pages||design?.pages)?.find(p=>p.id===template.id);
    return DocumentQR.mandatory({...page,id:template.id,name:template.name});
  },
  priority(template,config){
    const name=template.name.replace(/[\u064b-\u065f\u0640]/g,"");
    if(this.transfer(template,config))return 0;
    if(template.id===4||/قيادة/.test(name))return 1;
    if(/استخدام/.test(name))return 2;
    return /تنازل/.test(name)?3:4;
  },
  available(config=cfg,currentId=""){
    const transfer=Cloud.canTransfer(d.companyId),bank=config.companies.some(c=>c.id==="bakheet");
    return this.types(config).filter(t=>(t.id!==BankDelivery.id||String(t.id)===currentId)&&(transfer||!this.transfer(t,config))&&(!this.model(t.id)?.bank||bank)&&
      (String(t.id)===currentId||!SheetLibrary.retired("book:"+t.id,config.design)&&!SheetLibrary.pending("book:"+t.id,config.design)))
      .sort((a,b)=>this.priority(a,config)-this.priority(b,config)||a.name.localeCompare(b.name,"ar"));
  },
  applyDefaults(data){
    if(this.isSettlement(data))data.bookValues.settlementWaiver??=true;
    if(!this.isBank(data))return;
    if(Cloud.enabled)data.printCompanyId="bakheet";
    else {data.companyId="bakheet";delete data.printCompanyId;}
    data.bookNoCompany=false;
  },
  bankName:"مصرف نور العراق الإسلامي",
  defaultBank(data){return Number(data.standaloneBook)===184101?"مصرف نور العراق الاسلامي":this.bankName;},
  // The editor and the printed book use the same wording. Calculation results
  // and free text belong to the document and never become template literals.
  settlementClauses:{
    settlementManual:{label:"وصف السداد الافتراضي",text:"خلال يومين من تاريخ توقيع"},
    settlementInstallments:{label:"أقساط شهرية",text:"يسدّد المبلغ على شكل أقساط شهرية عددها ({{settleCount}}) شاملة القسط الأخير بقيمة {{settlePayment}} د.ع. للقسط الاعتيادي، تبدأ بتاريخ {{settleStart}} وتنتهي بتاريخ {{settleEnd}}، وتبلغ قيمة القسط الأخير {{settleLast}} د.ع.."},
    settlementSingle:{label:"قسط واحد",text:"يسدّد المبلغ على شكل أقساط شهرية عددها ({{settleCount}}) شاملة القسط الأخير، تبدأ بتاريخ {{settleStart}} وتنتهي بتاريخ {{settleEnd}}، وتبلغ قيمة القسط الأخير {{settleLast}} د.ع.."},
    settlementPayments:{label:"دفعات",text:"يسدّد المبلغ على شكل دفعات عددها ({{settleCount}})، تبدأ بتاريخ {{settleStart}} وتنتهي بتاريخ {{settleEnd}}. {{settleRows}}الدفعة الأخيرة بقيمة {{settleLast}} د.ع. بتاريخ {{settleEnd}}."},
    settleRows:{label:"نص كل دفعة قبل الأخيرة",text:"{{settleLabel}} بقيمة {{settleAmount}} د.ع. بتاريخ {{settleDate}}."},
  },
  settlementFields:{
    settleCount:"عدد الأقساط أو الدفعات",settlePayment:"قيمة القسط الاعتيادي",settleStart:"تاريخ أول استحقاق",
    settleEnd:"تاريخ آخر استحقاق",settleLast:"مبلغ آخر استحقاق",settleNote:"الوصف اليدوي أو التفاصيل الإضافية",
    settleLabel:"تسلسل الدفعة",settleAmount:"مبلغ الدفعة",settleDate:"تاريخ الدفعة",
  },
  settlementLines:Symbol("settlement lines"),
  settlementPart(key){return Object.hasOwn(this.settlementClauses,key)||Object.hasOwn(this.settlementFields,key);},
  get defaultTerm(){return this.settlementClauses.settlementManual.text;},
  get debtTerm(){return this.defaultTerm+" هذه التسوية.";},
  waiverText:"وأقرّ بتنازلي عن المركبة المبينة تفاصيلها أدناه إلى الشركة بمحض إرادتي.",
  mode(data){const mode=data.bookValues?.settlementMode;return ["installments","payments"].includes(mode)?mode:"manual";},
  repayment(data,withRows=true){
    const mode=this.mode(data),total=amount(data.total),errors=[];
    if(!(total>0))errors.push("أدخل المبلغ المتبقي للتسوية.");
    const start=data.firstDate, payments=[];
    const fields={},custom=String(data.bookValues?.settlementText||"").trim();
    const phrase=(key,values)=>this.settlementClauses[key].text.replace(/\{\{(\w+)\}\}/g,(_,name)=>values[name]??"");
    let clause="",rows=[];
    if(mode==="installments"){
      const agreement={...data,contractType:"installment",deposit:"",extras:[],phaseEnabled:false,intervalMonths:1};
      const result=calculate(agreement);
      errors.push(...result.errors);
      if(result.count>=1&&result.lastDate&&result.last>0&&!result.installmentsExceedBalance){
        clause=result.count>1?"settlementInstallments":"settlementSingle";
        Object.assign(fields,{settleCount:result.count,settlePayment:money(result.payment),
          settleStart:dateLabel(start),settleEnd:dateLabel(result.lastDate),settleLast:money(result.last)});
      }
      if(clause&&withRows)rows=Schedule.rows(agreement);
    }else if(mode==="payments"){
      (data.extras||[]).forEach((item,i)=>{
        if(!item.enabled&&!item.amount)return;
        const value=amount(item.amount);
        if(!(value>0)||!calendarDateParts(item.date)){errors.push("أدخل مبلغاً وتاريخاً صالحين للدفعة "+(i+1)+".");return;}
        payments.push({value,date:item.date});
      });
      payments.sort((a,b)=>a.date.localeCompare(b.date));
      const sum=payments.reduce((acc,item)=>acc+item.value,0);
      if(!payments.length)errors.push("أضف دفعة واحدة على الأقل.");
      if(payments.length&&sum!==total)errors.push("يجب أن يساوي مجموع الدفعات المبلغ المتبقي.");
      rows=payments.map((item,i)=>({...item,label:"دفعة "+(i+1),key:"schedulePayment",number:i+1}));
      if(rows.length){
        const last=rows.at(-1);
        clause="settlementPayments";
        const lines=rows.slice(0,-1).map(p=>({settleLabel:p.label,settleAmount:money(p.value),settleDate:dateLabel(p.date)}));
        Object.assign(fields,{settleCount:rows.length,settleStart:dateLabel(rows[0].date),settleEnd:dateLabel(last.date),
          settleLast:money(last.value),[this.settlementLines]:lines,settleRows:lines.map(line=>phrase("settleRows",line)+" ").join("")});
      }
    }else if(!custom)clause="settlementManual";
    let text=clause?phrase(clause,fields):"";
    if(clause==="settlementManual"&&this.debtOnly(data))text=this.debtTerm;
    if(clause)fields[clause]=text;
    fields.settleNote=text&&custom?"\n"+custom:custom;
    return {text:text+fields.settleNote,fields,rows,errors:[...new Set(errors)]};
  },
  values(data){
    if(BankTerms.is(data)||BankDelivery.is(data))return BankNominations.values(data);
    if(this.isBank(data))return {bankName:String(data.bookValues?.bankName||"").trim()||this.defaultBank(data)};
    if(!this.isSettlement(data))return {};
    const repayment=this.repayment(data,false);
    return {
      ...repayment.fields,settlementSummary:repayment.text,
      settlementWaiverText:this.withWaiver(data)?this.waiverText:"",
    };
  },
  errors(data){
    if(BankTerms.is(data))return BankTerms.errors(data);
    if(BankDelivery.is(data))return BankDelivery.errors(data);
    if(this.isBank(data)){
      if(data.bookNoCompany||printedCompany(data)!=="bakheet")return ["هذا الكتاب مخصّص لشركة لؤلؤة البخيت."];
    }
    return this.isSettlement(data)?this.repayment(data,false).errors:[];
  },
  // Both the original book and the live custom layout have a vehicle clause
  // inside the pledge. Build the debt variant on a copy, never on the shared page.
  debtPage(page,data){
    const prefix="book-184105-";
    const nodes=[];
    for(const n of page.nodes){
      const key=n.id.startsWith(prefix)?n.id.slice(prefix.length):"";
      if(key==="waiver"||n.condition==="book-waiver"||settlementVehicleFields.includes(key.replace(/-label$/,"")))continue;
      if(key==="body"||key==="title"){
        const company=data.bookNoCompany?"":" لصالح {{company}}";
        const action=data.bookNoCompany?"":"، ويحق للشركة اتخاذ الإجراءات القانونية اللازمة";
        const html=key==="title"?"م/ تسوية":
          "أنا الموقّع أدناه ( {{buyer}} )، أتعهد بتسديد كامل المبلغ المستحق بذمتي"+company+" والبالغ {{total}} د.ع."+
          "<br>{{settlementSummary}}<br>وأتعهد بالالتزام بمواعيد التسديد المتفق عليها، وفي حال امتناعي أو تأخري عن التسديد أتحمل التبعات القانونية والمالية المترتبة على ذلك"+action+"."+
          "<br>ولأجله وقّعت.";
        const item={...n,html};
        if(key==="body"){
          const bottom=Math.min(215,...page.nodes.filter(other=>other.y>n.y+n.h&&other.y<215&&
            !/^book-184105-(?:car|color|model|plate|vin|waiver)(?:-label)?$/.test(other.id)).map(other=>other.y));
          item.h=Math.max(n.h,bottom-n.y-3);
        }
        delete item.tokenRich;
        nodes.push(item);
      }else nodes.push(n);
    }
    return {...page,nodes};
  },
  settlementBill(scene){
    // A settlement gets one note for its full principal. Ordinary contracts
    // keep their two half-amount notes and their original editable bindings.
    const source=[cfg.design?.documentLayouts?.["contract:installment"],scene,cfg.design]
      .map(layout=>layout?.pages?.find(p=>p.id===7)).find(p=>p?.nodes?.length);
    if(!source)throw Error("تعذّر العثور على نموذج الكمبيالة في تصميم عقد الأقساط.");
    const nodes=clone(source.nodes.filter(n=>noteIndex(n,source)===0));
    for(const node of nodes){
      for(const prop of ["html","caption"]){
        if(typeof node[prop]==="string")
          node[prop]=node[prop].replace(/\{\{bill(Words)?0\}\}/g,(_,suffix)=>"{{total"+(suffix||"")+"}}");
      }
      if(node.tokenRich?.token==="bill0")node.tokenRich.token="total";
      if(node.tokenRich?.token==="billWords0")node.tokenRich.token="totalWords";
    }
    return {id:7,name:"كمبيالة التسوية",nodes};
  },
  scheduleTemplate(scene){
    // A settlement has its own editable schedule, separate from the loan sheet.
    if (scene.scheduleTemplate?.settlementSchedule) return Schedule.template(scene);
    const template=Schedule.template({});
    template.name="جدول سداد التسوية";
    template.sheetCode="settlement-schedule";
    template.settlementSchedule=true;
    for(const node of template.nodes){
      if(node.id==="schedule-title")node.html=template.name;
      if(node.id==="schedule-meta")node.html=node.html.replace("العقد","التسوية");
    }
    return scene.scheduleTemplate=template;
  },
  schedule(data,design,scene={}){
    if(!this.isSettlement(data))return [];
    const {rows}=this.repayment(data);
    Schedule.entries=rows;
    const count=design?Math.max(1,Math.ceil(rows.length/Schedule.capacity)):Math.ceil(rows.length/Schedule.capacity);
    if(!count)return [];
    const template=this.scheduleTemplate(scene),{nodes,name}=template;
    return Array.from({length:count},(_,i)=>{
      return {...template,id:-i-1,name:i?name+" · "+(i+1):name,
        nodes:design?nodes:Schedule.layout(nodes,Schedule.visibleColumns(-i-1))};
    });
  },
  text(id,name,html,x,y,w,h,fontSize=22,style={}){
    return {id,name,html,type:"text",x,y,w,h,fontFamily:CONTRACT_FONT,fontSize,weight:"700",align:"center",verticalAlign:"middle",lineHeight:1.15,color:"#203e55",...style};
  },
  // Older renders appended a second generated box after its token was edited.
  // Preserve the first (user-edited) box. Designer copies have their own IDs.
  generatedBox(page,id){
    const index=page.nodes.findIndex(n=>n.id===id);
    if(index<0)return false;
    for(let i=page.nodes.length-1;i>index;i--)if(page.nodes[i].id===id)page.nodes.splice(i,1);
    return true;
  },
  branchHeader(page){
    if(this.generatedBox(page,"book-branch-"+page.id)||page.removedBindings?.includes("branch")||documentVariables(page).has("branch"))return;
    const header=page.nodes.filter(n=>n.y<65&&n.h<110);
    const meta=header.find(n=>/\{\{number\}\}/.test(n.html))||header.find(n=>/\{\{date\}\}/.test(n.html));
    const aligned=meta&&meta.y>=29&&meta.y<=48?meta.y:33;
    // Prefer the free side of the number/date row. Custom letterheads may use both sides.
    for(const y of [aligned,33,41,49,57]){
      for(const [x,w,align] of [[17,63,"left"],[130,63,"right"],[89,31,"center"]]){
        if(header.some(n=>n.x<x+w&&n.x+n.w>x&&n.y<y+7&&n.y+n.h>y))continue;
        page.nodes.push(this.text("book-branch-"+page.id,"فرع الكتاب","الفرع: {{branch}}",x,y,w,7,w<40?16:18,{align}));
        return;
      }
    }
  },
  columns(text,entries,y){
    return entries.flatMap(([label,key],i)=>{
      const top=y+i*11;
      return [
        text(key+"-label",label,label,146,top,45,9,21,{fill:"#294b58",color:"#ffffff",radius:1.4}),
        text(key, label+" · القيمة","{{"+key+"}}",19,top,125,9,22,{stroke:"#bccad0",strokeWidth:.6,radius:1.4})
      ];
    });
  },
  page(id,template){
    if(id===BankTerms.id)return BankNominations.page(false);
    if(id===BankDelivery.id)return BankDelivery.page();
    const {name,bank}=template,settle=id===184105,opening=id===184101,receive=id===184103;
    const text=(key,...args)=>this.text("book-"+id+"-"+key,...args);
    const nodes=[
      {id:"book-"+id+"-letterhead",type:"image",name:"فورمة الشركة",binding:"company",fit:"fill",x:0,y:0,w:210,h:297,z:-100},
      text("number","عدد الكتاب","العدد: {{number}}",121,32,69,7,18,{align:"right"}),
      text("date","تاريخ الكتاب","التاريخ: {{date}}",19,32,69,7,18,{align:"left"}),
      text("title","الموضوع",bank?"م / "+name:"م/ تعهد خطي( "+(receive?"استلام":"تسليم")+" سيارة )",16,bank?59:49,178,12,26),
      text("manager","توقيع المدير المفوض","المدير المفوض<br>{{manager}}",18,244,81,24),
    ];
    if(!receive)nodes.push(text("organizer","المنظّم","المنظم : {{organizer}}",113,254,78,12,18));
    const prose={align:"right",verticalAlign:"top",weight:"400",lineHeight:1.25};
    if(bank){
      const company="نحن شركة لؤلؤة البخيت للتجارة العامة والوكالات التجارية المحدودة المسؤولية";
      const body=opening
        ?company+" نتقدم بطلبنا هذا راجين فتح حساب جاري لزبون شركتنا الوارد اسمه في الجدول أدناه وذلك بغرض شراء سيارات من شركتنا حسب متطلباتكم، مع تزويدهم بدفاتر صكوك. نأمل من مصرفكم الموقر تقديم كل التسهيلات المصرفية الخاصة بهم."
        :company+"، نتقدم إلى مصرفكم الموقر بطلب غلق الحسابات الجارية الخاصة بزبائن شركتنا المدرجة أسماؤهم أدناه، وذلك بعد إتمام تسديد كامل المبالغ المترتبة بذمتهم عن شراء السيارات.<br>راجين من مصرفكم الموقر التفضل باتخاذ الإجراءات اللازمة لغلق الحساب المذكورة تفاصيله ادناه وتقديم التسهيلات المصرفية اللازمة له.";
      nodes.push(text("addressee","المصرف","الى / {{bankName}}",17,44,176,12,23),
        text("body","نص الكتاب","تحية طيبة ...<br>"+body,19,76,172,opening?56:66,21,prose),
        ...this.columns(text,opening?[["الاســـــــــم :","buyer"],["العنـــــــوان :","buyerAddress"],["رقم الهاتف :","buyerPhone"]]
          :[["الاســـــــــم:","buyer"],["العنــــــوان:","buyerAddress"]],opening?135:156),
        text("notes","الملاحظة","{{notes}}",19,181,172,27,20,{...prose,condition:"book-notes"}),
        text("regards","الختام",opening?"ولكم منا وافر الاحترام والتقديـــــــــــــــــــــــــر ...":"ولكم منا وافر الاحترام والتقديــــــــــــــــــــــــــــر ...",19,211,172,12,22));
      if(!opening)nodes.push(text("customer","عنوان بيانات الزبون","اسم الزبون المعني:",19,144,172,10,21,{align:"right"}));
    }else{
      const delivery="أني الموقع ادناه ( {{buyer}}) أقر بتسليمي السيارة المدرجه تفاصيلها ادناه الى شركة {{shortCompany}} بكامل ارادتي وبدون اكراه واتحمل كافة التبعات القانونية والعشائرية";
      const body=receive
        ?"أني الموقع ادناه ( {{buyer}} ) أقر واتعهد بأاستلامي السيارة المدرجه تفاصيلها ادناه من {{shortCompany}} وعليه اتحمل كافة التبعات القانونية والمالية والعشائرية فور استلامي السيارة.<br>ولائجله وقعت:"
        :delivery+(settle?" واتعهد بتسديد كامل المبالغ المستحقة بذمتي البالغ {{total}} د.ع. {{settlementSummary}} وخلاف ذلك يحق للشركة حجز السيارة والتصرف بها":"")+" ولاجله وقعت:";
      nodes.push(text("body","نص التعهد",body,19,67,172,settle?87:50,settle?20:22,prose));
      if(settle)nodes.push(text("waiver","التنازل","{{settlementWaiverText}}",19,155,172,13,20,{...prose,condition:"book-waiver"}));
      const labels=receive?["نــوع السيـارة","الـلــــــون","المـــــــــوديــل","اللــــــوحـــــة","الشـــــاصــــي"]
        :["نــوع السيـارة","الـلـــــــــــــون","المــــــــوديــل","اللـــــــــوحـــة","الشـــــاصــــي"];
      nodes.push(...this.columns(text,["car","color","model","plate","vin"].map((key,i)=>[(i+1)+"- "+labels[i],key]),settle?170:121),
        text("signature","توقيع وبصمة المتعهد",settle?"توقيع وبصمه المتعهد:":"توقيع وبصمة المتعهد:",113,settle?230:196,78,10,21));
    }
    return {id,name,sheetCode:"office-book-"+id,nodes};
  },
  upgradeWording(page){
    const id=page.sourcePage??page.id,model=this.model(id);
    if(!model)return;
    const prefix="book-"+id+"-",body=page.nodes.find(n=>n.id===prefix+"body");
    if(!body?.html?.startsWith("تحية طيبة …<br>نحن {{company}}، نرجو التفضل ب")&&
       !body?.html?.startsWith("أنا الموقّع أدناه ({{buyer}})، أقرّ"))return;
    // Retain the designer's letterhead and additional elements when upgrading the old factory wording.
    const next=this.page(id,model).nodes;
    const generated=new Set([...next.map(n=>n.id),prefix+"plan",prefix+"organizer"]);
    const keep=page.nodes.filter(n=>!generated.has(n.id)||n.type==="image"||[prefix+"number",prefix+"date",prefix+"manager"].includes(n.id));
    page.nodes=[...keep,...next.filter(n=>!keep.some(k=>k.id===n.id))];
  },
  nim(page){
    const isNim=page.id===12004||page.sourcePage===12004||page.sheetCode==="sheet-12004nim";
    if(!isNim)return;
    const title=this.generatedBox(page,"nim-dealer-title");
    if(this.generatedBox(page,"nim-dealer-name")||page.removedBindings?.includes("externalBuyer")||documentVariables(page).has("externalBuyer"))return;
    const buyer=page.nodes.find(n=>/\{\{buyer\}\}/.test(n.html||""));
    if(!buyer)return;
    const y=buyer.y-12,w=36,x=buyer.x+buyer.w-w;
    if(!title)
      page.nodes.push(this.text("nim-dealer-title","عنوان التاجر","التاجر",x,y,w,9,21,{fill:"#294b58",color:"#fff",radius:1.4}));
    page.nodes.push(this.text("nim-dealer-name","اسم التاجر","{{externalBuyer}}",buyer.x,y,buyer.w-w-2,9,22,{stroke:"#bccad0",strokeWidth:.6,radius:1.4}));
  },
};

const Letters = {
  pages(scene, pages, book=d.standaloneBook) {
    if (!book) return pages.filter((p) => p.id < 12000);
    const id = Number(book);
    if (id < 12000) return pages.filter((p) => p.id === id);
    let page = scene.pages.find((p) => p.id === id);
    if(id===BankDelivery.id&&!page)BankDelivery.attachments(scene);
    if(id===BankTerms.id&&!page&&!scene.pages.some(p=>p.id===BankTerms.preliminary))
      scene.pages.push(BankNominations.page(true));
    if(!page&&BookModels.model(id)){page=BookModels.page(id,BookModels.model(id));scene.pages.push(page);}
    if (!page) {
      const template = cfg.letterTemplates?.find((t) => t.id === id);
      const base = scene.pages.find((p) => p.id === 4);
      const text = (suffix, html, y, h, size = 23) => ({
        id: "letter-" + id + "-" + suffix,
        type: "text",
        name: suffix,
        html,
        x: 20,
        y,
        w: 170,
        h,
        fontSize: size,
        fontFamily: CONTRACT_FONT,
        align: "center",
        color: "#203e55",
        lineHeight: 1.3,
      });
      page = {
        id,
        name: template?.name || d.bookTitle || "كتاب",
        nodes: [
          ...(base?.nodes
            .filter((n) => n.type === "image" && n.binding !== "documentQR")
            .map((n) => ({ ...clone(n), id: "letter-" + id + "-" + n.id })) ||
            []),
          text("number", "العدد: {{number}}     التاريخ: {{date}}", 35, 12, 19),
          text(
            "title",
            esc(template?.name || d.bookTitle || "كتاب"),
            55,
            16,
            27,
          ),
          text("body", template?.body || "{{bookBody}}", 80, 140),
          text("signature", "المدير المفوض<br>{{manager}}", 244, 25),
        ],
      };
      scene.pages.push(page);
    }
    return [page];
  },
};
