// Published forms retain their submitted data when a contract clerk creates a working copy.
const SalesForms = {
  branchColors:{
    "الدورة":"#2376dc","البياع":"#00857b","الجادرية":"#9956bd","أربيل":"#c15c13",
    "السليمانية":"#087ca8","دهوك":"#b73974","كركوك":"#358641","الموصل":"#5761ce",
    "النجف":"#ad3844","كربلاء":"#98730b"
  },
  markBranch(row,label,nameButton){
    const branch=String(label||"").trim().replace(/^فرع\s+/u,"");
    if(!branch)return;
    const color=this.branchColors[branch]||"hsl("+[...branch].reduce((h,c)=>(h*31+c.charCodeAt(0))%360,0)+" 58% 43%)";
    row.style.setProperty("--branch-color",color);
    row.classList.add("branch-row");
    if(nameButton){
      const line=this.el("span"),tag=this.el("span",branch);
      line.className="branch-line";tag.className="branch-tag";tag.title="فرع "+branch;
      nameButton.replaceWith(line);line.append(nameButton,tag);
    }
  },
  registerCache:RegisterCache,
  selected:new Set(), rows:[], tail:Promise.resolve(), types:{installment:"أقساط",cash:"نقدي",exchange:"استبدال",external:"شراء / خارجي"},
  el(tag,text){const el=document.createElement(tag);if(text!=null)el.textContent=text;return el;},
  button(label,action){
    const b=this.el("button",label);b.type="button";
    b.onclick=async()=>{try{await Activity.run(action,b);}catch(e){this.status.textContent=e.message;}};
    return b;
  },
  tool(label,icon,fn,primary=false){
    const b=this.button(label,fn);
    b.className=primary?"sales-tool sales-primary":"sales-tool";
    if(!primary)return Archive.labelButton(b,icon,label);
    b.insertAdjacentHTML("afterbegin",Archive.icon(icon));return b;
  },
  select(label,values,value){
    const s=this.el("select");s.ariaLabel=label;
    for(const [key,name] of values)s.add(new Option(name,key));
    s.value=value;return s;
  },
  value(v,key){return key.split(".").reduce((o,k)=>o?.[k],v);},
  get registerScroller(){
    return this.content?.firstElementChild?.matches(".forms-register,.bk-main")?this.content:this.panel;
  },
  watchRegisterViewport(){
    const view=window.visualViewport;
    if(!view||this.registerViewport)return;
    // The keyboard can cover part of the layout viewport without resizing it.
    // Leave pinch zoom to the browser. Only lists and their menus use these insets.
    this.registerViewport=()=>{
      const top=view.scale===1?Math.max(0,view.offsetTop):0;
      const bottom=view.scale===1?Math.max(0,document.documentElement.clientHeight-view.height-top):0;
      const style=document.documentElement.style;
      for(const [name,px] of [["--register-top",top],["--register-bottom",bottom]]){
        const next=px>1?Math.ceil(px)+"px":"";
        if(style.getPropertyValue(name)!==next)style.setProperty(name,next);
      }
    };
    view.addEventListener("resize",this.registerViewport);
    view.addEventListener("scroll",this.registerViewport);
    this.registerViewport();
  },
  set(v,key,value){if(key==="car")return setDocumentCar(v,value);const keys=key.split(".");let o=v;while(keys.length>1){const k=keys.shift();o=o[k]??=(/^\d+$/.test(keys[0])?[]:{});}o[keys[0]]=value;},
  async init(){
    this.registerCache.init(groups=>{
      const tab=this.currentTab,group=tab==="archive"?this.filterState(tab).collection||"contracts":tab;
      if(!groups.length||groups.includes(group))this.listUpdated=0;
    });
    document.body.classList.add("hosted-workspaces");
    this.panel=this.el("main");this.panel.id="salesWorkspace";this.panel.dir="rtl";this.panel.hidden=true;
    $("homeScreen").replaceChildren();$("homeScreen").hidden=true;
    this.status=this.el("output");this.status.id="archiveStatus";this.status.setAttribute("role","status");this.bar=this.el("header");this.bar.id="workspaceHeader";this.bar.dir="rtl";
    this.toolbar=$("toolbar");
    this.content=this.el("div");
    this.watchRegisterViewport();
    this.panel.append(this.status,this.content);document.body.append(this.panel);
    const refresh=async(returning=false)=>{
      // Avoid reconstructing historical transfer registers on every background
      // heartbeat. Opening, searching, scanning and explicit refresh stay live.
      const transferInterval=returning?45000:180000;
      await Cloud.staffCheck;
      if(this.ownershipRefresh&&!document.hidden&&!this.panel.hidden&&!document.querySelector("dialog[open]")){this.ownershipRefresh(transferInterval);return;}
      if(this.registerCache.confirmed(this.listUpdated))return;
      if(document.hidden||this.closeRowMenu||this.registerView?.loadingMore||this.bar.querySelector(":popover-open,.workspace-menu[open]")||!this.listing||this.panel.hidden||this.active||this.selected.size||!this.currentTab||this.panel.contains(document.activeElement)&&document.activeElement.matches("input,select")||document.querySelector("dialog[open]"))return;
      const transfers=this.currentTab==="archive"&&this.filterState("archive").collection==="ownership";
      if(Date.now()-(this.listUpdated||0)>=(transfers||this.currentTab==="home"?transferInterval:45000))
        return this.open(this.currentTab,false,true).catch(e=>this.status.textContent=e.message);
    };
    if(Cloud.documentPages){
      Cloud.watchRefresh("register",refresh);
      const update=()=>{
        const cache=Cloud.registerCache;
        if(!cache||document.hidden||Date.now()<Cloud.backgroundPauseUntil||this.panel.hidden||this.active)return;
        if(this.ownershipRefresh){
          if(!document.querySelector("dialog[open]"))this.ownershipRefresh(0);
        }else if(this.listing)this.checkRegister(false).catch(()=>{});
      };
      const resume=()=>{
        if(Cloud.registerCache&&Date.now()-Cloud.registerCache.checkedAt>=RegisterCache.interval)update();
      };
      if(typeof RegisterCache!=="undefined"){
        setInterval(resume,RegisterCache.interval);
        window.addEventListener("focus",resume);
        document.addEventListener("visibilitychange",resume);
      }
    }
    else{window.addEventListener("focus",refresh);setInterval(refresh,45000);}
    document.addEventListener("visibilitychange",()=>{if(document.hidden&&this.active?.dirty)this.flush().catch(e=>this.status.textContent=e.message);});
    window.addEventListener("keydown",event=>{
      if(this.panel.hidden||document.querySelector("dialog[open]"))return;
      if(event.key==="/"&&!event.ctrlKey&&!event.metaKey&&!event.altKey&&this.listing&&!this.active&&
        !event.target.closest?.("input,textarea,select,[contenteditable]")&&!this.bar.querySelector(":popover-open,details[open]")){
        const search=this.panel.querySelector(".register-search input, .bk-find input");
        if(search){
          event.preventDefault();
          if(search===BakheetDesk.search)BakheetDesk.revealSearch();
          search.focus();search.select();
        }
        return;
      }
      if(!(event.ctrlKey||event.metaKey)||event.key.toLowerCase()!=="p")return;
      event.preventDefault();event.stopImmediatePropagation();
      const task=this.active?(this.active.revising?null:this.singleOutput(0)):this.selected.size?this.printSelection?.():null;
      if(task)task.catch(e=>this.status.textContent=e.message);else this.status.textContent="حدّد الاستمارات المطلوبة للطباعة.";
    },true);
    if(Cloud.agent){
      this.panel.classList.add("agent-workspace");
      this.mountRegister();this.shell("أرشيف نقل الملكية","",()=>location.assign(location.pathname+(Cloud.company.readAs==="agent"?"?duty=agent":"")));
      const reader=this.tool("قارئ الباركود","scan",()=>WorkspaceShell.reader());
      reader.classList.add("agent-reader-button");
      this.panel.append(reader);
      const loaded=this.ownership(undefined,WorkspacePosition.saved?.filters?.agent||WorkspacePosition.saved?.agent).catch(error=>{this.status.textContent=error.message;});
      if(WorkspacePosition.saved)await loaded;
      return;
    }
    if(!Cloud.hr)FormInbox.init(this).catch(e=>this.status.textContent=e.message);
    if(!Cloud.restricted){
      $("homeButton").onclick=()=>Activity.run(()=>this.open("archive"),$("homeButton")).catch(e=>Feedback.error(e));
      $("homeButton").hidden=true;
      $("settingsShortcut").hidden=true;
    }
    this.mountRegister();
    const requested=sessionStorage.getItem("open-company-draft");
    sessionStorage.removeItem("open-company-draft");
    if(requested)WorkspacePosition.saved=null;
    if(WorkspacePosition.saved)return;
    this.open(Cloud.restricted?"forms":requested?"drafts":"archive").catch(error=>{this.status.textContent=error.message;});
    if(requested&&!Cloud.restricted)Workbench.chooseDraft();
  },
  shell(title,active,onBack,register=false){
    this.releaseEditorBar?.();
    this.bar.classList.remove("bk-document-bar","bk-form-bar","bk-design-bar");
    const menu=this.utilities?.querySelector(".workspace-menu");
    if(menu&&(!register||!this.registerHeader))menu.open=false;
    this.clearReport();
    BakheetDesk.detach(this,register&&this.registerHeader);
    FormInbox.close();
    this.closeRowMenu?.();
    // A new register can finish loading while the next menu is already open.
    if(!register||!this.registerHeader)this.bar.querySelector(".shell-dropdown:popover-open")?.hidePopover();
    this.utilities?.querySelector(".form-phone-submit")?.remove();
    for(const {anchor,node,popup} of this.editorGroups||[]){
      if(popup)node.popover="auto";
      anchor.after(node);
    }
    this.refreshButton?.remove();
    const identity=this.el("div");identity.className="shell-identity";
    const scope=Cloud.company.role==="administrator"?"":cfg.fixed.branch;
    const heading=this.el("div"),meta=this.el("div");meta.className="shell-meta";
    const user=this.el("small",[scope,Cloud.account.name].filter(Boolean).join(" / "));user.title=user.textContent;
    user.setAttribute("role","button");user.tabIndex=0;user.title="حسابي";
    user.onclick=()=>EmployeeAccount.open();
    user.onkeydown=e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();user.click();}};
    const caption=this.el("h1",title);caption.title=title;
    meta.append(user);heading.append(caption,meta);
    const canGoBack=onBack||this.historyTabs?.length;
    const back=canGoBack?this.tool("رجوع","back",onBack||(()=>this.backToRegister())):this.el("span");
    back.className="shell-back";
    if(!canGoBack){
      back.setAttribute("aria-hidden","true");back.innerHTML=Archive.icon("documentMark");
    }
    identity.append(back,heading);
    const keepCommands=register&&this.registerHeader;
    if(!keepCommands){this.commands=this.el("div");this.commands.className="shell-commands";}
    this.registerHeader=register;
    this.utilities??=this.el("div");
    this.utilities.className="shell-utilities";
    if(!this.utilities.childElementCount){
      if(!Cloud.agent&&!Cloud.hr)this.utilities.append(FormInbox.button(this));
      if(!Cloud.restricted){
        const settings=this.tool("الأدوات والإعدادات","settings",()=>this.settings(this.panel.hidden?null:this.currentTab));
        settings.classList.add("shell-settings");
        this.utilities.append(settings);
      }
      this.utilities.append(WorkspaceShell.menu());
    }
    if(!this.center){
      this.center=this.el("div");this.center.className="shell-center";
      this.bar.append(this.center,this.utilities);
    }
    if(this.identity)this.identity.replaceWith(identity);else this.bar.prepend(identity);
    this.identity=identity;
    this.mainSection=active;
    if(!Cloud.agent){
      if(!this.mainNav){
        const nav=this.mainNav=this.el("nav");nav.className="workspace-navigation";nav.ariaLabel="مساحة العمل";
        if(!Cloud.restricted){
          this.archiveTab=this.dropdown("الأرشيف",()=>{
            const selected=this.mainSection==="archive"&&(this.filterState("archive").collection||"contracts");
            return this.archiveOptions(true).map(([key,label,icon])=>[label,()=>this.visit("archive",key),selected===key,null,icon]);
          },"shell-archive-trigger","archiveBox");
          nav.append(this.archiveTab);
        }
        this.formsTab=this.button("الفورمات",()=>this.visit("forms"));
        this.formsTab.insertAdjacentHTML("afterbegin",Archive.icon("clipboard"));nav.append(this.formsTab);
        this.center.append(nav);
      }
      this.mainNav.hidden=false;
      if(this.archiveTab){
        this.archiveTab.hidden=!Cloud.canBrowseArchive();
        this.archiveTab.setAttribute("aria-current",String(active==="archive"));
      }
      this.formsTab.setAttribute("aria-current",String(active==="forms"));
    }
    if(!keepCommands){
      this.center.querySelector(".shell-commands")?.remove();
      this.center.append(this.commands);
    }
  },
  archiveOptions(compact=false){
    if(Cloud.restricted||!Cloud.canBrowseArchive())return [];
    const items=[
      ["contracts",compact?"عقود":"العقود","face","doc"],
      ["ownership",compact?"نقل ملكية":"نقل الملكية","transfer","transfer"],
      ["letters",compact?"كتب":"الكتب","sheets","letter"],
      ["settlements",compact?"تسويات":"التسويات","cash","cash"],
      ["banks","المصارف","sheets","banks"]
    ];
    if(AgencyRegister.allowed())items.push(["agencies","الوكالات","clipboard","agencies"]);
    return items;
  },
  unassignedSeller:":unassigned-sale",
  ownSeller:":my-published-forms",
  setArchiveCollection(target){
    const state=this.filterState("archive");
    if(target===(state.collection||"contracts"))return;
    state.seller=state.seller.filter(id=>id!==this.unassignedSeller);
    if(state.collection==="banks"||target==="banks"){state.company=[];state.delivery="";}
    delete state.desk;state.collection=target;state.kind=[];state.balance="";state.publisher=[];state.oldest=false;
    state.nomBank=[];state.nomState=[];
    if(target!=="ownership")state.transferApproval="";
  },
  async visit(tab,target){
    const state=this.filterState("archive"),changingCollection=target&&target!==(state.collection||"contracts");
    if(tab===this.currentTab&&!changingCollection&&this.listing&&!this.panel.hidden&&!this.active&&$("settingsDrawer").hidden)return;
    if(!await this.allowFormExit())return;
    this.closeSettingsForNavigation();
    if(changingCollection)this.setArchiveCollection(target);
    await this.open(tab);
  },
  dropdown(title,choices,className,icon){
    const trigger=this.el("button"),list=this.el("div");
    trigger.type="button";trigger.className=className;
    if(icon)trigger.innerHTML=Archive.icon(icon);
    trigger.append(title);
    trigger.insertAdjacentHTML("beforeend",Archive.icon("down"));
    trigger.setAttribute("aria-expanded","false");
    list.className="shell-dropdown";list.popover="auto";list.dir="rtl";list.setAttribute("role","group");list.ariaLabel=title;
    let generation=0;
    const place=()=>{
      if(list.matches(":popover-open"))UIPreferences.placeOverlay(list,trigger.getBoundingClientRect());
    };
    list.onbeforetoggle=event=>{
      const open=event.newState==="open";
      trigger.setAttribute("aria-expanded",String(open));
      if(!open)generation++;
      for(const host of [window,window.visualViewport]){
        if(open)host?.addEventListener("resize",place);
        else host?.removeEventListener("resize",place);
      }
    };
    const focusFirst=()=>list.querySelector("select,input,button:not([hidden])")?.focus({preventScroll:true});
    const keys=event=>{
      if(event.target.tagName==="SELECT")return;
      if(event.key==="Escape"){
        if(list.matches(":popover-open")){event.preventDefault();list.hidePopover();trigger.focus();}
        return;
      }
      const typing=event.target.tagName==="INPUT";
      if(typing&&event.key==="Enter"){event.preventDefault();list.querySelector("button:not([hidden])")?.click();return;}
      if(!["ArrowDown","ArrowUp","Home","End"].includes(event.key)||typing&&["Home","End"].includes(event.key))return;
      event.preventDefault();
      if(!list.matches(":popover-open")){trigger.click();return;}
      WorkspaceShell.focusChoice(list,event.key);
    };
    trigger.onkeydown=list.onkeydown=keys;
    list.onfocusout=event=>{
      if(event.relatedTarget&&event.relatedTarget!==trigger&&!list.contains(event.relatedTarget)&&list.matches(":popover-open"))list.hidePopover();
    };
    const draw=items=>{
      const nodes=items.map(([name,action,active,color,symbol])=>{
        const item=this.button(name,async()=>{list.hidePopover();trigger.focus({preventScroll:true});await action();});
        if(color)SheetLibrary.markBook(item,color);
        if(symbol)item.insertAdjacentHTML("afterbegin",Archive.icon(symbol));
        if(active){item.setAttribute("aria-current","true");item.insertAdjacentHTML("beforeend",Archive.icon("check"));}
        return item;
      });
      list.replaceChildren(...nodes);
      const empty=this.el("p",items.length?"لا توجد نتائج.":"لا توجد خيارات متاحة.");
      empty.hidden=!!items.length;empty.setAttribute("role","status");list.append(empty);
      if(items.length>=6){
        const field=this.el("input");
        field.type="search";field.ariaLabel=field.placeholder="بحث في الخيارات";field.autocomplete="off";
        const names=items.map(([name])=>searchKey(name));
        field.oninput=()=>{
          const query=searchKey(field.value);
          nodes.forEach((button,i)=>button.hidden=!names[i].includes(query));
          empty.hidden=nodes.some(button=>!button.hidden);
          list.scrollTop=0;
        };
        list.prepend(field);
      }
      list.scrollTop=0;place();
    };
    const load=async()=>{
      const token=++generation;
      list.replaceChildren(Activity.indicator("جارٍ تحميل الخيارات"));
      try{
        const items=await choices();
        if(token===generation&&list.matches(":popover-open"))draw(items);
      }catch(error){
        if(token!==generation||!list.matches(":popover-open"))return;
        list.replaceChildren(this.el("p",error.message));place();
      }
    };
    trigger.onclick=async event=>{
      // Associate the native popover with its trigger so light-dismiss does not reopen it on a second click.
      event.preventDefault();
      if(list.matches(":popover-open")){list.hidePopover();return;}
      if(list.previousElementSibling!==trigger){
        trigger.after(list);
        trigger.popoverTargetElement=list;
      }
      list.showPopover();
      const pending=load();place();await pending;
      if(!event.detail&&list.matches(":popover-open")&&(document.activeElement===trigger||list.contains(document.activeElement)))focusFirst();
    };
    return trigger;
  },
  async writingChoices(branch){
    if(Cloud.restricted)return {contracts:[],book:[]};
    if(SharedDefaults.initialHost)await SharedDefaults.ready();
    const books=Workbench.bookChoices(branch);
    const contracts=await this.typeChoices(type=>this.directContract(type,branch),true,branch);
    const nomination=books.find(item=>item[5]===BankTerms.id);
    // Keep nomination's original book permission, numbering and archive destination.
    if(nomination)contracts.push(["ترشيح",nomination[1],false,nomination[3]]);
    return {contracts,book:books.filter(item=>![BankTerms.id,BankDelivery.id].includes(item[5]))};
  },
  startNewForm(){
    if(!seed.offline&&!this.canCreateForm)return;
    return BakheetDesk.quickChoices("فورمة جديدة",()=>{
      if(seed.offline)return OfflineEdition.formChoices();
      const member=Cloud.brands.find(m=>m.id===d?.companyId&&this.canWriteForm(m))||this.formBrands.find(m=>this.canWriteForm(m));
      const selected=BakheetDesk.writingBranch(member);
      if(!this.canWriteForm(member,selected))throw Error("كتابة الفورمات غير متاحة في هذا الفرع.");
      return this.typeChoices(type=>this.create(type,selected));
    });
  },
  typeChoices(action,includeCustom=false,branch){
    const choices=()=>{
      const types=[["cash",includeCustom?"كاش":"نقد","cash"],["installment","أقساط","calendar"],["exchange","استبدال","transfer"],["external","خارجي","car"]];
      if(includeCustom)types.push(...(cfg.design.contractTemplates||[]).map(template=>[template.id,template.name]));
      return types.filter(([type])=>{
        if(SheetLibrary.retired("contract:"+type)||SheetLibrary.pending("contract:"+type))return false;
        const template=ContractTemplates.find(type);
        return !includeCustom||Cloud.canCreateDocument({companyId:d?.companyId,numberBranch:branch,contractType:template?.baseType||type,templateId:template?.id});
      }).map(([type,name,icon])=>[name,()=>action(type),false,null,icon||"face",type]);
    };
    if(Cloud.restricted)return SheetLibrary.loadCatalog().then(choices);
    return SharedDefaults.initialHost?SharedDefaults.ready().then(choices):choices();
  },
  saveDisclosure(source){
    const detail=this.el("details"),summary=this.el("summary"),caption=this.el("span");
    detail.className="shell-save";summary.append(caption);detail.append(summary);
    const sync=()=>{
      const message=source.textContent.trim();
      detail.hidden=!message;
      const saved=/^(?:حُفظ|تم حفظ|تم استبدال)/.test(message);
      detail.toggleAttribute("data-saved",saved);
      caption.textContent=saved?(message.includes("محلي")?"محفوظ محلياً":message.includes("أرشيف")?"محفوظ في الأرشيف":"تم الحفظ"):message;
      summary.title=message;summary.ariaLabel="حالة المستند، "+message;
    };
    new MutationObserver(sync).observe(source,{childList:true,characterData:true,subtree:true});sync();
    detail.onfocusout=event=>{if(!detail.contains(event.relatedTarget))detail.open=false;};
    detail.onkeydown=event=>{if(event.key==="Escape")detail.open=false;};
    return detail;
  },
  editorHeader(){
    const preview=WorkspaceShell.previewContext;
    this.toolbar.prepend(this.bar);this.shell(preview?"تعديل · "+preview.title:d?.standaloneBook?"تعبئة كتاب":"تعبئة عقد","",()=>{
      if(preview){
        if(App.mode==="design")App.leave();
        else if(FillLayout.panel)FillLayout.close();
        else WorkspaceShell.restorePreview(true);
        return;
      }
      return this.open(this.documentReturn||"archive");
    });
    const designing=App.mode==="design"&&!!preview,editing=App.mode!=="design"&&!preview;
    this.bar.classList.toggle("bk-document-bar",editing||designing);
    this.bar.classList.toggle("bk-design-bar",designing);
    const menu=this.utilities.querySelector(".workspace-menu>div");
    this.editorGroups??=[this.toolbar.querySelector(".fill-tools"),this.toolbar.querySelector(".design-tools"),$("saveStatus"),document.querySelector(".preview-controls"),
      $("documentActions"),$("paperActionDock"),$("paperActions")].filter(Boolean).map(node=>{
        const anchor=document.createComment("document controls");node.before(anchor);return {node,anchor,popup:!!node.popover};
      });
    for(const {node} of this.editorGroups){
      if(node.matches(".design-tools,.preview-controls")){
        if(designing||editing&&node.matches(".preview-controls"))this.commands.append(node);
        continue;
      }
      if(node.id==="paperActions"){
        if(editing)node.removeAttribute("popover");
        continue;
      }
      if((editing||designing)&&node.id==="saveStatus"){
        menu.append(node);
        continue;
      }
      if(node.matches(".fill-tools,#documentActions,#paperActionDock")){
        if(editing){
          node.removeAttribute("popover");
          menu.prepend(node);
        }else if(node.matches(".fill-tools"))this.commands.append(node);
        continue;
      }
      if(App.mode==="design")continue;
      const disclosure=this.editorSave??=this.saveDisclosure(node);
      disclosure.open=false;disclosure.append(node);
      this.identity.querySelector(".shell-meta").append(disclosure);
    }
    if(editing){
      const meta=this.commands.querySelector(".document-meta"),when=this.el("div"),zoom=$("zoom");
      const controls=zoom.parentElement;
      const time=$("contractTime"),date=$("contractDate").closest(".entry-date")||$("contractDate");
      when.className="bk-when";
      const fit=()=>{
        const width=this.bar.clientWidth;
        if(!width)return;
        if(width<=660&&!when.isConnected){when.append(date,time);menu.prepend(when);}
        if(width>660&&when.isConnected){meta.append(date,time);when.remove();}
        const target=width<308?when:controls;
        if(zoom.parentElement!==target)target.append(zoom);
      };
      const size=new ResizeObserver(fit);
      size.observe(this.bar);fit();
      $("paperActionsToggle").hidden=true;
      this.releaseEditorBar=()=>{
        size.disconnect();meta.append(date,time);controls.append(zoom);when.remove();
        $("paperActionsToggle").hidden=false;this.releaseEditorBar=null;
      };
    }
  },
  async settings(tab){
    if(!$("settingsDrawer").hidden)return;
    const ticket=this.beginNavigation(),visible=!this.panel.hidden,form=this.formPosition();
    return Activity.transition("settings","جارٍ فتح الإعدادات",async()=>{
      await SharedDefaults.ready();
      if(ticket!==this.listTicket||ticket.aborted)return;
      if(visible&&await this.leave(false)===false)return;
      this.settingsReturn=tab;this.settingsForm=form;
      Workspace.open();
    });
  },
  settingsOpened(){
    const drawer=$("settingsDrawer"),close=$("closeSettings");drawer.prepend(this.bar);this.shell("الإعدادات","");
    if(this.mainNav)this.mainNav.hidden=true;
    Archive.labelButton(close,"back","رجوع");close.className="shell-back";this.bar.querySelector(".shell-back").replaceWith(close);
  },
  settingsClosed(){
    const tab=this.settingsReturn,form=this.settingsForm;
    this.settingsReturn=this.settingsForm=null;
    if(!this.panel.hidden)return;
    if(WorkspaceShell.launchingEditor){this.editorHeader();return;}
    if(form){this.restoreForm(form);return;}
    if(tab){
      this.mountRegister();
      return this.open(tab).catch(e=>Feedback.error(e));
    }
    this.editorHeader();
  },
  formPosition(){
    const viewer=this.active&&!this.panel.hidden&&this.content.querySelector("form-paper-viewer");
    return viewer?{active:this.active,tab:this.formReturn,top:viewer.scrollHost.scrollTop,left:viewer.scrollHost.scrollLeft}:null;
  },
  restoreForm(form){
    this.mountRegister();
    this.active=form.active;this.formReturn=form.tab;
    this.edit();
    this.content.querySelector("form-paper-viewer")?.scrollHost.scrollTo(form.left,form.top);
  },
  allowFormExit(){
    const form=this.active||this.settingsForm?.active||WorkspaceShell.previewContext?.form?.active;
    return !form?.revising||Feedback.ask("مغادرة تصحيح الاستمارة قبل حفظه؟");
  },
  closeSettingsForNavigation(){
    if($("settingsDrawer").hidden)return;
    this.settingsReturn=this.settingsForm=null;
    $("closeSettings").click();
  },
  backToRegister(){
    const prior=this.historyTabs?.pop();
    if(!prior)return;
    if(prior.collection)this.setArchiveCollection(prior.collection);
    return this.open(prior.tab,false,false,true);
  },
  beginNavigation(closePicker=true){
    if(this.visibleRegister&&this.registerView?.element.isConnected&&!this.panel.hidden){
      const {key,state}=this.visibleRegister;
      this.registerCache.remember(key,this.registerScroller.scrollTop,state.shown);
    }
    this.visibleRegister=null;
    if(closePicker)Workbench.draftDialog?.close();
    this.detailRequest?.abort();
    this.ownershipRefresh=null;this.navigationRequest?.abort();
    this.navigationRequest=new AbortController();
    this.listing=false;
    return this.listTicket=this.navigationRequest.signal;
  },
  clearRestrictedRegister(){
    this.registerCache?.clear();Workbench.draftCache=null;
    this.selected.clear();this.displayedRows=[];this.printSelection=null;
    this.showContent("refresh-required");
  },
  async checkRegister(manual){
    const cache=Cloud.registerCache,ticket=this.listTicket,tab=this.currentTab;
    if(!cache||!ticket||ticket.aborted)return;
    const button=this.refreshButton;
    if(manual)button?.setAttribute("aria-busy","true");
    try{
      await cache.check();
      if(ticket!==this.listTicket||ticket.aborted||this.active||this.panel.hidden)return;
      if(this.status.textContent===this.checkError)this.status.textContent="";
      if(cache===Cloud.registerCache&&cache.confirmed(this.listUpdated)&&this.contentView!=="refresh-required"){
        if(manual){
          const message="البيانات محدّثة";
          this.status.textContent=message;
          setTimeout(()=>{if(this.status.textContent===message)this.status.textContent="";},2000);
        }
        return;
      }
      if(!manual&&(document.hidden||!this.listing||this.closeRowMenu||this.registerView?.loadingMore||this.selected.size||
        this.bar.querySelector(":popover-open,.workspace-menu[open]")||document.querySelector("dialog[open]")||
        this.panel.contains(document.activeElement)&&document.activeElement.matches("input,select,textarea")))return;
      await this.open(tab,false,true);
    }catch(error){
      if(ticket!==this.listTicket||ticket.aborted)return;
      if([401,403].includes(error.status))Cloud.clearRegisterAccess();
      else if(manual||!this.status.textContent)this.status.textContent=this.checkError=manual?error.message:"تعذّر التحقق من التحديثات. تظهر آخر بيانات متاحة.";
    }finally{if(manual)button?.removeAttribute("aria-busy");}
  },
  registerSlot(tab,collection){
    if(!Cloud.documentPages||tab==="home")return null;
    if(collection==="agencies")return this.registerCache.open("agencies",[AgencyRegister.registry()]);
    const state=this.filterState(tab);
    return this.registerCache.open(collection||tab,[
      tab,tab==="forms"?this.formTab==="history":[...this.selectedBranches].sort(),
      state.period,this.registerDates(state),...(collection==="letters"?["without-settlements"]:[])
    ]);
  },
  async open(tab="forms",useLoaded=false,quiet=false,returning=false){
    if(quiet&&this.contentView==="agencies"&&tab==="archive"&&this.listTicket&&!this.listTicket.aborted&&AgencyRegister.allowed()){
      if(this.content.contains(document.activeElement)||document.querySelector(".agency-dialog[open],.agency-register[data-changing]"))return;
      this.listUpdated=Date.now();
      return AgencyRegister.open(this,this.listTicket,true);
    }
    if(tab==="home"&&!this.canViewDashboard){
      delete this.restoredPeriod;
      if(Cloud.restricted)tab="forms";
      else{
        this.setArchiveCollection("contracts");
        delete this.filterState("archive").desk;
        tab="archive";
      }
      quiet=false;
    }
    if(Cloud.hr){tab="forms";this.formTab="published";}
    if(tab==="archive"&&!Cloud.canBrowseArchive())tab=Cloud.restricted?"forms":"drafts";
    this.historyTabs??=[];
    const allowed=this.registerBranches(tab);
    this.selectedBranches=this.selectedBranches.filter(name=>allowed.includes(name));
    const collection=tab==="archive"?this.filterState("archive").collection||"contracts":"";
    const previous=this.registerLocation;
    let slot=this.registerSlot(tab,collection);
    const sameView=this.listing&&!this.active&&!this.panel.hidden&&this.visibleRegister?.key===slot?.viewKey&&
      previous?.tab===tab&&previous.collection===collection&&!this.registerView?.partial;
    if(previous&&(previous.tab!==tab||previous.collection!==collection)&&!quiet&&!returning&&!this.panel.hidden){
      this.historyTabs.push(previous);if(this.historyTabs.length>20)this.historyTabs.shift();
    }
    this.currentTab=tab;
    const ticket=this.beginNavigation();
    const state=this.filterState(tab);
    const position=slot&&this.registerCache.positions.get(slot.viewKey);
    if(!sameView&&!quiet&&(previous?.tab!==tab||previous.collection!==collection))
      // The encrypted page is restored asynchronously after the navigation
      // ticket is created. Keep the verified tab's expanded row count.
      state.shown=position?.shown||(!previous&&slot&&state.shown)||25;
    const label={home:"جارٍ فتح الرئيسية",forms:"جارٍ تحميل سجل الاستمارات",archive:"جارٍ فتح الأرشيف",drafts:"جارٍ فتح المسودات"}[tab];
    const load=async()=>{
      if(ticket.aborted||ticket!==this.listTicket)return;
      this.navigationFromDesign=true;
      try{
        if(App.mode==="design")App.leave();
        else if(WorkspaceShell.previewContext){
          if(FillLayout.panel)FillLayout.close();
          else WorkspaceShell.restorePreview();
        }
      }
      finally{this.navigationFromDesign=false;}
      if(this.panel.hidden){
        if(!Cloud.restricted){document.activeElement?.blur();await Services.flush();}
        if(ticket.aborted)return;
        this.mountRegister();
      }
      await this.finishDraft();if(this.listTicket!==ticket)return;
      this.active=null;
      this.registerLocation={tab,collection};
      if(slot&&!slot.current())slot=this.registerSlot(tab,collection);
      if(tab==="home"){
        if(!quiet){this.header(tab);if(!Cloud.restricted)this.attachReport();else this.clearReport();this.selected.clear();this.printSelection=null;this.status.textContent="";}
        let recheck=false;
        try{recheck=await BakheetDesk.open(this,ticket,quiet);}
        catch(error){
          if(this.listTicket!==ticket)return;
          if([401,403].includes(error.status)){
            BakheetDesk.clearScope();this.clearRestrictedRegister();
          }else this.showContent("refresh-required");
          this.status.replaceChildren(document.createTextNode(error.message),this.button("إعادة المحاولة",()=>this.open(tab)));
        }finally{
          if(this.listTicket===ticket){
            this.listUpdated=Date.now();this.listing=true;
            if(recheck)this.checkRegister(false);
            if(FormInbox.openWhenReady){FormInbox.openWhenReady=false;FormInbox.open().catch(e=>this.status.textContent=e.message);}
          }
        }
        return;
      }
      if(slot&&!slot.value){
        await slot.restore(ticket);
        if(ticket.aborted||ticket!==this.listTicket)return;
        if(!slot.current())slot=this.registerSlot(tab,collection);
      }
      const agencies=tab==="archive"&&collection==="agencies"&&AgencyRegister.allowed();
      const cached=slot?.value;
      if(!quiet){
        this.header(tab);this.selected.clear();this.printSelection=null;
        this.status.textContent="";
        this.registerView=null;
        if(!cached)this.content.replaceChildren(agencies
          ?WorkspaceLoading.skeleton("جارٍ تحميل الوكالات","agencies")
          :WorkspaceLoading.skeleton(label,"register"));
      }
      if(agencies)return AgencyRegister.open(this,ticket,quiet,slot);
      const reader=tab==="archive"&&Cloud.documentPages?this.archiveReader(ticket):null;
      const show=(page,at,unchanged=false)=>{
        const feed=page.next?this.archiveFeed(reader,ticket,page,slot,at):null;
        if(unchanged&&this.registerView?.element.isConnected&&!this.registerView.partial){
          this.registerView.adopt(feed);
        }else{
          if(tab==="forms")this.rows=page.rows;
          this.register(tab,page.rows,false,feed);
        }
        if(slot)this.visibleRegister={key:slot.viewKey,state};
        this.listUpdated=at;
      };
      const refreshOnly=quiet&&sameView;
      if(cached){
        show(cached,slot.time,refreshOnly);
        if(position&&!quiet)this.registerScroller.scrollTop=position.top;
        this.listing=true;
      }
      const update=async()=>{
        if(!sameView&&slot?.fresh)return;
        const page=reader?await this.pagedArchive(tab,reader,ticket)
          :collection==="ownership"?await this.loadOwnershipRows(ticket)
          :tab==="forms"?await this.loadForms(ticket):await this.loadContracts(tab,useLoaded,ticket);
        if(ticket.aborted||ticket!==this.listTicket||!page)return;
        // A mutation that completed during a read takes precedence over the
        // old reply. Start again under the new permissions / revision.
        if(slot&&!slot.current())return this.open(tab,false,true);
        if(this.registerView?.loadingMore)return;
        const now=Date.now(),unchanged=slot?.put(page,now);
        show(page,now,unchanged&&(refreshOnly||!!cached));
        if(!cached&&!quiet)this.registerScroller.scrollTop=position?.top||0;
      };
      const failed=error=>{
        if(this.listTicket!==ticket)return;
        if([401,403].includes(error.status)){
          this.clearRestrictedRegister();
        }else if(!quiet&&!cached&&(!this.content.querySelector(":scope > .forms-register")||this.registerView?.partial)){
          this.printSelection=null;this.showContent("refresh-required");
        }
        this.status.replaceChildren(document.createTextNode(error.message),this.button("إعادة المحاولة",()=>this.open(tab)));
      };
      const finish=()=>{
        if(this.listTicket!==ticket)return;
        this.listing=true;
        if(FormInbox.openWhenReady){FormInbox.openWhenReady=false;FormInbox.open().catch(e=>this.status.textContent=e.message);}
      };
      const loading=update().catch(failed).finally(finish);
      if(!cached||sameView)return loading;
    };
    // There is no outgoing view to fade on first entry.
    return !previous||quiet||tab==="home"||Cloud.registerCache?load():Activity.transition("workspace",label,load);
  },
  mountRegister(){
    this.contentView=null;
    // A cached list may take a frame to restore. Use the saved rail width
    // before exposing the panel, even while the header is still empty.
    if(!Cloud.agent)BakheetDesk.reserveRail(this);
    this.panel.prepend(this.bar);
    this.hiddenNodes=[...document.body.children].filter(e=>e!==this.panel&&!["startupThread","taskProgress","bkShell"].includes(e.id)&&!e.inert&&!["DIALOG","SCRIPT","STYLE","LINK"].includes(e.tagName));
    for(const e of this.hiddenNodes)e.inert=true;
    this.panel.hidden=false;document.body.classList.add("forms-workspace");
  },
  showContent(view,...nodes){
    this.registerView=null;
    const pending=nodes[0]?.classList.contains("forms-register")&&this.content.querySelector(":scope > .motion-skeleton");
    this.content.replaceChildren(...nodes);
    if(this.panel.classList.contains("bk-register"))BakheetDesk.placeSearch(this.content.firstElementChild);
    if(!WorkspaceLoading.handoff(pending,nodes[0])&&view!==this.contentView)Activity.reveal(this.content);
    this.contentView=view;
  },
  async leave(archive,current=()=>true){
    const ticket=this.beginNavigation(false);
    await this.finishDraft();
    if(ticket.aborted||this.listTicket!==ticket||!current())return false;
    this.listTicket=null;this.active=null;this.panel.hidden=true;document.body.classList.remove("forms-workspace");
    this.documentReturn=this.currentTab||"archive";this.bar.remove();
    for(const e of this.hiddenNodes||[])e.inert=false;
    if(!Cloud.restricted)this.editorHeader();
    if(archive)await Services.showHome();
  },
  time(value){
    if(!value)return "—";
    this.clock??=new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Baghdad",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
    const date=new Date(value);return Number.isFinite(date.getTime())?this.clock.format(date):"—";
  },
  detail(cell,value){
    if(!value)return;
    const small=this.el("small",value);small.className="register-detail";small.title=value;cell.append(small);
  },
  dateCell(cell,value){
    const [day,hour]=this.time(value).split(", ");
    cell.dir="ltr";cell.textContent=day;this.detail(cell,hour);
  },
  tabs(items,current,change,label){
    const nav=this.el("nav");nav.className="register-tabs";nav.ariaLabel=label;
    for(const [key,title] of items){const btn=this.button(title,()=>change(key));btn.setAttribute("aria-current",String(current===key));nav.append(btn);}
    return WorkspaceChrome.tabs(nav);
  },
  header(tab){
    const archive={contracts:"أرشيف العقود",letters:"أرشيف الكتب",settlements:"أرشيف التسويات",ownership:"أرشيف نقل الملكية",agencies:"أرشيف الوكالات",banks:"ترشيحات المصارف"};
    const titles={home:"أعمال اليوم",forms:Cloud.hr?"كشف المبيعات":"الفورمات",drafts:"مسودات العقود والكتب",
      archive:archive[this.filterState("archive").collection]||archive.contracts};
    this.shell(titles[tab],tab,undefined,true);
    const commands=this.commands;
    commands.replaceChildren();
    const saved=this.canCreateForm&&this.recovered();
    if(saved)commands.append(this.button("استعادة المسودة",()=>this.restore(saved)));
    this.refreshButton=this.tool("تحديث","refresh",async()=>{
      if(Cloud.registerCache&&this.listTicket)return this.checkRegister(true);
      this.filterState(tab).oldest=false;
      this.registerCache.clear(tab==="archive"?this.filterState("archive").collection||"contracts":tab);
      const ticket=this.listTicket;
      if(Cloud.documentPages&&!Cloud.restricted&&Cloud.company?.role!=="administrator")await Cloud.refreshStaffSession();
      if(ticket===this.listTicket)return this.open(tab);
    });
    this.utilities.prepend(this.refreshButton);
    if(!Cloud.agent)BakheetDesk.header(this,tab);
  },
  async ownership(ticket,position){
    const section=this.el("section");section.className="forms-register";
    const head=this.el("div");head.className="forms-actions";const query=this.el("input");query.type="search";query.placeholder="بحث في نقل الملكية";query.ariaLabel=query.placeholder;
    const state=this.filterState("agent");
    for(const key of ["query","period","from","to","custom"])if(typeof position?.[key]==="string")state[key]=position[key];
    if(state.period==="recent")state.period="default";
    query.value=state.query=position?.search??state.query;
    const list=this.el("div"),status=this.el("output");
    Archive.enableRowOpen(list);
    const {month,pick,range}=this.periodControls(state,()=>load(),null,true);
    const branch=this.select("تصفية حسب الفرع",[["","جميع الفروع"]],"");
    branch.className="register-branch";
    branch.onchange=()=>load();
    this.resetAgentBranch=(refresh=false)=>{
      if(branch.isConnected&&(branch.value||refresh)){branch.value="";load(false,refresh);}
    };
    const directories=this.registerCache.open("branches",[]);
    (directories.fresh?Promise.resolve(directories.value):Cloud.request("ownership_branches",{},true,ticket)).then(names=>{
      if(!directories.fresh&&!ticket?.aborted)directories.put(names);
      if(branch.isConnected)for(const name of names)branch.add(new Option(name,name));
    }).catch(error=>{if(branch.isConnected)branch.title=error.message;});
    head.append(query,branch,month,pick);section.append(head,range,status,list);
    let rows=[];this.agentRows=rows;const draw=()=>{list.replaceChildren();
      const table=this.el("table");table.className="ownership-table";
      const titles=table.createTHead().insertRow();
      const toggle=async()=>{
        state.oldest=!state.oldest;
        if(state.oldest&&next)await load(false,true);else draw();
      };
      titles.append(this.el("th","الزبون / المستند"),this.dateHeader("التاريخ",state,toggle),this.el("th","الحالة"));
      const sorted=this.orderByDate(rows,state,"issued_at");
      const visible=state.period==="default"&&!searchKey(state.query)?sorted.slice(0,state.shown||25):sorted;
      const body=table.createTBody();for(const r of visible){
        const tr=body.insertRow(),name=r.fields?.find(f=>f.key==="buyer")?.value||r.fields?.[0]?.value||"نقل ملكية";
        const open=this.button(name,()=>this.openOwnership(r));open.className="forms-name archive-open";
        const details=this.el("small",r.title||"نقل ملكية");
        details.className="agent-ownership-meta";
        tr.insertCell().append(open,details);this.dateCell(tr.insertCell(),r.issued_at);tr.insertCell().textContent=this.transferStatus(r);
        this.markBranch(tr,r.branch,open);
      }if(body.rows.length)list.append(table);else list.append(this.el("p","لا توجد كتب نقل ملكية مطابقة."));
      if(visible.length<rows.length||next)list.append(this.moreButton(()=>{
        if(visible.length<rows.length){state.shown=(state.shown||25)+25;draw();return;}
        return load(true);
      }));
    };
    let controller,searchTimer,updated=0,next=null,visible,valid;
    const load=async(more=false,refresh=false)=>{
      clearTimeout(searchTimer);controller?.abort();controller=new AbortController();
      const current=controller,signal=current.signal,abort=()=>current.abort();
      if(ticket?.aborted||!section.isConnected)return;
      ticket?.addEventListener("abort",abort,{once:true});
      const dates=this.registerDates(state),term=searchKey(state.query);
      const slot=this.registerCache.open("agent",[dates,state.period,branch.value,term,!!state.oldest],{disk:!term});
      const present=(page,at)=>{
        visible=slot.key;valid=slot.current;updated=at;next=page.next;state.shown=page.shown;
        rows=page.rows;this.agentRows=rows;status.replaceChildren();draw();
      };
      try{
        if(!more&&!refresh&&!slot.value)await slot.restore(signal);
        if(signal.aborted)return;
        if(!more&&!refresh&&slot.value){
          present(slot.value,slot.time);
          if(slot.fresh)return;
        }
        if(visible!==slot.key||more)status.replaceChildren(Activity.indicator("جارٍ تحميل الأرشيف"));
        const read=cursor=>this.ownershipBatch(cursor,signal,dates,term,branch.value);
        const limited=state.period==="default"&&!term&&!state.oldest;
        const target=more?(state.shown||25)+25:refresh||visible===slot.key?state.shown||25:25;
        const items=limited?(more?[...rows]:[]):await this.collectPages(read,signal);
        let cursor=more?next:null;
        if(limited)while(items.length<target){
          const page=await read(cursor);items.push(...page.rows);cursor=page.next;
          if(!cursor)break;
        }
        if(signal.aborted||!section.isConnected)return;
        const result={rows:items,next:cursor,shown:target},at=more?updated:Date.now();
        if(slot.put(result,at)&&visible===slot.key){updated=at;status.replaceChildren();return;}
        present(result,at);
      }catch(error){
        if(signal.aborted||!section.isConnected)return;
        if([401,403].includes(error.status)){this.registerCache.clear();visible=null;}
        if(visible!==slot.key){rows=[];this.agentRows=rows;list.replaceChildren();visible=null;}
        status.replaceChildren(document.createTextNode(error.message),this.button("إعادة المحاولة",load));
      }finally{ticket?.removeEventListener("abort",abort);if(controller?.signal===signal)controller=null;}
    };
    this.ownershipRefresh=async(interval=45000)=>{
      if(controller||valid?.()&&Date.now()-updated<interval||section.contains(document.activeElement))return;
      if(Cloud.registerCache){
        try{
          if(!interval||Date.now()-Cloud.registerCache.checkedAt>=RegisterCache.interval)await Cloud.registerCache.check();
          if(!Cloud.agent){location.reload();return;}
          if(valid?.()&&this.registerCache.confirmed(updated)||controller||!section.isConnected)return;
        }catch(error){
          if([401,403].includes(error.status)){list.replaceChildren();rows=[];this.agentRows=[];}
          status.textContent=error.message;return;
        }
      }
      return load(false,true);
    };
    query.oninput=()=>{state.query=query.value;controller?.abort();clearTimeout(searchTimer);searchTimer=setTimeout(load,350);};
    this.showContent("ownership",section);await load();
  },
  registerSigned(row){
    if(typeof row.ownership?.signed==="boolean")return row.ownership.signed;
    return !!(row.entry&&(row.entry.cloudSigned||Archive.signed(row.entry)));
  },
  async openOwnership(ownership,source){
    return OwnershipOutput.view(ownership,source);
  },
  transferStatus(row){
    return row.approved==null?"—":row.approved?"معتمد":"غير معتمد";
  },
  scanTime(scan){
    const time=this.el("time",this.time(scan.at));
    time.dir="ltr";time.dateTime=scan.at;return time;
  },
  showLastScan(cell,row){
    const scan=(row.ownership||row.entry)?.last_scan;
    if(!scan){
      if(row.ownership){cell.textContent="—";cell.className="no-scan";}
      return;
    }
    const when=this.scanTime(scan);
    const name=this.el("bdi",scan.actor||"—");
    const detail=row.ownership?this.button("",()=>this.ownershipScans(row)):this.el("span");
    detail.className="register-scan";
    const who=this.el("span");
    const text=["آخر مسح",name.textContent,when.textContent,scan.approved===false?"غير معتمد":""].filter(Boolean).join(" · ");
    detail.title=text;
    if(row.ownership){
      who.innerHTML=Archive.icon("history");
      who.append(name);
      detail.ariaLabel=detail.title=["سجل مسح الباركود",row.buyer,text].filter(Boolean).join(" · ");
      detail.setAttribute("aria-haspopup","dialog");
      detail.addEventListener("click",event=>event.stopPropagation());
    }else{
      const people=this.el("span");
      people.className="register-people";people.append(...cell.childNodes);cell.append(people);
      who.append("آخر مسح · ",name);
      if(scan.approved===false)who.append(" · غير معتمد");
    }
    detail.append(who,when);cell.append(detail);
  },
  ownershipScans(row){
    const dialog=this.el("dialog"),title="سجل مسح الباركود",header=this.el("header");
    const list=this.el("ol"),status=this.el("output"),request=new AbortController();
    dialog.className="ownership-scans";dialog.dir="rtl";dialog.ariaLabel=title;
    header.append(this.el("h2",title),this.button("إغلاق",()=>dialog.close()));
    const load=async before=>{
      status.replaceChildren(Activity.indicator("جارٍ تحميل سجل المسح"));
      try{
        const page=await Cloud.request("ownership_scans",{
          company:row.company,id:row.ownership.unit_id||row.ownership.id,before
        },true,request.signal);
        if(!dialog.open)return;
        for(const scan of page.rows){
          const item=this.el("li"),badge=this.el("span",scan.approved?"معتمد":"غير معتمد");
          badge.className="form-state "+(scan.approved?"is-approved":"is-rejected");
          item.append(this.el("bdi",scan.actor),this.scanTime(scan),badge);list.append(item);
        }
        status.replaceChildren();
        if(page.more&&page.before)status.append(this.moreButton(()=>load(page.before)));
        else if(!list.children.length)status.textContent="لا توجد عمليات مسح مسجّلة.";
      }catch(error){
        if(!dialog.open)return;
        if([401,403].includes(error.status)){
          list.replaceChildren();status.textContent=error.message;return;
        }
        status.replaceChildren(document.createTextNode(error.message),this.button("إعادة المحاولة",()=>load(before)));
      }
    };
    dialog.onclose=()=>{request.abort();dialog.remove();};
    this.listTicket?.addEventListener("abort",()=>dialog.close(),{signal:request.signal});
    dialog.append(header,this.el("p",[row.buyer,row.number,row.title].filter(Boolean).join(" · ")),list,status);
    this.panel.append(dialog);dialog.showModal();return load();
  },
  async ownershipBatch(cursor,signal,dates,search,branch=this.registerBranch||"",size,branches=this.selectedBranches,report=false,overview=false){
    const linked=size!==undefined;
    const result=await Cloud.request("ownership_list",{includePrinted:true,branch,search,from:dates.from,
      ...(linked?{includeLinks:true,report,overview:overview||undefined,bulk:size>25,scope:cursor?.scope,
        branches:branches.length>1?branches:undefined}:{}),
      before:cursor?.before||dates.until,cursor:cursor?.cursor},true,signal);
    signal?.throwIfAborted();
    // Older Workers and standalone agent views still return just the array.
    const items=Array.isArray(result)?result:result.items;
    if(result.scopeChanged||result.links?.scopeChanged)throw Object.assign(Error("تغيّرت صلاحيات السجل. حدّث القائمة."),{status:403});
    const from=dates.from?Date.parse(dates.from):-Infinity,until=dates.until?Date.parse(dates.until):Infinity;
    const rows=items.filter(item=>{const time=Date.parse(item.issued_at);return time>=from&&time<until;});
    const end=items.at(-1);
    return {rows,links:result.links,next:items.length===(result.pageSize||25)&&Date.parse(end.issued_at)>=from?{before:end.issued_at,cursor:end.id,...(overview?{scope:result.scope||result.links?.scope}:{})}:null};
  },
  async ownershipPage(cursor,ticket,dates,size,branches=this.selectedBranches,report=false){
    const {rows:range,next,links:joined}=await this.ownershipBatch(cursor,ticket,dates,undefined,branches.length===1?branches[0]:"",size,branches,report);
    if(!range.length)return {rows:[],next};
    const records=[...new Set(range.map(row=>row.record).filter(Boolean))];
    const links=joined||await Cloud.documentPage({mode:"links",records,report},cursor?.scope?{scope:cursor.scope}:null,ticket);
    const sources=new Map(links.rows.map(item=>[JSON.stringify([item.company,item.record]),Cloud.documentEntry(item,true)]));
    return {rows:range.map(item=>this.ownershipRow(item,sources.get(JSON.stringify([item.company,item.record])))),
      next:next&&{...next,scope:links.scope}};
  },
  async loadOwnershipRows(ticket){
    const dates=this.registerDates(this.filterState("archive"));
    const [library,items]=await Promise.all([Cloud.archive(ticket),this.collectPages(cursor=>this.ownershipBatch(cursor,ticket,dates),ticket)]);
    if(ticket!==this.listTicket||ticket.aborted)return;
    Services.library=library;
    const originals=new Map(library.entries.filter(e=>e.kind==="printed").map(e=>[JSON.stringify([e.data.companyId,e.data.recordId]),e]));
    return {rows:items.map(item=>this.ownershipRow(item,originals.get(JSON.stringify([item.company,item.record]))))};
  },
  ownershipRow(ownership,source){
      const data=source?.data||{};
      const values=Object.fromEntries((ownership.fields||[]).map(f=>[f.key,f.value]));
      const pageId=Number(ownership.page_id??ownership.sheet_key?.split("/").at(-1)??0);
      const standalone=ownership.standalone??(DocumentQR.transferBook(data)&&String(data.standaloneBook)===String(pageId));
      const linked=standalone&&source&&(!ownership.revision_id||source.cloudRevision===ownership.revision_id)?source:null;
      const summary={companyId:ownership.company,numberBranch:ownership.branch,standaloneBook:String(pageId),
        number:values.number||data.number||"",buyer:values.buyer||data.buyer||values.externalBuyer||data.externalBuyer||"",
        vin:values.vin||data.vin||"",car:values.car||data.car||""};
      const title=ownership.title||linked?.data.bookTitle||cfg.letterTemplates?.find(t=>t.id===pageId)?.name||"نقل ملكية";
      return {id:ownership.id,ownership,transferData:data,source:linked,entry:linked||OwnershipOutput.uploadEntry(ownership,summary),title,kind:"letter",company:ownership.company,branch:ownership.branch,when:ownership.issued_at,
        buyer:summary.buyer,number:summary.number,car:summary.car,vin:summary.vin,seller:source?.seller||values.formSellerName,organizer:values.organizer||source?.organizer||data.organizer,total:data.total,approved:ownership.approved};
  },
  async changeOwnership(row){
    if(!await Feedback.ask((row.approved?"إلغاء اعتماد":"اعتماد")+" كتاب نقل الملكية"+(row.buyer?" باسم "+row.buyer:"")+"؟"))return;
    try{
      await Cloud.call("qr_change",{company:row.company,id:row.id,revision:row.ownership.revision,approved:!row.approved});
    }finally{this.registerCache?.clear();await this.open("archive");}
  },
  periodValue(state){
    const current=new Date(Date.now()+3*3600000).toISOString().slice(0,7),[y,m]=current.split("-").map(Number);
    return {default:current,current,previous:new Date(Date.UTC(y,m-2,1)).toISOString().slice(0,7),custom:state.custom||current,all:"",range:""}[state.period];
  },
  periodPicker(state,choices,active=state.period){
    // The default month loads progressively. Selecting it explicitly requests every matching row.
    const picker=this.select("تاريخ السجل",choices,active);
    if(active==="default"){
      const initial=new Option("الشهر الحالي","default");
      initial.disabled=initial.hidden=true;picker.prepend(initial);picker.value="default";
    }
    return picker;
  },
  periodControls(state,change,openRange,compact=!!openRange){
    const period=this.periodPicker(state,[["current","الشهر الحالي"],["previous","الشهر السابق"],["all","كل الأشهر"],["custom","اختيار شهر…"],["range","من تاريخ إلى تاريخ"]],state.period);
    const pick=this.el("input");pick.type="month";pick.ariaLabel="الشهر المطلوب";pick.value=state.custom||this.periodValue({period:"current"});pick.hidden=state.period!=="custom";
    pick.onchange=()=>{if(pick.value){state.custom=pick.value;change();}};
    const range=this.el("form");range.className="register-range";
    const dateInput=(label,value)=>{
      const box=this.el("div",label),input=this.el("input");input.type="date";input.value=value||"";box.append(input);range.append(box);return input;
    };
    const from=dateInput("من تاريخ",state.from),to=dateInput("إلى تاريخ",state.to);
    const apply=this.el("button","تطبيق الفلتر");apply.type="submit";apply.className="apply-register-filter";range.append(apply);
    const dates=EntryDates.filterRange(from,to);
    range.onsubmit=e=>{
      e.preventDefault();state.from=from.value;state.to=to.value;
      period.value=state.period=from.value||to.value?"range":state.period==="range"?"all":state.period;
      pick.hidden=state.period!=="custom";
      if(!openRange)range.hidden=state.period!=="range";
      change();
    };
    period.onchange=()=>{
      pick.hidden=period.value!=="custom";
      if(period.value==="range"){
        if(openRange)openRange();else range.hidden=false;
        dates.focus();return;
      }
      state.shown=25;state.period=period.value;state.from=state.to="";dates.reset();
      if(!openRange)range.hidden=true;
      change();
    };
    if(!openRange)range.hidden=state.period!=="range";
    const month=this.el("label");month.className="register-month";
    if(compact){
      const caption=this.el("span","الشهر");caption.setAttribute("aria-hidden","true");
      month.append(caption,period);month.insertAdjacentHTML("beforeend",Archive.icon("down"));
      month.title=period.selectedOptions[0]?.label||"الشهر";
    }
    return {period,pick,range,apply,month:compact?month:period};
  },
  filterIcon(key){
    const paths={
      filter:"M3 6h18M6 12h12M10 18h4",
      calendar:"M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM7 3v4m10-4v4M3 10h18M8 15h2m4 0h2",
      seller:"M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21v-1a6 6 0 0 1 6-5.8h4A6 6 0 0 1 20 20v1",
      company:"M3 21h18M5 21V4a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v17m0-12h4v12M9 7h3m-3 4h3m-3 4h3m-2 6v-2",
      formBranch:"M12 21s7-6.5 7-12a7 7 0 1 0-14 0c0 5.5 7 12 7 12Zm2.5-12a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z",
      publisher:"m5 15 12-12 4 4-12 12-6 2 2-6ZM14 6l4 4",
      approval:"M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-13 0 3 3 5-6",
      scope:"M3 4h18v5H3zM5 9v11h14V9M10 13h4",
      balance:"M3 5h18v14H3zM9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0M6 12h.1M18 12h.1",
      signed:"M5 3h10l4 4v14H5zM14 3v5h5M8 15l2 2 5-5",
      kind:"M5 3h14v18H5zM9 8h6m-6 4h6m-6 4h4",
      reset:"M3 5v6h6m-6 0a9 9 0 1 1 2 7",
      close:"m6 6 12 12M18 6 6 18",
      down:"m6 9 6 6 6-6",
      check:"m5 12 5 5L20 7"
    };
    const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
    svg.setAttribute("viewBox","0 0 24 24");svg.setAttribute("aria-hidden","true");
    svg.classList.add("filter-symbol");
    const path=document.createElementNS(svg.namespaceURI,"path");
    path.setAttribute("d",paths[key]||paths.kind);svg.append(path);
    return svg;
  },
  registerPeriod(state,options,expand,refresh){
    // Baghdad calendar days, inclusive of today. Reuse the existing range query and paging.
    const date=new Date(Date.now()+10800000).toISOString().slice(0,10);
    const ago=n=>new Date(Date.parse(date)-(n-1)*86400000).toISOString().slice(0,10);
    const week=ago(7),monthAgo=ago(30);
    const choices=[["today","اليوم"],["week","آخر 7 أيام"],["month","آخر 30 يوماً"],["current","الشهر الحالي"],
      ["previous","الشهر السابق"],["all","كل الأشهر"],["range","فترة مخصصة"]];
    const active=state.period==="range"&&state.to===date?
      (state.from===date?"today":state.from===week?"week":state.from===monthAgo?"month":"range"):state.period;
    const period=this.periodPicker(state,choices,active);
    const month=this.el("div");month.className="filter-period-select";
    const caption=this.el("span",period.selectedOptions[0]?.text);
    caption.setAttribute("aria-hidden","true");
    month.append(this.filterIcon("calendar"),caption,period,this.filterIcon("down"));
    // Use the one period picker, also when editing an existing custom interval.
    if(active==="range"){
      const current=new Option("فترة مخصصة","selected-range");
      current.disabled=current.hidden=true;period.prepend(current);period.value=current.value;
    }
    const range=this.el("form");range.id="registerDateRange";range.hidden=true;range.className="register-range interval-editor";
    range.ariaLabel="فترة مخصصة";
    const field=label=>{
      const box=this.el("div",label),input=this.el("input");input.type="date";box.append(input);range.append(box);return input;
    };
    const from=field("من تاريخ"),to=field("إلى تاريخ"),dates=EntryDates.filterRange(from,to);
    for(const input of [from,to]){
      if(!input.showPicker)continue;
      const button=this.el("button");button.type="button";button.className="date-calendar";
      button.ariaLabel=input===from?"فتح تقويم البداية":"فتح تقويم النهاية";button.append(this.filterIcon("calendar"));
      input.hidden=false;input.tabIndex=-1;input.setAttribute("aria-hidden","true");
      input.after(button);
      button.onclick=()=>{try{input.showPicker();}catch{input.parentElement.querySelector("[data-date-part]").focus();}};
    }
    const hint=this.el("div");hint.className="interval-error";hint.setAttribute("role","alert");
    const cancel=this.el("button","إلغاء");cancel.type="button";
    const apply=this.el("button","تطبيق الفترة");apply.type="submit";apply.className="apply-register-filter";
    range.append(hint,cancel,apply);
    options.append(range);
    period.setAttribute("aria-controls",range.id);
    const close=(focus=false)=>{
      range.hidden=true;period.value=active==="range"?"selected-range":active;
      if(focus)period.focus({preventScroll:true});
    };
    cancel.onclick=()=>close(true);
    range.onkeydown=e=>{
      if(e.key==="Escape"){e.preventDefault();e.stopPropagation();close(true);}
    };
    const commit=(key,focusKey,first="",last="")=>{
      close();delete state.desk;state.shown=25;state.period=key;state.from=first;state.to=last;
      refresh(".filter-period-select select");
    };
    const choose=(key,focusKey)=>{
      if(key==="range"&&!range.hidden)return close(true);
      close();
      if(key==="range"){
        expand(true);range.hidden=false;hint.textContent="";
        const initial=date;
        if(active==="range")dates.set(state.from||"",state.to||"");
        else dates.set(initial,initial);
        dates.focus();return;
      }
      if(key===active)return;
      if(["today","week","month"].includes(key))commit("range",focusKey,key==="today"?date:key==="week"?week:monthAgo,date);
      else commit(key,focusKey);
    };
    period.onchange=()=>choose(period.value);
    range.addEventListener("invalid",e=>{hint.textContent=e.target.validationMessage;},true);
    range.addEventListener("input",()=>{hint.textContent="";},true);
    range.addEventListener("keydown",e=>{
      if(e.key==="Enter"&&e.target.matches("[data-date-part]")){
        e.stopPropagation();e.preventDefault();range.requestSubmit();
      }
    },true);
    range.onsubmit=e=>{
      e.preventDefault();
      if(!from.value&&!to.value){hint.textContent="حدّد تاريخ البداية أو النهاية.";dates.focus();return;}
      commit("range","range",from.value,to.value);
    };
    const label=state.period==="range"&&active==="range"?
      [state.from&&"من "+dateLabel(state.from),state.to&&"إلى "+dateLabel(state.to)].filter(Boolean).join(" "):caption.textContent;
    month.title=label;
    if(active==="range")period.selectedOptions[0].text=label;
    return {month,close,label};
  },
  registerChoices(key,label,all,items,owner,change,{dialog,load}={}){
    const box=this.el("div"),button=this.el("button"),caption=this.el("span");
    box.className="filter-multi";button.className="filter-select";button.type="button";
    button.ariaLabel=label;button.setAttribute("aria-expanded","false");
    const extra=this.el("bdi");extra.dir="ltr";extra.setAttribute("aria-hidden","true");
    button.append(this.filterIcon(["branch","selectedBranches"].includes(key)?"formBranch":key),caption,extra,this.filterIcon("down"));
    const menu=this.el("div"),header=this.el("div"),clearBtn=this.el("button","مسح التحديد");
    menu.className="filter-menu";menu.popover="auto";menu.id=(dialog?"report":"register")+"-options-"+key;
    menu.setAttribute("role","group");menu.ariaLabel=label;menu.dir="rtl";
    button.popoverTargetElement=menu;button.setAttribute("aria-controls",menu.id);
    const count=this.el("span");count.setAttribute("role","status");
    clearBtn.type="button";header.append(count,clearBtn);
    const search=this.el("input"),list=this.el("div"),empty=this.el("p","لا توجد خيارات");
    search.type="search";search.placeholder=search.ariaLabel="بحث في "+label;
    list.className="filter-choices";empty.setAttribute("role","status");
    menu.append(header,search,list,empty);box.append(button,menu);
    const selected=()=>owner[key]||[];
    const labels=new Map();
    const sync=()=>{
      const values=selected(),names=values.map(v=>labels.get(v)||v);
      const description=names.join("، ")||all;
      caption.textContent=names[0]||all;
      extra.hidden=names.length<2;extra.textContent=extra.hidden?"":"+"+(names.length-1);
      button.title=description;button.setAttribute("aria-description",description);
      button.classList.toggle("has-selection",!!values.length);
      count.textContent=values.length?"المحدد "+values.length:"اختيار متعدد";
      clearBtn.disabled=!values.length;
      for(const input of list.querySelectorAll("input"))input.checked=values.includes(input.value);
    };
    const clear=value=>{
      owner[key]=value===undefined?[]:selected().filter(v=>v!==value);
      sync();
    };
    const options=()=>[...list.querySelectorAll("label:not([hidden]) input")];
    const find=()=>{
      const term=searchKey(search.value);
      for(const item of list.children)item.hidden=!searchKey(item.textContent).includes(term);
      empty.hidden=!!options().length;
      empty.textContent=term?"لا توجد نتائج":"لا توجد خيارات";
    };
    search.oninput=find;
    const place=()=>{
      if(!menu.matches(":popover-open"))return;
      const rect=button.getBoundingClientRect(),width=WorkspaceChrome.bounds(menu).width;
      const view=window.visualViewport,top=view?.offsetTop||0,height=view?.height||innerHeight;
      const room=Math.max(rect.top-top,top+height-rect.bottom)-14;
      const scale=width/menu.offsetWidth||1;
      menu.style.maxBlockSize=Math.max(Math.min(180,height-16),room)/scale+"px";
      UIPreferences.placeOverlay(menu,{left:rect.right-width,top:rect.top,bottom:rect.bottom});
    };
    const layout=dialog?new ResizeObserver(place):null;
    const update=values=>{
      const focused=list.contains(document.activeElement)?document.activeElement.value:null;
      if(values.length&&labels.size===values.length&&values.every(([v,name])=>labels.get(v)===name)&&list.childElementCount===values.length){
        search.hidden=values.length<8;find();sync();place();return;
      }
      labels.clear();
      const choices=values.map(([v,name])=>{
        labels.set(v,name);
        const item=this.el("label"),input=this.el("input");
        input.type="checkbox";input.value=v;
        input.onchange=()=>{
          if(input.checked)owner[key]=[...selected(),v];
          else owner[key]=selected().filter(x=>x!==v);
          sync();change();
        };
        item.append(input,this.el("bdi",name));return item;
      });
      list.replaceChildren(...choices);
      search.hidden=values.length<8;
      if(search.hidden)search.value="";
      find();sync();place();
      if(focused!==null)(options().find(el=>el.value===focused)||options()[0]||button).focus({preventScroll:true});
    };
    const close=()=>{menu.hidePopover();button.focus({preventScroll:true});};
    clearBtn.onclick=()=>{clear();change();close();};
    let opened=0;
    const populate=async token=>{
      search.hidden=true;list.hidden=true;empty.hidden=false;empty.textContent="جارٍ تحميل الأسماء…";
      try{
        const values=await load();
        if(token!==opened)return;
        list.hidden=false;update(values);
        if(document.activeElement===button)(search.hidden?options()[0]:search)?.focus({preventScroll:true});
      }catch(error){
        if(token!==opened||error.name==="AbortError")return;
        empty.textContent="تعذّر تحميل الأسماء. أعد فتح القائمة للمحاولة.";
      }
    };
    menu.onbeforetoggle=e=>{
      const open=e.newState==="open";
      opened++;
      button.setAttribute("aria-expanded",String(open));
      if(open){search.value="";if(load)populate(opened);else find();}
      if(open)layout?.observe(dialog);else layout?.disconnect();
      for(const host of [window,window.visualViewport,dialog?box.closest(".report-fields"):this.content]){
        if(open){host?.addEventListener("resize",place);host?.addEventListener("scroll",place);}
        else{host?.removeEventListener("resize",place);host?.removeEventListener("scroll",place);}
      }
    };
    menu.ontoggle=()=>{
      if(!menu.matches(":popover-open"))return;
      place();
      if(list.hidden)return;
      const first=options().find(el=>el.checked)||options()[0];
      (search.hidden?first:search)?.focus({preventScroll:true});
      if(search.hidden)first?.scrollIntoView({block:"nearest"});
    };
    menu.onkeydown=e=>{
      if(e.key==="Escape"){e.preventDefault();e.stopPropagation();close();return;}
      if(e.key==="Enter"&&e.target===search){e.preventDefault();options()[0]?.focus();return;}
      if(e.key==="Enter"&&list.contains(e.target)){e.preventDefault();e.target.click();return;}
      if(!["ArrowDown","ArrowUp","Home","End"].includes(e.key)||e.target===search&&["Home","End"].includes(e.key))return;
      e.preventDefault();
      const inputs=options(),index=inputs.indexOf(e.target);
      const next=e.key==="Home"?0:e.key==="End"?inputs.length-1:e.key==="ArrowDown"?index+1:index-1;
      inputs[Math.max(0,Math.min(inputs.length-1,next))]?.focus();
    };
    box.onfocusout=e=>{
      if(e.relatedTarget&&!box.contains(e.relatedTarget)&&menu.matches(":popover-open"))menu.hidePopover();
    };
    update(items);
    return {box,menu,label,clear,update,entries:()=>selected().map(value=>[value,labels.get(value)||value])};
  },
  selectedBranches:[],
  // The API accepts one branch. Intersect multiple choices with the authorized, paged register.
  get registerBranch(){return this.selectedBranches.length===1?this.selectedBranches[0]:"";},
  get canViewDashboard(){return !Cloud.restricted&&this.registerBranches("home").length>0;},
  registerBranches(tab,collection=tab==="archive"?this.filterState("archive").collection:null){
    if(Cloud.formsReady&&tab==="archive"&&collection==="banks")return Cloud.bankBranches;
    const names=new Set();
    for(const c of Cloud.brands)for(const b of c.branches){
      if(tab==="home"&&c.role!=="administrator"&&c.branchRoles?.[b.id]!=="branch_manager")continue;
      if((tab==="archive"||tab==="home")&&!Cloud.canBrowseArchive(c.id,b.name))continue;
      names.add(b.name);
    }
    return [...names].sort((a,b)=>a.localeCompare(b,"ar"));
  },
  get ownSalesForms(){return Cloud.restricted&&Cloud.company?.department==="sales"&&!Cloud.duties().includes("finance");},
  filters(state,reload,paint,tab,salesReport,contractArchive){
    const ownership=tab==="archive"&&state.collection==="ownership";
    const letters=tab==="archive"&&state.collection==="letters";
    const settlements=tab==="archive"&&state.collection==="settlements";
    const tools=this.el("div");tools.className="forms-actions";
    const search=this.el("input");search.type="search";search.placeholder=tab==="archive"&&state.collection==="banks"?"بحث بالزبون أو الهاتف أو الشاصي أو العدد":"بحث بالاسم أو الشاصي أو الرقم";search.ariaLabel="بحث";search.value=state.query;search.oninput=()=>{state.query=search.value;paint();};
    const options=this.el("div");options.className="register-filters";options.id="registerFilters";
    options.setAttribute("role","group");options.ariaLabel="خيارات التصفية";
    const toggle=this.el("button"),badge=this.el("span");
    toggle.type="button";toggle.className="register-filter-toggle";toggle.ariaLabel="فلترة";
    toggle.setAttribute("aria-controls",options.id);badge.className="filter-count";
    toggle.append(this.filterIcon("filter"),this.el("span","فلترة"),badge);
    const summary=this.el("div"),results=this.el("span"),tags=this.el("div"),reset=this.el("button");
    summary.className="filter-summary";results.setAttribute("role","status");results.setAttribute("aria-atomic","true");
    reset.type="button";reset.className="filter-reset";reset.disabled=true;
    reset.ariaLabel=reset.title="مسح الكل";reset.append(this.filterIcon("reset"),this.el("span",reset.title));
    tags.className="filter-tags";summary.append(results,tags);
    const expand=open=>{
      state.filtersOpen=open;options.hidden=!open;dates.month.hidden=false;
      toggle.setAttribute("aria-expanded",String(open));
      if(!open)dates.close();
      summary.hidden=!open&&badge.hidden;
    };
    toggle.onclick=()=>expand(options.hidden);
    options.onkeydown=e=>{
      // During a rapid reopen, focus may still be on the trigger. Escape belongs
      // to the uppermost popover until the native light-dismiss has completed.
      if(e.key==="Escape"&&!e.defaultPrevented&&!options.querySelector(":popover-open")){
        e.preventDefault();expand(false);toggle.focus();
      }
    };
    const refresh=async selector=>{
      try{
        await Activity.run(reload);
        if(document.activeElement===document.body&&this.currentTab===tab){
          const target=this.panel.querySelector(selector);
          (target?.offsetWidth?target:this.panel.querySelector(".register-filter-toggle"))?.focus({preventScroll:true});
        }
      }catch(error){this.status.textContent=error.message;}
    };
    const defaultPeriod=this.defaultRegisterPeriod(tab);
    const dates=this.registerPeriod(state,options,expand,refresh);
    const fields=this.el("div"),controls=new Map();
    fields.className="filter-fields";options.append(fields);
    const published=tab==="forms"&&this.formTab==="published";
    const selectFilter=(key,label,items=[],all="الكل")=>{
      const control=this.registerChoices(key,label,all,items,state,paint);
      controls.set(key,control);
      if(key==="nomBank")control.box.classList.add("register-bank");
      else if(published&&key==="seller"){
        control.box.classList.add("published-seller");
      }else{
        const heading=this.el("span",label);heading.className="filter-heading";
        control.box.prepend(heading);fields.append(control.box);
      }
      return control;
    };
    const segment=(key,label,items)=>{
      const box=this.el("fieldset"),choices=this.el("div");
      box.append(this.el("legend",label),choices);fields.append(box);
      for(const [value,text] of [["","الكل"],...items]){
        const option=this.el("label"),radio=this.el("input");
        radio.type="radio";radio.name="register-"+key;radio.value=value;
        radio.checked=value===(state[key]||"");
        radio.onchange=()=>{state[key]=value;moveIndicator();paint();};
        const caption=this.el("span",text);
        if(value)caption.prepend(this.filterIcon("check"));
        option.append(radio,caption);choices.append(option);
      }
      const moveIndicator=WorkspaceChrome.segment(choices);
      controls.set(key,{label,entries:()=>items.filter(([value])=>value===state[key]),
        clear:()=>{state[key]="";choices.querySelector("input").checked=true;moveIndicator();}});
    };
    const banks=tab==="archive"&&state.collection==="banks";
    const nomBank=banks?selectFilter("nomBank","المصرف",[],"كل المصارف"):null;
    if(banks){
      state.company=[];
      selectFilter("nomState","الحالة",BankTerms.statuses.map(s=>[s,s]),"كل الحالات");
      segment("delivery","التسليم",[["yes","مسلّم"],["no","غير مسلّم"]]);
    }else state.delivery="";
    const seller=banks||settlements||tab==="forms"&&this.ownSalesForms?null:selectFilter("seller","البائع",[],"كل البائعين");
    if(!seller)state.seller=[];
    const publisher=settlements?selectFilter("publisher","المنظّم",[],"كل المنظّمين"):
      contractArchive?selectFilter("publisher","كاتب العقد",[],"كل الكتّاب"):null;
    const branch=salesReport?selectFilter("formBranch","الفرع",[],"كل الفروع"):null;
    const updateChoices=(control,values,key,loading,pinned)=>{
      if(!loading&&tab==="forms"&&!salesReport)state[key]=state[key].filter(v=>v===pinned?.[0]||values.has(v));
      for(const value of state[key])if(value!==pinned?.[0]&&!values.has(value))values.set(value,value);
      const items=[...values].sort((a,b)=>a[1].localeCompare(b[1],"ar")||a[0].localeCompare(b[0]));
      if(pinned)items.unshift(pinned);
      control.update(items);
    };
    if(!banks)selectFilter("company","الشركة",Cloud.archiveBrands.map((c,_,brands)=>[c.id,BranchBrands.choice(c,brands)]));
    const letterType=letters?selectFilter("kind","نوع المستند",[],"كل أنواع الكتب"):null;
    if(tab!=="archive"||contractArchive)selectFilter("kind","نوع المستند",[...Object.entries(this.types),...(tab==="drafts"?[["letter","كتاب"]]:[])]);
    const updateFilters=(rows,loading)=>{
      if(letterType){
        // Use the template ID across renamed editions and numeric/string legacy IDs.
        const catalog=new Map(BookModels.types().map(t=>[String(t.id),t.name]));
        const types=new Map(),names=new Set(),duplicates=new Set();
        for(const {entry} of rows){
          const id=String(entry.data.standaloneBook);
          if(types.has(id))continue;
          const name=catalog.get(id)||entry.data.bookTitle||"كتاب "+id;
          if(names.has(name))duplicates.add(name);
          names.add(name);types.set(id,name);
        }
        for(const [id,name] of types)if(duplicates.has(name))types.set(id,name+" ("+id+")");
        for(const id of state.kind)if(!types.has(id))types.set(id,catalog.get(id)||"كتاب "+id);
        updateChoices(letterType,types,"kind",loading);
      }
      if(nomBank)updateChoices(nomBank,new Map(rows.map(r=>r.entry?.data.bookValues?.nomBank).filter(Boolean).map(name=>[name,name])),"nomBank",loading);
      if(seller){
        const sellers=new Map();
        for(const r of rows){
          if(salesReport&&r.seller_login)sellers.set(r.seller_login,(r.seller||r.seller_login)+" ("+r.seller_login+")");
          else if(r.seller?.trim())sellers.set(r.seller,r.seller);
        }
        // Keep the option available even if all unassigned sales are on later pages.
        const shortcut=published&&Cloud.duties().includes("sales")?[this.ownSeller,"فورماتي"]:
          contractArchive&&[this.unassignedSeller,"غير محدد"];
        updateChoices(seller,sellers,"seller",loading,shortcut);
      }
      if(branch)updateChoices(branch,new Map(rows.filter(r=>r.branch).map(r=>[r.branch,r.branch])),"formBranch",loading);
      if(publisher){
        const names=new Map();
        for(const {organizer} of rows)if(organizer)names.set(organizer,organizer);
        updateChoices(publisher,names,"publisher",loading);
      }
    };
    if(ownership)segment("transferApproval","الاعتماد",[["yes","معتمد"],["no","غير معتمد"]]);
    if(!this.managesBranches)state.approval=state.approval.filter(v=>v!=="attention");
    if(published)selectFilter("approval","الاعتماد",[
      ["yes","معتمدة"],["no","بانتظار الاعتماد"],["rejected","مرفوضة"],
      ...(this.managesBranches?[["attention","تحتاج متابعتي"]]:[]),
    ]);
    else if(tab!=="forms"){
      if(tab!=="archive"||contractArchive)
        segment("balance","الرصيد",[["paid","واصل كامل"],["due","متبقي"]]);
      if(tab==="archive")segment("signed","النسخة الموقعة",[["yes","مرفوعة"],["no","غير مرفوعة"]]);
    }
    search.setAttribute("aria-keyshortcuts","/");
    const shortcut=this.el("kbd","/");shortcut.setAttribute("aria-hidden","true");
    const box=this.el("label");box.className="register-search";box.innerHTML=Archive.icon("search");box.append(search,shortcut);
    tools.append(box);
    const allowed=this.registerBranches(tab);
    if(!salesReport&&(this.managesBranches||allowed.length>1)&&(!Cloud.restricted||tab==="forms")){
      const changeBranch=()=>{
        delete state.desk;
        state.shown=25;this.selected.clear();this.status.textContent="";
        this.registerView.update([],true);
        this.open(tab,false,true).catch(error=>this.status.textContent=error.message);
      };
      const control=this.registerChoices("selectedBranches","سجل الفرع","جميع الفروع",allowed.map(b=>[b,b]),this,changeBranch);
      control.box.classList.add("register-branch");
      controls.set("selectedBranches",control);tools.append(control.box);
    }
    if(nomBank)tools.append(nomBank.box);
    if(published&&seller)tools.append(seller.box);
    tools.append(toggle,dates.month,reset);expand(!!state.filtersOpen);
    if(tab!=="drafts"&&!Cloud.agent)this.attachReport(salesReport);
    const remove=(key,value)=>{
      const clear=k=>key==="all"||key===k;
      const reloadPeriod=clear("period")&&state.period!==defaultPeriod;
      const reloadBranch=clear("selectedBranches")&&controls.has("selectedBranches")&&this.selectedBranches.length;
      dates.close();
      if(clear("query"))state.query=search.value="";
      if(clear("desk")||clear("period")||clear("selectedBranches"))delete state.desk;
      if(reloadPeriod){state.period=defaultPeriod;state.custom=state.from=state.to="";}
      for(const [k,control] of controls)if(clear(k))control.clear(value);
      state.shown=25;
      if(reloadPeriod||reloadBranch)refresh(".register-filter-toggle");
      else{
        paint();
        (tags.querySelector("button")||toggle).focus({preventScroll:true});
      }
    };
    reset.onclick=()=>remove("all");
    let signature;
    const syncFilters=(count,loading,more)=>{
      const active=[];
      if(state.desk)active.push(["desk","الرئيسية · "+state.desk.title]);
      if(state.period!==defaultPeriod)active.push(["period",dates.label]);
      if(state.query.trim())active.push(["query","بحث · "+state.query.trim()]);
      for(const [key,control] of controls)for(const [value,text] of control.entries())
        active.push([key,control.label+" · "+text,value]);
      const scope=state.period==="default"?" هذا الشهر":"";
      const message=loading?"جارٍ تحميل النتائج…":(more?"المعروض":"النتائج")+scope+" "+count;
      if(results.textContent!==message)results.textContent=message;
      const next=JSON.stringify(active);
      if(signature===next)return;
      signature=next;
      summary.hidden=options.hidden&&!active.length;
      badge.hidden=tags.hidden=!active.length;
      reset.disabled=!active.length;
      badge.textContent=String(active.length);
      toggle.setAttribute("aria-description",active.length?"عدد الفلاتر النشطة "+active.length:"لا توجد فلاتر نشطة");
      tags.replaceChildren();
      for(const [key,label,value] of active){
        const chip=this.el("button");chip.type="button";chip.title=label;
        chip.ariaLabel="إزالة "+label;chip.append(this.el("bdi",label),this.filterIcon("close"));
        chip.onclick=()=>remove(key,value);tags.append(chip);
      }
    };
    return {tools,options,summary,updateFilters,syncFilters,letterMenu:letterType?.menu};
  },
  rowMenu(subject,items){
    const trigger=this.el("button");
    trigger.type="button";trigger.className="form-print row-more";
    Archive.labelButton(trigger,"more","إجراءات "+(subject||"المستند"));
    trigger.setAttribute("aria-expanded","false");
    trigger.onclick=()=>{
      const wasOpen=trigger.getAttribute("aria-expanded")==="true";
      this.closeRowMenu?.();
      if(wasOpen)return;
      const menu=this.el("div"),events=new AbortController(),options={signal:events.signal};
      menu.className="register-action-list";menu.id="registerRowActions";menu.dir="rtl";
      menu.setAttribute("role","group");menu.ariaLabel=trigger.ariaLabel;
      const close=(restore=false)=>{
        events.abort();menu.removeAttribute("id");WorkspaceChrome.dismiss(menu);trigger.setAttribute("aria-expanded","false");
        trigger.removeAttribute("aria-controls");this.closeRowMenu=null;
        if(restore&&trigger.isConnected)trigger.focus({preventScroll:true});
      };
      this.closeRowMenu=close;
      for(const [key,title,fn] of items){
        const item=this.button(title,()=>{close(true);return fn();});
        item.insertAdjacentHTML("afterbegin",Archive.icon(key));menu.append(item);
      }
      if(menu.showPopover)menu.setAttribute("popover","auto");
      trigger.after(menu);menu.showPopover?.();
      const anchor=trigger.getBoundingClientRect(),size=WorkspaceChrome.bounds(menu);
      UIPreferences.placeOverlay(menu,{left:anchor.right-size.width,top:anchor.top,bottom:anchor.bottom});
      trigger.setAttribute("aria-expanded","true");trigger.setAttribute("aria-controls",menu.id);
      menu.firstElementChild.focus({preventScroll:true});
      menu.addEventListener("toggle",e=>{if(e.newState==="closed")close();},options);
      menu.addEventListener("keydown",e=>{
        if(e.key==="Escape"){e.preventDefault();close(true);return;}
        const buttons=[...menu.children],at=buttons.indexOf(document.activeElement);
        if(e.key==="ArrowDown"||e.key==="ArrowUp"){
          e.preventDefault();buttons[(at+buttons.length+(e.key==="ArrowDown"?1:-1))%buttons.length].focus();
        }
      },options);
      const outside=e=>{if(!menu.contains(e.target)&&!trigger.contains(e.target))close();};
      document.addEventListener("pointerdown",outside,{...options,capture:true});
      document.addEventListener("focusin",outside,options);
      window.addEventListener("resize",()=>close(),options);
      document.addEventListener("scroll",e=>{
        if(menu.contains(e.target))return;
        // A queued scroll that brought this row into view can arrive after the click.
        const now=trigger.getBoundingClientRect();
        if(!trigger.isConnected||Math.abs(now.top-anchor.top)>1||Math.abs(now.left-anchor.left)>1)close();
      },{...options,capture:true,passive:true});
    };
    return trigger;
  },
  exportSalesStatement(rows,state){
    if(!Cloud.hr||this.currentTab!=="forms")return;
    if(!rows.length)return Feedback.notice("لا توجد استمارات منشورة تطابق الفلاتر المحددة.");
    const brands=new Map(Cloud.brands.map(c=>[c.id,c.name]));
    const ordered=[...rows].sort((a,b)=>(a.seller||"").localeCompare(b.seller||"","ar")||Date.parse(a.published)-Date.parse(b.published)||a.id.localeCompare(b.id));
    const detail=ordered.map(r=>[r.seller||"غير محدد",r.seller_login||"",this.time(r.published),r.branch,brands.get(r.printCompanyId||r.company)||r.company,
      r.buyer,this.types[r.kind]||r.kind||"",r.car||"",r.vin||"",String(r.total??"").trim()?amount(r.total):"",
      r.rejected_at?"مرفوضة":r.approved?"معتمدة":"بانتظار الاعتماد",
      (r.rejected_at?r.rejected_by_name:r.approved_by)||"",
      r.rejected_at||r.approved?this.time(r.rejected_at||r.approved):"",
      (r.rejected_at?r.rejection_note:r.approval_note)||""]);
    const period=this.periodValue(state)||[state.from,state.to].filter(Boolean).join(" - ");
    ExcelExport.write([["البائع","حساب البائع","تاريخ النشر (بغداد)","الفرع","الشركة","الزبون","نوع العقد","المركبة","الشاصي","السعر (د.ع)","الاعتماد","اسم المراجع","تاريخ القرار (بغداد)","ملاحظة الاعتماد أو سبب الرفض"],...detail],
      ["كشف المبيعات",period].filter(Boolean).join(" ")+".xlsx",
      {widths:[24,19,25,16,24,30,18,26,24,20,21,24,25,50],moneyColumn:9});
  },
  clearReport(){this.utilities?.querySelector("#exportExcel")?.remove();},
  attachReport(salesReport){
    this.clearReport();
    const menu=this.utilities.querySelector(".workspace-menu"),item=this.el("button");
    item.type="button";item.id="exportExcel";item.innerHTML=Archive.icon("download");
    item.append(this.el("span",salesReport?"تنزيل كشف المبيعات (Excel)":"سحب كشف"));
    item.onclick=()=>{menu.open=false;return salesReport?salesReport():this.exportArchive();};
    menu.querySelector("div").prepend(item);
  },
  // Reuse the authorized register summaries. Only fetch the chosen collections,
  // without loading drafts, attachments, or the full data for each document.
  async reportRows(scopes,branches,from,to,signal,stats=false){
    const rows=[],dates=this.registerDates({period:"range",from,to});
    const add=row=>{
      const time=new Date(row.when).getTime();
      if(!Number.isFinite(time)||branches.length&&!branches.includes(row.branch))return;
      if(dates.from&&time<Date.parse(dates.from)||dates.until&&time>=Date.parse(dates.until))return;
      rows.push(row);
    };
    const documentRow=entry=>{
      const v=entry.data,scope=BookModels.archiveCollection(v),book=scope!=="contracts";
      const balance=book||stats?null:Archive.balances(v);
      return {...v,scope,settlementAmount:scope==="settlements"?amount(v.total):null,
        bank:BankTerms.is(v)?[v.bookValues?.nomBank,v.bookValues?.nomBranch,BankTerms.terms(v).price,BankTerms.terms(v).margin,BankTerms.terms(v).finance,entry.bankUpdate?.status||BankTerms.statuses[0]]:null,
        kind:book?"":v.contractType,title:book?v.bookTitle||"كتاب":this.types[v.contractType]||"عقد",
        buyer:ContractFiles.customer(v),number:v.number,vin:v.vin,car:v.car,branch:v.numberBranch,
        company:printedCompany(v),when:entry.updatedAt,seller:v.formSellerName||entry.seller,sellerId:v.formSellerId,
        publisher:entry.organizer||v.organizer||entry.publisher||(scope==="settlements"?entry.seller:null),total:book?null:amount(v.total),
        followNote:entry.bankUpdate?.note,followAuthor:entry.bankUpdate?.author,followWhen:entry.bankUpdate?.stamp,
        paid:balance?.paid,remaining:balance?.remaining,signed:!!(entry.cloudSigned||Archive.signed(entry))};
    };
    const addTransfer=r=>add({...r.transferData,...Object.fromEntries((r.ownership.fields||[]).map(f=>[f.key,f.value])),
      transferId:r.id,scanned:!!r.ownership.last_scan,lastReader:r.ownership.last_scan?.actor,lastRead:r.ownership.last_scan?.at,scope:"ownership",title:r.title||"نقل ملكية",number:r.number,car:r.car,
      buyer:r.buyer,vin:r.vin,company:r.ownership.printCompanyId||r.company,branch:r.branch,
      seller:r.seller,publisher:r.organizer,when:r.when,approved:r.approved,signed:this.registerSigned(r)});
    if(scopes.some(key=>!["forms","agencies"].includes(key))){
      if(Cloud.documentPages){
        for(const collection of ["contracts","letters","settlements","banks"]){
          if(!scopes.includes(collection))continue;
          const figures=!!stats&&collection==="contracts";
          const filters={mode:"archive",collection,size:figures?500:250,bulk:true,report:!stats,
            overview:!!stats||undefined,dashboard:stats==="dashboard"||undefined,branches,...dates,
            ...(figures?{figures:true,brandNames:BakheetDesk.brandNames()}:{})};
          const docs=await this.collectPages(async cursor=>{
            const page=await Cloud.documentPage(filters,cursor,signal);
            // Older servers still return the regular archive summary.
            if(!figures||!page.figures)return page;
            const rows=[];
            for(const {branch,kind,category,sellerId,seller,items} of page.figures){
              if(branches.length&&!branches.includes(branch))continue;
              for(const [recordId,total,paid,signed,review] of items)
                rows.push({scope:"contracts",branch,kind,category,sellerId,seller,recordId,total:total??NaN,paid,
                  signed:!!signed,review:!!review,title:this.types[kind]||"عقد"});
            }
            return {rows,next:page.next};
          },signal,r=>r.recordId??r.record);
          for(const doc of docs){
            if(figures&&doc.category)rows.push(doc);
            else if(stats&&collection==="banks")add({scope:"banks",recordId:doc.record,branch:doc.branch,when:doc.changed,
              bankName:doc.data.bookValues?.nomBank,bankStatus:doc.bankUpdate?.status});
            else {
              const row=documentRow(Cloud.documentEntry(doc,true));
              if(row.scope===collection)add(row);
            }
          }
        }
        if(stats&&scopes.includes("ownership")){
          const transfers=await this.collectPages(cursor=>this.ownershipBatch(cursor,signal,dates,undefined,
            branches.length===1?branches[0]:"",500,branches,false,true),signal);
          for(const r of transfers)add({scope:"ownership",transferId:r.id,branch:r.branch,when:r.issued_at,
            scanned:r.scanned??!!r.last_scan});
        }else if(scopes.includes("ownership")){
          const transfers=await this.collectPages(cursor=>this.ownershipPage(cursor,signal,dates,100,branches,true),signal);
          for(const row of transfers)addTransfer(row);
        }
      }else{
        const library=Cloud.formsReady?await Cloud.archive(signal,false):Services.library;
        const printed=library.entries.filter(e=>e.kind==="printed");
        const linked=new Map(printed.map(e=>[e.data.recordId,e])),included=new Set();
        if(Cloud.formsReady&&scopes.includes("ownership")){
          const transfers=await this.collectPages(cursor=>this.ownershipBatch(cursor,signal,dates,undefined,branches.length===1?branches[0]:""),signal);
          for(const item of transfers){
            included.add(item.record);
            addTransfer(this.ownershipRow(item,linked.get(item.record)));
          }
        }
        for(const entry of printed){
          const row=documentRow(entry);
          if(scopes.includes(row.scope)&&!(row.scope==="ownership"&&included.has(entry.data.recordId)))add(row);
        }
      }
    }
    if(scopes.includes("agencies")&&AgencyRegister.allowed()){
      const result=await AgencyRegister.records(AgencyRegister.registry(),signal);
      const batches=new Map(result.batches.map(b=>[b.id,b]));
      for(const item of result.items){
        const batch=batches.get(item.batch);
        add({...item,scope:"agencies",title:"وكالة",buyer:item.name,when:item.created,number:batch?.number,
          requestYear:batch?.year,requestDate:batch?.date,received:item.received?"نعم":"لا",
          completed:item.completed?"منجزة":"غير منجزة"});
      }
    }
    if(scopes.includes("forms")&&Cloud.formsReady){
      const month=from&&to&&from.slice(0,7)===to.slice(0,7)?from.slice(0,7):undefined;
      const forms=await this.collectPages(async cursor=>{
        const batch=await Cloud.request("forms_list",{scope:"active",month,report:true,...cursor},true,signal),last=batch.at(-1);
        return {rows:batch,next:batch.length===100?{before:last.changed,cursor:last.id}:null};
      },signal);
      for(const r of forms)if(r.published&&!r.removed_at&&!r.history_only)add({
        ...r.report,formId:r.id,paid:r.report?.[r.kind==="cash"?"cashReceived":"deposit"]||r.report?.deposit,scope:"forms",kind:r.kind,title:"استمارة · "+(this.types[r.kind]||""),buyer:r.buyer,vin:r.vin,car:r.car,
        company:r.printCompanyId||r.company,branch:r.branch,seller:r.seller_name??r.author_name,
        publisher:r.organizer_name||r.organizer||r.author_name,when:r.listed_on||r.published,total:amount(r.total),
        approved:!!r.approved,rejected:!!r.rejected_at
      });
    }
    return rows;
  },
  reportMatches(r,f){
    const matches=(key,value)=>!f[key]?.length||f[key].includes(value);
    if(!matches("company",r.company)||!matches("seller",r.seller)||!matches("publisher",r.publisher)||!matches("kind",r.kind))return false;
    if(f.balance.length&&(r.remaining==null||!matches("balance",r.remaining>0?"due":"paid")))return false;
    if(f.signed.length&&(r.signed==null||!matches("signed",r.signed?"yes":"no")))return false;
    if(f.approval.length){
      const state=r.rejected?"rejected":r.approved?"yes":r.scope==="forms"?"pending":"no";
      if(r.approved==null||!matches("approval",state))return false;
    }
    if(f.min!==""&&(r.total==null||r.total<amount(f.min))||f.max!==""&&(r.total==null||r.total>amount(f.max)))return false;
    if(f.nomBank?.length&&!matches("nomBank",r.bank?.[0]))return false;
    if(f.query&&r.scope==="agencies"&&[r.branchLabel,r.companyName].some(v=>searchKey(v).includes(f.query)))return true;
    return !f.query||[r.buyer,r.vin,r.number,r.car,r.plate,r.buyerPhone,r.bank?.[0],r.bank?.[1],r.followNote,r.memo].some(v=>searchKey(v).includes(f.query));
  },
  reportColumns(active,brands){
    const labels=new Map(brands.map(c=>[c.id,c.name]));
    const sale=active.includes("contracts")||active.includes("forms");
    const fields=[
      ["title","المستند"],["number","العدد"],["when","التاريخ والوقت",r=>this.time(r.when)],
      ["branch","الفرع",r=>r.scope==="agencies"?AgencyRegister.branchName(r):r.branch],["company","الشركة",r=>labels.get(r.company)||r.companyName||r.company],
      ["buyer","الزبون"],["car","المركبة"],["vin","الشاصي"],["seller","البائع"],
      ["total","السعر"],["remaining","المتبقي"],
      ["signed","النسخة الموقعة",r=>r.signed==null?"":r.signed?"نعم":"لا"],
      ["approved","الاعتماد",r=>r.approved==null?"":r.rejected?"مرفوضة":r.approved?"معتمد":r.scope==="forms"?"بانتظار الاعتماد":"غير معتمد"],
      ["publisher","المنظّم"]
    ];
    if(active.includes("settlements"))fields.push(["settlementAmount","مبلغ التسوية (د.ع)"]);
    if(active.includes("banks")){
      ["المصرف","فرع المصرف","سعر المصرف","الهامش","التمويل","حالة الترشيح"].forEach((title,i)=>fields.push(["bank"+i,title,r=>r.bank?.[i]]));
      fields.push(["followNote","آخر ملاحظة للمصرف"],["followAuthor","كاتب المتابعة"],["followWhen","آخر متابعة",r=>r.followWhen?this.time(r.followWhen):""]);
    }
    fields.push(["plate","اللوحة"],["model","الموديل"],["color","اللون"]);
    if(active.some(s=>s!=="agencies"))fields.push(["buyerPhone","رقم الهاتف"],["buyerId","رقم الهوية"],["buyerAddress","العنوان"],
      ["district","المحلة"],["street","الزقاق"],["house","الدار"],["mileage","العداد"],["notes","الملاحظات"]);
    if(sale)fields.push(["contractDate","تاريخ العقد"],["paid","الواصل"],["formFees","الرسوم"],["count","عدد الأقساط"],
      ["payment","قيمة القسط"],["firstDate","أول قسط"],["guarantor","الكفيل"],["guarantorPhone","هاتف الكفيل"],
      ["warrantyYears","سنوات الضمان"],["oldCar","المركبة القديمة"],["oldVin","شاصي المركبة القديمة"],["oldPlate","لوحتها"],["oldModel","موديلها"],["oldColor","لونها"]);
    if(active.includes("ownership"))fields.push(["externalBuyer","المشتري السابق أو التاجر"],["lastReader","آخر قارئ"],["lastRead","وقت آخر مسح",r=>r.lastRead?this.time(r.lastRead):""]);
    if(active.includes("agencies"))fields.push(["requestYear","سنة الطلب"],["requestDate","تاريخ طلب الوكالات"],["received","محددة للطلب"],["completed","إنجاز الوكالة"],["memo","ملاحظة الوكالة"]);
    return fields.filter(([key])=>{
      if(key==="total"||key==="remaining")return sale;
      if(key==="approved")return active.includes("ownership")||active.includes("forms");
      if(key==="signed")return active.some(s=>s!=="agencies"&&s!=="forms");
      if(key==="seller")return sale||active.includes("ownership");
      if(key==="publisher")return active.some(s=>s!=="agencies");
      if(key==="number")return active.some(s=>s!=="forms");
      return true;
    });
  },
  exportArchive(){
    if(Cloud.agent||document.querySelector(".report-picker[open]"))return;
    const dialog=this.el("dialog"),form=this.el("form"),fields=this.el("div"),footer=this.el("footer"),status=this.el("output");
    dialog.className="report-picker";dialog.dir="rtl";dialog.ariaLabel="تصدير كشف";status.setAttribute("role","status");
    const online=Cloud.formsReady,brands=online?Cloud.archiveBrands:cfg.companies;
    const catalogs=[];
    if(!online||!Cloud.restricted&&Cloud.canBrowseArchive())
      catalogs.push(["contracts","العقود"],["letters","الكتب"],["settlements","التسويات"],["ownership","نقل الملكية"],["banks","المصارف"]);
    if(online)catalogs.push(["forms","الاستمارات المنشورة"]);
    if(online&&AgencyRegister.allowed()){
      const title=AgencyRegister.registries().find(([id])=>id===AgencyRegister.registry())?.[1];
      catalogs.push(["agencies",AgencyRegister.registries().length>1?"الوكالات · "+title:"الوكالات"]);
    }
    const branchNames=online?this.registerBranches("forms"):[...new Set(Services.library.entries
      .filter(e=>e.kind==="printed").map(e=>e.data.numberBranch).filter(Boolean))].sort((a,b)=>a.localeCompare(b,"ar"));
    const archiveBranches=online?this.registerBranches("archive","contracts"):branchNames;
    const state={},controls={},inputs={};
    fields.className="report-fields";
    let group;
    const row=()=>{group=this.el("section");fields.append(group);};
    const scopes=()=>state.scope?.length?state.scope:catalogs.map(([key])=>key);
    const field=(key,title,type)=>{
      const box=this.el(type==="date"?"div":"label",title),input=this.el("input");
      input.type=type;input.ariaLabel=title;
      if(type==="number"){input.min="0";input.inputMode="numeric";}
      box.className="report-field report-"+key;box.append(input);group.append(box);inputs[key]=input;
      return input;
    };
    // Option lists and the spreadsheet share a single, dialog-local snapshot.
    // Opening the dialog alone never fetches the archive.
    let source;
    const records=()=>{
      const scope=scopes(),branches=state.branch,from=inputs.from.value,to=inputs.to.value;
      const key=JSON.stringify([scope,branches,from,to]);
      if(source?.key!==key){
        source?.controller.abort();
        const controller=new AbortController();
        source={key,controller,promise:this.reportRows(scope,branches,from,to,controller.signal).catch(error=>{
          if(source?.controller===controller)source=null;
          throw error;
        })};
      }
      return source.promise;
    };
    const names=key=>async()=>{
      const unique=new Set((await records()).map(row=>row[key]).filter(Boolean));
      for(const value of state[key])unique.add(value);
      return [...unique].sort((a,b)=>a.localeCompare(b,"ar")).map(name=>[name,name]);
    };
    const multi=(key,title,all,items=[],load)=>{
      state[key]=[];
      const control=this.registerChoices(key,title,all,items,state,changed,{dialog,load});
      const heading=this.el("span",title);heading.className="filter-heading";
      control.box.prepend(heading);group.append(control.box);controls[key]=control;
    };
    const syncReset=()=>{
      reset.disabled=fields.inert||!(Object.values(state).some(values=>values.length)||
        Object.values(inputs).some(input=>input.value.trim())||fields.querySelector(".filter-date-clear:enabled"));
    };
    const changed=()=>{
      status.textContent="";
      const active=scopes(),contracts=active.includes("contracts"),forms=active.includes("forms"),transfer=active.includes("ownership");
      const agencyNames=online&&active.includes("agencies")&&AgencyRegister.scope===Cloud.accessScope()+":"+AgencyRegister.registry()?AgencyRegister.visibleBranches:null;
      const branches=[...new Set(active.flatMap(k=>k==="forms"?branchNames:k==="banks"&&online?Cloud.bankBranches:k==="agencies"&&agencyNames?agencyNames:archiveBranches))].sort((a,b)=>a.localeCompare(b,"ar"));
      const columns=this.reportColumns(active,brands);
      state.columns=state.columns.filter(key=>columns.some(([id])=>id===key));
      controls.columns.update(columns.map(([key,label])=>[key,label]));
      controls.nomBank.box.hidden=!active.includes("banks");
      if(controls.nomBank.box.hidden)controls.nomBank.clear();
      state.branch=state.branch.filter(name=>branches.includes(name));
      controls.branch.update(branches.map(name=>[name,name]));
      const visible={kind:contracts||forms,balance:contracts,signed:active.some(s=>s!=="forms"&&s!=="agencies"),approval:forms||transfer};
      visible.seller=columns.some(([key])=>key==="seller");
      visible.publisher=columns.some(([key])=>key==="publisher");
      for(const [key,show] of Object.entries(visible)){
        const control=controls[key];if(!control)continue;
        control.box.hidden=!show;
        if(!show)control.clear();
      }
      const approvals=[["yes","معتمد"],...(transfer?[["no","غير معتمد"]]:[]),
        ...(forms?[["pending","بانتظار الاعتماد"],["rejected","مرفوضة"]]:[])];
      state.approval=state.approval.filter(key=>approvals.some(([id])=>id===key));
      controls.approval.update(approvals);
      for(const input of [inputs.min,inputs.max]){
        input.parentElement.hidden=!contracts&&!forms;
        if(!contracts&&!forms)input.value="";
      }
      inputs.min.max=inputs.max.value;inputs.max.min=inputs.min.value||"0";
      syncReset();
    };
    const header=this.el("header"),reset=this.el("button");
    reset.type="button";reset.append(this.filterIcon("reset"),this.el("span","مسح الكل"));
    header.append(this.el("h2","تصدير كشف"),reset);
    row();
    const query=field("query","الزبون أو الشاصي أو العدد","search");
    query.placeholder="بحث بالاسم أو الهاتف أو الشاصي أو اللوحة أو العدد";
    if(catalogs.length>1)multi("scope","السجل","كل الأرشيف",catalogs);
    multi("columns","أعمدة الكشف","جميع الأعمدة");
    row();
    multi("branch","الفرع","جميع الفروع");
    multi("company","الشركة","كل الشركات",brands.map(c=>[c.id,BranchBrands.choice(c,brands)]));
    if(!this.ownSalesForms){
      multi("seller","البائع","كل البائعين",[],names("seller"));
      multi("publisher","المنظّم","كل المنظّمين",[],names("publisher"));
    }
    row();
    field("from","من تاريخ","date");field("to","إلى تاريخ","date");
    field("min","أقل مبلغ","number");field("max","أعلى مبلغ","number");
    row();
    multi("kind","نوع العقد","كل العقود",Object.entries(this.types));
    multi("balance","حالة السداد","الكل",[["paid","واصل كامل"],["due","متبقٍ"]]);
    multi("signed","النسخة الموقعة","الكل",[["yes","مرفوعة"],["no","غير مرفوعة"]]);
    multi("approval","الاعتماد","الكل");
    multi("nomBank","المصرف","كل المصارف",[],async()=>{
      const names=new Set((await records()).map(r=>r.bank?.[0]).filter(Boolean));
      return [...names].sort((a,b)=>a.localeCompare(b,"ar")).map(name=>[name,name]);
    });
    const close=this.el("button","رجوع");close.type="button";close.onclick=()=>dialog.close();
    const submit=this.el("button","تنزيل Excel");submit.type="submit";submit.className="primary";
    footer.append(submit,close);form.append(header,fields,status,footer);dialog.append(form);
    document.body.append(dialog);
    const dates=EntryDates.filterRange(inputs.from,inputs.to);
    reset.onclick=()=>{
      for(const control of Object.values(controls))control.clear();
      inputs.query.value=inputs.min.value=inputs.max.value="";dates.reset();changed();
      fields.scrollTop=0;
    };
    inputs.min.oninput=inputs.max.oninput=changed;
    fields.oninput=()=>{status.textContent="";};
    // Date segments stop bubbling until they form a complete date.
    fields.addEventListener("input",()=>queueMicrotask(syncReset),true);
    fields.addEventListener("click",e=>{if(e.target.closest(".filter-date-clear"))syncReset();});
    dialog.onclose=()=>{source?.controller.abort();dialog.remove();};
    changed();dialog.showModal();
    form.onsubmit=async e=>{
      e.preventDefault();if(submit.disabled)return;
      const f={...state,query:searchKey(query.value),min:inputs.min.value,max:inputs.max.value};
      submit.disabled=reset.disabled=fields.inert=true;status.textContent="جارٍ جمع السجلات…";
      const progress=WorkspaceLoading.progress(submit,status.textContent);
      try{
        const rows=(await records()).filter(row=>this.reportMatches(row,f));
        if(!dialog.open)return;
        if(!rows.length){status.textContent="لا توجد سجلات مطابقة لهذه الفلاتر.";return;}
        rows.sort((a,b)=>new Date(b.when)-new Date(a.when));
        const columns=this.reportColumns(scopes(),brands).filter(([key])=>!f.columns.length||f.columns.includes(key));
        ExcelExport.write([columns.map(([,name])=>name),...rows.map(row=>
          columns.map(([key,,get])=>(get?get(row):row[key])??""))]);
        progress.success();
        dialog.close();
      }catch(error){if(dialog.open&&error.name!=="AbortError")status.textContent=error.message;}
      finally{progress.end();submit.disabled=fields.inert=false;syncReset();}
    };
  },
  contractRow(entry){
    const d=entry.data;
    return {id:entry.id,entry,kind:PrintPlan.isBook(d)?"letter":d.contractType,buyer:ContractFiles.customer(d)||d.bookTitle||"مستند",vin:d.vin,car:d.car,total:d.total,branch:d.numberBranch,number:d.number,seller:entry.seller||d.formSellerName,organizer:entry.organizer||d.organizer||entry.publisher||(BookModels.isSettlement(d)?entry.seller:null),when:entry.updatedAt,company:d.companyId};
  },
  registerFilters(tab){
    const state=this.filterState(tab);
    return {mode:tab,collection:state.collection,branch:this.registerBranch||undefined,
      branches:this.selectedBranches.length>1?[...this.selectedBranches]:undefined,...this.registerDates(state)};
  },
  archiveReader(ticket){
    const filters=this.registerFilters("archive");
    if(filters.collection==="ownership"){
      const branches=[...this.selectedBranches];
      return (cursor,size)=>this.ownershipPage(cursor,ticket,filters,size,branches);
    }
    return async(cursor,size)=>{
      const page=await Cloud.documentPage({...filters,size,bulk:size>100||undefined},cursor,ticket);
      return {rows:page.rows.map(row=>this.contractRow(Cloud.documentEntry(row,true))),next:page.next};
    };
  },
  async loadContracts(tab,useLoaded,ticket){
    const drafts=tab==="drafts";
    if(!Cloud.documentPages){
      const library=useLoaded?Services.library:await Cloud.archive(ticket);
      if(ticket!==this.listTicket)return;
      Services.library=library;
      return {rows:library.entries.filter(e=>e.kind===(drafts?"draft":"printed")).map(e=>this.contractRow(e))};
    }
    const filters=this.registerFilters(tab);
    const rows=await this.collectPages(cursor=>Cloud.documentPage({...filters,size:100},cursor,ticket),ticket,row=>row.type+":"+row.record);
    return {rows:rows.map(row=>this.contractRow(Cloud.documentEntry(row,true)))};
  },
  hasRegisterFilter(state){
    return state.desk||searchKey(state.query)||this.selectedBranches.length>1||this.registerChoiceKeys.some(key=>state[key]?.length)||
      state.transferApproval||state.signed||state.balance||state.delivery;
  },
  async pagedArchive(tab,read,ticket){
    const state=this.filterState(tab);
    const limited=()=>state.collection!=="banks"&&state.period==="default"&&!this.hasRegisterFilter(state);
    if(!limited()||state.oldest){
      // Paint the first page promptly. Fetch subsequent summaries in larger batches.
      const rows=await this.collectPages(cursor=>read(cursor,cursor?250:100),ticket,undefined,first=>{
        // Never replace an already populated register with a partial background refresh.
        if(!state.oldest&&ticket===this.listTicket&&!this.content.querySelector(":scope > .forms-register"))
          this.register(tab,first,true);
      });
      return {rows};
    }
    const page={rows:[],next:null};
    await this.archiveFeed(read,ticket,page).ensure();
    return page;
  },
  // The continuation belongs to the current navigation. Only the summary rows
  // and the server cursor travel between visits, never an aborted request.
  archiveFeed(read,ticket,page,slot,at){
    const state=this.filterState("archive"),rows=page.rows;
    const ids=new Set(rows.map(row=>row.id)),seen=new Set();
    if(page.next)seen.add(JSON.stringify(page.next));
    let pending;
    return {
      get more(){return !!page.next;},
      get busy(){return !!pending;},
      ensure:(complete=false)=>{
        if(pending)return pending;
        pending=(async()=>{
          const target=state.shown||25;
          do{
            ticket.throwIfAborted();
            const batch=await read(page.next,complete?250:Math.min(100,Math.max(1,target-rows.length)));
            ticket.throwIfAborted();
            if(batch.next){
              const stamp=JSON.stringify(batch.next);
              if(seen.has(stamp))throw Error("تعذّر إكمال تحميل السجل. أعد المحاولة.");
              seen.add(stamp);
            }
            for(const row of batch.rows)if(!ids.has(row.id)){ids.add(row.id);rows.push(row);}
            page.next=batch.next;
          }while(page.next&&(complete||rows.length<target));
          slot?.put(page,at);
          return rows;
        })().finally(()=>{pending=null;});
        return pending;
      }
    };
  },
  moreButton(action){
    const button=this.button("إظهار المزيد",action);
    button.className="register-more";return button;
  },
  async collectPages(read,signal,keyOf=row=>row.id,firstBatch){
    const rows=[],ids=new Set(),seen=new Set();let cursor=null;
    do{
      signal?.throwIfAborted();
      const page=await read(cursor);
      signal?.throwIfAborted();
      for(const row of page.rows){
        const id=keyOf(row);
        if(!ids.has(id)){ids.add(id);rows.push(row);}
      }
      cursor=page.next;
      if(cursor){
        const key=JSON.stringify(cursor);
        if(seen.has(key))throw Error("تعذّر إكمال تحميل السجل. أعد المحاولة.");
        seen.add(key);
        if(seen.size===1&&firstBatch)firstBatch(rows.slice());
      }
    }while(cursor);
    return rows;
  },
  registerDates(state){
    const period=this.periodValue(state);
    const first=state.period==="range"?state.from:period&&period+"-01";
    const nextDay=state.period==="range"?state.to&&new Date(Date.parse(state.to)+86400000).toISOString().slice(0,10):
      period&&new Date(Date.UTC(+period.slice(0,4),+period.slice(5),1)).toISOString().slice(0,10);
    return {from:first?first+"T00:00:00+03:00":undefined,until:nextDay?nextDay+"T00:00:00+03:00":undefined};
  },
  async openRegisterDocument(entry,drafts){
    if(drafts&&!Cloud.canEditDocument(entry))throw Error("هذه المسودة غير متاحة ضمن صلاحيات الكتابة في فرعك.");
    const ticket=this.listTicket;
    this.detailRequest?.abort();
    const request=this.detailRequest=new AbortController(),signal=ticket?AbortSignal.any([ticket,request.signal]):request.signal;
    const current=()=>!signal.aborted&&this.listTicket===ticket;
    let loaded;
    try{loaded=await Activity.transition("archive-detail","جارٍ فتح المستند",()=>Cloud.hydrateDocument(entry,signal));}
    catch(error){
      if(!current())return;
      if([401,403].includes(error.status))await this.open(drafts?"drafts":"archive");
      throw error;
    }
    if(!loaded||!current())return;
    if(drafts){
      const navigation=this.navigationRequest;
      return this.launchDocument("جارٍ فتح المسودة",active=>Services.openEntry(loaded,active),()=>this.navigationRequest===navigation);
    }
    return ArchiveOutput.view(loaded);
  },
  list(){return this.open("forms");},
  async loadForms(ticket){
    const state=this.filterState("forms"),byId=new Map();let cursor={};
    let month=this.periodValue(state);
    const lower=state.period==="range"&&state.from?Date.parse(state.from+"T00:00:00+03:00"):null;
    // A republication can cross midnight on the first of the month.
    if(lower!==null&&state.to&&state.from.slice(0,7)===state.to.slice(0,7)&&!state.from.endsWith("-01"))month=state.from.slice(0,7);
    for(;;){const batch=await Cloud.request("forms_list",{...cursor,month,scope:this.formTab==="history"?"history":"active"},true,ticket);if(this.listTicket!==ticket)return;
      for(const r of batch){
        if(!byId.has(r.id))byId.set(r.id,{...r,company:r.company||Cloud.company.id,seller:r.seller_name??r.author_name,
          organizer:r.organizer_name||r.organizer||r.author_name,when:r.listed_on||r.published||r.changed});
      }
      if(batch.length<100)break;
      const last=batch.at(-1);if(lower!==null&&Date.parse(last.changed)<lower)break;
      cursor={before:last.changed,cursor:last.id};
    }
    return {rows:[...byId.values()]};
  },
  registerChoiceKeys:["seller","publisher","formBranch","company","kind","approval","nomBank","nomState"],
  defaultRegisterPeriod(tab){return ["archive","forms","agent"].includes(tab)?"default":"current";},
  filterState(key){
    this.filtersByTab??={};
    if(this.filtersByTab[key]?.period==="recent")this.filtersByTab[key].period=this.defaultRegisterPeriod(key);
    return this.filtersByTab[key]??={period:this.defaultRegisterPeriod(key),query:"",
      ...Object.fromEntries(this.registerChoiceKeys.map(k=>[k,[]]))};
  },
  orderByDate(rows,state,key="when"){
    // Do not reorder the server's cursor buffer. Keep ties stable and undated rows last.
    const stamps=new Map(rows.map(row=>[row,row[key]==null?NaN:+new Date(row[key])]));
    const sign=state.oldest?1:-1;
    return rows.slice().sort((a,b)=>{
      const x=stamps.get(a),y=stamps.get(b);
      return Number.isNaN(x)||Number.isNaN(y)?Number.isNaN(x)-Number.isNaN(y):sign*(x-y);
    });
  },
  dateSortButton(text,state,toggle){
    const button=this.button(text,toggle);
    button.className=text?"date-order":"date-order compact-order";
    this.syncDateSort(button,state);
    button.insertAdjacentHTML("beforeend",'<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 4h7M3 9h5M3 14h3"/><path d="M14 3v14m-3-3 3 3 3-3"/></svg>');
    return button;
  },
  syncDateSort(button,state){
    button.title=button.ariaLabel=state.oldest?"ترتيب حسب التاريخ، الأحدث أولاً":"ترتيب حسب التاريخ، الأقدم أولاً";
    button.dataset.direction=state.oldest?"asc":"desc";
  },
  dateHeader(text,state,toggle){
    const th=this.el("th");th.scope="col";
    th.setAttribute("aria-sort",state.oldest?"ascending":"descending");
    th.append(this.dateSortButton(text,state,toggle));return th;
  },
  register(tab,rows,partial=false,feed=null){
    this.displayedRows=rows;
    const forms=tab==="forms",drafts=tab==="drafts",state=this.filterState(tab),reload=()=>this.open(tab);
    const ownership=tab==="archive"&&state.collection==="ownership";
    const letters=tab==="archive"&&state.collection==="letters";
    const banks=tab==="archive"&&state.collection==="banks";
    const settlements=tab==="archive"&&state.collection==="settlements";
    const contractArchive=tab==="archive"&&(state.collection||"contracts")==="contracts";
    const showSeller=forms||drafts||contractArchive,showPrice=showSeller||settlements;
    const isSale=contractArchive&&BakheetDesk.saleMatcher();
    const unassigned=r=>isSale&&!r.seller?.trim()&&isSale(r.entry.data);
    const sellerKey=r=>unassigned(r)?this.unassignedSeller:(salesReport&&r.seller_login||r.seller);
    if(forms&&Cloud.readOnlyForms)this.formTab="published";
    this.formTab??="published";
    const view=JSON.stringify([tab,forms?this.formTab:state.collection||"contracts",Cloud.accessScope()]);
    const controlsKey=JSON.stringify([view,state.period,state.custom,state.from,state.to]);
    if(this.registerView?.key===controlsKey&&this.registerView.element.parentNode===this.content){
      this.registerView.update(rows,partial,feed);
      return;
    }
    this.selected.clear();
    const register=this.el("div"),list=this.el("div");register.className="forms-register";list.className="forms-lists";
    if(tab==="archive")Archive.enableRowOpen(list);
    if(forms&&!Cloud.readOnlyForms){
      const tabs=[["published","الاستمارات المنشورة"],["drafts","مسوداتي"]];
      if(this.managesBranches)tabs.push(["history","سجل التغييرات"]);
      register.append(this.tabs(tabs,this.formTab,key=>{
        const refetch=!this.listing||key==="history"||this.formTab==="history";this.formTab=key;state.oldest=false;delete state.desk;
        return refetch?this.list():Activity.transition("workspace","جارٍ فتح السجل",()=>this.register(tab,rows));
      },"حالة الاستمارة"));
    }
    const companyNames=new Map((Cloud.formsReady?Cloud.brands:cfg.companies).map(c=>[c.id,c.name]));
    const matchesSearch=rowSearch(r=>[
      r.buyer,r.vin,r.total,amount(r.total)||"",r.car,r.title,r.branch,r.seller,r.organizer,r.author_name,r.ownership?.last_scan?.actor,
      r.entry?.data.buyerPhone,r.entry?.data.bookValues?.nomBank,r.entry?.data.bookValues?.nomBranch,
      r.number,r.approved_by,companyNames.get(r.printCompanyId||r.entry?.data.printCompanyId||r.ownership?.printCompanyId||r.company),
      ...(r.ownership?.fields||[]).map(f=>f.value)
    ]);
    const matchesUpdate=rowSearch(u=>[u.status,u.note,u.author]);
    let reportRows=[];
    const salesReport=forms&&Cloud.hr?()=>this.exportSalesStatement(reportRows,state):null;
    const {tools,options,summary,updateFilters,syncFilters,letterMenu}=this.filters(state,reload,()=>{state.shown=25;paint();},tab,salesReport,contractArchive),all=this.el("input");all.type="checkbox";all.ariaLabel=forms?"تحديد كل الاستمارات المعروضة":"تحديد كل المستندات المعروضة";
    if(!forms||this.formTab!=="history")tools.prepend(all);
    const actions=[],chosen=()=>rows.filter(r=>this.selected.has(r.id));
    let delivery;
    if(banks&&this.registerBranches(tab).some(b=>BankDelivery.allowed(b.name||b))){
      delivery=this.button("حدّد معاملات التسليم",()=>BankDelivery.prepare(this,chosen()));
      delivery.className="bank-deliver";
      tools.append(delivery);
    }
    const mayOutput=row=>!drafts||Cloud.canEditDocument(row.entry);
    const printSelection=()=>this.formTab==="history"&&forms?null:forms?this.output(0,chosen()):this.documentOutput(chosen(),"print");
    for(const [i,title] of (forms?["طباعة","تنزيل PDF","مشاركة PDF"]:["طباعة","تنزيل PDF","طباعة الوجه"]).entries()){
      const btn=this.tool(title,["print","download",forms?"share":"face"][i],()=>forms?this.output(i,chosen()):this.documentOutput(chosen(),["print","download","face"][i]));actions.push(btn);tools.append(btn);
    }
    if(!Cloud.readOnlyForms&&(tab==="archive"||drafts||forms&&this.formTab!=="history")){
      const del=this.tool("حذف المحدد","trash",()=>this.requestDelete(chosen(),forms));del.dataset.deletesIssued=String(!drafts&&!(forms&&this.formTab==="drafts"));actions.push(del);tools.append(del);
    }
    register.append(tools,options,summary,list);this.showContent(view,register);
    const inScope=r=>{
      if(this.selectedBranches.length&&!this.selectedBranches.includes(r.branch))return false;
      if(tab==="archive"&&!ownership&&BookModels.archiveCollection(r.entry.data)!==(state.collection||"contracts"))return false;
      if(!forms||this.formTab==="history")return true;
      return !!r.published===(this.formTab==="published");
    };
    let scopedRows,loadingMore=false;
    const append=async complete=>{
      if(loadingMore||!feed?.more)return;
      const source=feed;
      loadingMore=true;
      const progress=Activity.indicator("جارٍ تحميل السجل");all.disabled=true;
      register.insertBefore(progress,list);
      try{
        const result=await source.ensure(complete);
        if(feed!==source||!register.isConnected)return;
        loadingMore=false;
        this.registerView.update(result,false,source);
      }catch(error){
        if(register.isConnected&&source===feed&&error.name!=="AbortError"){
          if([401,403].includes(error.status)){
            this.clearRestrictedRegister();
          }
          this.status.replaceChildren(document.createTextNode(error.message),this.button("إعادة المحاولة",reload));
          list.querySelector(".register-more")?.removeAttribute("disabled");
        }
      }finally{
        progress.remove();
        if(feed===source){loadingMore=false;all.disabled=false;}
      }
    };
    // The first 25 results may omit entire types. Reuse the existing summary
    // cursor on demand without fetching full documents or expanding the table.
    letterMenu?.addEventListener("toggle",event=>{
      if(event.newState==="open")void append(true);
    });
    const toggleDate=async()=>{
      if(loadingMore||all.disabled)return;
      // Server pages arrive newest first. Fetch the rest before showing the oldest 25.
      if(!state.oldest&&feed?.more){
        await append(true);
        if(!register.isConnected||feed?.more)return;
      }
      state.oldest=!state.oldest;
      scopedRows=this.orderByDate(scopedRows,state);
      paint();
      const focused=order.offsetWidth?order:list.querySelector("thead .date-order");
      focused?.focus({preventScroll:true});
    };
    const order=this.dateSortButton("",state,toggleDate);
    this.panel.querySelector(".register-filter-toggle").after(order);
    const paint=()=>{
      this.closeRowMenu?.();
      this.syncDateSort(order,state);
      const period=this.periodValue(state),term=searchKey(state.query);
      const deskIds=state.desk&&new Set(state.desk.ids);
      const matches=scopedRows.filter(r=>{
        if(deskIds&&!deskIds.has(forms||ownership?r.id:r.entry.data.recordId))return false;
        if(banks&&state.nomBank.length&&!state.nomBank.includes(r.entry.data.bookValues?.nomBank))return false;
        if(banks&&state.delivery&&(BankTerms.delivered(r.entry.bankUpdate?.status)?"yes":"no")!==state.delivery)return false;
        if(banks&&state.nomState.length&&!state.nomState.includes(r.entry.bankUpdate?.status||BankTerms.statuses[0]))return false;
        if(state.seller.length&&!state.seller.includes(sellerKey(r))&&
            !(forms&&r.mine===true&&state.seller.includes(this.ownSeller)))return false;
        if((contractArchive||settlements)&&state.publisher.length&&!state.publisher.includes(r.organizer))return false;
        if(salesReport&&state.formBranch.length&&!state.formBranch.includes(r.branch))return false;
        if(state.company.length&&!state.company.includes(r.printCompanyId||r.entry?.data.printCompanyId||r.ownership?.printCompanyId||r.company))return false;
        if(state.kind.length&&!state.kind.includes(letters?String(r.entry.data.standaloneBook):r.kind))return false;
        if(forms&&this.formTab==="published"&&state.approval.length){
          const status=r.rejected_at?"rejected":r.approved?"yes":"no";
          const attention=state.approval.includes("attention")&&!r.removed_at&&!r.history_only&&this.canReview(r)&&(r.rejected_at||!r.approved);
          if(!r.published||!state.approval.includes(status)&&!attention)return false;
        }
        if(ownership&&state.transferApproval&&(r.approved?"yes":"no")!==state.transferApproval)return false;
        if(!forms&&state.signed&&this.registerSigned(r)!==(state.signed==="yes"))return false;
        if(!forms&&state.balance){if(r.kind==="letter")return false;const n=Archive.balances(r.entry.data).remaining;if((n>0)!==(state.balance==="due"))return false;}
        if(state.period==="range"||period){
          const timestamp=new Date(r.when).getTime();
          if(!Number.isFinite(timestamp))return false;
          const day=new Date(timestamp+3*3600000).toISOString().slice(0,10);
          if(state.period==="range" ? ((state.from&&day<state.from)||(state.to&&day>state.to)) : !day.startsWith(period))return false;
        }
        return matchesSearch(r,term)||!!(banks&&r.entry.bankUpdate&&matchesUpdate(r.entry.bankUpdate,term));
      });
      if(salesReport)reportRows=matches;
      const limited=state.period==="default"&&!this.hasRegisterFilter(state);
      if(feed?.more&&!loadingMore&&(!limited||state.oldest||letterMenu?.matches(":popover-open")))void append(true);
      const visible=limited?matches.slice(0,state.shown||25):matches;
      syncFilters(visible.length,loadingMore||all.disabled,limited&&(matches.length>visible.length||feed?.more));
      const selectable=visible.filter(row=>!row.history_only),ids=new Set(selectable.map(row=>row.id));
      this.selected=new Set([...this.selected].filter(id=>ids.has(id)));
      const sync=()=>{
        all.checked=!!selectable.length&&selectable.every(r=>this.selected.has(r.id));
        all.indeterminate=!all.checked&&!!this.selected.size;
        const picked=chosen(),blocked=drafts&&picked.some(r=>!mayOutput(r));
        if(delivery){
          const forbidden=picked.some(r=>!BankDelivery.allowed(r.branch,r.entry.data.companyId));
          delivery.hidden=!picked.length;
          delivery.disabled=!picked.length||forbidden;
          delivery.textContent=forbidden?"راجع صلاحية التسليم في الفروع المحددة":!picked.length?"حدّد معاملات التسليم":picked.length===1?"إعداد محضر التسليم":"طباعة محاضر التسليم ("+picked.length+")";
        }
        for(const b of actions){
          const denied=b.dataset.deletesIssued==="true"?picked.some(r=>!this.canDeleteIssued(r)):blocked&&!b.hasAttribute("data-deletes-issued");
          b.hidden=b.disabled=!picked.length||denied||this.formTab==="history"&&forms;
        }
      };
      if(tab==="archive")all.ariaLabel="تحديد جميع نتائج الأرشيف";
      if(salesReport)all.ariaLabel="تحديد جميع نتائج الاستمارات";
      all.onchange=()=>{
        this.selected=new Set(all.checked?selectable.map(r=>r.id):[]);
        for(const box of body.querySelectorAll(".register-index input"))box.checked=all.checked;
        sync();
      };
      const scroller=this.el("section"),table=this.el("table"),head=table.createTHead().insertRow(),body=table.createTBody();scroller.className="forms-table-scroll";table.className=(forms?"sales-register":"document-register")+(showPrice?"":" vehicle-register")+(ownership?" transfer-register":"");table.ariaLabel=forms?"سجل الاستمارات":"سجل المستندات";
      if(banks)table.classList.add("bank-register");
      if(settlements){table.classList.add("settlement-register");table.ariaLabel="أرشيف التسويات";}
      const columns={select:"ت",buyer:"الزبون",vin:"الشاصي",...(showPrice?{price:settlements?"مبلغ التسوية (د.ع)":"السعر (د.ع)"}:{}),
        ...(banks?{bank:"المصرف والفرع",finance:"التمويل (د.ع)",follow:"المتابعة"}:{}),
        seller:showSeller?"البائع":"المنظّم",...(ownership?{scan:"آخر مسح"}:{}),date:"التاريخ والوقت",...(forms?{number:"الاعتماد"}:{}),actions:"الإجراء"};
      for(const [key,title] of Object.entries(columns)){
        const th=key==="date"?this.dateHeader(title,state,toggleDate):this.el("th",title);
        th.scope="col";th.dataset.column=key;head.append(th);
      }
      for(const [idx,r] of visible.entries()){
        const row=body.insertRow();
        const cell=(key,value)=>{const td=row.insertCell();td.dataset.column=key;td.dataset.label=columns[key];if(value!=null){td.textContent=value;td.title=String(value);}return td;};
        const ck=this.el("input");ck.type="checkbox";ck.checked=this.selected.has(r.id);ck.ariaLabel="تحديد "+r.buyer;ck.onchange=()=>{ck.checked?this.selected.add(r.id):this.selected.delete(r.id);sync();};const index=this.el("span");index.className="register-index";
        index.append(...(r.history_only?[]:[ck]),this.el("small",String(idx+1)));cell("select").append(index);
        const open=this.button(r.buyer||(forms?"استمارة جديدة":"مستند"),()=>{if(forms)return r.history_only?this.history(r):this.view(r);if(r.ownership)return this.openOwnership(r.ownership,r.source);return this.openRegisterDocument(r.entry,drafts);});open.className="forms-name";
        if(tab==="archive")open.classList.add("archive-open");
        if(r.entry?.foreignDraft||forms&&!r.published&&r.mine===false||drafts&&!Cloud.canEditDocument(r.entry))open.disabled=true;
        cell("buyer").append(open);
        if(!forms&&!banks){
          const caption=r.title||(r.kind==="letter"?r.entry.data.bookTitle||cfg.letterTemplates?.find(t=>String(t.id)===String(r.entry.data.standaloneBook))?.name||"كتاب":(r.entry.data.templateId&&ContractTemplates.find(r.entry.data.templateId,cfg.design)?.name)||this.types[r.kind]);
          if(r.number||caption){
            const detail=Archive.numberAndType(r.number,caption);
            if(r.kind==="letter")SheetLibrary.markBook(detail,SheetLibrary.bookColor(r.entry.data.standaloneBook));
            open.after(detail);
          }
        }
        const vin=String(r.vin??"").trim();
        const chassis=cell("vin",vin.slice(-9)||"—");chassis.dir="ltr";
        if(showPrice){
          const n=amount(r.total),price=cell("price",String(r.total??"").trim()&&Number.isFinite(n)?n.toLocaleString("en-US"):"—");
          if(!drafts)this.detail(price,r.car);
        }else this.detail(chassis,r.car);
        if(banks){
          const phone=String(r.entry.data.buyerPhone||"").trim();
          const link=this.el("div");link.className="bank-phone";link.dir="rtl";
          if(r.number)link.append(this.el("small","العدد "+r.number));
          open.after(link);
          if(phone){
            const number=this.el("bdi",phone);number.dir="ltr";
            const copy=this.button("",async()=>{
              try{await navigator.clipboard.writeText(phone);}
              catch{await Feedback.error(Error("تعذر النسخ التلقائي. حدّد رقم الهاتف وانسخه يدوياً."));return;}
              copy.innerHTML=Archive.icon("documentMark");copy.ariaLabel="تم النسخ";this.status.textContent="تم نسخ رقم الهاتف";
              setTimeout(()=>{copy.innerHTML=Archive.icon("clipboard");copy.ariaLabel=copy.title;},1500);
            });
            copy.title=copy.ariaLabel="نسخ رقم الهاتف "+phone;copy.innerHTML=Archive.icon("clipboard");
            link.addEventListener("click",event=>event.stopPropagation());link.append(number,copy);
          }
          const v=r.entry.data.bookValues||{};
          this.detail(cell("bank",v.nomBank||"—"),v.nomBranch);
          cell("finance",money(BankTerms.terms(r.entry.data).finance));
          const follow=cell("follow");
          follow.append(BankNominations.followButton(r.entry,()=>paint()));
          this.detail(follow,r.entry.bankUpdate?.note);
        }
        this.markBranch(row,r.branch||r.entry?.data?.numberBranch||r.data?.numberBranch,open);
        const organizer=forms?r.organizer_name||r.organizer||r.author_name:r.organizer;
        const seller=cell("seller",unassigned(r)?"غير محدد":(showSeller?r.seller:organizer||r.seller)||"—");
        if(forms||contractArchive)this.detail(seller,organizer);
        if(tab==="archive")this.showLastScan(ownership?cell("scan"):seller,r);
        this.dateCell(cell("date"),r.when);
        if(forms){
          const badge=r.history_only?this.historyLabels[r.last_action]:r.removed_at?"محذوفة":r.rejected_at?"مرفوضة":r.approved?"معتمدة":r.published?"بانتظار الاعتماد":"مسودة";
          const st=!r.history_only&&!r.removed_at&&!r.rejected_at&&r.published&&this.canReview(r)?this.button(badge,()=>this.approval(r)):this.el("span",badge);
          st.className="form-state "+(r.rejected_at?"is-rejected":r.approved?"is-approved":r.published?"is-pending":"");st.title=(r.rejected_at?[r.rejected_by_name,r.rejection_note]:[r.approved_by,r.approval_note]).filter(Boolean).join(" · ");
          const td=cell("number");td.append(st);
        }
        const td=cell("actions"),rowActions=this.el("div");rowActions.className="register-row-actions";td.append(rowActions);
        const menuItems=[];
        const icon=(key,title,fn)=>{
          if(["print","edit","trash","staff"].includes(key)){menuItems.push([key,title,fn]);return;}
          const b=this.button(title,fn);b.className="form-print";b.innerHTML=Archive.icon(key);b.title=b.ariaLabel=title+" "+(r.buyer||"");rowActions.append(b);return b;};
        if(r.ownership){
          const label=this.transferStatus(r.ownership);
          const status=r.approved!=null&&r.ownership.can_change&&Cloud.canCreateDocument(r.entry.data)
            ?this.button(label,()=>this.changeOwnership(r)):this.el("span",label);
          status.className="form-state "+(r.approved==null?"":r.approved?"is-approved":"is-rejected");
          rowActions.append(status);
        }
        if(r.history_only)icon("history","السجل",()=>this.history(r));
        else if(mayOutput(r))icon("print","طباعة",()=>forms?this.output(0,[r]):this.documentOutput([r],"print"));
        if(banks&&BankDelivery.allowed(r.branch,r.entry.data.companyId))
          menuItems.push(["documentMark","تسليم",()=>BankDelivery.prepare(this,[r],{print:true})]);
        if(r.ownership&&this.registerSigned(r)&&!Cloud.agent)
          menuItems.push(["documentMark","عرض النسخة الموقّعة",()=>OwnershipOutput.viewSigned(r.ownership)]);
        if(forms&&!r.history_only&&!r.removed_at&&Cloud.brands.some(b=>b.id===r.company&&b.role==="administrator"))
          icon("staff","تغيير البائع",()=>this.assignSeller(r));
        if(forms&&!r.history_only&&!r.removed_at&&(r.published?this.canCorrect(r):r.mine!==false&&this.canWriteRow(r)))
          icon("edit","تعديل",()=>this.view(r,true));
        if(forms&&this.formTab!=="history"&&this.canCopyForm(r))
          menuItems.push(["sheets","كتابة نسخة جديدة",()=>this.copyForm(r)]);
        if(forms&&this.canOpenContract(r))rowActions.append(this.contractAction(r));
        if(!r.history_only&&!r.removed_at&&(forms&&r.published||tab==="archive")&&this.canDeleteIssued(r))
          icon("trash",forms?"حذف الاستمارة":"حذف من الأرشيف",()=>this.requestDelete([r],forms));
        if(forms&&!r.published&&!r.removed_at){if(r.mine!==false&&this.canWriteRow(r))icon("upload","نشر",()=>this.publishRow(r));icon("trash","حذف",()=>this.requestDelete([r],true));}
        if(!forms&&!drafts&&(!r.ownership||r.source&&r.ownership.standalone)&&Cloud.canEditDocument(r.source||r.entry))
          icon("edit","تعديل",()=>Archive.rewrite(r.source||r.entry));
        if(drafts&&!r.entry.foreignDraft&&Cloud.canEditDocument(r.entry))icon("edit","تعديل",()=>this.openRegisterDocument(r.entry,true));
        if(drafts)icon("trash","حذف",()=>this.requestDelete([r],false));
        if(!forms&&!drafts&&!Cloud.restricted){
          const entry=r.source||r.entry;
          const signed=this.registerSigned(r),canUpload=Cloud.canCreateDocument(entry.data);
          if(signed||canUpload){
            const upload=this.button("",()=>{if(signed)entry.cloudSigned=true;return ContractFiles.open(entry);});
            upload.className="form-print register-upload";upload.disabled=!canUpload;
            rowActions.append(Archive.signedButton(upload,signed,r.buyer));
          }
        }
        if(menuItems.length)rowActions.prepend(this.rowMenu(r.buyer,menuItems));
      }
      scroller.append(table);
      if(!visible.length&&!loadingMore&&!all.disabled){
        const empty=this.el("div");empty.className="register-empty";empty.innerHTML=Archive.icon(term?"search":"pending");
        empty.append(this.el("strong",term?"لم نعثر على مستند مطابق":"لا توجد مستندات ضمن التحديد الحالي"));scroller.append(empty);
      }
      list.replaceChildren(scroller);
      if(all.disabled&&!loadingMore)list.append(Activity.indicator("جارٍ تحميل بقية السجل"));
      if(limited&&!loadingMore&&(visible.length<matches.length||feed?.more)){
        const more=this.moreButton(async()=>{
          more.disabled=true;state.shown=(state.shown||25)+25;
          if(feed?.more&&matches.length<state.shown)await append(false);else paint();
        });
        list.append(more);
      }
      sync();
    };
    this.registerView={key:controlsKey,element:register,adopt:next=>{if(!feed?.busy)feed=next;},
      get loadingMore(){return loadingMore;},update:(nextRows,loading=all.disabled,nextFeed=null)=>{
      if(nextFeed!==feed)loadingMore=false;
      feed=nextFeed;
      all.disabled=loading;
      this.registerView.partial=loading;
      rows=nextRows;scopedRows=this.orderByDate(rows.filter(inScope),state);
      this.printSelection=printSelection;updateFilters(scopedRows,loading);paint();
    }};
    this.registerView.update(rows,partial,feed);
  },
  async documentOutput(rows,action){
    if(rows.some(r=>r.entry?.kind==="draft"&&!Cloud.canEditDocument(r.entry)))
      throw Error("يمكنك طباعة وتنزيل مسوداتك فقط ضمن صلاحيات الكتابة الحالية.");
    if(action==="download"){
      const ticket=this.listTicket;
      return ArchiveDownloads.choose(rows,async row=>{
        if(ticket?.aborted)throw Error("أعد فتح خيارات التنزيل من الأرشيف.");
        if(row.ownership&&(!row.source||row.ownership.separate_signed)){
          const packet=await Cloud.call("ownership_open",{company:row.company,id:row.ownership.unit_id||row.ownership.id},true,ticket);
          const blob=packet.signed?await OwnershipOutput.signed(packet,ticket):null;
          return ArchiveDownloads.source({...row.entry,transferPacket:packet},blob);
        }
        const entry=await Cloud.hydrateDocument(row.source||row.entry,ticket);
        const remote=await Cloud.materialize(entry,ticket);return ArchiveDownloads.source(entry,remote?.file);
      });
    }
    if(!rows.some(r=>r.ownership)){
      const ticket=this.listTicket,entries=[];
      return Activity.transition(Symbol(),"جارٍ تجهيز المستندات",async()=>{
        try{
          for(let from=0;from<rows.length;from+=4){
            if(ticket!==this.listTicket||ticket?.aborted)return;
            const batch=await Promise.all(rows.slice(from,from+4).map(row=>Cloud.hydrateDocument(row.entry,ticket)));
            entries.push(...batch);
          }
          if(ticket===this.listTicket&&!ticket?.aborted)return ArchiveOutput.fromArchive(entries,action);
        }catch(error){
          if(ticket===this.listTicket&&!ticket?.aborted)throw error;
        }
      });
    }
    const ticket=this.listTicket;
    return Activity.transition(Symbol(),"جارٍ تجهيز نقل الملكية",async()=>{
      const entries=[];
      for(const item of rows){
        if(item.ownership){
          const packet=await Cloud.call("ownership_open",{company:item.company,id:item.ownership.unit_id||item.ownership.id,currentTemplate:true},true,ticket);
          const entry=OwnershipOutput.uploadEntry(item.ownership);
          entry.transferPacket=packet;
          entries.push(entry);
        }else{
          const entry=await Cloud.hydrateDocument(item.entry,ticket);
          await Cloud.materialize(entry,ticket);entries.push(entry);
        }
        if(ticket!==this.listTicket||ticket?.aborted)return;
      }
      if(ticket===this.listTicket&&!ticket?.aborted)return ArchiveOutput.output(entries,action);
    });
  },
  canDeleteIssued(row){
    if(!row.entry){
      if(!row.published||row.removed_at||row.history_only||Cloud.readOnlyForms)return false;
      const member=Cloud.brands.find(b=>b.id===row.company);
      return this.canApprove(row)||(member&&Cloud.duties(member).includes("sales")&&row.mine===true&&this.canWriteRow(row));
    }
    return Cloud.canEditDocument(row.source||row.entry);
  },
  async requestDelete(rows,forms){
    try{await this.deleteRows(rows,forms);}
    catch(error){await Feedback.error(error);}
  },
  async removeArchiveRow(row,entry){
    const transfer=row.ownership;
    if(!transfer&&(!Number.isSafeInteger(entry.cloudVersion)||!entry.cloudRevision))
      throw Error("حدّث القائمة ثم اختر المستند المطلوب حذفه.");
    const remove=async closeDraftVersion=>{
      const receipt=transfer
        ?await Cloud.call("ownership_remove",{id:row.id,company:row.company,revision:transfer.revision,
          archiveRevision:transfer.revision_id,documentVersion:row.source?.cloudVersion,discardOwnDraft:!!row.source,closeDraftVersion})
        :await Cloud.write("remove_issued",entry.data,{revision:entry.cloudRevision,version:entry.cloudVersion,discardOwnDraft:true,closeDraftVersion});
      if(receipt?.code||!(Number.isSafeInteger(receipt?.version)||transfer&&receipt===true))
        throw Error("لم يؤكد الخادم حذف المستند. حدّث الأرشيف للتحقق من حالته.");
    };
    try{await remove();}
    catch(error){
      if(!Number.isSafeInteger(error.archiveDraftVersion))throw error;
      const subject=[row.buyer||entry.data.buyer,row.number||entry.data.number].filter(Boolean).join(" · ");
      const confirmed=await Feedback.askDelete("توجد مسودة تعديل لموظف آخر على المستند "+subject+
        ". هل تريد إغلاق المسودة وحذف المستند من الأرشيف؟ تُحفظ بيانات المسودة والنسخ الصادرة في السجل.","إغلاق المسودة وحذف المستند");
      if(!confirmed)return false;
      await remove(error.archiveDraftVersion);
    }
    return true;
  },
  async deleteRows(rows,forms){
    if(!rows.length)return;
    const archived=rows.some(r=>r.published||r.entry?.kind==="printed");
    if(forms&&archived&&rows.some(r=>!this.canDeleteIssued(r)))throw Error("لا تملك صلاحية حذف إحدى الاستمارات المحددة.");
    const message=forms&&archived
      ?(rows.length===1?"نقل الاستمارة إلى المحذوفات؟":"نقل الاستمارات المحددة إلى المحذوفات؟")+" تبقى العقود المرتبطة بها في الأرشيف."
      :"تأكيد حذف "+rows.length+(archived
        ?" من الأرشيف؟ تُحفظ النسخ الصادرة في سجل التدقيق. يشمل الحذف مسودة التعديل الخاصة بك إن وجدت."
        :" من مسوداتك؟");
    if(!await Feedback.askDelete(message))return;
    let removed=0;
    try{
      for(const row of rows){
        if(forms){
          await Cloud.call(row.published?"form_remove_published":"form_delete",{company:row.company,id:row.id,version:row.version});
          removed++;
          continue;
        }
        const entry=row.source||row.entry;
        if(row.ownership||entry.kind==="printed"){
          if(!await this.removeArchiveRow(row,entry))break;
        }else if(entry.foreignDraft)await Cloud.call("trash_staff_draft",{company:row.company,record:entry.data.recordId,version:entry.cloudVersion});
        else await Cloud.write("remove",entry.data,entry.summary?{version:entry.cloudVersion}:{});
        removed++;
        if(row.ownership&&!row.ownership.standalone)continue;
        const record=entry.data.recordId;
        Services.library.entries=Services.library.entries.filter(e=>e.data.recordId!==record ||
          entry.kind==="draft"&&e.kind==="printed");
        if(Services.pendingData?.recordId===record)Services.pendingData=null;
        if(Services.draftConflict?.record===record)Services.draftConflict=null;
        if(d.recordId===entry.data.recordId){
          d=fresh();
          await putDB("draft",clone(d));
        }
      }
    }finally{
      if(removed){
        Workbench.draftCache=null;this.selected.clear();this.registerCache?.clear();
        await this.open(forms?"forms":archived?"archive":"drafts");
        this.status.textContent="تم الحذف ("+removed+" من "+rows.length+").";
      }
    }
  },
  publication(data){
    const external=data.contractType==="external";
    const parties=external?[data.externalBuyer,data.externalSeller]:[data.buyer];
    if(!parties.some(name=>typeof name==="string"&&name.trim()))throw Error("أدخل اسم الزبون قبل النشر.");
    const missing=this.sellerMessage(data);if(missing)throw Error(missing);
    // Keep hidden inputs available while switching types in a draft. Only the
    // parties on the final sheet can supply its published customer name.
    const conflict=paymentConflict(data);
    if(conflict)throw Error(conflict);
    const published=activeContractData(data,true);
    return external?External.freezeWaiverDate(published):published;
  },
  async publishRow(row){
    return Activity.blocking("جارٍ نشر الاستمارة",async()=>{
      const f=await Cloud.call("form_read",{company:row.company,id:row.id});
      const data=this.publication({...f.data,companyId:f.company||row.company});
      await Cloud.call("form_publish",{company:row.company,id:row.id,version:row.version,data});this.formTab="published";await this.list();
    });
  },
  get managesBranches(){return Cloud.brands.some(c=>c.role==="administrator"||Object.values(c.branchRoles||{}).includes("branch_manager"));},
  get canCreateForm(){return !Cloud.agent&&!Cloud.readOnlyForms&&Cloud.brands.some(member=>this.canWriteForm(member));},
  formBranches(member){
    if(member?.role==="administrator")return Cloud.writingBranches(member);
    if(!["management","contracts","sales"].includes(member?.department))return [];
    return Cloud.writingBranches(member).filter(b=>member.documentAccess?.[b.name]?.defaults?.forms!==false);
  },
  canWriteForm(member,branch){
    return this.formBranches(member).some(b=>!branch||b.name===branch);
  },
  canWriteRow(f){
    const member=Cloud.brands.find(b=>b.id===(f.company||f.data?.companyId));
    if(member?.department==="sales"&&f.published&&f.mine===false)return false;
    return !!f.branch&&this.canWriteForm(member,f.branch);
  },
  canCopyForm(f){
    if(!this.canCreateForm||f.history_only||f.removed_at||f.revising||f.saveConflict||(!f.published&&f.mine===false))return false;
    return this.canWriteRow(f);
  },
  async copyForm(row){
    if(this.copyingForm||!this.canCopyForm(row))return;
    const active=this.active,user=Cloud.account.userId,navigation=this.navigationRequest;
    const current=()=>this.active===active&&this.navigationRequest===navigation&&Cloud.account?.userId===user&&!this.panel.hidden;
    this.copyingForm=true;
    try{
      await Activity.blocking("جارٍ إنشاء نسخة من الاستمارة",async()=>{
        await Promise.all([this.finishDraft(),SharedDefaults.ready(),WebResources.loadDocumentFont()]);
        if(!current())return;
        if(this.recovered())throw Error("استعد الكتابة غير المحفوظة أولاً.");
        if(active===row&&!row.version&&!row.published)throw Error("أدخل بيانات الاستمارة قبل نسخها.");
        const company=row.company||row.data?.companyId;
        const source=active===row?row:{...row,...await Cloud.call("form_read",{id:row.id,company})};
        if(!current())return;
        if(!source.data||!this.canCopyForm(source))throw Error("لم تعد الاستمارة متاحة للنسخ.");
        const type=source.data.contractType||source.kind;
        if(SheetLibrary.retired("contract:"+type))throw Error("حُذف هذا القالب من خيارات الإضافة.");
        const copy=await FormPhotos.copyDraft(source);
        if(!current())return;
        // Issued forms can carry a contract's reservation, revision and verification data.
        const defaults=fresh();
        for(const key of ["recordId","number","numberBranch","numberRequest","numberUnconfirmed","offlineNumber",
          "verificationCodes","pendingQr","updatedAt","contractDate","contractTime","manualContractDate","manualContractTime"])
          copy.data[key]=defaults[key];
        syncInstallmentStart(copy.data);
        for(const key of ["repeatFormId","rewriteRevision","offlineSalesForm","editorRecord","editorRevision","formId"])
          delete copy.data[key];
        copy.data.companyId=company;
        if(!active)this.formReturn=this.currentTab||"forms";
        this.beginNavigation();
        await this.restore(copy);
      });
    }finally{this.copyingForm=false;}
  },
  historyLabels:{form_correct:"تصحيح",form_withdraw:"سحب",form_republish:"إعادة نشر",form_reject:"رفض",form_remove_published:"حذف",form_approve:"اعتماد"},
  async history(f){
    const dialog=this.el("dialog");dialog.className="form-history";dialog.dir="rtl";
    const body=this.el("div"),actions=this.historyLabels;
    dialog.append(this.el("h2","سجل النسخ السابقة"),this.button("إغلاق",()=>dialog.close()),body);this.panel.append(dialog);
    dialog.onclose=()=>dialog.remove();dialog.showModal();
    body.append(Activity.indicator("جارٍ تحميل النسخ السابقة"));
    let versions;
    try{versions=await Cloud.call("form_history",{id:f.id,company:f.company});}
    catch(error){if(dialog.open)body.textContent=error.message;return;}
    if(!dialog.open)return;
    const pick=this.select("النسخة السابقة",versions.map(v=>[String(v.version),"نسخة "+v.version+" · "+(v.action==="form_republish"?"عند إعادة النشر":"قبل "+(actions[v.action]||v.action))+" · "+this.time(v.at)+" · "+v.by]),String(versions[0]?.version));
    const show=()=>{const v=versions.find(t=>String(t.version)===pick.value);body.replaceChildren(...(v?FormPaper.editor(v.snapshot,true):[this.el("p","لا توجد نسخ سابقة محفوظة.")]));};
    pick.onchange=show;body.before(pick);show();
  },
  async reviewAction(f,action,message){
    if(!await Feedback.ask(message))return;
    await Cloud.call(action,{id:f.id,company:f.company,version:f.version});this.active=null;
    this.formTab=action==="form_withdraw"?"drafts":"published";await this.list();
  },
  canApprove(f){
    const membership=Cloud.brands.find(c=>c.id===(f.company||f.data?.companyId))||Cloud.company;
    const branch=membership.branches.find(b=>b.name===f.branch);
    return membership.role==="administrator"||membership.branchRoles?.[branch?.id]==="branch_manager";
  },
  canReview(f){
    return Cloud.hr?f.can_review===true:this.canApprove(f);
  },
  approval(f){
    if(!f.published||f.rejected_at||!this.canReview(f))return;
    const payload={id:f.id,company:f.company||f.data?.companyId,version:f.version};
    const choices=[];
    if(!f.approved||f.my_approval)choices.push({
      name:f.approved?"تعديل ملاحظة الاعتماد":"اعتماد",confirm:f.approved?"حفظ الملاحظة":"تأكيد الاعتماد",
      note:"ملاحظة الاعتماد",value:f.approval_note,apply:note=>Cloud.call("form_approve",{...payload,approval_note:note,note})
    });
    choices.push({name:"رفض",confirm:"تأكيد الرفض",note:"سبب الرفض",apply:note=>Cloud.call("form_reject",{...payload,note})});
    ReviewDialog.open({host:this.panel,title:"مراجعة الاستمارة",subject:[f.buyer||f.data?.buyer,f.branch].filter(Boolean).join(" · "),choices,after:()=>this.list()});
  },
  async directContract(type,branch){
    if(Cloud.restricted)return;
    return this.launchDocument("جارٍ إعداد العقد",active=>Services.createContract(undefined,false,false,undefined,active,type,branch));
  },
  launchDocument(label,open,current=()=>true){
    const launch=this.documentLaunch=Symbol();
    const navigation=this.navigationRequest;
    return Activity.transition("open-document",label,async()=>{
      if(this.navigationRequest!==navigation||!current())return;
      const form=this.formPosition();
      const previous=this.panel&&!this.panel.hidden?this.currentTab:null;
      if(previous&&await this.leave(false,()=>this.documentLaunch===launch)===false)return;
      const request=this.navigationRequest;
      const active=()=>this.documentLaunch===launch&&this.navigationRequest===request;
      if(!active())return;
      try{return await open(active);}
      catch(error){
        if(!active())return;
        if(form)this.restoreForm(form);
        else if(previous)await this.open(previous);
        throw error;
      }
    });
  },
  needsSeller(data){
    const companyId=data.companyId||Cloud.company?.id;
    const member=Cloud.enabled&&Cloud.account&&Cloud.brands.find(c=>c?.id===companyId);
    const isBook=data.standaloneBook!=null&&data.standaloneBook!==""&&data.standaloneBook!==false;
    return !!member&&!isBook&&data.contractType!=="external"&&
      (member.role==="administrator"||["contracts","management"].includes(member.department));
  },
  sellerMessage(data){
    return this.needsSeller(data)&&!data.formSellerId?"اختر موظف المبيعات المسؤول عن هذه الصفقة.":"";
  },
  async assignSeller(row){
    const choices=await Cloud.call("form_sellers",{company:row.company,branch:row.branch});
    const dlg=this.el("dialog"),select=this.el("select"),note=this.el("output");
    dlg.className="template-dialog";dlg.dir="rtl";dlg.ariaLabel="تغيير البائع";
    select.ariaLabel="البائع";select.add(new Option("اختر موظف المبيعات",""));
    for(const person of choices)select.add(new Option(person.name,person.id));
    const save=this.button("اعتماد",async()=>{
      if(!select.value)return;
      save.disabled=true;
      try{
        await Cloud.call("assign_form_seller",{company:row.company,id:row.id,version:row.version,seller:select.value});
        dlg.close();this.registerCache?.clear();await this.list();
      }catch(error){note.textContent=error.message;}finally{save.disabled=false;}
    });
    dlg.append(this.el("h3","تغيير بائع الاستمارة"),this.el("p",row.buyer),select,note,save,this.button("رجوع",()=>dlg.close()));
    dlg.onclose=()=>dlg.remove();document.body.append(dlg);dlg.showModal();
  },
  async sellerOptions(select,f){
    const company=f.data.companyId||Cloud.company.id,branch=f.branch;
    try{
      if(f.data.recordId&&f.data.recordId===Services.sellerRecord){
        select.disabled=true;
        select.title="البائع محدد في الفورمة المنشورة. يمكن للإدارة تغييره من الفورمة.";
        return;
      }
      if((f.published||f.first_release||f.revising||f.version&&f.data.formSellerId)&&Cloud.brands.find(b=>b.id===company)?.role!=="administrator"){
        select.disabled=true;return;
      }
      const rows=await Cloud.call("form_sellers",{company,branch});
      if(!select.isConnected||company!==(f.data.companyId||Cloud.company.id)||branch!==f.branch)return;
      const current=f.data.formSellerId||"";
      const prompt=f.data.contractType==="external"?"اختياري":"اختر موظف المبيعات";
      const options=[new Option(!current&&f.sellerDisplay||prompt,"")];
      if(f.revising&&f.can_edit_own&&current)options[0].disabled=true;
      for(const row of rows)options.push(new Option(row.name,row.id));
      if(current&&!rows.some(row=>row.id===current)){
        const previous=new Option(f.data.formSellerName||f.sellerDisplay||"البائع السابق",current);
        previous.disabled=true;options.push(previous);
      }
      select.replaceChildren(...options);select.value=current;
    }catch(e){
      if(select.isConnected){select.title="تعذّر تحميل أسماء البائعين. "+e.message;Feedback.error(e);}
    }
  },
  get formBrands(){return Cloud.formsReady?Cloud.brands:cfg.companies;},
  preferredBrand(brands=this.formBrands){
    const wanted=Cloud.formsReady?Cloud.account.formBrandPriority:cfg.formBrandPriority;
    return (brands.find(b=>b.id===wanted)||brands.find(b=>b.id==="imad")||brands[0])?.id;
  },
  brandSettings(){
    const row=$("formBrandPriorityRow"),select=$("formBrandPriority");
    if(!row||!select)return;
    row.hidden=Cloud.enabled&&!Cloud.brands.some(b=>b?.id==="bakheet"&&b.role==="administrator");
    if(row.hidden||!this.formBrands?.length||select.disabled)return;
    select.replaceChildren(...this.formBrands.filter(b=>b.id!==BranchBrands.cars).map(b=>new Option(b.name,b.id)));
    select.value=this.preferredBrand();
    select.onchange=async()=>{
      const id=select.value;select.disabled=true;
      try{
        if(Cloud.formsReady)Cloud.account.formBrandPriority=await Cloud.call("form_brand_preference",{preferred:id});
        else{cfg.formBrandPriority=id;await saveConfig();}
      }catch(error){select.value=this.preferredBrand();await Feedback.error(error);}
      finally{select.disabled=false;}
    };
  },
  create(type,branch){
    const signal=this.beginNavigation();
    return Activity.transition("workspace","جارٍ إعداد الاستمارة",async()=>{
      const userId=Cloud.account.userId;
      try{
        const [session]=await Promise.all([Cloud.request("session",{},true,signal),this.finishDraft(),SharedDefaults.ready(),WebResources.loadDocumentFont()]);
        if(signal.aborted||userId!==Cloud.account?.userId||session.userId!==userId)return;
        Cloud.setAccount(session);
        const brands=this.formBrands.filter(member=>this.canWriteForm(member,branch));
        if(!this.canCreateForm)throw Error("حسابك لا يملك صلاحية إنشاء فورمة.");
        if(!brands.length)throw Error("الفرع المختار غير متاح لكتابة الفورمة. أعد اختيار الفرع.");
        if(SheetLibrary.retired("contract:"+type))throw Error("حُذف هذا القالب من خيارات الإضافة.");
        this.newForm(crypto.randomUUID(),this.preferredBrand(brands),type,branch);
      }catch(error){if(!signal.aborted)throw error;}
    });
  },
  defaultFormBranch(member,branches=Cloud.writingBranches(member)){
    const dora=b=>/^(?:فرع\s+)?الدور[ةه]$/u.test(b.name.trim());
    const preferred=b=>b.id===member?.defaultFormBranch;
    return branches.find(preferred)||branches.find(dora)||
      branches.find(b=>member.branchRoles?.[b.id]==="branch_manager")||branches[0];
  },
  configureBranch(select,f){
    const destination=Cloud.brands.find(c=>c.id===f.data.companyId);
    const saved=f.savedBranch||f.branch;
    const source=Cloud.brands.find(c=>c.id===(f.company||f.data.companyId));
    const manages=(member,b)=>!!b&&(member?.role==="administrator"||member?.branchRoles?.[b.id]==="branch_manager");
    const privateDraft=!f.published&&!f.first_release&&!f.revising&&!f.linked&&f.mine!==false;
    const canMove=privateDraft&&manages(source,source?.branches.find(b=>b.name===saved));
    const allowed=this.formBranches(destination);
    const available=(destination?.branches||[]).filter(b=>b.name===saved||
      (allowed.includes(b)&&privateDraft&&(!f.version||canMove&&manages(destination,b))));
    select.replaceChildren(...available.map(b=>new Option(b.name,b.name)));
    select.value=f.branch;
    select.disabled=available.length<2;
  },
  newForm(id=crypto.randomUUID(),company=this.preferredBrand(),type,selectedBranch){
    if(this.recovered())throw Error("استعد الكتابة غير المحفوظة أولاً.");
    const member=Cloud.brands.find(b=>b.id===company);
    const branches=this.formBranches(member);
    const branch=selectedBranch?branches.find(b=>b.name===selectedBranch):this.defaultFormBranch(member,branches);
    if(!branch)throw Error("لا توجد صلاحية للكتابة في هذا الفرع.");
    if(!this.active)this.formReturn=this.currentTab||"forms";
    this.active={id,branch:branch.name,version:0,data:fresh(),dirty:false};
    this.active.data.companyId=company;
    if(type)this.active.data.contractType=type;
    if(Cloud.duties(member).includes("sales")&&member.role!=="administrator"){this.active.data.formSellerId=Cloud.account.userId;this.active.data.formSellerName=Cloud.account.name;}
    this.edit();
  },
  async view(row,edit=false){
    const returnTab=this.active?this.formReturn:this.currentTab||"forms";
    const ticket=this.beginNavigation();
    return Activity.transition("workspace","جارٍ فتح الاستمارة",async()=>{
      await this.flush();
      if(this.listTicket!==ticket||this.panel.hidden)return;
      try{
        const [f]=await Promise.all([Cloud.call("form_read",{id:row.id,company:row.company},true,ticket),SharedDefaults.ready(),WebResources.loadDocumentFont()]);
        if(this.listTicket!==ticket||this.panel.hidden)return;
        await this.finishDraft();
        if(this.listTicket!==ticket||this.panel.hidden)return;
        this.active={...row,...f,savedBranch:f.branch||row.branch,sellerDisplay:f.seller_name||"",revising:edit&&this.canCorrect(f),correctionDirty:false,photoData:undefined,data:{...f.data,companyId:f.company||row.company||f.data.companyId},dirty:false};
        this.formReturn=returnTab;
        this.edit();
      }catch(error){
        if(this.listTicket===ticket)this.status.replaceChildren(document.createTextNode(error.message),
          this.button("إعادة المحاولة",()=>this.view(row)));
      }
    });
  },
  get recoveryKey(){return "unsaved-sales-form:"+Cloud.storageKey();},
  keep(f){try{sessionStorage.setItem(this.recoveryKey,JSON.stringify({id:f.id,branch:f.branch,savedBranch:f.savedBranch,company:f.company,first_release:f.first_release,linked:f.linked,version:f.version,data:f.data,photoData:f.photoData}));}catch{}},
  recovered(){
    // Park unsynced text from a revoked branch for this session. It must neither
    // block new work nor be resubmitted under the employee's new default.
    try{
      const key=this.recoveryKey,raw=sessionStorage.getItem(key);
      if(raw){
        const saved=JSON.parse(raw);
        if(this.canWriteRow(saved))return saved;
        sessionStorage.setItem(key+":"+saved.branch,raw);
        sessionStorage.removeItem(key);
      }
      for(const branch of Cloud.writingBranches(Cloud.company)){
        const stash=key+":"+branch.name,held=sessionStorage.getItem(stash);
        if(!held)continue;
        const saved=JSON.parse(held);
        if(!this.canWriteRow(saved))continue;
        sessionStorage.setItem(key,held);
        sessionStorage.removeItem(stash);
        return saved;
      }
    }catch{}
    return null;
  },
  async restore(saved){
    await Promise.all([SharedDefaults.ready(),WebResources.loadDocumentFont()]);
    let row=this.rows.find(r=>r.id===saved.id);
    if(saved.version){
      try{
        const current=await Cloud.call("form_read",{company:saved.company||saved.data.companyId,id:saved.id});
        row={...row,...current,id:saved.id};
      }catch(error){
        if(![403,404].includes(error.status))throw error;
        sessionStorage.removeItem(this.recoveryKey);
        throw Error("لم تعد المسودة متاحة في حسابك.");
      }
    }
    if(!this.canWriteRow({...saved,company:saved.data.companyId||saved.company||Cloud.company.id}))throw Error("لا يمكنك حفظ هذه المسودة في فرعها السابق.");
    if(row && (row.published || row.version!==saved.version)){
      // Keep the user's text as a separate draft when another tab saved a newer version.
      saved=await FormPhotos.copyDraft(saved);
    }
    const sameRow=row?.id===saved.id?row:null;
    this.active={...sameRow,...saved,savedBranch:saved.savedBranch||sameRow?.branch,dirty:true};this.keep(this.active);this.edit();await this.flush();
  },
  canCorrect(form){
    return !!(form?.published&&!form.history_only&&this.canWriteRow(form)&&(form.can_edit_own||
      Cloud.brands.some(c=>c.id===form.company&&c.role==="administrator")||
      form.rejected_at&&this.canApprove(form)));
  },
  dirty(){
    const form=this.active;
    if(form?.revising){form.correctionDirty=true;this.status.textContent="تصحيح بانتظار الحفظ";return;}
    form.dirty=true;this.keep(form);clearTimeout(this.timer);
    if(form.saveConflict)return;
    this.status.textContent="جارٍ حفظ المسودة…";
    this.timer=setTimeout(()=>this.flush().catch(e=>this.status.textContent=e.message),500);
  },
  showSaveConflict(form){
    this.status.textContent=form.saveConflict.message;
    this.commands.append(this.button("حفظ التعديلات كمسودة جديدة",()=>{
      if(this.active===form)return FormPhotos.copyDraft(form).then(copy=>this.restore(copy));
    }));
  },
  async finishDraft(){
    const form=this.active;
    do{await this.flush();}while(this.active===form&&form?.dirty&&!form.published);
  },
  async flush(){
    clearTimeout(this.timer);const f=this.active;
    const write=async()=>{
      if(!f?.dirty||f.published)return;
      if(f.saveConflict)throw f.saveConflict;
      const data=clone(f.data),savedBranch=f.branch;f.dirty=false;
      const photoData={...f.photoData};
      try{const res=await Cloud.call("form_save",{id:f.id,branch:savedBranch,company:data.companyId,version:f.version,data,photoData});
        for(const id of Object.keys(photoData))if(f.photoData)delete f.photoData[id];
        f.version=res.version;f.company=data.companyId;f.savedBranch=savedBranch;
        if(this.active===f&&data.formSellerId&&Cloud.brands.find(b=>b.id===data.companyId)?.role!=="administrator"){
          const seller=this.content.querySelector('select[data-key="formSellerId"]');
          if(seller)seller.disabled=true;
        }
        const branch=this.content.querySelector('select[data-key="branch"]');
        if(this.active===f&&branch)this.configureBranch(branch,f);
        if(!f.dirty){sessionStorage.removeItem(this.recoveryKey);this.status.textContent="حُفظت المسودة";}else this.keep(f);}
      catch(e){
        f.dirty=true;
        if(e.status===409){
          e.message="تغيّرت نسخة الاستمارة على الخادم. يمكنك حفظ تعديلاتك كمسودة جديدة.";
          f.saveConflict=e;
          if(this.active===f)this.showSaveConflict(f);
        }
        throw e;
      }
    };
    const pending=this.tail.then(write);this.tail=pending.catch(()=>{});return pending;
  },
  get simplePhone(){
    const user=Cloud.account?.userId;
    if(!this.phonePreference||this.phonePreference.user!==user){
      let simple=false;
      try{simple=localStorage.getItem("form-simple:"+user)==="1";}catch{}
      this.phonePreference={user,simple};
    }
    return this.phonePreference.simple;
  },
  phoneFormControls(f,submit){
    this.mainNav.hidden=true;
    submit.className="form-phone-submit";
    this.utilities.append(submit);
    const toggle=this.el("button");
    toggle.type="button";toggle.className="form-mode-toggle";
    const caption=()=>{
      const simple=this.simplePhone;
      toggle.innerHTML=Archive.icon(simple?"grid":"clipboard");
      toggle.append(simple?"الوضع الكامل":"الوضع المبسّط");
    };
    toggle.onclick=()=>{
      if(this.active!==f)return;
      const pref=this.phonePreference;
      pref.simple=!pref.simple;
      try{localStorage.setItem("form-simple:"+pref.user,pref.simple?"1":"0");}catch{}
      this.content.replaceChildren(...FormPaper.editor(f,false));
      caption();
    };
    caption();this.commands.prepend(toggle);
  },
  edit(){
    const f=this.active,v=f.data,locked=!this.canWriteRow(f);
    if(locked)f.revising=false;
    const readOnly=locked||!!f.published&&!f.revising;
    if(!readOnly)Cloud.applyBranchBrand(v,f.branch);
    if(!readOnly && ["installment","exchange"].includes(v.contractType))syncInstallmentStart(v);
    this.listTicket=null;this.listing=false;this.shell(locked&&!f.published?"عرض المسودة":readOnly?"استمارة منشورة":"تعبئة استمارة","forms",async()=>{
      if(!f.revising||await Feedback.ask("مغادرة التصحيح قبل حفظه؟"))await this.open(this.formReturn||"forms");
    });
    this.bar.classList.add("bk-form-bar");
    this.status.textContent=readOnly?(f.approved?"معتمدة · "+(f.approved_by||""):"بانتظار الاعتماد"):"مسودة خاصة";
    if(locked&&!f.published)this.status.textContent="للعرض فقط · لا تملك صلاحية الكتابة في هذا الفرع";
    if(f.rejected_at)this.status.textContent="مرفوضة · "+f.rejection_note;
    if(f.saveConflict)this.showSaveConflict(f);
    const admin=Cloud.brands.find(c=>c.id===f.company)?.role==="administrator",manager=this.canApprove(f);
    let submit;
    if(f.revising){
      this.status.textContent="تصحيح النسخة المنشورة. تحتاج النسخة الجديدة إلى اعتماد.";
      submit=this.button("حفظ نسخة جديدة",()=>Activity.blocking("جارٍ نشر النسخة المعدّلة",async()=>{await Cloud.call("form_correct",{company:f.company,id:f.id,version:f.version,data:this.publication(v),photoData:f.photoData});await this.view(f);}));
      this.commands.append(this.button("إلغاء التعديل",()=>this.view(f)));
    }else if(readOnly&&f.published){
      if(!locked&&f.can_withdraw){
        const deadline=f.edit_until?" تنتهي مهلة إعادة النشر في "+this.time(new Date(f.edit_until))+".":"";
        this.commands.append(this.button("سحب إلى مسوداتي",()=>this.reviewAction(f,"form_withdraw","ستعود الاستمارة إلى مسوداتك ويُلغى اعتمادها."+deadline+" هل تريد سحبها؟")));
      }
      if(this.canCorrect(f))this.commands.append(this.button(f.can_edit_own?"تعديل استمارتي":"تصحيح الاستمارة",()=>{f.revising=true;this.edit();}));
      if(manager)this.commands.append(this.tool("سجل النسخ","history",()=>this.history(f)));
      if(this.canDeleteIssued(f))this.commands.append(this.tool("حذف الاستمارة","trash",()=>this.requestDelete([f],true)));
    }
    if(!readOnly&&!f.revising)submit=this.button("نشر",()=>Activity.blocking("جارٍ نشر الاستمارة",async()=>{
      this.publication(v);
      await this.finishDraft();
      if(!f.version){f.dirty=true;await this.flush();}
      await Cloud.call("form_publish",{id:f.id,company:f.company,version:f.version,data:this.publication(f.data)});
      this.active=null;this.formTab="published";await this.list();
    }));
    if(this.canCopyForm(f))this.commands.append(this.tool("كتابة نسخة جديدة","sheets",()=>this.copyForm(f)));
    if(!f.revising)this.commands.append(this.tool("طباعة","print",()=>this.singleOutput(0)),this.tool("تنزيل PDF","download",()=>this.singleOutput(1)));
    if(readOnly&&f.published&&!f.rejected_at&&this.canReview(f))this.commands.append(this.tool("مراجعة الاستمارة","check",()=>this.approval(f)));
    if(readOnly&&this.canOpenContract(f))this.commands.append(this.contractAction(f));
    if(readOnly&&f.linked&&f.approved&&!f.removed_at&&!f.rejected_at&&(this.canOpenContract(f)||manager)){
      const repeat=this.button(this.canOpenContract(f)?"إعادة كتابة عقد":"مراجعة العقود المرتبطة",()=>this.linkedContracts(f));
      repeat.className="form-contract-action";this.commands.append(repeat);
    }
    const [viewer]=FormPaper.editor(f,readOnly);
    if(submit){
      submit.title=submit.ariaLabel=submit.textContent;
      if(f.revising)submit.textContent="حفظ";
    }
    const controls=viewer.querySelector(":scope > nav");
    if(submit&&viewer.phone){
      this.phoneFormControls(f,submit);
    }else if(submit){
      viewer.classList.add("form-writing");
      submit.className="form-publish-pinned";
      controls.ariaLabel="نشر الاستمارة وتكبيرها";
      controls.prepend(submit);
    }
    if(controls){
      controls.className="bk-form-zoom";
      this.commands.append(controls);
    }
    this.showContent("form:"+f.id+":"+readOnly,viewer);
  },

  canOpenContract(f){
    const member=Cloud.account?.companies.find(c=>c.id===(f.company||f.data?.companyId));
    const kind=f.data?.contractType||f.kind;
    return member&&this.canWriteRow(f)&&f.published&&!f.rejected_at&&!f.removed_at&&!f.history_only&&
      Object.hasOwn(Archive.types,kind)&&Cloud.canCreateDocument({companyId:member.id,numberBranch:f.branch,
        contractType:kind,templateId:f.data?.templateId||f.templateId});
  },
  contractAction(f){
    const button=this.button(f.linked?"فتح العقد":"كتابة عقد",()=>this.convert(f));
    button.className="form-contract-action";return button;
  },
  async linkedContracts(f){
    const modal=this.el("dialog"),body=this.el("div"),company=f.company||f.data.companyId;
    const navigation=this.navigationRequest,controller=new AbortController();
    const active=()=>this.navigationRequest===navigation,current=()=>modal.open&&!controller.signal.aborted&&active();
    modal.className="review-dialog";
    modal.append(this.el("h2","العقود المرتبطة بالاستمارة"),body,this.button("إغلاق",()=>modal.close()));
    (this.panel.hidden?document.body:this.panel).append(modal);modal.onclose=()=>{controller.abort();modal.remove();};modal.showModal();
    const open=async row=>{
      const entry=await Cloud.getDocument(row.record,row.revision?"printed":"draft",row.revision,controller.signal);
      if(!current())return;
      if(!entry)throw Error("المستند لم يعد متاحاً.");
      modal.close();
      return row.revision?ArchiveOutput.view(entry):this.launchDocument("جارٍ فتح المسودة",ready=>Services.openEntry(entry,ready),active);
    };
    const load=async()=>{
      body.replaceChildren(Activity.indicator("جارٍ تحميل العقود"));
      try{
        const rows=await Cloud.call("repeat_list",{id:f.id,company},true,controller.signal);
        if(!current())return;
        body.replaceChildren();
        if(!rows.length)body.append(this.el("p","لا توجد عقود متاحة حالياً."));
        for(const row of rows){
          const line=this.el("section");line.append(this.el("strong",(row.revision?"عقد ":"مسودة ")+row.number));
          const action=(label,fn)=>line.append(this.button(label,async()=>{try{await fn();}catch(e){if(current())await Feedback.error(e);}}));
          if(this.canOpenContract(f)&&(row.revision||row.mine))action("فتح",()=>open(row));
          if(this.canOpenContract(f)&&row.revision)
            action("إعادة كتابة عقد",()=>this.repeatDraft(f.id,company,row,modal,current));
          if(row.pending){
            const t=row.pending,vehicle=v=>Array.isArray(v)?v.filter(Boolean).join(" · "):v;
            line.append(this.el("p",["المشتري: "+[t.buyer,t.identity,t.buyerCompany].filter(Boolean).join(" · "),
              "المركبة: "+vehicle(t.vehicle),t.exchangeVehicle&&"مركبة الاستبدال: "+vehicle(t.exchangeVehicle),
              "السعر: "+t.price+" د.ع.",t.exchangePayer&&(t.exchangePayer==="0"?"دافع الفرق: الطرف الأول":"دافع الفرق: الطرف الثاني")].filter(Boolean).join(" | ")));
            action("اعتماد هذه البيانات",async()=>{
              if(!await Feedback.ask("اعتماد بيانات الصفقة المعروضة للعقد "+row.number+"؟")||!current())return;
              await Cloud.call("repeat_approve",{id:f.id,company,record:row.record,terms:t});
              if(current())await load();
            });
          }
          body.append(line);
        }
      }catch(e){if(current())body.replaceChildren(this.el("p",e.message),this.button("إعادة المحاولة",load));}
    };
    await load();
  },
  async repeatDraft(id,company,source,modal,current){
    source.request??=crypto.randomUUID();
    const record=await Cloud.call("repeat_create",{id,company,record:source.record,revision:source.revision,request:source.request});
    if(!current())return;
    const entry=await Cloud.getDocument(record,"draft");
    if(!current())return;
    if(!entry)throw Error("تعذّر فتح المسودة. راجع العقود المرتبطة بالاستمارة.");
    const navigation=this.navigationRequest,active=()=>this.navigationRequest===navigation;
    modal.close();
    return this.launchDocument("جارٍ فتح العقد الجديد",ready=>Services.openEntry(entry,ready),active);
  },
  async convert(f){
    if(this.converting)return;
    if(!this.canOpenContract(f))throw Error("لا تملك صلاحية كتابة هذا العقد في الفرع المحدد.");
    this.converting=true;
    try{return await Activity.transition("conversion",f.linked?"جارٍ فتح العقد":"جارٍ إنشاء عقد من الاستمارة",()=>this.openConverted(f));}
    finally{this.converting=false;}
  },
  async openConverted(f){
    const ticket=this.beginNavigation();
    const company=f.company||f.data?.companyId;
    const {record,state}=await Cloud.call("form_convert",{id:f.id,company,version:f.version,prefix:""});
    if(ticket.aborted)return;
    if(state==="private")return Feedback.notice("العقد المرتبط مسودة خاصة بموظف آخر. يمكنك فتحه من هنا بعد إصداره.");
    if(!record)throw Error("العقد المرتبط غير متاح في أرشيفك.");
    const kind=state==="printed"?"printed":"draft";
    const entry=Cloud.documentPages?await Cloud.getDocument(record,kind,undefined,ticket):
      (await Cloud.archive(ticket,false)).entries.find(e=>e.id===kind+":"+record);
    if(ticket.aborted)return;
    if(!entry)throw Error("تعذّر العثور على العقد في سجلك. حدّث القائمة وحاول مجدداً.");
    if(state==="printed")return ArchiveOutput.view(entry);
    if(await this.leave(false)===false)return;
    const request=this.navigationRequest;
    await Services.openEntry(entry,()=>this.navigationRequest===request);
  },
  async singleOutput(mode){
    const f=this.active;if(!f.version)f.dirty=true;await this.flush();
    return this.output(mode,[{...f,company:f.data.companyId,sellerDisplay:f.sellerDisplay||f.seller_name||""}]);
  },
  formPrintFrame(parent,direct=false){
    const frame=this.el("iframe");frame.title=direct?"طباعة الفورمة":"معاينة طباعة الاستمارات";
    if(direct){frame.className="native-form-print";frame.tabIndex=-1;frame.setAttribute("aria-hidden","true");}
    parent.prepend(frame);
    const doc=frame.contentDocument,style=doc.createElement("style");
    style.textContent="@page{size:A4 portrait;margin:0}body{margin:0}img{display:block;width:210mm;height:297mm;break-after:page}img:last-child{break-after:auto}";
    doc.head.append(style);return frame;
  },
  async formSheetImage(sheet){
    const canvas=await FormPaper.draw(sheet,true,2);
    try{
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/png"));
      if(!blob)throw Error("تعذّر إعداد صفحة الاستمارة.");
      return blob;
    }finally{canvas.width=canvas.height=0;}
  },
  async appendPrintSheet(frame,blob,urls){
    const img=frame.contentDocument.createElement("img");
    img.src=URL.createObjectURL(blob);urls.push(img.src);
    frame.contentDocument.body.append(img);await img.decode();
  },
  async editorPublicationOptions(){
    const button=$("publishEditorForm"),note=$("paperPublishStatus"),label=button.querySelector("span");
    if(Services.changingCompany){
      button.hidden=true;note.hidden=true;
      try{await Services.changingCompany;}catch{return;}
      if(!$("paperActions").matches(":popover-open")&&!$("paperActions").closest(".workspace-menu[open]"))return;
    }
    const source=d,record=d.recordId,company=d.companyId,member=Cloud.formsReady&&Cloud.brands.find(b=>b.id===company);
    const eligible=member&&(member.role==="administrator"||["contracts","management"].includes(member.department))
      &&record&&!d.standaloneBook&&!d.repeatFormId&&!WorkspaceShell.previewContext;
    button.hidden=!eligible;note.hidden=true;
    if(!eligible){this.editorPublication=null;return;}
    let entry=this.editorPublication;
    if(!entry||entry.source!==source||entry.record!==record||entry.company!==company||entry.revision!==source.rewriteRevision)
      entry=this.editorPublication={source,record,company,revision:source.rewriteRevision};
    const current=()=>this.editorPublication===entry&&d===source&&d.companyId===company;
    button.disabled=!entry.state;label.textContent=entry.state?.published?"تحديث الفورمة المنشورة":"نشر الفورمة";
    try{
      if(!entry.state){
        entry.request??=Cloud.call("form_read",{company,editorRecord:record});
        const state=await entry.request;
        if(!current())return;
        if(typeof state?.available!=="boolean")throw Error("تعذّر التحقق من حالة الفورمة.");
        entry.state=state;
      }
      button.disabled=!entry.state.available;
      label.textContent=entry.state.published?"تحديث الفورمة المنشورة":"نشر الفورمة";
      if(!entry.state.available){
        note.textContent="لا يمكن تعديل الفورمة المرتبطة من هذا المستند.";
        note.hidden=false;
      }
    }catch(error){
      if(!current())return;
      entry.request=null;button.disabled=false;label.textContent="إعادة محاولة الاتصال";
      note.textContent=error.message;note.hidden=false;
    }
    if($("paperActions").matches(":popover-open"))UIPreferences.placeOverlay($("paperActions"),$("paperActionsToggle").getBoundingClientRect());
  },
  async publishEditorForm(){
    const entry=this.editorPublication,source=d;
    if(!entry?.state?.available||entry.source!==source||source.companyId!==entry.company)return;
    commitDocumentInput();
    const data=this.publication(source);
    const updating=!!entry.state.published;
    if(updating&&!await Feedback.ask("تحديث الفورمة المنشورة بهذه البيانات وإرسالها للاعتماد من جديد؟"))return;
    await Activity.blocking(entry.state.published?"جارٍ تحديث الفورمة":"جارٍ نشر الفورمة",async()=>{
      while(Services.changingCompany)await Services.changingCompany;
      if(d!==source||source.companyId!==entry.company||source.recordId!==entry.record)return;
      Services.saveCurrent(source);await Services.flush();
      // The form API accepts business fields. Keep print assets, signatures and tables out of the request.
      const payload=Object.fromEntries(Object.entries(data).filter(([key,value])=>
        ["string","number","boolean"].includes(typeof value)||["extras","cashPayments","bookValues"].includes(key)));
      let result;
      try{
        result=await Cloud.call("form_publish",{company:entry.company,editorRecord:entry.record,version:entry.state.version,editorRevision:entry.revision,data:payload});
      }catch(error){
        if(error.status===409){this.editorPublication=null;throw Error("تغيّرت نسخة العقد أو الفورمة. حدّث السجل ثم أعد المحاولة.");}
        throw error;
      }
      if(!result?.published)throw Error("تعذّر تأكيد نشر الفورمة.");
      entry.state=result;this.registerCache?.clear();
      if(d===source&&source.formSellerId){
        Services.bindFormSeller({id:source.formSellerId,name:source.formSellerName},true);
      }
      if(d===source)$("saveStatus").textContent=result.unchanged?"الفورمة المنشورة مطابقة للبيانات الحالية":
        updating?"تم تعديل الفورمة وهي بانتظار الاعتماد":"تم نشر الفورمة وهي بانتظار الاعتماد";
    });
  },
  async printEditorForm(){
    commitDocumentInput();
    const conflict=paymentConflict(d);if(conflict)throw Error(conflict);
    const form={data:External.freezeWaiverDate(clone(d)),branch:d.numberBranch||cfg.fixed.branch,sellerDisplay:d.formSellerName};
    const missing=this.sellerMessage(form.data);if(missing)throw Error(missing);
    this.releaseEditorPrint?.();
    const frame=this.formPrintFrame(document.body,true),urls=[];
    const release=()=>{
      frame.remove();urls.splice(0).forEach(url=>URL.revokeObjectURL(url));
      window.removeEventListener("pagehide",release);
      if(this.releaseEditorPrint===release)this.releaseEditorPrint=null;
    };
    this.releaseEditorPrint=release;window.addEventListener("pagehide",release,{once:true});
    try{
      await WebResources.loadDocumentFont();
      for(const sheet of FormPaper.layout(form)){
        const blob=await this.formSheetImage(sheet);
        if(!frame.isConnected)return;
        await this.appendPrintSheet(frame,blob,urls);
      }
      if(!frame.isConnected)return;
      const printer=frame.contentWindow;
      printer.addEventListener("afterprint",release,{once:true});printer.focus();printer.print();
    }catch(error){release();throw error;}
  },
  async output(mode,rows=this.rows.filter(r=>this.selected.has(r.id)),readForm=row=>Cloud.call("form_read",{id:row.id,company:row.company})){
    if(!rows.length)return;
    const dialog=this.el("dialog");dialog.className="forms-output";const caption=this.el("p","جارٍ تجهيز "+rows.length+" استمارة…");
    const urls=[],close=this.tool("إغلاق","close",()=>dialog.close());
    dialog.append(caption,close);(this.panel?.hidden===false?this.panel:document.body).append(dialog);
    dialog.onclose=()=>{urls.forEach(url=>URL.revokeObjectURL(url));dialog.remove();};dialog.showModal();
    try {
      await WebResources.loadDocumentFont();
      let pdf,frame;
      if(mode===0){
        frame=this.formPrintFrame(dialog);
      }else{await WebResources.pdf();pdf=await PDFLib.PDFDocument.create();}
      for(const row of rows){
        if(!dialog.open)return;
        const f=await readForm(row);
        const missing=!f.published&&(this.sellerMessage(f.data)||paymentConflict(f.data));if(missing)throw Error(missing);
        const snapshot={...row,...f,company:f.company||row.company,sellerDisplay:f.seller_name||f.sellerDisplay||row.sellerDisplay||"",approved_by:f.approved_by||row.approved_by};
        for(const sheet of FormPaper.layout(snapshot)){
          if(!dialog.open)return;
          const blob=await this.formSheetImage(sheet);
          if(!dialog.open)return;
          if(frame){
            await this.appendPrintSheet(frame,blob,urls);
          }else{
            const image=await pdf.embedPng(await blob.arrayBuffer()),page=pdf.addPage(PDFLib.PageSizes.A4);
            page.drawImage(image,{x:0,y:0,width:page.getWidth(),height:page.getHeight()});
          }
        }
      }
      if(!dialog.open)return;
      if(frame){
        caption.textContent="جاهز للطباعة";const print=()=>{frame.contentWindow.focus();frame.contentWindow.print();};
        dialog.prepend(this.tool("طباعة","print",print));print();return;
      }
      const file=new File([await pdf.save()],"استمارات.pdf",{type:"application/pdf"});
      if(!dialog.open)return;
      const save=()=>{const url=URL.createObjectURL(file),a=this.el("a");a.href=url;a.download=file.name;a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);};
      if(mode===1){save();dialog.close();return;}
      if(navigator.canShare?.({files:[file]})){caption.textContent="ملف PDF جاهز للمشاركة";dialog.prepend(this.tool("مشاركة الملف","share",async()=>{await navigator.share({files:[file],title:"استمارات"});dialog.close();}));}
      else{caption.textContent="احفظ الملف وأرسله من جهازك.";dialog.prepend(this.tool("تنزيل PDF","download",save));}
    }catch(error){caption.textContent=error.message;}
  }
};
