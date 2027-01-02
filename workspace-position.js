// Keep navigation in the tab. Resolve saved document IDs through the ordinary
// authorized readers on every reload, including when staff permissions change.
const WorkspacePosition={
  key:"contract-position-v1:"+location.pathname,
  init(){
    this.scope=Cloud.enabled?Cloud.accessScope():KEY;
    try{
      const visit=performance.getEntriesByType("navigation")[0]?.type;
      if(!new URLSearchParams(location.search).has("inbox")){
        const saved=JSON.parse(sessionStorage.getItem(this.key));
        // Firefox can report a tab reload as a new navigation. Only resume
        // the register on an ordinary visit, never a document or dialog.
        const sameTab=saved?.registerLogin&&saved.registerLogin===Cloud.tokens?.generation&&
          !location.search&&!location.hash&&!sessionStorage.getItem("open-company-draft");
        if(saved?.scope===this.scope&&(sameTab||["reload","back_forward"].includes(visit)))this.saved=saved.place;
      }
    }catch{}
    const capture=(leaving=false)=>{
      if(!startReady||!this.scope||this.restoring)return;
      if(!Cloud.restricted && !Services.home && App.mode==="fill") {
        if (leaving) commitDocumentInput();
        else flushInputPreview();
      }
      let place;
      try{
        place=this.capture();
        const registerLogin=Cloud.documentPages&&!Cloud.agent&&SalesForms.listing&&!SalesForms.panel.hidden&&
          !SalesForms.active&&!place.doc&&!place.design&&!place.archive&&!place.form&&!place.ownership&&
          !place.reader&&place.settings===undefined?Cloud.tokens?.generation:undefined;
        sessionStorage.setItem(this.key,JSON.stringify({scope:this.scope,place,registerLogin}));
      }catch{}
      if(!place)return;
      try{
        if(place.doc?.revision===d.rewriteRevision&&d.rewriteRevision&&place.doc.id===d.recordId)
          sessionStorage.setItem(this.editorKey,JSON.stringify({scope:this.scope,data:d}));
        else sessionStorage.removeItem(this.editorKey);
      }catch{}
    };
    window.addEventListener("pagehide",()=>capture(true));
    document.addEventListener("visibilitychange",()=>{if(document.hidden)capture();});
  },
  forget(){
    this.scope=this.saved=null;
    try{sessionStorage.removeItem(this.key);sessionStorage.removeItem(this.editorKey);}catch{}
  },
  get editorKey(){return this.key+":editor";},
  document(data){
    if(!data?.recordId)return null;
    const ref={id:data.recordId,company:data.companyId};
    if(data.rewriteRevision)ref.revision=data.rewriteRevision;
    if(Services.emptyRecord?.id===ref.id&&!Services.library.entries.some(e=>e.data.recordId===ref.id)){
      const keys=["number","numberBranch","contractType","templateId","standaloneBook","bookNoCompany","offlineNumber","contractDate","contractTime"];
      ref.reservation=Object.fromEntries(keys.map(k=>[k,data[k]]));
    }
    return ref;
  },
  capture(){
    const ui=SalesForms,design=WorkspaceShell.previewContext,settings=!$("settingsDrawer").hidden&&!WorkspaceShell.leavingSettings;
    const form=(ui.panel&&!ui.panel.hidden&&ui.active)||ui.settingsForm?.active||design?.form?.active;
    const editing=!Cloud.restricted&&(design?!design.tab&&!design.home:
      (!ui.panel||ui.panel.hidden)&&!ui.settingsReturn&&!Services.home);
    const p={tab:design?.tab||ui.settingsReturn||ui.currentTab,filters:ui.filtersByTab,formTab:ui.formTab,
      branch:ui.selectedBranches,scroll:ui.registerScroller?.scrollTop,collection:Workbench.archiveKind};
    if(p.tab==="home"&&Cloud.formsReady){
      p.desk={query:BakheetDesk.query,period:BakheetDesk.period,explicit:true};
    }
    if(editing)p.doc=this.document(design?.data||d);
    if(design||editing){
      p.page=App.page;p.zoom=$("zoom").value;p.canvas=$("canvas").scrollTop;
      p.previewOnly=document.body.classList.contains("preview-only");
    }
    if(design)p.design={scope:ContractTemplates.scopeKey(),fill:!!FillLayout.panel};
    if(form)p.form={id:form.id,company:form.company||form.data.companyId,branch:form.branch,new:!form.version&&!form.published,type:form.data.contractType,revising:!!form.revising,version:form.version,
      returnTab:ui.settingsForm?.tab||design?.form?.tab||ui.formReturn};
    if(form?.revising&&form.correctionDirty){
      p.form.correction={data:form.data,photoData:form.photoData,sellerDisplay:form.sellerDisplay};
    }
    if(settings)p.settings=WorkspaceShell.settingsView?.position()||"";
    const fields=document.querySelector("dialog[open][data-paper-scope]");
    if(fields)p.design={scope:fields.dataset.paperScope,fill:true};
    const archived=$("archiveViewer")?.open&&ArchiveOutput.entry;
    if(archived)p.archive={id:archived.data.recordId,revision:archived.cloudRevision,scroll:$("archiveViewBody").scrollTop};
    p.ownership=document.querySelector("dialog[open][data-ownership-id]")?.dataset.ownershipId;
    p.reader=!!document.querySelector(".reader-window[open]");
    const viewer=(form?ui.panel:editing?$("contractPaper"):null)?.querySelector("form-paper-viewer");
    if(viewer){
      const field=document.activeElement;
      p.paper={scale:FormPaper.scales.get(viewer.data),top:viewer.scrollHost.scrollTop,left:viewer.scrollHost.scrollLeft,
        field:viewer.contains(field)?field.dataset.key||field.closest(".paper-date")?.querySelector("[data-key]")?.dataset.key:undefined,
        datePart:viewer.contains(field)?field.dataset.datePart:undefined};
    }
    return p;
  },
  register(p){
    const ui=SalesForms;
    ui.formTab=p.formTab==="drafts"&&!Cloud.readOnlyForms?"drafts":
      p.formTab==="history"&&ui.managesBranches?"history":"published";
    // Single values come from tabs opened before the multi-select controls.
    const choices=value=>[...new Set((Array.isArray(value)?value:[value])
      .filter(item=>typeof item==="string"&&item.length&&item.length<=512))];
    ui.selectedBranches=choices(p.branch).filter(name=>Cloud.brands.some(c=>c.branches.some(b=>b.name===name))||p.filters?.archive?.collection==="banks"&&Cloud.bankBranches.includes(name));
    for(const tab of ["archive","forms","drafts"]){
      const from=p.filters?.[tab];if(!from)continue;
      const state=ui.filterState(tab);
      for(const k of ["query","collection","period","from","to","transferApproval","balance","signed","delivery"])
        if(typeof from[k]==="string")state[k]=from[k].slice(0,512);
      for(const key of ui.registerChoiceKeys)state[key]=choices(from[key]);
      // Restore an older saved "books > settlement" filter in the new register.
      if(tab==="archive"&&state.collection==="letters"&&state.kind.some(BookModels.isSettlementId)){
        if(state.kind.length===1)state.collection="settlements";
        state.kind=state.kind.filter(id=>!BookModels.isSettlementId(id));
      }
      if(state.period==="custom"){
        const month=typeof from.custom==="string"&&/^\d{4}-(0[1-9]|1[0-2])$/.test(from.custom)?from.custom:today().slice(0,7);
        state.period="range";state.from=month+"-01";
        state.to=new Date(Date.UTC(+month.slice(0,4),+month.slice(5),0)).toISOString().slice(0,10);
      }
      if(typeof from.desk?.title==="string"&&Array.isArray(from.desk.ids))
        state.desk={title:from.desk.title.slice(0,180),ids:choices(from.desk.ids)};
      state.filtersOpen=from.filtersOpen===true;
      if(Number.isSafeInteger(from.shown)&&from.shown>25&&from.shown%25===0)
        state.shown=from.shown;
    }
  },
  async form(ref){
    const ui=SalesForms;
    if(!Cloud.brands.some(c=>c.id===ref.company))return;
    const row=ui.rows.find(r=>r.id===ref.id&&r.company===ref.company),saved=ui.recovered();
    if(!row&&ref.new&&!Cloud.readOnlyForms){
      if(ref.branch&&!ui.canWriteRow(ref)){
        ui.status.textContent="لم تعد لديك صلاحية الكتابة في فرع هذه الفورمة.";
        return;
      }
      if(saved?.id===ref.id&&saved.version===0&&saved.data.companyId===ref.company)await ui.restore(saved);
      else if(!saved)ui.newForm(ref.id,ref.company,ref.type,ref.branch);
      return;
    }
    await ui.view(row||{id:ref.id,company:ref.company});
    const form=ui.active;
    if(ref.revising&&form?.id===ref.id&&form.data.companyId===ref.company&&form.version===ref.version&&ui.canCorrect(form)){
      if(ref.correction?.data?.companyId===ref.company){
        form.data=ref.correction.data;
        form.photoData=ref.correction.photoData;
        form.sellerDisplay=ref.correction.sellerDisplay;
        form.correctionDirty=true;
      }
      form.revising=true;ui.edit();
    }
    if(row?.mine&&ui.active&&!ui.active.published&&saved?.id===ref.id&&saved.version===ui.active.version&&saved.data.companyId===ref.company)
      await ui.restore(saved);
  },
  async openDocument(ref,lib){
    const ticket=SalesForms.listTicket;
    const selected=Cloud.documentPages?await Cloud.getDocument(ref.id,undefined,undefined,ticket):null;
    if(ticket!==SalesForms.listTicket||ticket?.aborted)return;
    const draft=Cloud.documentPages?(selected?.kind==="draft"?selected:null):lib.entries.find(e=>e.kind==="draft"&&e.data.recordId===ref.id);
    if(draft){
      if(Cloud.formsReady&&!Cloud.canEditDocument(draft)){
        SalesForms.status.textContent="لم تعد لديك صلاحية كتابة هذه المسودة. بقيت محفوظة في فرعها.";
        return;
      }
      return SalesForms.launchDocument("جارٍ استعادة المستند",active=>Services.openEntry(draft,active));
    }
    const issued=Cloud.documentPages?(selected?.kind==="printed"?selected:null):lib.entries.find(e=>e.kind==="printed"&&e.data.recordId===ref.id);
    if(issued){
      if(!Cloud.canEditDocument(issued))return ArchiveOutput.view(issued);
      let saved;
      if(ref.revision)try{
        const snapshot=JSON.parse(sessionStorage.getItem(this.editorKey));
        if(snapshot?.scope===this.scope)saved=snapshot.data;
      }catch{}
      if(ticket!==SalesForms.listTicket||ticket?.aborted)return;
      return Archive.rewrite(issued,saved?.recordId===ref.id&&saved.rewriteRevision===ref.revision?saved:null);
    }
    // An untouched document can resume from its template and selected branch.
    const r=ref.reservation;
    if(!r?.numberBranch||Cloud.enabled&&!Cloud.brands.some(c=>c.id===ref.company&&Cloud.writingBranches(c).some(b=>b.name===r.numberBranch))){
      if(Cloud.formsReady)SalesForms.status.textContent="المستند السابق لم يعد متاحاً في سجلك.";
      return;
    }
    const data=Object.assign(fresh(),r,{companyId:ref.company,initialCompanyId:ref.company,recordId:ref.id});
    if(Cloud.enabled&&r.number){
      try{await BranchNumbers.send(data,"verify",r.number);}
      catch(error){
        if(![403,409].includes(error.status))throw error;
        if(Cloud.formsReady)SalesForms.status.textContent="المستند السابق لم يعد متاحاً في سجلك.";
        return;
      }
    }
    if(data.standaloneBook){
      const id=Number(data.standaloneBook),book=BookModels.types().find(t=>t.id===id);
      if(!book)return;
      Object.assign(data,{pages:[id],bookTitle:book.name,bookBody:book.body||""});
      BookModels.applyDefaults(data);
    }
    const cached=await getDB("draft");
    const local=cached?.recordId===ref.id&&cached.companyId===ref.company&&cached.numberBranch===r.numberBranch?cached:null;
    return SalesForms.launchDocument("جارٍ استعادة المستند",active=>Services.openEntry({data:local||data},active,!local));
  },
  async resume(){
    if(!this.saved)return;
    document.documentElement.setAttribute("data-restoring-position","");
    try{await Activity.transition("resume","جارٍ استعادة مكانك",()=>this.restore());}
    finally{
      document.documentElement.removeAttribute("data-restoring-position");
      if(!document.querySelector("dialog[open]"))this.focus?.focus({preventScroll:true});
      this.focus=null;
    }
  },
  async restore(){
    const p=this.saved;if(!p)return;
    this.saved=null;this.restoring=true;
    if(p.tab==="home"&&!p.desk?.explicit&&!p.doc&&!p.form&&!p.design&&p.settings===undefined)p.tab="archive";
    const ui=SalesForms,hosted=Cloud.formsReady;
    let tab=Cloud.restricted?"forms":(["home","archive","drafts","forms"].includes(p.tab)?p.tab:"archive");
    try{
      if(hosted&&!Cloud.agent){
        this.register(p);
        if(tab==="home"&&p.desk?.period)ui.restoredPeriod=p.desk.period;
        await ui.open(tab);
        tab=ui.currentTab;
      }
      if(tab==="home"&&p.desk&&BakheetDesk.root?.isConnected){
        const view=p.desk;
        BakheetDesk.query=BakheetDesk.search.value=String(view.query||"").slice(0,250);
        BakheetDesk.paint();
      }
      if(!hosted&&["contracts","books","settlements","banks"].includes(p.collection)){Workbench.archiveKind=p.collection;Archive.refresh();Workbench.labels();}
      if(hosted&&!Cloud.agent&&p.form){
        await this.form(p.form);
        if(ui.active&&["home","archive","drafts","forms"].includes(p.form.returnTab))ui.formReturn=p.form.returnTab;
      }
      if(!Cloud.restricted){
        const library=(p.doc||p.archive)&&hosted&&tab==="forms"&&!Cloud.documentPages?await Cloud.archive():Services.library;
        if(p.doc)await this.openDocument(p.doc,library);
        if(p.settings!==undefined||p.design){
          if(hosted)await ui.settings(ui.panel.hidden?null:tab);else Workspace.open();
          const key=["new-contract","new-book"].includes(p.settings)?"design":p.settings;
          if(WorkspaceShell.options?.has(key))Workspace.tab(key);
          const scope=p.design?.scope,title=new Map(SheetLibrary.sources({drafts:true})).get(scope);
          if(!seed.offline&&title)await WorkspaceShell.startDesign(scope,title,p.page??null,!!p.design.fill);
        }
        if(!Services.home&&(!hosted||ui.panel.hidden)&&$("settingsDrawer").hidden){
          if([...$("zoom").options].some(o=>o.value===p.zoom)){$("zoom").value=p.zoom;App.zoom();}
          if(App.displayPages.some(page=>page.id===p.page)){$("pagePreview").value=String(p.page);App.changePage();}
          if(p.previewOnly&&!document.body.classList.contains("preview-only"))$("previewToggle").click();
          if(Number.isFinite(p.canvas))$("canvas").scrollTop=p.canvas;
        }
        if(p.archive){
          const ticket=ui.listTicket;
          const entry=Cloud.documentPages?await Cloud.getDocument(p.archive.id,"printed",undefined,ticket):
            library.entries.find(e=>e.kind==="printed"&&e.data.recordId===p.archive.id);
          if(entry&&ticket===ui.listTicket&&!ticket?.aborted){await ArchiveOutput.view(entry);
            const old=entry.history?.find(e=>e.cloudRevision&&e.cloudRevision===p.archive.revision);
            if(old)await ArchiveOutput.view(old,entry);
            $("archiveViewBody").scrollTop=p.archive.scroll||0;}
        }
      }
      if(p.ownership){
        const item=ui.displayedRows?.find(r=>r.ownership?.id===p.ownership)?.ownership||ui.agentRows?.find(r=>r.id===p.ownership);
        if(item)await ui.openOwnership(item,ui.displayedRows?.find(r=>r.ownership?.id===item.id)?.source);
      }
      if(p.paper){
        const viewer=(ui.active?ui.panel:$("contractPaper"))?.querySelector("form-paper-viewer");
        if(viewer){if(Number.isFinite(p.paper.scale))FormPaper.scales.set(viewer.data,Math.max(.1,Math.min(3,p.paper.scale)));
          viewer.resize();viewer.scrollHost.scrollTo(p.paper.left||0,p.paper.top||0);
          if(p.paper.field){
            const field=viewer.querySelector('[data-key="'+CSS.escape(p.paper.field)+'"]:not(:disabled)');
            this.focus=p.paper.datePart?field?.closest(".paper-date")?.querySelector('[data-date-part="'+CSS.escape(p.paper.datePart)+'"]')||field:field;
          }
        }
      }
      if(hosted&&!ui.panel.hidden)ui.registerScroller.scrollTop=p.scroll||0;
      if(p.reader&&hosted)WorkspaceShell.reader();
    }catch(error){
      if(hosted&&!Cloud.agent){await ui.open(tab);ui.status.textContent="تعذّرت استعادة المكان السابق. "+error.message;}
      else if(!Cloud.agent)await Services.showHome(true);
    }finally{this.restoring=false;}
  }
};
