// The agent receives only the transfer sheets and the values printed on them.
const OwnershipOutput={
  papers(packet){
    const previous={cfg,d,ctx,parents:SmartTables.parents};
    try{
      // The packet already resolves each vehicle slot for the issued car. Keep
      // the live catalog, slot deletions and current branding out of the preview.
      const snapshot=packet.brand||{},images=packet.vehicleImages||{};
      const brand={...snapshot,id:snapshot.id||packet.company,imageValues:snapshot.imageValues||{}};
      cfg={...cfg,companies:[brand],deletedCompanyImageSlots:[],cars:[],vehicleImageModels:[],
        vehicleImages:{changan:images,deepal:images}};
      d=fresh();
      const fields=Object.fromEntries((packet.fields||[]).map(f=>[f.key,f.value]));
      Object.assign(d,{standaloneBook:String(packet.pages[0].id),number:packet.number||fields.number||"",numberBranch:packet.branch,contractDate:packet.date||"",companyId:packet.company,
        printCompanyId:brand.id,bookNoCompany:!!packet.bookNoCompany});
      SmartTables.parents=new Map();const fragment=document.createDocumentFragment();
      for(const part of packet.pages){
        const source=part.model||(packet.scope&&SheetLibrary.pages(packet.scope).find(p=>p.id===part.id))||
          (SheetLibrary.catalog().some(([scope])=>scope==="book:"+part.id)?SheetLibrary.pages("book:"+part.id).find(p=>p.id===part.id):null);
        if(!source)throw Error("لم يُحفظ تصميم هذه الصفحة مع إصدار نقل الملكية.");
        const page=clone(source);
        ctx={...fields,company:co().fullName,shortCompany:co().name,manager:co().manager,number:d.number,date:dateLabel(d.contractDate)||fields.date||"",
          transferAddressee:fields.transferAddressee||"وكيل شركة "+(co().name||""),...part.values};
        const el=document.createElement("article");el.className="paper scene-page";el.dataset.page=part.id;
        if(part.qr&&!page.nodes.some(n=>n.binding==="documentQR"))page.nodes.push(DocumentQR.make(page));
        if(part.values?.branch)BookModels.branchHeader(page);
        for(const n of [...page.nodes].sort((a,b)=>(a.z||0)-(b.z||0))){
          if(n.type==="image"&&d.bookNoCompany&&["company","companySlot"].includes(n.binding))continue;
          if(n.type==="image"&&n.binding!=="documentQR"&&n.hideEmpty&&!Images.source(n))continue;
          if(n.binding==="documentQR"){
            if(part.qr){const box=document.createElement("div");box.className="scene-node";App.nodeStyle(box,n);DocumentQR.mark(box,{id:part.qr,appOnly:part.appOnly===true});el.append(box);}
          }else if(!n.condition||n.condition==="transfer-note"&&ctx.cashTransferNote?.trim()||n.condition==="agent"&&ctx.agent)el.append(App.renderNode(n,part.id,true,page));
        }
        fragment.append(el);
      }
      return fragment;
    }finally{cfg=previous.cfg;d=previous.d;ctx=previous.ctx;SmartTables.parents=previous.parents;}
  },
  async signed(packet,signal){
    if(Cloud.tokens.rotation||Cloud.tokens.expires_at*1000<Date.now()+120000)await Cloud.renew(120000);
    const token=Cloud.tokens.access_token;
    const response=await Cloud.withSession(token,signal,()=>fetch(Cloud.endpoint,{method:"POST",credentials:"same-origin",redirect:"error",signal:Cloud.readTimeout(signal,90000),
      headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},
      body:JSON.stringify({action:"ownership_file",company:packet.company,id:packet.id,revision:packet.revision})}));
    if(!response.ok)throw Object.assign(Error("تعذّر فتح النسخة الموقعة."),{status:response.status});
    return response.blob();
  },
  uploadEntry(row,summary={}){
    const fields=Object.fromEntries((row.fields||[]).map(f=>[f.key,f.value]));
    return {kind:"printed",id:"ownership:"+row.id,cloudSigned:!!row.signed,cloudRevision:row.revision_id||null,
      transferId:row.standalone&&row.revision_id?null:row.unit_id||row.id,
      data:{...summary,companyId:row.company,recordId:row.record||"",number:fields.number||summary.number||"",
        numberBranch:row.branch,buyer:fields.buyer||summary.buyer||fields.externalBuyer||"",vin:fields.vin||summary.vin||"",
        standaloneBook:String(row.page_id??0),contractDate:row.issued_at?.slice(0,10)}};
  },
  async view(row,source){
    const dlg=$("archiveViewer"),body=$("archiveViewBody"),agent=Cloud.agent;
    ArchiveOutput.show(row.title||"نقل ملكية",null);
    dlg.dataset.ownershipId=row.id;
    if(agent){
      dlg.dataset.readOnly="true";$("viewClose").innerHTML=Archive.icon("close");$("viewClose").onclick=()=>dlg.close();
      dlg.onclose=()=>{if(!dlg.open){ArchiveOutput.clearViewer();SalesForms.resetAgentBranch?.();}};
    }
    const request=ArchiveOutput.previewRequest=new AbortController(),{signal}=request;
    const busy=Activity.indicator("جارٍ فتح نقل الملكية");body.replaceChildren(busy);
    ArchiveOutput.viewerActions(false);
    try{
      const packet=await Cloud.call("ownership_open",{company:row.company,id:row.unit_id||row.id},true,signal);signal.throwIfAborted();
      const entry=this.uploadEntry(row);entry.transferPacket=packet;entry.cloudSigned=packet.signed;
      $("viewTitle").textContent=[entry.data.buyer,packet.title||"نقل ملكية",packet.number,packet.signed?"النسخة الموقعة":""].filter(Boolean).join(" · ");
      if(packet.signed){
        const blob=await this.signed(packet,signal);signal.throwIfAborted();
        if(!agent)entry.signedFile=await Cloud.fileDataURL(blob);
        signal.throwIfAborted();await ArchiveOutput.displayPDF(blob,signal,agent);
      }else{
        await DocumentInk.ready();signal.throwIfAborted();
        body.append(this.papers(packet));
        new ArchiveViewport(body,signal);
      }
      signal.throwIfAborted();busy.remove();
      if(!agent){
        ArchiveOutput.rows=[entry];ArchiveOutput.viewerActions(true);
        if(source&&Cloud.canEditDocument(source)){
          ArchiveOutput.entry=source;
          $("viewEdit").hidden=false;
          $("viewEdit").disabled=false;
        }
        if(!Cloud.restricted){
          ArchiveOutput.transferRow=row;ArchiveOutput.transferUpload=entry;
          const upload=$("viewSigned");upload.hidden=false;Archive.signedButton(upload,packet.signed,"",true);
        }
      }
    }catch(e){
      if(signal.aborted)return;busy.remove();const msg=document.createElement("p"),retry=document.createElement("button");
      msg.textContent=Diagnostics.failure(e,"read").message;retry.textContent="إعادة المحاولة";retry.onclick=()=>this.view(row,source);body.replaceChildren(msg,retry);
    }
  }
};
