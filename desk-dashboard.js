// The desk is read-only. Navigation re-reads the authorized register and
// intersects it with the IDs behind the selected figure.
const DeskDashboard={
  formsDashboard(){
    return Cloud.restricted&&["sales","finance"].includes(Cloud.company.department);
  },
  companyBuyer(){
    const key=name=>searchKey(name).replace(/^شركه/,"");
    const names=new Map();
    for(const c of cfg.companies)for(const name of [c.name,c.fullName]){
      const normalized=key(name);
      if(normalized)names.set(normalized,c.id);
    }
    return (r,kind=r.contractType)=>r.externalBuyerCompany||names.get(key(kind==="external"?r.externalBuyer:r.buyer));
  },
  saleMatcher(){
    const buyer=this.companyBuyer();
    return (r,kind=r.contractType)=>!buyer(r,kind)&&(kind==="external"?
      !!r.externalSellerCompany:["installment","cash","exchange"].includes(kind));
  },
  day(offset=0){
    return new Date(Date.now()+10800000+offset*86400000).toISOString().slice(0,10);
  },
  range(period=this.period){
    const today=this.day(),year=today.slice(0,4),month=today.slice(0,7);
    switch(period?.key){
      case "today":return {key:"today",from:today,to:today};
      case "week":{
        const elapsed=(new Date(today).getUTCDay()+1)%7; // Saturday through Friday
        return {key:"week",from:this.day(-elapsed),to:this.day(6-elapsed)};
      }
      case "year":return {key:"year",from:year+"-01-01",to:year+"-12-31"};
      case "range":
        if(calendarDateParts(period.from)&&calendarDateParts(period.to)&&period.from<=period.to)return period;
    }
    return {key:"month",from:month+"-01",to:new Date(Date.UTC(+year,+month.slice(5),0)).toISOString().slice(0,10)};
  },
  widgets:{
    metrics:"ملخص المبيعات",finance:"النظرة المالية",attention:"تحتاج متابعة",
    banks:"معاملات المصارف",ownership:"نقل الملكية",branches:"مقارنة الفروع",
    sellers:"فريق المبيعات",types:"حسب نوع العقد"
  },
  defaults(){
    const forms=this.formsDashboard(),role=Cloud.company.department;
    const order=forms?["metrics","attention","finance","types","branches","sellers"]:
      ["metrics","finance","attention","banks","ownership","branches","sellers","types"];
    if(role==="finance")order.splice(1,0,...order.splice(order.indexOf("finance"),1));
    if(role==="sales")order.splice(1,0,...order.splice(order.indexOf("types"),1));
    return {order,hidden:forms&&role==="sales"?["sellers","finance"]:[]};
  },
  layoutKey(){
    return "bk-dashboard-v1:"+Cloud.storageKey();
  },
  readLayout(){
    const defaults=this.defaults();
    try{
      const saved=JSON.parse(localStorage.getItem(this.layoutKey()));
      if(saved&&Array.isArray(saved.order)&&Array.isArray(saved.hidden)){
        const order=[...new Set([...saved.order,...defaults.order])].filter(k=>defaults.order.includes(k));
        const hidden=order.filter(k=>saved.hidden.includes(k));
        if(hidden.length<order.length)return {order,hidden};
      }
    }catch{}
    return defaults;
  },
  async open(ui,ticket,quiet){
    this.layout??=this.readLayout();
    const period=this.range(ui.restoredPeriod||this.period),forms=this.formsDashboard();
    delete ui.restoredPeriod;
    if(!quiet||!this.root?.isConnected){
      this.root=this.el("section","bk-main");
      this.dashboard=null;
      this.period=period;
      this.root.append(...this.dashHeader(forms),Activity.indicator("جارٍ تحميل لوحة المتابعة"));
      ui.showContent("home",this.root);
    }
    const current=()=>!ticket.aborted&&ui.listTicket===ticket&&this.root?.isConnected&&ui.currentTab==="home";
    const visible=k=>!this.layout.hidden.includes(k);
    const read=(scope,stats)=>ui.reportRows([scope],[],period.from,period.to,ticket,stats);
    const withTerms=visible("finance")||!forms&&visible("attention");
    const data={forms,withTerms};
    // Start all authorized reads together. A delayed transfer list should
    // never hold up sales or be counted as zero pending transfers.
    const core=async()=>{
      const docs=forms||Cloud.canBrowseArchive()
        ?await read(forms?"forms":"contracts",withTerms?"dashboard":true):[];
      if(!current())return;
      const sale=this.saleMatcher(),buyer=this.companyBuyer();
      data.contracts=docs.filter(r=>r.scope==="contracts");
      data.purchases=data.contracts.filter(r=>buyer(r,r.kind));
      data.rows=forms?docs:data.contracts.filter(r=>sale(r,r.kind));
      this.period=period;
      this.dashboard=data;
      ui.status.textContent="";
      this.paint();
    };
    const secondary=async scope=>{
      if(forms||!Cloud.canBrowseArchive()||!visible(scope)&&!visible("attention"))return;
      try{data[scope]=await read(scope,true);}
      catch(error){
        if([401,403].includes(error.status)||ticket.aborted)throw error;
        data[scope]=null;
      }
      if(current()&&this.dashboard===data)this.paint(scope);
    };
    await Promise.all([core(),secondary("banks"),secondary("ownership")]);
  },
  // Only a single earlier purchase and a single sale of the same complete VIN
  // by the same company within this report can establish a gross spread.
  matchedSales(sales,purchases){
    const buyer=this.companyBuyer();
    const index=(rows,buying)=>{
      const map=new Map();
      for(const row of rows){
        const vin=String(row.vin||"").trim().toUpperCase();
        const company=buying?buyer(row,row.kind):row.externalSellerCompany||row.company;
        if(!company||!/^[A-HJ-NPR-Z0-9]{17}$/.test(vin)||/^(.)\1+$/.test(vin))continue;
        const key=JSON.stringify([company,vin]);
        map.set(key,map.has(key)?null:row);
      }
      return map;
    };
    const costs=index(purchases,true),result=new Map();
    for(const [key,sale] of index(sales,false)){
      const cost=costs.get(key);
      if(sale?.total>0&&cost?.total>0&&+new Date(cost.when)<+new Date(sale.when))
        result.set(sale,sale.total-cost.total);
    }
    return result;
  },
  moneyPlan(row,forms){
    const scheduled=!forms&&(row.kind==="installment"||row.kind==="exchange"&&row.exchangeManual!=="1");
    const data={...row,...row.plan,contractType:row.kind};
    const upfront=["cash","external"].includes(row.kind)?cashTerms(data).cashReceived:data.deposit;
    const paid=amount(upfront),remaining=row.total-paid;
    const valid=row.total>0&&Number.isFinite(paid)&&remaining>=0;
    const unavailable=scheduled&&!row.plan&&row.count==null;
    const incomplete=[row.vin,row.buyer,row.number].some(value=>!String(value??"").trim());
    const result={paid,remaining,valid,unavailable,due:[],review:!valid||incomplete};
    if(!scheduled||unavailable)return result;
    const plan=calculate(data);
    if(plan.errors.length||plan.installmentsExceedBalance){
      result.review=true;result.invalidPlan=true;
    }else if(plan.count&&plan.lastDate>=this.day()&&data.firstDate<=this.day(29)){
      const start=this.day(),end=this.day(29);
      result.due=Schedule.rows(data).filter(p=>p.number&&p.date>=start&&p.date<=end);
    }
    return result;
  },
  bankStatus(row){
    const status=row.bankStatus||row.bank?.[5]||BankTerms.statuses[0];
    if(BankTerms.delivered(status))return "delivered";
    return status==="ملغاة"?"cancelled":status==="مرفوضة"?"rejected":"active";
  },
  drill(scope,rows,title){
    const ui=this.ui,forms=scope==="forms",tab=forms?"forms":"archive";
    if(forms)ui.formTab="published";
    else ui.setArchiveCollection(scope);
    delete ui.filtersByTab[tab];
    const state=ui.filterState(tab);
    if(!forms)state.collection=scope;
    Object.assign(state,{period:"range",from:this.period.from,to:this.period.to});
    if(rows){
      const ids=rows.map(r=>forms?r.formId:scope==="ownership"?r.transferId:r.recordId);
      state.desk={title,ids};
    }
    return this.go(tab);
  },
  groupRows(rows,field){
    const groups=new Map();
    for(const row of rows){
      const name=String(field(row)||"").trim()||"غير محدد";
      if(!groups.has(name))groups.set(name,[]);
      groups.get(name).push(row);
    }
    return [...groups].sort((a,b)=>b[1].length-a[1].length||a[0].localeCompare(b[0],"ar"));
  },
  dialog(title){
    const el=this.el,box=el("dialog","bk-sheet dash-sheet"),head=el("header");
    box.dir="rtl";box.ariaLabel=title;
    head.append(el("h2",null,title),this.action("إغلاق","x",()=>box.close(),"",true));
    box.append(head);box.onclose=()=>box.remove();
    this.ui.panel.append(box);
    return box;
  },
  customize(){
    const el=this.el,dialog=this.dialog("تخصيص الرئيسية"),list=el("ol","dash-options");
    const labels=this.labels(),foot=el("footer"),note=el("p","dash-note","اسحب لترتيب الأقسام أو استخدم الأسهم. يُحفظ اختيارك لهذا الحساب على هذا الجهاز.");
    let {order,hidden}=structuredClone(this.layout),drag;
    const save=this.action("حفظ الترتيب","check",()=>{
      const value={order,hidden};
      localStorage.setItem(this.layoutKey(),JSON.stringify(value));
      this.layout=value;dialog.close();
      // Reordering changes presentation only. Read again when revealing a
      // section whose rows or payment terms were omitted from this snapshot.
      const data=this.dashboard,visible=k=>!hidden.includes(k);
      if(!data||!data.withTerms&&(visible("finance")||!data.forms&&visible("attention"))||
        !data.forms&&["banks","ownership"].some(k=>!data[k]&&(visible(k)||visible("attention"))))
        return this.ui.open("home");
      this.paint();
    },"dash-primary");
    const move=(key,index,control)=>{
      order.splice(order.indexOf(key),1);order.splice(index,0,key);
      draw();
      const item=list.children[index];
      (item.querySelector("."+control+":enabled")||item.querySelector("input")).focus();
    };
    const draw=()=>{
      list.replaceChildren();
      order.forEach((key,i)=>{
        const item=el("li"),label=el("label"),check=el("input");
        item.draggable=true;item.dataset.widget=key;
        check.type="checkbox";check.checked=!hidden.includes(key);
        check.onchange=()=>{
          hidden=check.checked?hidden.filter(k=>k!==key):[...hidden,key];
          save.disabled=hidden.length===order.length;
        };
        label.append(check,el("span",null,labels[key]));
        const up=this.action("رفع "+labels[key],"up",()=>move(key,i-1,"raise"),"raise",true);
        const down=this.action("خفض "+labels[key],"down",()=>move(key,i+1,"lower"),"lower",true);
        up.disabled=!i;down.disabled=i===order.length-1;
        item.append(this.icon("menu"),label,up,down);
        item.ondragstart=e=>{drag=key;e.dataTransfer.setData("text/plain",key);e.dataTransfer.effectAllowed="move";};
        item.ondragover=e=>{if(drag){e.preventDefault();item.classList.add("over");}};
        item.ondragleave=()=>item.classList.remove("over");
        item.ondrop=e=>{if(drag){e.preventDefault();move(drag,i,"raise");drag=null;}};
        item.ondragend=()=>{drag=null;list.querySelectorAll(".over").forEach(n=>n.classList.remove("over"));};
        list.append(item);
      });
      save.disabled=hidden.length===order.length;
    };
    foot.append(save,this.action("استعادة الافتراضي",null,()=>{({order,hidden}=this.defaults());draw();}));
    dialog.append(note,list,foot);draw();dialog.showModal();
  },
  chooseDate(key){
    if(key!=="range"){
      this.period=this.range({key});
      return this.ui.open("home");
    }
    const el=this.el,box=this.dialog("فترة مخصصة"),form=el("form"),foot=el("footer");
    const field=(key,label)=>{
      const input=el("input"),wrap=el("label",null,label);
      input.type="date";input.required=true;
      input.value=this.period.key==="range"?this.period[key]:this.day();
      input.min="1900-01-01";input.max="9998-12-31";
      wrap.append(input);form.append(wrap);return input;
    };
    const from=field("from","من تاريخ"),to=field("to","إلى تاريخ");
    from.oninput=()=>{to.min=from.value;};from.oninput();
    const apply=el("button","dash-primary","تطبيق الفترة");apply.type="submit";
    form.onsubmit=e=>{
      e.preventDefault();
      if(!form.reportValidity())return;
      this.period={key,from:from.value,to:to.value};box.close();
      this.ui.open("home").catch(err=>Feedback.error(err));
    };
    foot.append(apply,this.action("إلغاء",null,()=>box.close()));
    form.append(foot);box.append(form);box.showModal();
  },
  labels(){
    return this.formsDashboard()?{...this.widgets,metrics:"الفورمات المنشورة",sellers:"البائعون",finance:"مبالغ الفورمات",attention:"حالة الاعتماد"}:this.widgets;
  },
  dashHeader(forms){
    const el=this.el,title=el("header","bk-dash-title"),dates=el("div","dash-period");
    const {from,to,key}=this.period;
    const fmt=new Intl.DateTimeFormat("ar-IQ-u-nu-latn",{timeZone:"Asia/Baghdad",day:"numeric",month:"long",year:"numeric"});
    const date=key==="month"?new Intl.DateTimeFormat("ar-IQ-u-nu-latn",{month:"long",year:"numeric"}).format(new Date(from+"T12:00:00Z")):
      fmt.formatRange(new Date(from),new Date(to));
    const actions=el("div","dash-actions");
    actions.append(this.action("تخصيص","sliders",()=>this.customize(),"dash-edit"),
      this.action(forms?"الفورمات":"أرشيف العقود","archive",()=>this.drill(forms?"forms":"contracts"),"bk-drill"));
    title.append(el("h1",null,(forms?"الفورمات المنشورة · ":"مبيعات ")+date),actions);
    dates.setAttribute("role","group");dates.ariaLabel="فترة العرض";
    for(const [k,label] of [["today","اليوم"],["week","هذا الأسبوع"],["month","هذا الشهر"],["year","هذه السنة"],["range","فترة مخصصة"]]){
      const btn=this.action(label,k==="range"?"calendar":null,()=>this.chooseDate(k));
      btn.setAttribute("aria-pressed",String(k===key));
      if(k==="week")btn.title="من السبت إلى الجمعة";
      dates.append(btn);
    }
    return [title,dates];
  },
  paint(update){
    if(!this.root||!this.dashboard)return;
    const data=this.dashboard,{forms}=data,el=this.el,labels=this.labels();
    const scope=forms?"forms":"contracts";
    const rows=data.rows.filter(r=>this.inBranch(r)),all=data.contracts.filter(r=>this.inBranch(r));
    const purchases=data.purchases.filter(r=>this.inBranch(r));
    const transfers=data.ownership?.filter(r=>this.inBranch(r)),banks=data.banks?.filter(r=>this.inBranch(r));
    const number=this.numberFormat??=new Intl.NumberFormat("en-US");
    const fmt=n=>Number.isFinite(n)?number.format(n):"—";
    const sum=(list,fn=r=>r.total)=>list.reduce((n,r)=>n+fn(r),0);
    const money=value=>fmt(value)+" د.ع";
    const grid=el("div","bk-analysis");
    const panels={},note=text=>el("p","dash-note",text);
    const block=(key,icon,cls="")=>{
      const card=el("section","dash-card "+cls),heading=el("h2");

      heading.append(this.icon(icon),el("span",null,labels[key]));card.append(heading);
      return panels[key]=card;
    };
    const link=(title,items,collection=scope,cls="")=>{
      const button=this.action(title,null,()=>this.drill(collection,items,title),cls,true);
      button.disabled=!items.length;
      return button;
    };
    const line=(parent,title,items,value,collection=scope,extra="")=>{
      const button=link(title,items,collection,"dash-line");
      const caption=el("span",null,title);
      if(extra)caption.append(el("small",null,extra));
      const amount=el("bdi","dash-num",value??fmt(items.length));
      button.ariaLabel=title+" · "+amount.textContent;
      button.append(caption,amount,this.icon("left"));parent.append(button);
    };
    const unavailable=(parent,value)=>parent.append(value===undefined
      ?Activity.indicator("جارٍ التحميل")
      :this.action("تعذّر التحميل · إعادة المحاولة",null,()=>this.ui.open("home"),"dash-retry"));
    if(!update&&!this.layout.hidden.includes("metrics")){
      const metrics=panels.metrics=el("div","bk-metrics"),sales=sum(rows);
      const metric=(title,n,unit)=>{
        const item=link(title,rows,scope,"bk-metric"),value=el("strong",null,fmt(n));value.dir="ltr";
        item.ariaLabel=title+" · "+fmt(n)+" "+unit;
        item.append(el("span",null,title),value,el("small",null,unit));metrics.append(item);
      };
      metric(forms?"قيمة الفورمات":"قيمة المبيعات",sales,"دينار عراقي");
      metric(forms?"عدد الفورمات":"المركبات المبيعة",rows.length,forms?"فورمة منشورة":"عقد بيع");
      metric(forms?"متوسط القيمة":"متوسط سعر البيع",rows.length?Math.round(sales/rows.length):0,"دينار عراقي");
    }
    // Reuse the same calculations when a branch or seller search changes.
    const needsPlans=!this.layout.hidden.includes("finance")||!forms&&!this.layout.hidden.includes("attention");
    const plans=needsPlans&&(data.plans??=new Map(data.rows.map(r=>[r,this.moneyPlan(r,forms)])));
    if(!update&&!this.layout.hidden.includes("finance")){
      const finance=block("finance","banks"),valid=rows.filter(r=>plans.get(r).valid);
      const paid=valid.filter(r=>plans.get(r).paid>0),due=valid.filter(r=>plans.get(r).remaining>0);
      line(finance,"الواصل المسجّل",paid,money(sum(paid,r=>plans.get(r).paid)));
      line(finance,"المتبقي من الثمن",due,money(sum(due,r=>plans.get(r).remaining)));
      if(!forms){
        const upcoming=rows.filter(r=>plans.get(r).due.length);
        const payments=upcoming.flatMap(r=>plans.get(r).due);
        const missing=rows.filter(r=>plans.get(r).unavailable||plans.get(r).invalidPlan).length;
        line(finance,"أقساط الـ 30 يوماً القادمة",upcoming,missing&&!payments.length?"—":money(sum(payments,p=>p.value)),scope,
          fmt(payments.length)+" قسطاً مجدولاً"+(missing?" · تعذّر حساب "+missing+" من الجداول":""));
        line(finance,"مشتريات الشركة",purchases,money(sum(purchases)),scope,"عدد عقود الشراء · "+fmt(purchases.length));
        const margins=data.margins??=this.matchedSales(data.rows,data.purchases);
        const matched=rows.filter(r=>margins.has(r));
        line(finance,"الربح الإجمالي للمبيعات المطابقة",matched,matched.length?money(sum(matched,r=>margins.get(r))):"—",scope,
          fmt(matched.length)+" من "+fmt(rows.length)+" · شراء سابق بنفس الشاصي والشركة ضمن الفترة");
      }
      finance.append(note((forms?"مبالغ الفورمات المنشورة فقط.":"حسب عقود الفترة. الواصل هو المقدمة أو الواصل النقدي، دون افتراض تحصيل الدفعات المجدولة.")+
        (valid.length<rows.length?" استُبعد "+(rows.length-valid.length)+" من حساب الواصل والمتبقي لعدم صحة المبالغ.":"")));
    }
    if(update!=="sellers"&&!this.layout.hidden.includes("attention")){
      const attention=block("attention","tasks","dash-attention");
      if(forms){
        line(attention,"بانتظار الاعتماد",rows.filter(r=>!r.approved&&!r.rejected));
        line(attention,"مرفوضة",rows.filter(r=>r.rejected));
        line(attention,"معتمدة",rows.filter(r=>r.approved&&!r.rejected));
      }else{
        line(attention,"مبيعات بدون بائع",rows.filter(r=>!r.seller?.trim()));
        line(attention,"عقود بدون نسخة موقعة",all.filter(r=>!r.signed));
        if(transfers)line(attention,"نقل ملكية بانتظار الاعتماد",transfers.filter(r=>r.approved===false),null,"ownership");
        if(banks)line(attention,"ترشيحات مصرفية جارية",banks.filter(r=>this.bankStatus(r)==="active"),null,"banks");
        line(attention,"مبيعات تحتاج مراجعة",rows.filter(r=>plans.get(r).review),null,scope,"بيانات ناقصة أو مبالغ أو جدول أقساط غير صالح");
        if(data.banks===null||data.ownership===null)unavailable(attention,null);
        else if(!banks||!transfers)attention.append(note("جارٍ تحديث المصارف ونقل الملكية…"));
      }
    }
    const table=(card,columns)=>{
      const table=el("table","dash-table"),head=table.createTHead().insertRow(),body=table.createTBody();
      table.ariaLabel=card.querySelector("h2").textContent;
      for(const title of columns){
        const th=el("th",null,title);th.scope="col";head.append(th);
      }
      card.append(table);
      return (name,cells,collection,total=false)=>{
        const tr=(total?table.createTFoot():body).insertRow();
        const th=el("th",null,name);th.scope="row";tr.append(th);
        cells.forEach(([subset,value],i)=>{
          const label=columns[i+1],td=tr.insertCell();td.dataset.label=label;
          const button=link(name+" · "+label,subset,collection);
          button.textContent=value??fmt(subset.length);
          button.ariaLabel+=" · "+button.textContent;td.append(button);
        });
      };
    };
    if(!forms&&(!update||update==="banks")&&!this.layout.hidden.includes("banks")){
      const bankCard=block("banks","banks");
      if(!banks)unavailable(bankCard,data.banks);
      else{
        const add=table(bankCard,["المصرف","الكل","المسلّمة","الجارية","الملغاة","المرفوضة"]);
        const bankRow=(name,items,total)=>add(name,[[items],...["delivered","active","cancelled","rejected"].map(key=>[items.filter(r=>this.bankStatus(r)===key)])],"banks",total);
        for(const [name,items] of this.groupRows(banks,r=>r.bankName||r.bank?.[0]))bankRow(name,items);
        bankRow("الإجمالي",banks,true);
        bankCard.append(note("حسب آخر حالة للترشيحات الصادرة في الفترة. يشمل التسليم معاملات انتظار نقل الملكية والمكتملة."));
      }
    }
    if(!forms&&(!update||update==="ownership")&&!this.layout.hidden.includes("ownership")){
      const transfer=block("ownership","qr");
      if(!transfers)unavailable(transfer,data.ownership);
      else{
        const scanned=transfers.filter(r=>r.scanned);
        const ratio=transfers.length?Math.round(scanned.length*100/transfers.length):null;
        const meter=el("div","dash-meter"),bar=el("div","bk-progress");
        bar.style.setProperty("--part",(ratio||0)+"%");
        meter.append(el("strong",null,ratio===null?"—":fmt(ratio)+"%"),el("span",null,"نسبة المسح"),bar);
        transfer.append(meter);
        line(transfer,"المعاملات المطبوعة",transfers,null,"ownership");
        line(transfer,"تم مسح الباركود",scanned,null,"ownership");
        line(transfer,"بدون مسح مسجّل",transfers.filter(r=>!r.scanned),null,"ownership");
        transfer.append(note("تُحسب كل معاملة مطبوعة في الفترة مرة واحدة، حتى مع تكرار المسح."));
      }
    }
    if(update&&update!=="sellers"){
      for(const [key,panel] of Object.entries(panels)){
        const previous=this.root.querySelector('[data-widget="'+key+'"]');
        if(!previous)continue;
        const focused=previous.contains(document.activeElement)&&document.activeElement.title;
        panel.dataset.widget=key;
        previous.replaceWith(panel);
        if(focused)Array.from(panel.querySelectorAll("button")).find(b=>b.title===focused)?.focus({preventScroll:true});
      }
      return;
    }
    if(!update&&!this.layout.hidden.includes("branches")){
      const branches=block("branches","store");
      const addBranch=table(branches,["الفرع",forms?"الفورمات":"العقود","القيمة · د.ع","المتوسط · د.ع","الحصة"]);
      const byBranch=new Map(this.groupRows(rows,r=>r.branch));
      for(const name of this.ui.registerBranches("home"))if(this.inBranch({branch:name})&&!byBranch.has(name))byBranch.set(name,[]);
      for(const [name,items] of byBranch){
        const value=sum(items),count=items.length;
        addBranch(name,[[items],[items,fmt(value)],[items,count?fmt(Math.round(value/count)):"—"],
          [items,rows.length?Math.round(100*count/rows.length)+"%":"—"]],scope);
      }
    }
    const ranking=(key,field)=>{
      const leader=key==="sellers";
      const holder=leader?null:el("div","bk-distribution");
      const card=block(key,leader?"user":"doc","bk-ranking"),list=el("ol");
      if(holder){holder.append(card);panels[key]=holder;}
      const groups=new Map();
      for(const row of rows){
        const name=String(row[field]||"").trim()||"غير محدد";
        const id=leader&&row.sellerId?row.sellerId:name;
        if(!groups.has(id))groups.set(id,{name,items:[]});
        groups.get(id).items.push(row);
      }
      [...groups.values()].sort((a,b)=>b.items.length-a.items.length||sum(b.items)-sum(a.items)||a.name.localeCompare(b.name,"ar")).forEach(({name,items},i)=>{
        if(leader&&this.query&&!searchKey(name).includes(searchKey(this.query)))return;
        const item=el("li"),rank=el("span","bk-rank",i+1),bar=el("div","bk-progress");
        bar.style.setProperty("--part",100*items.length/rows.length+"%");
        const button=link(name,items);button.append(el("strong",null,name));
        const unit=el("span","bk-sold",fmt(items.length)+" من "+fmt(rows.length)),amount=el("bdi","bk-amount",money(sum(items)));
        amount.dir="rtl";
        item.append(rank,button,amount,bar,unit);list.append(item);
      });
      card.append(list.children.length?list:note(rows.length?"لم يطابق البحث أي بائع":"لا توجد نتائج في الفترة المحددة"));
    };
    if(!this.layout.hidden.includes("sellers")||this.query)ranking("sellers","seller");
    if(update==="sellers"){
      const previous=this.root.querySelector('[data-widget="sellers"]');
      if(previous&&panels.sellers){
        panels.sellers.dataset.widget="sellers";
        previous.replaceWith(panels.sellers);
        return;
      }
      // Starting or clearing a search can temporarily reveal a hidden ranking.
      return this.paint();
    }
    if(!this.layout.hidden.includes("types"))ranking("types","title");
    for(const key of this.layout.order){
      if(this.layout.hidden.includes(key)&&!(key==="sellers"&&this.query))continue;
      const panel=panels[key];
      if(panel){panel.dataset.widget=key;grid.append(panel);}
    }
    this.root.replaceChildren(...this.dashHeader(forms),grid);
  }
};
