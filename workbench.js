const Workbench = {
  archiveKind: "contracts",
  ready: false,
  async init() {
    const rail = document.createElement("div");
    rail.className="document-create";
    rail.innerHTML='<button id="workNew">إضافة عقد</button><button id="workLetter">إضافة كتاب</button>';
    $("fillPanel").prepend(rail);
    $("workNew").onclick = () => Services.startContract();
    $("workLetter").onclick = () => this.choose();
    rail.setAttribute("aria-label", "مساحة العمل");
    for (const method of ["createContract", "openEntry"]) {
      const original = Services[method].bind(Services);
      Services[method] = async (...args) => {
        if (this.switching) return;
        const owner=this.switching=Symbol();
        this.lockForm(true);
        try {
          const label=method==="openEntry"?"جارٍ فتح المسودة":Number.isInteger(args[0])?"جارٍ إعداد الكتاب":"جارٍ إعداد العقد";
          return await Activity.transition("workbench",label,()=>original(...args));
        } finally {
          if(this.switching===owner)this.lockForm(false);
        }
      };
    }
    if(!Cloud.formsReady)this.initLocalArchive();
    this.ready = true;
    this.form();
    Archive.refresh();
    EntryDates.sync();
  },
  initLocalArchive(){
    const refresh = Archive.refresh.bind(Archive);
    Archive.refresh = () => {
      refresh();
      this.labels();
    };
    const tabs = document.createElement("div");
    tabs.id = "archiveKinds";
    tabs.innerHTML =
      '<button data-kind="contracts">أرشيف العقود</button><button data-kind="books">أرشيف الكتب</button>';
    $("archiveSearch").closest("div").before(tabs);
    for (const b of tabs.querySelectorAll("[data-kind]"))
      b.onclick = () => {
        this.archiveKind = b.dataset.kind;
        Archive.selected.clear();
        Archive.refresh();
      };
    tabs.append(SalesForms.reportMenu());
  },
  lockForm(locked){
    if(!locked)this.switching=false;
    $("cards").inert=locked;if($("contractPaper"))$("contractPaper").inert=locked;
    $("archiveContractType").disabled=locked;
    if($("bookType"))$("bookType").disabled=locked;
  },
  labels() {
    for (const [id, label] of [
      ["printedArchive", "المطبوعة"],
      ["draftArchive", "المعلقة"],
    ]) {
      const h = $(id).parentElement.querySelector("h2");
      const heading = (this.archiveKind === "books" ? "الكتب " : "العقود ") + label + " ";
      for (const n of h.childNodes)
        if (n.nodeType === 3 && n.textContent !== heading) n.textContent = heading;
    }
    for (const b of document.querySelectorAll("[data-kind]"))
      b.classList.toggle("active", b.dataset.kind === this.archiveKind);
  },
  start(id) { return Services.createContract(id); },
  picker(title, choices) {
    const dialog=document.createElement("dialog");
    dialog.className="letter-picker";dialog.dir="rtl";dialog.ariaLabel=title;
    const heading=document.createElement("h3"),options=document.createElement("div"),close=document.createElement("button");
    heading.textContent=title;options.className="letter-options";close.className="close";close.textContent="رجوع";
    for(const [label,action] of choices){
      const button=document.createElement("button");button.type="button";button.textContent=label;
      button.onclick=()=>{dialog.close();Activity.run(action).catch(error=>Feedback.notice(error.message));};
      options.append(button);
    }
    close.onclick=()=>dialog.close();dialog.onclose=()=>dialog.remove();
    dialog.append(heading,options,close);document.body.append(dialog);dialog.showModal();
  },
  choose() {
    const books=[{id:4,name:"تخويل قيادة"},{id:0,name:"نقل ملكية"},...(cfg.letterTemplates||[])];
    this.picker("إضافة كتاب",books.filter(t=>t.id!==0||Cloud.canTransfer(d.companyId)).map(t=>[t.name,async()=>{
      const tab=Cloud.formsReady&&!SalesForms.panel.hidden?SalesForms.currentTab:null;
      if(tab)await SalesForms.leave(false);
      try{await this.start(t.id);}catch(error){if(tab)await SalesForms.open(tab);throw error;}
    }]));
  },
  pages(pages, scene) {
    for (const page of pages) {
      if (
        page.id === 1 &&
        d.contractType === "cash" &&
        !page.cashHeaderSynced
      ) {
        const source = scene.pages.find((p) => p.id === 1);
        const headers =
          source?.nodes.filter((n) => /^hdr-.*-name-[012]$/.test(n.id)) || [];
        if (headers.length) {
          page.nodes = page.nodes.filter(
            (n) => !/^hdr-.*-name-[012]$/.test(n.id),
          );
          page.nodes.push(...clone(headers));
        } else
          page.nodes.push(
            ...PaperLayout.header("cash").filter((n) =>
              /-name-[012]$/.test(n.id),
            ),
          );
        page.cashHeaderSynced = true;
      }
    }
  },
  switchBook(id) {
    const types = [
      { id: 4, name: "تخويل قيادة" },
      { id: 0, name: "نقل ملكية" },
      ...(cfg.letterTemplates || []),
    ];
    const type = types.find((t) => t.id === id);
    if (!type) return;
    App.commitText();
    // Keep type-specific free text and all shared/hidden values, including table data.
    d.bookBodies ||= {};
    d.bookBodies[d.standaloneBook] = d.bookBody || "";
    d.templateId = "";
    d.standaloneBook = String(id);
    d.bookTitle = type.name;
    d.bookBody = d.bookBodies[id] ?? type.body ?? "";
    d.contractType = id === 0 ? "cash" : "installment";
    d.pages = [id];
    App.page = id;
    App.scene = null;
    render();
    saveDraft();
    $("saveStatus").textContent =
      "تم تغيير الكتاب؛ البيانات الأخرى محفوظة عند الرجوع إليه";
  },
  form() {
    if(Cloud.formsReady&&SalesForms.bar?.parentElement===$("toolbar")){
      const heading=SalesForms.bar.querySelector("h1");if(heading)heading.textContent=d.standaloneBook?"تعبئة كتاب":"تعبئة عقد";
    }
    const buttons=$("workNew")?.parentElement,target=Services.home&&!Cloud.formsReady?$("homeScreen"):$("fillPanel");
    if(buttons&&buttons.parentElement!==target)target.prepend(buttons);
    const isBook = !!d.standaloneBook;
    $("archiveContractType").closest("label").hidden = isBook;
    let bookType = $("bookType");
    if (!bookType) {
      const label = document.createElement("label");
      label.className = "book-type-control";
      label.append(document.createTextNode("نوع الكتاب"));
      bookType = document.createElement("select");
      bookType.id = "bookType";
      label.append(bookType);
      $("archiveContractType").closest("label").after(label);
      bookType.onchange = () => {
        const id=Number(bookType.value),record=d;
        return Activity.transition("contract-type","جارٍ تغيير نوع الكتاب",()=>{
          if(d===record&&!this.switching)this.switchBook(id);
        }).catch(e=>Feedback.notice(e.message));
      };
    }
    bookType.closest("label").hidden = !isBook;
    if (isBook) {
      const types = [
        { id: 4, name: "تخويل قيادة" },
        { id: 0, name: "نقل ملكية" },
        ...(cfg.letterTemplates || []),
      ];
      if(!Cloud.canTransfer(d.companyId))types.splice(types.findIndex(t=>t.id===0),1);
      if (bookType.length !== types.length || types.some((t,i) =>
          bookType.options[i].value !== String(t.id) || bookType.options[i].text !== t.name))
        bookType.replaceChildren(...types.map(t => new Option(t.name, t.id)));
      bookType.value = d.standaloneBook;
    }
    document.body.classList.toggle("book-work", isBook && !Services.home);
    let panel = $("bookFields");
    if (!isBook) {
      panel?.remove();
      this.bookPanel=null; this.bookSchema=null;
      return;
    }
    if (!panel) {
      panel = document.createElement("section");
      panel.id = "bookFields";
      $("cards").before(panel);
    }
    const page = App.displayPages?.find(
      (p) => p.id === Number(d.standaloneBook),
    );
    const keys = new Set(["number", "contractDate"]);
    for (const key of new Set([page,...(App.displayPages||[]).filter(p=>p.addedFor)].filter(Boolean).flatMap(p=>[...documentVariables(p)])))
      keys.add(key === "date" ? "contractDate" : key);
    const labels = {};
    for (const defs of Object.values(dataDefs))
      for (const [key, label] of defs) labels[key] = label;
    Object.assign(labels, cfg.variableLabels, App.scene?.variableLabels);
    const bookOrders=cfg.design.bookFillOrders ||= {};
    const scope=ContractTemplates.scopeKey();
    const savedOrder=bookOrders[scope] ||= [...FieldStudio.sorted(keys)];
    const orderedKeys=[...savedOrder.filter(key=>keys.has(key)),...FieldStudio.sorted(keys).filter(key=>!savedOrder.includes(key))];
    const values = context();
    const managed=FillLayout.bindings();
    const fields = [];
    for (const key of orderedKeys) {
      const spec = FieldStudio.fields()[key];
      if (managed.has(key) || !FieldStudio.applies(spec) || spec?.hidden || ["company","vehicle"].includes(spec?.source)) continue;
      const dynamic = !(key in d) && (spec || !(key in values) || Object.hasOwn(d.bookValues || {},key));
      if (
        (!(key in d) && !dynamic) ||
        typeof d[key] === "object" ||
        typeof d[key] === "boolean" ||
        ["companyId", "standaloneBook"].includes(key)
      )
        continue;
      fields.push({ key, spec, dynamic, label:FieldStudio.label(key,spec?.label||labels[key]) });
    }
    const schema = JSON.stringify([scope, d.bookTitle, cfg.companies.map(c => [c.id,c.name]),
      fields.map(({key,label,spec,dynamic}) => [key,label,spec?.source,dynamic])]);
    const fieldValue = ({key,spec,dynamic}) => (key==="number" && d.numberUnconfirmed ? d.numberRequest :
      dynamic ? d.bookValues?.[key] ?? spec?.value : d[key]) ?? "";
    if (this.bookPanel === panel && this.bookSchema === schema) {
      $("bookCompany").value = d.bookNoCompany ? "none" : d.companyId;
      for (const field of fields) {
        const input = $("bookInput-" + field.key);
        if (!input || document.activeElement === input) continue;
        if (field.spec?.source === "toggle") input.checked = !!d.bookValues?.[field.key];
        else if (input.value !== String(fieldValue(field))) input.value = fieldValue(field);
      }
      return;
    }
    this.bookPanel=panel; this.bookSchema=schema;
    panel.replaceChildren();
    const company = document.createElement("select");
    company.id="bookCompany";
    company.add(new Option("بدون شركة", "none"));
    for (const c of cfg.companies) company.add(new Option(c.name, c.id));
    company.value = d.bookNoCompany ? "none" : d.companyId;
    company.onchange=()=>Services.selectCompany(company.value==="none"?d.companyId:company.value,company.value==="none");
    const title = document.createElement("h3");
    title.textContent = d.bookTitle;
    const companyLabel=document.createElement("label"), companyCaption=document.createElement("span");
    companyCaption.textContent="الشركة";companyLabel.append(companyCaption,company);panel.append(title,companyLabel);
    for (const field of fields) {
      const {key,spec,dynamic} = field;
      const l = document.createElement("label");
      l.textContent = field.label;
      const input = document.createElement(
        key === "bookBody" ? "textarea" : "input",
      );
      input.id = "bookInput-" + key;
      input.value = fieldValue(field);
      if (/Date$/.test(key)) input.type = "date";
      if (spec?.source === "toggle") {input.type="checkbox"; input.checked=!!d.bookValues?.[key];}
      input.onchange = () => {
        if (spec?.source === "toggle") (d.bookValues ||= {})[key]=input.checked;
        else if (dynamic) (d.bookValues ||= {})[key] = input.value;
        else d[key] = input.value;
        render();
        saveDraft();
      };
      l.append(input);
      if(key==="number")BranchNumbers.bind(input);
      panel.append(l);
    }
    const print = document.createElement("button");
    print.id = "bookPrint";
    print.textContent = "طباعة الكتاب";
    print.onclick = () => $("printAll").click();
    panel.append(print);
  },
};
