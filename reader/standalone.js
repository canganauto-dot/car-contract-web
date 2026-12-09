// Printed links show their result directly. The home-screen shortcut opens the camera.
(() => {
  const root=document.querySelector("main"), base=new URL("../",location.href);
  const id=new URLSearchParams(location.search).get("id");
  const applyScale=()=>{
    try {
      const ui=JSON.parse(localStorage.getItem("contract-ui-v1"));
      if(ui?.version===3&&Number.isFinite(ui.scale))root.style.setProperty("--ui-scale",Math.max(80,Math.min(130,ui.scale))/100);
    }catch{}
  };
  applyScale();window.addEventListener("storage",e=>{if(e.key==="contract-ui-v1")applyScale();});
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
        if(!response.ok)throw Object.assign(Error(),{status:response.status});
        return await response.json();
      }finally{clearTimeout(timer);signal.removeEventListener("abort",cancel);}
    }
  });
  if(id===null)navigator.serviceWorker?.register("../sw.js").catch(()=>{});
})();
