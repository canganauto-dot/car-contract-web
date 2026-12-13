const OfflineEdition = {
  init() {
    if (seed.offline) {
      document.body.classList.add("offline-edition");
      const home = $("homeScreen");
      const title = document.createElement("h2");
      title.textContent = "إنشاء مستند";
      // Keep archive elements mounted for existing internal refresh handlers.
      const panel = document.createElement("section");
      panel.className = "offline-home";
      panel.append(title,$("workNew").parentElement,$("homeDraft"));
      home.prepend(panel);
      const form=document.createElement("button");form.id="offlineNewForm";form.textContent="إضافة استمارة";
      form.onclick=()=>Services.createContract(undefined,false,true,SalesForms.preferredBrand()).catch(error=>Feedback.error(error));
      $("workNew").after(form);OfflineTransfer.installSender();
      return;
    }
    const button = document.createElement("button");
    button.id = "offlineEdition";
    button.type = "button";
    button.title = "تنزيل نسخة HTML للعمل بدون إنترنت";
    button.setAttribute("aria-label",button.title);
    button.innerHTML = Archive.icon("download");
    $("loadContract").after(button);
    button.onclick = async () => {
      button.disabled = true;
      try { await this.download(); }
      catch (error) { await Feedback.notice("تعذّر إنشاء النسخة. " + error.message); }
      finally { button.disabled = false; }
    };
  },
  async resource(path) {
    const response = await fetch(path,{cache:"no-store"});
    if (!response.ok) throw Error("تعذّر تحميل " + path);
    return response;
  },
  async download() {
    // Export the settings that actually produced the open form, including its fill layout.
    if(Cloud.formsReady)await Promise.all([Cloud.loadDirectory(),Plate.refreshPreference()]);
    const config = clone(cfg);
    config.formBrandPriority=Cloud.formsReady?await Cloud.request("form_brand_preference"):SalesForms.preferredBrand();
    config.plateCompanyRouting=Plate.routingEnabled;
    const workspaceCollapsed = false;
    const appearanceId = crypto.randomUUID();
    const transferCompanies=Cloud.formsReady?Cloud.brands.filter(c=>Cloud.canTransfer(c.id)).map(c=>c.id):undefined;
    const offlineDocumentAccess=Cloud.formsReady&&Cloud.company.role!=="administrator"?
      Object.fromEntries(Cloud.brands.map(member=>[member.id,Object.fromEntries(member.branches.map(branch=>[branch.name,
        member.documentAccess?.[branch.name]||{}]))])):undefined;
    config.fixed = {...cfg.fixed,...contractAgent(), organizer:"", staffTitle:"", prefix:"", branch:"", nextNumber:1};
    config.setupComplete = false;
    config.design.uiDefaults = clone(UIPreferences.value);
    const html = await (await this.resource("index.html")).text();
    const page = new DOMParser().parseFromString(html,"text/html");
    const workspace=page.getElementById("hostedWorkspace"),entry=page.querySelector('script[data-auth]');
    if(workspace&&entry){
      const auth=page.createElement("script");
      auth.src=entry.dataset.auth;
      workspace.replaceWith(auth,workspace.content);
      entry.remove();
    }
    await Promise.all([...page.querySelectorAll('link[rel="stylesheet"][href]')].map(async link => {
      const style = page.createElement("style");
      if (link.id) style.id = link.id;
      style.textContent = await (await this.resource(link.getAttribute("href"))).text();
      link.replaceWith(style);
    }));
    for(const link of page.querySelectorAll('link[rel="manifest"],link[rel="apple-touch-icon"],script[data-hosted-entry]'))link.remove();
    const scripts = [...page.querySelectorAll("script[src]")];
    const contents = await Promise.all(scripts.map(async script => {
      const path = script.getAttribute("src");
      const code = await (await this.resource(path)).text();
      if (!path.split("?")[0].endsWith("/seed.js")) return code;
      const at = code.indexOf("\nconst ContractAssets=");
      if (at < 0) throw Error("تعذرت قراءة موارد القوالب.");
      const uploadSite=Cloud.enabled?new URL("./",location.href).href:"https://canganauto-dot.github.io/car-contract-web/";
      return "const ContractSeed=" + JSON.stringify({offline:true,appearanceId,workspaceCollapsed,transferCompanies,offlineDocumentAccess,uploadSite,localQr:Cloud.enabled&&new URL(Cloud.endpoint).hostname==="127.0.0.1",config}) + ";" + code.slice(at);
    }));
    // Package the same resources used by the running site. Keep executable code
    // intact and resolve its media URLs against the exported asset directory.
    const manifest = await (await this.resource(".web-build.json")).json();
    const notices = page.createElement("template");
    notices.id = "third-party-notices";
    const licenses = manifest.files.filter(path=>path.startsWith("assets/vendor/") && path.includes("-LICENSE"));
    for(const [path,license] of await Promise.all(licenses.map(async path=>[path,await (await this.resource(path)).text()]))){
      const pre=page.createElement("pre");
      pre.textContent=path.split("/").pop()+"\n"+license;
      notices.content.append(pre);
    }
    page.body.append(notices);
    const resources = new Map();
    const paths = manifest.files.filter(path => path.startsWith("assets/media/") ||
      /^assets\/vendor\/.*\.(js|mjs|wasm)$/.test(path));
    await Promise.all(paths.map(async path=>{
      const response = await this.resource(path);
      let blob = await response.blob();
      if (/\.m?js$/.test(path)) blob = new Blob([blob],{type:"text/javascript"});
      if(path.endsWith(".wasm"))blob=new Blob([blob],{type:"application/wasm"});
      const encoded = await new Promise((resolve,reject)=>{
        const reader=new FileReader();
        reader.onload=()=>resolve(reader.result);
        reader.onerror=()=>reject(reader.error);
        reader.readAsDataURL(blob);
      });
      resources.set(path,encoded);
    }));
    const urls = Object.fromEntries(resources);
    if(!urls["assets/vendor/canvaskit.wasm"]?.startsWith("data:application/wasm;base64,") ||
       !urls["assets/vendor/canvaskit.js"] || !contents.some(code=>code.startsWith('const ContractSeed={"offline":true,')))
      throw Error("ملفات المحرّك أو القوالب غير مكتملة. حدّث الصفحة ثم نزّل النسخة مجدداً.");
    const resourceScript=page.createElement("script");
    resourceScript.textContent="globalThis.contractPack="+JSON.stringify(urls)+";";
    scripts[0].before(resourceScript);
    scripts.forEach((script,i)=>{
      script.removeAttribute("src");
      script.removeAttribute("defer");
      script.removeAttribute("integrity");
      // Keep stock paths short in saved data. Inline paths inside custom markup
      // still need their actual image because the browser resolves that markup.
      const code=contents[i].replace(/assets\/media\/[a-f0-9]{64}\.(?:png|jpg|webp)/g,(path,at,source)=>{
        if(!resources.has(path))throw Error("صورة القالب مفقودة: "+path);
        return source[at-1]==='"' && source[at+path.length]==='"' ? path : resources.get(path);
      });
      script.textContent=code.replace(/<\/script/gi,"<\\/script");
    });
    const file = new Blob(["<!doctype html>\n",page.documentElement.outerHTML],{type:"text/html;charset=utf-8"});
    const link = document.createElement("a");
    link.href = URL.createObjectURL(file);
    link.download = "Contracts-" + today() + ".html";
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),60000);
  }
};
