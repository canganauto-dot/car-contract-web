function branchHasAgent(branch){return !["الدورة","الجادرية","البياع"].includes(String(branch||"").trim().replace(/^فرع\s+/u,""));}
function contractAgent(data=d,config=cfg){
  const branch=data?.numberBranch||config.fixed.branch;
  const row=config.provinceAgents?.find(item=>item.branch===branch);
  const useDirectory=!config.offlineAgentConfigured&&(row||Cloud.formsReady);
  const fields=useDirectory?{agent:row?.name||"",agencyNo:row?.agencyNo||"",agencyDate:row?.agencyDate||"",agencyFrom:row?.agencyFrom||"",hasAgent:!!row?.name}:config.fixed;
  return {...fields,hasAgent:branchHasAgent(branch)&&!!fields.hasAgent};
}
const Plate={
  clean(value){return normalizeDigits(value).replace(/[\u061c\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/g,"");},
  // A pasted plate can arrive in visual order, with the letter at either end.
  // Keep serials as strings so a leading zero is never lost.
  parse(value){
    const text=this.clean(value).trim();
    const parts=text.match(/\d+|[^\d\s.,،:\/\\\-\u2010-\u2015]+/gu)||[];
    const letter=parts.find(s=>/^(?:[a-z]|(?=\p{L})\p{Script=Arabic})$/iu.test(s));
    const numbers=parts.filter(s=>/^\d+$/.test(s));
    const result={text,region:"",arabic:false};
    if(parts.length!==numbers.length+(letter?1:0)||numbers.length>2)return result;
    result.arabic=!!letter&&/\p{Script=Arabic}/u.test(letter);
    const isCode=s=>/^(?:1[1-9]|2\d)$/.test(s);
    if(letter&&numbers.length===1){
      const digits=numbers[0];
      if(digits.length<=6){
        // Baghdad plates are also entered without a province code. Never invent one in print.
        result.region="baghdad";
        return result;
      }
      if(digits.length!==7)return result;
      const first=isCode(digits.slice(0,2)),last=isCode(digits.slice(-2));
      if(first===last)return result;
      numbers.splice(0,1,...(first?[digits.slice(0,2),digits.slice(2)]:[digits.slice(-2),digits.slice(0,-2)]));
    }
    const index=numbers.findIndex(isCode);
    if(index<0)return result;
    const code=numbers[index],serial=numbers[1-index];
    result.region=code==="11"?"baghdad":/^(?:21|22|23|24)$/.test(code)?"north":"other";
    if(letter&&serial&&(result.arabic||parts[0]!==code||parts[1]!==letter))
      result.text=[code,letter,serial].join(" ");
    return result;
  },
  direction(value){
    const raw=this.clean(value).trim();
    return /^\d{2}/.test(raw)||!/\p{Script=Arabic}/u.test(raw)?"ltr":"rtl";
  },
  region(value){return this.parse(value).region;},
  labels:{north:"شمالي",baghdad:"بغداد",other:"محافظة أخرى"},
  effective(data,key="plate"){
    const override=data[key+"RegionOverride"];
    return Object.hasOwn(this.labels,override)?override:this.region(data[key]);
  },
  documentValue(data,key){
    return this.printed(data[key]);
  },
  async refreshPreference(signal){
    if(!Cloud.formsReady||typeof Cloud.account.plateCompanyRouting!=="boolean")return;
    const account=Cloud.account;
    const enabled=await Cloud.request("form_brand_preference",{plateRouting:null},true,signal);
    if(Cloud.account===account&&typeof enabled==="boolean")account.plateCompanyRouting=enabled;
  },
  settings(){
    const row=$("plateRoutingRow"),toggle=$("plateRouting");
    if(!row||!toggle)return;
    row.hidden=Cloud.enabled&&!Cloud.brands.some(c=>c?.id==="bakheet"&&c.role==="administrator");
    if(row.hidden||toggle.disabled)return;
    toggle.checked=this.routingEnabled;
    toggle.onchange=async()=>{
      const enabled=toggle.checked;toggle.disabled=true;
      try{
        if(Cloud.formsReady)Cloud.account.plateCompanyRouting=await Cloud.call("form_brand_preference",{plateRouting:enabled});
        else{cfg.plateCompanyRouting=enabled;await saveConfig();}
      }catch(error){toggle.checked=this.routingEnabled;await Feedback.error(error);}
      finally{toggle.disabled=false;}
    };
  },
  get routingEnabled(){
    return (Cloud.formsReady?Cloud.account.plateCompanyRouting:cfg.plateCompanyRouting)!==false;
  },
  suggestedCompany(data,key="plate",branch=data.numberBranch||cfg.fixed.branch){
    if(!this.routingEnabled||data.plateCompanyMode!=="auto"||data.bookNoCompany||BookModels.isBank(data))return "";
    const choices=Cloud.writingBrands(branch);
    if(!BranchBrands.canRoute(choices))return "";
    const available=id=>choices.some(b=>b.id===id)?id:"";
    const region=this.effective(data,key);
    if(region==="north")return available("bakheet");
    if(region==="other")return available("imad");
    const model=normalizeDigits(key==="oldPlate"?data.oldModel:data.model).trim();
    if(region==="baghdad"&&/^(?:19|20)\d{2}$/.test(model))return available(Number(model)<=2023?"bakheet":"imad");
    return "";
  },
  async routeDocument(data,key="plate"){
    while(Services.changingCompany)await Services.changingCompany;
    if(d!==data)return;
    const next=this.suggestedCompany(data,key);
    if(!next||next===printedCompany(data))return;
    const choices=$(data.standaloneBook?"bookCompany":"companySelect");
    if(!choices||choices.disabled||!Array.from(choices.options).some(o=>o.value===next&&!o.disabled))return;
    if(Cloud.formsReady&&!Cloud.brands.some(c=>c.id===next&&c.branches.some(b=>b.name===(data.numberBranch||cfg.fixed.branch))))return;
    await Services.selectCompany(next,false,true);
  },
  printed(value){
    const {text,arabic}=this.parse(value);
    // Isolate the single Arabic letter too, or it pulls the following digits to its left.
    if(arabic)return "\u2066"+text.replace(/\p{Script=Arabic}/u,"\u2066$&\u2069")+"\u2069";
    return text?(this.direction(text)==="rtl"?"\u2067":"\u2066")+text+"\u2069":"";
  },
  setInput(input,value,commit=true){
    const parsed=this.parse(value),clean=commit?parsed.text:this.clean(value);
    if(input.value!==clean){
      const start=input.selectionStart,end=input.selectionEnd;
      input.value=clean;
      if(!commit&&start!==null)input.setSelectionRange(this.clean(value.slice(0,start)).length,this.clean(value.slice(0,end)).length);
    }
    input.dir=parsed.arabic?"ltr":this.direction(clean);
    input.style.unicodeBidi=parsed.arabic?"isolate-override":"";
  },
  bind(input){
    this.setInput(input,input.value);
    // Do not move the prefix or the caret in the middle of typing a serial.
    input.addEventListener("input",e=>{
      if(!e.isComposing)this.setInput(input,input.value,e.inputType==="insertFromPaste"||e.inputType==="insertFromDrop"||e.data?.length>1);
    },true);
    input.addEventListener("change",()=>this.setInput(input,input.value),true);
  }
};
function variableBase(r = calculate(d),compact=false,inputs=FieldStudio.inputValues()) {
  const c = co(),
    f = {...cfg.fixed,...contractAgent()};
  const result = {
    ...d,
    ...inputs,
    ...f,
    ...Object.fromEntries(Object.keys(TransferLetter.contactFields).map(key=>[key,VariableRules.companyText(key,c)])),
    company: d.bookNoCompany?"":VariableRules.companyText("company",c),
    shortCompany: c.name,
    transferAddressee: (branchHasAgent(d.numberBranch||cfg.fixed.branch)&&(cfg.provinceAgents||[]).find(a=>a.branch===(d.numberBranch||cfg.fixed.branch))?.name) || VariableRules.companyText("transferAddressee",c),
    manager: c.manager,
    competentCourt: VariableRules.companyText("competentCourt",c),
    address: VariableRules.companyText("address",c),
    phone: c.phone || "",
    date: dateLabel(d.contractDate),
    depositDate: archivedCalculations.has(d)&&d.depositDate?dateLabel(d.depositDate):"",
    firstDate: dateLabel(d.firstDate),
    lastDate: dateLabel(r.lastDate),
    agencyDate: f.hasAgent?dateLabel(f.agencyDate):"",
    agencyNo:f.hasAgent?f.agencyNo:"",agencyFrom:f.hasAgent?f.agencyFrom:"",
    buyerIdDate: dateLabel(d.buyerIdDate),
    guarantorIdDate: dateLabel(d.guarantorIdDate),
    agent: f.hasAgent ? f.agent : "",
    number: d.number,
    branch: d.numberBranch || f.branch,
    total: money(r.total),
    totalWords: words(r.total),
    deposit: money(r.deposit),
    depositWords: words(r.deposit),
    payment: money(r.payment),
    paymentWords: words(r.payment),
    last: r.omitFinalAmount ? "—" : r.last < 0 ? "-" : money(r.last),
    lastWords: r.omitFinalAmount ? "—" : r.last < 0 ? "-" : words(r.last),
    remaining: money(r.remaining),
    remainingWords: words(r.remaining),
    duration: r.duration,
    count: r.count || "",
  };
  const values=Services.enrichContext(result,r);
  values.number=d.number;
  values.branch=d.numberBranch||f.branch;
  values.plate=Plate.documentValue(d,"plate");values.oldPlate=Plate.documentValue(d,"oldPlate");
  Object.assign(values,BookModels.values(d));
  PaperLayout.companyLines(c).forEach((line,i)=>values["headerCompany"+i]=line);
  if(External.active())External.context(values);
  if(d.contractType==="cash")Cash.context(values,r,compact);
  values.balancingLast=money(r.remaining-r.earlyCount*r.earlyPayment-r.secondCount*r.payment);
  if(d.contractType==="exchange")values.note=d.notes||"";
  d.extras.forEach((x,i)=>{
    values["extraLabel"+i]=x.label;
    values["extraMoney"+i]=money(amount(x.amount));
    values["extraWords"+i]=words(amount(x.amount));
    values["extraDate"+i]=dateLabel(x.date);
  });
  splitBills(r.outstanding??r.remaining).forEach((n,i)=>{
    values["bill"+i]=money(n);
    values["billWords"+i]=words(n);
  });
  return values;
}
function context(r=calculate(d),compact=false,pages=App.displayPages,design=App.mode==="design",external=false) {
  const base=SmartTables.variables(variableBase(r,compact,FieldStudio.inputValues(pages)),pages,design);
  // Imported purchase pages need their parties before any text is composed.
  // A borrowed sheet must not replace the main contract's company and manager.
  if(external){
    const fields={};External.context(fields);
    for(const [key,value] of Object.entries(fields))if(key.startsWith("external")||external==="page")base[key]=value;
  }
  const result=VariableRules.resolve(base,r);
  Services.formulaErrors=VariableRules.errors(result.values,pages);
  return result.values;
}
let ctx = {};
function interpolate(template) {
  return esc(template).replace(
    /\{\{(\w+)\}\}/g,
    (_, k) => '<span class="v">' + esc(ctx[k] ?? "") + "</span>",
  );
}
function saveDraft({schedule = true} = {}) {
  if (d.rewriteRevision) {
    $("saveStatus").textContent="تعديل مؤقت بانتظار اعتمادك";
    return;
  }
  if (!d.number && !d.recordId) return;
  if(schedule && Services.saveCurrent(d)===false){$("saveStatus").textContent="مستند جديد";return;}
  const current=d;current.updatedAt=Date.now();
  putDB("draft",current)
    .then(()=>{
      if(d!==current)return;
      const conflict=Services.draftConflict;
      $("saveStatus").textContent=conflict && conflict.record===current.recordId
        ? conflict.error.message : "حُفظت المسودة محلياً";
    })
    .catch(
      () =>
        ($("saveStatus").textContent =
          "احفظ بيانات العقد JSON؛ التخزين المحلي غير متاح"),
    );
}

const dataDefs = {
  oldVehicleInputs: [
    ["oldCar", "نوع السيارة", "car"],
    ["oldColor", "اللون"],
    ["oldModel", "الموديل"],
    ["oldPlate", "رقم اللوحة"],
    ["oldMileage", "العداد"],
    ["oldVin", "الشاصي"],
  ],
  buyerInputs: [
    ["buyer", "اسم المشتري", "text", true],
    ["buyerId", "رقم الهوية"],
    ["buyerIdDate", "تاريخ الإصدار", "date"],
    ["buyerIdFrom", "محل الإصدار", "text", true],
    ["buyerAddress", "العنوان", "text", true],
    ["district", "محلة"],
    ["street", "زقاق"],
    ["house", "دار"],
    ["buyerPhone", "رقم الهاتف", "tel"],
  ],
  carInputs: [
    ["car", "نوع السيارة أو رقمها", "car", true],
    ["brand", "التصنيف", "brand"],
    ["color", "اللون"],
    ["model", "الموديل"],
    ["plate", "رقم اللوحة"],
    ["mileage", "العداد"],
    ["vin", "الشاصي", "text", true],
  ],
  noteInputs: [
    ["warrantyYears", "مدة الضمان / سنة", "number"],
    ["noWarranty", "خارج الضمان", "checkbox"],
  ],
  financialNotes: [["notes", "الملاحظة", "textarea", true]],
  paymentInputs: [
    ["total", "المبلغ الكلي", "money"],
    ["deposit", "المقدمة", "money"],
  ],
  installmentInputs: [
    ["count", "عدد الأقساط مع الأخير", "number"],
    ["payment", "القسط الواحد", "money"],
    ["firstDate", "بداية الأقساط", "date"],
    ["phaseEnabled", "أقساط بمرحلتين", "checkbox", true],
    ["phasePayment", "قيمة المرحلة الأولى", "money"],
    ["phaseCount", "عدد المرحلة الأولى", "number"],
    ["phaseSecondCount", "عدد المرحلة الثانية", "number"],
  ],
  guarantorInputs: [
    ["guarantor", "اسم الكفيل", "text", true],
    ["guarantorId", "رقم الهوية"],
    ["guarantorIdDate", "تاريخ الإصدار", "date"],
    ["guarantorIdFrom", "محل الإصدار", "text", true],
    ["guarantorAddress", "العنوان", "text", true],
    ["guarantorDistrict", "محلة"],
    ["guarantorStreet", "زقاق"],
    ["guarantorHouse", "دار"],
    ["guarantorPhone", "رقم الهاتف", "tel"],
  ],
};
const fixedDefs = [
  ["organizer", "الاسم الثنائي"],
  ["branch", "الفرع"],
  ["staffTitle", "الصفة في الشركة"],
  ["nextNumber", "بداية تسلسل الفرع الجديد", "number"],
  ["hasAgent", "إظهار بيانات الوكيل", "checkbox", true],
  ["agent", "اسم الوكيل", "text", true],
  ["agencyNo", "رقم الوكالة"],
  ["agencyDate", "تاريخ الإصدار", "date"],
  ["agencyFrom", "صادرة من", "text", true],
];
function commitDocumentInput() {
  const input = document.activeElement;
  if (input?.matches("input,select,textarea") && input.closest("#fillPanel, #toolbar")) input.blur();
  flushInputPreview();
}
function copyPartyAddress(key, target, input, find = $, mirrorNative = false) {
  if (!["buyerAddress", "guarantorAddress"].includes(key) || input.value.trim() !== "=") return false;
  const buyer = ["buyerAddress", "district", "street", "house"];
  const guarantor = ["guarantorAddress", "guarantorDistrict", "guarantorStreet", "guarantorHouse"];
  const [to, from] = key === "buyerAddress" ? [buyer, guarantor] : [guarantor, buyer];
  // Use the current form only. Its other party may still be focused or not committed.
  const source = from.map(field => find(field)?.value ?? target[field] ?? "");
  if (!source.some(value => String(value).trim())) {
    input.value = target[key] || "";
    return false;
  }
  to.forEach((field, i) => {
    target[field] = source[i];
    const control = find(field);
    if (control) control.value = source[i];
    if (mirrorNative && $(field)) $(field).value = source[i];
  });
  input.value = target[key];
  return true;
}
function buildFields(where, defs, target, onChange) {
  $(where).replaceChildren();
  for (const [key, title, type = "text", full = false] of defs) {
    const label = document.createElement("label");
    if (full) label.className = "full";
    const text = document.createElement("span");
    text.textContent = title;
    let input = document.createElement(
      type === "textarea" ? "textarea" : type === "brand" ? "select" : "input",
    );
    input.id = target === cfg.fixed ? "fixed-" + key : key;
    input.dataset.field = key;
    if (input.id === "brand") input.tabIndex = -1;
    if (type === "brand")
      for (const [value, text] of [
        ["auto", "تلقائي"],
        ["changan", "شانجان"],
        ["deepal", "ديبال"],
      ]) {
        input.add(new Option(text, value));
      }
    else if (type !== "textarea") {
      input.type = ["money", "car"].includes(type) ? "text" : type;
      if (type === "money") input.inputMode = "numeric";
      if (type === "number") {
        input.min = "0";
        input.step = "1";
      }
    }
    EntryLimits.apply(input,key,type);
    if (type === "car") Workspace.bindCar(input);
    if (type === "checkbox") {
      input.checked = !!target[key];
      label.className += " check";
    } else input.value = target[key] ?? "";
    if(key==="plate"||key==="oldPlate")Plate.bind(input);
    if (type === "textarea") input.rows = 3;
    if(where==="fixedInputs" && Cloud.enabled && ["organizer","staffTitle","branch"].includes(key))input.disabled=true;
    input.addEventListener("change", () => {
      copyPartyAddress(key, target, input);
      const val = type === "checkbox" ? input.checked : input.value;
      if(key==="car"){
        setDocumentCar(target,val);
        if($("brand"))$("brand").value=target.brand;
      }else target[key] = val;
      Services.fieldChanged(key, input);
      onChange(key);
    });
    if (key === "car") input.addEventListener("blur", resolveCar);
    label.append(text, input);
    $(where).append(label);
  }
}
function buildInputs() {
  const focused = document.activeElement;
  if (focused?.matches("input,select,textarea") && focused.closest("#fillPanel")) focused.blur();
  FillLayout.restorePositions();
  delete $("installmentInputs").dataset.phaseOrder;
  $("paymentActions").querySelector("label:has(#phaseEnabled)")?.remove();
  if($("customerPhotoTools")) {delete $("customerPhotoTools").dataset.fillIndependent;$("buyerCard").append($("customerPhotoTools"));}
  const companyField=$("companySelect")?.closest("label");
  if(companyField) $("carCard").querySelector(".card-heading").append(companyField);

  ContractTemplates.list($("archiveContractType"),cfg.design,ContractTemplates.find()?.id||d.contractType||"installment");
  $("archiveContractType").onchange = (e) => {
    const value=e.target.value, documentData=d;
    return Activity.transition("contract-type","جارٍ تغيير نوع العقد",()=>{
      if(d!==documentData||Workbench.switching)return;
      const template = ContractTemplates.find(value);
      if(SheetLibrary.retired("contract:"+value)||!Cloud.canCreateDocument({...d,contractType:template?.baseType||value,templateId:template?.id})){
        e.target.value=ContractTemplates.find()?.id||d.contractType;
        return;
      }
      App.commitText();
      d.templateId = template?.id || "";
      d.contractType = template?.baseType || value;
      Object.assign(d, activeContractData(d,false,true));
      if (template) d.pages = [...new Set([...d.pages, ...template.pages.map(p=>p.id).filter(id=>id>0)])];
      App.selection.clear();
      App.cells = [];
      App.tableId = null;
      buildInputs();
      $("pagePreview").value = "1";
      App.page = 1;
      $("canvas").scrollTop = 0;
      return DocumentInk.progressive(render);
    }).catch(error=>Feedback.error(error));
  };
  for (const [where, defs] of Object.entries(dataDefs))
    buildFields(where, defs, d, updateInputPreview);
  const exchange = d.contractType === "exchange";
  $("cards").classList.toggle("exchange-form", exchange);
  $("oldVehiclePanel").hidden = !exchange;
  $("vehicleHeading").textContent = exchange ? "السيارة الجديدة" : "المركبة";
  buildFields("fixedInputs", fixedDefs.filter(([key])=>branchHasAgent(cfg.fixed.branch)||!["hasAgent","agent","agencyNo","agencyDate","agencyFrom"].includes(key)), cfg.fixed, (key) => {
    if(key==="branch"){if(!branchHasAgent(cfg.fixed.branch))cfg.fixed.hasAgent=false;buildInputs();}
    scheduleConfig();
    render();
  });
  $("contractDate").value = d.contractDate;
  $("contractTime").value = d.contractTime;
  renderExtraInputs();
  Cash.buildInputs();
  companyOptions();
  Services.decorateForm();
  External.build();
  EditorEnhancements.exchangeFields();
  FieldStudio.applyForm();
  FillDesigner.syncGuarantor();
}
function renderExtraInputs() {
  $("extraEditors").replaceChildren();
  d.extras = d.extras.slice(0, 4);
  while (d.extras.length < 4)
    d.extras.push({ label: "دفعة إضافية", amount: "", date: today() });
  d.extras.forEach((x, i) => {
    const row = document.createElement("div");
    row.className = "extra-card";
    for (const [k, type, label] of [
      ["label", "text", "عنوان الدفعة " + (i + 1)],
      ["amount", "text", "المبلغ"],
      ["date", "date", "التاريخ"],
    ]) {
      const input = document.createElement("input");
      input.type = type;
      input.id = "extra-"+k+"-"+i;
      EntryLimits.apply(input,k,k==="amount"?"money":type);
      input.value = x[k] || "";
      input.placeholder = label;
      input.setAttribute("aria-label", label);
      input.onchange = () => {
        x[k] = input.value;
        x.enabled = amount(x.amount) > 0;
        render();
      };
      if (k === "label") {
        const field=document.createElement("label"),caption=document.createElement("span");
        field.className="extra-title-field";caption.textContent="عنوان الدفعة";field.append(caption,input);row.append(field);
      } else {
        const field = document.createElement("label");
        const caption = document.createElement("span");
        caption.textContent = k === "amount" ? "قيمة الدفعة " + (i + 1) : "تاريخها";
        if (k === "amount") input.inputMode = "numeric";
        field.append(caption, input);
        if(k==="amount")Workspace.addRemovePayment(field,i,false);
        row.append(field);
      }
    }
    $("extraEditors").append(row);
  });
}

function companyOptions() {
  for (const id of ["companySelect", "settingsCompany"]) {
    $(id).replaceChildren();
    const options=id==="companySelect"?Cloud.writingBrands(d.numberBranch||cfg.fixed.branch)
      .filter(c=>!Cloud.formsReady||!["sales","finance","hr"].includes(c.department)):cfg.companies;
    for (const c of options) $(id).add(new Option(BranchBrands.choice(c,options), c.id));
    if(id==="companySelect")$(id).disabled=options.length<2;
    $(id).value = printedCompany(d);
  }
  fillCompany();
}
function fillCompany() {
  const c =
    cfg.companies.find((c) => c.id === $("settingsCompany").value) || co();
  const defs = [
    ["editCompanyName", "اسم الشركة", c.name],
    ["editCompanyFull", "الاسم الكامل", c.fullName || ""],
    ["editCompanyManager", "المدير المفوض", c.manager],
    [
      "editTransferAddressee",
      "المخاطَب في كتاب نقل الملكية",
      c.transferAddressee || "",
    ],
    ["editCompanyAddress", "العنوان", c.address || ""],
    ["editCompanyPhone", "الهاتف", c.phone || ""],
  ];
  $("companyInputs").innerHTML = defs
    .map(
      ([id, label, value]) =>
        '<label class="full">' +
        esc(label) +
        '<input id="' +
        id +
        '" value="' +
        esc(value) +
        '"></label>',
    )
    .join("");
  Services.companyPanel();
}
function renderCatalog(cars = cfg.cars) {
  const rows = $("catalogRows");
  rows.innerHTML = cars
    .map(
      (c, i) =>
        '<tr data-car-index="' +
        i +
        '"><td><input data-k="order" aria-label="ترتيب المركبة" type="number" min="1" value="' +
        c.order +
        '"></td><td><input data-k="name" aria-label="اسم المركبة" value="' +
        esc(c.name) +
        '"></td><td><select data-k="brand" aria-label="العلامة"><option value="changan" ' +
        (c.brand === "changan" ? "selected" : "") +
        '>شانجان</option><option value="deepal" ' +
        (c.brand === "deepal" ? "selected" : "") +
        '>ديبال</option></select></td><td><input data-k="cargo" type="checkbox" aria-label="مركبة حمل" ' +
        (c.cargo ? "checked" : "") + '></td><td><button aria-label="حذف المركبة" data-remove-car="' +
        i +
        '">×</button></td></tr>',
    )
    .join("");
  for (const row of rows.rows) row.vehicle = cars[Number(row.dataset.carIndex)];
  $("catalogSearch").oninput?.();
}

// Editing a filtered catalogue still works on the complete list. Add/remove
// are staged along with field edits until the user explicitly saves the list.
function catalogEdits() {
  return Array.from($("catalogRows").rows, row => ({
    ...row.vehicle,
    order: Number(row.querySelector("[data-k=order]").value),
    name: row.querySelector("[data-k=name]").value.trim(),
    brand: row.querySelector("[data-k=brand]").value,
    cargo: row.querySelector("[data-k=cargo]").checked,
  }));
}

function normalizeConfig(c) {
  if (c && typeof c === "object") delete c.pin;
  const rules=c?.design?.documentLayouts?.["contract:template-catalog"]?.variableRules;
  if(rules!==undefined&&!validVariableRules(rules))throw Error("تعريفات المتغيرات في القالب غير صالحة.");
  if (!c || !Array.isArray(c.companies) || !c.companies.length)
    throw Error("إعدادات شركات غير صالحة");
  const letters=Array.isArray(c.letterTemplates)?c.letterTemplates:[];
  c.letterTemplates=[...letters,...BookModels.templates.filter(t=>!letters.some(x=>x.id===t.id)).map(t=>({...t}))];
  if(seed.offlineCatalog)c.letterTemplates=c.letterTemplates.filter(t=>seed.offlineCatalog.includes("book:"+t.id));
  ContractTemplates.repairInstallmentRows(c.design);
  for (const company of c.companies)
    if (
      company.id === "imad" &&
      /والوكالات التجارية/.test(company.fullName || "")
    )
      company.fullName = company.fullName.replace(
        "والوكالات التجارية",
        "وتجارة السيارات",
      );
  c.companies = c.companies.map((x) => ({
    ...x,
    id: String(x.id),
    name: String(x.name),
    manager: String(x.manager || ""),
    background: safeImage(x.background),
    imageValues: Object.fromEntries(
      Object.entries(x.imageValues || {}).map(([key, value]) => [
        key,
        safeImage(value),
      ]),
    ),
  }));
  for (const values of Object.values(c.vehicleImages || {}))
    for (const key of Object.keys(values)) values[key] = safeImage(values[key]);
  for (const item of c.vehicleImageHistory || [])
    item.src = safeImage(item.src);
  for (const key of Object.keys(c.assets || {}))
    c.assets[key] = safeImage(c.assets[key]);
  c.fixed = { ...seed.config.fixed, ...c.fixed };
  c.extraPages = (c.extraPages || []).filter(
    (p) => Number.isInteger(p.id) && p.id > 8,
  );
  c.objects = (c.objects || []).filter(
    (o) =>
      Number.isInteger(o.page) &&
      ["image", "rect", "ellipse", "round", "line"].includes(o.type),
  );
  for (const o of c.objects) if (o.type === "image") o.src = safeImage(o.src);
  c.edits = c.edits || {};
  c.content = c.content || {};
  c.custom = (c.custom || []).filter(
    (x) =>
      Number.isInteger(x.page) &&
      x.page >= 1 &&
      (x.page <= 8 || (c.extraPages || []).some((p) => p.id === x.page)),
  );
  c.cars = c.cars || clone(seed.config.cars);
  c.clauses = c.clauses || clone(seed.config.clauses);
  c.assets = { ...seed.config.assets, ...c.assets };
  if(c.design)for(const [scope,layout] of Object.entries(c.design.documentLayouts||{})){
    if(scope.startsWith("book:")&&layout?.bookFieldsLayout&&layout.bookFieldsLayout.version!==2)(c.design.fillAppearance||={})[scope]=clone(layout.bookFieldsLayout);
  }
  FillLayout.upgrade(c.design);
  if (c.design?.version === 6) arrangeBillPages(c.design);
  return c;
}
function normalizeData(raw, { archived = false } = {}) {
  if(raw) {raw={...raw};delete raw.guarantorJob;}
  const result = fresh();
  if (!raw || typeof raw !== "object") return result;
  for (const k of Object.keys(result)) {
    if (["extras", "pages", "cashPayments"].includes(k)) continue;
    if (typeof result[k] === "boolean") {
      if (k in raw) result[k] = raw[k] === true;
    } else if (typeof raw[k] === "string" || typeof raw[k] === "number")
      result[k] = raw[k];
  }
  // Older files can use numeric zero for the ownership book. Keep it distinct
  // from an empty book selector throughout editing, scheduling and printing.
  if(typeof result.standaloneBook==="number")result.standaloneBook=String(result.standaloneBook);
  if (archived) {
    archivedCalculations.add(result);
    if(raw.omitFinalAmount===true)result.omitFinalAmount=true;
    if(raw.depositDate)result.depositDate=raw.depositDate;
    if (raw.paymentPlanVersion === 2) result.paymentPlanVersion = 2;
  }
  result.firstAuto = !raw.firstDate || raw.firstAuto === true;
  if (!archived || !raw.firstDate) syncInstallmentStart(result);
  // Earlier documents only recorded the selected company.
  result.plateCompanyMode=raw.plateCompanyMode==="auto"?"auto":"manual";
  if(Array.isArray(raw.formPhotos)){
    result.formPhotos=raw.formPhotos.filter(ref=>DocumentQR.uuid.test(ref?.id)&&["identity","vin"].includes(ref.kind))
      .slice(0,24).map(({id,kind})=>({id,kind}));
  }
  if(raw.offlineSalesForm===true)result.offlineSalesForm=true;
  for(const key of ["formInstallmentNote","exchangeOldDebt"])
    if(typeof raw[key]==="string")result[key]=raw[key];
  if(typeof raw.rewriteRevision==="string")result.rewriteRevision=raw.rewriteRevision;
  if(raw.transferExcluded===true)result.transferExcluded=true;
  if(typeof raw.repeatFormId==="string" && raw.repeatFormId)result.repeatFormId=raw.repeatFormId;
  if(/-F$/i.test(String(result.number)))result.offlineNumber=true;
  result.verificationCodes=DocumentQR.clean(raw.verificationCodes);
  if(Array.isArray(raw.pendingQr))result.pendingQr=raw.pendingQr.filter(v=>DocumentQR.uuid.test(v?.id)&&typeof v.signature==="string"&&v.signature.length<80000);
  result.plate=Plate.clean(result.plate);result.oldPlate=Plate.clean(result.oldPlate);
  for (const key of ["extraSlotsShown", "cashSlotsShown"])
    if (raw[key] !== undefined)
      result[key] = Math.min(4, Math.max(0, Math.trunc(Number(raw[key])) || 0));
  if (
    raw.bookValues &&
    typeof raw.bookValues === "object" &&
    !Array.isArray(raw.bookValues)
  )
    result.bookValues = Object.fromEntries(
      Object.entries(raw.bookValues).filter(
        ([k, v]) =>
          /^[a-zA-Z][a-zA-Z0-9_]{0,100}$/.test(k) && (typeof v === "string" || typeof v === "boolean"),
      ),
    );
  if (
    raw.tableData &&
    typeof raw.tableData === "object" &&
    !Array.isArray(raw.tableData)
  )
    result.tableData = Object.fromEntries(
      Object.entries(raw.tableData)
        .filter(([k, v]) => Array.isArray(v))
        .slice(0, 100)
        .map(([k, rows]) => [
          k,
          rows
            .slice(0, 2000)
            .filter((r) => r && typeof r === "object")
            .map((r) => ({
              ...Object.fromEntries(
                [
                  "trim",
                  "model",
                  "type",
                  "specs",
                  "qty",
                  "price",
                  "fuel",
                  "attachments",
                  "notes",
                  ...SmartTables.customKeys(r),
                ]
                  .filter(
                    (k) => typeof r[k] === "string" || typeof r[k] === "number",
                  )
                  .map((k) => [k, r[k]]),
              ),
              ...(r.priceLink &&
              typeof r.priceLink.catalog === "string" &&
              typeof r.priceLink.item === "string"
                ? {
                    priceLink: {
                      catalog: r.priceLink.catalog,
                      item: r.priceLink.item,
                    },
                  }
                : {}),
            })),
        ]),
    );
  if (Array.isArray(raw.extras))
    result.extras = raw.extras.slice(0, 4).map((x) => ({
      enabled: x?.enabled === true,
      label: String(x?.label || "دفعة إضافية"),
      amount: String(x?.amount || ""),
      date: String(x?.date ?? (x?.amount ? "" : today())),
    }));
  while (result.extras.length < 4)
    result.extras.push({
      enabled: false,
      label: "دفعة إضافية",
      amount: "",
      date: today(),
    });
  if (Array.isArray(raw.pages))
    result.pages = [
      ...new Set(
        raw.pages.filter(
          (n) =>
            Number.isInteger(n) &&
            n >= 1 &&
            (n <= 8 || (cfg.extraPages || []).some((p) => p.id === n) || ContractTemplates.find(result.templateId)?.pages.some(p=>p.id===n)),
        ),
      ),
    ];
  if (!cfg.companies.some((c) => c.id === result.companyId))
    result.companyId = cfg.companies[0].id;
  if (typeof raw.printCompanyId==="string" && raw.printCompanyId!==result.companyId &&
      cfg.companies.some(company=>company.id===raw.printCompanyId))
    result.printCompanyId=raw.printCompanyId;
  result.customerPhoto = safeImage(result.customerPhoto);
  Object.assign(result, cashTerms(raw));
  if (!archived) {
    Object.assign(result, activeContractData(result));
    if(BankTerms.is(result))BookModels.applyDefaults(result);
  }
  return result;
}
function offlineSequence(data){
  const branch=String(data.numberBranch || cfg.fixed.branch || "").trim();
  const year=BranchNumbers.year(data);
  const scope=JSON.stringify([branch,year]);
  return {branch,year,key:year===2026?"offline-counter:"+branch:"annual-counter:"+scope,local:KEY+"-sequence-"+scope};
}
async function allocateNumber(documentData=d) {
  const {branch,year,key,local}=offlineSequence(documentData);
  let floor=year===2026?Math.max(1,Math.floor(Number(cfg.fixed.nextNumber)||1)):1;
  try{
    floor=Math.max(floor,Number(localStorage.getItem(local))||0);
    if(year===2026)floor=Math.max(floor,Number(localStorage.getItem(KEY+"-sequence-"+String(cfg.fixed.prefix||"").trim()))||0);
  }catch{}
  for(const {data} of Services.library.entries){
    if((data.numberBranch||cfg.fixed.branch)!==branch||BranchNumbers.year(data)!==year)continue;
    const match=normalizeDigits(data.number).match(/(?:^|-)(\d{1,9})(?:-F)?$/);
    if(match)floor=Math.max(floor,Number(match[1])+1);
  }
  return new Promise((resolve,reject)=>{
    const tx=db.transaction("store","readwrite"),store=tx.objectStore("store"),read=store.get(key);
    let number;
    read.onsuccess=()=>{
      number=Math.max(floor,Number(read.result)||1);
      if(!Number.isSafeInteger(number) || number>999999999){tx.abort();return;}
      store.put(number+1,key);
    };
    tx.oncomplete=()=>resolve(String(number));
    tx.onabort=()=>reject(Error("تعذّر حجز العدد المحلي."));
  });
}
function reserveNumber(number,data=d) {
  const prefix = String(cfg.fixed.prefix || "").trim();
  const raw = String(number || "").replace(/-F$/i,"");
  const n = Number(
    prefix
      ? raw.startsWith(prefix + "-")
        ? raw.slice(prefix.length + 1)
        : NaN
      : raw,
  );
  if (Number.isSafeInteger(n) && n > 0) {
    const key = offlineSequence(data).local;
    try {
      localStorage.setItem(
        key,
        String(Math.max(n + 1, Number(localStorage.getItem(key)) || 0)),
      );
    } catch {}
  }
}
function newContract() {
  return Services.startContract();
}
function scheduleConfig() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    saveConfig().catch((e) => ($("saveStatus").textContent = e.message));
  }, 900);
}
async function saveConfig(approvedScope,{localOnly=false}={}) {
  const saved = clone(cfg);
  saved.updatedAt = Date.now();
  cfg.updatedAt = saved.updatedAt;
  SharedDefaults.pendingWrites++;
  writeQueue = writeQueue
    .catch(() => {})
    .then(async () => {
      const backup = async () => {
        const prev = await getDB("config");
        if (prev) {
          const backups = (await getDB("backups")) || [];
          backups.unshift({
            id: Date.now() + "-" + Math.random().toString(16).slice(2),
            time: new Date().toISOString(),
            config: prev,
            data: clone(d),
          });
          await putDB("backups", backups.slice(0, 10));
        }
      };
      if (approvedScope) await SharedDefaults.localDesignCache(backup);
      else await backup();
      if(!localOnly)await SharedDefaults.publish(saved,approvedScope);
      try{
        await putDB("config", saved);
        await refreshBackups();
      }catch(error){
        if(!approvedScope)throw error;
        console.warn("Approved design was saved on the host. Local cache update failed.",error);
      }
    }).finally(()=>{SharedDefaults.pendingWrites--;});
  return writeQueue;
}
function settingsJSON(config = cfg, data = fresh()) {
  const layout = clone(config);
  delete layout.pin;
  return JSON.stringify({ schemaVersion: 4, layout, data });
}

