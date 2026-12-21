// Authenticate before downloading the workspace, so agents can start with only the scanner.
(() => {
  const entry=document.currentScript, params=new URLSearchParams(location.search);
  const byId=id=>document.getElementById(id);
  function activateWorkspace(){
    const template=byId("hostedWorkspace");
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
    const header=document.createElement("header"),stage=document.createElement("main"),title=document.createElement("strong"),links=document.createElement("nav");
    header.className="agent-scan-header";title.textContent="قارئ الباركود";
    const archive=document.createElement("a"),logout=document.createElement("button"),status=document.createElement("output");
    archive.href="?agent-archive=1";archive.textContent="الأرشيف";logout.type="button";logout.textContent="تسجيل الخروج";
    logout.onclick=()=>Cloud.logout().catch(error=>{status.textContent=error.message;});
    links.append(archive,logout);header.append(title,links,status);
    document.body.classList.add("qr-standalone","agent-scan");
    document.body.append(header,stage);
    document.documentElement.removeAttribute("data-starting");document.body.inert=false;
    ContractReader.mount(stage,{
      base:new URL("./",document.baseURI),
      verify:(id,signal,scanId)=>Cloud.request("qr_read",{id,scanId},true,signal),
      brandLogo:code=>Object.hasOwn(defaultBrandLogos,code)?defaultBrandLogos[code]:""
    });
  }
  if(params.has("verify")||params.has("offline-upload")){activateWorkspace();return;}
  Cloud.gate().then(()=>Cloud.agent&&!params.has("agent-archive")?scanner():activateWorkspace()).catch(retry);
})();
