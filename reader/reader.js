// The workspace and the printed public URL use the same camera and result view.
const ContractReader = (() => {
  const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
  const noteKeys = ["cashTransferNote","transferNote","notes","note"];
  let decoder;

  function loadDecoder(base) {
    if (window.jsQR) return Promise.resolve(window.jsQR);
    if (!decoder) decoder = new Promise((resolve,reject) => {
      const script = document.createElement("script");
      script.src = new URL("reader/decoder.js",base);
      script.onload = () => resolve(window.jsQR);
      script.onerror = () => { script.remove(); decoder = null; reject(Error("تعذّر تحميل قارئ الصور.")); };
      document.head.append(script);
    });
    return decoder;
  }

  function documentId(text) {
    if (uuid.test(text)) return text;
    try {
      const params = new URL(text).searchParams;
      const id = params.get("id") || params.get("verify");
      return uuid.test(id) ? id : null;
    } catch { return null; }
  }

  function details(list,info) {
    const fields = new Map();
    for (const f of [...(info.fields || []), ...(info.staffFields || [])]) {
      if (!f?.key) continue;
      const old=fields.get(f.key);
      if (!old) fields.set(f.key,f);
      else if (!String(old.value??"").trim() && String(f.value??"").trim()) fields.set(f.key,{...old,value:f.value});
    }
    function row(key,title,empty="-") {
      const field = fields.get(key);
      fields.delete(key);
      const group = document.createElement("div"), label = document.createElement("dt"), value = document.createElement("dd");
      group.dataset.field = key;
      label.textContent = title || field?.label || key;
      value.textContent = String(field?.value ?? "").trim() || empty;
      value.dir = key==="vin" || key==="number" ? "ltr" : "auto";
      if(key==="plate"&&/^\P{L}*\p{Script=Arabic}\P{L}*$/u.test(value.textContent)){
        value.dir="ltr";
        value.style.unicodeBidi="isolate-override";
      }
      group.append(label,value);
      list.append(group);
    }
    row("number","العدد");
    const buyer=fields.get("buyer");
    row("buyer",buyer?.label || "المشتري",buyer?"فارغ":"-");
    if (fields.has("externalBuyer")) row("externalBuyer",null,"فارغ");
    if(fields.has("car"))row("car","المركبة");
    row("plate","رقم اللوحة");
    row("vin","الشاصي");
    const notes = new Set(noteKeys.map(key=>String(fields.get(key)?.value??"").trim()).filter(Boolean));
    noteKeys.forEach(key=>fields.delete(key));
    for (const key of [...fields.keys()]) if (key!=="organizer") row(key);
    fields.set("note",{value:[...notes].join("\n")});
    row("note","الملاحظة");
    row("organizer","المنظّم");
  }

  function mount(root,{base,verify,brandLogo,initialId=null,onCode,onReset}) {
    root.classList.add("qr-view");
    root.dir="rtl";
    root.innerHTML = `<section class="qr-camera" aria-label="مسح الباركود">
      <video muted playsinline aria-label="عرض الكاميرا"></video>
      <output role="status" hidden></output>
      <button type="button" class="qr-pick" title="قراءة صورة من الجهاز" aria-label="قراءة صورة من الجهاز">
        <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.4"/><path d="m3 17 4.5-4.5 3.5 3.5 5-6 5 6"/></svg>
      </button><input id="qrImage" type="file" accept="image/*" hidden>
    </section><section id="result" class="qr-result" hidden aria-live="polite">
      <div class="qr-result-content"><div id="issuer" hidden></div><h2 id="verdict"></h2>
      <dl id="details" hidden></dl><nav><button type="button" data-retry hidden>إعادة التحقق</button>
      <button type="button" data-next hidden>مسح مستند آخر</button></nav></div></section>`;
    const find = selector=>root.querySelector(selector), camera=find(".qr-camera"), video=find("video"), status=find("output"),
      fileInput=find("input"), pick=find(".qr-pick"), result=find("#result"), issuer=find("#issuer"), verdict=find("#verdict"),
      list=find("#details"), retry=find("[data-retry]"), next=find("[data-next]");
    const canvas=document.createElement("canvas"), context=canvas.getContext("2d",{willReadFrequently:true});
    const life=new AbortController(), options={signal:life.signal};
    let sequence=0, stream=null, timer, checking, id=initialId, scanId=null, choosing=false;
    function message(text="") { status.textContent=text; status.hidden=!text; }
    function stop() {
      sequence++;
      clearTimeout(timer);
      stream?.getTracks().forEach(track=>track.stop());
      stream=null;video.srcObject=null;delete video.dataset.playing;
    }
    function showBrand(brand) {
      issuer.replaceChildren();issuer.hidden=!brand?.name;
      if (issuer.hidden) return;
      const src=brand.logo ?? brandLogo?.(brand.code) ?? "";
      const local=/^assets\/media\/[a-f0-9]{64}\.(?:png|jpe?g|webp|gif)$/.test(src);
      const title=brand.printedName || brand.name;
      if (!local && !/^data:image\/(?:png|jpeg|webp|gif);base64,/.test(src)) { issuer.textContent=title;return; }
      const img=new Image();img.alt=brand.name;
      img.onerror=()=>{if(issuer.contains(img))issuer.textContent=title;};
      img.src=local?new URL(src,base):src;issuer.append(img);
      if(brand.printedName)issuer.append(title);
    }
    async function check(code) {
      id=code;stop();checking?.abort();checking=new AbortController();
      const request=checking;
      camera.hidden=true;result.hidden=false;showBrand(null);list.replaceChildren();list.hidden=true;
      result.dataset.state="loading";verdict.textContent="جارٍ التحقق…";next.hidden=initialId!==null;retry.hidden=true;
      if (!uuid.test(id)) {result.dataset.state="error";verdict.textContent="رمز غير صالح";return;}
      try {
        // Retries and page restores repeat the same scan, even after a lost reply.
        scanId??=crypto.randomUUID?.();
        const info=await verify(code,request.signal,scanId);
        if(request.signal.aborted)return;
        if(info?.locked){result.dataset.state="locked";verdict.textContent="رمز مقفل · افتح ماسح الباركود داخل التطبيق";return;}
        if(typeof info?.approved!=="boolean")throw Error();
        showBrand(info.brand);result.dataset.state=info.approved?"approved":"rejected";verdict.textContent=info.approved?"معتمد":"مرفوض";
        if(info.approved){details(list,info);list.hidden=false;}
      } catch(error){
        if(request.signal.aborted)return;
        result.dataset.state="error";retry.hidden=false;
        verdict.textContent=error?.status===429?"طلبات تحقق كثيرة. انتظر دقيقة قبل إعادة المحاولة.":error?.dailyLimit?"تعذّر التحقق لبلوغ حدّ الاستخدام اليومي. يتجدد الساعة ٣ فجراً بتوقيت بغداد.":error?.status===409?"تغيّر المستند أثناء المسح. أعد التحقق.":error?.status===404?"الرمز غير موجود":error?.status===403?"لا تملك صلاحية قراءة هذا الرمز":"تعذّر الاتصال بخدمة التحقق";
      }
    }
    function decode(source,x,y,w,h,limit,read) {
      if(!w||!h)return false;
      const scale=Math.min(1,limit/Math.max(w,h));
      const width=Math.max(1,Math.round(w*scale)),height=Math.max(1,Math.round(h*scale));
      if(canvas.width!==width)canvas.width=width;
      if(canvas.height!==height)canvas.height=height;
      context.drawImage(source,x,y,w,h,0,0,width,height);
      const pixels=context.getImageData(0,0,width,height), code=read(pixels.data,width,height);
      if(!code)return false;
      const value=documentId(code.data);
      if(!value){message("هذا الباركود لا يخص مستنداً.");return false;}
      onCode?.(value);check(value);return true;
    }
    async function start(warning="") {
      if(id!==null||document.hidden||life.signal.aborted)return;
      stop();const ticket=sequence;
      message(warning);camera.hidden=false;result.hidden=true;
      try {
        const cam=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:"environment"}}});
        if(ticket!==sequence){cam.getTracks().forEach(track=>track.stop());return;}
        stream=cam;video.srcObject=cam;
        const [,read]=await Promise.all([video.play(),loadDecoder(base)]);
        if(ticket!==sequence)return;
        function scan() {
          if(ticket!==sequence)return;
          try {
            // Decode exactly the crop visible through object-fit:cover.
            const w=video.videoWidth,h=video.videoHeight,ratio=video.clientWidth/video.clientHeight;
            if(!choosing&&w&&h&&ratio>0&&Number.isFinite(ratio)){
              const sw=Math.min(w,h*ratio),sh=Math.min(h,w/ratio);
              if(decode(video,(w-sw)/2,(h-sh)/2,sw,sh,1280,read))return;
            }
            timer=setTimeout(scan,230);
          }catch{stop();message("تعذّرت قراءة الكاميرا. اختر صورة من الجهاز.");}
        }
        scan();
      } catch(error) {
        if(ticket!==sequence)return;
        stop();message(warning || (error?.name==="NotAllowedError"?"اسمح باستخدام الكاميرا أو اختر صورة من الجهاز.":"تعذّر فتح الكاميرا. اختر صورة من الجهاز."));
      }
    }
    video.addEventListener("playing",()=>{if(stream)video.dataset.playing="";},options);
    pick.onclick=()=>{choosing=true;stop();fileInput.click();};
    fileInput.oncancel=()=>{choosing=false;if(!stream)start();};
    fileInput.onchange=async()=>{
      const file=fileInput.files[0];fileInput.value="";
      if(!file){choosing=false;if(!stream)start();return;}
      stop();const ticket=sequence,url=URL.createObjectURL(file),img=new Image();let warning;
      message("جارٍ قراءة الصورة…");
      try{
        img.src=url;const [read]=await Promise.all([loadDecoder(base),img.decode()]);
        if(ticket!==sequence)return;
        const w=img.naturalWidth,h=img.naturalHeight;
        if(decode(img,0,0,w,h,1600,read)||Math.max(w,h)>1600&&decode(img,0,0,w,h,3000,read))return;
        warning="لم نعثر على باركود مستند واضح في الصورة.";
      }catch{warning="تعذّرت قراءة الصورة. اختر صورة أخرى.";}
      finally{URL.revokeObjectURL(url);choosing=false;}
      if(ticket===sequence)start(warning);
    };
    next.onclick=()=>{checking?.abort();id=null;scanId=null;onReset?.();start();};
    retry.onclick=()=>check(id);
    document.addEventListener("visibilitychange",()=>{
      if(document.hidden){if(!choosing)stop();}
      else if(!choosing&&id===null)start();
    },options);
    window.addEventListener("pagehide",()=>{stop();checking?.abort();},options);
    window.addEventListener("pageshow",e=>{if(e.persisted){if(id!==null)check(id);else if(!stream)start();}},options);
    if(id===null)start();else check(id);
    return ()=>{life.abort();checking?.abort();stop();canvas.width=canvas.height=0;};
  }
  return {mount,details};
})();
