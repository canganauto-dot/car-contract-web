/* Contract workflow, company schema and arithmetic expressions. No editor event overrides. */
function arithmetic(expression, resolve) {
  const source = normalizeDigits(expression).trim();
  if (source.length > 500) throw Error("المعادلة طويلة");
  const tokens =
    source.match(/\d+(?:\.\d+)?|[A-Za-z_][A-Za-z_0-9]*|[()+\-*/%,]/g) || [];
  if (tokens.join("") !== source.replace(/\s/g, ""))
    throw Error("استخدم أرقاماً وأسماء خانات وعمليات حسابية فقط");
  let at = 0, skipDivision = false;
  const functions = {
    IF: (condition, yes, no) => condition ? yes : no,
    POS: value=>Number(value>0),
    FLOOR: Math.floor,
    CEIL: Math.ceil,
    SUM: (...v) => v.reduce((a, b) => a + b, 0),
    MIN: Math.min,
    MAX: Math.max,
    ABS: Math.abs,
    ROUND: (v, d = 0) =>
      Math.round(v * 10 ** Math.max(0, Math.min(6, d))) /
      10 ** Math.max(0, Math.min(6, d)),
  };
  function factor() {
    const t = tokens[at++];
    if (t === "-") return -factor();
    if (t === "+") return factor();
    if (t === "(") {
      const n = expr();
      if (tokens[at++] !== ")") throw Error("قوس ناقص");
      return n;
    }
    if (/^\d/.test(t || "")) return Number(t);
    if (/^[A-Za-z_]/.test(t || "")) {
      if (tokens[at] === "(") {
        at++;
        const fn = functions[t.toUpperCase()];
        if (!Object.hasOwn(functions,t.toUpperCase())) throw Error("دالة غير معروفة: " + t);
        const args = [];
        if (tokens[at] !== ")") {
          do {
            const previous=skipDivision;
            if(t.toUpperCase()==="IF"&&args.length>0)skipDivision ||= args.length===(args[0]?2:1);
            args.push(expr());
            skipDivision=previous;
            if(tokens[at]===","&&tokens[at+1]===")")throw Error("وسيط ناقص بعد الفاصلة");
            if (tokens[at] !== ",") break;
            at++;
          } while (at < tokens.length);
        }
        if (tokens[at++] !== ")" || !args.length)
          throw Error("وسائط الدالة غير صحيحة");
        const arity={IF:[3],POS:[1],FLOOR:[1],CEIL:[1],ABS:[1],ROUND:[1,2]}[t.toUpperCase()];
        if(arity&&!arity.includes(args.length))throw Error("راجع عدد وسائط الدالة "+t);
        return fn(...args);
      }
      return resolve(t);
    }
    throw Error("المعادلة غير مكتملة");
  }
  function term() {
    let n = factor();
    while (["*", "/", "%"].includes(tokens[at])) {
      const op = tokens[at++],
        b = factor();
      if ((op === "/" || op === "%") && b === 0 && !skipDivision) throw Error("قسمة على صفر");
      n = op === "*" ? n * b : op === "/" ? n / b : n % b;
    }
    return n;
  }
  function expr() {
    let n = term();
    while (["+", "-"].includes(tokens[at])) {
      const op = tokens[at++],
        b = term();
      n = op === "+" ? n + b : n - b;
    }
    return n;
  }
  const value = expr();
  if (at !== tokens.length || !Number.isFinite(value) || Math.abs(value) > 1e15)
    throw Error("نتيجة غير صالحة");
  return value;
}
const Feedback = {
  queue: Promise.resolve(),
  open(message, confirm, acceptLabel, action, destructive = false) {
    const display = () =>
      new Promise((resolve) => {
        const dialog = $("feedbackDialog");
        $("feedbackHeading").textContent = confirm ? "تأكيد الإجراء" : "تنبيه";
        $("feedbackMessage").textContent = String(message);
        $("feedbackAccept").textContent = acceptLabel || (confirm ? "تأكيد" : "موافق");
        $("feedbackCancel").hidden = !confirm;
        if(action)$("feedbackCancel").after(action);
        if(destructive){
          // A release after the hold must not click the next dialog's submit button.
          const accept = $("feedbackAccept");
          const hold = DeleteMotion.button(dialog, () => dialog.close("yes"));
          accept.replaceWith(hold);
          dialog.addEventListener("close", () => hold.replaceWith(accept), {once:true});
        }
        dialog.returnValue = "";
        dialog.addEventListener(
          "close",
          () => {action?.remove();resolve(dialog.returnValue === "yes");},
          { once: true },
        );
        dialog.showModal();
        $(confirm ? "feedbackCancel" : "feedbackAccept").focus();
      });
    return (this.queue = this.queue.then(display, display));
  },
  error(error,stage="runtime") {
    if(error?.name==="AbortError")return Promise.resolve();
    return this.open(Diagnostics.failure(error,stage).message,false);
  },
  notice(message) {
    return this.open(message, false);
  },
  ask(message, acceptLabel, {destructive = false} = {}) {
    return this.open(message, true, acceptLabel, null, destructive);
  },
  askDelete(message, acceptLabel) {
    return this.ask(message, acceptLabel, {destructive:true});
  },
};
class ContractServices {
  constructor() {
    this.home = true;
    this.library = { version: 1, entries: [], configs: {}, updatedAt: 0 };
    this.queue = Promise.resolve();
    this.pendingData = null;
    this.timer = null;
    this.clipboard = null;
    this.printCandidate = null;
    this.initialized = false;
    this.formulaErrors = [];
  }
  ensureSchemas() {
    cfg.companyFields = cfg.companyFields || [];
    cfg.companyImageSlots = cfg.companyImageSlots || [];
    cfg.formulas = cfg.formulas || [];
    for (const c of cfg.companies) {
      c.values = c.values || {};
      c.imageValues = c.imageValues || {};
      for (const f of cfg.companyFields)
        if (!(f.key in c.values)) c.values[f.key] = "";
    }
  }
  enrichContext(result,r = calculate(d)) {
    const c = co();
    result.day = /^\d{4}-\d{2}-\d{2}$/.test(d.contractDate || "")
      ? [
          "الأحد",
          "الاثنين",
          "الثلاثاء",
          "الأربعاء",
          "الخميس",
          "الجمعة",
          "السبت",
        ][new Date(d.contractDate + "T12:00:00Z").getUTCDay()]
      : "";
    for (const f of cfg.companyFields || [])
      result[f.key] = c.values?.[f.key] ?? "";
    result.phaseAmount=money(r.earlyPayment);
    result.phaseCount=r.earlyCount;
    result.phaseSecondCount=r.secondCount;
    result.phaseInterval=r.interval>1&&r.earlyCount?"، كل "+r.interval+" أشهر":"";
    result.intervalMonths = r.interval;
    result.phaseSecondDate = dateLabel(r.secondDate);
    return result;
  }
  upgradeScene(scene) {
    TransferLetter.upgradeVehicleTables(scene);
    arrangeBillPages(scene);
    if (scene.installmentStages) return;
    for (const page of scene.pages) {
      const intro = page.nodes.find((n) => n.id === "installmentIntro"),
        wordsNode = page.nodes.find((n) => n.id === "paymentWords");
      if (!intro || !wordsNode) continue;
      const standard = page.nodes.filter((n) =>
        [
          "installmentIntro",
          "payment",
          "payment-label",
          "paymentWords",
        ].includes(n.id),
      );
      const peers = standard.filter((n) => n !== intro),
        left = Math.min(...peers.map((n) => n.x)),
        right = Math.max(...peers.map((n) => n.x + n.w));
      for (const n of standard) n.condition = "standard";
      for (const n of page.nodes)
        if (
          n.type === "shape" &&
          Math.abs(n.x - wordsNode.x) < 0.2 &&
          Math.abs(n.y - wordsNode.y) < 0.2
        )
          n.condition = "standard";
      if ((intro.html || "").includes("تدفع أقساط"))
        intro.html = "{{scheduleIntro}}";
      page.nodes.push(
        {
          ...clone(intro),
          id: "installment-phase-one",
          name: "المرحلة الأولى للأقساط",
          html: "{{phaseFirstLine}}",
          condition: "phase",
          verticalAlign: "middle",
          weight: "400",
        },
        {
          ...clone(wordsNode),
          id: "installment-phase-two",
          name: "المرحلة الثانية للأقساط",
          x: left,
          y: page.nodes.find(n=>n.id==="payment-label")?.y ?? wordsNode.y,
          w: right - left,
          html: "{{phaseSecondLine}}",
          condition: "phase",
          fontSize: intro.fontSize,
          lineHeight: intro.lineHeight,
          verticalAlign: "middle",
          weight: "400",
          align: "right",
        },
      );
    }
    scene.installmentStages = true;
  }
  alignInstallmentStages(page){
    const intro=page.nodes.find(n=>n.id==="installmentIntro");
    const row=page.nodes.find(n=>n.id==="payment-label");
    for(const [id,token,oldTop,anchor] of [
      ["installment-phase-one","phaseFirstLine",192,intro],
      ["installment-phase-two","phaseSecondLine",198,row],
      ["exchange-phase-one","phaseFirstLine"],
      ["exchange-phase-two","phaseSecondLine"],
    ]){
      const node=page.nodes.find(n=>n.id===id);
      if(node?.html!=="{{"+token+"}}")continue;
      if(anchor&&intro&&node.x===107&&node.w===89&&node.y===oldTop&&node.h===6&&node.fontSize===14&&
        node.align==="right"&&!node.verticalAlign){
        Object.assign(node,{y:anchor.y,h:Math.min(5.6,anchor.h),fontSize:intro.fontSize,
          lineHeight:intro.lineHeight,verticalAlign:"middle"});
      }
      if(!node.stageStyle){
        if(!node.weight||Number(node.weight)===400)node.weight="700";
        node.stageStyle=1;
      }
    }
  }
  fieldChanged(key, input) {
    if (key === "total" || key === "deposit") TransferLetter.paymentChanged(d);
    if (key === "firstDate") {
      input.value = syncInstallmentStart(d, input.value);
    }
    if (key === "phaseEnabled" && d.phaseEnabled && !d.phaseSecondCount) {
      d.phaseSecondCount = String(
        Math.max(0, amount(d.count) - amount(d.phaseCount) - 1),
      );
      if ($("phaseSecondCount"))
        $("phaseSecondCount").value = d.phaseSecondCount;
    }
    this.decorateForm();
  }
  dateChanged(value) {
    d.contractDate = value;
    $("firstDate").value = syncInstallmentStart(d);
    render();
  }
  decorateForm() {
    Workspace.arrangeFields();
    const phaseToggle = $("phaseEnabled").closest("label");
    if (!FillLayout.origins.has(phaseToggle) && phaseToggle.parentElement !== $("paymentActions")) $("paymentActions").prepend(phaseToggle);
    phaseToggle.hidden = !["installment", "exchange"].includes(d.contractType);
    for (const id of ["phaseCount", "phasePayment", "phaseSecondCount"])
      if ($(id)) $(id).closest("label").hidden = !d.phaseEnabled;
    if ($("count")) $("count").closest("label").hidden = !!d.phaseEnabled;
    const payment = $("payment").closest("label");
    const layout=cfg.design?.fillAppearance?.[ContractTemplates.scopeKey()] || {};
    const phasePayment = $("phasePayment"), phaseCount = $("phaseCount");
    for(const [input,standard] of [[$("payment"),d.phaseEnabled ? "قسط المرحلة الثانية" : "قيمة القسط"],
        [phasePayment,"قسط المرحلة الأولى"],[phaseCount,"عدد الأولى"],[$("phaseSecondCount"),"عدد الثانية"]]){
      const caption=FillDesigner.caption(input.closest("label")), text=layout[input.id]?.title || standard;
      if(caption.textContent!==text)caption.textContent=text;
      input.setAttribute("aria-label",text);
    }
    const phaseHost = $("installmentInputs");
    if (phaseHost.dataset.phaseOrder !== String(!!d.phaseEnabled)) {
      if (d.phaseEnabled && [payment,phasePayment.closest("label"),phaseCount.closest("label")].every(label => label.parentElement === phaseHost && !FillLayout.origins.has(label))) {
        phaseHost.insertBefore(phasePayment.closest("label"), payment);
        phaseHost.insertBefore(phaseCount.closest("label"), payment);
      }
      phaseHost.dataset.phaseOrder = String(!!d.phaseEnabled);
    }
    this.photoPreview();
    Cash.decorate();
    External.decorate();
  }
  photoPreview() {
    if (!$("customerPhotoPreview")) return;
    const img = $("customerPhotoPreview");
    const photo=(this.portraitTarget||d)?.customerPhoto;
    $("customerPhotoRemove").disabled=!photo;
    img.hidden = !photo;
    if (photo) img.src = WebResources.image(safeImage(photo));
    else img.removeAttribute("src");
  }
  initPortrait(){
    if(this.portraitCamera)return;
    $("customerUpload").onclick = () => {this.portraitTarget=d;this.portraitChanged=null;$("customerPhotoFile").click();};
    $("customerCapture").onclick = () => this.openCamera();
    $("customerPhotoRemove").onclick = () => {
      this.setPortrait("");
    };
    $("customerPhotoFile").onchange = async () => {
      try {
        const file = $("customerPhotoFile").files[0];
        if (!file) return;
        this.setPortrait(await this.portraitJPEG(await readImage(file)));
      } catch (e) {
        Feedback.error(e);
      } finally {
        $("customerPhotoFile").value = "";
      }
    };
    this.portraitCamera=new CaptureView($("cameraDialog"),{facingMode:{ideal:"user"},width:{ideal:1280},height:{ideal:1280}});
    const review=this.portraitReview=document.createElement("footer");
    review.className="portrait-review-actions";review.hidden=true;
    review.innerHTML='<button type="button" data-accept>'+Archive.icon("check")+'اعتماد الصورة</button><button type="button" data-retake>'+Archive.icon("camera")+'إعادة الالتقاط</button>';
    $("cameraDialog").append(review);
    review.querySelector("[data-accept]").onclick=async()=>{
      const still=this.portraitCamera.frame.querySelector(".capture-still");
      if(!still)return;
      try{this.setPortrait(await this.portraitJPEG(still.toDataURL("image/jpeg",.9)));$("cameraDialog").close();}catch(error){await Feedback.error(error);}
    };
    review.querySelector("[data-retake]").onclick=()=>{
      this.clearPortraitReview();this.portraitCamera.start();
    };
    $("cameraDialog").addEventListener("close",()=>{if(!$("cameraDialog").open)this.clearPortraitReview();});
    $("closeCamera").onclick = () => $("cameraDialog").close();
    $("takeCustomerPhoto").onclick = () => this.takePhoto();
    $("cameraUploadFallback").onclick = () => {
      $("cameraDialog").close();
      $("customerPhotoFile").click();
    };
  }
  async portraitJPEG(src){
    const img=new Image();img.src=WebResources.image(safeImage(src));await img.decode();
    const scale=Math.min(1,520/Math.max(img.naturalWidth,img.naturalHeight)),canvas=document.createElement("canvas");
    canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));canvas.height=Math.max(1,Math.round(img.naturalHeight*scale));
    const ctx=canvas.getContext("2d");ctx.fillStyle="#fff";ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(img,0,0,canvas.width,canvas.height);
    let jpeg=canvas.toDataURL("image/jpeg",.8);if(jpeg.length>200000)jpeg=canvas.toDataURL("image/jpeg",.55);
    if(jpeg.length>200000)throw Error("تعذّر تصغير صورة الزبون.");return jpeg;
  }
  setPortrait(value){
    const target=this.portraitTarget||d;
    target.customerPhoto=value;
    this.photoPreview();
    if(this.portraitChanged)this.portraitChanged();else if(target===d){render();saveDraft();}
  }
  get cameraZoom(){return this.portraitCamera?.zoom??1;}
  async openCamera(target=d,changed=null) {
    this.initPortrait();this.portraitTarget=target;this.portraitChanged=changed;
    this.portraitCamera.setPortraitZoom();
    this.clearPortraitReview();
    this.photoPreview();
    $("cameraDialog").showModal();
    await this.portraitCamera.start();
  }
  takePhoto() {
    const camera=this.portraitCamera,canvas=camera.capture(1280,1280);
    if(!canvas)return;
    camera.stop();
    canvas.className="capture-still";
    canvas.setAttribute("role","img");
    canvas.ariaLabel="معاينة صورة الزبون";
    camera.frame.prepend(canvas);
    camera.dialog.dataset.cameraState="review";
    camera.feedback("تم التقاط الصورة");
    this.portraitReview.hidden=false;
    this.portraitReview.querySelector("button").focus({preventScroll:true});
  }
  clearPortraitReview() {
    this.portraitCamera.frame.querySelector(".capture-still")?.remove();
    this.portraitReview.hidden=true;
  }
  companyPanel() {
    SalesForms.brandSettings();
    if (!$("companyFieldValues")) return;
    this.ensureSchemas();
    const c =
      cfg.companies.find((c) => c.id === $("settingsCompany")?.value) || co();
    $("companyFieldValues").replaceChildren();
    for (const f of cfg.companyFields) {
      const label = document.createElement("label");
      label.textContent = f.label + " · {{" + f.key + "}}";
      const input = document.createElement("input");
      input.value = c.values[f.key] || "";
      input.onchange = () => {
        c.values[f.key] = input.value;
        scheduleConfig();
        render();
      };
      label.append(input);
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "حذف الخانة";
      remove.onclick = () => {
        cfg.companyFields = cfg.companyFields.filter((x) => x.key !== f.key);
        for (const company of cfg.companies) delete company.values?.[f.key];
        this.companyPanel();
        render();
        scheduleConfig();
      };
      label.append(remove);
      $("companyFieldValues").append(label);
    }
    Images.companyPanel();
  }

  addCompanyField() {
    const label = $("companyFieldLabel").value.trim(),
      raw = $("companyFieldKey").value.trim(),
      key = raw.startsWith("company_") ? raw : "company_" + raw;
    if (!label || !/^company_[A-Za-z][A-Za-z0-9_]*$/.test(key))
      return Feedback.notice(
        "أدخل اسماً وكوداً بحروف إنجليزية وأرقام دون مسافات.",
      );
    if (cfg.companyFields.some((f) => f.key === key))
      return Feedback.notice("هذا الكود موجود.");
    cfg.companyFields.push({ key, label });
    for (const c of cfg.companies) {
      c.values = c.values || {};
      c.values[key] = $("companyFieldDefault").value;
    }
    $("companyFieldLabel").value = "";
    $("companyFieldKey").value = "";
    $("companyFieldDefault").value = "";
    this.companyPanel();
    render();
    scheduleConfig();
  }
  fingerprint(data) {
    const tables = Object.values(data.tableData || {});
    if (tables.some(rows => Array.isArray(rows) && rows.some(row => row?.priceLink)))
      data = SmartTables.snapshot(data);
    const normalized = {
      ...data,
      ...cashTerms(data),
      transferDealer: data.transferDealer || "",
      skipTransferLetter: !!data.skipTransferLetter,
      contractType: data.contractType || "installment",
      updatedAt: 0,
    };
    delete normalized.signedFile;
    if (data.tableData) {
      // Compare printable cells in their schema order. Catalog item IDs and
      // object insertion order can differ after reopening the saved snapshot.
      normalized.tableData = Object.keys(data.tableData).sort().map(key => {
        const rows = Array.isArray(data.tableData[key]) ? data.tableData[key] : [];
        return [key, rows.map(row => [
          ...SmartTables.columns.map(([column]) => row?.[column] ?? null),
          ...SmartTables.customKeys(row).map(column=>[column,row[column]])
        ])];
      });
    }
    return JSON.stringify(
      Object.keys(normalized)
        .sort()
        .map((key) => [key, normalized[key]]),
    );
  }
  saveCurrent(data) {
    if(data.rewriteRevision || this.creatingData===data)return false;
    if(Cloud.formsReady&&!Cloud.canCreateDocument(data))return false;
    if ((!data.number && !data.recordId) || !this.initialized || App.mode === "design") return;
    if (!data.recordId) data.recordId = "contract-" + crypto.randomUUID();
    if (this.emptyRecord?.id===data.recordId && this.emptyRecord.signature===this.fingerprint(data))return false;
    this.pendingData = clone(data);
    clearTimeout(this.timer);
    if(this.draftConflict?.record!==data.recordId)
      this.timer = setTimeout(() => this.flush().catch(error=>{$("saveStatus").textContent=error.message;}), 450);
  }
  persistLibrary() {
    if(Cloud.enabled)return Promise.resolve();
    this.library.updatedAt = Date.now();
    // Entry documents are immutable after insertion. Copy the mutable entry
    // wrappers and let IndexedDB serialize the snapshot once, without JSON.
    const snapshot = {
      ...this.library,
      entries: this.library.entries.map(entry => ({ ...entry })),
    };
    this.queue = this.queue
      .catch(() => {})
      .then(async()=>{
        try{await putDB("contractArchive",snapshot);this.archiveSaveFailed=false;}
        catch(error){this.archiveSaveFailed=true;throw error;}
      });
    return this.queue;
  }
  flush() {
    flushInputPreview();
    clearTimeout(this.timer);
    // Leaving the form can blur the number and start a reservation just before
    // autosave. Wait for that edit before taking the draft snapshot.
    const next=(this.flushQueue||Promise.resolve()).catch(()=>{})
      .then(()=>BranchNumbers.queue.catch(()=>{})).then(()=>this.flushPending());
    this.flushQueue=next;
    return next;
  }
  async flushPending() {
    if (this.pendingData && (!Cloud.formsReady||Cloud.canCreateDocument(this.pendingData))) {
      const data = this.pendingData;
      if(this.draftConflict?.record===data.recordId)throw this.draftConflict.error;
      this.pendingData = null;
      const fingerprint = this.fingerprint(data);
      const clean = this.cleanDraft?.id === data.recordId ? this.cleanDraft : null;
      if (clean?.signature === fingerprint) return Cloud.writes;
      const printed = this.library.entries.find(
        (e) => e.kind === "printed" && e.data.recordId === data.recordId,
      );
      const id = "draft:" + data.recordId;
      let at = this.library.entries.findIndex(e => e.id === id);
      const matchesPrint = printed && this.fingerprint(printed.data) === fingerprint;
      if(Cloud.enabled && (!matchesPrint || at>=0) &&
          (at<0 || this.fingerprint(this.library.entries[at].data)!==fingerprint)){
        try{
          if(!data.number&&(at<0||!BranchNumbers.atPrint)){
            data.number=await BranchNumbers.send(data,BranchNumbers.atPrint&&!data.offlineNumber?"draft":"claim");
            if(d.recordId===data.recordId){
              d.number=data.number;d.numberBranch=data.numberBranch;d.numberYear=data.numberYear;
            }
          }
          await Cloud.write("draft",data);
          if (clean) clean.signature = fingerprint;
          at=this.library.entries.findIndex(e=>e.id===id);
        }catch(error){
          if(error.status===409){
            error.message="تغيّرت نسخة المستند على الخادم. تعديلاتك ما زالت هنا. احفظ بيانات المستند JSON قبل فتح النسخة الأحدث.";
            this.draftConflict={record:data.recordId,error};
          }
          this.pendingData ||= data;
          throw error;
        }
      }
      if (matchesPrint) {
        if (at >= 0) {
          this.library.entries.splice(at, 1);
          await this.persistLibrary();
        }
      } else if (at < 0 || this.fingerprint(this.library.entries[at].data) !== fingerprint) {
        const entry = { id, kind: "draft", data, updatedAt: Date.now(), note: "" };
        if (at >= 0) this.library.entries[at] = entry;
        else this.library.entries.unshift(entry);
        await this.persistLibrary();
      }
    }
    if(!Cloud.enabled && this.archiveSaveFailed){await this.persistLibrary();}
    await this.queue;
    if(Cloud.enabled)await Cloud.writes;
  }
  async showHome(useLoaded=false) {
    commitDocumentInput();
    if(Cloud.formsReady){
      $("homeScreen").hidden=true;
      if(SalesForms.panel)return SalesForms.open("archive",useLoaded);
      this.home=true;return;
    }
    if (App.mode === "design") App.leave();
    App.commitText();
    this.saveCurrent(d);
    await this.flush();
    if(Cloud.enabled&&!useLoaded)this.library=await Cloud.archive();
    this.home = true;
    document.body.classList.add("home-mode");
    $("homeScreen").hidden = false;
    this.archivePanel();
    if(Workbench.ready)Workbench.form();
  }
  selectCompany(next,withoutBrand=false,automatic=false){
    const record=d;
    if(this.changingCompany)return this.changingCompany.then(ok=>ok&&d===record&&this.selectCompany(next,withoutBrand,automatic));
    this.changingCompany=this.applyCompanyChange(record,next,withoutBrand,automatic).finally(()=>{this.changingCompany=null;});
    return this.changingCompany;
  }
  async applyCompanyChange(record,next,withoutBrand,automatic){
    if(BookModels.isBank(record)&&(next!=="bakheet"||withoutBrand))return false;
    const allowed=Cloud.writingBrands(record.numberBranch||cfg.fixed.branch);
    if(!allowed.some(b=>b.id===next)||allowed.length===1&&withoutBrand)return false;
    if(!cfg.companies.some(company=>company.id===next))return false;
    if(seed.offlineCatalog&&!Cloud.canCreateDocument({...record,companyId:next}))return false;
    if(Cloud.enabled&&next!==record.companyId&&!Cloud.brands.some(company=>company.id===next))return false;
    if(Cloud.enabled){
      if(next===record.companyId)delete record.printCompanyId;
      else record.printCompanyId=next;
    }else{
      record.companyId=next;
      delete record.printCompanyId;
    }
    if(!automatic)record.plateCompanyMode="manual";
    record.bookNoCompany=withoutBrand;
    if(d===record){
      $("companySelect").value=next;
      $("settingsCompany").value=next;
      fillCompany();
      render();
      saveDraft();
    }
    return true;
  }
  startContract(){return Cloud.formsReady?SalesForms.directContract():this.createContract();}
  async createContract(bookId, copyCurrent=false, salesForm=false, formBrand, current=()=>true, contractType, branch) {
    await Promise.all([SharedDefaults.ready(),DocumentInk.ready()]);
    if(!current())return false;
    commitDocumentInput();
    if(copyCurrent){
      if(this.home || App.mode!=="fill" || Cloud.restricted)throw Error("افتح المستند المطلوب نسخه أولاً.");
      if(d.repeatFormId){
        if(!Cloud.enabled)throw Error("افتح الاستمارة المعتمدة في الموقع لإنشاء عقد مرتبط بها.");
        return SalesForms.linkedContracts({id:d.repeatFormId,company:d.companyId,published:true,branch:d.numberBranch,kind:d.contractType,templateId:d.templateId});
      }
      bookId=d.standaloneBook!=="" && d.standaloneBook!=null ? Number(d.standaloneBook) : undefined;
    }
    if(!copyCurrent&&Number.isInteger(bookId)&&SheetLibrary.retired("book:"+bookId))
      throw Error("حُذف هذا القالب من خيارات الإضافة.");
    const isNewContract=!copyCurrent&&!Number.isInteger(bookId);
    const companyId=formBrand||d?.companyId||cfg.companies[0].id;
    const numberBranch=Cloud.enabled?(branch||(copyCurrent&&d.numberBranch)||Cloud.documentBranch(companyId)):cfg.fixed.branch;
    if(isNewContract){
      const available=SheetLibrary.sources().filter(([key])=>key.startsWith("contract:"))
        .map(([key])=>key.slice(9)).filter(id=>{
          const template=ContractTemplates.find(id);
          if(salesForm&&!Object.hasOwn(Archive.types,id))return false;
          return (salesForm&&!seed.offlineCatalog)||Cloud.canCreateDocument({companyId,numberBranch,contractType:template?.baseType||id,templateId:template?.id});
        });
      contractType ||= available.includes("installment")?"installment":available[0];
      if(!contractType||!available.includes(contractType))throw Error("اختر قالب عقد متاحاً من قائمة الإضافة.");
    }
    if(BookModels.model(bookId)?.bank&&!cfg.companies.some(c=>c.id==="bakheet"))throw Error("هذا الكتاب مخصّص لشركة لؤلؤة البخيت.");
    if(Number.isInteger(bookId)&&BookModels.transfer({id:bookId,name:cfg.letterTemplates?.find(t=>t.id===bookId)?.name})&&!Cloud.canTransfer(d.companyId))throw Error("لا تملك صلاحية إصدار كتاب نقل الملكية.");
    await Promise.all([BranchNumbers.migration,BookModels.isBank({standaloneBook:bookId})?undefined:Plate.refreshPreference()]);
    if(!current())return false;
    if (App.mode === "design") App.leave();
    this.saveCurrent(d);
    await this.flush();
    if(!current())return false;
    const defaults = fresh(), next = copyCurrent ? clone(d) : defaults;
    if(isNewContract){
      const template=ContractTemplates.find(contractType);
      next.contractType=template?.baseType||contractType;
      if(template){
        next.templateId=template.id;
        next.pages=[...new Set([...next.pages,...template.pages.map(p=>p.id).filter(id=>id>0)])];
      }
    }
    if(isNewContract)Object.assign(next,activeContractData(next));
    if(seed.offline&&salesForm)next.offlineSalesForm=true;
    if(copyCurrent){
      delete next.rewriteRevision;
      delete next.formPhotos;
      for(const key of ["number","numberBranch","numberYear","numberRequest","numberUnconfirmed","offlineNumber","verificationCodes","pendingQr","updatedAt"])
        next[key]=defaults[key];
    }
    next.recordId = "contract-" + crypto.randomUUID();
    next.companyId = companyId;
    next.numberBranch = numberBranch;
    next.initialCompanyId = next.companyId;
    if(!copyCurrent && Number.isInteger(bookId)){
      const template=cfg.letterTemplates?.find(t=>t.id===bookId);
      Object.assign(next,{templateId:"",standaloneBook:String(bookId),pages:[bookId],
        bookTitle:BookModels.types().find(t=>t.id===bookId)?.name||"كتاب",
        bookBody:template?.body||"",contractType:bookId===0?"cash":"installment"});
    }
    BookModels.applyDefaults(next);
    Cloud.applyBranchBrand(next,numberBranch);
    if((!salesForm||seed.offlineCatalog)&&!Cloud.canCreateDocument(next))
      throw Error("هذا النموذج غير متاح ضمن صلاحيات الإنشاء في فرعك.");
    await BranchNumbers.begin(next);
    if(!current())return false;
    if(Cloud.formsReady&&!salesForm&&!Cloud.canCreateDocument(next))
      throw Error("تغيّرت صلاحيات الكتابة. اختر نموذجاً متاحاً في فرعك.");
    d = next;
    this.cleanDraft = null;
    this.home = false;
    document.body.classList.remove("home-mode");
    $("homeScreen").hidden = true;
    App.scene = null;
    App.configRef = cfg;
    this.creatingData=next;
    let painting;
    try{buildInputs();painting=DocumentInk.progressive(render);}
    finally{this.creatingData=null;}
    Workbench.lockForm(false);
    this.emptyRecord=copyCurrent ? null : {id:next.recordId,signature:this.fingerprint(next)};
    saveDraft();
    await painting;
    if(d===next&&!next.standaloneBook){
      if(matchMedia("(max-width:850px), (pointer:coarse)").matches){
        // A new document starts at its form, even when the previous preview was scrolled.
        const panel=$("fillPanel");
        panel.closest(".workspace").scrollTop=0;panel.scrollTop=0;
      }else ($("contractPaper")?.querySelector('[data-key="buyer"]')||$("buyer")).focus({preventScroll:true});
    }
    return d===next;
  }
  // The link belongs to this document only. A new copy gets a new record ID.
  bindFormSeller(seller, refresh=false){
    const previous=this.sellerRecord;
    this.sellerRecord=seller?.id?d.recordId:null;
    const changed=previous!==this.sellerRecord||this.sellerRecord&&
      (d.formSellerId!==seller.id||d.formSellerName!==seller.name);
    if(this.sellerRecord){
      d.formSellerId=seller.id;
      d.formSellerName=seller.name||"";
    }
    if(refresh&&changed)ContractPaper.refresh(true);
  }
  async openEntry(entry, current=()=>true, empty=false) {
    if(!current())return false;
    const checkAccess=()=>{
      if(entry.foreignDraft||((Cloud.formsReady||seed.offlineCatalog)&&!Cloud.canCreateDocument(entry.data)))
        throw Error("هذا النموذج غير متاح ضمن صلاحيات الكتابة في فرعك.");
    };
    checkAccess();
    await Promise.all([SharedDefaults.ready(),DocumentInk.ready()]);
    if(!current())return false;
    commitDocumentInput();
    if (App.mode === "design") App.leave();
    this.saveCurrent(d);
    await this.flush();
    if(!current())return false;
    checkAccess();
    if(entry.cloudVersion!=null){
      Cloud.versions.set(entry.data.recordId,entry.cloudVersion);
      const at=this.library.entries.findIndex(item=>item.id===entry.id);
      if(!entry.data.rewriteRevision){
        if(at<0)this.library.entries.unshift(entry);else this.library.entries[at]=entry;
      }
    }
    const opened=normalizeData(clone(entry.data));
    if(entry.kind==="draft")Cloud.applyBranchBrand(opened);
    d=opened;
    if (!d.recordId) d.recordId = "contract-" + crypto.randomUUID();
    this.bindFormSeller(entry.kind==="draft"?entry.linkedSeller:null);
    this.home = false;
    document.body.classList.remove("home-mode");
    $("homeScreen").hidden = true;
    App.scene = null;
    buildInputs();
    const savedDraft = Cloud.enabled && entry.kind === "draft" && entry.cloudVersion != null;
    const painting = DocumentInk.progressive(() => render({persist: false}), {firstPage: savedDraft});
    // Opening an authorized draft can expand legacy defaults without editing it.
    this.cleanDraft = savedDraft ? {id: opened.recordId, signature: this.fingerprint(opened)} : null;
    if (empty) this.emptyRecord = {id: opened.recordId, signature: this.fingerprint(opened)};
    Workbench.lockForm(false);
    saveDraft({schedule: !savedDraft});
    await painting;
    return d===opened;
  }
  archivePanel() {
    Archive.refresh();
  }
  beforePrint() {
    this.printCandidate=null;
    if (this.printOnly || this.home || $("archiveViewer")?.open || App.mode!=="fill" || !d.number || this.printPending) return;
    if(!BranchNumbers.printing)this.refreshPrintClock();
    if (!seed.offline) this.printCandidate = this.issueSnapshot(true);
  }
  issueSnapshot(confirmedPrint=false){
    const selected=(App.displayPages||[]).filter(page=>Schedule.enabled(page.id));
    const pages=ArchiveOutput.capturePages(d,selected,$("pages").querySelectorAll(".paper[data-page]"));
    const data=External.freezeWaiverDate(activeContractData(SmartTables.snapshot(d)));
    if(!PrintPlan.isBook(d))data.balanceFirst=true;
    if(!PrintPlan.isBook(d) && calculate(d).omitFinalAmount)data.omitFinalAmount=true;
    else delete data.omitFinalAmount;
    return {data:TransferLetter.forIssue(data,pages.ownershipPages),confirmedPrint,settings:clone(cfg),...pages};
  }
  afterPrint() {
    // Consume the snapshot before yielding. Some print previews fire twice.
    const candidate=this.printCandidate;
    this.printCandidate=null;
    if(seed.offline||!candidate)return this.printPending;
    const pending=this.archivePrint(candidate).finally(()=>{
      if(this.printPending===pending)this.printPending=null;
    });
    this.printPending=pending;
    return pending;
  }
  refreshPrintClock() {
    const printed = this.library.entries.find(e => e.kind === "printed" && e.data.recordId === d.recordId);
    if (d.rewriteRevision || printed && this.fingerprint(printed.data) === this.fingerprint(d)) return;
    if (this.home || !this.stamp(d)) return;
    $("contractDate").value = d.contractDate;
    $("contractTime").value = d.contractTime;
    if ($("firstDate")) $("firstDate").value = d.firstDate;
    render();
  }
  stamp(data) {
    const day = data.manualContractDate ? data.contractDate : today();
    const time = data.manualContractTime ? data.contractTime : timeNow();
    const changed = day !== data.contractDate || time !== data.contractTime;
    const previousStart = data.firstDate;
    Object.assign(data, { contractDate: day, contractTime: time });
    syncInstallmentStart(data);
    return changed || previousStart !== data.firstDate;
  }
  async archivePrint(candidate) {
    const jobs=candidate.archiveJobs;
    const total=jobs?.length||1;
    const label=jobs?"جارٍ أرشفة المستندات":PrintPlan.isBook(candidate.data)?"جارٍ أرشفة الكتاب":"جارٍ أرشفة العقد";
    for(;;){
      try{
        await Activity.blocking(label,async update=>{
          let timer;
          const progress=()=>{
            const position=total>1?" · "+(total-jobs.length+1)+" من "+total:"";
            update(label+position);
            clearTimeout(timer);
            timer=setTimeout(()=>update("ما زلنا ننتظر تأكيد الأرشفة. أبقِ الصفحة مفتوحة"+position),10000);
          };
          try{
            if(jobs)await ArchiveOutput.confirmJobs(jobs,progress);
            else{progress();await this.savePrinted(candidate);}
          }finally{clearTimeout(timer);}
        });
        return;
      }catch(error){
        // Completed jobs have already left the queue. Retry only the current
        // snapshot, with its original print ID, even when the reply was lost.
        const snapshot=Cloud.enabled?(jobs?jobs[0]?.draft?.data:candidate.data):null;
        const retry=!!(candidate.confirmedPrint||jobs?.length);
        if(await ContractFiles.outputError(error,snapshot,"issue",retry))continue;
        return;
      }
    }
  }
  rememberIssued(data,result){
    const previous=this.library.entries.find(e=>e.kind==="printed"&&e.data.recordId===data.recordId);
    const same=!!previous&&previous.cloudRevision===result.revision;
    const {rewriteRevision,...issued}=data;
    if(result.linkedSeller)Object.assign(issued,{formSellerId:result.linkedSeller.id,formSellerName:result.linkedSeller.name});
    const entry={kind:"printed",id:"printed:"+data.recordId,data:result.transferExcluded?{...issued,transferExcluded:true}:issued,
      cloudRevision:result.revision,cloudVersion:result.version,cloudSigned:result.signed??(same&&!!previous.cloudSigned),
      linkedSeller:result.linkedSeller,seller:issued.formSellerName||previous?.seller,
      organizer:(same&&previous.organizer)||Cloud.account?.name||data.organizer,
      updatedAt:Date.parse(result.issuedAt)||(same?previous.updatedAt:Date.now())};
    this.library.entries=[entry,...this.library.entries.filter(e=>e.data.recordId!==data.recordId)];
    return entry;
  }
  async savePrinted(candidate){
    const confirmed=Cloud.enabled && candidate.confirmedPrint;
    let pending;
    if(confirmed){
      flushInputPreview();
      clearTimeout(this.timer);
      // Wait for existing writes, then issue the snapshot captured by the printer.
      await this.flushQueue?.catch(()=>{});
      if(this.pendingData && this.pendingData.recordId!==candidate.data.recordId)await this.flush();
      pending=this.pendingData;
      candidate.printRequest ||= crypto.randomUUID();
    }else await this.flush();
    const printedWaiver=candidate.data.contractType==="external"&&candidate.data.externalWaiverDate;
    if(Cloud.enabled){
      const data=candidate.data, result=await Cloud.issue(data,candidate.ownershipPages,candidate.bookPages,{confirmedPrint:candidate.confirmedPrint,printRequest:candidate.printRequest,settings:candidate.settings});
      if(confirmed){
        if(pending&&this.pendingData===pending){
          const comparison=printedWaiver&&!pending.externalWaiverDate?{...pending,externalWaiverDate:printedWaiver}:pending;
          if(this.fingerprint(comparison)===this.fingerprint(data))this.pendingData=null;
        }
        if(this.draftConflict?.record===data.recordId)this.draftConflict=null;
        if(result.superseded){
          SalesForms.registerCache?.clear();Workbench.draftCache=null;
          $("saveStatus").textContent="تأكدت هذه الطباعة سابقاً، وتوجد طبعة أحدث في الأرشيف.";
          return;
        }
      }
      const entry=this.rememberIssued(data,result);
      if(printedWaiver&&d.recordId===data.recordId&&d.contractType==="external")d.externalWaiverDate ||= printedWaiver;
      // Once a book is issued it is an archived revision too. Never autosave a
      // change of book type as a second draft under the same printed number.
      if(result.revision&&d.recordId===data.recordId&&d.companyId===data.companyId){
        this.trackPrinted(entry);
      }
      SalesForms.registerCache?.clear();Workbench.draftCache=null;
      if(candidate.confirmedPrint)SalesForms.editorPublication=null;
      const status=data.rewriteRevision?"تم استبدال المستند بنفس العدد وحفظ الإصدار السابق.":"حُفظت بيانات المستند في أرشيف الفرع.";
      $("saveStatus").textContent=[status,!PrintPlan.isBook(data)&&this.publicationStatus(result)].filter(Boolean).join(" ");
      this.archivePanel();
      return;
    }
    const key = candidate.data.recordId || "legacy-" + candidate.data.number;
    candidate.data.recordId = key;
    delete candidate.data.rewriteRevision;
    // Store a single immutable copy per layout, shared by its local reprints.
    const settings={...(candidate.settings||clone(cfg)),issuedBranchOnLetters:true};
    const serialized=JSON.stringify(settings);
    const configs=this.library.configs??={};
    const configKey=crypto.subtle
      ? await PagesTemplates.hash(new TextEncoder().encode(serialized))
      : Object.keys(configs).find(id=>JSON.stringify(configs[id])===serialized)||"layout-"+Date.now();
    configs[configKey]??=settings;
    const previous = this.library.entries.find(
      (e) => e.kind === "printed" && e.data.recordId === key,
    );
    this.library.entries = this.library.entries.filter(
      (e) =>
        !(e.kind === "printed" && e.data.recordId === key) &&
        e.id !== "draft:" + key,
    );
    const same = previous && previous.configKey===configKey && this.fingerprint(previous.data) === this.fingerprint(candidate.data);
    let history = previous?.history || [];
    if (previous && !same) {
      const {history: older, ...snapshot} = previous;
      history = [snapshot, ...history];
    }
    const entry={
      ...(same ? previous : {}),
      history,
      id: "printed:" + key,
      kind: "printed",
      configKey,
      data: candidate.data,
      updatedAt: Date.now(),
      note: "نسخة الطباعة الحالية",
    };
    this.library.entries.unshift(entry);
    await this.persistLibrary();
    if(printedWaiver&&d.recordId===key&&d.contractType==="external")d.externalWaiverDate ||= printedWaiver;
    if(d.recordId===key)this.trackPrinted(entry);
    $("saveStatus").textContent = "حُفظ المستند في الأرشيف.";
    this.archivePanel();
  }
  trackPrinted(entry){
    if(this.pendingData?.recordId===d.recordId)this.pendingData=null;
    d.rewriteRevision=entry.cloudRevision||String(entry.updatedAt);
    Archive.editSource={entry,request:crypto.randomUUID()};
    this.bindFormSeller(entry.linkedSeller,true);
    Workbench.form();
    this.cleanDraft={id:d.recordId,signature:this.fingerprint(d)};
  }
  publicationStatus(result){
    if(result.formUpdatedNow)return "حُدّثت الفورمة المرتبطة بالعقد وهي بانتظار الاعتماد.";
    if(result.formPublishedNow)return "نُشرت الفورمة في الفورمات المنشورة.";
    if(result.formPublished)return "الفورمة موجودة في الفورمات المنشورة.";
    if(result.formPublicationHeld)return "حُفظ العقد، وبقيت الفورمة المرتبطة بحالتها السابقة.";
    return result.formSaved?"حُفظت الفورمة كمسودة.":"";
  }
  copyNodes(cut=false,clipboard=null){
    if(App.mode!=="design"||!App.selection.size)return;
    const page=App.current(),nodes=clone(page.nodes.filter(n=>App.selection.has(n.id)));
    for(const n of nodes)if(n.binding==="documentQR"){n.qrFields=[...DocumentQR.selection(page,n)];n.qrAppOnly=(page.qrAppOnly??n.qrAppOnly)!==false;}
    this.copiedPage=page;
    this.clipboard={kind:"contract-nodes",version:6,nodes};
    const text=JSON.stringify(this.clipboard);
    if(clipboard)clipboard.setData("text/plain",text);
    else navigator.clipboard?.writeText(text).catch(()=>{});
    if(cut)App.action("delete");
    else $("saveStatus").textContent="تم نسخ العناصر المحددة";
  }
  async pasteNodes(text){
    if(App.mode!=="design")return;
    const page=App.current();
    let payload=this.clipboard;
    if(text===undefined && !payload){
      try{text=await navigator.clipboard.readText();}catch{}
    }
    if(text){
      if(text.length>20000000)return;
      try{const value=JSON.parse(text);
        if(value.kind!=="contract-nodes"||value.version!==6||!Array.isArray(value.nodes))return;
        payload=value;
      }catch{return;}
    }
    if(!payload||App.mode!=="design"||App.current()!==page)return;
    const source = payload.nodes
      .filter(
        (n) =>
          ["text", "image", "shape", "table"].includes(n.type) &&
          [n.x, n.y, n.w, n.h].every((v) => Number.isFinite(v)) &&
          n.x >= 0 &&
          n.y >= 0 &&
          n.w > 0 &&
          n.h > 0 &&
          n.x + n.w <= 210.02 &&
          n.y + n.h <= 297.02,
      )
      .filter((n) => {
        try {
          if (n.type === "image" && n.src) safeImage(n.src);
          return true;
        } catch {
          return false;
        }
      })
      .slice(0, 150);
    if (!source.length) return;
    App.commitText();
    const samePage=this.copiedPage===page&&this.clipboard&&(!text||JSON.stringify(this.clipboard)===text);
    App.copyIntoPage(source,samePage,false);
  }
  zoomWheel(e) {
    if (!(e.ctrlKey || e.metaKey)) return;
    if(e.target.closest(".scan-review"))return;
    e.preventDefault();
    if(e.target.closest("#fillPanel")&&!this.home&&App.mode==="fill"){
      const viewer=$("contractPaper")?.querySelector("form-paper-viewer");
      if(viewer&&viewer.offsetWidth){viewer.setZoom(viewer.scale*FormPaper.wheelFactor(e,viewer.area.clientHeight),e);return;}
      const fields=$("bookFields");
      if(fields)fields.style.zoom=String(Math.max(.5,Math.min(3,(Number(fields.style.zoom)||1)*FormPaper.wheelFactor(e,$("fillPanel").clientHeight))));
      return;
    }
    if (!e.target.closest("#canvas") || this.home) return;
    this.zoomCanvas(App.scale*Math.exp(-e.deltaY*.002),e.clientX,e.clientY);
  }
  zoomCanvas(value,clientX,clientY){
    const canvas=$("canvas"),r=canvas.getBoundingClientRect(),old=App.scale;
    const next=Math.max(.25,Math.min(2,value)),x=(clientX??(r.left+r.width/2))-r.left,y=(clientY??(r.top+r.height/2))-r.top;
    const startX=canvas.scrollLeft+x,startY=canvas.scrollTop+y;
    let opt = $("zoom").querySelector("[data-custom]");
    if (!opt) {
      opt = new Option();
      opt.dataset.custom = "1";
      $("zoom").append(opt);
    }
    opt.value = String(next);
    opt.textContent = Math.round(next * 100) + "%";
    $("zoom").value = String(next);
    App.zoom();
    canvas.scrollLeft=startX*next/old-x;
    canvas.scrollTop=startY*next/old-y;
  }
  async setup() {
    if(Cloud.enabled&&Cloud.account)return;
    const branches=OfflineEdition.branches();
    if(branches.length&&!branches.includes(cfg.fixed.branch))cfg.setupComplete=false;
    if (cfg.setupComplete && cfg.fixed.staffTitle && cfg.fixed.organizer && cfg.fixed.branch) {
      cfg.setupComplete = true;
      return;
    }
    const f = cfg.fixed;
    $("setupOrganizer").value = f.organizer || "";
    $("setupTitle").value=f.staffTitle||"";
    $("setupTitle").readOnly=$("setupOrganizer").readOnly=Cloud.enabled;
    $("setupBranch").value = f.branch || "";
    if(branches.length){
      $("setupBranches").replaceChildren(...branches.map(name=>new Option(name,name)));
      $("setupBranch").value=branches.includes(seed.offlineBranch)?seed.offlineBranch:branches[0];
    }
    $("setupHasAgent").checked = !!f.hasAgent;
    $("setupAgent").value = f.agent || "";
    $("setupAgencyNo").value = f.agencyNo || "";
    $("setupAgencyDate").value = f.agencyDate || "";
    $("setupAgencyFrom").value = f.agencyFrom || "";
    const agentOptions=()=>{
      const allowed=branchHasAgent($("setupBranch").value);
      $("setupHasAgent").closest("label").hidden=!allowed;
      $("setupHasAgent").disabled=!allowed;
      $("setupAgentFields").hidden=!allowed||!$("setupHasAgent").checked;
    };
    $("setupBranch").oninput=$("setupHasAgent").onchange=agentOptions;agentOptions();
    $("setupDialog").showModal();
  }
  async init() {
    this.ensureSchemas();
    Images.scan();
    // The register loads its authorized records when it opens. A temporary archive outage
    // must not lock the employee out of the entire application.
    const stored = Cloud.formsReady ? null : Cloud.enabled ? await Cloud.archive() : await getDB("contractArchive");
    this.library = stored || this.library;
    if (!Array.isArray(this.library.entries))
      this.library = { version: 1, entries: [], configs: {}, updatedAt: 0 };
    const printed = new Map(this.library.entries.filter(e => e.kind === "printed").map(e => [e.data.recordId, e]));
    const retained = this.library.entries.filter(e => {
      const parent = typeof e.id === "string" && e.id.startsWith("revision:") && printed.get(e.data.recordId);
      if (!parent) return true;
      (parent.history ||= []).push({...e, kind:"printed"});
      return false;
    });
    if (retained.length !== this.library.entries.length) {
      this.library.entries = retained;
      await this.persistLibrary();
    }
    this.initialized = true;
    if(Cloud.formsReady)d=fresh();
    if(Cloud.enabled && d.recordId){
      const match=this.library.entries.find(e=>e.data.recordId===d.recordId && e.kind==="draft") || this.library.entries.find(e=>e.data.recordId===d.recordId);
      d=match?normalizeData(clone(match.data)):fresh();
    }
    if (d.number && !Cloud.enabled) {
      if (!d.recordId) d.recordId = "legacy-" + d.number;
      this.saveCurrent(d);
      await this.flush();
    }
    $("homeButton").onclick = () => Activity.transition("home","جارٍ فتح الأرشيف",()=>this.showHome());
    $("homeCreate").onclick = () => this.startContract();
    Archive.init();
    this.initPortrait();
    document
      .querySelectorAll("[data-close]")
      .forEach((b) => (b.onclick = () => $(b.dataset.close).close()));
    $("insertStaticImage").onclick = () => {
      $("imageTypeDialog").close();
      App.imageTarget = null;
      $("editorImageFile").click();
    };
    $("insertCustomerImage").onclick = () => Images.insert("customer");
    $("chooseCompanyImage").onclick = () => {
      $("companyImageCreate").hidden = false;
      $("vehicleImageCreate").hidden = true;
    };
    $("insertCompanyImage").onclick = async () => {
      let slot = $("existingImageSlot").value;
      if (!slot) {
        const label = $("newImageSlotLabel").value.trim();
        if (!label) return Feedback.notice("اكتب اسم الخانة.");
        slot = "image_" + crypto.randomUUID().replaceAll("-", "").slice(0, 10);
        if(!await Images.save(()=>Images.changeLibrary(lib=>lib.companyImageSlots.push({id:slot,label}))))return;
      }
      Images.insert(slot==="letterhead"?"company":"companySlot", slot);
    };
    $("addCompanyField").onclick = () => this.addCompanyField();
    $("setupDialog").addEventListener("cancel", (e) => e.preventDefault());
    $("setupHasAgent").onchange = () =>
      ($("setupAgentFields").hidden = !$("setupHasAgent").checked);
    $("setupForm").onsubmit = async (e) => {
      e.preventDefault();
      const staffTitle = $("setupTitle").value.trim(),
        organizer = $("setupOrganizer").value.trim();
      if (!staffTitle || !organizer || !$("setupBranch").value.trim()) return;
      const branch=$("setupBranch").value.trim();
      if(seed.offlineCatalog){
        const company=cfg.companies.find(c=>seed.offlineDocumentAccess[c.id]?.[branch]);
        if(!company){await Feedback.notice("اختر أحد الفروع المسندة لحسابك.");return;}
        d.companyId=company.id;
      }
      if(!Cloud.enabled && organizer.split(/\s+/).length<2){await Feedback.notice("أدخل الاسم الثنائي للموظف.");return;}
      if(Cloud.enabled && !Cloud.writingBranches(Cloud.company).some(b=>b.name===$("setupBranch").value.trim())){await Feedback.notice("اختر أحد فروع الكتابة المخوّلة لحسابك.");return;}
      Object.assign(cfg.fixed, {
        prefix:"",staffTitle,
        organizer,
        branch: $("setupBranch").value.trim(),
        hasAgent: branchHasAgent($("setupBranch").value) && $("setupHasAgent").checked,
        agent: $("setupAgent").value,
        agencyNo: $("setupAgencyNo").value,
        agencyDate: $("setupAgencyDate").value,
        agencyFrom: $("setupAgencyFrom").value,
      });
      if (seed.offline) cfg.offlineAgentConfigured = true;
      cfg.setupComplete = true;
      await saveConfig();
      OfflineEdition.syncButtons();
      buildInputs();
      if (!this.home) render();
      $("setupDialog").close();
    };
    document.addEventListener("wheel", (e) => this.zoomWheel(e), {
      passive: false,
    });
    document.addEventListener(
      "keydown",
      (e) => {
        const mod = e.ctrlKey || e.metaKey;
        if (!mod) return;
        const key=e.key.toLowerCase();
        if (key === "p") {
          e.preventDefault();
          if ((this.home || $("archiveViewer").open) && Archive.handlePrintShortcut()) return;
          if (this.home)
            return ($("archiveStatus").textContent =
              "افتح عقداً أولاً للطباعة");
          $("printAll").click();
          return;
        }
        if (["+", "=", "-", "0"].includes(key)) {
          e.preventDefault();
          if(App.mode==="design"&&!document.querySelector("dialog[open]")){
            if(key==="0"){$("zoom").value="fit";App.zoom();}
            else this.zoomCanvas(App.scale*(key==="-"?1/1.2:1.2));
          }
          return;
        }
      },
      true,
    );
    Workspace.init();
    Images.init();
    this.decorateForm();
    this.companyPanel();
    await this.showHome(true);

    await this.setup();
  }
}
const Services = new ContractServices();
