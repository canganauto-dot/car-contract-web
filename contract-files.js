const ContractFiles = {
  folder: null,
  entry: null,
  shots: [],
  pendingShots: [],
  shotEdits: new Map(),
  customer(data) {
    if(data.contractType!=="external")return data.buyer;
    const buyer=data.externalBuyer?.trim(),seller=data.externalSeller?.trim();
    if(!data.externalBuyerCompany&&buyer)return buyer;
    if(!data.externalSellerCompany&&seller)return seller;
    return !data.externalBuyerCompany&&!data.externalSellerCompany?data.buyer:"";
  },
  name(data, ext) {
    const company =
      cfg.companies.find(
        (c) =>
          c.id ===
          (data.externalBuyerCompany ||
            data.externalSellerCompany ||
            data.companyId),
      )?.name || "";
    return (
      [
        this.customer(data) || "عقد",
        data.number,
        data.contractDate,
        company,
        (data.vin || "").slice(-9),
      ]
        .filter(Boolean)
        .join(" - ")
        .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_") +
      "." +
      ext
    );
  },
  pack(data) {
    data = activeContractData(SmartTables.snapshot(data));
    const defaults = fresh(),
      values = {};
    for (const [k, v] of Object.entries(data))
      if (
        k !== "signedFile" && k !== "formPhotos" && k !== "rewriteRevision" &&
        k !== "updatedAt" &&
        (JSON.stringify(v) !== JSON.stringify(defaults[k]) ||
          /Date$|Time$|^companyId$|^firstAuto$/.test(k) ||
          k === "plateCompanyMode" || k === "extras" || k === "cashPayments")
      )
        values[k] = v;
    return JSON.stringify({
      format: "contracts-data",
      origin: seed.offline || data.offlineNumber ? "offline" : "online",
      version: 1,
      data: values,
    });
  },
  paintTransferQrAction() {
    const action = $("issueTransferQr");
    if(!action)return;
    action.hidden=App.mode!=="fill"||!DocumentQR.needsIssue();
    if(!action.hidden)action.textContent=d.rewriteRevision?"تهيئة الباركود للاستبدال":"إصدار باركود الصفحات المحددة";
  },
  async save(data = d) {
    // Keep this entire path inside the click. No cloud draft, number or QR request
    // is required to download the editor contents or a captured print snapshot.
    if (data === d) { commitDocumentInput(); App.commitText(); }
    download(this.name(data, "json"), this.pack(data), "application/json");
  },
  downloadButton(data) {
    const button=document.createElement("button");
    button.type="button";button.className="document-json";
    button.innerHTML=Archive.icon("download")+"<span>تنزيل JSON</span>";
    button.ariaLabel="تنزيل JSON";
    button.title="حفظ نسخة على الجهاز للعمل دون اتصال";
    button.onclick=()=>this.save(data).catch(error=>Feedback.error(error,"download"));
    return button;
  },
  async outputError(error,data,stage="print",retry=false){
    if((!data&&!retry)||!Cloud.enabled||error?.name==="AbortError"){await Feedback.error(error,stage);return false;}
    const failure=Diagnostics.failure(error,stage);
    const again=retry&&["offline","network","timeout","server","response"].includes(failure.diagnostic);
    const reason=stage==="issue"&&failure.diagnostic==="timeout"?"انتهت المهلة قبل تأكيد الأرشفة.":failure.message;
    const message=[reason,again?"يمكنك إعادة تأكيد الأرشفة بنفس العدد دون تكرار الطباعة.":"",
      data&&"يمكنك تنزيل بيانات المستند الآن وفتحها في النسخة دون اتصال."].filter(Boolean).join("\n");
    const accepted=await Feedback.open(message,again,again?"إعادة المحاولة":null,data?this.downloadButton(data):null);
    return again&&accepted;
  },
  async load(file) {
    try {
      if (file.size > 15000000) throw Error("حجم الملف أكبر من الحد المسموح");
      const text=await file.text(), value = JSON.parse(text);
      if (SettingsBackups.isFile(file, value)) return await SettingsBackups.restore(value.layout);
      if (
        value.format !== "contracts-data" ||
        !value.data ||
        Array.isArray(value.data) ||
        typeof value.data !== "object"
      )
        throw Error("اختر ملف بيانات عقد JSON");
      if(Cloud.enabled&&value.origin==="offline"&&value.data.offlineSalesForm){
        await Feedback.notice(await OfflineTransfer.store({kind:"form",json:text}));return;
      }
      const data=normalizeData(value.data);
      if(!data.recordId)data.recordId="import-"+await PagesTemplates.hash(new TextEncoder().encode(text));
      const offline=value.origin==="offline" || (!value.origin && !data.offlineNumber && !seed.offline &&
        await Feedback.ask("هل أُنشئ ملف JSON القديم باستخدام النسخة غير المتصلة؟ يُضاف -F إلى عدد مستندات النسخة غير المتصلة."));
      await BranchNumbers.imported(data,offline);
      await DocumentQR.registerPending(data);
      if(Cloud.formsReady&&SalesForms.panel)SalesForms.closeSettingsForNavigation();
      if(await SalesForms.launchDocument("جارٍ فتح المستند",active=>Services.openEntry({data},active))){
        Services.saveCurrent(d);
        await Services.flush();
      }
    } catch (e) {
      await Feedback.error(e);
    }
  },
  async init() {
    this.folder = await getDB("signedDirectory");
    $("exportShortcut").title = "حفظ بيانات العقد JSON";
    $("exportShortcut").onclick = () => this.save();
    $("loadContract").onclick = () => $("contractJSON").click();
    $("contractJSON").onchange = (e) => {
      if (e.target.files[0]) this.load(e.target.files[0]);
      e.target.value = "";
    };
    $("signedFolder").onclick = async () => {
      try {
        this.folder = await showDirectoryPicker({ mode: "readwrite" });
        await putDB("signedDirectory", this.folder);
        $("signedStatus").hidden=false;$("signedStatus").textContent = "مجلد الحفظ: " + this.folder.name;
      } catch (e) {
        if (e.name !== "AbortError") Feedback.error(e);
      }
    };
    $("signedDevice").onclick = () => $("signedInput").click();
    $("signedInput").onchange = async (e) => {
      const files = [...e.target.files];
      e.target.value = "";
      if(!files.length)return;
      if(files.every(file=>this.isPhoto(file)))await this.importPages(files);
      else await this.attach([...this.shots,...files]);
    };
    this.camera=new SignedCamera($("signedDialog"),{
      facingMode:{ideal:"environment"},width:{ideal:3072},height:{ideal:3072}
    });
    const camera=this.camera;
    $("signedCapture").onclick = async () => {
      if(this.uploading||this.capturing||this.pendingShots.length>=2||camera.shutter.disabled)return;
      const frame=camera.capture(DocumentScan.captureSide,DocumentScan.captureSide);
      if(!frame)return;
      const capture=this.capturing=new AbortController();
      const job={capture,frame,zoom:camera.zoom,outline:camera.edges.take()};
      this.pendingShots.push(job);
      const photo=camera.still();
      const flash=camera.feedback("جارٍ التقاط الصفحة "+(this.shots.length+this.pendingShots.length));
      this.showShots();
      try{
        job.photo=await photo;
        if(capture.signal.aborted || !camera.dialog.open)return;
        job.ready=true;
        this.processShots();
      }finally{
        await flash;
        if(this.capturing===capture){
          this.capturing=null;
          if(camera.dialog.dataset.cameraState==="live")camera.status.textContent="";
          this.shotControls();
        }
      }
    };
    $("signedFinish").onclick = () => this.attach(this.shots);
    $("signedClose").onclick = () => $("signedDialog").close();
    $("signedDialog").addEventListener("close",()=>{
      if($("signedDialog").open)return;
      this.resetShots();
    });
    $("layoutPrint").onclick = () => this.editLayout();
  },
  resetShots(){
    this.cropDialog?.close();
    this.capturing?.abort();
    for(const job of this.pendingShots){
      job.capture.abort();
      job.frame.width=job.frame.height=0;
    }
    this.pendingShots=[];
    DocumentScan.release();
    this.capturing=null;
    if(this.shotReview?.open)this.shotReview.close();
    this.signedAttempt=null;
    this.appendSigned=false;
    for(const src of this.shots)URL.revokeObjectURL(src);
    this.shotEdits.clear();
    this.shots=[];
    this.showShots();
  },
  // One active page and at most one waiting frame. Acquiring the next
  // photograph can overlap correction, but conversion and insertion are FIFO.
  async processShots(){
    const queue=this.pendingShots;
    while(queue===this.pendingShots && queue[0]?.ready){
      const job=queue[0];
      job.ready=false;
      const current=()=>this.pendingShots[0]===job && !job.capture.signal.aborted && this.camera.dialog.open;
      let error,canvas=job.frame;
      try{
        if(job.photo){
          canvas=await this.camera.developStill(job.frame,job.photo,job.zoom,job.capture.signal);
          if(canvas!==job.frame)job.frame.width=job.frame.height=0;
          if(!current())return;
        }
        await this.addPage(canvas,current,job);
      }catch(e){error=e;}
      finally{canvas.width=canvas.height=0;}
      if(!current())return;
      queue.shift();
      this.showShots();
      if(error)await Feedback.error(error);
    }
  },
  signedPage(source,onCrop,job){
    return DocumentScan.process(source,(job?.capture||this.capturing)?.signal,"signed",{onCrop,outline:job?.outline});
  },
  isPhoto(file){
    return file.type.startsWith("image/")||(!file.type&&/\.(?:jpe?g|png|webp|avif|heic|heif)$/i.test(file.name));
  },
  async addPage(source,current,job){
    // Keep a compressed full frame for editing, never a multi-megapixel
    // canvas per page. Encode alongside the worker's automatic scan.
    const original=source instanceof Blob?source:source.scanPhoto||new Promise(resolve=>{
      try{source.toBlob(resolve,"image/jpeg",.95);}catch{resolve(null);}
    });
    let crop;
    const [result,photo]=await Promise.all([this.signedPage(source,c=>{crop=c;},job),original]);
    if(!current())return;
    this.signedAttempt=null;
    const src=URL.createObjectURL(result);
    if(photo && crop)this.shotEdits.set(src,{photo,crop,auto:result});
    this.shots.push(src);
    if(!job)this.showShots();
  },
  async importPages(files){
    if(this.uploading||this.capturing||this.pendingShots.length)return;
    const task=this.capturing=new AbortController(),current=()=>this.capturing===task&&$("signedDialog").open;
    this.shotControls();
    try{
      for(const file of files){
        if(!current())return;
        if(file.size>50000000)throw Error("ملف السكان كبير جداً");
        await this.addPage(file,current);
      }
    }catch(error){if(current())await Feedback.error(error);}
    finally{if(this.capturing===task){this.capturing=null;this.shotControls();}}
  },
  async imageBytes(file){
    return (await this.signedPage(file)).arrayBuffer();
  },
  showShots() {
    const list = $("signedShots");
    const count=this.shots.length+this.pendingShots.length;
    $("signedCount").textContent=count?"الصفحات "+count:"";
    // Keep unchanged thumbnails mounted as a pending capture becomes a
    // page, rather than decoding the preceding photographs all over again.
    let kept=0;
    while(kept<this.shots.length && list.children[kept]?.querySelector("img")?.src===this.shots[kept]){
      list.children[kept].querySelector(".capture-remove").disabled=this.pendingShots.length>0;
      kept++;
    }
    while(list.children.length>kept)list.lastElementChild.remove();
    for(let i=kept;i<this.shots.length;i++){
      const src=this.shots[i];
      const tile=document.createElement("div"),b=document.createElement("button");
      tile.className="capture-thumbnail";
      const preview=new Image();preview.src=src;preview.alt="";
      const number=document.createElement("span");number.className="capture-page-number";number.textContent=i+1;
      const remove=document.createElement("button");remove.className="capture-remove";remove.innerHTML=Archive.icon("close");
      b.type="button";b.title=b.ariaLabel="معاينة الصفحة "+(i+1);b.append(preview,number);
      b.onclick=()=>this.previewShot(src,i+1);
      remove.type="button";remove.title=remove.ariaLabel="حذف الصفحة "+(i+1);
      remove.disabled=this.pendingShots.length>0;
      remove.onclick = () => {
        this.signedAttempt=null;
        this.shotEdits.delete(src);
        URL.revokeObjectURL(src);
        this.shots.splice(i, 1);
        this.showShots();
      };
      tile.append(b,remove);list.append(tile);
    }
    this.pendingShots.forEach((job,i)=>{
      const tile=document.createElement("div"),number=this.shots.length+i+1;
      tile.className="capture-thumbnail capture-pending";
      tile.setAttribute("role","status");
      tile.setAttribute("aria-label","جارٍ تجهيز الصفحة "+number);
      tile.textContent=number;
      list.append(tile);
    });
    this.shotControls();
  },
  shotControls(){
    const blocked=!!(this.capturing||this.uploading||this.pendingShots.length>=2),camera=this.camera;
    const busy=blocked||this.pendingShots.length>0;
    if(this.shotReview)this.shotReview.querySelector("[data-crop]").disabled=busy;
    $("signedFinish").disabled=busy||!this.shots.length;
    $("signedDevice").disabled=busy;
    camera.slider.disabled=blocked;
    for(const button of camera.presets)button.disabled=blocked;
    if(blocked)camera.dialog.setAttribute("aria-busy","true");
    else camera.dialog.removeAttribute("aria-busy");
    camera.wide.disabled=camera.lens.disabled=blocked||!!camera.switching;
    camera.retry.disabled=blocked;
    camera.shutter.disabled=blocked||camera.switching||camera.dialog.dataset.cameraState!=="live"||camera.frame.hasAttribute("data-captured");
  },
  previewShot(src,pageNumber) {
    if(!this.shotReview){
      const dialog=this.shotReview=document.createElement("dialog");
      dialog.className="scan-review capture-studio";dialog.dir="rtl";
      dialog.setAttribute("aria-labelledby","scanReviewTitle");
      dialog.innerHTML='<header><h2 id="scanReviewTitle"></h2><button type="button" data-back>رجوع</button></header>'+
        '<div class="scan-review-area" dir="ltr"><img alt="الصفحة الملتقطة"></div>'+
        '<footer><button type="button" data-crop>قص يدوي</button><button type="button" data-plus aria-label="تكبير الصفحة">+</button><button type="button" data-fit>ملاءمة</button><button type="button" data-minus aria-label="تصغير الصفحة">−</button></footer>';
      document.body.append(dialog);
      const area=dialog.querySelector(".scan-review-area"),image=area.firstChild;
      const zoom=(next)=>{
        const old=image.getBoundingClientRect(),frame=area.getBoundingClientRect();
        const cx=frame.left+frame.width/2,cy=frame.top+frame.height/2;
        const x=old.width?(cx-old.left)/old.width:.5,y=old.height?(cy-old.top)/old.height:.5;
        const level=Math.max(1,Math.min(5,next));area.style.setProperty("--page-zoom",level);
        const rect=image.getBoundingClientRect();
        area.scrollBy(rect.left+x*rect.width-cx,rect.top+y*rect.height-cy);
        dialog.querySelector("[data-minus]").disabled=level===1;
        dialog.querySelector("[data-plus]").disabled=level===5;
        dialog.querySelector("[data-fit]").textContent=level===1?"ملاءمة":Math.round(level*100)+"٪ · ملاءمة";
      };
      const level=()=>Number(area.style.getPropertyValue("--page-zoom"))||1;
      dialog.querySelector("[data-fit]").onclick=()=>zoom(1);
      dialog.querySelector("[data-plus]").onclick=()=>zoom(level()+1);
      dialog.querySelector("[data-minus]").onclick=()=>zoom(level()-1);
      dialog.querySelector("[data-back]").onclick=()=>dialog.close();
      image.ondblclick=()=>zoom(level()===1?2:1);
      dialog.addEventListener("close",()=>{
        if(!dialog.open){
          this.cropDialog?.close();
          image.removeAttribute("src");
        }
      });
    }
    const dialog=this.shotReview;
    this.camera.edges.review=dialog;
    this.camera.edges.clear();
    dialog.querySelector("h2").textContent="معاينة الصفحة "+pageNumber;
    dialog.querySelector("img").src=src;
    const crop=dialog.querySelector("[data-crop]");
    crop.hidden=!this.shotEdits.has(src);
    crop.disabled=!!(this.capturing||this.uploading||this.pendingShots.length);
    crop.onclick=()=>this.editCrop(src);
    if(!dialog.open)dialog.showModal();
    dialog.querySelector("[data-fit]").click();
  },
  editCrop(src){
    const edit=this.shotEdits.get(src);
    if(!edit || this.capturing || this.uploading || this.pendingShots.length || this.cropDialog?.open)return;
    const {width:w,height:h,points}=edit.crop;
    const full=[{x:0,y:0},{x:w-1,y:0},{x:w-1,y:h-1},{x:0,y:h-1}];
    const automatic=DocumentScan.validCrop(points,w,h)?points:full.slice();
    let corners=edit.manual||automatic,active=0,drag=null,busy=false;
    const dialog=this.cropDialog=document.createElement("dialog");
    dialog.className="scan-review scan-crop capture-studio";dialog.dir="rtl";
    dialog.setAttribute("aria-labelledby","cropTitle");
    dialog.setAttribute("aria-describedby","cropHint");
    dialog.innerHTML=`
      <header><div><h2 id="cropTitle">قص يدوي</h2>
        <small id="cropHint">اسحب الزوايا لتحديد حواف الورقة</small></div>
        <button type="button" data-cancel>إلغاء</button></header>
      <div class="crop-area" dir="ltr">
        <div class="crop-photo">
          <img alt="الصورة قبل القص" draggable="false">
          <svg aria-hidden="true" preserveAspectRatio="none"><path fill-rule="evenodd"></path>
            <polygon vector-effect="non-scaling-stroke"></polygon></svg>
        </div>
      </div>
      <footer><button type="button" data-apply>تطبيق القص</button>
        <button type="button" data-auto>تلقائي</button>
        <button type="button" data-full>كامل الصورة</button></footer>`;
    const get=selector=>dialog.querySelector(selector);
    const area=get(".crop-photo"),image=get("img"),apply=get("[data-apply]"),hint=get("#cropHint");
    const original=URL.createObjectURL(edit.photo),task=new AbortController();
    const current=()=>dialog.open && this.cropDialog===dialog && this.shotReview.open &&
      this.shotEdits.get(src)===edit && !task.signal.aborted;
    const labels=["أعلى اليسار","أعلى اليمين","أسفل اليمين","أسفل اليسار"];
    const handles=labels.map((_,i)=>{
      const button=document.createElement("button");
      button.type="button";button.className="crop-corner";
      button.onfocus=()=>{active=i;render();};
      button.onclick=()=>{active=i;render();};
      button.onpointerdown=e=>{
        if(busy || !e.isPrimary || e.button!==0)return;
        e.preventDefault();
        button.focus({preventScroll:true});
        active=i;
        drag={id:e.pointerId,x:e.clientX,y:e.clientY,start:corners[i]};
        button.setPointerCapture(e.pointerId);
        render();
      };
      button.onpointermove=e=>{
        if(!drag || e.pointerId!==drag.id || busy)return;
        const box=area.getBoundingClientRect();
        move(i,drag.start.x+(e.clientX-drag.x)*(w-1)/box.width,
          drag.start.y+(e.clientY-drag.y)*(h-1)/box.height);
      };
      button.onlostpointercapture=()=>{drag=null;};
      button.onkeydown=e=>{
        const step=e.shiftKey?10:1;
        const offset={ArrowLeft:[-step,0],ArrowRight:[step,0],ArrowUp:[0,-step],ArrowDown:[0,step]}[e.key];
        if(!offset || busy)return;
        e.preventDefault();
        move(i,corners[i].x+offset[0],corners[i].y+offset[1]);
      };
      area.append(button);
      return button;
    });
    function move(i,x,y){
      const next=corners.slice();
      next[i]={x:Math.min(w-1,Math.max(0,x)),y:Math.min(h-1,Math.max(0,y))};
      if(!DocumentScan.validCrop(next,w,h))return;
      corners=next;render();
    }
    function render(){
      const list=corners.map(({x,y},i)=>{
        const button=handles[i];
        button.style.left=100*x/(w-1)+"%";button.style.top=100*y/(h-1)+"%";
        button.setAttribute("aria-pressed",String(active===i));
        button.setAttribute("aria-label","زاوية "+labels[i]+"، "+Math.round(100*x/(w-1))+"٪، "+Math.round(100*y/(h-1))+"٪");
        return x+","+y;
      }).join(" ");
      get("polygon").setAttribute("points",list);
      get("path").setAttribute("d","M0 0H"+(w-1)+"V"+(h-1)+"H0Z M"+list+"Z");
    }
    area.style.setProperty("--photo-ratio",w/h);
    get("svg").setAttribute("viewBox","0 0 "+(w-1)+" "+(h-1));
    // Stop a corner drag from becoming a scroll that consumes the next tap.
    area.addEventListener("touchmove",e=>{
      if(e.cancelable)e.preventDefault();
    },{passive:false});
    // A second tap positions the selected corner without dragging.
    area.onclick=e=>{
      if(busy || e.target.closest("button"))return;
      const box=area.getBoundingClientRect();
      move(active,(e.clientX-box.left)*(w-1)/box.width,(e.clientY-box.top)*(h-1)/box.height);
    };
    get("[data-auto]").onclick=()=>{corners=automatic;render();};
    get("[data-full]").onclick=()=>{corners=full;render();};
    get("[data-cancel]").onclick=()=>dialog.close();
    dialog.addEventListener("close",()=>{
      task.abort();
      URL.revokeObjectURL(original);
      if(this.cropDialog===dialog)this.cropDialog=null;
      dialog.remove();
    },{once:true});
    apply.onclick=async()=>{
      if(!current()||busy)return;
      busy=true;drag=null;
      const controls=dialog.querySelectorAll("footer button,.crop-corner");
      controls.forEach(b=>b.disabled=true);
      apply.textContent="جارٍ القص…";
      try{
        const manual=corners===automatic?null:corners;
        const blob=manual?await DocumentScan.process(edit.photo,task.signal,"signed",
          {manual:{width:w,height:h,points:manual}}):edit.auto;
        if(!current())return;
        const index=this.shots.indexOf(src);
        if(index<0)return;
        const next=URL.createObjectURL(blob);
        this.shots[index]=next;
        this.shotEdits.delete(src);
        this.shotEdits.set(next,{...edit,manual});
        this.signedAttempt=null;
        this.showShots();
        this.previewShot(next,index+1);
        URL.revokeObjectURL(src);
        dialog.close();
      }catch(error){
        if(!current())return;
        hint.textContent="تعذّر القص. عدّل الزوايا وأعد المحاولة.";
        controls.forEach(b=>b.disabled=false);
        busy=false;apply.textContent="تطبيق القص";
      }
    };
    document.body.append(dialog);
    render();
    image.src=original;
    dialog.showModal();
  },
  async open(entry) {
    if(this.uploading||$("signedDialog").open||this.choosingSigned)return;
    // A new record can open before the previous dialog's queued close event.
    this.resetShots();
    if(entry.cloudSigned||Archive.signed(entry)){
      this.choosingSigned=true;
      try{
        let replace=false;
        const button=document.createElement("button");
        button.type="button";button.textContent="إعادة رفع";
        button.onclick=()=>{replace=true;$("feedbackDialog").close("replace");};
        this.appendSigned=await Feedback.open("إضافة صفحة تُبقي الصفحات السابقة وتضيف الجديدة في النهاية. إعادة الرفع تستبدل النسخة الموقّعة بالكامل.",true,"إضافة صفحة",button);
        if(!this.appendSigned&&!replace)return;
      }finally{this.choosingSigned=false;}
    }
    $("signedMode").textContent=this.appendSigned?"إضافة صفحات إلى النسخة الموقّعة":entry.cloudSigned||Archive.signed(entry)?"استبدال النسخة الموقّعة":"النسخة الموقّعة";
    this.entry = entry;
    $("signedFolder").hidden=Cloud.enabled||typeof showDirectoryPicker!=="function";
    $("signedStatus").hidden=Cloud.enabled||!this.folder;
    $("signedStatus").textContent=this.folder?"مجلد الحفظ: "+this.folder.name:"";
    $("signedDialog").showModal();
    this.camera.start();
  },
  async attach(files) {
    if(this.uploading||this.capturing||this.pendingShots.length||!files.length)return;
    const dialog=$("signedDialog"),entry=this.entry;
    if(!entry)return;
    const release=Activity.lock("جارٍ حفظ النسخة الموقّعة");
    this.uploading=true;dialog.setAttribute("aria-busy","true");
    const controls=[...dialog.querySelectorAll("button")].filter(b=>!b.disabled);
    controls.forEach(b=>{b.disabled=true;});
    dialog.oncancel=e=>e.preventDefault();
    let message,error;
    try {
      await Activity.afterPaint();
      await WebResources.pdf();
      let directoryAllowed = false;
      if (this.folder&&!Cloud.enabled) {
        try {
          let permission = await this.folder.queryPermission({
            mode: "readwrite",
          });
          if (permission !== "granted")
            permission = await this.folder.requestPermission({
              mode: "readwrite",
            });
          directoryAllowed = permission === "granted";
        } catch {
          directoryAllowed = false;
        }
      }
      let original;
      const localAppend=this.appendSigned&&!Cloud.enabled;
      if(localAppend){
        const url=Archive.signed(entry);
        if(!url)throw Error("تعذّر فتح النسخة الموقّعة السابقة. لم تُضف الصفحات.");
        files=[await (await fetch(url)).blob(),...files];
      }
      const pdf = await PDFLib.PDFDocument.create();
      for (const item of files) {
        const prepared=typeof item==="string";
        const file=prepared?await (await fetch(item)).blob():item;
        if (file.size > 50000000)throw Error("ملف السكان كبير جداً");
        const type=file.type||(/\.pdf$/i.test(file.name)?"application/pdf":"");
        if (type === "application/pdf") {
          if(files.length===1&&Cloud.enabled&&file.size>15000000)throw Error("حجم النسخة يتجاوز ١٥ ميغابايت.");
          const bytes=await file.arrayBuffer();
          const source = await PDFLib.PDFDocument.load(bytes);
          if(!source.getPageCount())throw Error("ملف PDF فارغ.");
          if(files.length===1){original=new Blob([bytes],{type});break;}
          for (const p of await pdf.copyPages(source, source.getPageIndices()))
            pdf.addPage(p);
        } else if (this.isPhoto(file)) {
          const bytes=prepared?await file.arrayBuffer():await this.imageBytes(file);
          await DocumentScan.appendPage(pdf,bytes);
        } else throw Error("اختر PDF أو صورة JPG / PNG");
      }
      if (!original&&!pdf.getPageCount()) return;
      const blob = original||new Blob([await pdf.save()], { type: "application/pdf" }),
        name = this.name(entry.data, "pdf");
      if(Cloud.enabled){
        // A retry after a lost reply must not append the same shots twice.
        const prior=this.signedAttempt;
        if(!prior||files.length!==prior.files.length||files.some((f,i)=>f!==prior.files[i]))
          this.signedAttempt={request:crypto.randomUUID(),append:this.appendSigned,files:[...files],blob};
        const attempt=this.signedAttempt;
        await Cloud.file(entry,"signed_pdf",attempt.blob,undefined,attempt);
        entry.cloudSigned=true;delete entry.signedFile;
        message=this.appendSigned?"أُضيفت الصفحات إلى نهاية النسخة الموقّعة.":"حُفظت النسخة الموقّعة في أرشيف الفرع.";
      }else{
        let saved = false;
        if (this.folder && directoryAllowed) {
          const f = await this.folder.getFileHandle(name, { create: true }),
            w = await f.createWritable();
          await w.write(blob);
          await w.close();
          saved = true;
        }
        if (!saved) download(name, blob, "application/pdf");
        const dataUrl = await new Promise((res, rej) => {
          const r = new FileReader();
          r.onload = () => res(r.result);
          r.onerror = () => rej(r.error);
          r.readAsDataURL(blob);
        });
        entry.signedFile = { name, dataUrl, savedToDirectory: saved };
        entry.updatedAt = Date.now();
        await Services.persistLibrary();
        message=saved?"حُفظت النسخة الموقّعة داخل المجلد ورُبطت بالعقد.":"نُزّلت النسخة الموقّعة ورُبطت بالعقد.";
      }
      dialog.close();this.refreshSigned(entry);
    } catch (e) {
      error=e;
    } finally {
      release();
      this.uploading=false;dialog.removeAttribute("aria-busy");dialog.oncancel=null;
      controls.forEach(b=>{b.disabled=false;});
      this.shotControls();
    }
    if(error)await Feedback.error(error);else if(message)await Feedback.notice(message);
  },
  refreshSigned(entry) {
    if(Cloud.formsReady){
      SalesForms.registerCache?.changed("contracts","letters","settlements","ownership","banks","agent");
      for(const row of SalesForms.displayedRows||[]){
        const sameTransfer=entry.transferId&&row.ownership&&(row.ownership.unit_id||row.ownership.id)===entry.transferId;
        for(const item of [row.entry,row.source]){
          if(!item)continue;
          const sameDocument=!entry.transferId&&entry.cloudRevision&&item.cloudRevision===entry.cloudRevision&&!item.transferId;
          if(sameTransfer||sameDocument){
            item.cloudSigned=true;
            if(row.ownership){row.ownership.signed=true;row.ownership.separate_signed=!!entry.transferId;}
          }
        }
      }
      SalesForms.registerView?.update(SalesForms.displayedRows||[]);
    }else Archive.refresh();
    if(!$("archiveViewer").open)return;
    if(entry.id&&ArchiveOutput.entry?.id===entry.id)ArchiveOutput.view(entry);
  },
  rail() {
    const input = document.createElement("input");
    input.type = "checkbox";
    input.id = "selectAllPages";
    input.title = "تحديد / إلغاء تحديد جميع الصفحات";
    input.setAttribute("aria-label", input.title);
    input.checked = App.displayPages
      .filter((p) => !(d.noWarranty && [2, 5].includes(p.id)))
      .every((p) => Schedule.enabled(p.id));
    input.onchange = () => {
      for (const item of $("pageRail").querySelectorAll(
        "input[type=checkbox]:not(#selectAllPages):not(:disabled)",
      ))
        if (item.checked !== input.checked) {
          item.checked = input.checked;
          item.dispatchEvent(new Event("change"));
        }
    };
    const label = document.createElement("label");
    label.className = "rail-heading";
    input.setAttribute("aria-label", input.title);
    label.append(input);
    $("pageRail").prepend(label);
  },
  editLayout() {
    App.commitText();
    const pages = [...$("pages").children];
    const rules = PrintPlan.rules(App.scene, d), sides = {...rules.sides};
    const preview = order => PrintPlan.plan(pages, d, false, "duplex", {order, sides}, true);
    const data = preview(rules.order);
    const scope = ContractTemplates.scopeKey(), layoutKey = PrintPlan.layoutKey(d);
    const identities = SheetLibrary.identities(App), codes = new Map(), rows = new Map();
    const displayed = new Map(App.displayPages.map(page => [String(page.id), page]));
    for (const {p:paper,key} of data) {
      if (!paper) continue;
      const page = displayed.get(paper.dataset.page);
      if (!page) continue;
      rows.set(key, page);
      if (codes.has(page.id) || page.tableParent != null) continue;
      const source = App.current(page.id);
      if (source?.id !== page.id) continue;
      const original = ContractTemplates.code(source, scope, External.active());
      codes.set(page.id, {source, original, value:original});
    }
    const editableKeys = plan => plan.filter(item=>!item.auto).map(item=>item.key);
    let keys = editableKeys(data), orderChanged = false, automatic = false, sidesChanged = false;
    const reorder = () => { orderChanged = true; automatic = false; draw(); };
    const dialog = $("printLayoutDialog"),
      list = $("printLayoutRows");
    const draw = () => {
      list.replaceChildren();
      const shown = new Set(), toggles = new Set();
      const plan = preview(keys);
      keys = editableKeys(plan);
      plan.forEach(({key,auto,single}, position) => {
        const page = rows.get(key), i = keys.indexOf(key);
        const row = document.createElement("div");
        row.className = auto ? "layout-auto" : "layout-row";
        const label = document.createElement("span");
        label.textContent = (position+1)+" · "+(position%2 ? "ظهر" : "وجه")+" · "+
          (page?.name || (auto ? "فارغ تلقائياً" : "فارغ"));
        row.append(label);
        if (auto) { list.append(row); return; }
        if (page && !toggles.has(page.id)) {
          const field = document.createElement("label"), input = document.createElement("input");
          field.className = "layout-side";
          input.type = "checkbox";
          input.checked = !!single;
          input.setAttribute("aria-label","وجه واحد إجباري · "+page.name);
          input.onchange = () => {
            sides[page.id] = input.checked;
            sidesChanged = true;
            const scroll = dialog.scrollTop;
            draw();
            dialog.scrollTop = scroll;
            list.querySelector('[data-side-page="'+page.id+'"]')?.focus({preventScroll:true});
          };
          input.dataset.sidePage = page.id;
          toggles.add(page.id);
          field.append(input,"وجه واحد إجباري");
          row.append(field);
        }
        const code = codes.get(page?.id);
        if (code && !shown.has(page.id)) {
          shown.add(page.id);
          const field = document.createElement("label"), input = document.createElement("input");
          field.className = "layout-code";
          input.dir = "auto";
          input.maxLength = 64;
          input.setAttribute("aria-label", "رمز صفحة " + page.name);
          input.value = code.value;
          input.oninput = () => { code.value = input.value; input.setCustomValidity(""); };
          code.input = input;
          field.append("الرمز", input);
          row.append(field);
        }
        for (const [title, fn] of [
          [
            "↑",
            () => {
              if (i) {
                [keys[i - 1], keys[i]] = [keys[i], keys[i - 1]];
                reorder();
              }
            },
          ],
          [
            "↓",
            () => {
              if (i < keys.length - 1) {
                [keys[i + 1], keys[i]] = [keys[i], keys[i + 1]];
                reorder();
              }
            },
          ],
          [
            "＋ فراغ",
            () => {
              keys.splice(i + 1, 0, "blank:" + crypto.randomUUID());
              reorder();
            },
          ],
        ]) {
          const b = document.createElement("button");
          b.textContent = title;
          b.onclick = fn;
          row.append(b);
        }
        if (key.startsWith("blank:")) {
          const b = document.createElement("button");
          b.textContent = "حذف";
          b.onclick = () => {
            keys.splice(i, 1);
            reorder();
          };
          row.append(b);
        }
        list.append(row);
      });
    };
    draw();
    $("printLayoutSave").onclick = () => {
      const claimed = new Set(identities.codes), changes = [];
      for (const {source, original, input} of codes.values()) {
        if (input.value === original) continue;
        const value = SheetLibrary.validCode(input, original, {codes:claimed});
        if (value == null) return;
        if (value === original) continue;
        changes.push([source, value]);
        claimed.add(value);
      }
      if (!changes.length && !orderChanged && !sidesChanged) return dialog.close();
      App.checkpoint();
      for (const [source, value] of changes) {
        source.sheetCode = value;
        delete source.sheetVersion;
      }
      if (sidesChanged) PrintPlan.setSides(App.scene, d, sides);
      if (orderChanged) {
        App.scene.printLayouts ??= {};
        if (automatic) delete App.scene.printLayouts[layoutKey];
        else App.scene.printLayouts[layoutKey] = keys;
      }
      if (changes.length) App.render();
      App.persist();
      dialog.close();
    };
    $("printLayoutReset").onclick = () => {
      keys = editableKeys(preview([]));
      orderChanged = automatic = true;
      draw();
    };
    $("printLayoutClose").onclick = () => dialog.close();
    dialog.showModal();
  },
};