function download(name, text, type) {
  const u = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = u;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(u), 1000);
}
async function refreshBackups() {
  const list = (await getDB("backups")) || [];
  $("backupList").replaceChildren();
  for (const b of list)
    $("backupList").add(
      new Option(new Date(b.time).toLocaleString("ar-IQ"), b.id),
    );
  for(const id of ["backupList","downloadBackup","restoreBackup"]) $(id).disabled = !list.length;
  $("backupStatus").textContent = list.length ? "يحتفظ المتصفح بآخر 10 نسخ من إعداداتك." : "لا توجد نسخ محفوظة في هذا المتصفح.";
}
function readImage(file) {
  return new Promise((resolve, reject) => {
    if (!file) return reject(Error("اختر صورة"));
    if (file.size > 12000000)
      return reject(Error("الصورة كبيرة؛ استخدم صورة أقل من 12 ميغابايت."));
    const r = new FileReader();
    r.onload = () => {
      try {
        resolve(safeImage(r.result));
      } catch (e) {
        reject(e);
      }
    };
    r.onerror = () => reject(Error("تعذر قراءة الصورة"));
    r.readAsDataURL(file);
  });
}
function overflowIssues() {
  const issues = [];
  document.querySelectorAll(".paper").forEach((p) => {
    if (!Schedule.enabled(Number(p.dataset.page))) return;
    const rect = p.getBoundingClientRect();
    for (const e of p.querySelectorAll(
      ".left-column,.contract-warranty,.note-body,.body-sheet,.bill,[data-edit],[data-object]",
    )) {
      if (e.closest(".inactive") || e.classList.contains("hidden-edit"))
        continue;
      const er = e.getBoundingClientRect();
      if (
        (e.clientHeight > 0 &&
          e.scrollHeight > e.clientHeight + 3 &&
          e.matches(
            ".left-column,.contract-warranty,.note-body,.body-sheet",
          )) ||
        er.right > rect.right + 2 ||
        er.left < rect.left - 2 ||
        er.bottom > rect.bottom + 2 ||
        er.top < rect.top - 2
      ) {
        issues.push(
          "الصفحة " +
            p.dataset.page +
            ": نص يتجاوز مساحته. قلل حجمه أو عدل مكانه.",
        );
        break;
      }
    }
  });
  return [...new Set(issues)];
}
function applyContentOrder() {
  document.querySelectorAll("#pages [data-edit]").forEach((el) => {
    const p = el.parentElement;
    if (p && !p.dataset.orderParent) {
      const page = el.closest(".paper")?.dataset.page || "0";
      p.dataset.orderParent =
        page +
        "-" +
        String(p.className || p.tagName).replace(/[^a-zA-Z0-9_-]/g, "_");
    }
  });
  for (const [parentKey, ids] of Object.entries(cfg.contentOrder || {})) {
    const parent = document.querySelector(
      '[data-order-parent="' + CSS.escape(parentKey) + '"]',
    );
    if (!parent) continue;
    for (const id of ids) {
      const child = parent.querySelector(
        ':scope > [data-edit="' + CSS.escape(id) + '"]',
      );
      if (child) parent.appendChild(child);
    }
  }
}
function unchangedPrintFields() {
  const book = !!d.standaloneBook;
  const external = !book && d.contractType === "external";
  const exchange = !book && d.contractType === "exchange";
  const company = book ? "bookCompany" : "companySelect";
  const paper=!book&&$("fillPanel").classList.contains("has-contract-paper")&&!$("fillPanel").classList.contains("show-contract-options");
  const root = $(book ? "bookFields" : paper?"contractPaper":"cards");
  const visible = input => input && root?.contains(input) && input.getClientRects().length &&
    !input.closest("[hidden],[inert]") && getComputedStyle(input).visibility === "visible";
  const candidates = external
    ? [["externalBuyer", "اسم المشتري"], ["externalSeller", "اسم البائع"]]
    : [["buyer", "اسم الزبون"], ["guarantor", "اسم الكفيل"]];
  candidates.push(
    ["car", exchange ? "نوع السيارة الجديدة" : "نوع السيارة"],
    ["vin", exchange ? "شاصي السيارة الجديدة" : "الشاصي"],
    ["plate", exchange ? "لوحة السيارة الجديدة" : "اللوحة"],
  );
  if (exchange) candidates.push(["oldCar", "نوع السيارة القديمة"], ["oldVin", "شاصي السيارة القديمة"], ["oldPlate", "لوحة السيارة القديمة"]);
  candidates.push(["total", "المبلغ الكلي"], ["cashReceived", "الواصل"], ["deposit", "الواصل"]);
  const names = new Set();
  for (const [key, label] of candidates) {
    if (external && ["externalBuyer","externalSeller"].includes(key) && d[key + "Company"]) continue;
    const field = paper?root.querySelector('[data-key="'+key+'"]'):$(book ? "bookInput-" + key : key);
    if (visible(field) && !field.value.trim()) names.add(label);
  }
  const companyInput = paper?root.querySelector('[data-key="companyId"]'):$(company);
  const initialCompany = d.initialCompanyId || cfg.companies[0]?.id;
  if (visible(companyInput) && (companyInput.value === initialCompany || !companyInput.value) &&
      !(external && (d.externalBuyerCompany || d.externalSellerCompany))) names.add("الشركة");
  return [...names];
}

