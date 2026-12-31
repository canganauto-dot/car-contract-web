// Each dialog owns its stream. A late permission or lens-switch response cannot
// replace a newer session, even if the same dialog has already reopened.
class CaptureView {
  constructor(dialog, constraints, ratio=1) {
    this.dialog = dialog;
    this.constraints = constraints;
    this.frame = dialog.querySelector(".capture-frame");
    this.setRatio(ratio);
    const portrait=dialog.id==="cameraDialog";
    this.fullFrame=!portrait;
    this.frame.insertAdjacentHTML("beforeend",`
      <div class="capture-grid" aria-hidden="true"></div><div class="capture-guides" aria-hidden="true"></div>
      <div class="capture-message"><span role="status"></span><button type="button" data-camera-retry hidden>إعادة المحاولة</button></div>`);
    this.frame.insertAdjacentHTML("afterend",`<div class="capture-rail">
      <span class="capture-ratio" dir="ltr" aria-label="${portrait?"إطار مربع":"ورقة A4 عمودية"}">${portrait?"1:1":"A4"}</span>
      ${portrait?"":'<button type="button" class="capture-tool" data-camera-wide hidden></button>'}
      <button type="button" class="capture-tool" data-camera-grid aria-label="شبكة المحاذاة" title="شبكة المحاذاة" aria-pressed="false">${Archive.icon("grid")}</button>
      <button type="button" class="capture-tool" data-camera-switch aria-label="تبديل الكاميرا" title="تبديل الكاميرا" hidden>${Archive.icon("switchCamera")}</button></div>`);
    this.video = this.frame.querySelector("video");
    if(this.fullFrame){
      const fit=()=>{
        if(this.video.videoWidth&&this.video.videoHeight)
          this.frame.style.setProperty("--sensor-ratio",this.video.videoWidth/this.video.videoHeight);
      };
      this.video.addEventListener("resize",fit);
      this.fitSensor=fit;
      this.wide=dialog.querySelector("[data-camera-wide]");
      this.wide.onclick=()=>this.switchField();
    }
    // Portrait framing is independent of the signed-page lens controls.
    if(portrait){
      const slider=this.zoomControl=dialog.querySelector("#cameraZoom");
      slider.oninput=()=>this.setPortraitZoom(slider.valueAsNumber);
      this.frame.onwheel=e=>{
        if(dialog.dataset.cameraState!=="live"||!e.deltaY)return;
        e.preventDefault();
        this.setPortraitZoom(slider.valueAsNumber-Math.sign(e.deltaY)*Number(slider.step));
      };
    }
    this.status = this.frame.querySelector('[role="status"]');
    this.shutter = dialog.querySelector(".capture-shutter");
    this.retry = dialog.querySelector("[data-camera-retry]");
    this.lens = dialog.querySelector("[data-camera-switch]");
    const grid = dialog.querySelector("[data-camera-grid]");
    grid.onclick = () => grid.setAttribute("aria-pressed",String(this.frame.classList.toggle("with-grid")));
    this.retry.onclick = () => this.start();
    this.lens.onclick = () => {
      if(this.shutter.disabled||this.switching)return;
      const active = this.stream?.getVideoTracks()[0]?.getSettings().deviceId;
      const index = this.devices.findIndex(device => device.deviceId === active);
      this.start(this.devices[(Math.max(0,index)+1) % this.devices.length]?.deviceId,active);
    };
    dialog.addEventListener("keydown", e => {
      if(!["Enter"," "].includes(e.key) || e.target.closest("input,select,textarea") ||
          (e.target.closest("button") && e.target.closest("button") !== this.shutter))return;
      if(this.dialog.dataset.cameraState!=="live" || this.shutter.disabled)return;
      e.preventDefault();
      if(!e.repeat)this.shutter.click();
    });
    dialog.addEventListener("close", () => { if(!dialog.open)this.stop(); });
    window.addEventListener("pagehide", () => {this.stop();if(dialog.open)dialog.close();});
  }
  setRatio(ratio) {
    this.ratio=ratio;
    this.frame.style.setProperty("--capture-ratio",ratio);
  }
  get zoom() {
    return this.zoomControl ? this.zoomControl.valueAsNumber/100 : 1;
  }
  // Device numbers are not focal lengths. Offer a named pair only when the
  // rear lenses can be identified, or the active track exposes a range below 1×.
  fieldOptions(track){
    if(!this.wide||!track)return;
    this.wide.hidden=true;
    this.field=null;
    const settings=track.getSettings?.()||{};
    const active=this.devices.find(d=>d.deviceId===settings.deviceId)||
      this.devices.find(d=>track.label&&d.label===track.label);
    const front=/front|user|facetime|أمامي|امامي/i;
    if(settings.facingMode==="user"||front.test(active?.label))return;
    const ultra=/ultra[\s-]*wide|0[.,][456]\s*[x×]|فائقة?\s*(?:الاتساع|العرض)|واسعة?\s*جد/i;
    const rear=this.devices.filter(d=>!front.test(d.label)&&!/telephoto|macro|depth|infrared/i.test(d.label));
    const wide=rear.find(d=>ultra.test(d.label));
    const regular=rear.filter(d=>!ultra.test(d.label)&&/back|rear|environment|خلفي/i.test(d.label));
    const normal=regular.find(d=>/wide[ -]*angle|main|\b1\s*[x×]|رئيسية/i.test(d.label))||regular[0];
    if(normal&&wide&&(regular.includes(active)||active===wide)){
      // A virtual dual/triple camera can be the initially selected back camera.
      // Switch back to its normal lens, not to a front or telephoto camera.
      this.field={deviceId:active===wide?normal.deviceId:wide.deviceId,previous:active.deviceId,wide:active===wide};
      if(this.devices.length===2)this.lens.hidden=true;
    }else if(track.applyConstraints&&typeof settings.zoom==="number"){
      let zoom;
      try{zoom=track.getCapabilities?.().zoom;}catch{}
      if(zoom?.min>0&&zoom.min<1&&zoom.max>=1)
        this.field={zoom:settings.zoom<1?1:zoom.min,wide:settings.zoom<1};
    }
    if(!this.field)return;
    this.wide.textContent=this.field.wide?"عادية":"واسعة";
    this.wide.ariaLabel=this.wide.title=this.field.wide?"التبديل إلى العدسة العادية":"التبديل إلى العدسة الواسعة";
    this.wide.hidden=false;
  }
  async switchField(){
    const track=this.stream?.getVideoTracks()[0],field=this.field,session=this.session;
    if(!track||!field||this.shutter.disabled||this.switching)return;
    if(field.deviceId)return this.start(field.deviceId,field.previous);
    this.switching=true;
    this.shutter.disabled=this.wide.disabled=this.lens.disabled=true;
    try{
      await this.setLensZoom(track,field.zoom);
      if(session!==this.session)return;
      if(Math.abs(track.getSettings().zoom-field.zoom)>.02)throw Error();
      this.fieldOptions(track);
    }catch{
      if(session===this.session)this.wide.hidden=true;
    }finally{
      if(session===this.session){
        this.switching=false;
        this.shutter.disabled=this.wide.disabled=this.lens.disabled=this.dialog.getAttribute("aria-busy")==="true";
      }
    }
  }
  async setLensZoom(track,zoom){
    const {advanced,...base}=track.getConstraints?.()||{};
    await track.applyConstraints({...base,advanced:[{zoom}]});
  }
  setPortraitZoom(percent) {
    const slider=this.zoomControl;
    if(!slider)return;
    slider.value=percent??slider.defaultValue;
    this.video.style.transform="scale("+this.zoom+")";
    this.dialog.querySelector("#cameraZoomValue").textContent=slider.value+"%";
  }
  stop() {
    this.session = null;
    this.feedbackId = null;
    this.switching=false;
    this.field=null;
    if(this.wide){this.wide.hidden=true;this.wide.disabled=this.lens.disabled=false;}
    this.stream?.getTracks().forEach(track => track.stop());
    this.stream = null;
    this.video.srcObject = null;
    this.shutter.disabled = true;
    this.retry.hidden = this.lens.hidden = true;
    this.status.textContent = "";
    delete this.frame.dataset.captured;
    delete this.dialog.dataset.cameraState;
  }
  async start(deviceId,previousDevice) {
    this.stop();
    const session = this.session = Symbol();
    const current = () => this.session === session && this.dialog.open;
    this.dialog.dataset.cameraState = "loading";
    this.status.textContent = "جارٍ فتح الكاميرا…";
    try {
      // Prefer the lens's native frame before any user-selected zoom.
      const video = {resizeMode:{ideal:"none"},...this.constraints};
      if(deviceId){delete video.facingMode;video.deviceId={exact:deviceId};}
      const stream = await navigator.mediaDevices.getUserMedia({video,audio:false});
      if(!current()){stream.getTracks().forEach(track => track.stop());return;}
      this.stream = this.video.srcObject = stream;
      await this.video.play();
      // Some mobile cameras report a 2×2 placeholder before their first usable frame.
      const deadline=performance.now()+6000;
      while(current()&&!this.hasFrame()){
        if(performance.now()>=deadline){this.fail("تعذّر الحصول على صورة واضحة. أعد تشغيل الكاميرا.");return;}
        await new Promise(resolve=>setTimeout(resolve,80));
      }
      if(!current())return;
      const track=stream.getVideoTracks()[0];
      track?.addEventListener("ended",()=>{if(current())this.fail("انقطع اتصال الكاميرا.");},{once:true});
      // Some phones reopen the lens with its previous hardware zoom. Reset
      // the normal view on open without requesting extra camera access.
      const zoom=track?.getSettings?.()?.zoom;
      if(this.fullFrame && zoom>0 && zoom!==1 && track.applyConstraints){
        try{
          await this.setLensZoom(track,1);
        }catch{/* A fixed lens can still capture the unscaled A4 frame. */}
        if(!current())return;
      }
      if(this.configureLens){
        await this.configureLens(track);
        if(!current())return;
      }
      this.fitSensor?.();
      this.dialog.dataset.cameraState = "live";
      this.status.textContent = "";
      this.shutter.disabled = this.dialog.getAttribute("aria-busy")==="true";
      this.shutter.focus({preventScroll:true});
      const devices = await navigator.mediaDevices.enumerateDevices?.().catch(()=>[]) || [];
      if(!current())return;
      this.devices = devices.filter(item => item.kind==="videoinput" && item.deviceId);
      this.lens.hidden = this.devices.length < 2;
      this.fieldOptions(track);
    } catch(error) {
      if(current()&&previousDevice&&deviceId!==previousDevice)return this.start(previousDevice);
      if(current()&&this.dialog.id==="formPhotoCamera")this.fail(error.name==="NotAllowedError"?"اسمح باستخدام الكاميرا أو اختر صورة من جهازك.":"تعذّر فتح الكاميرا. أعد المحاولة أو اختر صورة من جهازك.");
      else if(current())this.fail(error.name==="NotAllowedError" ? "اسمح باستخدام الكاميرا أو حمّل الملف من جهازك." : "تعذّر تشغيل الكاميرا. يمكنك التحميل من جهازك.");
    }
  }
  fail(message) {
    this.stop();
    this.dialog.dataset.cameraState = "error";
    this.status.textContent = message;
    this.retry.hidden = false;
  }
  hasFrame() {
    return this.video.videoWidth>=160 && this.video.videoHeight>=120 && this.video.readyState>=2;
  }
  capture(maxWidth,maxHeight) {
    if(this.dialog.dataset.cameraState!=="live" || this.shutter.disabled || this.switching || !this.hasFrame())return null;
    const {videoWidth:w,videoHeight:h}=this.video;
    const {ratio,zoom}=this;
    // Keep the entire sensor at 1×. Never enlarge a digital crop to invent detail.
    const width=this.fullFrame?w:Math.min(w,h*ratio),height=this.fullFrame?h:width/ratio;
    const scale=Math.min(this.fullFrame?1/zoom:1,maxWidth/width,maxHeight/height,Math.sqrt(10000000/(width*height)));
    const canvas=document.createElement("canvas");
    canvas.width=Math.max(1,Math.round(width*scale));canvas.height=Math.max(1,Math.round(height*scale));
    canvas.getContext("2d",{alpha:false}).drawImage(this.video,(w-width/zoom)/2,(h-height/zoom)/2,width/zoom,height/zoom,0,0,canvas.width,canvas.height);
    return canvas;
  }
  async feedback(message) {
    const feedbackId=this.feedbackId=Symbol();
    this.shutter.disabled=true;
    this.frame.dataset.captured="";
    this.status.textContent=message;
    await new Promise(resolve=>setTimeout(resolve,340));
    if(feedbackId!==this.feedbackId || !this.dialog.open)return false;
    delete this.frame.dataset.captured;
    this.status.textContent="";
    this.shutter.disabled=this.dialog.dataset.cameraState!=="live" || this.dialog.getAttribute("aria-busy")==="true";
    return true;
  }
}

