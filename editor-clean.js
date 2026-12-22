class ContractEditor extends DocumentSceneRenderer {
  constructor() {
    super();
    this.mode = "fill";
    this.approved = null;
    this.temporaryDrafts = new Map();
    this.unreadDrafts = new Set();
    this.scene = null;
    this.page = 1;
    this.selection = new Set();
    this.history = [];
    this.future = [];
    this.gesture = null;
    this.editing = null;
    this.range = null;
    this.tableId = null;
    this.cells = [];
    this.scale = 1;
    this.loading = false;
    this.printing = false;
    this.draftQueue = Promise.resolve();
  }
  all() {
    return this.scene
      ? [
          ...this.scene.pages,
          ...(this.scene.companySheets || []),
          ...(this.scene.externalPages || []),
          ...(this.scene.exchangeTemplate ? [this.scene.exchangeTemplate] : []),
          ...(this.scene.transferLetter ? [this.scene.transferLetter] : []),
          ...(this.scene.cashTemplate ? [this.scene.cashTemplate] : []),
          ...(this.scene.scheduleTemplate ? [this.scene.scheduleTemplate] : []),
        ].flatMap((p) => p.nodes)
      : [];
  }
  node(id) {
    return this.current()?.nodes.find((n) => n.id === id) || this.all().find((n) => n.id === id);
  }
  pageOf(id) {
    const current = this.current();
    if (current?.nodes.some(n => n.id === id)) return current;
    const reference = this.scene?.companySheets?.find((p) =>
      p.nodes.some((n) => n.id === id),
    );
    if (reference) return reference;
    const external = this.scene?.externalPages?.find((p) =>
      p.nodes.some((n) => n.id === id),
    );
    if (external) return external;
    if (this.scene?.exchangeTemplate?.nodes.some((n) => n.id === id))
      return this.scene.exchangeTemplate;
    if (this.scene?.transferLetter?.nodes.some((n) => n.id === id))
      return this.scene.transferLetter;
    if (this.scene?.cashTemplate?.nodes.some((n) => n.id === id))
      return this.scene.cashTemplate;
    return this.scene?.scheduleTemplate?.nodes.some((n) => n.id === id)
      ? this.scene.scheduleTemplate
      : this.scene?.pages.find((p) => p.nodes.some((n) => n.id === id));
  }
  selected() {
    return [...this.selection].map((id) => this.node(id)).filter(Boolean);
  }
  element(id) {
    const selector = '[data-node="' + CSS.escape(id) + '"]';
    return $("pages").querySelector('.paper[data-page="' + this.page + '"] ' + selector) ||
      $("pages").querySelector(selector);
  }
  current(pageId = this.page) {
    if (!this.scene) return;
    const added=this.scene.pages.find(p=>p.addedFor && p.id===pageId);if(added)return added;
    const ref = !d.standaloneBook && ContractTemplates.find(d.templateId, this.scene)?.pages.find(r => r.id === pageId);
    if (ref) return ContractTemplates.resolve(this.scene, ref);
    if (CompanySheets.ids.includes(pageId))
      return this.scene.companySheets?.find((p) => p.id === pageId);
    if (pageId === 0) return this.scene.transferLetter;
    if (External.active())
      return this.scene.externalPages?.find((p) => p.id === pageId);
    if (pageId === 1 && d.contractType === "exchange")
      return this.scene.exchangeTemplate;
    if (pageId === 1 && d.contractType === "cash")
      return this.scene.cashTemplate;
    return (
      (pageId < 0
        ? this.scene?.scheduleTemplate
        : this.scene?.pages.find((p) => p.id === pageId)) ||
      (pageId === this.page ? this.scene?.pages[0] : undefined)
    );
  }
  checkpoint() {
    this.history.push(clone(this.scene));
    if (this.history.length > 35) this.history.shift();
    this.future = [];
  }
  persist() {
    if (this.mode !== "design") return;
    const payload = {
      version: 6,
      scene: clone(this.scene),
      printPages: [...d.pages],
      baseRevision: cfg.sharedRevision,
      scope: ContractTemplates.scopeKey(),
      updatedAt: Date.now(),
    };
    const scope = payload.scope;
    this.draftQueue = this.draftQueue.then(async () => {
      let persistent = false;
      try {
        // Keep an unread older draft intact until the user explicitly approves.
        if (this.unreadDrafts.has(scope)) this.temporaryDrafts.set(scope, payload);
        else {
          await putDB("designDraft:" + scope, payload);
          this.temporaryDrafts.delete(scope);
          persistent = !sessionStore;
        }
      } catch (error) {
        this.temporaryDrafts.set(scope, payload);
        Diagnostics.record("draft", Diagnostics.identify(error, "draft"));
      }
      if (this.mode === "design" && ContractTemplates.scopeKey() === scope)
        $("saveStatus").textContent = persistent ? "مسودة التصميم محفوظة" : this.temporaryDraftMessage();
    });
  }
  temporaryDraftMessage() {
    return "المسودة في هذه الصفحة مؤقتاً. أبقِها مفتوحة إلى حين اعتماد التصميم.";
  }
  async readDraft(scope) {
    if (this.temporaryDrafts.has(scope)) return this.temporaryDrafts.get(scope);
    try {
      const saved = await getDB("designDraft:" + scope);
      this.unreadDrafts.delete(scope);
      return saved;
    } catch (error) {
      if (!Cloud.enabled || error.diagnostic !== "storage") throw error;
      this.unreadDrafts.add(scope);
      Diagnostics.record("layouts", "storage");
      return null;
    }
  }
  async enter(current=()=>true) {
    if (seed.offline) return;
    if (this.mode === "design") return;
    await DocumentInk.ready();
    if(!current())return;
    Services.home = false;
    document.body.classList.remove("home-mode");
    $("homeScreen").hidden = true;
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
      await SharedDefaults.localDesignCache(()=>saveConfig());
    }
    if(!current())return;
    this.commitText();
    const approved = ContractTemplates.scoped(cfg.design || migrateLegacy(cfg));
    const scope = ContractTemplates.scopeKey();
    await this.draftQueue;
    const stored = await this.readDraft(scope);
    if(!current())return;
    const stale=stored?.baseRevision && stored.baseRevision!==cfg.sharedRevision;
    const useDraft=stored?.version===6 && stored.scope===scope && (!stale ||
      await Feedback.ask("عدّل مستخدم آخر التصميم بعد حفظ مسودتك. هل تريد فتح مسودتك للمراجعة؟ سيحلّ التصميم المعتمد محل النسخة المنشورة."));
    if(!current())return;
    this.approved = approved;
    if (useDraft) {
      this.scene = clone(stored.scene);
      if (stored.printPages)
        d.pages = [
          ...new Set([...d.pages, ...stored.printPages.filter((id) => id > 8)]),
        ];
    } else if (stored?.companies)
      this.scene = migrateLegacy(normalizeConfig(clone(stored)));
    else this.scene = clone(this.approved);
    this.mode = "design";
    this.phasePreview = null;
    editMode = true;
    this.history = [];
    this.future = [];
    this.selection.clear();
    this.tableId = null;
    document.body.classList.add("design-mode");
    $("editorPanel").hidden = false;
    $("settingsDrawer").hidden = true;
    $("shade").hidden = true;
    this.render();
    this.sheetBaseline=clone(useDraft?this.approved:this.scene);
    $("saveStatus").textContent = this.unreadDrafts.has(scope) && !useDraft ? "تعذّرت قراءة المسودة المحلية. فُتحت النسخة المعتمدة، وستبقى تعديلاتك في هذه الصفحة حتى الاعتماد."
      : sessionStore || this.temporaryDrafts.has(scope) ? this.temporaryDraftMessage()
      : useDraft && stored.recovered ? "استُرجع تعديلك المحلي. اضغط اعتماد لنشره لكل المستخدمين." : "تعديلاتك مسودة حتى الاعتماد";
  }
  leave() {
    this.commitText();
    if (this.gesture) this.cancelGesture();
    this.persist();
    this.mode = "fill";
    editMode = false;
    this.scene = clone(this.approved || cfg.design);
    this.approved = null;
    this.selection.clear();
    this.tableId = null;
    this.cells = [];
    document.body.classList.remove("design-mode");
    $("editorPanel").hidden = true;
    render({persist:false});
    WorkspaceShell.restorePreview();
  }
  async approve() {
    if(this.approving || this.mode!=="design")return;
    this.approving=true;
    try {
      await Activity.blocking("جارٍ اعتماد التصميم",()=>this.publishDesign());
      WorkspaceShell.options?.get("design")?.querySelector("summary")?.focus({preventScroll:true});
    } catch(error) {
      await Feedback.error(error);
    } finally {this.approving=false;}
  }
  async publishDesign() {
    this.commitText();
    if (this.gesture) this.cancelGesture();
    this.persist();
    await this.draftQueue;
    SharedDefaults.requirePublisher();
    // The hosted service also preserves each approved version if this cache is full.
    await SharedDefaults.localDesignCache(()=>putDB("beforeApprovalBackup", {
      config: clone(cfg),
      time: Date.now(),
    }));
    const scene = clone(this.scene);
    const originalDesign=cfg.design;
    const scope=ContractTemplates.scopeKey();
    ContractTemplates.stamp(scene,this.sheetBaseline||this.approved,originalDesign,scope);
    const originalExtraPages = cfg.extraPages;
    const layout={approvedLayout:true};
    for(const key of ContractTemplates.layoutKeys)if(scene[key]!==undefined)layout[key]=clone(scene[key]);
    if(layout.contractTemplates)layout.contractTemplates=layout.contractTemplates.filter(t=>
      scope==="contract:"+t.id||!SheetLibrary.pending("contract:"+t.id,originalDesign));
    // Distribute a new book on its first approval only. Never resubmit the
    // branch defaults on edits or lose them when approval fails.
    const draft=originalDesign.documentLayouts?.[scope];
    if(draft?.approvedLayout===false&&draft.initialBranches)layout.initialBranches=draft.initialBranches;
    cfg.design={...originalDesign,documentLayouts:{...originalDesign.documentLayouts,[scope]:layout}};
    cfg.extraPages = scene.pages
      .filter((p) => p.id > 8 && !p.addedFor)
      .map((p) => ({ id: p.id, name: p.name }));
    try {
      await saveConfig(scope);
      delete layout.initialBranches;
    } catch (error) {
      cfg.design = originalDesign;
      cfg.extraPages = originalExtraPages;
      throw error;
    }
    this.approved = scene;
    await this.draftQueue;
    this.unreadDrafts.delete(scope);
    try {
      await removeDB("designDraft:" + scope);
      this.temporaryDrafts.delete(scope);
    } catch { this.temporaryDrafts.set(scope, null); }
    this.mode = "fill";
    editMode = false;
    this.scene = clone(scene);
    this.selection.clear();
    this.tableId = null;
    this.cells = [];
    document.body.classList.remove("design-mode");
    $("editorPanel").hidden = true;
    ContractPaper.data=null;
    render({persist:false});
    $("saveStatus").textContent = "حُفظت مراجعة التصميم";
    WorkspaceShell.restorePreview(true);
  }

  undo(redo = false) {
    this.commitText();
    const from = redo ? this.future : this.history,
      to = redo ? this.history : this.future;
    if (!from.length) return;
    to.push(clone(this.scene));
    this.scene = from.pop();
    this.selection = new Set([...this.selection].filter((id) => this.node(id)));
    this.cells = [];
    this.tableId = null;
    this.render();
    this.persist();
  }
  render({persist = true} = {}) {
    if (!d || (Cloud.formsReady && Services.home && this.mode==="fill" && !this.printing)) return;
    if (!this.scene) {
      this.scene = ContractTemplates.scoped(cfg.design || migrateLegacy(cfg));
    } else if (this.mode === "fill" && cfg.design)
      this.scene = ContractTemplates.scoped(cfg.design);
    if (!this.scene) return;
    if (persist && startReady && this.mode === "fill") saveDraft();
    Services.upgradeScene(this.scene);
    const scroll = $("canvas").scrollTop;
    this.scale = this.zoomScale();
    const balance = calculate(d);
    const { papers, displayPages } = this.documentPages(
      this.scene,
      this.mode === "design" && !this.printing,
      undefined,
      false,
      balance,
    );
    // Give the new sheets their final size before inserting them into the layout.
    const zoom = this.printing ? 1 : this.scale;
    for (const paper of papers.children) paper.style.zoom = zoom;
    $("pages").replaceChildren(papers);
    this.displayPages = displayPages;
    // Editing, pasting, deleting and undoing render the scene directly, without
    // going through the normal data entry refresh.
    if(this.mode==="design" && d.standaloneBook && Workbench.ready && !this.printing)
      Workbench.form();
    if (!this.displayPages.some((p) => p.id === this.page))
      this.page = this.displayPages[0]?.id ?? 1;
    this.updatePages();
    this.drawSelection();
    this.inspector();
    this.activePhasePreview=this.phasePreview??balance.phase;
    this.layers();
    TransferLetter.decorate(d, balance);
    ContractFiles.paintTransferQrAction();
    Workspace.markMissing(balance);
    Workspace.paymentRows();
    if(document.activeElement!==$("contractNumber"))$("contractNumber").value=d.numberUnconfirmed?d.numberRequest:d.number;
    $("contractNumber").placeholder=d.recordId && !d.number?"بانتظار الحجز":"تلقائي";
    $("contractNumber").toggleAttribute("readonly",!d.recordId || this.mode==="design");
    if(!d.numberUnconfirmed)$("contractNumber").removeAttribute("aria-invalid");
    $("validation").textContent = [...(d.standaloneBook ? [] : balance.errors), ...Services.formulaErrors].join(
      "\n",
    );
    $("canvas").scrollTop = scroll;
  }
  zoomScale() {
    const value = $("zoom").value;
    return value === "fit"
      ? Math.min(1, Math.max(0.25, ($("canvas").clientWidth - 50) / (210 * MM)))
      : Number(value) || 1;
  }
  zoom() {
    this.scale = this.zoomScale();
    document
      .querySelectorAll(".paper")
      .forEach((p) => (p.style.zoom = this.printing ? 1 : this.scale));
    this.drawSelection();
  }
  updatePages() {
    const signature=JSON.stringify([this.page,d.noWarranty,TransferLetter.paidInFull(d),this.displayPages.map(p=>[p.id,p.name,Schedule.enabled(p.id)])]);
    if(this.railSignature===signature && $("selectAllPages")){
      applyPageVisibility();
      return;
    }
    this.railSignature=signature;
    const old = $("pagePreview").value;
    $("pagePreview").replaceChildren(new Option("كل الصفحات", "all"));
    for (const [index, p] of this.displayPages.entries())
      $("pagePreview").add(
        new Option(
          index + 1 + " · " + (p.id === 2 ? "الضمان" : p.name),
          String(p.id),
        ),
      );
    $("pagePreview").value = this.displayPages.some((p) => String(p.id) === old)
      ? old
      : "all";
    $("pageRail").replaceChildren();
    ContractFiles.rail();
    for (const [index, p] of this.displayPages.entries()) {
      const row = document.createElement("div");
      row.dataset.page=String(p.id);
      row.className = "page-item" + (p.id === this.page ? " active" : "");
      const button = document.createElement("button");
      button.innerHTML =
        '<span class="page-thumb">' +
        (index + 1) +
        "</span><small>" +
        esc(p.id === 2 ? "الضمان" : p.name) +
        "</small>";
      if (p.id === this.page) button.setAttribute("aria-current", "page");
      button.onclick = () => {
        this.commitText();
        $("pagePreview").value = String(p.id);
        this.changePage();
      };
      const check = document.createElement("input");
      check.type = "checkbox";
      check.checked = Schedule.enabled(p.id);
      check.disabled = d.noWarranty && [2, 5].includes(p.id);
      check.title = "تضمين الصفحة في الطباعة";
      check.onchange = () => {
        if (p.addedFor) {
          const skip=new Set(d.omittedSheets.split(",").filter(Boolean)); if(check.checked)skip.delete(String(p.id));else skip.add(String(p.id)); d.omittedSheets=[...skip].join(",");
        } else if (p.id === 0 && TransferLetter.paymentContract(d)) {
          TransferLetter.setPaymentSelection(d, check.checked);
          return render();
        } else if (p.id === 0) d.skipTransferLetter = !check.checked;
        else if (CompanySheets.ids.includes(p.id)) {
          const skip = new Set(
            (d.skipCompanySheets || "").split(",").filter(Boolean),
          );
          if (check.checked) skip.delete(String(p.id));
          else skip.add(String(p.id));
          d.skipCompanySheets = [...skip].join(",");
        } else if (p.id < 0) {
          const skip = new Set(
            (d.skipSchedule || "").split(",").filter(Boolean),
          );
          if (check.checked) skip.delete(String(p.id));
          else skip.add(String(p.id));
          d.skipSchedule = [...skip].join(",");
        } else
          d.pages = check.checked
            ? [...new Set([...d.pages, p.id])]
            : d.pages.filter((v) => v !== p.id);
        applyPageVisibility();
        Workspace.markMissing(calculate(d));
        saveDraft();
      };
      row.append(button, check);
      $("pageRail").append(row);
    }
    applyPageVisibility();
  }
  changePage() {
    this.commitText();
    if ($("pagePreview").value !== "all")
      this.page = Number($("pagePreview").value);
    this.selection.clear();
    this.cells = [];
    this.tableId = null;
    applyPageVisibility();
    this.updatePages();
    const target = $("pages").querySelector('[data-page="' + this.page + '"]');
    if (target)
      $("canvas").scrollTop +=
        target.getBoundingClientRect().top -
        $("canvas").getBoundingClientRect().top -
        45;
    this.inspector();
    this.layers();
    this.drawSelection();
  }
  select(id, toggle = false) {
    const p = this.pageOf(id);
    if (!p) return;
    if (this.current() !== p) {
      this.selection.clear();
      this.page = p.id;
    }
    if (toggle) {
      if (this.selection.has(id)) this.selection.delete(id);
      else this.selection.add(id);
    } else if (!this.selection.has(id) || this.selection.size === 0)
      this.selection = new Set([id]);
    this.tableId = null;
    this.cells = [];
    this.drawSelection();
    this.inspector();
    this.layers();
  }
  bounds(nodes = this.selected()) {
    if (!nodes.length) return null;
    const left = Math.min(...nodes.map((n) => n.x)),
      top = Math.min(...nodes.map((n) => n.y)),
      right = Math.max(...nodes.map((n) => n.x + n.w)),
      bottom = Math.max(...nodes.map((n) => n.y + n.h));
    return { x: left, y: top, w: right - left, h: bottom - top };
  }
  drawSelection() {
    TableTools.clear();
    const layer = $("selectionLayer");
    if (!layer) return;
    layer.replaceChildren();
    document
      .querySelectorAll(".scene-node.is-selected")
      .forEach((el) => el.classList.remove("is-selected"));
    if (this.mode !== "design" || this.editing) return;
    const nodes = this.selected();
    if (!nodes.length) return;
    nodes.forEach((n) => this.element(n.id)?.classList.add("is-selected"));
    const paper = document.querySelector(
      '.paper[data-page="' + this.page + '"]',
    );
    if (!paper || !paper.getClientRects().length) return;
    const pr = paper.getBoundingClientRect(),
      bounds = this.bounds(),
      unit = pr.width / 210,
      canvas = $("canvas").getBoundingClientRect();
    const rect = {
      x: pr.left + bounds.x * unit,
      y: pr.top + bounds.y * unit,
      w: bounds.w * unit,
      h: bounds.h * unit,
    };
    if (rect.y + rect.h < canvas.top || rect.y > canvas.bottom) return;
    layer.style.clipPath =
      "inset(" +
      canvas.top +
      "px " +
      (innerWidth - canvas.right) +
      "px " +
      (innerHeight - canvas.bottom) +
      "px " +
      canvas.left +
      "px)";
    if (this.gesture?.guideX != null) {
      const guide = document.createElement("div");
      guide.className = "vertical-snap-guide";
      Object.assign(guide.style, {
        left: pr.left + this.gesture.guideX * unit + "px",
        top: pr.top + "px",
        height: pr.height + "px",
      });
      layer.append(guide);
    }
    const box = document.createElement("div");
    box.className = "selection-box";
    Object.assign(box.style, {
      left: rect.x + "px",
      top: rect.y + "px",
      width: rect.w + "px",
      height: rect.h + "px",
    });
    for (const h of ["nw", "n", "ne", "e", "se", "s", "sw", "w"]) {
      const button = document.createElement("button");
      button.className = "selection-handle handle-" + h;
      button.dataset.resize = h;
      button.setAttribute("aria-label", "تغيير الحجم " + h);
      box.append(button);
    }
    const label = document.createElement("span");
    label.className = "selection-label";
    label.textContent =
      nodes.length > 1 ? nodes.length + " عناصر" : nodes[0].name;
    box.append(label);
    layer.append(box);
    TableTools.refresh();
  }
  layers() {
    $("layersList").replaceChildren();
    if(this.mode!=="design"){
      if(this.phaseButton)this.phaseButton.hidden=true;
      return;
    }
    if(!this.phaseButton){
      this.phaseButton=document.createElement("button");
      this.phaseButton.type="button";
      this.phaseButton.id="designPhasePreview";
      $("layoutPrint").after(this.phaseButton);
      this.phaseButton.onclick=()=>{
        this.commitText();
        this.phasePreview=!this.activePhasePreview;
        this.selection.clear();
        this.render();
      };
    }
    const stageButton=this.phaseButton,nodes=this.current()?.nodes||[];
    stageButton.hidden=!nodes.some(n=>n.condition==="phase");
    const phase=this.activePhasePreview;
    stageButton.setAttribute("aria-pressed",String(!!phase));
    stageButton.textContent=phase?"عرض القسط العادي":"عرض المرحلتين";
    for (const n of nodes.filter(n=>
      n.condition==="phase"?phase:n.condition!=="standard"||!phase).sort(
      (a, b) => (b.z || 0) - (a.z || 0),
    )) {
      const button = document.createElement("button");
      button.className =
        "layer-item" + (this.selection.has(n.id) ? " active" : "");
      button.textContent =
        { text: "T", image: "▧", shape: "◇", table: "▦" }[n.type] +
        "  " +
        n.name;
      button.onclick = (e) => {
        this.commitText();
        const toggle=e.ctrlKey||e.metaKey;
        if (!toggle) this.selection.clear();
        this.select(n.id, toggle);
      };
      $("layersList").append(button);
    }
  }
  inspector() {
    const nodes = this.selected(),
      n = nodes[0],
      single = nodes.length === 1;
    const textNodes=nodes.filter(item=>item.type!=="image");
    $("editorCopy").disabled=!nodes.length;
    const editable=single && ["text","shape"].includes(n.type);
    const tools=$("toolbar").querySelector(".design-tools");
    for(const [action,enabled] of Object.entries({undo:this.history.length,redo:this.future.length,delete:nodes.length,duplicate:nodes.length&&!nodes.some(x=>x.binding==="documentQR")})){
      tools.querySelector('[data-action="'+action+'"]').disabled=!enabled;
    }
    for(const button of $("geometryPanel").querySelectorAll('[data-action^="align"]'))button.disabled=nodes.length<2;
    $("aspectLock").disabled=!single;
    $("aspectLock").indeterminate=!single && nodes.some(x=>x.lockAspect);
    $("textPanel").querySelector('[data-action="editText"]').disabled=!editable;
    $("insertVariable").disabled=!editable;
    for(const button of $("textPanel").querySelectorAll("[data-valign]")){
      const active=textNodes.length>0 && textNodes.every(x=>button.dataset.align===(x.align||(x.type==="shape"?"center":"right")) &&
        button.dataset.valign===(x.verticalAlign||(x.type==="shape"||x.vehicleCell?"middle":"top")));
      button.classList.toggle("active",active);button.setAttribute("aria-pressed",String(active));
    }
    $("selectionCount").textContent = nodes.length
      ? nodes.length + " محدد"
      : "";
    BoxAppearance.sync(nodes);
    const opacity = document.querySelector('[data-prop="opacity"]');
    opacity.closest("label").hidden =
      !nodes.length ||
      nodes.some((item) => item.type === "text" || item.type === "table");
    opacity.dir = "ltr";
    opacity.setAttribute(
      "aria-valuetext",
      Math.round((n?.opacity ?? 1) * 100) + "% عتامة",
    );
    const mixedOpacity=nodes.some(item=>(item.opacity??1)!==(n?.opacity??1));
    opacity.closest("label").querySelector("output").textContent =
      mixedOpacity?"—":Math.round((n?.opacity ?? 1) * 100) + "%";
    TableTools.refresh();
    $("emptySelection").hidden = !!n;
    $("geometryPanel").hidden = !n;
    for (const [id, type] of [
      ["textPanel", "text"],
      ["imagePanel", "image"],
      ["tablePanel", "table"],
    ])
      $(id).hidden =
        !single ||
        (n.type !== type && !(type === "text" && n.type === "shape"));
    $("appearancePanel").hidden =
      !n || nodes.every((item) => item.type === "image");
    const qr=single && n.binding==="documentQR";
    if(qr)$("imagePanel").hidden=true;
    const qrSettings=$("selectedQRSettings");if(qrSettings)qrSettings.hidden=!qr;
    const textNode = nodes.find((item) =>
      ["text", "shape", "table"].includes(item.type),
    );
    if (!single && textNode) {
      $("textPanel").hidden = false;
      $("fontFamily").value = CONTRACT_FONT;
      const sameTextValue = key => {
        const values = nodes.filter(item => item.type !== "image").map(item => EditorSettings.display(key, item[key]));
        return values.every(value => value === values[0]) ? values[0] : "";
      };
      $("fontSize").value = sameTextValue("fontSize");
      $("fontColor").value = this.hex(textNode.color || "#172c35");
      $("lineHeight").value = sameTextValue("lineHeight");
      $("variableLabel").disabled = true;
    }
    const overflowing = nodes.some(item => {
      if (!["text", "shape"].includes(item.type)) return false;
      const box = this.element(item.id), body = box?.querySelector(".node-content");
      return body && body.offsetHeight > body.parentElement.clientHeight + 1;
    });
    $("textOverflowHint").hidden = !overflowing;
    $("fitTextHeight").hidden = !single || n?.type !== "text" || !!n.lockAspect;
    if (!n) return;
    for (const button of document.querySelectorAll("[data-format]")) {
      const pair = {
        bold: ["weight", "700"],
        italic: ["fontStyle", "italic"],
        underline: ["textDecoration", "underline"],
        strikeThrough: ["textDecoration", "line-through"],
      }[button.dataset.format];
      const active=!!pair && textNodes.length>0 && textNodes.every(item=>String(item[pair[0]])===pair[1] &&
        (button.dataset.format!=="underline"||item.underlineEnabled!==false));
      button.classList.toggle("active",active);button.setAttribute("aria-pressed",String(active));
    }
    const bounds = this.bounds();
    const geometry = EditorSettings.geometry(bounds, nodes);
    $("nodeName").value = single ? n.name : "مجموعة عناصر";
    $("nodeName").disabled = !single;
    for (const input of document.querySelectorAll("[data-prop]")) {
      const key = input.dataset.prop;
      const rule = geometry[key] || EditorSettings.text[key];
      if (rule) EditorSettings.input(input, rule);
      let value = geometry[key] ? roundMM(bounds[key]) : rule ? EditorSettings.display(key, n[key]) : n[key];
      if (!geometry[key] && input.type === "number" &&
          nodes.some(item => EditorSettings.display(key, item[key]) !== value)) value = "";
      if (value == null && input.tagName === "SELECT") value = input.options[0]?.value;
      if (input.type === "color") value = this.hex(value || "#ffffff");
      if (value != null)
        input.value = typeof value === "number" ? roundMM(value) : value;
      input.disabled =
        !single &&
        ![
          "x",
          "y",
          "w",
          "h",
          "fill",
          "stroke",
          "strokeWidth",
          "underlineWidth",
          "radius",
          "dash",
          "decorationColor",
          "opacity",
        ].includes(key);
    }
    $("aspectLock").checked = single ? !!n.lockAspect : false;
    $("noFill").checked = !n.fill || n.fill === "transparent";
    if (single) {
      $("fontFamily").value = CONTRACT_FONT;
      $("fontSize").value = EditorSettings.display("fontSize", n.fontSize);
      $("fontColor").value = this.hex(n.color || "#172c35");
      $("lineHeight").value = EditorSettings.display("lineHeight", n.lineHeight);
      $("textAlign").value = n.align || "right";
      if (n.type === "image"&&!qr) Images.options();
      const vars = $("insertVariable");
      vars.replaceChildren(new Option("اختر الخانة…", ""));
      for (const key of Object.keys(ctx))
        if (
          ![
            "extras",
            "pages",
            "customerPhoto",
            "updatedAt",
            "recordId",
          ].includes(key)
        )
          vars.add(
            new Option(
              FieldStudio.label(key,undefined,cfg,this.scene) +
                " · " +
                key,
              key,
            ),
          );
      const token = String(n.html || "").match(/\{\{(\w+)\}\}/)?.[1];
      $("variableLabel").value = token
        ? FieldStudio.label(token,undefined,cfg,this.scene)
        : "";
      $("variableLabel").disabled = !token;
    }
  }
  hex(color) {
    if (/^#[0-9a-f]{6}$/i.test(color)) return color;
    const m = String(color).match(/\d+/g);
    return m && m.length >= 3
      ? "#" +
          m
            .slice(0, 3)
            .map((v) => Number(v).toString(16).padStart(2, "0"))
            .join("")
      : "#ffffff";
  }
  property(key, value, related) {
    this.commitText();
    const nodes = this.selected();
    if (!nodes.length) return;
    const isGeometry = ["x", "y", "w", "h"].includes(key);
    const bounds = isGeometry ? this.bounds(nodes) : null;
    const rule = isGeometry ? EditorSettings.geometry(bounds, nodes)[key] : EditorSettings.text[key];
    if (rule) {
      value = EditorSettings.number(value, rule);
      if (value === null || (isGeometry && value === bounds[key])) return this.inspector();
    }
    this.checkpoint();
    if (isGeometry) {
      const b = {
          ...bounds,
          [key]: value,
        },
        lock = nodes.length === 1 && nodes[0].lockAspect;
      if (lock && key === "w") b.h = (b.w * bounds.h) / bounds.w;
      if (lock && key === "h") b.w = (b.h * bounds.w) / bounds.h;
      for (const n of nodes) {
        n.x = roundMM(b.x + ((n.x - bounds.x) * b.w) / bounds.w);
        n.y = roundMM(b.y + ((n.y - bounds.y) * b.h) / bounds.h);
        n.w = roundMM((n.w * b.w) / bounds.w);
        n.h = roundMM((n.h * b.h) / bounds.h);
      }
    } else
      for (const n of nodes) {
        if (
          n.type === "image" &&
          [
            "fontSize",
            "fontFamily",
            "color",
            "weight",
            "fontStyle",
            "textDecoration",
            "align",
            "highlight",
            "lineHeight",
          ].includes(key)
        )
          continue;
        n[key] = value;
        if (related) Object.assign(n, typeof related === "function" ? related(n) : related);
        const styleKey=key==="weight"?"fontWeight":key==="decorationColor"?"textDecorationColor":key;
        if (Array.isArray(n.tokenRich?.runs) && ["fontSize","fontFamily","color","fontWeight","fontStyle","textDecorationColor","textDecoration"].includes(styleKey))
          for (const r of n.tokenRich.runs) if (r?.style) delete r.style[styleKey];
        if (
          ["weight", "fontStyle", "textDecoration", "decorationColor"].includes(
            key,
          ) &&
          n.html
        ) {
          const temp = document.createElement("div");
          temp.innerHTML = safeMarkup(n.html, n.type === "table");
          const cssKey =
            key === "weight"
              ? "fontWeight"
              : key === "decorationColor"
                ? "textDecorationColor"
                : key;
          temp.querySelectorAll("*").forEach((el) => {
            el.style[cssKey] = "inherit";
          });
          if (key === "textDecoration")
            temp
              .querySelectorAll("u,s,strike")
              .forEach((el) => el.replaceWith(...el.childNodes));
          n.html = temp.innerHTML;
        }
        if (["fontSize", "fontFamily", "color"].includes(key) && n.html) {
          const temp = document.createElement("div");
          temp.innerHTML = safeMarkup(n.html, n.type === "table");
          temp.querySelectorAll("*").forEach((el) => (el.style[key] = ""));
          n.html = temp.innerHTML;
        }
      }
    if(key!=="x"&&key!=="y")for(const n of nodes)SmartTables.sync(n);
    this.render();
    this.persist();
  }
  pointerDown(e) {
    if (this.mode !== "design" || e.button !== 0) return;
    if (e.target.closest("#boxColorPalette,.box-color-tools")) return;
    const handle = e.target.closest("[data-resize]");
    if (handle) {
      e.preventDefault();
      this.commitText();
      this.beginGesture(e, handle.dataset.resize);
      return;
    }
    const el = e.target.closest("#pages [data-node]");
    const sheet = e.target.closest("#pages .paper");
    if (this.editing) {
      if (
        this.editing.element.contains(e.target) ||
        e.target.closest("#textTools,#insertVariable")
      )
        return;
      this.commitText();
    }
    if (el && sheet && this.page !== Number(sheet.dataset.page)) {
      this.page = Number(sheet.dataset.page);
      this.selection.clear();
      this.tableId = null;
      this.cells = [];
      $("pagePreview").value = sheet.dataset.page;
      this.updatePages();
    }
    // pointerdown prevents the default focus transfer. Don't leave Delete
    // targeting a previously used property editor after selecting a box.
    if(sheet && document.activeElement?.matches("input,textarea,select"))document.activeElement.blur();
    const target = el && this.node(el.dataset.node);
    const background =
      target && (target.z <= -45 || (target.w >= 205 && target.h >= 275));
    if (
      sheet &&
      (!el ||
        e.shiftKey ||
        (background &&
          !this.selection.has(target.id) &&
          !e.ctrlKey &&
          !e.metaKey))
    ) {
      e.preventDefault();
      const paperId = Number(sheet.dataset.page),
        rect = sheet.getBoundingClientRect(),
        unit = rect.width / 210;
      const saved = this.page === paperId ? [...this.selection] : [];
      this.page = paperId;
      this.tableId = null;
      this.cells = [];
      this.gesture = {
        marquee: true,
        pointer: e.pointerId,
        sheet,
        saved,
        add: e.ctrlKey || e.metaKey,
        x: (e.clientX - rect.left) / unit,
        y: (e.clientY - rect.top) / unit,
        target: el?.dataset.node,
      };
      return;
    }
    if (!el) {
      if (e.target.closest("#canvas")) {
        this.selection.clear();
        this.tableId = null;
        this.cells = [];
        this.drawSelection();
        this.inspector();
        this.layers();
      }
      return;
    }
    if (this.tableId === el.dataset.node) {
      const cell = e.target.closest("td,th");
      if (cell) {
        e.preventDefault();
        TableTools.active = null;
        if (!e.ctrlKey) this.cells = [];
        const index = Number(cell.dataset.cell);
        this.cells = this.cells.includes(index)
          ? this.cells.filter((v) => v !== index)
          : [...this.cells, index];
        el.querySelectorAll("[data-cell]").forEach((c) =>
          c.classList.toggle(
            "picked-cell",
            this.cells.includes(Number(c.dataset.cell)),
          ),
        );
        TableTools.refresh();
        return;
      }
    }
    e.preventDefault();
    this.select(el.dataset.node, e.ctrlKey || e.metaKey);
    if (!(e.ctrlKey || e.metaKey)) this.beginGesture(e, "");
  }
  beginGesture(e, handle) {
    const nodes = this.selected();
    if (!nodes.length) return;
    const paper = document.querySelector(
        '.paper[data-page="' + this.page + '"]',
      ),
      rect = paper.getBoundingClientRect();
    this.gesture = {
      pointer: e.pointerId,
      handle,
      nodes: clone(nodes),
      bounds: this.bounds(nodes),
      neighbors: handle ? [] : (this.current()?.nodes || []).filter(n =>
        n.type === "text" && !this.selection.has(n.id) && this.element(n.id)?.getClientRects().length
      ),
      unit: rect.width / 210,
      sx: e.clientX,
      sy: e.clientY,
      scrollX: $("canvas").scrollLeft,
      scrollY: $("canvas").scrollTop,
      started: false,
    };
  }
  pointerMove(e) {
    const g = this.gesture;
    if (!g || e.pointerId !== g.pointer) return;
    if (g.marquee) {
      const rect = g.sheet.getBoundingClientRect(),
        unit = rect.width / 210;
      const x = Math.max(0, Math.min(210, (e.clientX - rect.left) / unit)),
        y = Math.max(0, Math.min(297, (e.clientY - rect.top) / unit));
      const left = Math.min(g.x, x),
        top = Math.min(g.y, y),
        right = Math.max(g.x, x),
        bottom = Math.max(g.y, y);
      if (!g.started && Math.hypot(right - left, bottom - top) < 1) return;
      if (!g.started) $("canvas").setPointerCapture(e.pointerId);
      g.started = true;
      const ids = new Set(g.add ? g.saved : []);
      for (const n of this.current().nodes) {
        if (
          !this.element(n.id) ||
          n.x > right ||
          n.x + n.w < left ||
          n.y > bottom ||
          n.y + n.h < top
        )
          continue;
        if (
          n.z <= -45 &&
          !(
            n.x >= left &&
            n.x + n.w <= right &&
            n.y >= top &&
            n.y + n.h <= bottom
          )
        )
          continue;
        ids.add(n.id);
      }
      this.selection = ids;
      this.drawSelection();
      if (!g.box) {
        g.box = document.createElement("div");
        g.box.className = "drag-marquee";
        g.sheet.append(g.box);
      }
      Object.assign(g.box.style, {
        left: left + "mm",
        top: top + "mm",
        width: right - left + "mm",
        height: bottom - top + "mm",
      });
      return;
    }
    let dx = (e.clientX - g.sx + $("canvas").scrollLeft - g.scrollX) / g.unit,
      dy = (e.clientY - g.sy + $("canvas").scrollTop - g.scrollY) / g.unit;
    if (!g.started && Math.hypot(dx, dy) < 0.6) return;
    if (!g.started) {
      // Capture drags only. Native clicks must stay on the box or table cell.
      $("canvas").setPointerCapture(e.pointerId);
      this.checkpoint();
      g.started = true;
    }
    const b = { ...g.bounds },
      h = g.handle;
    if (!h) {
      b.x = Math.max(0, Math.min(210 - b.w, b.x + dx));
      b.y = Math.max(0, Math.min(297 - b.h, b.y + dy));
      g.guideX = null;
      if (!e.altKey) {
        let closest = 4 / g.unit; // A four-screen-pixel snap zone at any zoom.
        let correction = 0;
        for (const other of g.neighbors) {
          if (other.y > b.y + b.h + 30 || other.y + other.h < b.y - 30) continue;
          for (const side of [0, 1]) {
            const edge = other.x + side * other.w;
            const delta = edge - (b.x + side * b.w);
            const nextX = b.x + delta;
            if (Math.abs(delta) >= closest || nextX < 0 || nextX + b.w > 210) continue;
            closest = Math.abs(delta);
            g.guideX = edge;
            correction = delta;
          }
        }
        b.x += correction;
      }
    } else {
      const lock = e.shiftKey || (g.nodes.length === 1 && g.nodes[0].lockAspect);
      const limits = EditorSettings.geometry(g.bounds, g.nodes, h, lock);
      const horizontal = /[ew]/.test(h), vertical = /[ns]/.test(h);
      if (horizontal) b.w = EditorSettings.number(b.w + (h.includes("w") ? -dx : dx), limits.w);
      if (vertical) b.h = EditorSettings.number(b.h + (h.includes("n") ? -dy : dy), limits.h);
      if (lock) {
        const byWidth = horizontal && (!vertical || Math.abs(dx / g.bounds.w) >= Math.abs(dy / g.bounds.h));
        if (byWidth) b.h = b.w * g.bounds.h / g.bounds.w;
        else b.w = b.h * g.bounds.w / g.bounds.h;
      }
      if (h.includes("w")) b.x = g.bounds.x + g.bounds.w - b.w;
      if (h.includes("n")) b.y = g.bounds.y + g.bounds.h - b.h;
    }
    for (const old of g.nodes) {
      const n = this.node(old.id);
      n.x = roundMM(b.x + ((old.x - g.bounds.x) * b.w) / g.bounds.w);
      n.y = roundMM(b.y + ((old.y - g.bounds.y) * b.h) / g.bounds.h);
      n.w = roundMM((old.w * b.w) / g.bounds.w);
      n.h = roundMM((old.h * b.h) / g.bounds.h);
      this.nodeStyle(this.element(n.id), n);
    }
    this.drawSelection();
  }
  endGesture(e) {
    if (!this.gesture || e.pointerId !== this.gesture.pointer) return;
    if (this.gesture.marquee) {
      const g = this.gesture;
      this.gesture = null;
      g.box?.remove();
      if (!g.started)
        this.selection = new Set(g.add ? g.saved : g.target ? [g.target] : []);
      this.drawSelection();
      this.inspector();
      this.layers();
      return;
    }
    const changed = this.gesture.started,resized=changed && this.gesture.handle;
    this.gesture = null;
    if (changed) {
      if(resized){
        for(const n of this.selected())SmartTables.sync(n);
        this.render({persist:false});
      }
      else this.inspector();
      this.persist();
    }
    if(!resized)this.drawSelection();
  }
  cancelGesture() {
    if (!this.gesture) return;
    if (this.gesture.marquee) {
      this.gesture.box?.remove();
      this.selection = new Set(this.gesture.saved);
      this.gesture = null;
      this.drawSelection();
      this.inspector();
      this.layers();
      return;
    }
    for (const old of this.gesture.nodes) Object.assign(this.node(old.id), old);
    if (this.gesture.started) this.history.pop();
    this.gesture = null;
    this.render();
  }
  editText(id, cellIndex = null) {
    this.commitText();
    const node = this.node(id);
    if (!node) return;
    if (node.liveTable) return SmartTables.wizard(node);
    const wrapper = this.element(id);
    if(!wrapper)return;
    let content;
    if (node.type === "table" && cellIndex != null) {
      const temp = document.createElement("div");
      temp.innerHTML = safeMarkup(node.html, true);
      const raw = temp.querySelectorAll("td,th")[cellIndex];
      content = wrapper.querySelectorAll("td,th")[cellIndex];
      if (!raw || !content) return;
      content.innerHTML = raw.innerHTML;
    } else if (node.type === "text" || node.type === "shape") {
      content = wrapper.querySelector(".node-content");
      content.innerHTML = safeMarkup(node.html || (node.tokenRich?.token ? "{{" + node.tokenRich.token + "}}" : esc(node.caption || "")));
    } else return;
    this.editing = {
      id,
      cellIndex,
      element: content,
      initial: content.innerHTML,
    };
    content.contentEditable = "true";
    wrapper.classList.add("is-editing");
    content.focus();
    const range = document.createRange();
    range.selectNodeContents(content);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    this.range = range.cloneRange();
    this.drawSelection();
  }
  commitText(cancel = false) {
    const edit = this.editing;
    if (!edit) return;
    const html = safeMarkup(edit.element.innerHTML),
      node = this.node(edit.id);
    this.editing = null;
    this.range = null;
    edit.element.removeAttribute("contenteditable");
    if (!cancel && node && html !== edit.initial) {
      const before=documentVariables({nodes:[node]});
      this.checkpoint();
      if (node.type === "text" || node.type === "shape") {
        node.html = html;
        delete node.tokenRich;
        delete node.caption;
      } else {
        const tmp = document.createElement("div");
        tmp.innerHTML = safeMarkup(node.html, true);
        tmp.querySelectorAll("td,th")[edit.cellIndex].innerHTML = html;
        node.html = safeMarkup(tmp.innerHTML, true);
      }
      FieldStudio.removedFrom(this.current(),before);
      this.persist();
    }
    this.render();
  }
  applyTypingSize() {
    const edit = this.editing;
    if (!edit?.typingSize) return;
    for (const el of edit.element.querySelectorAll('font[size="7"]')) {
      el.removeAttribute("size");
      el.style.fontSize = edit.typingSize + "px";
    }
  }
  format(command, value) {
    if (!this.editing && command === "underline") {
      const nodes = this.selected().filter((n) => n.type !== "image");
      if (!nodes.length) return;
      const enabled = !nodes.every(
        (n) => n.textDecoration === "underline" && n.underlineEnabled !== false,
      );
      this.property("textDecoration", enabled ? "underline" : "none", { underlineEnabled: enabled });
      return;
    }
    if (!this.editing && this.selection.size > 0) {
      const props = {
        bold: ["weight", "700", "400"],
        italic: ["fontStyle", "italic", "normal"],
        underline: ["textDecoration", "underline", "none"],
        strikeThrough: ["textDecoration", "line-through", "none"],
      };
      const prop = props[command];
      if (prop) {
        const [key, on, off] = prop;
        this.property(
          key,
          this.selected()
            .filter((n) => n.type !== "image")
            .every((n) => n[key] === on)
            ? off
            : on,
        );
      }
      return;
    }
    if (!this.editing) {
      const node = this.selected()[0];
      if (!node || !["text", "shape"].includes(node.type)) return;
      this.editText(node.id);
    }
    const content = this.editing.element;
    content.focus();
    if (this.range && content.contains(this.range.commonAncestorContainer)) {
      getSelection().removeAllRanges();
      getSelection().addRange(this.range);
    }
    if (command === "size") {
      document.execCommand("styleWithCSS", false, false);
      document.execCommand("fontSize", false, "7");
      this.editing.typingSize = value;
      this.applyTypingSize();
    } else {
      document.execCommand("styleWithCSS", false, true);
      document.execCommand(command, false, value);
    }
    if (getSelection().rangeCount)
      this.range = getSelection().getRangeAt(0).cloneRange();
  }
  create(type, shape = "rect", src = "", deferRender = false) {
    this.commitText();
    this.checkpoint();
    const page = this.current(),
      id = "node-" + crypto.randomUUID(),
      z = Math.max(0, ...page.nodes.map((n) => n.z || 0)) + 1;
    const n = {
      id,
      type,
      name:
        type === "text"
          ? "نص جديد"
          : type === "table"
            ? "جدول جديد"
            : type === "image"
              ? "صورة جديدة"
              : SHAPES[shape][0],
      x: 25,
      y: 40,
      w: type === "table" ? 150 : 65,
      h: type === "text" ? 15 : type === "table" ? 40 : 40,
      z,
      opacity: 1,
      fontSize: 20,
      fontFamily: CONTRACT_FONT,
      lineHeight: 1.2,
      color: "#213b47",
      align: "right",
      fill:
        type === "shape"
          ? "#d9eee9"
          : type === "table"
            ? "#ffffff"
            : "transparent",
      stroke: "#387b6e",
      strokeWidth: type === "shape" || type === "table" ? 1 : 0,
      radius: type === "table" ? 2 : shape === "round" ? 4 : 0,
      shape,
      src,
      fit: "contain",
      lockAspect: type === "image",
      html:
        type === "text"
          ? "اكتب النص هنا"
          : type === "table"
            ? "<table><tbody>" +
              Array.from(
                { length: 3 },
                () =>
                  "<tr>" +
                  Array.from({ length: 3 }, () => "<td>نص</td>").join("") +
                  "</tr>",
              ).join("") +
              "</tbody></table>"
            : "",
    };
    BoxAppearance.unify(n);
    page.nodes.push(n);
    this.selection = new Set([id]);
    if(deferRender)return n;
    this.render();
    this.persist();
    return n;
  }
  action(name) {
    if (name === "leave") return this.leave();
    if (name === "approve") return this.approve();
    if (name === "undo" || name === "redo") return this.undo(name === "redo");
    if (name === "table") return SmartTables.wizard();
    if (name === "text") return this.create(name);
    if (name === "image") return Images.choose();
    if (name === "replaceImage" && this.selected()[0]?.binding) {
      const n = this.selected()[0];
      if (n.binding === "customer") $("customerPhotoFile").click();
      else {
        Images.openTarget(n);
      }
      return;
    }
    if (name === "replaceImage") {
      this.imageTarget =
        name === "replaceImage" ? this.selected()[0]?.id : null;
      $("editorImageFile").click();
      return;
    }
    if (name === "shapes") {
      const button = document.querySelector("[data-action=shapes]"),
        r = button.getBoundingClientRect();
      const picker=$("shapePicker");
      picker.hidden=!picker.hidden;
      if(!picker.hidden)UIPreferences.placeOverlay(picker,r);
      return;
    }
    this.commitText();
    if (name === "page") return SheetLibrary.open(this);
    if (name === "qr") return DocumentQR.settings(this);
    const nodes = this.selected();
    if (!nodes.length) return;
    if (name === "editText") return nodes.length===1 && this.editText(nodes[0].id);
    if (name === "tableMode") {
      this.tableId = this.tableId === nodes[0].id ? null : nodes[0].id;
      this.cells = [];
      TableTools.refresh();
      $("saveStatus").textContent = this.tableId
        ? "تحرير الخلايا · Ctrl للتحديد · Escape للخروج"
        : "تحريك الجدول";
      return;
    }
    if(name==="duplicate")return this.copyIntoPage(this.current().nodes.filter(n=>this.selection.has(n.id)),true);
    this.checkpoint();
    const page = this.current();
    if (name === "delete") {
      const removed=page.nodes.filter(n=>this.selection.has(n.id));
      if(removed.some(n=>n.binding==="documentQR"))DocumentQR.remove(page);
      page.nodes = page.nodes.filter(n=>!this.selection.has(n.id));
      FieldStudio.removedFrom(page,documentVariables({nodes:removed}));
      this.selection.clear();
      this.tableId=null;
      this.cells=[];
      TableTools.active=null;
    }
    if (name === "front" || name === "back") {
      let z =
        name === "front"
          ? Math.max(...page.nodes.map((n) => n.z || 0)) + 1
          : Math.min(...page.nodes.map((n) => n.z || 0)) - nodes.length;
      page.nodes.filter(n=>this.selection.has(n.id)).sort((a,b)=>(a.z||0)-(b.z||0)).forEach(n=>{n.z=z++;});
    }
    if (name === "alignRight") {
      const right = Math.max(...nodes.map((n) => n.x + n.w));
      nodes.forEach((n) => (n.x = right - n.w));
    }
    if (name === "alignTop") {
      const top = Math.min(...nodes.map((n) => n.y));
      nodes.forEach((n) => (n.y = top));
    }
    this.render();
    this.persist();
  }
  copyIntoPage(source,offset=false,rename=offset){
    const page=this.current(),qr=source.find(n=>n.binding==="documentQR");
    if(!source.length||!page)return;
    if(qr && page.nodes.some(n=>n.binding==="documentQR")){
      $("saveStatus").textContent="تحتوي الصفحة على باركود. احذفه أولاً أو الصق المجموعة في صفحة أخرى.";
      return;
    }
    const box=this.bounds(source),dx=offset?Math.max(0,Math.min(5,210-box.x-box.w)):0,dy=offset?Math.max(0,Math.min(5,297-box.y-box.h)):0;
    let z=Math.max(0,...page.nodes.map(n=>n.z||0));
    this.checkpoint();
    const copies=clone(source).sort((a,b)=>(a.z||0)-(b.z||0));
    for(const n of copies){
      if(n.liveTable)n.tableKey=SmartTables.key(n);
      n.id="node-"+crypto.randomUUID();n.x=roundMM(n.x+dx);n.y=roundMM(n.y+dy);n.z=++z;
      if(rename&&!n.liveTable)n.name+=" · نسخة";
    }
    if(qr){page.qrFields=[...DocumentQR.selection(null,qr)];page.qrAppOnly=qr.qrAppOnly!==false;delete page.qrRemoved;}
    page.nodes.push(...copies);this.selection=new Set(copies.map(n=>n.id));this.tableId=null;this.cells=[];
    this.render();this.persist();
  }
  tableGrid(table) {
    const grid = [],
      positions = new Map();
    [...table.rows].forEach((row, y) => {
      grid[y] ||= [];
      let x = 0;
      for (const cell of row.cells) {
        while (grid[y][x]) x++;
        positions.set(cell, { x, y });
        for (let dy = 0; dy < cell.rowSpan; dy++)
          for (let dx = 0; dx < cell.colSpan; dx++) {
            grid[y + dy] ||= [];
            grid[y + dy][x + dx] = cell;
          }
        x += cell.colSpan;
      }
    });
    return { grid, positions };
  }
  tableAction(kind, value) {
    this.commitText();
    const n = this.selected()[0];
    if (n?.type !== "table") return;
    if (kind === "rowHeight" || kind === "columnWidth") {
      const axis = kind === "rowHeight" ? "row" : "column";
      const info = TableTools.info();
      if (info) TableTools.resize(axis, TableTools.selectedAxes(info, axis), value);
      return;
    }
    if (n.liveTable) return SmartTables.wizard(n);
    const tmp = document.createElement("div");
    tmp.innerHTML = safeMarkup(n.html, true);
    const table = tmp.querySelector("table"),
      cells = [...table.querySelectorAll("td,th")],
      chosen = this.cells.map((i) => cells[i]).filter(Boolean),
      { grid, positions } = this.tableGrid(table);
    if (
      ["merge", "split"].includes(kind) &&
      !chosen.length
    ) {
      $("saveStatus").textContent = "فعّل تحرير الخلايا وحدد الخلايا أولاً";
      return;
    }
    this.checkpoint();
    if (kind === "merge") {
      const x0 = Math.min(...chosen.map((c) => positions.get(c).x)),
        y0 = Math.min(...chosen.map((c) => positions.get(c).y)),
        x1 = Math.max(...chosen.map((c) => positions.get(c).x + c.colSpan)),
        y1 = Math.max(...chosen.map((c) => positions.get(c).y + c.rowSpan));
      const region = new Set();
      for (let y = y0; y < y1; y++)
        for (let x = x0; x < x1; x++) region.add(grid[y]?.[x]);
      if (
        region.has(undefined) ||
        [...region].some((c) => !chosen.includes(c)) ||
        chosen.some((c) => positions.get(c).x < x0 || positions.get(c).y < y0)
      ) {
        this.history.pop();
        $("saveStatus").textContent = "اختر مستطيلاً كاملاً من الخلايا للدمج";
        return;
      }
      const first = grid[y0][x0];
      for (const c of chosen)
        if (c !== first) {
          first.append(document.createElement("br"), ...c.childNodes);
          c.remove();
        }
      first.colSpan = x1 - x0;
      first.rowSpan = y1 - y0;
    } else if (kind === "split") {
      const selected = new Set(chosen),
        rows = [...table.rows],
        width = Math.max(...grid.map((r) => r.length));
      for (const c of chosen) {
        c.rowSpan = 1;
        c.colSpan = 1;
      }
      for (let y = 0; y < grid.length; y++) {
        const row = rows[y] || table.insertRow();
        const content = [];
        for (let x = 0; x < width; x++) {
          const cell = grid[y]?.[x];
          if (!cell) continue;
          const pos = positions.get(cell);
          if (pos.x === x && pos.y === y) content.push(cell);
          else if (selected.has(cell)) {
            const blank = document.createElement("td");
            blank.innerHTML = "<br>";
            content.push(blank);
          }
        }
        row.replaceChildren(...content);
      }
    } else if (kind === "row") {
      n.h = Math.min(297 - n.y, n.h + n.h / table.rows.length);
      const row = table.insertRow();
      for (let x = 0; x < Math.max(...grid.map((r) => r.length)); x++)
        row.insertCell().innerHTML = "<br>";
    } else if (kind === "column") {
      n.w = Math.min(
        210 - n.x,
        n.w + n.w / Math.max(...grid.map((r) => r.length)),
      );
      for (const row of table.rows) row.insertCell().innerHTML = "<br>";
    }
    if (n.x + n.w > 210 || n.y + n.h > 297) {
      this.scene = this.history.pop();
      $("saveStatus").textContent = "المقاس يتجاوز الصفحة";
      this.render();
      return;
    }
    const before=documentVariables({nodes:[n]});
    n.html = safeMarkup(table.outerHTML, true);
    FieldStudio.removedFrom(this.current(),before);
    this.cells = [];
    this.render();
    this.persist();
  }
  keyDown(e) {
    if (this.mode !== "design" || this.approving) return;
    if(e.defaultPrevented||document.querySelector("dialog[open]")||e.target.closest("#boxColorPalette,#tokenSuggestions,[popover]:popover-open"))return;
    if (e.key === "Escape") {
      if (this.gesture) this.cancelGesture();
      else if (this.editing) this.commitText(true);
      else {
        this.tableId = null;
        this.cells = [];
        this.selection.clear();
        this.drawSelection();
        this.inspector();
        this.layers();
        $("shapePicker").hidden = true;
      }
      return;
    }
    if (e.target.closest("input,textarea,select,[contenteditable=true]"))
      return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && ["z", "y", "d"].includes(e.key.toLowerCase())) {
      e.preventDefault();
      if (e.key.toLowerCase() === "d") this.action("duplicate");
      else this.undo(e.key.toLowerCase() === "y" || e.shiftKey);
      return;
    }
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      this.action("delete");
    }
    if(e.key==="Enter"&&!e.target.closest("button,a")&&this.selection.size===1&&["shape","text"].includes(this.selected()[0]?.type)){
      e.preventDefault();this.editText(this.selected()[0].id);
    }
    if (
      ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key) &&
      this.selection.size
    ) {
      e.preventDefault();
      const b = this.bounds(),
        step = e.shiftKey ? 5 : 1;
      if (e.key === "ArrowLeft") this.property("x", Math.max(0, b.x - step));
      if (e.key === "ArrowRight")
        this.property("x", Math.min(210 - b.w, b.x + step));
      if (e.key === "ArrowUp") this.property("y", Math.max(0, b.y - step));
      if (e.key === "ArrowDown")
        this.property("y", Math.min(297 - b.h, b.y + step));
    }
  }
  async init() {
    const legacy = await getDB("designDraft");
    if (legacy && db) {
      const scope = legacy.scope || "contract:installment";
      const key = "designDraft:" + scope;
      try {
        const saved = await getDB(key);
        if (!saved || legacy.updatedAt > saved.updatedAt) {
          if (legacy.scene?.version === 6 && !(legacy.scene.billLayoutVersion >= 2)) arrangeBillPages(legacy.scene);
          await putDB(key, { ...legacy, scope });
        }
        await putDB("designDraft", null);
      } catch {
        $("saveStatus").textContent = "تعذر نقل مسودة التصميم إلى مكانها الجديد";
        this.temporaryDrafts.set(scope, { ...legacy, scope });
      }
    }
    const settingsButton = document.createElement("button");
    settingsButton.id = "openDesign";
    settingsButton.className = "primary";
    settingsButton.textContent = "تصميم المستند";
    if (!$("openDesign"))
      $("templateActions").prepend(settingsButton);
    $("openDesign").onclick = () => WorkspaceShell.chooseDesign();
    $("settingsShortcut").onclick = () => $("openSettings").click();
    $("printShortcut").onclick = () => $("printAll").click();

    $("editorCopy").onclick=()=>Services.copyNodes();
    $("editorPaste").onclick=()=>Services.pasteNodes();
    const qrSettings=document.createElement("button");
    qrSettings.type="button";qrSettings.id="selectedQRSettings";qrSettings.hidden=true;
    qrSettings.textContent="تعديل بيانات الباركود";qrSettings.onclick=()=>DocumentQR.settings(this);
    $("imagePanel").before(qrSettings);
    $("zoom").onchange = () => this.zoom();
    const iconPaths = {
      editorCopy: "M8 8h12v13H8zM16 8V3H3v13h5",
      editorPaste: "M8 3h8v4H8zM8 5H5v16h14V5h-3M8 12h8m-8 4h6",
      homeButton: "M3 11l9-8 9 8M5 10v11h14V10M9 21v-8h6v8",
      themeToggle: "M20 15A9 9 0 0 1 9 3a9 9 0 1 0 11 12",
      customerUpload: "M12 16V3m-5 5 5-5 5 5M3 15v6h18v-6",
      customerCapture:
        "M3 7h5l2-3h4l2 3h5v14H3zM16 14a4 4 0 1 0-8 0 4 4 0 0 0 8 0",
      front: "M8 8h13v13H8zM3 3h13v5M3 3v13h5",
      back: "M3 3h13v13H3zM16 8h5v13H8v-5",
      alignRight: "M21 2v20M5 5h12v5H5zM9 14h8v5H9z",
      alignTop: "M2 3h20M5 7h5v14H5zM14 7h5v10h-5z",
      replaceImage: "M3 3h18v18H3zM3 17l6-6 4 4M14 7h6m-3-3v6",
      settingsShortcut: "M3 6h18M3 12h18M3 18h18M8 3v6M16 9v6M10 15v6",
      printShortcut: "M6 9V3h12v6M6 18H3V9h18v9h-3M6 14h12v7H6z",
      exportShortcut: "M4 3h14l3 3v15H3V3zM7 3v6h10V3M7 21v-8h10v8",
      text: "M4 4h16M12 4v16M8 20h8",
      image: "M3 3h18v18H3zM3 17l6-6 4 4 3-3 5 5",
      table: "M3 3h18v18H3zM3 9h18M3 15h18M9 3v18M15 3v18",
      page: "M5 2h9l5 5v15H5zM14 2v6h5M8 15h8m-4-4v8",
      qr: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h3v3h4m-7 4h3v-3m4 3v-2",
      shapes: "M3 3h9v9H3zM16 10a6 6 0 1 0 0 12 6 6 0 0 0 0-12",
      undo: "M9 5L3 11l6 6M3 11h11a6 6 0 0 1 6 6",
      redo: "M15 5l6 6-6 6M21 11H10a6 6 0 0 0-6 6",
      duplicate: "M8 8h13v13H8zM16 8V3H3v13h5",
      delete: "M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15",
    };
    for (const [id, path] of Object.entries(iconPaths)) {
      const b = $(id) || document.querySelector('[data-action="' + id + '"]');
      if (b) {
        b.setAttribute("aria-label", b.title || b.textContent);
        b.innerHTML =
          '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="' +
          path +
          '"/></svg>';
      }
    }
    const signal = new AbortController().signal; // One registration per event for the lifetime of this document.
    document.addEventListener(
      "pointerdown",
      (e) => {
        if (e.target.closest("#textTools")) {
          if (e.target.closest("button")) e.preventDefault();
          return;
        }
        if (!e.target.closest("#shapePicker,[data-action=shapes]"))
          $("shapePicker").hidden = true;
        this.pointerDown(e);
      },
      { signal },
    );
    document.addEventListener("pointermove", (e) => this.pointerMove(e), {
      signal,
    });
    document.addEventListener("pointerup", (e) => this.endGesture(e), {
      signal,
    });
    document.addEventListener("pointercancel", () => this.cancelGesture(), {
      signal,
    });
    document.addEventListener("keydown", (e) => this.keyDown(e), { signal });
    $("pages").addEventListener("input", () => {
      this.applyTypingSize();
      if(this.editing)$("toolbar").querySelector('[data-action="undo"]').disabled=false;
    }, {signal});
    $("pages").addEventListener(
      "dblclick",
      (e) => {
        if (this.mode !== "design" || this.editing?.element.contains(e.target)) return;
        const el = e.target.closest("[data-node]");
        if (!el) return;
        const n = this.node(el.dataset.node);
        if (n.type === "text" || n.type === "shape") this.editText(n.id);
        if (n.type === "table") {
          this.tableId = n.id;
          const cell = e.target.closest("[data-cell]");
          if (cell) this.editText(n.id, Number(cell.dataset.cell));
        }
      },
      { signal },
    );
    document.addEventListener(
      "selectionchange",
      () => {
        if (!this.editing) return;
        const sel = getSelection();
        if (sel.rangeCount && this.editing.element.contains(sel.getRangeAt(0).commonAncestorContainer)) {
          this.range = sel.getRangeAt(0).cloneRange();
          const el =
              sel.anchorNode.nodeType === 1
                ? sel.anchorNode
                : sel.anchorNode.parentElement,
            cs = getComputedStyle(el);
          $("fontSize").value = roundMM(parseFloat(cs.fontSize));
          $("fontColor").value = this.hex(cs.color);
          for (const b of document.querySelectorAll("[data-format]")) {
            const active=document.queryCommandState(b.dataset.format);
            b.classList.toggle("active",active);b.setAttribute("aria-pressed",String(active));
          }
        }
      },
      { signal },
    );
    for(const event of ["copy","cut","paste"]){
      document.addEventListener(event,e=>{
        if(this.mode!=="design"||this.approving||!e.clipboardData||document.querySelector("dialog[open]")||
          e.target.closest("input,textarea,select,[contenteditable=true],#boxColorPalette"))return;
        if(event!=="paste"&&!this.selection.size)return;
        e.preventDefault();
        if(event==="paste")Services.pasteNodes(e.clipboardData.getData("text/plain"));
        else Services.copyNodes(event==="cut",e.clipboardData);
      });
    }
    document.addEventListener(
      "paste",
      (e) => {
        if (!this.editing || !this.editing.element.contains(e.target)) return;
        e.preventDefault();
        document.execCommand(
          "insertText",
          false,
          e.clipboardData.getData("text/plain"),
        );
      },
      { signal },
    );
    document
      .querySelectorAll("[data-action]")
      .forEach((b) => (b.onclick = () => this.action(b.dataset.action)));
    document
      .querySelectorAll("[data-table]")
      .forEach((b) => (b.onclick = () => this.tableAction(b.dataset.table)));
    document
      .querySelectorAll("[data-prop]")
      .forEach(
        (input) =>
          (input.onchange = () =>
            this.property(
              input.dataset.prop,
              input.value,
            )),
      );
    const opacityInput = document.querySelector('[data-prop="opacity"]');
    opacityInput.oninput = () => {
      const value = Math.max(0, Math.min(1, Number(opacityInput.value)));
      for (const n of this.selected()) {
        if (n.type === "text" || n.type === "table") continue;
        const el = this.element(n.id);
        if (el) el.style.opacity = value;
      }
      opacityInput.closest("label").querySelector("output").textContent =
        Math.round(value * 100) + "%";
      opacityInput.setAttribute(
        "aria-valuetext",
        Math.round(value * 100) + "% عتامة",
      );
    };
    $("fitTextHeight").onclick = () => {
      this.commitText();
      const n = this.selected()[0];
      if (n?.type !== "text" || n.lockAspect) return;
      const el = this.element(n.id), content = el?.querySelector(".node-content");
      if (!content) return;
      const cs = getComputedStyle(el);
      const border = (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0);
      this.property("h", Math.ceil((content.offsetHeight + border + 1) * 100 / MM) / 100);
    };
    $("nodeName").onchange = () => this.property("name", $("nodeName").value);
    $("aspectLock").onchange = () =>
      this.property("lockAspect", $("aspectLock").checked);
    $("noFill").onchange = () =>
      this.property("fill", $("noFill").checked ? "transparent" : "#ffffff");
    $("imageBinding").onchange = () => Images.bind($("imageBinding").value);
    document
      .querySelectorAll("[data-format]")
      .forEach((b) => (b.onclick = () => this.format(b.dataset.format)));
    $("fontFamily").onchange = () =>
      this.editing
        ? this.format("fontName", $("fontFamily").value)
        : this.property("fontFamily", $("fontFamily").value);
    const sizeInput = $("fontSize");
    EditorSettings.input(sizeInput, EditorSettings.text.fontSize);
    EditorSettings.input($("lineHeight"), EditorSettings.text.lineHeight);
    sizeInput.onchange = () => {
      const size = EditorSettings.number(sizeInput.value, EditorSettings.text.fontSize);
      if (size === null) return this.inspector();
      sizeInput.value = size;
      if (this.editing) {
        const allText = document.createRange();
        allText.selectNodeContents(this.editing.element);
        const partial = this.range && (this.range.collapsed ||
          this.range.toString() !== allText.toString());
        if (this.editing.cellIndex != null || partial) {
          this.format("size", size);
          return;
        }
      }
      this.property("fontSize", size);
    };
    $("fontColor").onchange = () =>
      this.editing
        ? this.format("foreColor", $("fontColor").value)
        : this.property("color", $("fontColor").value);
    document
      .querySelectorAll("[data-align]")
      .forEach(
        (b) => (b.onclick = () => this.property("align", b.dataset.align)),
      );
    $("insertVariable").onchange = () => {
      const key = $("insertVariable").value;
      if (!key) return;
      const n = this.selected()[0];
      if (!n) return;
      if (!this.editing) {
        this.editText(n.id);
        if(!this.editing)return;
        this.range.collapse(false);
      }
      this.editing.element.focus();
      if (this.range) {
        const sel = getSelection();
        sel.removeAllRanges();
        sel.addRange(this.range);
      }
      document.execCommand("insertText", false, "{{" + key + "}}");
      this.commitText();
    };
    $("textAlign").onchange = () =>
      this.property("align", $("textAlign").value);
    $("lineHeight").onchange = () =>
      this.property(
        "lineHeight",
        $("lineHeight").value,
      );
    $("variableLabel").onchange = () => {
      const token = this.selected()[0]?.html?.match(/\{\{(\w+)\}\}/)?.[1];
      if (token) {
        this.checkpoint();
        this.scene.variableLabels = {
          ...(this.scene.variableLabels || {}),
          [token]: $("variableLabel").value,
        };
        this.persist();
      }
    };
    $("rowHeight").onchange = () =>
      this.tableAction("rowHeight", $("rowHeight").value);
    $("columnWidth").onchange = () =>
      this.tableAction("columnWidth", $("columnWidth").value);
    $("shapesGrid").replaceChildren();
    for (const [key, [label]] of Object.entries(SHAPES)) {
      const button = document.createElement("button");
      button.title = label;
      button.setAttribute("aria-label", label);
      button.innerHTML = shapeMarkup({
        shape: key,
        fill: "#d9eee9",
        stroke: "#357b6d",
        strokeWidth: 1.4,
      });
      button.onclick = () => {
        this.create("shape", key);
        $("shapePicker").hidden = true;
      };
      $("shapesGrid").append(button);
    }
    $("editorImageFile").onchange = async () => {
      try {
        const file = $("editorImageFile").files[0];
        if (!file) return;
        const src = await readImage(file),
          img = new Image();
        img.src = src;
        await img.decode();
        if (this.imageTarget) {
          const n = this.node(this.imageTarget);
          if (n) {
            this.checkpoint();
            n.src = src;
            n.binding = "";
            delete n.cropHeight;
            delete n.cropRatio;
            this.render();
            this.persist();
          }
        } else {
          const n = this.create("image", "rect", src);
          n.h = Math.min(100, (n.w * img.height) / img.width);
          this.render();
          this.persist();
        }
      } catch (e) {
        Feedback.error(e);
      } finally {
        $("editorImageFile").value = "";
        this.imageTarget = null;
      }
    };
    const canvas=$("canvas"),workspace=canvas.closest(".workspace");
    window.addEventListener("scroll",e=>{
      if(this.mode!=="design"||this.selectionFrame||![canvas,workspace,document].includes(e.target))return;
      this.selectionFrame=requestAnimationFrame(()=>{this.selectionFrame=0;this.drawSelection();});
    },{signal,capture:true});
    new ResizeObserver(() => {
      if (!this.gesture) this.zoom();
    }).observe($("canvas"));
    window.addEventListener(
      "beforeprint",
      () => {
        commitDocumentInput();
        const errors=this.mode==="fill"&&!Services.home&&!PrintPlan.isBook(d)?calculate(d).errors:[];
        this.printValidation=errors.join("\n");
        if(errors.length || !BranchNumbers.readyToPrint(d) || DocumentQR.needsIssue()){
          Services.printCandidate=null;
          document.body.classList.add("number-print-blocked");return;
        }
        this.commitText();
        const logos = this.printLogos || WebResources.printLogoSources([$("pages")]);
        Services.beforePrint();
        this.printing = true;
        this.render();
        if(DocumentQR.needsIssue()){this.printing=false;Services.printCandidate=null;document.body.classList.add("number-print-blocked");return;}
        PrintPlan.prepare();
        WebResources.applyPrintLogos($("pages"), logos);
        document.querySelectorAll(".paper").forEach((p) => {
          p.style.display = "block";
          p.style.zoom = "1";
        });
      },
      { signal },
    );
    window.addEventListener(
      "afterprint",
      () => {
        BranchNumbers.printing=null;
        if(document.body.classList.contains("number-print-blocked")){
          document.body.classList.remove("number-print-blocked");
          $("saveStatus").textContent=this.printValidation||"استخدم زر الطباعة لتأكيد العدد وإصدار رموز التحقق المطلوبة.";
          this.printValidation="";return;
        }
        this.printing = false;
        this.render();
        applyPageVisibility();
        this.zoom();
        Services.afterPrint();
      },
      { signal },
    );
    this.configRef = cfg;
    this.render();
    await Services.init();
  }
}
