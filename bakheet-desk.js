// Presentation only. Never save a vehicle cut-out or a display font in a printable document.
const BakheetDesk={
  ...DeskControls,
  url(name){
    const path="assets/desk/"+name;
    return globalThis.contractPack?.[path]||path;
  },
  logo(){
    const mark=this.el("img","bk-logo");mark.src=this.url("bakheet.png");mark.alt="البخيت";return mark;
  },
  models:{UNIT:"uni-t",UNIK:"uni-k",UNIV:"uni-v",CS75PLUS:"cs75-plus",CS35PLUS:"cs35-plus",EADOPLUS:"eado-plus",CS95PLUS:"cs95",CS95:"cs95",ALSVIN:"alsvin"},
  modelKey(name){
    return String(name||"").toUpperCase().replace(/[^A-Z0-9]/g,"").replace(/^CHANGAN/,"").replace(/20\d{2}$/,"");
  },
  vehicle(name,big=false){
    if(!name)return null;
    let file=this.models[this.modelKey(name)];
    if(!file){
      const key=searchKey(name);
      const model=key&&cfg.cars?.find(c=>c.brand==="changan"&&this.models[this.modelKey(c.name)]&&c.aliases?.some(a=>searchKey(a)===key));
      if(!model)return null;
      file=this.models[this.modelKey(model.name)];
    }
    const photo=this.el("img","bk-vehicle");photo.alt="";photo.decoding="async";
    if(!big)photo.loading="lazy";
    photo.onerror=()=>photo.remove();photo.src=this.url(file+".webp");
    return photo;
  },
  query:"",
  clearScope(){
    this.items=null;this.query="";this.root?.replaceChildren();
  },
  drawer(show){
    document.body.classList.toggle("bk-drawer",show);
    this.railToggle?.setAttribute("aria-expanded",String(show));
    this.ui.panel.inert=show;
    if(show)this.rail.querySelector(".bk-phone-only")?.focus({preventScroll:true});
  },
  compact(){
    const mini=document.body.classList.toggle("bk-mini");
    this.collapse.ariaLabel=this.collapse.title=mini?"توسيع القائمة":"طي القائمة";
    try{localStorage.setItem("bk-compact",String(mini));}catch{}
  },
  async go(tab,target){
    this.drawer(false);
    if(tab==="home"){this.query="";if(this.search)this.search.value="";}
    if(tab==="home"&&this.ui.currentTab==="home"&&this.root?.isConnected){this.paint();return;}
    await this.ui.visit(tab,target);
  },
  writingBranch(member){
    const writable=Cloud.writingBranches(member);
    const chosen=this.creationScope===Cloud.accessScope()&&writable.find(b=>b.name===this.createAt);
    return (chosen||SalesForms.defaultFormBranch(member))?.name;
  },
  setWritingBranch(name){
    this.creationScope=Cloud.accessScope();this.createAt=name;
    if(this.branchInput?.isConnected)this.branchInput.value=name;
    this.renderChoices?.();
  },
  addSection(ui){
    const el=this.el,root=el("div","bk-create-list"),head=el("div","bk-create-header");
    const member=Cloud.account.companies.find(c=>c.id===d?.companyId)||Cloud.company;
    const branches=Cloud.writingBranches(member);
    head.append(el("strong",null,"إضافة"));
    if(branches.length>1){
      const select=this.branchInput=ui.select("فرع الإنشاء",branches.map(b=>[b.name,b.name]),this.writingBranch(member));
      select.onchange=()=>this.setWritingBranch(select.value);
      const label=el("label","bk-create-branch","فرع الكتابة");
      label.append(select,this.icon("down"));head.append(label);
    }
    const body=el("div","bk-choices");
    root.append(head,body);
    const group=(kind,label,icon,items)=>{
      const section=el("section",kind==="book"?"bk-template-list bk-books":"bk-template-list");
      section.ariaLabel="إضافة "+label;
      const title=el("div","bk-kind"),links=el("div","bk-templates");
      title.append(this.icon(icon),el("span",null,label));section.append(title,links);
      for(const [name,run,,color] of items){
        const btn=this.action(name,null,()=>{
          this.drawer(false);
          if(!btn.isConnected)return;
          return Activity.run(run,btn);
        },"bk-template");
        if(color)btn.style.setProperty("--dot",color);
        btn.title=name;btn.ariaLabel="إضافة "+label+" "+name;links.append(btn);
      }
      return section;
    };
    let version=0;
    const draw=this.renderChoices=async()=>{
      const token=++version,branch=this.writingBranch(member);
      body.replaceChildren();body.setAttribute("aria-busy","true");
      try{
        const {contracts,book}=await ui.writingChoices(branch);
        if(token!==version||!root.isConnected)return;
        if(contracts.length)body.append(group("contract","عقد","contracts",contracts));
        if(book.length)body.append(group("book","كتاب","letter",book));
        if(!body.children.length)body.append(el("small","bk-no-options","لا توجد قوالب متاحة لهذا الفرع"));
      }catch(error){
        if(token===version&&root.isConnected)body.replaceChildren(this.action("إعادة تحميل القوالب","list",draw,"bk-link"));
      }finally{if(token===version)body.removeAttribute("aria-busy");}
    };
    queueMicrotask(draw);
    return root;
  },
  buildRail(ui,tab){
    const el=this.el,archive=tab==="archive",browse=!Cloud.restricted&&Cloud.canBrowseArchive();
    const selected=archive?ui.filterState("archive").collection||"contracts":"";
    const nav=(title,key,action,on)=>this.navButton(title,key,action,on,"bk-link");
    const shade=this.action("إغلاق القائمة",null,()=>this.drawer(false),"bk-shade",true);
    shade.tabIndex=-1;
    const rail=this.rail=el("aside","bk-rail"),brand=el("div","bk-brand"),menu=el("nav","bk-links");
    rail.ariaLabel="مساحة البخيت";menu.ariaLabel="أقسام المنظومة";
    const mini=document.body.classList.contains("bk-mini");
    this.collapse=this.action(mini?"توسيع القائمة":"طي القائمة","panel",()=>this.compact(),"bk-collapse",true);
    brand.append(this.logo(),this.collapse,this.action("إغلاق القائمة","x",()=>this.drawer(false),"bk-phone-only",true));
    const home=()=>this.go("home"),forms=()=>this.go("forms");
    const shortcuts=el("nav","bk-shortcuts");shortcuts.ariaLabel="اختصارات";
    const tail=el("div","bk-footer");
    if(!Cloud.restricted){
      if(browse)menu.append(nav("الرئيسية","home",home,tab==="home"));
      if(browse){
        const section=el("div","bk-archive");
        const entries=el("div","bk-nested");
        const header=nav("الأرشيف","archive",()=>{
          if(!this.mobile.matches&&document.body.classList.contains("bk-mini"))this.compact();
          this.archiveClosed=!this.archiveClosed;update();
        });
        header.append(this.icon("down"));
        const update=()=>{entries.hidden=!!this.archiveClosed;header.setAttribute("aria-expanded",String(!entries.hidden));};
        if(archive)this.archiveClosed=false;
        update();
        for(const [key,title,icon] of [["contracts","العقود","doc"],["ownership","نقل الملكية","transfer"],["letters","الكتب","letter"],["banks","المصارف","banks"],["agencies","الوكالات","agencies"]]){
          if(key==="agencies"&&!AgencyRegister.allowed())continue;
          entries.append(nav(title,icon,()=>this.go("archive",key),selected===key));
        }
        section.append(header,entries);menu.append(section);
      }
      menu.append(this.addSection(ui));
      if(Cloud.enabled&&(Cloud.company.department==="contracts"||ui.managesBranches))
        shortcuts.append(nav("المحذوفات","trash",()=>{this.drawer(false);return WorkspaceShell.trash();}));
      shortcuts.append(nav("المسودات","drafts",()=>this.go("drafts"),tab==="drafts"));
    }
    const formLine=el("div","bk-form-line");
    formLine.append(nav(Cloud.hr?"كشف المبيعات":"الفورمات","forms",forms,tab==="forms"));
    const newForm=()=>{this.drawer(false);return ui.startNewForm();};
    if(ui.canCreateForm)formLine.append(this.action("فورمة جديدة","drafts",newForm,"bk-write-form"));
    menu.insertBefore(formLine,menu.querySelector(".bk-create-list"));
    if(!Cloud.hr)shortcuts.append(nav("قارئ الباركود","qr",()=>{this.drawer(false);WorkspaceShell.reader();}));
    const theme=()=>{
      const dark=document.documentElement.dataset.theme==="dark";
      const btn=this.action(dark?"المظهر الفاتح":"المظهر الداكن",dark?"sun":"moon",()=>{
        UIPreferences.set("theme",dark?"cloud":"graphite");btn.replaceWith(theme());
      },"bk-mode",true);
      return btn;
    };
    const user=Cloud.account?.name||"المستخدم";
    const role=({administrator:"مدير النظام",branch_manager:"مسؤول الفرع"})[Cloud.company.role]||
      ({hr:"الموارد البشرية",sales:"المبيعات",finance:"المالية",contracts:"العقود"})[Cloud.company.department]||Cloud.company.name;
    const profile=this.action("حسابي",null,()=>{this.drawer(false);return EmployeeAccount.open();},"bk-profile",true);
    const id=el("div","bk-id");id.append(el("strong",null,user),el("small",null,role));
    profile.append(EmployeeAccount.picture(Cloud.account),id);
    tail.append(profile,theme());
    if(!Cloud.restricted)tail.append(this.action("الإعدادات","settings",()=>{this.drawer(false);return ui.settings(tab);},"bk-mode",true));
    rail.append(brand,menu,shortcuts,tail);
    const bar=el("nav","bk-bottom");bar.ariaLabel="التنقل السريع";
    if(browse)bar.append(nav("الرئيسية","home",home,tab==="home"));
    if(browse)bar.append(nav("الأرشيف","archive",()=>{
      this.drawer(true);if(this.archiveClosed)menu.querySelector(".bk-archive>.bk-link").click();
    },archive));
    if(ui.canCreateForm&&tab==="forms")bar.append(nav("فورمة جديدة","drafts",newForm));
    bar.append(nav("الفورمات","forms",forms,tab==="forms"));
    this.railToggle=nav("المزيد","menu",()=>this.drawer(true));this.railToggle.setAttribute("aria-expanded","false");
    bar.append(this.railToggle);
    this.shell.replaceChildren(shade,rail,bar);
  },
  placeSearch(register){
    if(!this.lookup)return;
    const tools=register?.querySelector(".forms-actions,.agency-bar");
    this.filterObserver?.disconnect();
    this.lookup.replaceChildren();
    if(!tools)return;
    let field=tools.querySelector(".register-search"),branch=tools.querySelector(".register-branch");
    if(tools.matches(".agency-bar")){
      branch=tools.querySelector("select[aria-label=الفرع]");
      field=this.el("label","register-search");
      field.append(this.icon("search"),tools.querySelector("input[type=search]"));
    }
    const bank=tools.querySelector(".register-bank");
    if(branch)this.lookup.append(branch);
    if(bank)this.lookup.append(bank);
    if(field)this.lookup.append(field);
    if(tools.matches(".forms-actions")){
      const filters=this.el("div","bk-filters");
      const seller=tools.querySelector(".published-seller"),refresh=this.ui.refreshButton;
      const all=tools.querySelector(":scope>input[type=checkbox]");
      if(all){all.title=all.ariaLabel;this.lookup.prepend(all);}
      for(const control of tools.querySelectorAll(":scope > :is(.register-filter-toggle,.filter-period-select,.filter-reset)"))filters.append(control);
      this.lookup.append(filters);
      const title=this.el("h1","bk-title",this.ui.identity.querySelector("h1").textContent);
      this.lookup.prepend(title);
      const fields=register.querySelector(".filter-fields");
      const bankBar=bank&&this.el("div","bank-scopes");
      if(bankBar){bankBar.hidden=true;tools.after(bankBar);}
      let compact;
      const fit=()=>{
        const small=this.ui.panel.clientWidth<(bank?990:seller?970:770);
        if(compact===small)return;
        compact=small;
        if(small){
          if(seller)fields.prepend(seller);
          if(bankBar){
            bankBar.hidden=false;
            if(branch)bankBar.append(branch);
            bankBar.append(bank);
          }else if(branch)fields.prepend(branch);
          fields.append(refresh);
        }else{
          if(branch)field.before(branch);
          if(bank){field.before(bank);bankBar.hidden=true;}
          if(seller)filters.prepend(seller);
          filters.append(refresh);
        }
      };
      fit();this.filterObserver=new ResizeObserver(fit);this.filterObserver.observe(this.ui.panel);
      return;
    }
    const title=this.el("h1","bk-title",this.ui.identity.querySelector("h1").textContent);
    const block=this.el("div","bk-register-title");
    block.append(title,this.ui.refreshButton);
    const all=tools.querySelector(":scope > input[type=checkbox]");
    if(all)all.after(block);else tools.prepend(block);
  },
  detach(ui){
    if(!this.ui)return;
    this.filterObserver?.disconnect();
    this.drawer(false);
    this.controls?.remove();this.controls=null;this.lookup=null;
    this.renderChoices=this.branchInput=null;
    ui.panel?.classList.remove("bk-register","bk-start","bk-compact-view");
    this.shell.hidden=true;
    this.root=null;this.search=null;
  },
  init(ui){
    this.ui=ui;
    this.shell=this.el("div");this.shell.id="bkShell";this.shell.dir="rtl";
    document.body.append(this.shell);
    try{document.body.classList.toggle("bk-mini",localStorage.getItem("bk-compact")==="true");}catch{}
    this.mobile=matchMedia("(max-width: 760px)");
    const resize=()=>{
      if(this.shell.hidden)return;
      const compact=this.mobile.matches||ui.panel.clientWidth<675;
      if(!this.mobile.matches&&document.body.classList.contains("bk-drawer"))this.drawer(false);
      if(compact===this.compactView)return;
      this.compactView=compact;
      ui.panel.classList.toggle("bk-compact-view",compact);
    };
    this.viewport=new ResizeObserver(resize);this.viewport.observe(ui.panel);
    this.mobile.addEventListener("change",resize);
    window.addEventListener("keydown",event=>{
      if(!this.controls?.isConnected||ui.panel.hidden||document.querySelector("dialog[open]")||!ui.panel.contains(ui.bar))return;
      if(document.body.classList.contains("bk-drawer")){
        if(event.key==="Escape"){event.preventDefault();this.drawer(false);this.railToggle.focus();}
        return;
      }
      if((event.ctrlKey||event.metaKey)&&event.code==="KeyK"){
        event.preventDefault();
        const input=this.search||ui.panel.querySelector('.register-search input');
        if(input){this.revealSearch();input.focus();input.select();}
      }
    });
  },
  revealSearch(){
    if(!this.search)return;
    this.controls.classList.add("bk-search-open");this.search.focus();
  },
  homeSearch(controls){
    const ui=this.ui,el=this.el,branch=el("label","bk-branch");
    const choices=ui.registerBranches("home"),values=choices.map(name=>[name,name]);
    if(choices.length!==1)values.unshift(["","جميع الفروع"]);
    if(ui.selectedBranches.length>1)values.unshift(["*","فروع محددة"]);
    const select=ui.select("عرض أعمال الفرع",values,ui.selectedBranches.length>1?"*":ui.registerBranch||values[0][0]);
    select.disabled=choices.length<2;
    const size=()=>{select.style.width=Math.min(19,Math.max(5,(select.selectedOptions[0]?.text||"").length*.62+2.4))+"em";};
    select.onchange=()=>{
      if(select.value==="*")return;
      ui.selectedBranches=select.value?[select.value]:[];select.querySelector('option[value="*"]')?.remove();
      size();this.paint();
    };
    size();branch.append(this.icon("store"),select,this.icon("down"));controls.append(branch);
    const label=el("label","bk-find");
    this.search=el("input");this.search.type="search";this.search.value=this.query;
    this.search.ariaLabel="البحث عن بائع";this.search.placeholder="بحث باسم البائع";
    this.search.oninput=()=>{this.query=this.search.value;this.paint();};
    const close=()=>{this.controls?.classList.remove("bk-search-open");this.search?.blur();};
    this.search.onkeydown=e=>{if(e.key==="Escape")close();};
    const kbd=el("kbd",null,"Ctrl K");kbd.dir="ltr";
    label.append(this.icon("search"),this.search,kbd,this.action("إغلاق البحث","x",close,"bk-phone-only",true));
    controls.append(label,this.action("بحث","search",()=>this.revealSearch(),"bk-phone-only",true));
  },
  header(ui,tab){
    if(!this.ui)this.init(ui);
    const scope=Cloud.accessScope();
    if(scope!==this.scope){this.scope=scope;this.clearScope();}
    const home=tab==="home",el=this.el;
    this.shell.hidden=false;
    ui.panel.classList.add("bk-register");ui.panel.classList.toggle("bk-start",home);
    this.compactView=this.mobile.matches||ui.panel.clientWidth<675;
    ui.panel.classList.toggle("bk-compact-view",this.compactView);
    const controls=this.controls=el("div","bk-controls");
    controls.append(this.logo());
    if(home)this.homeSearch(controls);
    else{
      this.lookup=el("div","bk-lookup");
      controls.append(this.lookup);
    }
    ui.bar.prepend(controls);
    this.buildRail(ui,tab);
  },
  inBranch(row){
    const branches=this.ui.selectedBranches;
    return !branches.length||branches.includes(row.branch);
  },
  async open(ui,ticket,quiet){
    if(!quiet||!this.root?.isConnected){
      this.root=this.el("section","bk-main");
      this.root.append(Activity.indicator("جارٍ تحميل مبيعات الشهر"));
      ui.showContent("home",this.root);
    }
    const month=new Date(Date.now()+10800000).toISOString().slice(0,7);
    const last=new Date(Date.UTC(+month.slice(0,4),+month.slice(5),0)).toISOString().slice(0,10);
    // Count only issued sales. Publication, signing, forms and draft rows are not additional sales.
    const rows=Cloud.canBrowseArchive()?await ui.reportRows(["contracts"],[],month+"-01",last,ticket,true):[];
    if(ticket.aborted||ui.listTicket!==ticket||!this.root?.isConnected||ui.currentTab!=="home")return;
    this.month=month;
    const isSale=this.saleMatcher();
    this.items=rows.filter(r=>r.scope==="contracts"&&isSale(r,r.kind));
    ui.status.textContent="";this.paint();
  },
  saleMatcher(){
    // Identify the buyer on this contract. A missing salesperson only affects
    // attribution, and a vehicle purchased earlier may have since been sold.
    const companyName=name=>searchKey(name).replace(/^شركه/,"");
    const ownNames=new Set(cfg.companies.flatMap(c=>[c.name,c.fullName]).map(companyName).filter(Boolean));
    return (r,kind=r.contractType)=>{
      if(r.externalBuyerCompany)return false;
      const external=kind==="external";
      if(ownNames.has(companyName(external?r.externalBuyer:r.buyer)))return false;
      // External deals between two third parties are outside company sales.
      return external?!!r.externalSellerCompany:["installment","cash","exchange"].includes(kind);
    };
  },
  paint(){
    if(!this.root||!this.items)return;
    const el=this.el,rows=this.items.filter(r=>this.inBranch(r));
    const fmt=new Intl.NumberFormat("en-US",{maximumFractionDigits:2}).format;
    const sum=list=>list.reduce((n,r)=>n+(r.total||0),0);
    const groups=key=>{
      const m=new Map();
      for(const r of rows){
        const name=String(r[key]||"").trim()||"غير محدد";
        const id=key==="seller"&&r.sellerId?r.sellerId:name;
        const g=m.get(id)||{name,count:0,value:0};
        g.count++;g.value+=r.total||0;m.set(id,g);
      }
      return [...m.values()].sort((a,b)=>b.count-a.count||b.value-a.value||a.name.localeCompare(b.name,"ar"));
    };
    const month=new Intl.DateTimeFormat("ar-IQ-u-nu-latn",{month:"long",year:"numeric",timeZone:"Asia/Baghdad"}).format(new Date(this.month+"-01T00:00:00Z"));
    const title=el("header","bk-dash-title");
    title.append(el("h1",null,"مبيعات "+month),this.action("أرشيف العقود","archive",()=>this.go("archive","contracts"),"bk-drill"));
    const totals=el("div","bk-metrics"),sales=sum(rows);
    const metric=(title,n,unit)=>{
      const item=el("div","bk-metric"),value=el("strong",null,fmt(n));value.dir="ltr";
      item.append(el("span",null,title),value,el("small",null,unit));totals.append(item);
    };
    metric("قيمة المبيعات",sales,"دينار عراقي");
    metric("المركبات المبيعة",rows.length,"عقد بيع");
    metric("متوسط سعر البيع",rows.length?Math.round(sales/rows.length):0,"دينار عراقي");
    const grid=el("div","bk-analysis");
    const ranking=(caption,entries,leader=false)=>{
      const block=el("section","bk-ranking"),heading=el("h2",null,caption);
      block.append(heading);
      const list=el("ol"),top=rows.length||1;
      entries.forEach(({name,count,value},i)=>{
        if(leader&&this.query&&!searchKey(name).includes(searchKey(this.query)))return;
        const item=el("li"),rank=el("span","bk-rank",i+1),bar=el("div","bk-progress");
        bar.style.setProperty("--part",100*count/top+"%");
        const unit=el("span","bk-sold",fmt(count)+" من "+fmt(rows.length)),money=el("bdi","bk-amount",fmt(value)+" د.ع");
        money.dir="rtl";
        item.append(rank,el("strong",null,name),money,bar,unit);list.append(item);
      });
      block.append(list.children.length?list:el("p",null,rows.length?"لم يطابق البحث أي بائع":"لا توجد مبيعات خلال هذا الشهر"));
      return block;
    };
    const side=el("div","bk-distribution");
    side.append(ranking("حسب نوع العقد",groups("title")));
    if(this.ui.registerBranches("home").length>1)side.append(ranking("حسب الفرع",groups("branch")));
    grid.append(ranking("فريق المبيعات",groups("seller"),true),side);
    this.root.replaceChildren(title,totals,grid);
  },
  navButton(title,key,action,on,css){
    const b=this.action(title,key,action,css);b.title=title;
    if(on)b.setAttribute("aria-current","page");return b;
  },
};
