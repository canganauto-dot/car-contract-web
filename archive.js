const Archive = {
  selected: new Set(),
  visible: [],
  metrics: new WeakMap(),
  tables: new Map(),
  paths: {
    more:"M5 11a1 1 0 1 0 0 2 1 1 0 1 0 0-2 M12 11a1 1 0 1 0 0 2 1 1 0 1 0 0-2 M19 11a1 1 0 1 0 0 2 1 1 0 1 0 0-2",
    down:"m6 9 6 6 6-6",
    grid:"M3 3h18v18H3z M9 3v18 M15 3v18 M3 9h18 M3 15h18",
    switchCamera:"M2 8h3l2-3h8l2 3h4v11H3v-6 M8 13a4 4 0 0 1 7-2l1 1 M16 9v3h-3 M15 14a4 4 0 0 1-6 1",
    back:"M4 12h15m-6-6 6 6-6 6",
    cash:"M3 5h18v14H3z M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0 M6 12h.5M17.5 12H18",
    vehicle:"M4 10l2-5h12l2 5M2 9l2 1h16l2-1M4 10l-1 2v5h18v-5l-1-2M5 17v2.5h2V17m10 0v2.5h2V17M6 13.5h2m8 0h2",
    calendar:"M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2 M7 3v4m10-4v4M3 10h18 M8 15l2.5 2.5L16 13",
    documentMark:"M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h7M14 3l5 5v2 M14 3v5h5M8 9h2M8 13h4M14 17l2.5 2.5L22 13",
    clipboard:"M9 5H6a2 2 0 0 0-2 2v13a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1V7a2 2 0 0 0-2-2h-3M9 3h6v4H9z M8 12h8 M8 16h5",
    transfer:"M3 7h17l-4-4M21 17H4l4 4",
    archiveBox:"M3 4h18v4H3z M5 8v12h14V8 M9 12h6",
    settings:"M4 6h16M4 12h16M4 18h16M8 3v6M16 9v6M10 15v6",
    share:"M8 12l8-6M8 12l8 6M8 12a2 2 0 1 1-4 0 2 2 0 0 1 4 0M20 5a2 2 0 1 1-4 0 2 2 0 0 1 4 0M20 19a2 2 0 1 1-4 0 2 2 0 0 1 4 0",
    history:"M3 10a9 9 0 1 1 1 7M3 4v6h6M12 7v5l4 2",
    edit:"m4 16 12-12 4 4L8 20H4zM14 6l4 4",
    bell:"M4 17h16l-2-3V9a6 6 0 0 0-12 0v5z M10 20a2 2 0 0 0 4 0",
    mute:"M3 3l18 18 M7 7a6 6 0 0 0-1 3v4l-2 3h12 M18 13V9a6 6 0 0 0-8-6 M10 20h4",
    scan:"M3 8V3h5 M16 3h5v5 M21 16v5h-5 M8 21H3v-5 M6 12h12",
    add:"M12 5v14M5 12h14",
    refresh:"M20 10a8 8 0 1 0-1 7M20 4v6h-6",
    logout:"M10 4H4v16h6M9 12h12m-5-5 5 5-5 5",
    staff: "M15.5 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0M4 21v-2a8 7 0 0 1 16 0v2",
    attachment:"M8 14l7-7a2 2 0 0 1 3 3l-9 9a4 4 0 0 1-6-6L14 2 M6 15l9-9",
    camera:"M3 7h4l2-3h6l2 3h4v13H3z M16 13a4 4 0 1 1-8 0 4 4 0 0 1 8 0",
    shutter:"M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0 M18 12a6 6 0 1 1-12 0 6 6 0 0 1 12 0",
    upload:"M12 16V3m-5 5 5-5 5 5M4 16v5h16v-5",
    search: "M20 20l-5-5 M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0",
    filter: "M3 6h18M3 12h18M3 18h18M8 3v6M16 9v6M9 15v6",
    print: "M6 9V3h12v6M6 18H3V9h18v9h-3M6 14h12v7H6z",
    sheets:"M4 7h11v14H4z M8 3h11v14",
    face: "M5 2h9l5 5v15H5zM14 2v6h5M8 12h8M8 16h5",
    download: "M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5",
    close: "M6 6l12 12M18 6 6 18",
    check: "m4 12 5 5L20 6",
    pending: "M14 2H5v20h14V7zM14 2v6h5M8 13h8M8 17h5",
    trash: "M3 6h18M8 6V3h8v3M6 6l1 15h10l1-15M10 9v9M14 9v9",
  },
  icon(name) {
    return (
      '<svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="' +
      this.paths[name] +
      '"/></svg>'
    );
  },
  numberAndType(number,type){
    const line=document.createElement("small");
    line.className="register-detail";
    if(number!=null&&number!==""){
      const value=document.createElement("bdi");value.textContent=number;
      line.append("العدد ",value);if(type)line.append(" · ");
    }
    if(type)line.append(type);
    return line;
  },
  labelButton(button,icon,label){
    button.title=button.ariaLabel=label;
    button.innerHTML=this.icon(icon);
    return button;
  },
  signedButton(button,signed,subject="",showText=false){
    const action=signed?"إضافة صفحة أو إعادة رفع النسخة الموقّعة":"رفع النسخة الموقّعة";
    const label=signed?"النسخة الموقّعة مرفوعة. "+action:action;
    this.labelButton(button,signed?"check":"upload",[label,subject].filter(Boolean).join(" "));
    button.classList.add("signed-copy-action");
    button.dataset.signed=String(!!signed);
    if(showText){const caption=document.createElement("span");caption.textContent=signed?"النسخة الموقّعة":action;button.append(caption);}
    return button;
  },
  enableRowOpen(container) {
    container.classList.add("openable-records");
    container.addEventListener("click", event => {
      if (event.defaultPrevented || event.button !== 0 ||
          event.target.closest("button, a, input, label, select, textarea, summary, [role=button], .register-action-list")) return;
      const row = event.target.closest("tbody tr");
      if (!row || !container.contains(row)) return;
      const selection = window.getSelection();
      if (selection && !selection.isCollapsed && selection.containsNode(row, true)) return;
      const open = row.querySelector("button.archive-open:enabled");
      if (open) {
        open.focus({preventScroll:true});
        open.click();
      }
    });
  },
  init() {
    for (const el of document.querySelectorAll("[data-archive-icon]"))
      el.innerHTML = this.icon(el.dataset.archiveIcon);
    if(!Cloud.formsReady){
      $("filterToggle").onclick = () => {
        const form = $("archiveFilters");
        form.hidden = !form.hidden;
        $("filterToggle").setAttribute("aria-expanded", String(!form.hidden));
      };
      const refresh = () => this.refresh();
      $("archiveSearch").oninput = refresh;
      const filters = $("archiveFilters");
      const dates = EntryDates.filterRange(filters.elements.fromDate, filters.elements.toDate);
      filters.oninput = refresh;
      filters.onreset = () => setTimeout(() => { dates.reset(); refresh(); }, 0);
      $("archiveFilters").onsubmit = (event) => event.preventDefault();
      $("allArchive").onchange = (e) =>
        this.selectRows(this.visible, e.target.checked);
      for (const b of document.querySelectorAll("[data-output]"))
        b.onclick = () => this.run(this.selectedRows(), b.dataset.output);
    }
    $("viewClose").onclick = () => Activity.dismiss($("archiveViewer"));
    $("archiveViewer").onclose = () => {if(!$("archiveViewer").open)ArchiveOutput.clearViewer();};
    $("viewEdit").onclick = () => {
      const entry = ArchiveOutput.entry;
      if (!Cloud.canEditDocument(entry)) return;
      if(entry.kind==="printed")return this.rewrite(entry);
      $("archiveViewer").close();
      if(Cloud.formsReady)return SalesForms.launchDocument("جارٍ فتح المستند للتعديل",active=>Services.openEntry(entry,active));
      return Services.openEntry(entry);
    };
    $("viewSigned").onclick=()=>{if(ArchiveOutput.entry)ContractFiles.open(ArchiveOutput.entry);};
    $("viewPrint").onclick = () => this.handlePrintShortcut();
    $("viewCopy").onclick = () => {
      const entry = ArchiveOutput.entry;
      if (entry)
        download(
          ContractFiles.name(entry.data, "json"),
          ContractFiles.pack(entry.data),
          "application/json",
        );
    };
    $("viewSave").onclick=()=>ArchiveDownloads.choose(ArchiveOutput.rows,entry=>ArchiveDownloads.source(entry,ArchiveOutput.file),ArchiveOutput.face?"first":"full");
  },
  async rewrite(entry,saved){
    if(!Cloud.canEditDocument(entry))return;
    const open=async(current=()=>true)=>{
      const full=await Cloud.hydrateDocument(entry);
      if(!current())return false;
      const revision=full.cloudRevision||String(full.updatedAt);
      const snapshot=saved?.rewriteRevision===revision&&saved.recordId===full.data.recordId&&
        saved.companyId===full.data.companyId&&saved.numberBranch===full.data.numberBranch?saved:full.data;
      const data=normalizeData(clone(snapshot));
      if(snapshot===full.data)PrintPlan.restoreContractPages(data);
      data.rewriteRevision=revision;
      if(Cloud.enabled)await Cloud.checkReplacement(data,!PrintPlan.isBook(data));
      if(!current())return false;
      this.editSource={entry:full,request:crypto.randomUUID()};
      return Services.openEntry({kind:"draft",id:"draft:"+data.recordId,data,cloudVersion:full.cloudVersion,linkedSeller:full.linkedSeller},current);
    };
    if($("archiveViewer").open)$("archiveViewer").close();
    return Cloud.formsReady?SalesForms.launchDocument("جارٍ فتح واجهة الملء",open):open();
  },
  async printAsNew(){
    commitDocumentInput();
    const original=d, edit=this.editSource;
    if(!original.rewriteRevision||!edit||original.recordId!==edit.entry.data.recordId)return;
    const data=normalizeData(clone(original));
    for(const key of ["rewriteRevision","verificationCodes","signedFile","pendingQr","numberRequest","numberUnconfirmed","offlineNumber","repeatFormId"])delete data[key];
    let version;
    if(Cloud.enabled){
      await Cloud.checkReplacement(original,!PrintPlan.isBook(original));
      const meta=await Cloud.call("read",{company:data.companyId,record:original.recordId,revision:original.rewriteRevision});
      if(meta.repeatFormId){
        data.recordId=await Cloud.call("repeat_create",{id:meta.repeatFormId,company:data.companyId,printCompanyId:printedCompany(data),record:original.recordId,revision:original.rewriteRevision,request:edit.request});
        const reserved=await Cloud.getDocument(data.recordId,"draft");
        if(!reserved)throw Error("تعذّر فتح العدد الجديد.");
        Object.assign(data,{repeatFormId:meta.repeatFormId,number:reserved.data.number,companyId:reserved.data.companyId,
          numberBranch:reserved.data.numberBranch,printCompanyId:reserved.data.printCompanyId});
        version=reserved.cloudVersion;
      }else{
        data.recordId="contract-"+edit.request;data.number="";
        data.number=await BranchNumbers.send(data,"claim");
      }
    }else{
      data.recordId="contract-"+edit.request;data.number="";
      await BranchNumbers.begin(data);
    }
    if(!data.number||d!==original)return;
    await Services.openEntry({kind:"draft",id:"draft:"+data.recordId,data,cloudVersion:version});
    await prepareDocumentOutput(false);
  },
  signed(entry) {
    if(entry.regenerated)return "";
    const f = entry.signedFile ?? entry.data?.signedFile;
    const url = typeof f === "string" ? f : f?.dataUrl;
    return typeof url === "string" &&
      /^data:(application\/pdf|image\/(?:png|jpeg));base64,/i.test(url)
      ? url
      : "";
  },
  config(entry) {
    return entry.snapshot?.config || Services.library.configs?.[entry.configKey] || entry.config || cfg;
  },
  types: {
    installment: "أقساط",
    cash: "نقدي",
    external: "خارجي",
    exchange: "استبدال",
  },
  type(entry) {
    const raw = entry.data.contractType || entry.contractType || "installment";
    return (
      Object.keys(this.types).find(
        (key) => key === raw || this.types[key] === raw,
      ) || raw
    );
  },
  balances(data) {
    const { total, deposit, extras, remaining: unscheduled, outstanding } = calculate(data);
    const paid = outstanding === undefined ? deposit + extras : deposit;
    const remaining = outstanding ?? unscheduled;
    const valid = total > 0 && Number.isFinite(paid) && remaining >= 0 && unscheduled >= 0;
    return {
      total,
      paid,
      remaining,
      valid,
      status: !valid
        ? "unknown"
        : remaining === 0
          ? "full"
          : paid === 0
            ? "unpaid"
            : "partial",
    };
  },
  entryMetrics(data) {
    // The archive replaces a document snapshot when it changes.
    let metrics = this.metrics.get(data);
    if (!metrics) this.metrics.set(data, metrics = {});
    return metrics;
  },
  matches(entry, f) {
    const data = entry.data;
    if (f.company && f.company !== String(printedCompany(data))) return false;
    if (f.kind && f.kind !== this.type(entry) && f.kind !== data.templateId) return false;
    if (
      (f.fromDate && (!data.contractDate || data.contractDate < f.fromDate)) ||
      (f.toDate && (!data.contractDate || data.contractDate > f.toDate))
    )
      return false;
    const metrics = this.entryMetrics(data);
    if (f.query) {
      metrics.searchable ??= searchKey([
        data.buyer, data.externalSeller, data.externalBuyer,
        data.number, data.car, data.vin, data.plate,
      ].join("\u001f"));
      if (!metrics.searchable.includes(f.query)) return false;
    }
    if (!f.payment && !f.minAmount && !f.maxAmount) return true;
    const b = metrics.balance ??= this.balances(data);
    if (
      f.payment === "remaining"
        ? !(b.valid && b.remaining > 0)
        : f.payment && f.payment !== b.status
    )
      return false;
    if ((f.minAmount || f.maxAmount) && !b.valid) return false;
    return (
      (!f.minAmount || b[f.basis] >= amount(f.minAmount)) &&
      (!f.maxAmount || b[f.basis] <= amount(f.maxAmount))
    );
  },
  refresh() {
    if(Cloud.formsReady)return;
    const entries = Services.library.entries.filter(({data})=>{
      const collection=BookModels.archiveCollection(data);
      return Workbench.archiveKind==="books" ? collection==="letters"||collection==="ownership" : collection===Workbench.archiveKind;
    });
    const form = $("archiveFilters"),
      select = form.elements.company,
      previous = select.value;
    const companies = new Map(cfg.companies.map((c) => [String(c.id), c.name]));
    for (const e of entries) {
      const id = String(printedCompany(e.data) || "");
      if (id && !companies.has(id))
        companies.set(
          id,
          this.config(e).companies?.find((c) => String(c.id) === id)?.name ||
            id,
        );
    }
    const companyOptions = JSON.stringify([...companies]);
    if (companyOptions !== this.companyOptions) {
      this.companyOptions = companyOptions;
      select.replaceChildren(
        new Option("كل الشركات", ""),
        ...Array.from(companies, ([id, name]) => new Option(name, id)),
      );
      select.value = companies.has(previous) ? previous : "";
    }
    const typeFilter = form.elements.kind, previousType = typeFilter.value;
    const templates = JSON.stringify(cfg.design?.contractTemplates?.map(({ id, name }) => [id, name]));
    if (templates !== this.templateOptions) {
      this.templateOptions = templates;
      ContractTemplates.list(typeFilter);
      typeFilter.value = previousType;
    }
    const f = Object.fromEntries(new FormData(form));
    const n = Object.entries(f).filter(([k, v]) => k !== "basis" && v).length;
    $("filterCount").textContent = n ? String(n) : "";
    f.query = searchKey($("archiveSearch").value);
    const badDate = f.fromDate && f.toDate && f.fromDate > f.toDate;
    const badAmount =
      [f.minAmount, f.maxAmount].some(
        (v) => v && !Number.isFinite(amount(v)),
      ) ||
      (f.minAmount && f.maxAmount && amount(f.minAmount) > amount(f.maxAmount));
    $("archiveStatus").textContent = badDate
      ? "تاريخ النهاية يسبق تاريخ البداية."
      : badAmount
        ? "راجع حدود المبلغ المدخلة."
        : "";
    this.visible =
      badDate || badAmount
        ? []
        : entries
            .filter((e) => this.matches(e, f))
            .sort((a, b) => b.updatedAt - a.updatedAt);
    const ids = new Set(this.visible.map((e) => e.id));
    for (const id of this.selected) if (!ids.has(id)) this.selected.delete(id);
    for (const kind of ["printed", "draft"])
      this.table(
        kind,
        this.visible.filter((e) => e.kind === kind),
        !!(n || f.query),
      );
    this.selectionState();
  },
  table(kind, rows, filtered) {
    const printed = kind === "printed",
      box = $(kind + "Archive");
    const count = $(kind + "Count");
    if (count.textContent !== String(rows.length)) count.textContent = rows.length;
    let table = this.tables.get(kind);
    if (!table) {
      box.innerHTML = '<table class="archive-list"><thead><tr><th class="tickcol"><input type="checkbox"></th>' +
        '<th class="ordinal">#</th><th>اسم الزبون</th><th>التاريخ والوقت</th>' +
        (printed ? '<th class="statecol">موقّع</th>' : "") +
        '<th>الموظف</th></tr></thead><tbody></tbody></table><p class="archive-empty" hidden></p>';
      const all = box.querySelector("th input");
      table = { all, body:box.querySelector("tbody"), empty:box.querySelector(".archive-empty"), nodes:new Map() };
      all.dataset.group = kind;
      all.setAttribute("aria-label", printed ? "تحديد كل العقود المطبوعة" : "تحديد كل العقود المعلقة");
      all.onchange = () => this.selectRows(table.rows, all.checked);
      table.body.onchange = ({ target }) => {
        if (target.matches(".tickcol input")) this.selectRows([target.closest("tr").entry], target.checked);
      };
      this.enableRowOpen(table.body);
      table.body.onclick = ({ target }) => {
        const row = target.closest("tr");
        if (!row) return;
        if (target.closest(".upload-signed")) ContractFiles.open(row.entry);
        else if (target.closest(".archive-open")) this.run([row.entry], "view");
      };
      this.tables.set(kind, table);
    }
    table.rows = rows;
    const ids = new Set(rows.map(e => e.id));
    for (const [id, row] of table.nodes) {
      if (ids.has(id)) continue;
      row.remove();
      table.nodes.delete(id);
    }
    rows.forEach((entry, i) => {
      const signed = printed && (!!entry.cloudSigned || !!this.signed(entry));
      let row = table.nodes.get(entry.id);
      if (!row || row.entry !== entry || row.document !== entry.data || row.signed !== signed) {
        const updated = this.makeRow(entry, printed, signed);
        if (row) row.replaceWith(updated);
        row = updated;
        table.nodes.set(entry.id, row);
      }
      const ordinal = String(rows.length - i);
      if (row.cells[1].textContent !== ordinal) row.cells[1].textContent = ordinal;
      if (table.body.children[i] !== row) table.body.insertBefore(row, table.body.children[i] || null);
    });
    table.empty.hidden = !!rows.length;
    if (!rows.length)
      table.empty.textContent = filtered
        ? "لا توجد عقود تطابق البحث."
        : printed
          ? "لا توجد عقود مطبوعة بعد."
          : "لا توجد عقود معلّقة.";
  },
  makeRow(entry, printed, signed) {
    const row = document.createElement("tr"), data = entry.data;
    row.dataset.entry = entry.id;
    row.entry = entry;
    row.document = data;
    row.signed = signed;
    row.innerHTML = '<td class="tickcol"><input type="checkbox"></td><td class="ordinal"></td>' +
      '<td><button class="archive-open"></button></td><td><time dir="ltr"></time></td>' +
      (printed ? '<td class="statecol"></td>' : "");
    const check = row.querySelector("input"), open = row.querySelector("button");
    row.checkbox = check;
    check.checked = this.selected.has(entry.id);
    row.classList.toggle("is-picked", check.checked);
    check.setAttribute("aria-label", "تحديد عقد " + data.number);
    open.textContent = ContractFiles.customer(data) || "عقد غير مكتمل";
    const type=PrintPlan.isBook(data)?data.bookTitle||cfg.letterTemplates?.find(t=>String(t.id)===String(data.standaloneBook))?.name||"كتاب":
      (data.templateId&&ContractTemplates.find(data.templateId,cfg.design)?.name)||this.types[this.type(entry)];
    open.after(this.numberAndType(data.number,type));
    if(printed&&BankTerms.is(data))open.parentElement.append(BankNominations.followButton(entry));
    row.querySelector("time").textContent = entry.updatedAt ? SalesForms.time(entry.updatedAt) :
      [dateLabel(data.contractDate),data.contractTime].filter(Boolean).join(" ");
    row.insertCell().textContent = data.formSellerName || entry.seller || (PrintPlan.isBook(data) && (data.organizer || entry.config?.fixed?.organizer)) || "—";
    if (printed) {
      const status = row.querySelector(".statecol");
      const upload = document.createElement("button");
      upload.className = "upload-signed";
      status.append(this.signedButton(upload,signed,open.textContent));
    }
    const metrics = this.entryMetrics(data), b = metrics.balance ??= this.balances(data);
    row.title = this.types[this.type(entry)] || "";
    if (b.valid) row.title += " · الواصل " + money(b.paid) + " · الباقي " + money(b.remaining) + " د.ع";
    return row;
  },
  selectedRows() {
    return this.visible.filter((e) => this.selected.has(e.id));
  },
  selectRows(rows, checked) {
    for (const e of rows)
      checked ? this.selected.add(e.id) : this.selected.delete(e.id);
    this.selectionState();
  },
  selectionState() {
    if(Cloud.formsReady)return;
    const setState = (box, count, total) => {
      box.checked = count > 0 && count === total;
      box.indeterminate = count > 0 && count < total;
      box.disabled = total === 0;
    };
    const previous = this.paintedSelection || new Set();
    let selectedDrafts = 0, selectedVisible = 0;
    for (const [kind, table] of this.tables) {
      let count = 0;
      for (const id of this.selected) {
        const row = table.nodes.get(id);
        if (!row) continue;
        count++;
        if (!previous.has(id)) {
          row.checkbox.checked = true;
          row.classList.add("is-picked");
        }
      }
      for (const id of previous) {
        const row = table.nodes.get(id);
        if (this.selected.has(id) || !row) continue;
        row.checkbox.checked = false;
        row.classList.remove("is-picked");
      }
      setState(table.all, count, table.rows.length);
      if (kind === "draft") selectedDrafts = count;
      selectedVisible += count;
    }
    setState($("allArchive"), selectedVisible, this.visible.length);
    this.paintedSelection = new Set(this.selected);
    const deleteButton = $("deletePickedDrafts");
    if (deleteButton) deleteButton.hidden = !selectedDrafts;
    $("pickedCount").textContent = this.selected.size
      ? "المحدّد " + this.selected.size
      : "";
    for (const b of document.querySelectorAll("[data-output]"))
      b.disabled = this.busy || !this.selected.size;
  },
  async remove(entry) {
    if (
      this.busy ||
      entry.kind !== "draft" ||
      !(await Feedback.askDelete("حذف العقد المعلّق " + entry.data.number + "؟"))
    )
      return;
    await Services.flush();
    if(Cloud.enabled){try{await Cloud.write("remove",entry.data);}catch(error){await Feedback.error(error);return;}}
    const active = entry.id === "draft:" + d.recordId;
    if (active) {
      d = fresh();
      await putDB("draft", clone(d));
    }
    Services.library.entries = Services.library.entries.filter(
      (e) => e.id !== entry.id,
    );
    await Services.persistLibrary();
    if (active) await Services.showHome();
    this.refresh();
  },
  handlePrintShortcut() {
    if ($("archiveViewer").open) {
      if ($("archiveViewer").dataset.readOnly || $("viewPrint").disabled || Cloud.agent) return true;
      if (ArchiveOutput.printFrame) ArchiveOutput.printFile();
      else if (ArchiveOutput.rows.length)
        this.run(ArchiveOutput.rows, ArchiveOutput.face ? "face" : "print");
      return true;
    }
    if (!this.selected.size) return false;
    this.run(this.selectedRows(), "print");
    return true;
  },
  async run(rows, action) {
    if (this.busy || !rows.length) return;
    this.busy = true;
    this.selectionState();
    $("archiveStatus").textContent = "";
    try {
      if (action === "view") await ArchiveOutput.view(rows[0]);
      else await ArchiveOutput.fromArchive(rows,action);
    } catch (e) {
      const message = "تعذّر فتح المستند أو تجهيزه. " + e.message;
      $("archiveStatus").textContent = message;
      if ($("archiveViewer").open) $("viewTitle").textContent = message;
    } finally {
      this.busy = false;
      this.selectionState();
    }
  },
};
