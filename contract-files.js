const ContractFiles = {
  folder: null,
  entry: null,
  shots: [],
  sources: new Map(),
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
      if(files.every(file=>["image/jpeg","image/png"].includes(file.type)))await this.importPages(files);
      else await this.attach([...this.shots,...files]);
    };
    this.camera=new CaptureView($("signedDialog"),{
      facingMode:{ideal:"environment"},width:{ideal:2560},height:{ideal:2560}
    },210/297);
    const camera=this.camera;
    $("signedCapture").onclick = async () => {
      if(this.uploading||this.capturing||camera.shutter.disabled)return;
      const session=camera.session;
      const current=()=>camera.dialog.open&&camera.session===session;
      // Capture the visible A4 frame once. Printed borders never affect the crop.
      const canvas=camera.capture(2340,2340);
      if(!canvas)return;
      const capture=this.capturing=Symbol();
      const flash=camera.feedback("التُقطت الصفحة "+(this.shots.length+1));
      this.showShots();
      try{
        await Activity.afterPaint();
        if(current())await this.addPage(canvas,current);
      }catch(error){
        if(current())await Feedback.error(error);
      }finally{
        canvas.width=canvas.height=0;
        await flash;
        if(this.capturing===capture){this.capturing=null;if(camera.dialog.open)this.showShots();}
      }
    };
    $("signedFinish").onclick = () => this.attach(this.shots);
    $("signedClose").onclick = () => $("signedDialog").close();
    $("signedDialog").addEventListener("close",()=>{
      if($("signedDialog").open)return;
      if(this.cropDialog?.open)this.cropDialog.close();
      if(this.shotReview?.open)this.shotReview.close();
      this.sources.clear();
      this.signedAttempt=null;
      this.appendSigned=false;
      this.capturing=null;
      for(const src of this.shots)URL.revokeObjectURL(src);
      this.shots=[];this.showShots();
    });
    $("layoutPrint").onclick = () => this.editLayout();
  },
  async jpeg(canvas,quality=.84){
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/jpeg",quality));
    if(!blob)throw Error("تعذّر تجهيز صورة الصفحة.");
    return blob;
  },
  async signedPage(source){
    // 150 dpi on the long edge of A4. Keep the higher-resolution source
    // available only for the crop editor. Never enlarge a smaller capture.
    const {width,height}=source,limit=Math.round(297*150/25.4);
    const scale=Math.min(1,limit/Math.max(width,height));
    let page=source;
    try{
      if(scale<1){
        page=document.createElement("canvas");
        page.width=Math.max(2,Math.round(width*scale));
        page.height=Math.max(2,Math.round(height*scale));
        const ctx=page.getContext("2d",{willReadFrequently:true});
        ctx.imageSmoothingQuality="high";
        ctx.drawImage(source,0,0,page.width,page.height);
      }
      this.enhanceScan(page);
      const jpeg=await this.jpeg(page,.76);
      // Avoid excessive loss on noisy scans and keep signatures in colour.
      if(jpeg.size<=500000)return jpeg;
      const smaller=await this.jpeg(page,.66);
      return smaller.size<jpeg.size?smaller:jpeg;
    }finally{if(page!==source)page.width=page.height=0;}
  },
  photoCanvas(image){
    const width=image.naturalWidth,height=image.naturalHeight;
    const scale=Math.min(1,2340/Math.max(width,height)),canvas=document.createElement("canvas");
    canvas.width=Math.max(2,Math.round(width*scale));canvas.height=Math.max(2,Math.round(height*scale));
    const ctx=canvas.getContext("2d");
    ctx.fillStyle="#fff";ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(image,0,0,canvas.width,canvas.height);
    return canvas;
  },
  pageBounds(w,h){
    return [{x:0,y:0},{x:w-1,y:0},{x:w-1,y:h-1},{x:0,y:h-1}];
  },
  async renderPage(image,corners){
    const corrected=DocumentScan.rectify(image,corners);
    if(!corrected)throw Error("حرّك النقاط إلى زوايا الورقة الأربع.");
    try{
      return await this.signedPage(corrected);
    }finally{corrected.width=corrected.height=0;}
  },
  async addPage(canvas,current){
    const {width:w,height:h}=canvas;
    // Retain only a compressed local source until the dialog closes. Never
    // apply a second correction to an already corrected or enhanced image.
    const blob=await this.jpeg(canvas,.94);
    if(!current())return;
    const result=await this.signedPage(canvas);
    if(!current())return;
    const src=URL.createObjectURL(result);
    this.sources.set(src,{blob,corners:this.pageBounds(w,h),width:w,height:h});
    this.shots.push(src);
    this.showShots();
  },
  async importPages(files){
    if(this.uploading||this.capturing)return;
    const task=this.capturing=Symbol(),current=()=>this.capturing===task&&$("signedDialog").open;
    this.showShots();
    try{
      for(const file of files){
        if(!current())return;
        if(file.size>50000000)throw Error("ملف السكان كبير جداً");
        const image=new Image(),url=URL.createObjectURL(file);
        let frame;
        try{
          image.src=url;await image.decode();
          if(!current())return;
          frame=this.photoCanvas(image);
          await this.addPage(frame,current);
        }finally{
          URL.revokeObjectURL(url);image.removeAttribute("src");
          if(frame)frame.width=frame.height=0;
        }
      }
    }catch(error){if(current())await Feedback.error(error);}
    finally{if(this.capturing===task){this.capturing=null;this.showShots();}}
  },
  editBounds(src){
    const source=this.sources.get(src);
    if(!source||this.cropDialog?.open)return;
    const {width:w,height:h}=source;
    const dialog=this.cropDialog=document.createElement("dialog");
    dialog.className="scan-review capture-studio scan-adjust";dialog.dir="rtl";
    dialog.setAttribute("aria-label","تعديل حدود الورقة");
    dialog.innerHTML='<header><h2>اسحب النقاط إلى زوايا الورقة</h2><button data-cancel>رجوع</button></header>'+
      '<div class="scan-stage" dir="ltr"><div class="scan-photo"><div class="scan-window"><img alt="الصورة الأصلية" draggable="false"></div>'+
      '<svg aria-hidden="true" preserveAspectRatio="none"><polygon vector-effect="non-scaling-stroke"/></svg></div></div>'+
      '<footer><button data-full>كامل الصورة</button><button data-turn>تدوير</button><button data-apply disabled>اعتماد القصّ</button></footer>';
    const photo=dialog.querySelector(".scan-photo"),image=photo.querySelector("img"),polygon=photo.querySelector("polygon");
    const apply=dialog.querySelector("[data-apply]"),url=URL.createObjectURL(source.blob);
    let corners=source.corners.map(p=>({...p}));
    // Reopen a manual selection with some surrounding space to move the handles.
    let left,top,viewW,viewH;
    const fit=full=>{
      const extent=(key,max)=>{
        if(full)return [0,max];
        const values=corners.map(p=>p[key]),min=Math.min(...values),end=Math.max(...values);
        const pad=(end-min)*.16;
        const start=Math.max(0,min-pad);
        return [start,Math.min(max,end+pad)-start];
      };
      [left,viewW]=extent("x",w);[top,viewH]=extent("y",h);
      photo.style.setProperty("--aspect",viewW/viewH);
      Object.assign(image.style,{width:w/viewW*100+"%",height:h/viewH*100+"%",left:-left/viewW*100+"%",top:-top/viewH*100+"%"});
      polygon.parentElement.setAttribute("viewBox",[left,top,viewW,viewH].join(" "));
    };
    fit(false);
    const lens=document.createElement("canvas");lens.className="scan-lens";
    lens.width=lens.height=176;lens.hidden=true;lens.ariaHidden="true";photo.parentElement.append(lens);
    const magnify=(point,rect)=>{
      if(!image.naturalWidth)return;
      const ctx=lens.getContext("2d"),span=32*viewW/rect.width;
      lens.hidden=false;lens.style.left=point.x>left+viewW/2?"0":"auto";lens.style.right=point.x>left+viewW/2?"auto":"0";
      ctx.fillStyle="#11191c";ctx.fillRect(0,0,176,176);
      ctx.drawImage(image,point.x-span/2,point.y-span/2,span,span,0,0,176,176);
      ctx.beginPath();
      for(const [a,b] of [[58,82],[94,118]]){
        ctx.moveTo(a,88);ctx.lineTo(b,88);ctx.moveTo(88,a);ctx.lineTo(88,b);
      }
      ctx.lineWidth=5;ctx.strokeStyle="#093e38";ctx.stroke();
      ctx.lineWidth=2;ctx.strokeStyle="#90e4ce";ctx.stroke();
    };
    const handles=corners.map((_,i)=>{
      const button=document.createElement("button");button.type="button";
      button.ariaLabel="زاوية "+(i+1);button.className="scan-corner";photo.append(button);
      const update=(x,y)=>{
        const next=corners.slice();
        next[i]={x:Math.max(left,Math.min(left+viewW-1,x)),y:Math.max(top,Math.min(top+viewH-1,y))};
        if(next.every((p,j)=>DocumentScan.cross(p,next[(j+1)%4],next[(j+2)%4])>w*h*.008)){
          corners=next;draw();
        }
      };
      let drag;
      button.onpointerdown=e=>{
        if(!e.isPrimary||e.button!==0)return;
        button.setPointerCapture(e.pointerId);
        drag={x:e.clientX,y:e.clientY,rect:photo.getBoundingClientRect(),point:corners[i]};
        magnify(corners[i],drag.rect);
      };
      button.onpointermove=e=>{
        if(!drag||!button.hasPointerCapture(e.pointerId))return;
        update(drag.point.x+(e.clientX-drag.x)*viewW/drag.rect.width,drag.point.y+(e.clientY-drag.y)*viewH/drag.rect.height);
        magnify(corners[i],drag.rect);
      };
      button.onlostpointercapture=()=>{drag=null;lens.hidden=true;};
      button.onkeydown=e=>{
        const delta={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];
        if(!delta)return;
        e.preventDefault();const step=e.shiftKey?10:1;
        update(corners[i].x+delta[0]*step,corners[i].y+delta[1]*step);
      };
      return button;
    });
    const draw=()=>{
      polygon.setAttribute("points",corners.map(p=>p.x+","+p.y).join(" "));
      handles.forEach((button,i)=>{
        button.style.left=100*(corners[i].x-left)/viewW+"%";button.style.top=100*(corners[i].y-top)/viewH+"%";
        button.textContent=i===0?"١":"";
      });
    };
    dialog.querySelector("[data-full]").onclick=()=>{corners=this.pageBounds(w,h);fit(true);draw();};
    dialog.querySelector("[data-turn]").onclick=()=>{corners.unshift(corners.pop());draw();};
    dialog.querySelector("[data-cancel]").onclick=()=>dialog.close();
    apply.onclick=async()=>{
      apply.disabled=true;
      try{
        await Activity.afterPaint();
        if(!dialog.open)return;
        const chosen=corners.slice(),blob=await this.renderPage(image,chosen);
        const index=this.shots.indexOf(src);
        if(!dialog.open||index<0)return;
        const next=URL.createObjectURL(blob);
        this.sources.delete(src);this.sources.set(next,{...source,corners:chosen});
        this.shots[index]=next;this.showShots();
        dialog.close();this.previewShot(next,index+1);
        URL.revokeObjectURL(src);
      }catch(error){if(dialog.open)await Feedback.error(error);}
      finally{apply.disabled=false;}
    };
    dialog.onclose=()=>{
      image.removeAttribute("src");URL.revokeObjectURL(url);dialog.remove();
      if(this.cropDialog===dialog)this.cropDialog=null;
    };
    document.body.append(dialog);dialog.showModal();draw();
    image.onload=()=>{apply.disabled=false;};
    image.onerror=()=>{dialog.close();Feedback.error(Error("تعذّر فتح صورة الصفحة."));};
    image.src=url;
  },
  enhanceScan(canvas) {
    // Estimate the paper tone from bright pixels in each region. Interpolation
    // evens out lighting across the sheet while retaining coloured stamps and ink.
    const ctx=canvas.getContext("2d"),{width:w,height:h}=canvas;
    const image=ctx.getImageData(0,0,w,h),p=image.data,tile=96;
    const cols=Math.ceil(w/tile),rows=Math.ceil(h/tile),paper=new Float32Array(cols*rows);
    for(let y=0;y<rows;y++)for(let x=0;x<cols;x++){
      const hist=new Uint16Array(256);let count=0;
      for(let j=y*tile;j<Math.min(h,(y+1)*tile);j+=4)for(let i=x*tile;i<Math.min(w,(x+1)*tile);i+=4){
        const k=4*(j*w+i);hist[(p[k]*54+p[k+1]*183+p[k+2]*19)>>8]++;count++;
      }
      let level=255,bright=0;
      while(level>0&&(bright+=hist[level])<count*0.15)level--;
      paper[y*cols+x]=Math.max(145,level);
    }
    const columns=new Uint16Array(w),fractions=new Float32Array(w),tone=new Float32Array(cols);
    for(let x=0;x<w;x++){
      const gx=Math.max(0,x/tile-.5);
      columns[x]=Math.floor(gx);fractions[x]=gx-columns[x];
    }
    for(let y=0,k=0;y<h;y++){
      const gy=Math.max(0,y/tile-0.5),a=Math.floor(gy),b=Math.min(a+1,rows-1),fy=gy-a;
      for(let i=0;i<cols;i++)tone[i]=paper[a*cols+i]*(1-fy)+paper[b*cols+i]*fy;
      for(let x=0;x<w;x++,k+=4){
        const i=columns[x],left=tone[i],right=tone[i+1]??left;
        const gain=260/(left+(right-left)*fractions[x]);
        p[k]=p[k]*gain-7;p[k+1]=p[k+1]*gain-7;p[k+2]=p[k+2]*gain-7;
      }
    }
    ctx.putImageData(image,0,0);
  },
  async imageBytes(file){
    const url=URL.createObjectURL(file),image=new Image();
    let canvas;
    try{
      image.src=url;await image.decode();
      canvas=this.photoCanvas(image);
      return (await this.signedPage(canvas)).arrayBuffer();
    }finally{
      if(canvas)canvas.width=canvas.height=0;
      URL.revokeObjectURL(url);
    }
  },
  showShots() {
    const list = $("signedShots");
    list.replaceChildren();
    this.shots.forEach((src, i) => {
      const tile=document.createElement("div"),b=document.createElement("button");
      tile.className="capture-thumbnail";
      const preview=new Image();preview.src=src;preview.alt="";
      const number=document.createElement("span");number.className="capture-page-number";number.textContent=i+1;
      const remove=document.createElement("button");remove.className="capture-remove";remove.innerHTML=Archive.icon("close");
      b.type="button";b.title=b.ariaLabel="معاينة الصفحة "+(i+1);b.append(preview,number);
      b.onclick=()=>this.previewShot(src,i+1);
      remove.type="button";remove.title=remove.ariaLabel="حذف الصفحة "+(i+1);
      remove.onclick = () => {
        URL.revokeObjectURL(src);
        this.sources.delete(src);
        this.shots.splice(i, 1);
        this.showShots();
      };
      tile.append(b,remove);list.append(tile);
    });
    $("signedFinish").disabled = this.capturing!=null||!this.shots.length;
    $("signedDevice").disabled = this.capturing!=null;
  },
  previewShot(src,pageNumber) {
    if(!this.shotReview){
      const dialog=this.shotReview=document.createElement("dialog");
      dialog.className="scan-review capture-studio";dialog.dir="rtl";
      dialog.setAttribute("aria-labelledby","scanReviewTitle");
      dialog.innerHTML='<header><h2 id="scanReviewTitle"></h2><button type="button" data-back>رجوع</button></header>'+
        '<div class="scan-review-area" dir="ltr"><img alt="الصفحة الملتقطة"></div>'+
        '<footer><button type="button" data-bounds>تعديل الحدود</button><button type="button" data-plus aria-label="تكبير الصفحة">+</button><button type="button" data-fit>ملاءمة</button><button type="button" data-minus aria-label="تصغير الصفحة">−</button></footer>';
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
      dialog.addEventListener("close",()=>{if(!dialog.open)image.removeAttribute("src");});
    }
    const dialog=this.shotReview;
    dialog.querySelector("h2").textContent="معاينة الصفحة "+pageNumber;
    dialog.querySelector("img").src=src;
    dialog.querySelector("[data-bounds]").onclick=()=>this.editBounds(src);
    if(!dialog.open)dialog.showModal();
    dialog.querySelector("[data-fit]").click();
  },
  async open(entry) {
    if(this.uploading||$("signedDialog").open||this.choosingSigned)return;
    this.signedAttempt=null;
    this.appendSigned=false;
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
    this.shots = [];
    this.showShots();
    $("signedFolder").hidden=Cloud.enabled||typeof showDirectoryPicker!=="function";
    $("signedStatus").hidden=Cloud.enabled||!this.folder;
    $("signedStatus").textContent=this.folder?"مجلد الحفظ: "+this.folder.name:"";
    $("signedDialog").showModal();
    this.camera.start();
  },
  async attach(files) {
    if(this.uploading||!files.length)return;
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
      for (const file of files) {
        if (typeof file !== "string" && file.size > 50000000)
          throw Error("ملف السكان كبير جداً");
        const type = typeof file === "string" ? "image/jpeg" : file.type||(/\.pdf$/i.test(file.name)?"application/pdf":"");
        if (type === "application/pdf") {
          if(files.length===1&&Cloud.enabled&&file.size>15000000)throw Error("حجم النسخة يتجاوز ١٥ ميغابايت.");
          const bytes=await file.arrayBuffer();
          const source = await PDFLib.PDFDocument.load(bytes);
          if(!source.getPageCount())throw Error("ملف PDF فارغ.");
          if(files.length===1){original=new Blob([bytes],{type});break;}
          for (const p of await pdf.copyPages(source, source.getPageIndices()))
            pdf.addPage(p);
        } else if (/^image\/(png|jpeg)$/.test(type)) {
          const bytes=typeof file==="string"?await (await fetch(file)).arrayBuffer():await this.imageBytes(file);
          const im=await pdf.embedJpg(bytes);
          const p = pdf.addPage(PDFLib.PageSizes.A4),
            size = im.scaleToFit(p.getWidth(), p.getHeight());
          p.drawImage(im, {
            x: (p.getWidth() - size.width) / 2,
            y: (p.getHeight() - size.height) / 2,
            ...size,
          });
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
      this.camera.shutter.disabled=dialog.dataset.cameraState!=="live"||this.camera.frame.hasAttribute("data-captured");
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
