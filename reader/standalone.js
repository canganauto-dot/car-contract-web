// Printed links show their result directly. The home-screen shortcut opens the camera.
(() => {
  const root=document.querySelector("main"), base=new URL("../",location.href);
  const id=new URLSearchParams(location.search).get("id");
  const system=matchMedia("(prefers-color-scheme: dark)");
  function applyAppearance(){
    let saved;
    try{saved=JSON.parse(localStorage.getItem("contract-ui-v1"));}catch{}
    InterfaceTheme.apply(InterfaceTheme.resolve(saved?.theme,system.matches?"pure-black":"silver"));
    const scale=saved?.version===3&&Number.isFinite(saved.scale)?saved.scale:100;
    root.style.setProperty("--ui-scale",Math.max(80,Math.min(130,scale))/100);
  }
  applyAppearance();
  window.addEventListener("storage",e=>{if(!e.key||e.key==="contract-ui-v1")applyAppearance();});
  system.addEventListener("change",applyAppearance);
  ContractReader.mount(root,{
    base,initialId:id,brandLogo:code=>Object.hasOwn(defaultBrandLogos,code)?defaultBrandLogos[code]:"",
    onCode:code=>history.replaceState(null,"","?id="+encodeURIComponent(code)),
    onReset:()=>history.replaceState(null,"",location.pathname),
    async verify(code,signal) {
      const request=new AbortController(),cancel=()=>request.abort();
      signal.addEventListener("abort",cancel,{once:true});
      const timer=setTimeout(cancel,20000);
      try{
        const response=await fetch(document.querySelector('meta[name="contract-cloud"]').content,{
          method:"POST",credentials:"omit",cache:"no-store",headers:{"Content-Type":"application/json"},
          body:JSON.stringify({action:"qr_verify",id:code}),signal:request.signal
        });
        if(!response.ok)throw Object.assign(Error(),{status:response.status,
          dailyLimit:response.status===503&&(await response.json().catch(()=>null))?.code==="daily_limit"});
        return await response.json();
      }finally{clearTimeout(timer);signal.removeEventListener("abort",cancel);}
    }
  });
  if(id===null)navigator.serviceWorker?.register("../sw.js").catch(()=>{});
})();
