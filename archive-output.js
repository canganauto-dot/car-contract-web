const ArchiveOutput = {
  entry: null,
  file: null,
  async readyPapers(...args){
    await DocumentInk.ready();
    return this.papers(...args);
  },
  capturePages(data,pages,elements){
    const sheets=new Map(Array.from(elements,element=>[Number(element.dataset.page),element]));
    const selected=pages.filter(page=>sheets.has(page.id));
    const snapshot=page=>({id:page.id,name:page.name,values:sheets.get(page.id).transferValues});
    const transfers=selected.filter(page=>DocumentQR.mandatory(page));
    const bookPages=PrintPlan.isBook(data)&&transfers.length?selected.map(snapshot):undefined;
    return {ownershipPages:bookPages?transfers.map(({id,name})=>({id,name})):transfers.map(snapshot),bookPages};
  },
  // Document rendering uses the archived company and template for this entry.
  // Restore the live form before yielding to any input, storage or image event.
  packetRules(packet){
    const sides=Object.fromEntries(packet.pages.filter(p=>typeof p.single==="boolean").map(p=>[p.id,p.single]));
    return {order:packet.printOrder,sides};
  },
  papers(entry, face, printing = false, mode = PrintPlan.mode(), captureDraft) {
    if(entry.transferPacket){
      const sheets=OwnershipOutput.papers(entry.transferPacket);
      if(face&&sheets.firstChild)sheets.replaceChildren(sheets.firstChild);
      if(printing && !face && sheets.childElementCount){
        const packet=entry.transferPacket, book={standaloneBook:String(packet.pages[0].id)};
        sheets.replaceChildren(...PrintPlan.selected(sheets.children,book,mode,this.packetRules(packet)));
      }
      return sheets;
    }
    const live = {
      cfg,
      d,
      ctx,
      archivedData:TransferLetter.archivedData,
      entries: Schedule.entries,
      errors: Services.formulaErrors,
      tableParents: new Map(SmartTables.parents),
    };
    try {
      const stored=Archive.config(entry);
      cfg=this.printConfig(stored);
      d = normalizeData(entry.data, {archived:entry.kind!=="draft"});
      if(entry.kind==="printed")PrintPlan.restoreContractPages(d);
      TransferLetter.archivedData=entry.kind==="printed"?d:null;
      if(printing&&entry.kind==="draft"){
        const errors=PrintPlan.isBook(d)?BookModels.errors(d):calculate(d).errors;
        if(errors.length)throw Error(errors.join("\n"));
      }
      if (printing && entry.kind === "draft" && !entry.configKey)
        Services.stamp(d);
      // Before cash templates existed, “cash” was an archive tag on the
      // installment form. Reprints must use the form captured at that time.
      if (
        (entry.configKey || entry.config) &&
        stored.design &&
        !stored.design.cashTemplate &&
        entry.data.contractType === "cash" &&
        entry.data.cashReceived == null
      ) {
        d.contractType = "installment";
      }
      const scene = ContractTemplates.scoped(cfg.design || App.scene);
      const transferKey = d.contractType + "TransferLetter";
      if (entry.kind !== "draft" && TransferLetter.paymentContract(d) &&
          !Object.hasOwn(entry.data, transferKey)) {
        d[transferKey] = !!scene.transferLetter && !d.skipTransferLetter;
      }
      if(entry.kind==="draft")for(const page of [scene.transferLetter,...scene.pages].filter(Boolean))DocumentQR.ensure(page);
      if (!entry.configKey && !entry.config?.design)
        Services.upgradeScene(scene);
      const { papers, displayPages } = App.documentPages(
        scene,
        false,
        (id) => face ? id === (PrintPlan.isBook(d) ? Number(d.standaloneBook) : 1) : Schedule.enabled(id),
        !!(entry.configKey || entry.config?.design),undefined,entry.kind!=="draft",entry.letterValues,
      );
      if (!papers.childElementCount)
        throw Error("لم تُحدّد صفحات للعقد " + d.number);
      if(captureDraft){
        const pages=this.capturePages(d,displayPages,papers.children);
        const data=External.freezeWaiverDate(activeContractData(SmartTables.snapshot(d)));
        if(!PrintPlan.isBook(d))data.balanceFirst=true;
        captureDraft({data:TransferLetter.forIssue(data,pages.ownershipPages),settings:clone(cfg),version:entry.cloudVersion,...pages});
      }
      if (printing)
        papers.replaceChildren(
          ...PrintPlan.arrange(
            papers.children,
            d,
            face,
            mode,
            scene,
          ),
        );
      return papers;
    } finally {
      TransferLetter.archivedData=live.archivedData;
      SmartTables.parents = live.tableParents;
      cfg = live.cfg;
      d = live.d;
      ctx = live.ctx;
      Schedule.entries = live.entries;
      Services.formulaErrors = live.errors;
    }
  },
  clearViewer() {
    delete $("archiveViewer").dataset.readOnly;delete $("archiveViewer").dataset.ownershipId;
    this.previewRequest?.abort();this.previewRequest=null;
    this.viewerActions(true);
    $("archiveVersion").hidden=true;
    for(const toggle of [$("viewContractPages"),$("viewRebuilt")]){
      toggle.hidden=true;toggle.disabled=false;toggle.onclick=null;
    }
    $("viewPrint").title=$("viewPrint").ariaLabel="طباعة";
    $("viewPrint").querySelector("span").hidden=true;
    const history=$("viewHistory");
    history.hidden=true;
    history.onclick=null;
    history.setAttribute("aria-expanded","false");
    $("archiveHistory").hidden=true;
    $("archiveHistoryEntries").replaceChildren();
    $("viewZoom").hidden=true;
    $("archiveViewBody").replaceChildren();
    this.entry = null;
    this.file = null;
    this.printFrame = null;
    this.printJobs=[];
    this.rows = [];
    this.face = false;
  },
  viewerActions(ready){
    for(const id of ["viewEdit","viewSigned","viewCopy","viewSave","viewPrint","archivePrintSides"])
      $(id).disabled=!ready;
  },
  show(title, entry) {
    this.clearViewer();
    // Agents open the read-only viewer without initializing the editor.
    const dialog=$("archiveViewer");
    $("viewClose").onclick=()=>Activity.dismiss(dialog);
    dialog.onclose=()=>{
      if(dialog.open)return;
      const resetBranch=Cloud.agent&&dialog.dataset.ownershipId;
      this.clearViewer();
      if(resetBranch)SalesForms.resetAgentBranch?.();
    };
    for(const icon of dialog.querySelectorAll("[data-archive-icon]:empty"))icon.innerHTML=Archive.icon(icon.dataset.archiveIcon);
    $("archivePrintSides").value = PrintPlan.mode();
    $("archivePrintSides").onchange = (e) => {
      $("printSides").value = e.target.value;
      cfg.printSides = e.target.value;
      this.printFrame = null;
      scheduleConfig();
    };
    this.entry = entry;
    this.rows = entry ? [entry] : [];
    $("viewSigned").hidden=true;
    $("viewTitle").textContent = title;
    $("viewCopy").hidden = !entry || !!Archive.signed(entry);
    $("viewEdit").hidden = !entry || !Cloud.canEditDocument(entry)||Cloud.formsReady&&entry.kind==="printed";
    const edit=$("viewEdit"),label=entry?.kind==="draft"?"إكمال العقد":"إعادة كتابة المستند";
    edit.querySelector("span").textContent=edit.title=edit.ariaLabel=label;
    if (!dialog.open) dialog.showModal();
  },
  async view(entry, parent=entry) {
    const title =
      (ContractFiles.customer(entry.data) || "عقد") +
      " · " +
      entry.data.number;
    const dlg=$("archiveViewer"),body=$("archiveViewBody");
    this.show(title,entry);
    const request=this.previewRequest=new AbortController(),current=()=>!request.signal.aborted&&dlg.open;
    this.rows=[];this.viewerActions(false);
    // Editing reads the current record directly and does not require a rendered preview.
    $("viewEdit").hidden=entry!==parent||!Cloud.canEditDocument(entry)||Cloud.formsReady&&entry.kind==="printed";
    $("viewEdit").disabled=$("viewEdit").hidden;
    body.replaceChildren(Activity.indicator("جارٍ فتح المستند"));
    try{
      await Activity.afterPaint();
      if(!current())return;
      const remote=Cloud.enabled?await Cloud.materialize(entry,request.signal):null;
      if(!current())return;
      const signed=remote?remote.signed:Archive.signed(entry);
      const file=remote?remote.file:signed?await this.build([entry],false):null;
      if(!current())return;
      const contract=entry.kind==="printed"&&!entry.data.standaloneBook&&entry.data.standaloneBook!==0;
      const toggle=$("viewContractPages"),rebuilt=$("viewRebuilt");
      let form=false,generated=contract&&!file,view;
      const paint=async()=>{
        view?.abort();view=new AbortController();
        const suffix=form?" · الفورمة المؤرشفة":generated?" · العقد الكامل":signed?" · النسخة الموقّعة":"";
        $("viewTitle").textContent=title+suffix+(entry.history?.length?" · معاد نشره":"");
        toggle.ariaLabel=toggle.title=toggle.querySelector("span").textContent=form?(signed?"عرض النسخة الموقّعة":"عرض العقد"):"عرض الفورمة";
        rebuilt.ariaLabel=rebuilt.title=rebuilt.querySelector("span").textContent=generated?"عرض النسخة الموقّعة":"عرض العقد الكامل";
        this.file=generated?null:file;
        // Render from a separate reference. Never remove or replace a signed scan.
        this.rows=[generated?{...entry,regenerated:true,snapshot:entry.snapshot&&{...entry.snapshot,pdf:null}}:entry];
        $("viewPrint").title=$("viewPrint").ariaLabel=generated?"طباعة فقط":"طباعة";
        $("viewPrint").querySelector("span").hidden=!generated;
        if(file&&!form&&!generated)await this.displayPDF(file,view.signal);
        else{
          if(form)await WebResources.loadDocumentFont();
          const pages=form?this.formPages(entry):await this.readyPapers(entry,false);
          if(!current()||view.signal.aborted)return;
          body.replaceChildren(pages);
          new ArchiveViewport(body,view.signal);
        }
      };
      request.signal.addEventListener("abort",()=>view?.abort(),{once:true});
      await paint();
      if(!current())return;
      toggle.hidden=!contract;
      rebuilt.hidden=!contract||!file;
      const switchView=async showForm=>{
        if(!current()||toggle.disabled)return;
        toggle.disabled=rebuilt.disabled=true;
        this.viewerActions(false);
        try{
          if(showForm){form=!form;generated=!file;}
          else{generated=!generated;form=false;}
          await paint();
        }catch(error){if(current())Feedback.error(error);}
        finally{if(current()){toggle.disabled=rebuilt.disabled=false;this.viewerActions(true);}}
      };
      if(contract)toggle.onclick=()=>switchView(true);
      if(!rebuilt.hidden)rebuilt.onclick=()=>switchView(false);
      this.viewerActions(true);
      $("viewCopy").hidden=!!signed||entry!==parent;
      $("viewEdit").hidden=entry!==parent || !Cloud.canEditDocument(entry)||Cloud.formsReady&&entry.kind==="printed";
      $("viewSigned").hidden=entry.kind!=="printed"||entry!==parent||Cloud.restricted;
      Archive.signedButton($("viewSigned"),signed,"",true);
      if(entry.kind==="printed"&&remote)this.showHistory(remote,entry);
    }catch(error){
      if(current()){
        request.abort();
        const message=document.createElement("p"),retry=document.createElement("button");
        message.setAttribute("role","alert");message.textContent="تعذّر فتح المستند. "+error.message;
        retry.textContent="إعادة المحاولة";retry.onclick=()=>this.view(entry,parent);
        body.replaceChildren(message,retry);
      }
      return;
    }
    if(parent.history?.length){
      const versions=[parent,...parent.history];
      const select=$("archiveVersion");
      select.replaceChildren(...versions.map((v,i)=>new Option(i ? "نسخة سابقة · "+new Date(v.updatedAt).toLocaleString("ar-IQ") : "النسخة الحالية",i)));
      select.value=String(versions.indexOf(entry));select.hidden=false;
      select.onchange=()=>this.view(versions[Number(select.value)],parent);
      if(entry!==parent){$("viewEdit").hidden=true;$("viewCopy").hidden=true;}
    }
  },
  printConfig(stored){
    if(stored===cfg)return cfg;
    // Older print snapshots predate slot deletions and per-model overrides.
    // A new deletion must not remove a logo from an older issued page.
    const frozen=stored?.companies||stored?.vehicleImages;
    const output=frozen ? {...cfg,vehicleImageModels:[],deletedCompanyImageSlots:[],...stored}
      : {...cfg,...stored};
    // Older records can carry only per-document overrides, or an empty design.
    // Supply the base pages locally, without saving a new edition or changing any existing page.
    if(!Array.isArray(output.design?.pages)){
      const base=Array.isArray(cfg.design?.pages)?cfg.design:seed.config.design;
      output.design={...base,...output.design,pages:base.pages};
    }
    return output;
  },
  formPages(entry){
    const live=cfg,fragment=document.createDocumentFragment();
    try{
      cfg=this.printConfig(Archive.config(entry));
      const sheet={data:normalizeData(entry.data,{archived:true}),published:true,branch:entry.data.numberBranch,sellerDisplay:entry.data.formSellerName||entry.seller};
      for(const items of FormPaper.layout(sheet)){
        const paper=document.createElement("article");paper.className="paper archived-form";paper.ariaLabel="الفورمة المؤرشفة";
        const art=FormPaper.screen(items,true);art.setAttribute("width","100%");art.setAttribute("height","100%");
        paper.append(art);fragment.append(paper);
      }
      return fragment;
    }finally{cfg=live;}
  },
  showHistory(remote,entry){
    const labels={
      issued:"إصدار المستند",revised:"إصدار نسخة معدّلة",signed:"رفع نسخة موقّعة",
      qr_issued:"إصدار رمز التحقق",qr_approved:"اعتماد رمز التحقق",
      qr_revoked:"إلغاء اعتماد رمز التحقق",qr_removed:"إزالة سجل التحقق",
      qr_read:"مسح الباركود",qr_read_rejected:"مسح باركود غير معتمد",
    };
    const available=Array.isArray(remote.timeline);
    const revisions=[...(entry.history||[])].reverse().map(row=>row.updatedAt);
    if(remote.issuedAt)revisions.push(remote.issuedAt);
    const events=available?remote.timeline:revisions.map((at,i)=>({kind:i?"revised":"issued",at})).reverse();
    const list=$("archiveHistoryEntries"),panel=$("archiveHistory"),button=$("viewHistory");
    for(const event of events){
      if(!Object.hasOwn(labels,event.kind))continue;
      const item=document.createElement("li"),details=document.createElement("small");
      item.textContent=labels[event.kind];
      const when=SalesForms.time(event.at);
      details.textContent=[event.version!=null?"النسخة "+event.version:"",when!=="—"?when:"",event.actor].filter(Boolean).join(" · ");
      item.append(details);list.append(item);
    }
    if(!list.childElementCount){
      const item=document.createElement("li");
      item.textContent="لا توجد أحداث محفوظة لهذا المستند.";
      list.append(item);
    }
    button.hidden=false;
    button.onclick=()=>{
      panel.hidden=!panel.hidden;
      button.setAttribute("aria-expanded",String(!panel.hidden));
    };
  },
  async raster(paper, images) {
    await WebResources.embedImages(paper, images);
    // Compose the preview's shaped text images, page artwork and tables onto A4.
    const w = 210 * MM,
      h = 297 * MM,
      scale = 2.4;
    const root = document.createElement("div");
    const style = document.createElement("style");
    style.textContent =
      WebResources.styles() +
      ".paper{margin:0!important;box-shadow:none!important;zoom:1!important;display:block!important}.blank-image{visibility:hidden}";
    root.append(style, paper);
    const xhtml = new XMLSerializer().serializeToString(root);
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="' +
      Math.round(w * scale) +
      '" height="' +
      Math.round(h * scale) +
      '" viewBox="0 0 ' +
      w +
      " " +
      h +
      '"><foreignObject width="100%" height="100%">' +
      xhtml +
      "</foreignObject></svg>";
    const image = new Image();
    image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    // JPEG cannot represent transparency. Flatten the full A4 sheet on white.
    const ctx = canvas.getContext("2d", {alpha:false});
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0);
    const blob = await new Promise((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.96),
    );
    if (!blob) throw Error("تعذّر تجهيز صفحة PDF.");
    return blob.arrayBuffer();
  },
  async appendSigned(pdf, url, face, facePages = [0]) {
    if (face && !facePages.length) throw Error("لم يُحفظ وجه هذا العقد ضمن نسخة الإصدار.");
    if (url.startsWith("data:application/pdf")) {
      const original = await PDFLib.PDFDocument.load(url);
      const pages = await pdf.copyPages(
        original,
        face ? facePages : original.getPageIndices(),
      );
      for (const page of pages) pdf.addPage(page);
    } else {
      const image = url.startsWith("data:image/png")
        ? await pdf.embedPng(url)
        : await pdf.embedJpg(url);
      const page = pdf.addPage(PDFLib.PageSizes.A4);
      const { width, height } = image.scaleToFit(
        page.getWidth(),
        page.getHeight(),
      );
      page.drawImage(image, {
        x: (page.getWidth() - width) / 2,
        y: (page.getHeight() - height) / 2,
        width,
        height,
      });
    }
  },
  async build(rows, face) {
    await this.verifyDrafts(rows);
    const mode = PrintPlan.mode();
    if (rows.length === 1 && !face) {
      const url = Archive.signed(rows[0]) || rows[0].snapshot?.pdf || "";
      if (url.startsWith("data:application/pdf"))
        return (await fetch(url)).blob();
    }
    await WebResources.pdf();
    const pdf = await PDFLib.PDFDocument.create();
    for (const [index, entry] of rows.entries()) {
      $("archiveStatus").textContent =
        "تجهيز العقد " + (index + 1) + " من " + rows.length + "…";
      try {
        if (index && mode === "duplex" && pdf.getPageCount() % 2)
          pdf.addPage(PDFLib.PageSizes.A4);
        const signed = Archive.signed(entry);
        if (signed) await this.appendSigned(pdf, signed, face);
        else if (entry.snapshot?.pdf) await this.appendSigned(pdf, entry.snapshot.pdf, face, entry.snapshot.facePages);
        else {
          const pages = await this.readyPapers(entry, face, true, mode);
          const papers = Array.from(pages.children);
          if(entry.kind==="draft"){
            await VariableRules.confirmDraft(papers);
            await DocumentQR.issue(papers.flatMap(p=>[...p.querySelectorAll("[data-qr-payload]")]),entry.data);
          }
          const images = new Map();
          for (const paper of papers) {
            const page = pdf.addPage(PDFLib.PageSizes.A4);
            if (paper.dataset.blank) continue;
            const image = await pdf.embedJpg(await this.raster(paper, images));
            page.drawImage(image, {
              x: 0,
              y: 0,
              width: page.getWidth(),
              height: page.getHeight(),
            });
          }
        }
      } catch (error) {
        throw Error("العقد " + entry.data.number + " · " + error.message);
      }
    }
    $("archiveStatus").textContent = "";
    return new Blob([await pdf.save()], { type: "application/pdf" });
  },
  fromArchive(rows,action){
    if(action.startsWith("download"))return ArchiveDownloads.choose(rows,async entry=>{
      if(Cloud.enabled&&!entry.transferPacket)await Cloud.materialize(entry);
      return ArchiveDownloads.source(entry);
    },action==="downloadFace"?"first":"full");
    return Activity.transition(Symbol(),"جارٍ تجهيز المستندات للطباعة",async()=>{
      // Print the exact revision already visible in this viewer, even if connectivity drops.
      // Keep a loaded scan local to the print view instead of fetching or attaching it again.
      if(rows===this.rows&&$("archiveViewer").open&&this.previewRequest&&!this.previewRequest.signal.aborted){
        if(rows.length===1&&this.file&&!Archive.signed(rows[0])){
          const request=this.previewRequest,scan=await Cloud.fileDataURL(this.file);
          if(request.signal.aborted||rows!==this.rows)return;
          return this.output([{...rows[0],signedFile:scan}],action);
        }
        return this.output(rows,action);
      }
      // A transfer packet already holds its own pages and signed scan.
      // Its revision may refer to a parent contract with a different scan.
      if(Cloud.enabled)for(const entry of rows)if(!entry.transferPacket)await Cloud.materialize(entry);
      return this.output(rows,action);
    });
  },
  async output(rows, action) {
    const face = action === "face" || action === "downloadFace";
    if(action.startsWith("download"))return ArchiveDownloads.choose(rows,entry=>ArchiveDownloads.source(entry),face?"first":"full");
    this.show(
      rows.every(row=>BankDelivery.is(row.data)) ? "طباعة محاضر التسليم" :
        face ? "طباعة وجه العقود المحدّدة" : "طباعة العقود",
      rows.length === 1 ? rows[0] : null,
    );
    this.face = face;
    this.rows=[];this.viewerActions(false);
    const request=this.previewRequest=new AbortController();
    const notice=Activity.indicator("جارٍ تجهيز صفحات الطباعة");
    $("archiveViewBody").replaceChildren(notice);
    try{
      await Activity.afterPaint();
      if(!request.signal.aborted)await this.printSheets(rows,face,request.signal,notice);
    }finally{
      if(!request.signal.aborted){this.rows=rows;this.viewerActions(true);notice.remove();}
    }
  },
  async displayPDF(blob,signal,readOnly=false) {
    const body=$("archiveViewBody");
    if(!readOnly)this.file=blob;
    if(readOnly||matchMedia("(max-width:900px), (pointer:coarse)").matches){
      const view=new ArchiveViewport(body,signal),notice=Activity.indicator("جارٍ عرض ملف PDF");
      body.replaceChildren(notice);
      await view.scans(blob,signal);
      notice.remove();
      return;
    }
    const url=URL.createObjectURL(blob);
    signal.addEventListener("abort",()=>URL.revokeObjectURL(url),{once:true});
    const frame = document.createElement("iframe");
    frame.title = $("viewTitle").textContent;
    const notice=Activity.indicator("جارٍ عرض ملف PDF");
    frame.addEventListener("load",()=>notice.remove(),{once:true});
    frame.src = url;
    $("archiveViewBody").replaceChildren(notice,frame);
  },
  async reader() {
    if (!this.readerLoad) {
      this.readerLoad = import(
        WebResources.url("assets/vendor/pdfjs-4.10.38.mjs")
      )
        .then((lib) => {
          lib.GlobalWorkerOptions.workerSrc = WebResources.url("assets/vendor/pdfjs-worker-4.10.38.mjs");
          return lib;
        })
        .catch((e) => {
          this.readerLoad = null;
          throw e;
        });
    }
    return this.readerLoad;
  },
  padSignedBook(doc, entry, start) {
    // Match only a known set of issued pages. Never reorder scans or modify the uploaded PDF.
    const packet=entry.transferPacket;
    if(!packet?.standalone && !PrintPlan.isBook(entry.data || {}))return;
    const scans=[...doc.body.children].slice(start);
    const config=Archive.config(entry);
    const issued=packet?.pages || config.issuedBookPages;
    if(!issued?.length || issued.length!==scans.length)return;
    const data=packet?{standaloneBook:String(issued[0].id)}:entry.data;
    const scope="book:"+data.standaloneBook;
    const rules=packet?this.packetRules(packet):PrintPlan.rules(config.design?.documentLayouts?.[scope]||config.design,data);
    const pages=issued.map(({id})=>({p:{dataset:{page:String(id)}},single:PrintPlan.singleDefault(Number(id),data)}));
    const plan=PrintPlan.impose(pages,"duplex",rules,{book:true});
    let i=0;
    for(const item of plan){
      if(!item.blank){doc.body.append(scans[i++]);continue;}
      const blank=doc.createElement("article");
      blank.className="paper print-blank";blank.dataset.blank="true";doc.body.append(blank);
    }
  },
  async signedSheets(doc, url, face, facePages = [0]) {
    if (face && !facePages.length) throw Error("لم يُحفظ وجه هذا العقد ضمن نسخة الإصدار.");
    const add = (src) => {
      const sheet = doc.createElement("article"),
        img = doc.createElement("img");
      sheet.className = "paper signed-sheet";
      img.src = src;
      sheet.append(img);
      doc.body.append(sheet);
    };
    if (!url.startsWith("data:application/pdf")) return add(url);
    const lib = await this.reader();
    const pdf = await lib.getDocument({
      data: await (await fetch(url)).arrayBuffer(),
      isEvalSupported: false,
      useSystemFonts: true,
    }).promise;
    try {
      const pages = face ? facePages : Array.from({length:pdf.numPages}, (_, i) => i);
      for (const index of pages) {
        const page = await pdf.getPage(index + 1);
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({
          scale: Math.min(1850 / base.width, 2620 / base.height),
        });
        const canvas = document.createElement("canvas");
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        await page.render({
          canvasContext: canvas.getContext("2d"),
          viewport,
          intent: "print",
        }).promise;
        add(canvas.toDataURL("image/jpeg", 0.96));
        canvas.width = canvas.height = 0;
        page.cleanup();
      }
    } finally {
      await pdf.destroy();
    }
  },
  async printSheets(rows, face, signal, notice) {
    await this.verifyDrafts(rows,true);
    await WebResources.stylesheet("contractFontStyles");
    if(signal?.aborted)return;
    const mode = PrintPlan.mode();
    const frame = document.createElement("iframe");
    frame.title = $("viewTitle").textContent;
    // Firefox can replace the initial about:blank document during image decoding.
    // Mount the pages only after the print frame has its final document.
    const ready = new Promise(resolve=>{
      frame.addEventListener("load",resolve,{once:true});
      signal?.addEventListener("abort",resolve,{once:true});
    });
    frame.srcdoc="<!doctype html><html><head></head><body></body></html>";
    if(notice)notice.after(frame);
    else $("archiveViewBody").replaceChildren(frame);
    await ready;
    if(signal?.aborted||!frame.isConnected)return;
    const doc = frame.contentDocument;
    doc.documentElement.lang = "ar";
    doc.documentElement.dir = "rtl";
    const style = doc.createElement("style");
    style.textContent =
      WebResources.styles() +
      "html,body{height:auto;overflow:auto}body{display:block;padding:12px;background:#dce3e2}.paper{display:block;margin:0 auto 12px}.signed-sheet img{display:block;width:100%;height:100%;object-fit:contain}.blank-image{visibility:hidden}@media print{html,body{margin:0!important;padding:0!important}.paper{translate:none!important;margin:0!important}}";
    doc.head.append(style);
    const jobs=[];
    for (const entry of rows) {
      if(signal?.aborted)return;
      if (mode === "duplex" && doc.body.children.length % 2) {
        const blank = doc.createElement("article");
        blank.className = "paper print-blank";
        doc.body.append(blank);
      }
      const signed = Archive.signed(entry);
      if (signed) {
        const start=doc.body.childElementCount;
        await this.signedSheets(doc, signed, face);
        if(!face&&mode==="duplex")this.padSignedBook(doc,entry,start);
      }
      else if (entry.snapshot?.pdf) await this.signedSheets(doc, entry.snapshot.pdf, face, entry.snapshot.facePages);
      else{
        let draft;
        // Archive output is read-only. Only a new draft can enter the issue queue.
        const issueDraft=entry.kind==="draft"&&!entry.regenerated&&Cloud.formsReady&&!Cloud.restricted&&!entry.transferPacket&&!entry.id?.startsWith("revision:");
        const sheets=await this.readyPapers(entry,face,true,mode,issueDraft?snapshot=>{draft=snapshot;}:undefined);
        if(signal?.aborted)return;
        if(entry.kind==="draft"){
          await VariableRules.confirmDraft(sheets.children);
          await DocumentQR.issue([...sheets.querySelectorAll("[data-qr-payload]")],entry.data);
          if(draft){
            if(entry.data.verificationCodes)draft.data.verificationCodes=clone(entry.data.verificationCodes);
            jobs.push({draft,entry,printRequest:crypto.randomUUID()});
          }
        }
        doc.body.append(sheets);
      }
    }
    await WebResources.preparePrintLogos(doc);
    await Promise.all([...doc.images].map((img) => img.decode()));
    await WebResources.loadDocumentFont(doc);
    await doc.fonts.ready;
    if (!frame.isConnected || PrintPlan.mode() !== mode) return;
    this.printFrame = frame;
    this.printJobs=jobs;
    notice?.remove();
    this.printFile();
  },
  printFile() {
    const frame=this.printFrame;
    if(!frame)return;
    const jobs=this.printJobs,printer=frame.contentWindow;
    printer.onafterprint=jobs?.length?()=>{
      printer.onafterprint=null;
      if(jobs.length&&this.printFrame===frame&&!Services.printPending){
        Services.printCandidate={archiveJobs:jobs};
        Services.afterPrint();
      }
    }:null;
    printer.focus();
    printer.print();
  },
  async confirmJobs(jobs,progress){
    let message="";
    while(jobs.length){
      progress?.();
      const job=jobs[0],draft=job.draft;
      const result=await Cloud.issue(draft.data,draft.ownershipPages,draft.bookPages,{confirmedPrint:true,settings:draft.settings,version:draft.version,printRequest:job.printRequest});
      if(!result||typeof result!=="object"||Array.isArray(result))
        throw Object.assign(Error("لم يصل تأكيد الأرشفة."),{diagnostic:"response"});
      jobs.shift();
      const {companyId:company,recordId:record}=draft.data;
      if(!result.superseded){
        const printed=Services.rememberIssued(draft.data,result);
        Object.assign(job.entry,printed);
        if(this.entry===job.entry)$("viewEdit").hidden=true;
        if(d.recordId===record&&d.companyId===company&&result.revision){
          d.rewriteRevision=result.revision;
          Archive.editSource={entry:printed,request:crypto.randomUUID()};
        }
      }
      if(SalesForms.listing&&SalesForms.currentTab==="drafts"&&!SalesForms.panel.hidden)
        SalesForms.register("drafts",SalesForms.displayedRows.filter(row=>row.entry.data.recordId!==record));
      if(result.superseded)message="توجد طبعة أحدث في الأرشيف.";
      else if(PrintPlan.isBook(draft.data)){
        if(!message)message="حُفظ الكتاب في أرشيف الفرع.";
      }else if(result.formPublicationHeld||!message)message=Services.publicationStatus(result);
      SalesForms.editorPublication=null;SalesForms.registerCache?.clear();Workbench.draftCache=null;
    }
    $("archiveStatus").textContent=message;
    if(Cloud.formsReady)SalesForms.listUpdated=0;
  },
  async verifyDrafts(rows,printing=false) {
    if(printing)BankDelivery.validateBatch(rows);
    let nominationCatalog;
    for(const entry of rows)if(entry.kind==="draft" && !Archive.signed(entry)){
      if(printing&&Cloud.enabled&&!Cloud.restricted){
        const stored=Archive.config(entry);
        Cloud.designVersion(stored?.sharedRevision?stored:cfg);
      }
      if(printing&&!PrintPlan.isBook(entry.data)){
        const errors=calculate(entry.data).errors;
        if(errors.length)throw Error(errors.join("\n"));
      }
      if(printing&&BankTerms.is(entry.data)){
        BookModels.applyDefaults(entry.data);
        const errors=BankTerms.errors(entry.data);
        if(errors.length)throw Error(errors.join("\n"));
        nominationCatalog??=await BankNominations.load();
        await BankNominations.verify(entry.data,nominationCatalog);
      }
      if(printing&&BankDelivery.is(entry.data)){
        nominationCatalog??=await BankNominations.load();
        BankDelivery.applyPolicy(entry.data,nominationCatalog);
      }
      if(printing&&Cloud.formsReady&&!PrintPlan.isBook(entry.data))SalesForms.publication(entry.data);
      else{const missing=SalesForms.sellerMessage(entry.data);if(missing)throw Error(missing);}
      entry.data.recordId ||= "contract-"+crypto.randomUUID();
      await BranchNumbers.verify(entry.data,printing);
    }
  },
};
