// The agent receives only the transfer sheets and the values printed on them.
const OwnershipOutput={
  papers(packet){
    const previous={cfg,d,ctx,parents:SmartTables.parents};
    try{
      const brand=cfg.companies.find(c=>c.id===packet.company)||{},snapshot=Object.fromEntries(Object.entries(packet.brand||{}).filter(([,v])=>v!=null));
      cfg={...cfg,companies:[{...brand,...snapshot,id:packet.company}]};d=fresh();
      const fields=Object.fromEntries((packet.fields||[]).map(f=>[f.key,f.value]));
      Object.assign(d,{standaloneBook:String(packet.pages[0].id),number:packet.number||fields.number||"",numberBranch:packet.branch,contractDate:packet.date||"",companyId:packet.company});
      SmartTables.parents=new Map();const fragment=document.createDocumentFragment();
      for(const part of packet.pages){
        const source=part.model||(packet.scope&&SheetLibrary.pages(packet.scope).find(p=>p.id===part.id))||
          (SheetLibrary.sources().some(([scope])=>scope==="book:"+part.id)?SheetLibrary.pages("book:"+part.id).find(p=>p.id===part.id):null);
        if(!source)throw Error("لم يُحفظ تصميم هذه الصفحة مع إصدار نقل الملكية.");
        const page=clone(source);
        ctx={...fields,company:co().fullName,shortCompany:co().name,manager:co().manager,number:d.number,date:dateLabel(d.contractDate)||fields.date||"",
          transferAddressee:fields.transferAddressee||"وكيل شركة "+(co().name||""),...part.values};
        const el=document.createElement("article");el.className="paper scene-page";el.dataset.page=part.id;
        if(part.qr&&!page.nodes.some(n=>n.binding==="documentQR"))page.nodes.push(DocumentQR.make(page));
        for(const n of [...page.nodes].sort((a,b)=>(a.z||0)-(b.z||0))){
          if(n.binding==="documentQR"){
            if(part.qr){const box=document.createElement("div");box.className="scene-node";App.nodeStyle(box,n);DocumentQR.mark(box,{id:part.qr});el.append(box);}
          }else if(!n.condition||n.condition==="transfer-note"&&ctx.cashTransferNote?.trim()||n.condition==="agent"&&ctx.agent)el.append(App.renderNode(n,part.id,true,page));
        }
        fragment.append(el);
      }
      return fragment;
    }finally{cfg=previous.cfg;d=previous.d;ctx=previous.ctx;SmartTables.parents=previous.parents;}
  },
  async signed(packet,signal){
    if(Cloud.tokens.expires_at*1000<Date.now()+60000)await Cloud.renew();
    const response=await fetch(Cloud.endpoint,{method:"POST",credentials:"omit",redirect:"error",signal:Cloud.readTimeout(signal,90000),
      headers:{"Content-Type":"application/json",Authorization:"Bearer "+Cloud.tokens.access_token},
      body:JSON.stringify({action:"ownership_file",company:packet.company,id:packet.id,revision:packet.revision})});
    if(!response.ok)throw Object.assign(Error("تعذّر فتح النسخة الموقعة."),{status:response.status});
    return response.blob();
  },
  async agentPDF(blob,body,signal){
    const reader=await ArchiveOutput.reader(),pdf=await reader.getDocument({data:await blob.arrayBuffer(),isEvalSupported:false}).promise;
    try{
      for(let i=1;i<=pdf.numPages;i++){
        signal.throwIfAborted();const page=await pdf.getPage(i),size=page.getViewport({scale:1});
        const viewport=page.getViewport({scale:Math.min(2,1700/size.width,2400/size.height)});
        const paper=document.createElement("article"),canvas=document.createElement("canvas");paper.className="paper signed-sheet";
        canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);canvas.style.cssText="width:100%;height:100%;object-fit:contain";
        await page.render({canvasContext:canvas.getContext("2d"),viewport}).promise;signal.throwIfAborted();
        paper.append(canvas);body.append(paper);page.cleanup();
      }
    }finally{await pdf.destroy();}
  },
  async view(row){
    const dlg=$("archiveViewer"),body=$("archiveViewBody"),agent=Cloud.agent;
    ArchiveOutput.show(row.title||"نقل ملكية",null);
    dlg.dataset.ownershipId=row.id;
    if(agent){
      dlg.dataset.readOnly="true";$("viewClose").innerHTML=Archive.icon("close");$("viewClose").onclick=()=>dlg.close();
      dlg.onclose=()=>{if(!dlg.open)ArchiveOutput.clearViewer();};
    }
    const request=ArchiveOutput.previewRequest=new AbortController(),{signal}=request;
    const busy=Activity.indicator("جارٍ فتح نقل الملكية");body.replaceChildren(busy);
    ArchiveOutput.viewerActions(false);
    try{
      const packet=await Cloud.call("ownership_open",{company:row.company,id:row.unit_id||row.id},true,signal);signal.throwIfAborted();
      const entry={kind:"printed",transferPacket:packet,data:{companyId:packet.company,buyer:row.fields?.find(f=>f.key==="buyer")?.value||"",number:packet.number||"",standaloneBook:String(packet.pages[0].id)}};
      $("viewTitle").textContent=[packet.title||"نقل ملكية",packet.number,packet.signed?"النسخة الموقعة":""].filter(Boolean).join(" · ");
      if(packet.signed){
        const blob=await this.signed(packet,signal);signal.throwIfAborted();
        if(agent)await this.agentPDF(blob,body,signal);else ArchiveOutput.displayPDF(blob);
      }else{
        if(!DocumentInk.k){
          this.ink??=Promise.all([WebResources.loadDocumentFont(),DocumentInk.init()]).catch(e=>{this.ink=null;throw e;});
          await this.ink;signal.throwIfAborted();
        }
        body.append(this.papers(packet));
      }
      signal.throwIfAborted();busy.remove();
      for(const paper of body.querySelectorAll(":scope > .paper"))paper.style.zoom=Math.min(1,Math.max(120,body.clientWidth-32)/(210*MM));
      if(!agent){ArchiveOutput.rows=[entry];ArchiveOutput.viewerActions(true);}
    }catch(e){
      if(signal.aborted)return;busy.remove();const msg=document.createElement("p"),retry=document.createElement("button");
      msg.textContent=Diagnostics.failure(e,"read").message;retry.textContent="إعادة المحاولة";retry.onclick=()=>this.view(row);body.replaceChildren(msg,retry);
    }
  }
};
