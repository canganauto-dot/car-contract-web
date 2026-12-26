// Navigation shared by the register, editor and document reader.
const WorkspaceShell={
  reader(){
    const header=SalesForms.bar;
    if(this.readerDialog?.open||!header?.isConnected)return;
    const dialog=document.createElement("dialog"),stage=document.createElement("main");
    dialog.className="reader-window";dialog.dir="rtl";dialog.ariaLabel="قارئ الباركود";
    const marker=document.createComment("workspace header"),opener=document.activeElement;
    const oldBack=header.querySelector(".shell-back"),oldTitle=header.querySelector(".shell-identity h1");
    const back=document.createElement("button"),title=document.createElement("h1");
    back.type="button";back.className="shell-back";back.autofocus=true;
    Archive.labelButton(back,"back","العودة للعقود");title.textContent="قارئ الباركود";
    header.before(marker);oldBack.replaceWith(back);oldTitle.replaceWith(title);
    dialog.append(header,stage);document.body.append(dialog);
    this.readerDialog=dialog;
    const navigateBack=()=>{if(dialog.open&&!history.state?.contractReader)dialog.close();};
    let release,scanned=false;
    dialog.onclose=()=>{
      release?.();window.removeEventListener("popstate",navigateBack);
      back.replaceWith(oldBack);title.replaceWith(oldTitle);marker.replaceWith(header);
      dialog.remove();this.readerDialog=null;
      if(Cloud.agent)SalesForms.resetAgentBranch?.(scanned);
      else if(scanned&&!SalesForms.panel.hidden&&SalesForms.listing&&SalesForms.currentTab==="archive"&&
          SalesForms.contentView!=="agencies"&&!SalesForms.active){
        SalesForms.open("archive",false,true).catch(e=>SalesForms.status.textContent=e.message);
      }
      if(history.state?.contractReader)history.back();
      const focus=opener?.closest("details:not([open])")?.querySelector("summary")||opener;
      if(focus?.isConnected)focus.focus({preventScroll:true});
    };
    back.onclick=()=>dialog.close();window.addEventListener("popstate",navigateBack);
    if(!history.state?.contractReader)history.pushState({...history.state,contractReader:true},"");
    dialog.showModal();
    try{
      release=ContractReader.mount(stage,{
        base:new URL("./",document.baseURI),
        async verify(id,signal,scanId){
          const info=await Cloud.request("qr_read",{id,scanId},true,signal);
          if(typeof info?.approved==="boolean"){
            scanned=true;
          }
          return info;
        },
        brandLogo:code=>cfg?.deletedCompanyImageSlots?.includes("headerLogo")?"":cfg?.companies?.find(c=>c.id===code)?.imageValues?.headerLogo??ContractAssets.logos?.[code]
      });
    }catch(error){dialog.close();throw error;}
  },
  async trash(){
    const dlg=document.createElement("dialog");
    dlg.className="template-dialog recycle-dialog";dlg.dir="rtl";dlg.ariaLabel="المحذوفات";
    const heading=document.createElement("h3"),hint=document.createElement("p"),items=document.createElement("div");
    heading.textContent="المحذوفات";hint.textContent="يمكن استعادة العنصر خلال ٧٢ ساعة من حذفه.";
    const close=SalesForms.button("إغلاق",()=>dlg.close());
    const types={document:"مستند",form:"استمارة",draft:"مسودة",revision:"إصدار سابق",transfer:"نقل ملكية"};
    const ui=SalesForms,state=ui.filterState("trash"),status=ui.el("output");
    const {period,pick,range}=ui.periodControls(state,()=>draw());
    state.oldest=false;
    const order=ui.dateSortButton("تاريخ الحذف",state,()=>{
      state.oldest=!state.oldest;ui.syncDateSort(order,state);draw();
    });
    let retained=[],changed=false,request,expiryTimer;
    const draw=()=>{
      items.replaceChildren();
      clearTimeout(expiryTimer);
      const now=Date.now();
      retained=retained.filter(row=>!row.expires_at||Date.parse(row.expires_at)>now);
      const expiry=retained.reduce((time,row)=>Math.min(time,Date.parse(row.expires_at)||Infinity),Infinity);
      if(Number.isFinite(expiry))expiryTimer=setTimeout(draw,expiry-now+10);
      const dates=ui.registerDates(state),from=dates.from?Date.parse(dates.from):-Infinity,until=dates.until?Date.parse(dates.until):Infinity;
      const rows=retained.filter(row=>{const t=Date.parse(row.removed_at);return t>=from&&t<until;});
      for(const row of ui.orderByDate(rows,state,"removed_at")){
        const line=document.createElement("div"),name=document.createElement("strong"),details=document.createElement("small");
        line.className="recycle-item";name.textContent=row.caption;
        details.textContent=[types[row.kind],row.branch,SalesForms.time(row.removed_at)].join(" · ");
        const label=document.createElement("div");label.append(name,details);line.append(label);
        for(const [action,title] of [["trash_restore","استعادة"],...(row.can_purge?[["trash_purge","حذف نهائي"]]:[])]){
          line.append(SalesForms.button(title,async()=>{
            if(!await Feedback.ask(title+" «"+row.caption+"»؟",title,{destructive:action==="trash_purge"}))return;
            try{await Activity.blocking(title,()=>Cloud.call(action,{id:row.id,company:row.company}));}
            catch(error){await Feedback.error(error);return;}
            changed=true;await load();
          }));
        }
        items.append(line);
      }
      if(!items.childElementCount)items.textContent="لا توجد محذوفات ضمن الفترة المحددة.";
    };
    const load=async()=>{
      request?.abort();request=new AbortController();const signal=request.signal;
      const slot=ui.registerCache.open("trash",[],{disk:false});
      if(slot.fresh){retained=slot.value;status.replaceChildren();draw();return;}
      items.replaceChildren();status.replaceChildren(Activity.indicator("جارٍ تحميل المحذوفات"));
      try{
        retained=await ui.collectPages(async cursor=>{
          const rows=await Cloud.call("trash_list",cursor||{},true,signal),last=rows.at(-1);
          return {rows,next:rows.length===100?{before:last.removed_at,cursor:last.id}:null};
        },signal);
        if(!signal.aborted&&dlg.open){slot.put(retained);status.replaceChildren();draw();}
      }catch(error){
        if(signal.aborted||!dlg.open)return;
        retained=[];items.replaceChildren();status.replaceChildren(document.createTextNode(error.message),ui.button("إعادة المحاولة",load));
      }
    };
    const filters=ui.el("div");filters.className="trash-period";filters.append(period,pick,order);
    dlg.append(heading,hint,filters,range,status,items,close);document.body.append(dlg);
    dlg.onclose=()=>{clearTimeout(expiryTimer);request?.abort();dlg.remove();if(changed){SalesForms.registerCache?.clear();Workbench.draftCache=null;
      if(SalesForms.listing&&!SalesForms.panel.hidden)SalesForms.open(SalesForms.currentTab).catch(e=>Feedback.error(e));
    }};
    dlg.showModal();await load();
  },
  focusChoice(list,key){
    const items=[...list.querySelectorAll("button:not([hidden]):enabled")];
    if(!items.length)return;
    const index=items.indexOf(document.activeElement);
    if(key==="Home")return items[0].focus();
    if(key==="End"||key==="ArrowUp"&&index<0)return items.at(-1).focus();
    const step=key==="ArrowDown"?1:-1;
    items[(index+step+items.length)%items.length].focus();
  },
  menu(){
    if(this.menuNode)return this.menuNode;
    const box=document.createElement("details");box.className="workspace-menu";
    const toggle=document.createElement("summary");toggle.title="قائمة الأدوات";toggle.ariaLabel=toggle.title;
    toggle.innerHTML='<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18M3 12h18M3 18h18"/></svg>';
    const list=document.createElement("div");box.append(toggle,list);
    const item=(name,icon,fn)=>{const b=document.createElement("button");b.type="button";b.innerHTML=Archive.icon(icon);const label=document.createElement("span");label.textContent=name;b.append(label);b.onclick=()=>{box.open=false;Promise.resolve().then(fn).catch(e=>Feedback.error(e));};list.append(b);return b;};
    if(!Cloud.restricted){
      const preferences=item("الأدوات والإعدادات","settings",()=>SalesForms.settings(SalesForms.panel.hidden?null:SalesForms.currentTab));
      preferences.hidden=true;
      const save=item("حفظ بيانات المستند","download",()=>$("exportShortcut").click());
      const load=item("استيراد ملف JSON","upload",()=>$("loadContract").click());
      const update=()=>{
        const writing=!!box.querySelector("#documentActions");
        preferences.hidden=!box.closest(".bk-form-bar,.bk-document-bar");
        save.hidden=writing||Services.home||!!(Cloud.formsReady&&SalesForms.panel&&!SalesForms.panel.hidden)||!$("settingsDrawer").hidden;
        if(box.open&&writing&&!$("paperActionDock").hidden)SalesForms.editorPublicationOptions();
        load.hidden=false;
      };
      box.addEventListener("click",e=>{
        if(e.target.closest("#documentActions button,#printForm,#publishEditorForm")&&!e.target.closest(".form-zoom-actions"))box.open=false;
      });
      box.addEventListener("toggle",update);
      toggle.addEventListener("keydown",update);

    }
    if(Cloud.formsReady&&!Cloud.restricted)item("المسودات","edit",()=>SalesForms.visit("drafts"));
    if(!Cloud.formsReady&&!seed.offline&&!Cloud.restricted)
      item("سحب كشف","download",()=>SalesForms.exportArchive()).id="exportExcel";
    if(Cloud.enabled&&(Cloud.company?.department==="contracts"||SalesForms.managesBranches))
      item("المحذوفات","trash",()=>this.trash());
    if(Cloud.enabled&&(Cloud.company?.role==="administrator"||Cloud.company?.role==="branch_manager"||Object.values(Cloud.company?.branchRoles||{}).includes("branch_manager")))item("سجل الأخطاء","history",()=>Diagnostics.show());
    if(!Cloud.restricted)item("طباعة نموذج فارغ","print",()=>BlankModel.open());
    if(Cloud.enabled)item("تثبيت التطبيق","download",()=>FormInbox.install()).dataset.section="application";
    if(Cloud.enabled&&!Cloud.agent&&!Cloud.hr)item("ماسح الباركود","scan",()=>this.reader());
    if(!Cloud.agent){
      item("المظهر","settings",()=>UIPreferences.showOfflineAppearance());
      if(!seed.offline&&!Cloud.restricted)item("تنزيل نسخة دون اتصال","download",()=>$("offlineEdition").click());
    }
    if(Cloud.enabled)item("تسجيل الخروج","logout",()=>Cloud.logout());
    document.addEventListener("pointerdown",e=>{if(box.open&&!box.contains(e.target))box.open=false;});
    box.onkeydown=e=>{
      if(e.key==="Escape"){box.open=false;toggle.focus();return;}
      if(e.target.closest("input,select,textarea,[contenteditable]"))return;
      if(!["ArrowDown","ArrowUp","Home","End"].includes(e.key))return;
      e.preventDefault();
      if(!box.open)box.open=true;
      this.focusChoice(list,e.key);
    };
    box.addEventListener("focusout",e=>{if(e.relatedTarget&&!box.contains(e.relatedTarget))box.open=false;});
    this.menuNode=box;return box;
  },
  init(){
    $("settingsShortcut").after(this.menu());$("themeToggle").hidden=true;
    if($("offlineEdition"))$("offlineEdition").hidden=true;
    if(seed.offline)return;
    this.settings();
  },
  settings(){
    const drawer=$("settingsDrawer"),nav=$("settingsTabs"),content=$("settingsContent");
    drawer.classList.add("settings-screen");nav.hidden=true;
    const group=name=>{const g=document.createElement("section"),h=document.createElement("h3");h.textContent=name;g.className="settings-group";g.append(h);content.append(g);return g;};
    const general=group("العامة"),templates=group("القوالب");
    const section=(g,key,title,nodes,onOpen)=>{
      const p=document.createElement("details"),summary=document.createElement("summary");p.className="settings-option";summary.textContent=title;
      p.append(summary,...nodes.filter(Boolean));g.append(p);
      for(const n of nodes.filter(Boolean)){n.hidden=false;n.removeAttribute("role");if(n.tagName==="DETAILS"){n.open=true;n.classList.add("settings-inner");}}
      p.ontoggle=()=>{if(!p.open)return;for(const peer of content.querySelectorAll(".settings-option[open]"))if(peer!==p)peer.open=false;Workspace.activeTab=key;onOpen?.();};
      return p;
    };
    this.options=new Map();
    const add=(g,key,title,nodes,fn)=>this.options.set(key,section(g,key,title,nodes,fn));
    add(general,"vehicle","المركبات والأسعار",[$("vehicleSettings")],()=>Images.vehiclePanel());
    if(BankNominations.canManage())add(general,"bankPrices","المصارف والتسعيرات",[BankNominations.settingsButton()]);
    add(general,"company","الشركات",[$("companySettings")],()=>Services.companyPanel());
    if(!Cloud.formsReady||SalesForms.managesBranches){
      const branches=section(general,"device","الفروع",[]);
      this.options.set("device",branches);
      const nested=title=>{
        const item=document.createElement("details"),summary=document.createElement("summary");
        item.className="branch-option";item.name="branch-settings";summary.textContent=title;
        item.append(summary);branches.append(item);return item;
      };
      this.agentsPanel=nested("وكلاء الفروع");
      this.agentsPanel.ontoggle=()=>{if(this.agentsPanel.open)this.agentSettings();};
      if(Cloud.formsReady&&Cloud.company.role==="administrator"){
        const permissions=nested("صلاحيات الفرع");
        permissions.ontoggle=()=>{
          if(permissions.open&&!permissions.querySelector("form"))
            StaffConsole.editDocumentPermissions(Cloud.company,null,permissions);
        };
      }
    }
    add(general,"staff","المستخدمون والصلاحيات",[content.querySelector('[data-settings-panel=staff]')],()=>StaffConsole.refresh());
    if(Cloud.formsReady&&Cloud.company?.role==="administrator"){
      const host=document.createElement("div");
      add(general,"agencies","الوكالات وطلب الإصدار",[host],()=>AgencyChoice.settings(host));
    }
    add(general,"appearance","المظهر",[$("appearanceSettings")]);
    add(general,"storage","الحفظ والنسخ السابقة",[$("storageSettings")],()=>refreshBackups());
    const variable=$("fieldActions")?.querySelector("button");
    add(templates,"fill","المتغيرات",[variable,$("requiredChoices")?.closest("details")],()=>Workspace.requiredSettings());
    const action=(title,fn)=>{const b=document.createElement("button");b.textContent=title;b.onclick=()=>Promise.resolve().then(fn).catch(e=>Feedback.error(e));return b;};
    const designActions=document.createElement("div");designActions.className="design-settings-actions";
    designActions.append($("openDesign"),action("تعديل خانات الملء",()=>this.chooseDesign(true)),
      action("إضافة قالب عقد",()=>ContractTemplates.open()),action("إضافة قالب كتاب",()=>FieldStudio.book()));
    if(SheetLibrary.canManage())designActions.append(action("إدارة القوالب",()=>SheetLibrary.manage()));
    add(templates,"design","التصاميم والملء",[designActions]);
    for(const id of ["deviceSettings","designSettings","fillSettings"])$(id).hidden=true;
    for(const panel of this.options.values())panel.name="workspace-settings-category";
    Workspace.tab=name=>{const panel=this.options.get(name)||this.options.get("vehicle");panel.open=true;panel.scrollIntoView({block:"nearest"});};
    const close=$("closeSettings").onclick,button=$("closeSettings"),slot=document.createComment("settings exit");
    button.before(slot);
    const exit=()=>{
      close();
      for(const panel of this.options.get("device")?.querySelectorAll(".branch-option")||[]){
        panel.open=false;panel.querySelector("form")?.remove();
      }
      slot.after(button);
      if(Cloud.formsReady&&SalesForms.panel)return SalesForms.settingsClosed();
      if(!Services.home)$("settingsShortcut").focus();
    };
    button.onclick=$("shade").onclick=event=>{
      if(!event?.isTrusted)return exit();
      if(this.leavingSettings)return;
      this.leavingSettings=true;
      return Activity.transition("settings","جارٍ الرجوع",exit).finally(()=>{this.leavingSettings=false;});
    };
  },
  async chooseDesign(fill=false){
    if(SharedDefaults.initialHost)await SharedDefaults.ready();
    if(seed.offline||Cloud.restricted||this.designPicker||this.launchingEditor)return;
    const dialog=document.createElement("dialog"),form=document.createElement("form");
    dialog.className="template-dialog";dialog.dir="rtl";dialog.setAttribute("aria-labelledby","designTargetTitle");
    form.innerHTML='<h3 id="designTargetTitle">اختيار قالب للتعديل</h3><label>العقد أو الكتاب<select name="scope" required><option value="" disabled selected>اختر العقد أو الكتاب</option></select></label><label hidden>الصفحة<select name="page"></select></label><footer><button type="submit" disabled>فتح القالب</button><button type="button" name="cancel">رجوع</button></footer>';
    const {scope,page,cancel}=form.elements,submit=form.querySelector('[type="submit"]');
    const groups=new Map(),sources=new Map(SheetLibrary.sources({drafts:true}));
    for(const [key,name] of sources){
      const kind=key.split(":")[0];
      if(!groups.has(kind)){const group=document.createElement("optgroup");group.label=kind==="book"?"الكتب":"العقود";groups.set(kind,group);scope.append(group);}
      groups.get(kind).append(new Option(SheetLibrary.pending(key)?name+" (مسودة)":name,key));
    }
    scope.onchange=()=>{
      submit.disabled=!sources.has(scope.value);
      page.replaceChildren(new Option("من بداية المستند",""));
      if(!fill&&scope.value){
        const seen=new Set();
        for(const p of SheetLibrary.pages(scope.value)){
          if(seen.has(p.id))continue;seen.add(p.id);
          page.add(new Option(p.name,String(p.id)));
        }
      }
      page.parentElement.hidden=page.options.length<=2;
    };
    this.designPicker=dialog;const opener=document.activeElement;
    dialog.onclose=()=>{dialog.remove();this.designPicker=null;if(!dialog.returnValue&&opener?.isConnected)opener.focus();};
    cancel.onclick=()=>Activity.dismiss(dialog);
    form.onsubmit=e=>{
      e.preventDefault();const target=scope.value;if(!sources.has(target)||this.launchingEditor)return;
      const selectedPage=page.value===""?null:Number(page.value);
      dialog.close("open");
      this.openDesign(target,sources.get(target),selectedPage,fill);
    };
    dialog.append(form);document.body.append(dialog);dialog.showModal();scope.focus();
  },
  openDesign(scope,title,page=null,fill=false){
    if(seed.offline||Cloud.restricted||this.launchingEditor)return;
    return Activity.transition("design","جارٍ فتح القالب",()=>this.startDesign(scope,title,page,fill))
      .catch(err=>Feedback.error(err));
  },
  async startDesign(scope,title,page,fill){
    if(this.launchingEditor)return;
    this.launchingEditor=true;
    const navigation=SalesForms.navigationRequest,fromSettings=!$("settingsDrawer").hidden;
    const current=()=>navigation===SalesForms.navigationRequest&&(!fromSettings||!$("settingsDrawer").hidden);
    try{
      const [kind,id]=scope.split(":");
      if(SharedDefaults.initialHost)await SharedDefaults.ready();
      if(!current())return;
      if(fill&&kind==="contract"){this.editPaper(scope);return;}
      await DocumentInk.ready();
      await Services.flush();
      if(!current())return;
      const returnTab=this.previewContext?.tab||SalesForms.settingsReturn;
      const returnForm=this.previewContext?.form||SalesForms.settingsForm;
      if(App.mode==="design")App.leave();
      if(FillLayout.panel)FillLayout.close();
      const prior={data:d,home:Services.home,page:App.page,tab:returnTab,form:returnForm,title};
      const sample=fresh();sample.companyId=d.companyId||sample.companyId;
      if(kind==="book"){
        const template=cfg.letterTemplates?.find(t=>String(t.id)===id);
        Object.assign(sample,{standaloneBook:id,contractType:id==="0"?"cash":"installment",pages:[Number(id)],bookTitle:title,bookBody:template?.body||""});
        BookModels.applyDefaults(sample);
      }else{
        const t=ContractTemplates.find(id);sample.contractType=t?.baseType||id;sample.templateId=t?id:"";
      }
      this.previewContext=prior;d=sample;Services.home=false;App.scene=null;App.page=page??(kind==="book"?Number(id):1);
      document.body.classList.remove("home-mode");$("homeScreen").hidden=true;
      buildInputs();render();
      if(!$("settingsDrawer").hidden)$("closeSettings").click();
      if(fill)FillLayout.open();
      else{
        const active=()=>navigation===SalesForms.navigationRequest&&this.previewContext===prior;
        await App.enter(active);
        if(!active())return;
        const target=page??App.displayPages[0]?.id;
        if(target!=null&&App.displayPages.some(p=>p.id===target)){$("pagePreview").value=String(target);App.changePage();}
      }
      if(Cloud.formsReady)SalesForms.editorHeader();
    }catch(err){if(navigation!==SalesForms.navigationRequest)return;if(this.previewContext)this.restorePreview();throw err;}
    finally{this.launchingEditor=false;}
  },
  restorePreview(toSettings=false){
    const prior=this.previewContext;if(!prior){if(toSettings)Workspace.open("design");return;}
    this.previewContext=null;d=prior.data;Services.home=prior.home;App.scene=null;App.page=prior.page;
    document.body.classList.toggle("home-mode",prior.home&&!Cloud.formsReady);$("homeScreen").hidden=Cloud.formsReady||!prior.home;buildInputs();render();
    if(toSettings){
      if(Cloud.formsReady){
        SalesForms.settingsReturn=prior.tab||(prior.home?"archive":null);
        SalesForms.settingsForm=prior.form;
      }
      Workspace.open("design");
    }else if(Cloud.formsReady){
      if(this.launchingEditor||SalesForms.navigationFromDesign)return;
      if(prior.form)SalesForms.restoreForm(prior.form);
      else if(prior.tab||prior.home)SalesForms.open(prior.tab||"archive").catch(e=>Feedback.error(e));
      else SalesForms.editorHeader();
    }
  },
  async agentSettings(){
    const host=this.agentsPanel;
    if(!host||host.querySelector("form"))return;
    const form=document.createElement("form"),area=document.createElement("div"),status=document.createElement("output");
    form.className="agent-directory";status.setAttribute("role","status");form.append(area,status);host.append(form);
    if(!Cloud.formsReady){status.textContent="تُدار بيانات الوكالة من حساب الإدارة المتصل.";return;}
    const admin=Cloud.company.role==="administrator";
    const fields=[["province","المحافظة",80],["name","اسم الوكيل",120],["agencyNo","رقم الوكالة",80],["agencyDate","تاريخ الإصدار"],["agencyFrom","صادرة من",160]];
    let previous=[],entries=[];
    const draw=rows=>{
      previous=rows;area.replaceChildren();entries=[];
      for(const row of rows.filter(row=>row.canEdit&&branchHasAgent(row.branch))){
        const line=document.createElement("fieldset"),legend=document.createElement("legend"),inputs={};
        legend.textContent=row.branch;line.append(legend);
        for(const [key,title,max] of fields){
          const label=document.createElement("label"),input=document.createElement("input");label.textContent=title;label.append(input);
          input.type=key==="agencyDate"?"date":"text";input.value=row[key]||"";if(max)input.maxLength=max;
          if(key==="province"){input.required=true;input.readOnly=!admin;}
          inputs[key]=input;line.append(label);
        }
        area.append(line);entries.push({row,inputs});
      }
      if(admin)for(const entry of entries){
        for(const [key] of fields)if(key!=="province")entry.inputs[key].oninput=()=>{
          for(const other of entries)if(other!==entry&&other.inputs.province.value.trim()===entry.inputs.province.value.trim()){
            for(const [field] of fields)if(field!=="province")other.inputs[field].value=entry.inputs[field].value;
          }
        };
        entry.inputs.province.onchange=()=>{
          const peer=entries.find(e=>e!==entry&&e.inputs.province.value.trim()===entry.inputs.province.value.trim());
          if(peer)for(const [key] of fields)if(key!=="province")entry.inputs[key].value=peer.inputs[key].value;
        };
      }
    };
    const reload=async()=>{const rows=await Cloud.call("agent_directory");cfg.provinceAgents=rows;draw(rows);};
    if(admin){
      const add=document.createElement("form"),name=document.createElement("input"),label=document.createElement("label"),submit=document.createElement("button"),result=document.createElement("output");
      add.className="province-create";label.textContent="اسم المحافظة";name.required=true;name.maxLength=80;name.minLength=2;label.append(name);
      submit.textContent="إضافة محافظة";result.setAttribute("role","status");add.append(label,submit,result);host.insertBefore(add,form);
      add.onsubmit=async event=>{event.preventDefault();submit.disabled=true;
        try{const province=await Cloud.call("province_create",{name:name.value.trim()});
          Cloud.setAccount(await Cloud.call("session"));Cloud.prepare(cfg);await reload();name.value="";
          result.textContent="المحافظة "+province+" جاهزة لإسناد الموظفين من المستخدمين والصلاحيات.";
        }catch(error){result.textContent=error.message;}finally{submit.disabled=false;}};
    }
    try{
      await reload();if(!entries.length){status.textContent="لا توجد فروع مخوّلة للتعديل.";return;}
      status.textContent=admin?"تسري بيانات الوكالة على فروع المحافظة.":"تُحفظ بيانات الوكالة للفرع المحدد.";
      const save=document.createElement("button");save.textContent="حفظ بيانات الوكالة";form.append(save);
      form.onsubmit=async event=>{
        event.preventDefault();const agents=entries.map(({row,inputs})=>{
          const data={branch:row.branch};for(const [key] of fields)data[key]=inputs[key].value.trim();
          return fields.some(([key])=>data[key]!==row[key])?data:null;
        }).filter(Boolean);
        if(!agents.length)return;
        save.disabled=true;
        try{const rows=await Cloud.call("agent_directory_save",{previous,agents});cfg.provinceAgents=rows;draw(rows);
          if(!Services.home&&App.mode==="fill")render();status.textContent="حُفظت بيانات الوكالة.";
        }catch(error){status.textContent=error.message;}finally{save.disabled=false;}
      };
    }catch(error){status.textContent=error.message;const retry=document.createElement("button");retry.type="button";retry.textContent="إعادة المحاولة";
      retry.onclick=()=>{host.querySelectorAll("form").forEach(f=>f.remove());this.agentSettings();};form.append(retry);}
  },
  editPaper(scope){
    const scene=ContractTemplates.scoped(cfg.design,scope),type=scope.slice(9),data=fresh();data.contractType=ContractTemplates.find(type)?.baseType||type;data.templateId=ContractTemplates.find(type)?type:"";
    const fields=FormPaper.layout({data,branch:cfg.fixed.branch},{contract:true}).flat().filter(f=>f.kind==="field");
    const dialog=document.createElement("dialog"),form=document.createElement("form"),select=document.createElement("select"),label=document.createElement("input"),width=document.createElement("input");
    dialog.className="template-dialog";dialog.dataset.paperScope=scope;form.innerHTML="<h3>خانات الاستمارة والملء</h3>";width.type="number";width.min="0";width.max="60";width.step="1";
    const opts=clone(scene.paperFields||{});for(const f of fields)if(![...select.options].some(o=>o.value===f.key))select.add(new Option(f.label,f.key));
    const row=(title,el)=>{const l=document.createElement("label");l.append(title,el);form.append(l);};
    const size=document.createElement("input"),ink=document.createElement("input"),weight=document.createElement("input");
    size.type=weight.type="number";size.min="12";size.max="26";weight.min="0.3";weight.max="12";weight.step="0.1";ink.type="color";
    row("الخانة",select);row("العنوان",label);row("عرض العنوان من الخانة (%)",width);row("حصة الخانة من عرض السطر",weight);row("حجم خط المحتوى",size);row("لون المحتوى",ink);
    const load=()=>{const spec=opts[select.value]||{};label.value=spec.label||fields.find(f=>f.key===select.value)?.label||"";width.value=spec.band??"";size.value=spec.size??18;ink.value=spec.ink||FormPaper.ink;weight.value=spec.weight??"";};load();
    select.onchange=load;label.maxLength=60;
    for(const input of [label,width,weight,size,ink])input.oninput=()=>{const spec=opts[select.value]||={};spec.label=label.value.trim();spec.ink=ink.value;spec.size=Number(size.value)||18;
      if(width.value)spec.band=Number(width.value);else delete spec.band;
      if(weight.value)spec.weight=Number(weight.value);else delete spec.weight;};
    const btn=document.createElement("button"),cancel=document.createElement("button"),out=document.createElement("output");btn.textContent="اعتماد";cancel.textContent="إلغاء";cancel.type="button";cancel.onclick=()=>dialog.close();form.append(btn,cancel,out);
    form.onsubmit=async e=>{e.preventDefault();btn.disabled=true;const before=cfg.design;
      try{await Activity.blocking("جارٍ اعتماد التصميم",async()=>{
        SharedDefaults.requirePublisher();const layout={...before.documentLayouts?.[scope],approvedLayout:true,pages:scene.pages,paperFields:opts};
        cfg.design={...before,documentLayouts:{...before.documentLayouts,[scope]:layout}};await saveConfig(scope);
      });ContractPaper.refresh(true);dialog.close();Workspace.tab("design");
      }catch(err){cfg.design=before;out.textContent=err.message;}finally{btn.disabled=false;}};
    dialog.append(form);document.body.append(dialog);dialog.onclose=()=>dialog.remove();dialog.showModal();
  }
};
