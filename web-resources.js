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
      if(link.hasAttribute("data-failed"))onError();
      else{
        attach();
        if(link.dataset.href){
          link.href=link.dataset.href;
          delete link.dataset.href;
        }
      }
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
  // Some mobile print drivers turn transparency and contain margins black.
  // Composite the entire logo box onto white before handing it to the printer.
  printLogoImage(image, ratio) {
    const w = image.naturalWidth, h = image.naturalHeight;
    const aspect = ratio || w / h;
    // Keep the original detail even when most of the box is white padding.
    const size = Math.min(1536, Math.max(720, w, h, w / aspect, h * aspect));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(size * Math.min(1, aspect)));
    canvas.height = Math.max(1, Math.round(size * Math.min(1, 1 / aspect)));
    const ctx = canvas.getContext("2d", {alpha:false});
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const scale = Math.min(canvas.width / w, canvas.height / h);
    ctx.drawImage(image, (canvas.width - w * scale) / 2, (canvas.height - h * scale) / 2, w * scale, h * scale);
    const output = new Image();
    output.src = canvas.toDataURL("image/png");
    return output;
  },
  printLogoSources(roots) {
    const sources = new Map();
    for (const root of roots) for (const logo of root.querySelectorAll("[data-print-logo]")) {
      const src = logo.src || logo.getAttribute("href");
      if (!sources.has(src)) {
        const image = logo.src ? logo : new Image();
        if (!logo.src) image.src = src;
        sources.set(src, {image, sizes:new Map()});
      }
      sources.get(src).sizes.set(logo.dataset.printLogo, null);
    }
    return sources;
  },
  async loadPrintLogos(roots) {
    const sources = this.printLogoSources(roots);
    for (const {image, sizes} of sources.values()) {
      await image.decode();
      for (const ratio of sizes.keys()) {
        const output = this.printLogoImage(image, Number(ratio));
        await output.decode();
        sizes.set(ratio, output);
      }
    }
    return sources;
  },
  applyPrintLogos(root, sources) {
    for (const logo of root.querySelectorAll("[data-print-logo]")) {
      const source = sources.get(logo.src || logo.getAttribute("href"));
      if (!source) continue;
      const ratio = logo.dataset.printLogo;
      let output = source.sizes.get(ratio);
      // Native browser printing can fire beforeprint without the print button.
      if (!output) {
        if (!source.image.naturalWidth) continue;
        output = this.printLogoImage(source.image, Number(ratio));
        source.sizes.set(ratio, output);
      }
      if (logo.src) {
        logo.src = output.src;
        if (Number(ratio)) logo.style.objectFit = "fill";
      } else {
        logo.setAttribute("href", output.src);
        logo.setAttribute("preserveAspectRatio", "none");
      }
    }
  },
  async preparePrintLogos(root) {
    this.applyPrintLogos(root, await this.loadPrintLogos([root]));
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
