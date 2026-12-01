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
  async loadDocumentFont(doc = document) {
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