// Only signed pages use these controls. IDs, VINs and portraits retain their
// own framing rules. Hardware zoom already changes the pixels in the stream.
class SignedCamera extends CaptureView {
  constructor(dialog,constraints){
    super(dialog,constraints,210/297);
    this.slider=dialog.querySelector("#signedZoom");
    this.presets=[...dialog.querySelectorAll("[data-scale]")];
    this.readout=dialog.querySelector("#signedZoomValue");
    this.slider.oninput=()=>this.changeZoom(this.slider.valueAsNumber);
    for(const button of this.presets)button.onclick=()=>this.changeZoom(Number(button.dataset.scale));
    const distance=touches=>Math.hypot(touches[1].clientX-touches[0].clientX,touches[1].clientY-touches[0].clientY);
    this.frame.addEventListener("touchstart",e=>{
      this.pinch=e.touches.length===2?{start:distance(e.touches),value:this.slider.valueAsNumber}:null;
    },{passive:true});
    this.frame.addEventListener("touchmove",e=>{
      if(this.pinch?.start&&e.touches.length===2)
        this.changeZoom(this.pinch.value*distance(e.touches)/this.pinch.start);
    },{passive:true});
  }
  get zoom(){return this.crop||1;}
  stop(){
    super.stop();
    this.pinch=this.pendingZoom=this.range=null;
    this.crop=1;
    this.video.style.transform="";
  }
  async configureLens(track){
    this.slider.disabled=false;
    let capabilities;
    try{capabilities=track.getCapabilities?.();}catch{}
    const range=capabilities?.zoom;
    const adjustable=track.applyConstraints&&range?.min>0&&range.min<=1&&range.max>1&&typeof track.getSettings?.().zoom==="number";
    this.setZoomRange(adjustable?range:null,track);
    if(capabilities?.focusMode?.includes("continuous")&&track.applyConstraints){
      try{
        await track.applyConstraints({...track.getConstraints?.(),focusMode:{ideal:"continuous"}});
      }catch{/* Leave the camera's automatic focus settings intact. */}
    }
  }
  setZoomRange(range,track){
    this.range=range;
    this.slider.min=range?.min||1;
    this.slider.max=Math.min(3,range?.max||2);
    this.slider.step=range?.step||.05;
    this.presets[1].hidden=Number(this.slider.max)<2;
    this.showZoom(range?track.getSettings().zoom:1);
  }
  showZoom(value){
    this.slider.value=value;
    this.readout.textContent=Number(value.toFixed(2))+"×";
    this.slider.setAttribute("aria-valuetext",this.readout.textContent);
    for(const button of this.presets)button.classList.toggle("current",Math.abs(value-Number(button.dataset.scale))<.005);
  }
  async switchField(){
    if(this.switching||this.shutter.disabled||!this.session)return;
    const session=this.session;
    if(this.field?.deviceId)return super.switchField();
    this.slider.disabled=true;
    try{
      await super.switchField();
      if(session!==this.session)return;
      this.crop=1;
      this.video.style.transform="";
      this.showZoom(this.range?this.stream.getVideoTracks()[0].getSettings().zoom:1);
    }finally{
      if(session===this.session)this.slider.disabled=this.dialog.getAttribute("aria-busy")==="true";
    }
  }
  async changeZoom(value){
    if(this.slider.disabled||!this.session||this.dialog.dataset.cameraState!=="live")return;
    value=Math.max(Number(this.slider.min),Math.min(Number(this.slider.max),value));
    this.slider.value=value;
    const target=this.slider.valueAsNumber;
    this.showZoom(target);
    if(!this.range){
      this.crop=target;
      this.video.style.transform="scale("+target+")";
      return;
    }
    // Serialize camera requests and coalesce intermediate pinch positions.
    this.pendingZoom=target;
    if(this.switching)return;
    const session=this.session,track=this.stream.getVideoTracks()[0];
    this.switching=true;
    this.shutter.disabled=this.wide.disabled=this.lens.disabled=true;
    try{
      while(this.pendingZoom!=null){
        const next=this.pendingZoom;
        this.pendingZoom=null;
        try{await this.setLensZoom(track,next);}catch{/* Check the actual zoom below. */}
        if(session!==this.session)return;
        if(this.pendingZoom!==null)continue;
        const actual=track.getSettings().zoom;
        // A browser may silently ignore an advanced constraint. Only switch
        // to a digital crop when the lens stayed at its normal 1× setting.
        if(actual===1&&next>1.02){
          this.setZoomRange(null,track);
          return this.changeZoom(next);
        }
        this.showZoom(actual??1);
      }
      this.fieldOptions(track);
    }catch{
      if(session===this.session)this.showZoom(track.getSettings().zoom||1);
    }finally{
      if(session===this.session){
        this.switching=false;
        this.shutter.disabled=this.wide.disabled=this.lens.disabled=this.dialog.getAttribute("aria-busy")==="true";
      }
    }
  }
  async still(fallback,signal){
    const track=this.stream?.getVideoTracks()[0],zoom=this.zoom;
    if(!track||typeof ImageCapture!=="function")return fallback;
    let photo,timer;
    try{
      // A stalled still-photo driver must not lock the shutter indefinitely.
      const blob=await Promise.race([
        new ImageCapture(track).takePhoto(),
        new Promise(resolve=>{timer=setTimeout(resolve,3000);})
      ]);
      if(!blob||signal.aborted)return fallback;
      photo=await DocumentScan.decode(blob);
      const w=photo.naturalWidth,h=photo.naturalHeight;
      // A rotated or lower-resolution still must not replace the shutter frame.
      if(signal.aborted||(w>h)!==(fallback.width>fallback.height))return fallback;
      const ratio=fallback.width/fallback.height;
      const width=Math.min(w,h*ratio)/zoom,height=width/ratio;
      if(Math.round(width)<fallback.width||Math.round(height)<fallback.height)return fallback;
      const scale=Math.min(1,DocumentScan.captureSide/Math.max(width,height),Math.sqrt(10000000/(width*height)));
      const canvas=document.createElement("canvas");
      canvas.width=Math.round(width*scale);canvas.height=Math.round(height*scale);
      const ctx=canvas.getContext("2d",{alpha:false});
      ctx.imageSmoothingQuality="high";
      ctx.drawImage(photo,(w-width)/2,(h-height)/2,width,height,0,0,canvas.width,canvas.height);
      return canvas;
    }catch{
      // Some browsers expose ImageCapture but reject stills on a live track.
      return fallback;
    }finally{clearTimeout(timer);photo?.removeAttribute("src");}
  }
}
