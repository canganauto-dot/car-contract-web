if(window.top===window){
  const applyScale=()=>{try{const value=JSON.parse(localStorage.getItem("contract-ui-v1"));
    if(value?.version===3&&Number.isFinite(value.scale))document.querySelector("main").style.zoom=Math.max(80,Math.min(130,value.scale))/100;
  }catch{}};
  applyScale();window.addEventListener("storage",e=>{if(e.key==="contract-ui-v1")applyScale();});
}
const get = (s) => document.querySelector(s),
  video = get("video"),
  out = get("output"),
  canvas = document.createElement("canvas"),
  ctx = canvas.getContext("2d", { willReadFrequently: true });
let stream,
  timer,
  generation = 0,
  promptInstall;
let paused=false,choosingImage=false;
const validId=/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
let staffReader=false;
try{staffReader=!!window.frameElement?.closest("dialog.reader-window");}catch{}
let decoder;
function loadDecoder(){
  if(!decoder)decoder=new Promise((resolve,reject)=>{
    const script=document.createElement("script");script.src="decoder.js";script.onload=resolve;
    script.onerror=()=>{decoder=null;script.remove();reject(Error("تعذّر تحميل القارئ."));};
    document.head.append(script);
  });
  return decoder;
}
function showIssuer(brand){
  const box=get("#issuer");box.replaceChildren();box.hidden=true;
  if(!brand?.name)return;
  box.hidden=false;
  const logo=brand.logo??(Object.hasOwn(defaultBrandLogos,brand.code)?defaultBrandLogos[brand.code]:"");
  const image=document.createElement("img");
  if(/^assets\/media\/[a-f0-9]{64}\.(?:png|jpe?g|webp|gif)$/.test(logo))image.src="../"+logo;
  else if(/^data:image\/(?:png|jpeg|webp|gif);base64,/.test(logo))image.src=logo;
  else{box.textContent=brand.name;return;}
  image.alt=brand.name;image.onerror=()=>{if(image.parentNode===box)box.textContent=brand.name;};
  box.append(image);
}
function verifyInside(id){
  const request=crypto.randomUUID();
  return new Promise((resolve,reject)=>{
    const finish=()=>{clearTimeout(timer);window.removeEventListener("message",receive);};
    const receive=event=>{
      if(event.origin!==location.origin||event.source!==parent||event.data?.type!=="document-code-result"||
        event.data.request!==request||event.data.id!==id)return;
      finish();resolve({ok:event.data.status===200,status:event.data.status,json:async()=>event.data.info});
    };
    const timer=setTimeout(()=>{finish();reject(Error("timeout"));},20000);
    window.addEventListener("message",receive);
    parent.postMessage({type:"verify-document-code",request,id},location.origin);
  });
}
let verification=0;
async function showResult(id){
  const request=++verification;
  showIssuer(null);
  stop();
  const result=get("#result"),verdict=get("#verdict"),details=get("#details"),retry=get("#retry");
  get("#scan").hidden=true;result.hidden=false;result.dataset.state="loading";
  details.replaceChildren();details.hidden=true;retry.hidden=true;verdict.textContent="جارٍ التحقق…";
  if(!validId.test(id)){verdict.textContent="رمز غير صالح";return;}
  try{
    const response=staffReader?await verifyInside(id):await fetch(get('meta[name="contract-cloud"]').content,{method:"POST",credentials:"omit",cache:"no-store",
      headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"qr_verify",id}),signal:AbortSignal.timeout(20000)});
    if(request!==verification)return;
    if(response.status===404){verdict.textContent="الرمز غير موجود";retry.hidden=false;return;}
    if(!response.ok)throw Error();
    const info=await response.json();
    if(info?.locked){verdict.textContent="رمز مقفل · افتح ماسح الباركود داخل التطبيق";return;}
    if(typeof info?.approved!=="boolean")throw Error();
    if(request!==verification)return;
    showIssuer(info.brand);
    result.dataset.state=info.approved?"approved":"rejected";verdict.textContent=info.approved?"معتمد":"مرفوض";
    if(!info.approved)return;
    for(const field of info.fields||[]){
      const row=document.createElement("div"),label=document.createElement("dt"),value=document.createElement("dd");
      label.textContent=field.label;value.textContent=String(field.value??"").trim()||"فارغ";value.dir="auto";
      row.append(label,value);details.append(row);
    }
    details.hidden=!details.childElementCount;
  }catch{if(request!==verification)return;showIssuer(null);result.dataset.state="error";verdict.textContent="تعذّر الاتصال بخدمة التحقق";retry.hidden=false;}
}
const scanId=()=>new URLSearchParams(location.search).get("id");
get("#retry").onclick=()=>showResult(scanId());
if(scanId()!==null){
  // A link on a printed sheet opens only its public verification result.
  get("#result nav a").hidden=!staffReader;
  showResult(scanId());
}
window.addEventListener("pageshow",e=>{
  if(e.persisted&&scanId()!==null)showResult(scanId());
});
function stop() {
  generation++;
  clearTimeout(timer);
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  video.srcObject = null;
  video.hidden = true;
  get("#camera").title=get("#camera").ariaLabel="تشغيل الكاميرا";
}
function decode(image, w, h, maxSize = 2048) {
  if (!w || !h) return false;
  const scale = Math.min(1, maxSize / Math.max(w, h));
  const width = Math.max(1,Math.round(w * scale)),
    height = Math.max(1,Math.round(h * scale));
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  const frame = ctx.getImageData(0, 0, canvas.width, canvas.height),
    qr = jsQR(frame.data, frame.width, frame.height);
  if (!qr) return false;
  let id = qr.data;
  try {
    const u = new URL(id);
    id = u.searchParams.get("id") || u.searchParams.get("verify");
  } catch {}
  if (!validId.test(id)) {
    out.textContent = "الرمز المقروء لا يخص مستنداً.";
    return false;
  }
  history.replaceState(null,"","?id="+encodeURIComponent(id));
  showResult(id);
  return true;
}
async function startCamera(){
  if(scanId()!==null)return;
  paused=false;stop();const ticket=generation;
  out.textContent="جارٍ فتح الكاميرا…";
  try{
    const cam = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" } },
      audio: false,
    });
    if (ticket !== generation) {
      cam.getTracks().forEach((t) => t.stop());
      return;
    }
    stream = cam;
    video.srcObject = cam;
    video.hidden = false;
    await Promise.all([video.play(),loadDecoder()]);
    if (ticket !== generation) return;
    get("#camera").title=get("#camera").ariaLabel="إيقاف الكاميرا";
    out.textContent = "وجّه الكاميرا نحو الرمز.";
    function scan() {
      if (ticket !== generation) return;
      try {
        if (!decode(video, video.videoWidth, video.videoHeight, 1280))
          timer = setTimeout(scan, 230);
      } catch {
        stop();
        out.textContent =
          "تعذّرت قراءة صورة الكاميرا. اختر صورة أو أعد تشغيل الكاميرا.";
      }
    }
    scan();
  } catch {
    if (ticket !== generation) return;
    stop();
    out.textContent = "تعذّر بدء المسح. تحقّق من إذن الكاميرا أو اختر صورة من الجهاز.";
  }
}
get("#camera").onclick=()=>{
  if(!stream)return startCamera();
  paused=true;stop();out.textContent="توقفت الكاميرا.";
};
const imageInput=get("#qrImage");
get("#pickImage").onclick=()=>{choosingImage=true;stop();imageInput.click();};
imageInput.oncancel=()=>{choosingImage=false;if(!paused&&!stream&&!document.hidden)startCamera();};
imageInput.onchange=async()=>{
  const file=imageInput.files[0];imageInput.value="";choosingImage=false;
  if(!file)return;
  paused=true;stop();const ticket=generation;
  const url=URL.createObjectURL(file),image=new Image();
  out.textContent="جارٍ قراءة الصورة…";
  try{
    image.src=url;await Promise.all([loadDecoder(),image.decode()]);
    if(ticket!==generation)return;
    const w=image.naturalWidth,h=image.naturalHeight;
    if(decode(image,w,h,1600))return;
    if(Math.max(w,h)>1600&&decode(image,w,h,3000))return;
    out.textContent="لم نعثر على رمز مستند واضح. اختر صورة أقرب أو شغّل الكاميرا.";
  }catch{
    if(ticket===generation)out.textContent="تعذّرت قراءة الصورة. جرّب صورة أخرى أو شغّل الكاميرا.";
  }finally{URL.revokeObjectURL(url);}
};
addEventListener("pagehide", stop);
document.addEventListener("visibilitychange",()=>{
  if(document.hidden)stop();
  else if(!paused&&!choosingImage&&scanId()===null)startCamera();
});
if(scanId()===null&&!document.hidden)startCamera();
addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  promptInstall = e;
});
get("#install").onclick = async () => {
  if (promptInstall) {
    const request = promptInstall;
    promptInstall = null;
    await request.prompt();
    return;
  }
  if (!/Windows/i.test(navigator.userAgent)) {
    out.textContent =
      "من قائمة المتصفح اختر «إنشاء اختصار» أو «إضافة إلى الشاشة الرئيسية».";
    return;
  }
  const link = document.createElement("a");
  const url = URL.createObjectURL(
    new Blob(
      [
        "[InternetShortcut]\r\nURL=" +
          new URL("index.html", location.href).href +
          "\r\n",
      ],
      {
        type: "application/octet-stream",
      },
    ),
  );
  link.href = url;
  link.download = "قارئ المستندات.url";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  out.textContent = "احفظ ملف الاختصار على سطح المكتب.";
};
if(staffReader||scanId()===null)navigator.serviceWorker?.register("../sw.js").catch(() => {});

// Only the staff workspace opens the reader as its own dialog.
if(staffReader){
  const back=document.createElement("button");back.type="button";back.textContent="رجوع";
  back.setAttribute("aria-label","العودة للعقود");get("header").append(back);
  back.onclick=()=>{stop();window.parent.postMessage({type:"close-document-reader"},location.origin);};
}
