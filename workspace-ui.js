/* Workspace arrangement and settings navigation; scene editing stays in ContractEditor. */
class WorkspaceUI {
  requiredOptions() {
    return new Map([
      ["المشتري", dataDefs.buyerInputs],
      ["الكفيل", dataDefs.guarantorInputs],
      ["المركبة", [["companySelect","الشركة"], ...dataDefs.carInputs, ...dataDefs.noteInputs]],
      ["المركبة القديمة · استبدال", dataDefs.oldVehicleInputs],
      ["المبالغ والأقساط", [...dataDefs.paymentInputs, ...dataDefs.installmentInputs, ...dataDefs.financialNotes]],
      ["الدفعات والتواريخ", [
        ["cashReceived", "الواصل · نقدي"],
        ["cashDueDate", "تاريخ السداد النقدي"],
        ["cashTransferNote", "ملاحظة نقل الملكية"],
        ...Array.from({ length: 4 }, (_, i) => [
          ["cash-amount-" + i, "مبلغ الدفعة النقدية " + (i + 1)],
          ["cash-date-" + i, "تاريخ الدفعة النقدية " + (i + 1)],
          ["extra-date-" + i, "تاريخ الدفعة الإضافية " + (i + 1)],
        ]).flat(),
      ]],
    ]);
  }
  requiredSettings() {
    const defaults = [
      "buyer",
      "buyerId",
      "buyerPhone",
      "buyerAddress",
      "companySelect",
      "car",
      "vin",
      "model",
      "total",
      "guarantor",
      "guarantorId",
      "guarantorPhone",
      "guarantorAddress",
      "firstDate",
      "intervalMonths",
      "count",
      "payment",
      "phaseCount",
      "phasePayment",
      "phaseSecondCount",
      ...Array.from({ length: 4 }, (_, i) => "extra-date-" + i),
    ];
    const values = new Set(cfg.requiredFields || defaults),
      panel = $("requiredChoices");
    panel.replaceChildren();
    for (const [group, options] of this.requiredOptions()) {
      const fields = document.createElement("fieldset"), heading = document.createElement("legend");
      heading.textContent = group;
      fields.append(heading);
      for (const [key, title, type] of options) {
        if (type === "checkbox") continue;
        const label = document.createElement("label"),
          input = document.createElement("input");
        input.type = "checkbox";
        input.checked = values.has(key);
        input.onchange = () => {
          if (input.checked) values.add(key);
          else values.delete(key);
          cfg.requiredFields = [...values];
          this.markMissing(calculate(d));
          scheduleConfig();
        };
        label.append(input, document.createTextNode(title));
        fields.append(label);
      }
      panel.append(fields);
    }
    $("resetRequired").onclick = () => {
      delete cfg.requiredFields;
      this.requiredSettings();
      this.markMissing(calculate(d));
      scheduleConfig();
    };
  }
  markMissing(r) {
    const required = new Set([
      "buyer",
      "buyerId",
      "buyerPhone",
      "buyerAddress",
      "companySelect",
      "car",
      "vin",
      "model",
      "total",
    ]);
    const cash = d.contractType === "cash";
    if (Schedule.enabled(6)) {
      for (const id of [
        "guarantor",
        "guarantorId",
        "guarantorPhone",
        "guarantorAddress",
      ])
        required.add(id);
    }
    if (cash && r.remaining > 0) {
      if (d.cashSplit)
        d.cashPayments.forEach((row, i) => {
          if (row.date) required.add("cash-amount-" + i);
        });
    }
    if (!cash && r.remaining > 0) {
      for (const id of ["firstDate", "intervalMonths"]) required.add(id);
      if (r.phase) {
        for (const id of ["phaseCount", "phasePayment", "phaseSecondCount"])
          required.add(id);
      } else required.add("count");
      if (r.secondCount > 0) required.add("payment");
    }
    const extras = [...$("extraEditors").children];
    for (const input of $("cards").querySelectorAll("input,select,textarea")) {
      const row = input.closest(".extra-card");
      const key =
        row && input.type === "date"
          ? "extra-date-" + extras.indexOf(row)
          : input.id;
      let needed = row
        ? !cash &&
          input.type === "date" &&
          amount(d.extras[extras.indexOf(row)]?.amount) > 0
        : required.has(input.id);
      if (Array.isArray(cfg.requiredFields)) {
        needed = cfg.requiredFields.includes(key) && !input.closest("[hidden]");
        if (row)
          needed = needed && amount(d.extras[extras.indexOf(row)]?.amount) > 0;
        if (input.closest("#guarantorCard"))
          needed = needed && Schedule.enabled(6);
        if (
          [
            "count",
            "firstDate",
            "intervalMonths",
            "phaseCount",
            "phaseSecondCount",
            "phasePayment",
            "payment",
          ].includes(key)
        )
          needed = needed && r.remaining > 0;
        if (key.startsWith("cash-date-") || key.startsWith("cash-amount-")) {
          const item = d.cashPayments[Number(key.split("-").pop())];
          needed = needed && !!(item?.amount || item?.date);
        }
      }
      const missing = needed && !input.value.trim();
      input.classList.toggle("missing-value", missing);
      if (needed) input.setAttribute("aria-required", "true");
      else input.removeAttribute("aria-required");
      if (missing) input.setAttribute("aria-invalid", "true");
      else input.removeAttribute("aria-invalid");
    }
    ContractPaper.markRequired();
  }
  bindCar(input, commit) {
    this.bindChoices(input, null, commit);
  }
  // One editable listbox for the whole workspace, including long tables.
  bindChoices(input, source, commit = () => input.dispatchEvent(new Event("change", {bubbles:true}))) {
    input.setAttribute("role", "combobox");
    input.setAttribute("aria-autocomplete", "list");
    input.setAttribute("aria-expanded", "false");
    input.autocomplete = "off";
    const open = (query = "") => this.showChoices(input, query, commit, source);
    input.onfocus = () => open();
    input.onclick = () => { if (!this.choiceList?.matches(":popover-open")) open(); };
    input.addEventListener("input", () => open(input.value));
    input.onblur = () => this.closeChoices(input);
    input.onkeydown = (e) => {
      if(e.isComposing)return;
      const visible = this.choiceList?.matches(":popover-open");
      if (e.key === "Escape") {
        this.closeChoices(input);
        return;
      }
      if (!["ArrowDown", "ArrowUp", "Enter"].includes(e.key)) return;
      if (e.key === "Enter") {
        if (visible && this.choiceIndex >= 0) {
          e.preventDefault();
          this.choiceList.children[this.choiceIndex]?.click();
        }
        return;
      }
      e.preventDefault();
      if (!visible) open();
      const items = [...this.choiceList.children];
      if (!items.length) return;
      if(this.choiceIndex<0)this.choiceIndex=e.key==="ArrowDown"?0:items.length-1;
      else this.choiceIndex=(this.choiceIndex+(e.key==="ArrowDown"?1:-1)+items.length)%items.length;
      items.forEach((b, i) =>
        b.setAttribute("aria-selected", String(i === this.choiceIndex)),
      );
      items[this.choiceIndex].scrollIntoView({ block: "nearest" });
      input.setAttribute("aria-activedescendant", items[this.choiceIndex].id);
    };
    return open;
  }
  closeChoices(input) {
    this.choiceEvents?.abort();
    const list = this.choiceList;
    WorkspaceChrome.dismiss(list,()=>{list.remove();list.replaceChildren();});
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
    input.removeAttribute("aria-controls");
  }
  carOptions(query) {
    const carKey=v=>searchKey(v).replace(/[_-]/g,""),q=carKey(query);
    return [...cfg.cars]
      .sort((a,b)=>a.order-b.order)
      .filter(c=>[c.name,String(c.order),...(c.aliases||[])].some(v=>carKey(v).includes(q)))
      .map(car=>({value:car.name,car}));
  }
  showChoices(input, query, commit, source) {
    if(!input.isConnected)return;
    const list=this.choiceList||=document.createElement("div");
    list.id=source?"tableChoices":"carChoices";
    list.popover="manual";
    list.setAttribute("role","listbox");
    list.setAttribute("aria-label",source?input.ariaLabel:"قائمة المركبات");
    // Keep popovers out of the table row so they never count as a data cell.
    const anchor=input.closest("table")||input.parentElement;
    if(list.previousElementSibling!==anchor)anchor.after(list);
    this.choiceIndex=-1;
    input.removeAttribute("aria-activedescendant");
    list.replaceChildren();
    const items=source?source(query):this.carOptions(query);
    for(const {value,car} of items){
      const b=document.createElement("button");
      b.type="button";
      b.id=(car?"vehicle-choice-":"table-choice-")+list.children.length;
      b.tabIndex=-1;
      b.setAttribute("role","option");
      if(car){
        b.dataset.brand=car.brand||"";
        const series=car.name.match(/\b(CS|UNI|S|G)(?=\s*[-\d])/i);
        if(series)b.dataset.series=series[1].toUpperCase();
        b.textContent=car.order+" · "+value;
        if(car.cargo===true){
          b.dataset.cargo="true";
          const tag=document.createElement("span");
          tag.className="car-cargo";tag.textContent="حمل";b.append(tag);
        }
      }else{
        b.dir="auto";
        b.textContent=value;
        if(input.value===value)b.classList.add("current");
      }
      b.onpointerdown=e=>e.preventDefault();
      b.onclick=()=>{
        this.closeChoices(input);
        input.value=value;
        commit();
      };
      list.append(b);
    }
    if(!list.children.length)return this.closeChoices(input);
    list.showPopover();
    input.setAttribute("aria-controls", list.id);
    input.setAttribute("aria-expanded", "true");
    this.choiceEvents?.abort();
    const {signal}=this.choiceEvents=new AbortController();
    const position=()=>{
      const r=input.getBoundingClientRect();
      const view=window.visualViewport,top=view?.offsetTop||0;
      if(!r.width||r.bottom<=top||r.top>=top+(view?.height||innerHeight))return this.closeChoices(input);
      const zoom=WorkspaceChrome.bounds(list).width/list.offsetWidth||1;
      const space=Math.max(r.top-top,top+(view?.height||innerHeight)-r.bottom);
      list.style.width=Math.min((view?.width||innerWidth)-16,Math.max(220*zoom,r.width))/zoom+"px";
      list.style.maxHeight=Math.min(270,Math.max(44,space-14)/zoom)+"px";
      UIPreferences.placeOverlay(list,{left:r.right-WorkspaceChrome.bounds(list).width,top:r.top,bottom:r.bottom},input);
    };
    position();
    window.visualViewport?.addEventListener("resize",position,{signal});
    window.visualViewport?.addEventListener("scroll",position,{signal});
    // Focusing a field on mobile can scroll its parent while the keyboard opens.
    // Keep the picker attached until the field actually leaves the viewport.
    let frame;
    window.addEventListener("scroll",e=>{
      if(list.contains(e.target)||frame)return;
      frame=requestAnimationFrame(()=>{frame=null;if(!signal.aborted)position();});
    },{capture:true,passive:true,signal});
  }

