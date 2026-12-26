const BankNominations = {
  titles:{nomBank:"المصرف",nomBranch:"فرع المصرف",nomOffice:"فرع المصرف للطباعة",nomPrice:"سعر المصرف",nomMargin:"هامش الجدية",nomFinance:"مبلغ التمويل",nomFinanceWords:"التمويل كتابةً",nomNumber:"عدد الترشيح",nomPledge:"تعهّد نقل الملكية للمصرف"},
  values(data){
    const v=data.bookValues||{},t=BankTerms.terms(data),branch=BankTerms.clean(v.nomBranch);
    return {nomBank:v.nomBank||(BankDelivery.is(data)&&App.mode==="design"?"المصرف":""),nomBranch:branch,nomNumber:v.nomNumber||"",nomPrice:money(t.price),
      nomOffice:branch&&!/^(?:ال)?فرع(?:\s|$)/.test(branch)?"فرع "+branch:branch,
      nomMargin:String(v.nomMargin??"").trim()?money(t.margin):"",nomFinance:money(t.finance),nomFinanceWords:words(t.finance)};
  },
  page(preliminary){
    const id=preliminary?BankTerms.preliminary:BankTerms.id;
    const sheet={id,name:preliminary?"العقد الابتدائي":"ترشيح مصرفي",nodes:[],sheetCode:"office-book-"+id};
    const prefix="book-"+id+"-";
    const text=(key,...args)=>sheet.nodes.push(BookModels.text(prefix+key,...args));
    const image=(key,name,attrs)=>sheet.nodes.push({id:prefix+key,type:"image",name,...attrs});
    const borrower="#254767",vehicle="#17635f",finance="#505e74",ink="#192f43";
    const prose={align:"right",weight:"400",lineHeight:1.2,color:ink};
    const phones="{{buyerPhone}}  {{buyerPhone2}}";
    if(!preliminary){
      image("letterhead","ترويسة لؤلؤة البخيت",{binding:"company",fit:"fill",x:0,y:0,w:210,h:297,z:-100});
      text("number","العدد","العدد: {{number}}",132,32,59,8,18,{align:"right"});
      text("branch","الفرع","الفرع: {{branch}}",80,32,50,8,18);
      text("date","التاريخ","التاريخ: {{date}}",19,32,59,8,18,{align:"left"});
      text("recipient","المصرف والفرع","إلى / {{nomBank}} / {{nomOffice}}",19,43,172,15,22);
      text("title","الموضوع","م / ترشيح اسم",19,59,172,11,26);
      text("salutation","المخاطب","السيد مدير الفرع المحترم...",21,73,168,9,21,{align:"right"});
      text("body","نص الترشيح","تحية طيبة...<br>نرشح لكم اسم المواطن الراغب بشراء سيارة من منتجات شركتنا، راجين استلام المعاملة والبدء باتخاذ الإجراءات اللازمة.",21,83,168,25,21,prose);
      const row=(key,label,tone,y,html="{{"+key+"}}",size=19)=>{
        text(key+"-label",label,label,146,y,32,8,17,{fill:tone,color:"#ffffff",radius:1});
        text(key,label+" · القيمة",html,32,y,112.5,8,size,{color:ink,stroke:"#bfcdd4",strokeWidth:.75,radius:1});
      };
      row("buyer","الاسم",borrower,112);
      row("buyerPhone","الهاتف",borrower,122,phones);
      row("nomPrice","مبلغ المركبة",finance,135,"{{nomPrice}} د.ع.");
      row("nomMargin","هامش الجدية",finance,145);
      row("nomFinance","مبلغ التمويل",finance,155,"{{nomFinance}} د.ع.",21);
      row("car","نوع المركبة",vehicle,168);
      row("model","الموديل",vehicle,178);
      row("color","اللون",vehicle,188);
      row("plate","اللوحة",vehicle,198);
      row("vin","الشاصي",vehicle,208);
      text("regards","الختام","مع التقدير...",32,219,146,10,22);
      text("manager","توقيع المدير","المدير المفوض<br>{{manager}}",21,233,73,20,20);
      text("organizer","المنظّم","المنظّم: {{organizer}}",116,243,73,10,18);
      return sheet;
    }

    sheet.addedFor="book:"+BankTerms.id;
    // The contract has its own masthead. Its logo still follows the company settings.
    const shape=(key,name,x,y,w,h,fill,style={})=>sheet.nodes.push({
      id:prefix+key,type:"shape",shape:"rect",name,x,y,w,h,fill,strokeWidth:0,z:-1,...style
    });
    image("logo","شعار الشركة",{binding:"companySlot",slot:"headerLogo",fit:"contain",
      x:149,y:9,w:45,h:20,hideEmpty:true});
    text("title","العنوان","عقد ابتدائي",62,8,86,12,33,{color:ink});
    text("bank","المصرف والفرع","{{nomBank}} / {{nomOffice}}",64,20,82,12,16,{color:borrower});
    const meta=(key,label,y)=>{
      text(key+"-label",label,label,45,y,12,6,15,{align:"right",color:finance});
      text(key,label+" · القيمة","{{"+key+"}}",15,y,27,6,16,{color:ink});
    };
    meta("number","العدد",9);
    meta("date","التاريخ",16);
    meta("branch","الفرع",23);
    shape("header-divider","فاصل بيانات العقد",43,9,.35,20,"#b9c9d3");
    shape("header-accent","علامة العدد",43,9,.6,5,"#b32734");

    // A section's frame sits behind its editable fields. The title interrupts the
    // top rule without using a second image, so the same geometry works in print.
    const frame=(key,title,role,y,h,tone,edge)=>{
      shape(key+"-frame","إطار "+title,15,y,180,h,"#ffffff",
        {shape:"round",radius:3,stroke:edge,strokeWidth:1.25,z:-10});
      text(key+"-role",role,role,139,y-4,22,8,20,{fill:"#ffffff",color:tone});
      text(key,title,title,161,y-4,27,8,17,{fill:tone,color:"#ffffff",radius:1.5});
    };
    const line=(key,label,x,y,w,caption,html="{{"+key+"}}",size=17)=>{
      text(key+"-label",label,label,x+w-caption,y,caption,8,17,{align:"right",color:borrower});
      text(key,label+" · القيمة",html,x,y-1,w-caption-2,10,size,
        {lineHeight:1,textDecoration:"underline",decorationColor:"#a1b5c3",underlineWidth:.75,color:ink});
    };
    frame("seller","الطرف الأول","البائع",39,31,ink,"#8098ab");
    text("firstParty","صفة البائع","المدير المفوض لـ{{company}}، إضافةً لوظيفته.",22,44,166,12,18,prose);
    line("representative","المفوّض",101,57,87,20,"{{manager}}");
    line("address","العنوان",22,57,73,17);

    frame("purchaser","الطرف الثاني","المشتري",79,51,borrower,"#8098ab");
    line("buyer","الاسم",101,85,87,20);
    line("buyerId","رقم الهوية",22,85,73,17);
    line("buyerIdFrom","جهة الإصدار",101,95.5,87,20);
    line("buyerPhone","الهاتف",22,95.5,73,17,phones,16);
    line("buyerAddress","العنوان",22,106,166,20);
    line("district","محلة",138,116.5,50,20);
    line("street","زقاق",80,116.5,50,14);
    line("house","دار",22,116.5,50,14);

    text("terms","عنوان البنود","بنود العقد",164,133,30,8.5,21,{align:"right",color:ink});
    shape("terms-divider","فاصل عنوان البنود",163,135,.5,5,vehicle);
    text("sale-ordinal","رقم البند الأول","١.",154,134,6,7,18,{color:vehicle});
    text("sale","البند الأول","باع الطرف الأول إلى الطرف الثاني السيارة الموصوفة كالتالي:",16,134,137,7,18,prose);

    frame("vehicle","المركبة","والتمويل",150,46,vehicle,"#629b96");
    // One shared frame, with a single recessed strip for both amounts.
    const carField=(key,label,x,y,w,caption=23,size=18,amount=false)=>{
      text(key+"-label",label,label,x+w-caption,y,caption,8,17,{align:"right",color:vehicle});
      text(key,label+" · القيمة","{{"+key+"}}"+(amount?" د.ع.":""),x,y,w-caption-1,8,size,{color:amount?vehicle:ink});
    };
    carField("car","نوع السيارة",109,155,79,23,17);
    carField("model","الموديل",64,155,37,16);
    carField("color","اللون",22,155,40,12);
    carField("vin","الشاصي",109,164,79,23,17);
    carField("plate","رقم اللوحة",22,164,79);
    shape("amounts","خلفية المبالغ",19,173,172,10,"#eaf4f2",{shape:"round",radius:1.6});
    shape("car-divider","فاصل بيانات المركبة",104.8,156,.35,25,"#a2c4c0");
    carField("nomPrice","مبلغ السيارة",109,174,79,23,19,true);
    carField("nomFinance","مبلغ القرض",22,174,79,23,19,true);
    text("notes-label","عنوان الملاحظات","الملاحظات",165,183,23,10,17,{align:"right",color:vehicle});
    text("notes","الملاحظات","{{notes}}",22,183,142,10,16,{align:"right",weight:"400",lineHeight:1.1,color:ink});

    const clause=(key,name,number,body,y,h)=>{
      text(key+"-ordinal","رقم "+name,number,186,y,8,6,19,{align:"right",color:vehicle});
      text(key,name,body,16,y,168,h,18,{...prose,verticalAlign:"top"});
    };
    clause("inspection","البند الثاني","٢.","على المشتري فحص السيارة والتأكد من أنها خالية من العيوب والأضرار قبل مغادرة الشركة، وبخلافه الشركة غير مسؤولة والسيارة الخارجة غير قابلة للاسترجاع.",198,13);
    clause("delivery","البند الثالث","٣.","يقوم الطرف الأول بتسليم السيارة للطرف الثاني بعد استلام مبلغ القرض من الفرع المانح بعد استكمال كافة الإجراءات المطلوبة من المصرف من قبل الطرف الثاني.",213,13);
    clause("registration","البند الرابع","٤.","الشركة مسؤولة عن تسجيل السيارة وذلك عن طريق ممثلها أو الشخص المعتمد لديها.",228,7);
    clause("traffic","البند الخامس","٥.","على المشتري مراجعة دوائر المرور خلال شهر من تاريخ استلام السيارة، وبخلافه الشركة غير مسؤولة.",238,13);

    const signature=(key,label,value,x)=>{
      text(key+"-label","صفة التوقيع",label,x,254,64,7,16,{color:finance});
      text(key,"توقيع "+label,"{{"+value+"}}",x,259,64,13,18,{color:ink,lineHeight:1.1});
      shape(key+"-rule","خط توقيع "+label,x+5,282,54,.35,"#8fa8b8");
    };
    signature("first","الطرف الأول","manager",16);
    signature("signature","الطرف الثاني","buyer",130);
    text("organizer","المنظّم","المنظّم<br>{{organizer}}",81,254,48,16,16,{color:finance});
    return sheet;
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
    if(numeric){i.inputMode="numeric";i.dir="ltr";EntryLimits.apply(i,"","money");}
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
  async settings(host=null){
    if(!this.canManage())return;
    const dlg=host?this.el("div",null,"bank-dialog"):this.dialog("المصارف والتسعيرات"),msg=this.el("output","جارٍ تحميل التسعيرات…");
    if(host)host.replaceChildren(dlg);
    msg.setAttribute("role","status");
    dlg.classList.add("bank-admin");dlg.append(msg);
    let catalog;
    try{catalog=await this.load();}catch(e){
      msg.textContent=e.message;
      if(host)dlg.append(this.button("إعادة المحاولة",()=>this.settings(host)));
      return;
    }
    if(!dlg.isConnected||(!host&&!dlg.open))return;
    const banks=clone(catalog.banks),select=this.el("select"),nav=this.el("nav"),area=this.el("section"),
      foot=this.el("footer"),suggest=this.el("datalist");
    select.ariaLabel="المصرف المراد تعديله";
    suggest.id=host?"settings-bank-cars":"bank-cars";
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
      const policy=this.el("div",null,"bank-policy"),description=this.el("small");
      const explain=()=>description.textContent=bank.vehicleLien
        ?"يتعهّد المستلم بنقل الملكية ووضع إشارة الحجز المروري لصالح المصرف وتقديم نسخة من السنوية."
        :"يتعهّد المستلم بنقل الملكية وتقديم نسخة من السنوية إلى المصرف.";
      const choice=(key,label,on,off,enabled)=>{
        const input=this.el("select");
        input.ariaLabel=label;
        input.add(new Option(on,"yes"));input.add(new Option(off,"no"));
        input.value=enabled?"yes":"no";
        input.onchange=()=>{bank[key]=input.value==="yes";explain();};
        policy.append(this.field(label,input));
      };
      const {nomPreliminary,nomLien}=BankTerms.policy(bank);
      choice("requiresPreliminary","أوراق الترشيح","ترشيح مع عقد ابتدائي","ترشيح فقط",nomPreliminary);
      choice("vehicleLien","المركبة عند التسليم","محجوزة لصالح المصرف","حرّة",nomLien);
      explain();policy.append(description);area.append(policy);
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
      area.append(offices);
      BankPrices.editor(bank,banks,area,msg,save,suggest.id);
      area.append(this.button("حذف المصرف",()=>{
        if(confirm("حذف المصرف وتسعيراته من القائمة؟ ستبقى الترشيحات المؤرشفة كما هي.")){
          banks.splice(index,1);repaint(Math.max(0,index-1));
        }
      },"bank-remove"));
      if(!bank.name&&(!host||host.contains(document.activeElement)))name.focus();
    };
    const addBank=()=>{
      const incomplete=banks.findIndex(b=>!b.name.trim());
      if(incomplete!==-1){repaint(incomplete);return;}
      const available=banks.filter(b=>b.prices.some(p=>BankTerms.dinars(p.price)>0));
      const source=available.find(b=>b===banks[Number(select.value)])||(available.length===1?available[0]:null);
      let prices=[];
      try{if(source)prices=BankPrices.rows(source.prices);}
      catch(e){msg.textContent=e.message;return;}
      banks.push({id:crypto.randomUUID(),name:"",branches:[],prices,copiedFrom:source?.id,requiresPreliminary:true,vehicleLien:false});
      repaint(banks.length-1);
      if(source)msg.textContent="نُسخت تسعيرات "+source.name+" للمصرف الجديد. يمكنك تعديلها قبل الحفظ.";
    };
    select.onchange=()=>repaint(Number(select.value));
    nav.append(select,this.button("+ مصرف",addBank));
    const save=this.button("حفظ التغييرات",async()=>{
      save.disabled=true;msg.textContent="جارٍ الحفظ…";area.inert=nav.inert=true;
      try{
        const prepared=banks.map(b=>{
          try{return {...b,prices:BankPrices.rows(b.prices)};}
          catch(e){repaint(banks.indexOf(b));throw Error((b.name||"مصرف جديد")+" — "+e.message);}
        });
        const updated=await this.save(catalog.version,prepared);
        if(host){
          catalog=updated;
          save.disabled=false;area.inert=nav.inert=false;
          msg.textContent="حُفظت تسعيرات المصارف.";
        }else dlg.close();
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
    const names=new Map(bank.prices.map(p=>[BankTerms.key(p.car),p.car]));
    return [...names].map(([key,value])=>({value,car:cars.get(key)}))
      .filter(r=>[r.value,...(r.car?.aliases||[])].some(name=>BankTerms.key(name).includes(q)));
  },
  years(query=""){
    const bank=this.ui?.banks?.find(b=>b.id===d.bookValues?.nomBankId);
    if(!bank||!d.car)return [];
    const car=BankTerms.key(d.car),prefix=BankTerms.digits(query).trim();
    return bank.prices.filter(p=>p.year&&BankTerms.key(p.car)===car&&p.year.startsWith(prefix))
      .map(p=>({value:p.year})).sort((a,b)=>Number(b.value)-Number(a.value));
  },
  entryKeys:["nomBank","nomBranch","nomPrice","nomMargin","nomFinance"],
  groupPhones(grid){
    // Leave each input independent in the layout editor and in custom arrangements.
    if(BookEntry.draft)return;
    const first=grid.querySelector("#bookInput-buyerPhone"),second=grid.querySelector("#bookInput-buyerPhone2");
    if(!first||!second||first.parentElement.nextElementSibling!==second.parentElement)return;
    const row=this.el("div",null,"bank-phones book-wide"),title=first.previousElementSibling;
    row.setAttribute("role","group");
    row.ariaLabel=first.ariaLabel=title.textContent;
    second.ariaLabel=second.previousElementSibling.textContent;
    second.placeholder="اختياري";
    first.parentElement.replaceWith(row);
    second.parentElement.remove();
    row.append(title,first,second);
  },
  mount(grid,fields,prices){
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
        nomSource:branch,nomBranch:b?BankTerms.office(b,branch):"",...BankTerms.policy(b)});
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
    if(prices)this.install({banks:prices});
    else this.fetchPrices();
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
    if(current&&!d.rewriteRevision&&!BankTerms.policyMatches(v,current)){
      Object.assign(v,BankTerms.policy(current));
      updateInputPreview();
    }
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
    if(bank)Object.assign(v,{nomBank:bank.name},BankTerms.policy(bank));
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
      !v.nomPrice&&!d.model&&this.years().length?"اختر موديل المركبة لعرض تسعيرة المصرف.":
      !v.nomPrice?"لا توجد تسعيرة مطابقة. راجع المركبة والموديل.":stale?"التسعيرة المحفوظة تخص "+v.nomBank+" وتختلف عن القائمة الحالية.":
      !Number.isFinite(t.finance)?"تحقّق من الهامش. يجب ألا يتجاوز السعر.":
      (v.nomPreliminary===false?"ترشيح فقط":"مع عقد ابتدائي")+" · "+(v.nomLien?"المركبة محجوزة":"المركبة حرّة"));
  },
  async verify(data,prices){
    if(data.rewriteRevision)return;
    const catalog=prices||await this.load();
    if(!BankTerms.current(data,catalog.banks)){
      if(data===d&&this.mounted())this.install(catalog);
      throw Error("تغيّرت التسعيرة. راجع سعر المصرف ومبلغ التمويل قبل الإصدار.");
    }
    const bank=catalog.banks.find(b=>b.id===data.bookValues.nomBankId);
    if(!BankTerms.policyMatches(data.bookValues,bank)){
      if(data===d&&this.mounted()){
        this.install(catalog);
        throw Error("تغيّرت إعدادات المصرف. راجع أوراق الترشيح المحدّثة ثم أعد المحاولة.");
      }
      Object.assign(data.bookValues,BankTerms.policy(bank));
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
  pledgeId:"bank-delivery-pledge",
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
  addPledge(page){
    if((page.sourcePage??page.id)!==184103&&page.id!==918410700)return;
    if(page.removedBindings?.includes("nomPledge")||documentVariables(page).has("nomPledge")||
       page.nodes.some(n=>n.id===this.pledgeId))return;
    // Keep the approved receipt, placing the bank-only paragraph in its existing
    // gap between the vehicle table and signature. Never patch the shared head.
    const vin=page.nodes.find(n=>n.id==="book-184103-vin");
    const signature=page.nodes.find(n=>n.id==="book-184103-signature");
    const top=(vin?vin.y+vin.h:174)+1;
    const bottom=signature?.y??196;
    const y=bottom-top>=17?top:bottom+(signature?.h??10)+2;
    const h=bottom-top>=17?Math.min(22,bottom-top-1):18;
    page.nodes.push(BookModels.text(this.pledgeId,BankNominations.titles.nomPledge,"{{nomPledge}}",19,y,172,h,20,
      {align:"right",weight:"400",lineHeight:1.2}));
  },
  applyPolicy(data,catalog){
    if(data.rewriteRevision)return false;
    const v=data.bookValues,bank=catalog.banks.find(b=>b.id===v.nomBankId);
    const lien=bank?BankTerms.policy(bank).nomLien:v.nomLien===true;
    if(lien===v.nomLien)return false;
    v.nomLien=lien;
    return true;
  },
  async verify(data){
    if(data.rewriteRevision)return;
    const catalog=await BankNominations.load();
    if(data===d&&this.applyPolicy(data,catalog)){
      render();
      throw Error("تغيّرت حالة المركبة لدى المصرف. راجع نص تعهّد الاستلام المحدّث ثم أعد المحاولة.");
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
    data.bookValues.nomLien=v.nomLien===true;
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
        this.applyPolicy(entry.data,await BankNominations.load());
        if(!active())return;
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
