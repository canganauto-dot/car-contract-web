const App = new ContractEditor();
let pendingInputPreview;
function updateInputPreview() {
  if (pendingInputPreview) return;
  const data = d;
  const paint = () => {
    if (pendingInputPreview?.paint !== paint) return;
    if (d === data) render();
    else cancelInputPreview();
  };
  pendingInputPreview = {
    paint,
    frame: requestAnimationFrame(paint),
    fallback: setTimeout(paint, 80),
  };
}
function cancelInputPreview() {
  if (!pendingInputPreview) return;
  cancelAnimationFrame(pendingInputPreview.frame);
  clearTimeout(pendingInputPreview.fallback);
  pendingInputPreview = null;
}
function flushInputPreview() {
  pendingInputPreview?.paint();
}
function render({persist = true} = {}) {
  cancelInputPreview();
  if (App.mode === "fill" && App.configRef !== cfg) {
    App.scene = null;
    App.configRef = cfg;
  }
  App.render({persist});
  if (Workbench.ready) {
    Workbench.form();
    EntryDates.sync();
    FillDesigner.apply(false);
    ContractPaper.refresh();
  }
}
(async () => {
  if(Cloud.enabled && new URLSearchParams(location.search).has("verify"))return DocumentQR.verifyLocal();
  if(Cloud.enabled)UIPreferences.apply(UIPreferences.read());
  await Cloud.gate();
  WorkspacePosition.init();
  if(Cloud.enabled && Cloud.restricted){
    cfg=normalizeConfig(clone(seed.config));Cloud.prepare(cfg);
    UIPreferences.defaults=UIPreferences.validate(cfg.design?.uiDefaults);UIPreferences.value=UIPreferences.read();UIPreferences.apply();
    if(!Cloud.agent)Cloud.paperSettings(cfg).then(()=>{if(SalesForms.active&&!SalesForms.active.dirty)SalesForms.edit();}).catch(e=>console.warn(e.message));
    await SalesForms.init();document.documentElement.removeAttribute("data-starting");
    document.body.inert=false;startReady=true;await WorkspacePosition.resume();return;
  }
  try {
    try{db=await openDB();}
    catch(e){if(!Cloud.enabled)throw e;sessionStore=new Map();console.warn("Browser storage unavailable",e.name);}
    if(!Cloud.enabled)await removeTestArchives();
    let saved=await getDB("config");
    if(Cloud.enabled&&saved){try{normalizeConfig(clone(saved));}catch(e){
      await putDB("unreadable-workspace-config",saved);saved=null;
    }}
    cfg = seed.offline ? normalizeConfig(clone(seed.config)) : await SharedDefaults.start(saved);
    cfg.setupComplete = !!saved?.setupComplete;
    if (seed.offline && saved?.setupComplete) {
      for (const key of ["organizer","staffTitle","branch","nextNumber"])
        if (saved.fixed?.[key] !== undefined) cfg.fixed[key] = saved.fixed[key];
      if (saved.offlineAgentConfigured) {
        for (const key of ["hasAgent","agent","agencyNo","agencyDate","agencyFrom"])
          if (saved.fixed?.[key] !== undefined) cfg.fixed[key] = saved.fixed[key];
        cfg.offlineAgentConfigured = true;
      }
    }
    if (!cfg.setupComplete) Object.assign(cfg.fixed,{organizer:"",staffTitle:"",prefix:"",branch:""});
    if(Cloud.enabled){
      Cloud.prepare(cfg);
      if(Cloud.formsReady)Cloud.loadDirectory().then(()=>{
        if(startReady&&App.mode==="fill"&&!Services.home)render();
      }).catch(e=>console.warn(e.message));
    }
    d = normalizeData(await getDB("draft"));
    try{await putDB("config",cfg);}
    catch(e){if(!Cloud.enabled)throw e;sessionStore=new Map([["config",cfg]]);console.warn("Browser cache is not writable",e.name);}
  } catch (e) {
    if(Cloud.enabled)throw e;
    d = fresh();
    d.number = d.number || "غير محفوظ";
    $("saveStatus").textContent = "تعذر التخزين المحلي";
  }
  Services.ensureSchemas();
  Images.ensure();
  bindEvents();
  BranchNumbers.bind();
  $("printSides").value = cfg.printSides || "simplex";
  $("printSides").onchange = () => {
    cfg.printSides = $("printSides").value;
    scheduleConfig();
  };
  try {
    await Promise.all([WebResources.loadDocumentFont(),DocumentInk.init()]);
  } catch (error) {
    const cover = $("startupThread");
    cover.replaceChildren();
    const standalone=seed.offline || location.protocol==="file:";
    const retry = document.createElement(standalone?"p":"button");
    retry.textContent = standalone ? "تعذّر فتح النسخة. نزّل ملف HTML مجدداً من زر التنزيل في الموقع." :
      "تعذّر تحميل خط العقد أو محرّك الرسم. إعادة المحاولة";
    retry.title=error.message || "";
    if(!standalone)retry.onclick = () => location.reload();
    cover.append(retry);
    document.body.inert = false;
    return;
  }
  buildInputs();
  await App.init();
  BranchNumbers.migration=BranchNumbers.registerExisting();
  await ContractFiles.init();
  EditorEnhancements.init();
  await Workbench.init();
  SmartTables.init();
  TableTools.init();
  UIPreferences.init();
  StaffConsole.init();
  OfflineEdition.init();
  FieldStudio.init();
  FillDesigner.init();
  WorkspaceShell.init();
  if(Cloud.formsReady)await SalesForms.init();
  document.documentElement.removeAttribute("data-starting");
  document.body.inert = false;
  startReady = true;
  await WorkspacePosition.resume();
  saveDraft();
  if(sessionStore)$("saveStatus").textContent="التخزين المؤقت لهذا المتصفح غير متاح؛ تُحفظ مستنداتك على الخادم.";
  await refreshBackups();
  $("fileStatus").textContent =
    Cloud.enabled ? "أرشيف الشركة متصل. تُحفظ المسودات ضمن الفرع." : "الحفظ محلي في هذا المتصفح. صدّر JSON للنسخ الاحتياطي.";
})().catch(error=>{
  const cover=$("startupThread"),box=document.createElement("form"),detail=document.createElement("output");
  document.documentElement.setAttribute("data-starting","");cover.classList.add("cloud-signin");
  const heading=document.createElement("h1");heading.textContent="تعذّر فتح مساحة العمل";
  detail.textContent=error?.message||"انقطع الاتصال أثناء تحميل مساحة العمل.";
  const retry=document.createElement("button");retry.textContent="إعادة المحاولة";box.onsubmit=e=>{e.preventDefault();location.reload();};
  box.append(heading,detail,retry);
  if(Cloud.enabled){const signout=document.createElement("button");signout.type="button";signout.textContent="العودة إلى تسجيل الدخول";
    signout.onclick=()=>{Cloud.clearLogin();location.reload();};box.append(signout);}
  cover.replaceChildren(box);document.body.inert=false;
});