  addRemovePayment(field, index, cash) {
    const remove=document.createElement("button");
    remove.type="button";remove.className="remove-payment";remove.textContent="×";
    remove.setAttribute("aria-label","حذف الدفعة "+(index+1));
    remove.onclick=event=>{
      event.preventDefault();
      const data=cash?d.cashPayments:d.extras;
      const key=cash?"cashSlotsShown":"extraSlotsShown";
      const used=data.reduce((last,row,i)=>row.amount || (cash && row.date)?i+1:last,0);
      const shown=Math.max(index+1,used,Number(d[key])||0);
      data.splice(index,1);
      data.push(cash?{amount:"",date:""}:{label:"دفعة إضافية",amount:"",date:today(),enabled:false});
      d[key]=shown-1;
      if(cash){d.cashSplit=d[key]>0;Cash.buildInputs();}else renderExtraInputs();
      render();saveDraft();
    };
    field.classList.add("payment-with-remove");field.append(remove);
  }
  paymentRows() {
    const cash = d.contractType === "cash",
      active = cash || ["installment","exchange"].includes(d.contractType);
    const host = cash ? $("cashPaymentRows") : $("extraEditors");
    const btn = $("addPaymentSlot");
    if (!btn || !host) return;
    btn.hidden = !active || (cash && amount(d.total) <= amount(d.cashReceived));
    const rows = [...host.children];
    const data = cash ? d.cashPayments : d.extras;
    const key = cash ? "cashSlotsShown" : "extraSlotsShown";
    const used = data.reduce(
      (n, r, i) => (r.amount || (cash && r.date) ? i + 1 : n),
      0,
    );
    const count = Math.min(4, Math.max(used, Number(d[key]) || 0));
    rows.forEach((row, i) => (row.hidden = active && i >= count));
    if(cash)host.hidden = count === 0 || btn.hidden;
    btn.disabled = count >= 4;
    btn.onclick = () => {
      d[key] = Math.min(4, count + 1);
      if (cash) {
        d.cashSplit = true;
        $("cashSplit").checked = true;
        Cash.decorate();
      }
      render();
      rows[count]?.querySelector(cash ? "input" : 'input[aria-label="المبلغ"]')?.focus({preventScroll:true});
    };

  }
  arrangeFields() {
    if (!$("buyer") || $("buyer").dataset.arranged) return;
    const personFields = [
      ["buyer", "guarantor", "الاسم", 6],
      ["buyerPhone", "guarantorPhone", "الهاتف", 6],
      ["buyerId", "guarantorId", "رقم الهوية", 6],
      ["buyerIdDate", "guarantorIdDate", "تاريخ الإصدار", 2],
      ["buyerIdFrom", "guarantorIdFrom", "محل الإصدار", 4],
      ["buyerAddress", "guarantorAddress", "العنوان", 6],
      ["district", "guarantorDistrict", "محلة", 2],
      ["street", "guarantorStreet", "زقاق", 2],
      ["house", "guarantorHouse", "دار", 2],
    ];
    const groups = {
      buyerInputs: personFields.map(([id, , title, span]) =>
        [id, id === "buyer" ? "اسم الزبون" : title, span]),
      guarantorInputs: [
        ...personFields.map(([, id, title, span]) =>
          [id, id === "guarantor" ? "اسم الكفيل" : title, span]),
      ],
      oldVehicleInputs: [
        ["oldCar", "نوع المركبة", 6],
        ["oldColor", "اللون", 3],
        ["oldModel", "الموديل", 3],
        ["oldPlate", "رقم اللوحة", 9],
        ["oldMileage", "العداد", 3],
        ["oldVin", "الشاصي", 12],
      ],
      carInputs: [
        ["car", "نوع المركبة", 6],
        ["color", "اللون", 3],
        ["model", "الموديل", 3],
        ["plate", "رقم اللوحة", 9],
        ["mileage", "العداد", 3],
        ["vin", "الشاصي", 9],
        ["warrantyYears", "الضمان / سنة", 3],
        ["companySelect", "الشركة", 6],
        ["brand", "العلامة", 6],
        ["noWarranty", "خارج الضمان", 4],
      ],
      paymentInputs: [
        ["total", "المبلغ الكلي", 12],
        ["deposit", "الواصل", 12],
      ],
      installmentInputs: [
        ["payment", "قيمة القسط", 6],
        ["count", "عدد الأقساط", 3],
        ["phaseSecondCount", "عدد الثانية", 3],
        ["firstDate", "تاريخ بداية الأقساط", 3],
        ["phaseEnabled", "أقساط بمرحلتين", 6],
        ["phasePayment", "قسط المرحلة الأولى", 6],
        ["phaseCount", "عدد الأولى", 6],
      ],
      financialNotes: [["notes", "ملاحظة", 12]],
    };
    const orders=cfg.design.fillOrders ||= {};
    const scope=ContractTemplates.scopeKey();
    const independent={...groups,...(orders[scope] ||= clone(groups))};
    for (const [group, fields] of Object.entries(independent))
      for (const [id, title, span] of fields) {
        const input = $(id);
        if (!input) continue;
        const label = input.closest("label");
        if (span <= 3) label.classList.add("short-field");
        label.style.setProperty("--entry-span", "span " + span);
        label.dataset.field = id;
        let caption=label.querySelector(":scope > span:not(.entry-date)");
        if(!caption){caption=document.createElement("span");for(const node of [...label.childNodes])if(node.nodeType===3)node.remove();label.prepend(caption);}
        caption.textContent = title;
        input.setAttribute("aria-label", title);
        label.title =
          id === "count"
            ? "عدد الأقساط شاملاً القسط الأخير"
            : id === "phaseCount"
              ? "عدد أقساط المرحلة الأولى"
              : id === "phaseSecondCount"
                ? "عدد أقساط المرحلة الثانية"
                : title;
        $(group).append(label);
      }
    $("buyer").dataset.arranged = "1";
    $("notes").rows = 1;
  }
  tab(name) {
    if (WorkspaceShell.settingsView) return WorkspaceShell.settingsView.show(name);
    if (name === "fill") this.requiredSettings();
    const tabs = [...document.querySelectorAll("[data-settings-tab]")];
    if (!tabs.some((b) => b.dataset.settingsTab === name)) name = "device";
    for (const button of tabs) {
      const active = button.dataset.settingsTab === name;
      button.setAttribute("aria-selected", String(active));
      button.tabIndex = active ? 0 : -1;
    }
    for (const panel of document.querySelectorAll("[data-settings-panel]")) {
      panel.hidden = panel.dataset.settingsPanel !== name;
      panel.open = true;
    }
    this.activeTab = name;
    if (name === "staff") StaffConsole.refresh();
    $("settingsContent").scrollTop = 0;
  }
  open(name) {
    $("openSettings").click();
    if(Cloud.formsReady&&SalesForms.panel)SalesForms.settingsOpened();
    if(WorkspaceShell.settingsView) WorkspaceShell.settingsView.open(name);
    else this.tab(name||this.activeTab||"device");
  }
  init() {
    $("buyerCard")
      .querySelector(".card-heading")
      .append($("customerPhotoTools"));
    $("companyInputs").parentElement.append($("companyDynamic"));
    $("templateActions").append($("openDesign"));
    $("vehicleSettings").append($("vehicleImageSettings"));
    for (const button of document.querySelectorAll("[data-settings-tab]"))
      button.onclick = () => this.tab(button.dataset.settingsTab);
    $("settingsTabs").onkeydown = (e) => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
      e.preventDefault();
      const tabs = [...$("settingsTabs").querySelectorAll("button")],
        at = tabs.indexOf(document.activeElement),
        next =
          e.key === "Home"
            ? 0
            : e.key === "End"
              ? tabs.length - 1
              : (at + (e.key === "ArrowLeft" ? 1 : -1) + tabs.length) %
                tabs.length;
      tabs[next].click();
      tabs[next].focus();
    };
    $("settingsShortcut").onclick = () => Activity.transition("settings","جارٍ فتح الإعدادات",()=>this.open());
    $("validation").tabIndex = 0;
    $("validation").title = "اضغط لعرض الملاحظات كاملة";
    $("validation").onclick = () => {
      const errors = [...(d.standaloneBook ? [] : calculate(d).errors), ...Services.formulaErrors];
      if (errors.length) Feedback.notice(errors.join("\n"));
    };
    $("validation").onkeydown = (e) => {
      if (e.key === "Enter") $("validation").click();
    };
    this.tab("device");
    this.arrangeFields();
  }
}
const Workspace = new WorkspaceUI();