function bindEvents() {
  $("newContract").onclick = newContract;
  $("contractDate").onchange = () => {
    d.manualContractDate = !!$("contractDate").value;
    Services.dateChanged($("contractDate").value || today());
  };
  $("contractTime").onchange = () => {
    d.manualContractTime = !!$("contractTime").value;
    d.contractTime = $("contractTime").value || timeNow();
    render();
  };
  $("companySelect").onchange=()=>Services.selectCompany($("companySelect").value);
  $("settingsCompany").onchange = fillCompany;
  $("previewToggle").onclick = () => {
    document.body.classList.toggle("preview-only");
    $("previewToggle").textContent = document.body.classList.contains(
      "preview-only",
    )
      ? "إظهار المدخلات"
      : "إخفاء المدخلات";
  };
  $("pagePreview").onchange = () => App.changePage();
  $("openSettings").onclick = () => {
    $("appMenu").hidden = true;
    $("cards").hidden = false;
    $("settingsDrawer").hidden = false;
    $("shade").hidden = false;
    $("catalogSearch").value = "";
    renderCatalog();
    if (!WorkspaceShell.settingsView) {
      Images.vehiclePanel();
      refreshBackups();
    }
  };
  $("closeSettings").onclick = $("shade").onclick = () => {
    $("settingsDrawer").hidden = true;
    $("shade").hidden = true;
  };
  $("saveData").onclick = () =>
    download(
      "contract-" + d.number + ".json",
      JSON.stringify(
        {
          schemaVersion: 4,
          data: d,
          layout: {
            companies: cfg.companies,
            companyFields: cfg.companyFields,
            companyImageSlots: cfg.companyImageSlots,
            vehicleImageSlots: cfg.vehicleImageSlots,
            vehicleImages: cfg.vehicleImages,
            vehicleImageModels: cfg.vehicleImageModels,
            deletedCompanyImageSlots: cfg.deletedCompanyImageSlots,
            vehicleImageHistory: cfg.vehicleImageHistory,
            imageSeparationVersion: cfg.imageSeparationVersion,
            formulas: cfg.formulas,
            cars: cfg.cars,
            assets: cfg.assets,
            design: cfg.design || null,
            tables: cfg.tables || [],
            frames: cfg.frames || {},
            extraPages: cfg.extraPages || [],
            objects: cfg.objects || [],
            custom: cfg.custom,
            edits: cfg.edits,
            content: cfg.content,
            variableLabels: cfg.variableLabels || {},
          },
        },
        null,
        2,
      ),
      "application/json",
    );
  $("loadData").onclick = () => $("dataFile").click();
  $("dataFile").onchange = async () => {
    try {
      const file = $("dataFile").files[0];
      if (!file) return;
      const v = JSON.parse(await file.text());
      if (![3, 4].includes(v.schemaVersion)) throw Error("إصدار ملف غير معروف");
      if (!(await Feedback.ask("استبدال بيانات العقد الحالي؟"))) return;
      await Promise.all([SharedDefaults.ready(),DocumentInk.ready()]);
      Services.saveCurrent(d);
      await Services.flush();
      if (App.mode === "design") App.leave();
      const nextConfig = v.layout ? normalizeConfig({ ...cfg, ...v.layout }) : cfg;
      const imported=normalizeData(v.data);
      imported.numberBranch ||= nextConfig.fixed.branch;
      if(Cloud.formsReady||seed.offlineCatalog)Cloud.applyBranchBrand(imported);
      await BranchNumbers.imported(imported,v.origin==="offline");
      await DocumentQR.registerPending(imported,nextConfig);
      cfg=nextConfig;
      d=v.layout ? normalizeData({...v.data,companyId:imported.companyId,printCompanyId:imported.printCompanyId,bookNoCompany:imported.bookNoCompany,recordId:imported.recordId,number:imported.number,
        numberBranch:imported.numberBranch,numberYear:imported.numberYear,offlineNumber:imported.offlineNumber,verificationCodes:imported.verificationCodes,pendingQr:imported.pendingQr}) : imported;
      reserveNumber(d.number);
      Services.ensureSchemas();
      Images.ensure();
      Services.home = false;
      document.body.classList.remove("home-mode");
      $("homeScreen").hidden = true;
      $("appMenu").hidden = true;
      buildInputs();
      render();
    } catch (e) {
      Feedback.error(e);
    } finally {
      $("dataFile").value = "";
    }
  };
  $("exportHTML").onclick = () =>
    download("contract-settings.json", settingsJSON(), "application/json");
  $("saveCompany").onclick = async () => {
    try {
      const original = cfg.companies.find((c) => c.id === $("settingsCompany").value);
      if (!original) return;
      const c = clone(original);
      c.name = $("editCompanyName").value.trim();
      c.fullName = $("editCompanyFull").value.trim();
      c.manager = $("editCompanyManager").value;
      c.transferAddressee = $("editTransferAddressee").value.trim();
      c.address = $("editCompanyAddress").value;
      c.phone = $("editCompanyPhone").value;
      if (!c.name) throw Error("اسم الشركة مطلوب");
      if(Cloud.enabled)await Cloud.saveBrand(c);
      Object.assign(original,c);
      companyOptions();
      $("settingsCompany").value=c.id;
      fillCompany();
      render();
      scheduleConfig();
    } catch (e) {
      Feedback.error(e);
    }
  };
  $("addCompany").onclick = async () => {
    const c = {
      id: "c" + Date.now(),
      name: "شركة جديدة",
      fullName: "",
      manager: "",
      background: "",
      address: "",
      phone: "",
    };
    if(Cloud.enabled){try{await Cloud.saveBrand(c);}catch(e){await Feedback.error(e);return;}}
    cfg.companies.push(c);
    if(!Cloud.enabled)d.companyId = c.id;
    companyOptions();
    $("settingsCompany").value=c.id;fillCompany();
    render();
    scheduleConfig();
  };
  $("deleteCompany").onclick = async () => {
    if (cfg.companies.length === 1)
      return Feedback.notice("يجب الإبقاء على شركة واحدة");
    const id = $("settingsCompany").value;
    if (!(await Feedback.askDelete("حذف الشركة من القائمة؟"))) return;
    cfg.companies = cfg.companies.filter((c) => c.id !== id);
    if (d.companyId === id) d.companyId = cfg.companies[0].id;
    companyOptions();
    render();
    scheduleConfig();
  };
  $("addCar").onclick = () => {
    $("catalogSearch").value = "";
    const cars = catalogEdits();
    cars.push({
      order: Math.max(0, ...cars.map((c) => c.order)) + 1,
      name: "سيارة جديدة",
      brand: "changan",
      aliases: [],
    });
    renderCatalog(cars);
    const name=$("catalogRows").lastElementChild.querySelector("[data-k=name]");
    name.focus();name.select();
  };
  $("catalogRows").onclick = (e) => {
    const b = e.target.closest("[data-remove-car]");
    if (b) {
      const cars = catalogEdits();
      cars.splice(Number(b.dataset.removeCar), 1);
      renderCatalog(cars);
    }
  };
  $("saveCatalog").onclick = () => {
    const arr = catalogEdits();
    if (
      arr.some((c) => !Number.isInteger(c.order) || c.order < 1 || !c.name) ||
      new Set(arr.map((c) => c.order)).size !== arr.length
    )
      return Feedback.notice(
        "استخدم أرقام ترتيب صحيحة وغير مكررة وأسماء غير فارغة.",
      );
    return Images.saveCatalog(arr);
  };
  $("saveBound").onclick = async () => {
    try {
      await saveConfig();
      $("fileStatus").textContent = "حُفظت الإعدادات في هذا المتصفح";
    } catch (error) {
      Feedback.error(error);
    }
  };
  $("restoreBackup").onclick = async () => {
    const b = ((await getDB("backups")) || []).find(
      (x) => x.id === $("backupList").value,
    );
    if (!b) return;
    const scope=ContractTemplates.scopeKey(),shared=SharedDefaults.enabled&&SharedDefaults.pages;
    const restored=normalizeConfig(clone(b.config));
    const name=SheetLibrary.sources().find(([key])=>key===scope)?.[1]||"المستند الحالي";
    if (!await Feedback.ask(shared?"استعادة التصميم السابق لـ «"+name+"» واعتماده للمستخدمين؟":"استعادة الإعدادات المحفوظة مع إبقاء بيانات المستند المفتوح؟"))return;
    const prior=cfg;
    try{
      if(shared){
        SharedDefaults.requirePublisher();
        const source=ContractTemplates.scoped(restored.design,scope);
        if(!restored.design?.documentLayouts?.[scope])throw Error("لا تحتوي النسخة على تصميم محفوظ لهذا المستند.");
        const previous=ContractTemplates.scoped(prior.design,scope);
        ContractTemplates.stamp(source,previous,prior.design,scope);
        const layout={approvedLayout:true};
        for(const key of ContractTemplates.layoutKeys)if(source[key]!==undefined)layout[key]=source[key];
        cfg={...prior,design:{...prior.design,documentLayouts:{...prior.design.documentLayouts,[scope]:layout}}};
      }else cfg={...restored,fixed:prior.fixed,setupComplete:prior.setupComplete};
      await saveConfig(shared?scope:undefined);
      App.scene=null;buildInputs();render();$("backupStatus").textContent="استُعيدت النسخة السابقة.";
    }catch(error){cfg=prior;Feedback.error(error);}
  };
  $("downloadBackup").onclick = async () => {
    const b = ((await getDB("backups")) || []).find(
      (x) => x.id === $("backupList").value,
    );
    if (b)
      download(
        "contract-backup.json",
        settingsJSON(b.config, b.data),
        "application/json",
      );
  };
  $("printAll").onclick = () => d.rewriteRevision ? Workbench.rewriteActions() : prepareDocumentOutput(false);
}

