// Authenticate before downloading the workspace, so agents can start with only the scanner.
(() => {
  const entry=document.currentScript, params=new URLSearchParams(location.search);
  const byId=id=>document.getElementById(id);
  // The public marker is a small static Pages file. Never interrupt edits,
  // signed scans, print jobs or transfers to apply an update.
  function watchRelease(current){
    if(!current)return;
    const interval=5*60_000;
    let last=0,checking=false,reloading=false;
    function idle(){
      if(document.hidden||!navigator.onLine||document.body.inert||Activity.pending||
         document.querySelector("dialog[open],:focus:is(input,textarea,select,[contenteditable=true])"))return false;
      const panel=byId("salesWorkspace");
      if(!panel){
        const login=byId("startupThread")?.querySelector(".staff-login");
        return login&&!login.dataset.pending&&![...login.querySelectorAll("input:not([type=checkbox])")].some(i=>i.value);
      }
      return !panel.hidden&&byId("settingsDrawer")?.hidden&&!SalesForms.active&&
        (SalesForms.listing||SalesForms.ownershipRefresh)&&!SalesForms.selected.size&&
        !SalesForms.closeRowMenu&&!ContractFiles.uploading&&!Services.printCandidate;
    }
    async function check(resume=false){
      if(checking||reloading||Date.now()-last<(resume?15_000:interval)||!idle())return;
      checking=true;
      try{
        const response=await fetch("./release.txt",{cache:"no-store",credentials:"omit",signal:AbortSignal.timeout(12000)});
        if(!response.ok)return;
        const next=(await response.text()).trim();
        if(!/^[a-f0-9]{16}$/.test(next))return;
        if(next===current){last=Date.now();return;}
        // A user may have opened the camera or a form during the request.
        if(!idle())return;
        const key="contract-update:"+location.pathname;
        const prior=JSON.parse(sessionStorage.getItem(key)||"null");
        if(prior?.version===next&&Date.now()-prior.at<interval){last=prior.at;return;}
        sessionStorage.setItem(key,JSON.stringify({version:next,at:Date.now()}));
        reloading=true;
        location.reload();
      }catch{last=Date.now()-interval+60_000;}
      finally{checking=false;}
    }
    setInterval(check,15_000);
    document.addEventListener("visibilitychange",()=>check(true));
    window.addEventListener("online",()=>check(true));
    window.addEventListener("pageshow",event=>{if(event.persisted)check(true);});
    navigator.serviceWorker?.addEventListener("controllerchange",()=>check(true));
  }
  function activateWorkspace(){
    const template=byId("hostedWorkspace");
    // The archive uses the UI font. Only the first form or document needs
    // the embedded print font. Keep the source template intact for offline export.
    const font=template.content.getElementById("contractFontStyles");
    if(font && Cloud.formsReady){
      font.dataset.href=font.getAttribute("href");
      font.removeAttribute("href");
      // Apply it as soon as it loads. Switching from print media at onload
      // can leave the first fonts.load() call without a matching face.
      font.removeAttribute("media");
      font.removeAttribute("onload");
    }
    for(const dormant of template.content.querySelectorAll("script[src]")){
      const script=document.createElement("script");
      script.async=false;script.defer=true;script.src=dormant.src;
      if(dormant.integrity)script.integrity=dormant.integrity;
      dormant.replaceWith(script);
    }
    template.replaceWith(template.content);
  }
  function load(path,tag){
    return new Promise((resolve,reject)=>{
      const node=document.createElement(tag);
      if(tag==="script")node.src=path;
      else{node.href=path;node.rel="stylesheet";}
      node.onload=resolve;node.onerror=()=>{node.remove();reject(Object.assign(Error(),{diagnostic:"network"}));};
      document.head.append(node);
    });
  }
  function retry(error){
    const host=byId("startupThread"),form=document.createElement("form"),message=document.createElement("p"),button=document.createElement("button");
    message.textContent=Diagnostics.failure(error,"startup").message;button.textContent="إعادة المحاولة";
    form.append(message,button);host.classList.add("cloud-signin");host.replaceChildren(form);document.body.inert=false;
    form.onsubmit=event=>{event.preventDefault();location.reload();};
  }
  async function scanner(){
    await Promise.all([load(entry.dataset.reader,"script"),load(entry.dataset.readerStyle,"link")]);
    let saved;
    try{saved=JSON.parse(localStorage.getItem("contract-ui-v1"));}catch{}
    const system=matchMedia("(prefers-color-scheme: dark)");
    InterfaceTheme.apply(InterfaceTheme.resolve(saved?.theme,system.matches?"pure-black":"silver"));
    const header=document.createElement("header"),stage=document.createElement("main"),links=document.createElement("nav");
    header.className="agent-scan-header";
    const archive=document.createElement("a"),logout=document.createElement("button"),status=document.createElement("output");
    archive.href="?agent-archive=1";archive.textContent="الأرشيف";logout.type="button";logout.textContent="تسجيل الخروج";
    logout.onclick=()=>Cloud.logout().catch(error=>{status.textContent=error.message;});
    const profile=document.createElement("button");
    profile.type="button";profile.className="agent-profile";profile.title="حسابي";
    profile.textContent=Cloud.account.name||"حسابي";
    let script,style;
    profile.onclick=async()=>{
      profile.disabled=true;status.textContent="";
      try{
        script??=load(entry.dataset.account,"script").catch(e=>{script=null;throw e;});
        style??=load(entry.dataset.accountStyle,"link").catch(e=>{style=null;throw e;});
        await Promise.all([script,style]);
        await EmployeeAccount.open();
      }catch{status.textContent="تعذّر تحميل الحساب. أعد المحاولة.";}
      finally{profile.disabled=false;}
    };
    if(Cloud.company.readAs==="agent"){
      archive.href="?duty=agent&agent-archive=1";
      const back=document.createElement("a");back.href=location.pathname;back.textContent="العودة إلى عملي";links.append(back);
    }
    links.append(archive,logout);header.append(profile,links,status);
    header.setAttribute("aria-label","قارئ الباركود");
    document.body.classList.add("qr-standalone","agent-scan");
    document.body.append(header,stage);
    document.documentElement.removeAttribute("data-starting");document.body.inert=false;
    ContractReader.mount(stage,{
      base:new URL("./",document.baseURI),
      verify:(id,signal,scanId)=>Cloud.request("qr_read",{id,scanId},true,signal),
      brandLogo:code=>Object.hasOwn(defaultBrandLogos,code)?defaultBrandLogos[code]:""
    });
    DeviceSetup.start();
  }
  if(params.has("verify")||params.has("offline-upload")){activateWorkspace();return;}
  watchRelease(entry.dataset.release);
  Cloud.gate().then(()=>Cloud.agent&&!params.has("agent-archive")?scanner():activateWorkspace()).catch(retry);
})();
