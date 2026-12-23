const BankNominations = {
  titles:{nomBank:"المصرف",nomBranch:"فرع المصرف",nomPrice:"سعر المصرف",nomMargin:"هامش التمويل",nomFinance:"مبلغ التمويل",nomFinanceWords:"التمويل كتابةً",nomNumber:"عدد الترشيح"},
  values(data){
    const v=data.bookValues||{},t=BankTerms.terms(data);
    return {nomBank:v.nomBank||"",nomBranch:v.nomBranch||"",nomNumber:v.nomNumber||"",nomPrice:money(t.price),
      nomMargin:money(t.margin),nomFinance:money(t.finance),nomFinanceWords:words(t.finance)};
  },
  page(preliminary){
    const id=preliminary?BankTerms.preliminary:BankTerms.id;
    const text=(key,...args)=>BookModels.text("book-"+id+"-"+key,...args);
    const name=preliminary?"العقد الابتدائي":"ترشيح مصرفي";
    const prose={align:"right",weight:"400",lineHeight:1.22};
    const nodes=[
      {id:"book-"+id+"-letterhead",type:"image",name:"فورمة الشركة",binding:"company",fit:"fill",x:0,y:0,w:210,h:297,z:-100},
      text("number","العدد","العدد: {{number}}",132,33,59,8,18,{align:"right"}),
      text("branch","الفرع","الفرع: {{branch}}",80,33,50,8,18),
      text("date","التاريخ","التاريخ: {{date}}",19,33,59,8,18,{align:"left"}),
    ];
    if(preliminary)nodes.push(
      text("title","العنوان","عقد ابتدائي لشراء مركبة",19,45,172,12,27),
      text("parties","الطرفان","الطرف الأول: {{shortCompany}}، ويمثّلها المدير المفوّض {{manager}}.<br>الطرف الثاني: {{buyer}}، رقم الهوية {{buyerId}}، صادرة عن {{buyerIdFrom}} بتاريخ {{buyerIdDate}}.",19,60,172,31,20,prose),
      text("body","موضوع العقد","اتفق الطرفان مبدئياً على شراء المركبة المبيّنة أدناه عن طريق {{nomBank}} / فرع {{nomBranch}}، وفق التسعيرة ومبلغ التمويل المثبتين في هذا العقد.",19,92,172,21,20,prose)
    );
    else nodes.push(
      text("recipient","المصرف والفرع","إلى / {{nomBank}}  ·  فرع {{nomBranch}}",19,45,172,11,23),
      text("title","الموضوع","م / ترشيح لتمويل شراء مركبة",19,57,172,11,25),
      text("body","نص الترشيح","تحية طيبة،<br>نرجو التفضّل بدراسة طلب تمويل شراء المركبة للزبون الواردة بياناته أدناه، ونرفق لكم العقد الابتدائي للاطّلاع واتخاذ ما يلزم.",19,71,172,26,20,prose),
      ...BookModels.columns(text,[["اسم الزبون","buyer"],["رقم الهاتف","buyerPhone"],["العنوان","buyerAddress"]],99)
    );
    const y=preliminary?116:132;
    nodes.push(...BookModels.columns(text,[["المركبة","car"],["الموديل واللون","model"],["الشاصي","vin"],
      ["رقم اللوحة","plate"],["سعر المصرف / د.ع","nomPrice"],["الهامش / د.ع","nomMargin"],["التمويل / د.ع","nomFinance"]],y));
    nodes.find(n=>n.html==="{{model}}").html="{{model}}  {{color}}";
    nodes.push(text("financeText","مبلغ التمويل كتابة","{{nomFinanceWords}}",19,y+77,172,11,18));
    if(preliminary)nodes.push(
      text("conditions","إتمام البيع","يُستكمل البيع والتسليم بعد موافقة المصرف على التمويل واستكمال إجراءات الطرفين.",19,207,172,19,20,prose),
      text("signature","توقيع الزبون","الطرف الثاني<br>{{buyer}}",19,233,82,22,20),
      text("first","توقيع الشركة","الطرف الأول<br>{{manager}}",109,233,82,22,20));
    else nodes.push(
      text("notes","ملاحظة مطبوعة","{{notes}}",19,222,172,17,18,{...prose,condition:"book-notes"}),
      text("manager","توقيع المدير","المدير المفوّض<br>{{manager}}",19,242,82,23,20),
      text("organizer","المنظّم","المنظّم: {{organizer}}",109,250,82,12,18));
    return {id,name,nodes,sheetCode:"office-book-"+id,...(preliminary?{addedFor:"book:"+BankTerms.id}:{})};
  },
  canManage(){return !seed.offline&&(!Cloud.enabled||Cloud.company?.role==="administrator");},
  async load(){
    if(seed.offline)return seed.config.bankCatalog||{version:0,banks:[]};
    if(Cloud.enabled)return Cloud.call("bank_catalog");
    return await getDB("bankCatalog")||{version:0,banks:[]};
  },
  async save(version,list){
    const banks=BankTerms.normalize(list);
    if(Cloud.enabled)return Cloud.call("bank_catalog_save",{version,banks});
    if((await this.load()).version!==version)throw Error("تغيّرت التسعيرات. أعد فتح القائمة قبل الحفظ.");
    const catalog={version:version+1,banks};
    await putDB("bankCatalog",catalog);
    return catalog;
  },
  el(tag,label,cls){
    const el=document.createElement(tag);
    if(label!=null)el.textContent=label;
    if(cls)el.className=cls;
    return el;
  },
  field(label,input,wide=false){
    const wrap=this.el("label",null,wide?"book-wide":"");
    wrap.append(this.el("span",label,"book-row-title"),input);
    return wrap;
  },
  button(label,action,cls){
    const btn=this.el("button",label,cls);btn.type="button";
    btn.onclick=e=>{e.stopPropagation();action(e);};return btn;
  },
  input(value,label,change,numeric=false){
    const i=this.el("input");i.value=value??"";i.ariaLabel=label;
    if(numeric){i.inputMode="numeric";i.dir="ltr";}
    if(change)i.oninput=()=>change(i.value);
    return i;
  },
  dialog(title){
    const dlg=this.el("dialog",null,"agency-dialog bank-dialog"),head=this.el("header");
    head.append(this.el("strong",title),this.button("إغلاق",()=>dlg.close()));
    dlg.dir="rtl";dlg.append(head);
    dlg.onclose=()=>dlg.remove();
    document.body.append(dlg);dlg.showModal();
    return dlg;
  },
  settingsButton(){return this.button("إدارة المصارف والتسعيرات",()=>this.settings(),"bank-settings");},
  async settings(){
    if(!this.canManage())return;
    const dlg=this.dialog("المصارف والتسعيرات"),msg=this.el("output","جارٍ تحميل التسعيرات…");
    dlg.classList.add("bank-admin");dlg.append(msg);
    let catalog;
    try{catalog=await this.load();}catch(e){msg.textContent=e.message;return;}
    if(!dlg.open)return;
    const banks=clone(catalog.banks),select=this.el("select"),nav=this.el("nav"),area=this.el("section"),
      foot=this.el("footer"),suggest=this.el("datalist");
    select.ariaLabel="المصرف المراد تعديله";
    suggest.id="bank-cars";
    for(const car of cfg.cars)suggest.append(new Option(car.name,car.name));
    const repaint=index=>{
      select.replaceChildren(...banks.map((b,i)=>new Option(b.name||"مصرف جديد",String(i))));
      select.disabled=!banks.length;
      select.value=String(index);
      area.replaceChildren();msg.textContent="";
      const bank=banks[index];
      if(!bank){area.append(this.el("p","أضف مصرفاً ثم أدخل أسعار المركبات بالدينار."));return;}
      const name=this.input(bank.name,"اسم المصرف",value=>{
        bank.name=value;select.options[index].textContent=value.trim()||"مصرف جديد";
      });
      name.maxLength=100;
      area.append(this.field("اسم المصرف",name));
      const offices=this.el("details");
      offices.append(this.el("summary","ربط فروع المصرف"),this.el("p","عند ترك الخانة فارغة يُستخدم اسم فرع الشركة."));
      const branches=new Set([...(Cloud.account?.companies||[]).flatMap(c=>c.branches.map(b=>b.name)),cfg.fixed.branch,...bank.branches.map(b=>b.branch)]);
      const grid=this.el("div",null,"bank-offices");
      for(const branch of branches)if(branch){
        const office=this.input(bank.branches.find(b=>b.branch===branch)?.name||"",branch,value=>{
          bank.branches=bank.branches.filter(b=>b.branch!==branch);
          if(value.trim())bank.branches.push({branch,name:value});
        });
        office.maxLength=120;office.placeholder=branch;grid.append(this.field(branch,office));
      }
      offices.append(grid);
      const rows=this.el("div",null,"bank-prices");
      const row=p=>{
        const line=this.el("div",null,"bank-price");
        const car=this.input(p.car,"المركبة",v=>p.car=v);
        car.setAttribute("list",suggest.id);car.placeholder="اسم المركبة";car.maxLength=140;
        const year=this.input(p.year,"الموديل",v=>p.year=v,true);year.placeholder="الكل";year.maxLength=4;
        const price=this.input(p.price?money(p.price):"","السعر بالدينار",v=>p.price=v,true);
        price.onchange=()=>{const n=BankTerms.dinars(p.price);if(n>0){p.price=n;price.value=money(n);}};
        const remove=this.button("×",()=>{bank.prices.splice(bank.prices.indexOf(p),1);line.remove();});
        remove.ariaLabel="حذف التسعيرة";
        line.append(car,year,price,remove);rows.append(line);return car;
      };
      const heading=this.el("div",null,"bank-price");
      for(const label of ["المركبة","الموديل","السعر بالدينار"])heading.append(this.el("strong",label));
      const addPrice=()=>{const p={car:"",year:"",price:""};bank.prices.push(p);row(p).focus();};
      for(const p of bank.prices)row(p);
      const actions=this.el("nav");
      actions.append(this.button("+ تسعيرة",addPrice),this.button("حذف المصرف",()=>{
        if(confirm("حذف المصرف وتسعيراته من القائمة؟ ستبقى الترشيحات المؤرشفة كما هي.")){
          banks.splice(index,1);repaint(Math.max(0,index-1));
        }
      },"bank-remove"));
      area.append(offices,this.el("small","اترك الموديل فارغاً لتطبيق السعر على كل السنوات. لسعر خاص أضف سطراً بسنة الموديل."),heading,rows,actions);
      if(!bank.name)name.focus();
    };
    const addBank=()=>{
      const incomplete=banks.findIndex(b=>!b.name.trim());
      if(incomplete!==-1){repaint(incomplete);return;}
      banks.push({id:crypto.randomUUID(),name:"",branches:[],prices:[]});repaint(banks.length-1);
    };
    select.onchange=()=>repaint(Number(select.value));
    nav.append(select,this.button("+ مصرف",addBank));
    const save=this.button("حفظ التغييرات",async()=>{
      save.disabled=true;msg.textContent="جارٍ الحفظ…";area.inert=nav.inert=true;
      try{
        const updated=await this.save(catalog.version,banks);
        dlg.close();
        if(this.mounted())this.install(updated);
      }catch(e){
        msg.textContent=e.status===409?"عدّل مستخدم آخر الأسعار. أعد فتح القائمة لمراجعة آخر تسعيرة.":e.message;
        save.disabled=false;area.inert=nav.inert=false;
      }
    },"agency-primary");
    foot.append(msg,save);dlg.append(nav,area,suggest,foot);
    if(banks.length)repaint(Math.max(0,banks.findIndex(b=>b.id===d?.bookValues?.nomBankId)));
    else addBank();
  },
  mounted(){
    return !!this.ui?.grid.isConnected&&BankTerms.is(d)&&this.ui.record===d.recordId;
  },
  cars(query){
    const bank=this.ui?.banks?.find(b=>b.id===d.bookValues?.nomBankId);
    if(!bank)return Workspace.carOptions(query);
    const cars=new Map(Workspace.carOptions("").map(c=>[BankTerms.key(c.value),c.car]));
    const q=BankTerms.key(query);
    return [...new Set(bank.prices.map(p=>p.car))].map(value=>({value,car:cars.get(BankTerms.key(value))}))
      .filter(r=>[r.value,...(r.car?.aliases||[])].some(name=>BankTerms.key(name).includes(q)));
  },
  entryKeys:["nomBank","nomBranch","nomPrice","nomMargin","nomFinance"],
  mount(grid,fields){
    const select=this.el("select"),office=this.input("","فرع المصرف"),price=this.input("","سعر المصرف",null,true),
      margin=this.input("","الهامش",null,true),finance=this.input("","مبلغ التمويل",null,true),
      info=this.el("small"),actions=this.el("div",null,"bank-tools book-wide");
    const refresh=this.button("تحديث السعر",()=>this.vehicleChanged());
    const retry=this.button("إعادة المحاولة",()=>this.fetchPrices());
    select.id="nomBank";office.id="nomBranch";price.id="nomPrice";margin.id="nomMargin";finance.id="nomFinance";
    office.maxLength=120;margin.placeholder="0";finance.readOnly=price.readOnly=true;finance.tabIndex=price.tabIndex=-1;
    select.onchange=()=>{
      const b=this.ui.banks.find(b=>b.id===select.value),branch=d.numberBranch||cfg.fixed.branch;
      Object.assign(d.bookValues||={}, {nomBankId:b?.id||"",nomBank:b?.name||"",
        nomSource:branch,nomBranch:b?BankTerms.office(b,branch):""});
      this.vehicleChanged();
    };
    office.onchange=()=>{(d.bookValues||={}).nomBranch=office.value.trim();updateInputPreview();};
    margin.oninput=()=>{
      const n=BankTerms.dinars(margin.value);
      finance.value=money(BankTerms.terms({bookValues:{...d.bookValues,nomMargin:margin.value}}).finance);
      margin.setAttribute("aria-invalid",String(!!margin.value&&(!Number.isFinite(n)||n>BankTerms.terms(d).price)));
    };
    margin.onchange=()=>{
      const n=BankTerms.dinars(margin.value);
      (d.bookValues||={}).nomMargin=Number.isFinite(n)?String(n):margin.value.trim();
      if(Number.isFinite(n))margin.value=money(n);
      this.sync();updateInputPreview();
    };
    actions.append(info,retry,refresh);
    if(this.canManage())actions.append(this.settingsButton());
    const controls=new Map([select,office,price,margin,finance].map(input=>[input.id,input]));
    for(const {key,label,wide} of fields)grid.append(this.field(label,controls.get(key),wide));
    // Reordering the template must not request prices or alter any saved quote.
    if(BookEntry.draft){select.add(new Option("اختر المصرف",""));return;}
    grid.append(actions);
    this.ui={grid,select,office,price,margin,finance,info,retry,refresh,record:d.recordId};
    this.fetchPrices();
  },
  async fetchPrices(){
    const ui=this.ui;
    ui.error="";ui.banks=null;this.sync();
    try{
      const catalog=await this.load();
      if(ui===this.ui&&this.mounted()&&!ui.banks)this.install(catalog);
    }catch(e){
      if(ui===this.ui&&this.mounted()&&!ui.banks){ui.error=e.message||"تعذّر تحميل الأسعار.";this.sync();}
    }
  },
  install(catalog){
    const ui=this.ui,v=d.bookValues||{};
    ui.banks=catalog.banks||[];ui.error="";
    ui.select.replaceChildren(new Option("اختر المصرف",""),...ui.banks.map(b=>new Option(b.name,b.id)));
    const current=ui.banks.find(b=>b.id===v.nomBankId),branch=d.numberBranch||cfg.fixed.branch;
    if(v.nomBankId&&!current)ui.select.add(new Option(v.nomBank+" (مؤرشف)",v.nomBankId));
    if(current&&v.nomSource&&branch&&branch!==v.nomSource&&!d.rewriteRevision){
      v.nomBranch=BankTerms.office(current,branch);v.nomSource=branch;
      updateInputPreview();
    }
    if(!v.nomPrice&&v.nomBankId&&d.car)this.vehicleChanged();
    else this.sync();
  },
  vehicleChanged(){
    if(!this.mounted())return;
    const v=d.bookValues||={},bank=this.ui.banks?.find(b=>b.id===v.nomBankId);
    const quote=BankTerms.quote(bank,d.car,d.model);
    if(bank)v.nomBank=bank.name;
    d.total=v.nomPrice=quote?String(quote.price):"";
    this.sync();updateInputPreview();
  },
  sync(){
    if(!this.mounted())return;
    const ui=this.ui,v=d.bookValues||{},t=BankTerms.terms(d);
    const bank=ui.banks?.find(b=>b.id===v.nomBankId);
    ui.select.disabled=!ui.banks?.length;
    ui.select.value=v.nomBankId||"";
    if(document.activeElement!==ui.office)ui.office.value=v.nomBranch||"";
    if(document.activeElement!==ui.margin)ui.margin.value=Number.isFinite(t.margin)&&v.nomMargin?money(t.margin):v.nomMargin||"";
    ui.price.value=money(t.price);ui.finance.value=money(t.finance);
    const stale=!!v.nomBankId&&!BankTerms.current(d,ui.banks);
    ui.retry.hidden=!ui.error;
    ui.refresh.hidden=!(stale&&BankTerms.quote(bank,d.car,d.model));
    ui.info.textContent=ui.error||(!ui.banks?"جارٍ تحميل الأسعار…":
      !ui.banks.length?"لم تُضف مصارف بعد.":!v.nomBankId?"اختر المصرف ثم المركبة.":
      !bank?"هذا المصرف غير متاح لترشيح جديد.":!d.car?"اختر المركبة من قائمة أسعار المصرف.":
      !v.nomPrice?"لا توجد تسعيرة مطابقة. راجع المركبة والموديل.":stale?"التسعيرة المحفوظة تخص "+v.nomBank+" وتختلف عن القائمة الحالية.":
      !Number.isFinite(t.finance)?"تحقّق من الهامش. يجب ألا يتجاوز السعر.":"");
  },
  async verify(data,prices){
    if(data.rewriteRevision)return;
    const catalog=prices||await this.load();
    if(!BankTerms.current(data,catalog.banks)){
      if(data===d&&this.mounted())this.install(catalog);
      throw Error("تغيّرت التسعيرة. راجع سعر المصرف ومبلغ التمويل قبل الإصدار.");
    }
  },
  followButton(entry,changed){
    const btn=this.button("",()=>this.history(entry,update=>{
      entry.bankUpdate=update;paint();changed?.(update);
    }),"bank-follow");
    const paint=()=>{
      btn.textContent=entry.bankUpdate?.status||BankTerms.statuses[0];
      btn.setAttribute("aria-label","متابعة الترشيح · "+btn.textContent);
      btn.setAttribute("aria-haspopup","dialog");
      btn.title="سجل المتابعة"+(entry.bankUpdate?.note?" · "+entry.bankUpdate.note:"");
    };
    paint();
    if(!Cloud.enabled)getDB("bank-follow:"+entry.data.recordId).then(items=>{
      if(!items?.length||!btn.isConnected)return;
      entry.bankUpdate=items[0];paint();
    }).catch(()=>{});
    return btn;
  },
  async events(entry,body){
    const {recordId:record,companyId:company}=entry.data;
    if(Cloud.enabled)return Cloud.call(body?"bank_append":"bank_history",{company,record,...body});
    const key="bank-follow:"+record,items=await getDB(key)||[];
    if(body&&!items.some(r=>r.request===body.request)){
      items.unshift({...body,status:body.status??items[0]?.status??BankTerms.statuses[0],author:cfg.fixed.organizer,stamp:new Date().toISOString()});await putDB(key,items);
    }
    return {updates:items,canUpdate:true};
  },
  async history(entry,changed){
    const dlg=this.dialog("متابعة الترشيح"),info=this.el("div",null,"bank-case");
    info.append(this.el("strong",entry.data.buyer),this.el("p",[entry.data.bookValues?.nomBank,entry.data.bookValues?.nomBranch,entry.data.car].filter(Boolean).join(" · ")));
    const error=this.el("output","جارٍ تحميل السجل…"),list=this.el("ol",null,"bank-timeline");
    dlg.append(info,error);
    let items,canUpdate;
    try{({updates:items,canUpdate}=await this.events(entry));}catch(e){error.textContent=e.message;return;}
    if(!dlg.open)return;
    const status=this.el("select"),area=this.el("textarea"),footer=this.el("footer");
    status.replaceChildren(...BankTerms.statuses.map(s=>new Option(s,s)));
    area.rows=3;area.maxLength=2000;area.placeholder="اكتب ملاحظة داخلية لا تظهر في الكتاب";
    const draw=()=>{
      error.textContent="";list.replaceChildren();
      status.value=items[0]?.status||BankTerms.statuses[0];
      for(const item of items){
        const line=this.el("li"),meta=this.el("div");
        meta.append(this.el("strong",item.status),this.el("time",SalesForms.time(item.stamp)));
        line.append(meta,this.el("small",item.author||""));
        if(item.note)line.append(this.el("div",item.note,"bank-note"));
        list.append(line);
      }
      if(!items.length)list.append(this.el("p","لم تُسجَّل متابعة بعد."));
    };
    let pending;
    const save=this.button("حفظ المتابعة",async()=>{
      const note=area.value.trim();
      if(!note&&status.value===(items[0]?.status||BankTerms.statuses[0])){
        error.textContent="اكتب ملاحظة أو غيّر حالة المعاملة.";return;
      }
      // A note alone must never undo a decision made while this dialog was open.
      const change=status.value===(items[0]?.status||BankTerms.statuses[0])?null:status.value;
      if(!pending||pending.note!==note||pending.status!==change)
        pending={note,status:change,request:crypto.randomUUID()};
      save.disabled=area.disabled=status.disabled=true;
      error.textContent="جارٍ الحفظ…";
      try{
        items=(await this.events(entry,pending)).updates;pending=null;area.value="";draw();changed(items[0]);
      }catch(e){error.textContent=e.message;}
      finally{save.disabled=area.disabled=status.disabled=false;}
    },"agency-primary");
    footer.append(error,save);
    if(canUpdate!==false)dlg.append(this.field("حالة المعاملة",status),this.field("ملاحظة المتابعة",area),footer);
    dlg.append(this.el("strong","سجل المتابعة"),list);
    draw();
  },
};