async function prepareDocumentOutput(issueOnly,printOnly=false){
    if(printOnly&&(!d.rewriteRevision||issueOnly))return;
    if(Cloud.formsReady&&!Cloud.canCreateDocument(d))return Feedback.notice("هذا النموذج غير متاح ضمن صلاحيات الكتابة في فرعك.");
    const selected=d;
    if(Images.pending && !(await Images.pending))return;
    if(Services.changingCompany && !(await Services.changingCompany))return;
    if(d!==selected)return;
    const record=selected.recordId, company=printedCompany(selected), noCompany=!!selected.bookNoCompany;
    const current=()=>d===selected && d.recordId===record && printedCompany(d)===company && !!d.bookNoCompany===noCompany && !Services.changingCompany;
    if(Cloud.formsReady&&!Cloud.restricted){
      try{await Cloud.loadDirectory();}catch(error){if(current())await ContractFiles.outputError(error,selected);return;}
    }
    await Activity.documentReady();
    if(!current())return Feedback.notice("تغيّر المستند أو الشركة. اختر الطباعة من المستند المطلوب.");
    commitDocumentInput();
    DocumentInk.drain();
    Services.refreshPrintClock();
    App.commitText();
    const unchanged = unchangedPrintFields();
    const reminder = unchanged.length ? "الحقول التي لم تتغيّر:\n• " + unchanged.join("\n• ") : "";
    const r = calculate(d);
    const selectedPapers=[...$("pages").querySelectorAll(".paper[data-page]")].filter(p=>Schedule.enabled(Number(p.dataset.page)));
    const {errors:blockers,warning}=VariableRules.report(selectedPapers);
    if (!App.displayPages.some(p => Schedule.enabled(p.id))) blockers.push("اختر صفحة واحدة على الأقل");
    if (PrintPlan.isBook(d))blockers.push(...BookModels.errors(d));
    else {
      if(!issueOnly&&!printOnly&&Cloud.formsReady){
        try{SalesForms.publication(d);}catch(error){blockers.push(error.message);}
      }else if(!printOnly){
        const sellerMessage=SalesForms.sellerMessage(d);if(sellerMessage)blockers.push(sellerMessage);
      }
      if (Array.isArray(cfg.requiredFields)) {
        Workspace.markMissing(r);
        const root=$("fillPanel").classList.contains("has-contract-paper")&&!$("contractPaper")?.hidden?$("contractPaper"):$("cards");
        const required = [...root.querySelectorAll(".missing-value")].filter(el =>
          !el.closest("[hidden],[inert]") && el.getClientRects().length);
        if (required.length) {
          const labels = new Set(required.map(el => el.getAttribute("aria-label") ||
            el.closest("label")?.textContent.trim() || el.placeholder));
          blockers.push("أكمل الخانات الأساسية: " + [...labels].join("، "));
        }
      }
      blockers.push(...r.errors);
      if (d.car && d.brand === "auto" && !detectBrand(d.car)) blockers.push("حدد تصنيف السيارة قبل الطباعة");
    }
    if (blockers.length) return Feedback.notice([reminder, blockers.join("\n")].filter(Boolean).join("\n\n"));
    if(BankTerms.is(selected)||BankDelivery.is(selected)){
      try{await (BankTerms.is(selected)?BankNominations:BankDelivery).verify(selected);}
      catch(error){if(current())await Feedback.notice(error.message);return;}
      if(!current())return;
    }
    const old = $("pagePreview").value;
    $("pagePreview").value = "all";
    applyPageVisibility();
    const overflow = overflowIssues();
    if (overflow.length) {
      $("pagePreview").value = old;
      applyPageVisibility();
      return Feedback.notice([reminder, overflow.join("\n")].filter(Boolean).join("\n\n"));
    }
    const missing = reminder ? [reminder] : [];
    if(!PrintPlan.isBook(d) && r.installmentWarning)missing.unshift(r.installmentWarning);
    if(warning)missing.push(warning);
    if (!d.standaloneBook && Schedule.enabled(2) && !Images.source({ binding: "receipt" }))
      missing.push("صورة الصفحة الثانية لم تضف");
    if (!d.standaloneBook && Schedule.enabled(5) && !Images.source({ binding: "maintenance" }))
      missing.push("صورة الصيانة لم تضف");
    if (
      missing.length &&
      !(await Feedback.ask(
        missing.join("\n") + (issueOnly ? "\nهل تريد إصدار المستند بهذه البيانات؟" : "\nهل تريد طباعة المستند بهذه البيانات؟"),
      ))
    ) {
      $("pagePreview").value = old;
      applyPageVisibility();
      return;
    }
    try{
      if(!current())throw Error("تغيّر المستند أو الشركة. اختر الطباعة من المستند المطلوب.");
      if(Cloud.enabled)Cloud.designVersion(cfg);
      if(selected.rewriteRevision){
        const concurrentPrint=!issueOnly&&!PrintPlan.isBook(selected);
        if(!concurrentPrint&&!printOnly)await Services.flush();
        await Cloud.checkReplacement(selected,concurrentPrint);
        if(!current())return;
      }
      const deal=BranchNumbers.repeatSignature(d);
      if(printOnly){
        const original=Archive.editSource?.entry.data;
        if(!Cloud.canCreateDocument(d))throw Error("لا تملك صلاحية طباعة هذا المستند.");
        if(!original||original.recordId!==d.recordId||String(original.number)!==String(d.number)||
          original.companyId!==d.companyId||original.numberBranch!==d.numberBranch||!d.number||d.numberUnconfirmed||d.numberRequest)
          throw Error("أعد فتح المستند المؤرشف للتحقق من العدد.");
        // The regular number check can reserve a number or submit changed repeat
        // terms for approval. A paper copy must do neither.
        if((original.repeatFormId||d.repeatFormId)&&BranchNumbers.repeatSignature(original)!==deal)
          throw Error("تغيّرت بيانات الصفقة المرتبطة. افتح العقد المحفوظ لطباعة نسخة منه.");
      }else await BranchNumbers.verify(d,!issueOnly);
      if(!current()||deal!==BranchNumbers.repeatSignature(d))throw Error("تغيّرت بيانات المستند. راجعها وأعد المحاولة.");
      let printLogos;
      if(!issueOnly){
        printLogos=await WebResources.loadPrintLogos(selectedPapers);
        if(!current()||deal!==BranchNumbers.repeatSignature(d))throw Error("تغيّرت بيانات المستند. راجعها وأعد المحاولة.");
      }
      if(printOnly){
        if(DocumentQR.needsIssue()||DocumentQR.selected().some(el=>d.verificationCodes?.[el.dataset.qrPage]?.change))
          throw Error("تغيّرت بيانات الباركود. للطباعة فقط، افتح النسخة المحفوظة من الأرشيف.");
      }else await DocumentQR.issueSelected();
      if(!current()||deal!==BranchNumbers.repeatSignature(d))throw Error("تغيّرت بيانات المستند. راجعها وأعد المحاولة.");
      if(issueOnly){
        await Services.archivePrint(Services.issueSnapshot());
      }else{
        BranchNumbers.printing=BranchNumbers.signature(d);
        App.printLogos=printLogos;
        Services.printOnly=printOnly;
        try{window.print();}finally{Services.printOnly=false;App.printLogos=null;}
      }
    }catch(error){if(current())await ContractFiles.outputError(error,selected);}
    finally{if(!App.printing)BranchNumbers.printing=null;}
    $("pagePreview").value = old;
    applyPageVisibility();

}
