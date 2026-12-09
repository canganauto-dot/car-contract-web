const WebResources = {
  image(path) {
    if (globalThis.contractPack && path.startsWith("assets/media/")) return contractPack[path] || path;
    return path;
  },
  url(path) {
    return globalThis.contractPack?.[path] || new URL(path,document.baseURI).href;
  },
  async pdf() {
    if (!this.pdfLoad) {
      this.pdfLoad = new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = this.url("assets/vendor/pdf-lib-1.17.1.min.js");
        script.onload = () => resolve(PDFLib);
        script.onerror = () => {
          script.remove();
          this.pdfLoad = null;
          reject(Diagnostics.failure(seed.offline?Error("ملف النسخة المحلية ينقصه مكوّن PDF. نزّل النسخة مجدداً."):Object.assign(Error(),{diagnostic:"network"}),"print"));
        };
        document.head.append(script);
      });
    }
    return this.pdfLoad;
  },
  styles() {
    const stylesheet = document.getElementById("documentStyles");
    if (!stylesheet) throw Error("تعذر تحميل تنسيق المستند.");
    const face = document.getElementById("contractFontStyles");
    const fontRules = Array.from(face.sheet.cssRules, rule => rule.cssText).join("\n");
    return fontRules + "\n" + stylesheet.textContent;
  },
  sheets:new Map(),
  stylesheet(id){
    let link=document.getElementById(id);
    if(link.tagName==="STYLE" || (link.sheet && link.media!=="print" && !link.hasAttribute("data-failed")))return;
    if(this.sheets.has(id))return this.sheets.get(id);
    const wait=new Promise((resolve,reject)=>{
      const onLoad=()=>{link.removeEventListener("error",onError);resolve();};
      const attach=()=>{link.addEventListener("load",onLoad,{once:true});link.addEventListener("error",onError,{once:true});};
      let retried=false;
      const onError=()=>{
        link.removeEventListener("load",onLoad);
        if(retried){link.dataset.failed="";reject(Object.assign(Error(),{diagnostic:"network"}));return;}
        retried=true;
        const old=link;link=old.cloneNode(false);delete link.dataset.failed;
        attach();old.replaceWith(link);
      };
      if(link.hasAttribute("data-failed"))onError();else attach();
    }).finally(()=>this.sheets.delete(id));
    this.sheets.set(id,wait);
    return wait;
  },
  async rendererBytes(url,versioned){
    // Reset the deadline on each received chunk. A slow but advancing download
    // must finish even when its total duration exceeds a minute.
    const controller=new AbortController();
    let timer;
    const progress=()=>{clearTimeout(timer);timer=setTimeout(()=>controller.abort(new DOMException("download stalled","TimeoutError")),60000);};
    progress();
    try{
      const response=await fetch(url,{signal:controller.signal,cache:versioned?"force-cache":"default"});
      if(!response.ok)throw Object.assign(Error(),{diagnostic:response.status>=500?"server":"network"});
      if(!response.body||typeof TransformStream==="undefined"){
        clearTimeout(timer);
        return await response.arrayBuffer();
      }
      const stream=response.body.pipeThrough(new TransformStream({transform(chunk,output){progress();output.enqueue(chunk);}}));
      return await new Response(stream).arrayBuffer();
    }catch(error){throw controller.signal.aborted?controller.signal.reason:error;}
    finally{clearTimeout(timer);}
  },
  async loadDocumentFont(doc = document) {
    if(doc===document)await this.stylesheet("contractFontStyles");
    for (const weight of [400, 700]) {
      const faces = await doc.fonts.load(weight + ' 20px "Alyamama"', "العقد 0123456789 ABC");
      if (!faces.length) throw Error("تعذّر تحميل خط العقد. أعد فتح النسخة.");
    }
  },
  async embedImages(paper, images = new Map()) {
    await document.fonts.ready;
    for (const image of paper.querySelectorAll("img")) {
      const url = image.getAttribute("src");
      if (!url || url.startsWith("data:")) continue;
      if (!images.has(url)) {
        const response = await fetch(url);
        if (!response.ok) throw Error("تعذر تحميل صورة المستند.");
        const blob = await response.blob();
        const data = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(blob);
        });
        images.set(url, data);
      }
      image.src = images.get(url);
    }
  },
};