// Delivery is issued separately. Never reuse the nomination's number, QR, dates or signed scan.
const BankDelivery={
  id:BankTerms.delivery,
  is(data){return Number(data?.standaloneBook)===this.id;},
  fixed(page){return (page.sourcePage??page.id)===this.id;},
  allowed(branch,company=d?.companyId){
    const key="book:"+this.id;
    return !Cloud.restricted&&Cloud.canBrowseArchive(company,branch)&&
      !!cfg.companies.find(c=>c.id==="bakheet")&&
      !SheetLibrary.retired(key)&&!SheetLibrary.pending(key)&&
      Cloud.canCreateDocument({companyId:company,numberBranch:branch,standaloneBook:this.id});
  },
  errors(data){
    if(!data.bookValues?.nomRecord||!data.bookValues?.nomNumber)return ["اختر الترشيح من أرشيف المصرف قبل إصدار محضر التسليم."];
    if(!cfg.companies.some(c=>c.id==="bakheet")||data.bookNoCompany)return ["راجع شركة محضر التسليم وشركة المرفقات."];
    return !data.buyer?.trim()||!data.vin?.trim()?["أكمل اسم الزبون والشاصي في محضر التسليم."]:[];
  },
  page(){
    const text=(key,...args)=>BookModels.text("book-"+this.id+"-"+key,...args);
    return {id:this.id,name:"محضر تسليم مصرفي",sheetCode:"office-book-"+this.id,nodes:[
      {id:"book-"+this.id+"-letterhead",type:"image",name:"ترويسة لؤلؤة البخيت",binding:"company",fit:"fill",x:0,y:0,w:210,h:297,z:-100},
      text("number","العدد","العدد: {{number}}",132,33,59,8,18,{align:"right"}),
      text("branch","الفرع","الفرع: {{branch}}",80,33,50,8,18),
      text("date","التاريخ","التاريخ: {{date}}",19,33,59,8,18,{align:"left"}),
      text("bank","المصرف والفرع","إلى / {{nomBank}} · فرع {{nomBranch}}",19,49,172,11,23),
      text("title","الموضوع","محضر تسليم مركبة",19,64,172,13,27),
      text("body","نص المحضر","إشارة إلى ترشيحنا بالعدد {{nomNumber}}، سلّمت شركة {{shortCompany}} المركبة المبيّنة أدناه إلى الزبون {{buyer}}.",19,83,172,26,21,{align:"right",lineHeight:1.35}),
      ...BookModels.columns(text,[["المركبة","car"],["الموديل","model"],["اللون","color"],["رقم اللوحة","plate"],["الشاصي","vin"]],115),
      text("signer","المستلم","المستلم<br>{{buyer}}",109,204,82,29,20),
      text("agent","المنظّم","المنظّم<br>{{organizer}}",19,204,82,29,20),
    ]};
  },
  attachments(scene){
    const scope="book:"+this.id;
    const sources=[BookModels.page(184103,BookModels.model(184103)),scene.pages.find(p=>p.id===2),
      ...CompanySheets.pages(scene),scene.pages.find(p=>p.id===4)];
    const heads=ContractTemplates.sheetHeads(cfg.design||{});
    for(const source of sources){
      if(!source)throw Error("تعذّر العثور على إحدى أوراق التسليم. راجع الضمان والتخويل في التصاميم.");
      const id=918410700+sources.indexOf(source);
      if(scene.pages.some(p=>p.id===id))continue;
      const code=ContractTemplates.code(source,scope);
      const sheet=clone(heads.get(code)||source);
      Object.assign(sheet,{id,sourcePage:source.id,sourceScope:source.id===184103?"book:184103":"contract:installment",addedFor:scope,sheetCode:code});
      if(source.id===2)sheet.name="الضمان";
      scene.pages.push(sheet);
    }
  },
  validateBatch(entries){
    for(const {data,kind} of entries){
      if(kind!=="draft"||!this.is(data))continue;
      const [error]=this.errors(data);
      if(error)throw Error("الترشيح "+(data.bookValues?.nomNumber||"—")+" · "+data.numberBranch+" — "+error);
    }
  },
  make(entry){
    const source=entry.data,v=source.bookValues||{};
    if(!BankTerms.is(source)||!source.recordId||entry.kind!=="printed")throw Error("حدّث أرشيف الترشيحات وأعد التحديد.");
    if(!this.allowed(source.numberBranch,source.companyId))throw Error("لا تملك صلاحية التسليم في فرع "+source.numberBranch+".");
    const data=fresh();
    for(const field of ["buyer","buyerId","buyerIdDate","buyerIdFrom","buyerAddress","district","street","house","buyerPhone",
      "car","brand","color","model","plate","plateRegionOverride","mileage","vin","warrantyYears","customerPhoto"]){
      if(source[field]!=null)data[field]=source[field];
    }
    Object.assign(data,{recordId:"contract-"+crypto.randomUUID(),companyId:source.companyId,initialCompanyId:source.companyId,
      printCompanyId:printedCompany(source),plateCompanyMode:"manual",numberBranch:source.numberBranch,
      standaloneBook:String(this.id),pages:[this.id],bookTitle:BookModels.types().find(t=>t.id===this.id)?.name||"محضر تسليم مصرفي",
      bookValues:{nomNumber:String(source.number||""),nomRecord:source.recordId,nomRevision:entry.cloudRevision||""}});
    for(const key of ["nomBank","nomBranch","nomPrice","nomMargin","nomBankId"])data.bookValues[key]=String(v[key]??"");
    return {id:data.recordId,kind:"draft",data};
  },
  async prepare(ui,rows,{print=false}={}){
    if(!rows.length)return;
    const ticket=ui.listTicket,valid=()=>ticket===ui.listTicket&&!ticket?.aborted&&ui.listing;
    const packets=[];
    await Promise.all([SharedDefaults.ready(),DocumentInk.ready()]);
    for(let i=0;i<rows.length;i+=4){
      if(!valid())return;
      const loaded=await Promise.all(rows.slice(i,i+4).map(async ({entry})=>{
        const latest=await Cloud.getDocument(entry.data.recordId,"printed",undefined,ticket);
        if(!latest||latest.cloudRevision!==entry.cloudRevision)
          throw Error("تغيّر أحد الترشيحات المحددة. حدّث الأرشيف وأعد التحديد.");
        return this.make(latest);
      }));
      packets.push(...loaded);
    }
    if(!valid())return;
    if(packets.length===1&&!print){
      const entry=packets[0];
      return ui.launchDocument("جارٍ إعداد محضر التسليم",async active=>{
        await BranchNumbers.begin(entry.data);
        if(active())return Services.openEntry(entry,active);
      });
    }
    // A single nomination can still be completed in the editor. Validate a batch
    // in full before reserving any numbers or opening the print dialog.
    this.validateBatch(packets);
    const prompt=print?"طباعة محضر التسليم والتعهد والضمان والدليل والتخويل للزبون "+packets[0].data.buyer+"؟":"طباعة محاضر التسليم المحددة ("+packets.length+") مع مرفقاتها؟ يُحجز لكل معاملة عدد مستقل في فرعها.";
    if(!await Feedback.ask(prompt))return;
    if(valid())return ArchiveOutput.output(packets,"print");
  },
};
