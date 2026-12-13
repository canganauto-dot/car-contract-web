const BookModels = {
  templates:[
    {id:184101,name:"فتح حساب",bank:true},
    {id:184102,name:"غلق حساب",bank:true},
    {id:184103,name:"تعهد استلام مركبة"},
    {id:184104,name:"تعهد تسليم مركبة"},
    {id:184105,name:"تسوية"},
  ],
  types(config=cfg){return [{id:0,name:"نقل ملكية"},{id:4,name:"تخويل قيادة"},{id:3,name:"التنازل"},...(config.letterTemplates||[])];},
  model(id){return this.templates.find(model=>model.id===Number(id));},
  isBank(data){return this.model(data.standaloneBook)?.bank===true;},
  isSettlement(data){return String(data.standaloneBook)==="184105";},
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
    return this.types(config).filter(t=>(transfer||!this.transfer(t,config))&&(!this.model(t.id)?.bank||bank)&&
      (String(t.id)===currentId||!SheetLibrary.retired("book:"+t.id,config.design)))
      .sort((a,b)=>this.priority(a,config)-this.priority(b,config)||a.name.localeCompare(b.name,"ar"));
  },
  setBrand(data){
    if(!this.isBank(data))return;
    if(Cloud.enabled)data.printCompanyId="bakheet";
    else data.companyId="bakheet";
    data.bookNoCompany=false;
  },
  bankName:"مصرف نور العراق الإسلامي",
  mode(data){const mode=data.bookValues?.settlementMode;return ["installments","payments"].includes(mode)?mode:"manual";},
  repayment(data,withRows=true){
    const mode=this.mode(data),total=amount(data.total),errors=[];
    if(!(total>0))errors.push("أدخل المبلغ المتبقي للتسوية.");
    const moneyLabel=value=>money(value)+" د.ع.";
    const start=data.firstDate, payments=[];
    let text="",rows=[];
    if(mode==="installments"){
      const agreement={...data,contractType:"installment",deposit:"",extras:[],phaseEnabled:false,intervalMonths:1};
      const result=calculate(agreement);
      errors.push(...result.errors);
      if(result.installmentsExceedBalance)errors.push("راجع المبلغ وعدد الأقساط وقيمتها ليبقى مبلغ موجب للقسط الأخير.");
      if(result.count>=1&&result.lastDate&&result.last>0&&!result.installmentsExceedBalance){
        const regular=result.count>1?" بقيمة "+moneyLabel(result.payment)+" للقسط الاعتيادي":"";
        text="يسدّد المبلغ على شكل أقساط شهرية عددها ("+result.count+") شاملة القسط الأخير"+regular+
          "، تبدأ بتاريخ "+dateLabel(start)+" وتنتهي بتاريخ "+dateLabel(result.lastDate)+
          "، وتبلغ قيمة القسط الأخير "+moneyLabel(result.last)+".";
      }
      if(text&&withRows)rows=Schedule.rows(agreement);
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
      rows=payments.map((item,i)=>({...item,label:"دفعة "+(i+1)}));
      if(rows.length){
        const last=rows.at(-1);
        text="يسدّد المبلغ على شكل دفعات عددها ("+rows.length+")، تبدأ بتاريخ "+dateLabel(rows[0].date)+
          " وتنتهي بتاريخ "+dateLabel(last.date)+". "+rows.slice(0,-1).map(p=>p.label+" بقيمة "+moneyLabel(p.value)+" بتاريخ "+dateLabel(p.date)+". ").join("")+
          "الدفعة الأخيرة بقيمة "+moneyLabel(last.value)+" بتاريخ "+dateLabel(last.date)+".";
      }
    }else if(!String(data.bookValues?.settlementText||"").trim())errors.push("اكتب طريقة سداد المبلغ أو اختر الأقساط أو الدفعات.");
    const custom=String(data.bookValues?.settlementText||"").trim();
    return {text:[text,custom].filter(Boolean).join("\n"),rows,errors:[...new Set(errors)]};
  },
  values(data){
    if(this.isBank(data))return {bankName:String(data.bookValues?.bankName||"").trim()||this.bankName};
    if(!this.isSettlement(data))return {};
    return {
      settlementSummary:this.repayment(data,false).text,
      settlementWaiverText:data.bookValues?.settlementWaiver?"وأقرّ بتنازلي عن المركبة المبينة تفاصيلها أدناه إلى الشركة بمحض إرادتي.":"",
    };
  },
  errors(data){
    if(this.isBank(data)){
      if(data.bookNoCompany||printedCompany(data)!=="bakheet")return ["هذا الكتاب مخصّص لشركة لؤلؤة البخيت."];
    }
    return this.isSettlement(data)?this.repayment(data,false).errors:[];
  },
  schedule(data,design){
    if(!this.isSettlement(data))return [];
    const {rows}=this.repayment(data);
    Schedule.entries=rows;
    const count=design?Math.max(1,Math.ceil(rows.length/Schedule.capacity)):Math.ceil(rows.length/Schedule.capacity);
    if(!count)return [];
    const template=Schedule.template({}),name="جدول سداد التسوية";
    const nodes=template.nodes.map(node=>node.id==="schedule-title"?{...node,html:name}:node.id==="schedule-meta"?{...node,html:node.html.replace("العقد","التسوية")}:node);
    return Array.from({length:count},(_,i)=>{
      const cols=Math.ceil((rows.length-i*Schedule.capacity)/Schedule.rowsPerColumn);
      return {...template,id:-i-1,name:i?name+" · "+(i+1):name,
        nodes:design?nodes:Schedule.layout(nodes,Math.min(3,Math.max(1,cols)))};
    });
  },
  text(id,name,html,x,y,w,h,fontSize=22,style={}){
    return {id,name,html,type:"text",x,y,w,h,fontFamily:CONTRACT_FONT,fontSize,weight:"700",align:"center",verticalAlign:"middle",lineHeight:1.15,color:"#203e55",...style};
  },
  branchHeader(page){
    if(page.nodes.some(n=>n.tokenRich?.token==="branch"||/\{\{branch\}\}/.test(n.html||"")))return;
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
    const {name,bank}=template,settle=id===184105,opening=id===184101,receive=id===184103;
    const text=(key,...args)=>this.text("book-"+id+"-"+key,...args);
    const nodes=[
      {id:"book-"+id+"-letterhead",type:"image",name:"فورمة الشركة",binding:"company",fit:"fill",x:0,y:0,w:210,h:297,z:-100},
      text("number","عدد الكتاب","العدد: {{number}}",121,32,69,7,18,{align:"right"}),
      text("date","تاريخ الكتاب","التاريخ: {{date}}",19,32,69,7,18,{align:"left"}),
      text("title","الموضوع","م / "+name,16,bank?59:49,178,12,26),
      text("manager","توقيع المدير المفوض","المدير المفوض<br>{{manager}}",18,246,81,24),
      text("organizer","المنظّم","المنظّم<br>{{organizer}}",113,253,78,16,18),
    ];
    if(bank){
      nodes.push(text("addressee","المصرف","إلى / {{bankName}} المحترمين",17,44,176,12,23),
        text("body","نص الكتاب",opening
          ?"تحية طيبة …<br>نحن {{company}}، نرجو التفضل بفتح حساب جارٍ لزبون شركتنا الموضّحة بياناته أدناه لغرض شراء مركبات من شركتنا حسب متطلباتكم، وتزويده بدفتر صكوك وتقديم التسهيلات المصرفية اللازمة."
          :"تحية طيبة …<br>نحن {{company}}، نرجو التفضل بغلق الحساب الجاري لزبون شركتنا الموضّحة بياناته أدناه بعد إتمام تسديد المبالغ المترتبة بذمته عن شراء المركبة.",
          19,77,172,43,22,{align:"right",verticalAlign:"top",weight:"400"}),
        ...this.columns(text,[["اسم الزبون","buyer"],["العنوان","buyerAddress"],...(opening?[["الهاتف","buyerPhone"]]:[])],124),
        text("notes","الملاحظة","{{notes}}",19,163,172,35,20,{align:"right",verticalAlign:"top",condition:"book-notes"}),
        text("regards","الختام","ولكم منا وافر الاحترام والتقدير.",19,208,172,11,22));
    }else{
      const body=settle
        ?"أنا الموقّع أدناه ({{buyer}})، أقرّ بأن المبلغ المتبقي في ذمتي إلى {{company}} هو {{total}} د.ع.، وأتعهد بسداده وفق الآلية الموضّحة أدناه."
        :receive
          ?"أنا الموقّع أدناه ({{buyer}})، أقرّ باستلامي من {{company}} المركبة المدرجة تفاصيلها أدناه، وأتعهد بتحمّل كامل المسؤولية وما يترتب على الاستلام من تبعات، ولأجله وقّعت."
          :"أنا الموقّع أدناه ({{buyer}})، أقرّ بتسليمي المركبة المدرجة تفاصيلها أدناه إلى {{company}} بكامل إرادتي، وأتحمّل كامل المسؤولية وما يترتب على التسليم من تبعات، ولأجله وقّعت.";
      nodes.push(text("body","نص التعهد",body,19,67,172,32,22,{align:"right",verticalAlign:"top",weight:"400"}));
      if(settle)nodes.push(
        text("plan","آلية السداد","{{settlementSummary}}",19,99,172,53,20,{align:"right",verticalAlign:"top"}),
        text("waiver","التنازل","{{settlementWaiverText}}",19,153,172,15,20,{align:"right",verticalAlign:"top",condition:"book-waiver"}));
      nodes.push(...this.columns(text,[["نوع المركبة","car"],["الموديل","model"],["اللوحة","plate"],["الشاصي","vin"],["اللون","color"]],settle?170:115),
        text("signature","توقيع وبصمة المتعهّد","توقيع وبصمة المتعهّد",113,230,78,10,21));
    }
    return {id,name,sheetCode:"office-book-"+id,nodes};
  },
  nim(page){
    const isNim=page.id===12004||page.sourcePage===12004||page.sheetCode==="sheet-12004nim";
    if(!isNim||page.nodes.some(n=>/\{\{externalBuyer\}\}/.test(n.html||"")))return;
    const buyer=page.nodes.find(n=>/\{\{buyer\}\}/.test(n.html||""));
    if(!buyer)return;
    const y=buyer.y-12,w=36,x=buyer.x+buyer.w-w;
    page.nodes.push(this.text("nim-dealer-title","عنوان التاجر","التاجر",x,y,w,9,21,{fill:"#294b58",color:"#fff",radius:1.4}),
      this.text("nim-dealer-name","اسم التاجر","{{externalBuyer}}",buyer.x,y,buyer.w-w-2,9,22,{stroke:"#bccad0",strokeWidth:.6,radius:1.4}));
  },
};

const Letters = {
  pages(scene, pages, book=d.standaloneBook) {
    if (!book) return pages.filter((p) => p.id < 12000);
    const id = Number(book);
    if (id < 12000) return pages.filter((p) => p.id === id);
    let page = scene.pages.find((p) => p.id === id);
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
