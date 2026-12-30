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
        const page=TransferLetter.upgradeAddressee(clone(source));
        ctx={...fields,company:co().fullName,manager:co().manager,number:d.number,date:dateLabel(d.contractDate)||fields.date||"",
          ...part.values,shortCompany:part.values?.shortCompany||fields.shortCompany||co().name};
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
      body:JSON.stringify({action:"ownership_file",company:packet.company,id:packet.id,revision:packet.revision,readAs:Cloud.company?.readAs})}));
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
  // Use the same signed flag as the archive checkmark. Only unsigned rows
  // need the local verdict. Neither path counts as a barcode scan.
  view(row,source){
    if(document.querySelector("dialog[open][data-ownership-id]"))return;
    if(SalesForms.registerSigned({ownership:row,entry:source}))return this.viewSigned(row);
    const dlg=document.createElement("dialog");
    dlg.className="ownership-verdict";dlg.dir="rtl";dlg.dataset.ownershipId=row.id;
    dlg.setAttribute("aria-labelledby","transferVerdict");
    dlg.innerHTML='<div class="qr-view"><header><strong></strong><button type="button" title="إغلاق" aria-label="إغلاق"></button></header>'+
      '<section><h2 class="transfer-verdict" id="transferVerdict"></h2><dl class="transfer-fields"></dl><footer></footer></section></div>';
    const section=dlg.querySelector("section"),close=dlg.querySelector("button");
    const dismiss=()=>{dlg.close();dlg.remove();};
    close.innerHTML=Archive.icon("close");close.onclick=dismiss;
    dlg.querySelector("strong").textContent=[row.title||"نقل ملكية",row.branch].filter(Boolean).join(" · ");
    section.dataset.state=row.approved==null?"unknown":row.approved?"approved":"rejected";
    dlg.querySelector("h2").textContent=row.approved==null?"لا توجد حالة اعتماد":SalesForms.transferStatus(row);
    const keys=new Set(["number","buyer","externalBuyer","car","vin","plate","date","cashTransferNote","transferNote","organizer"]);
    if(row.approved && (row.printCompanyId||row.company)===BranchBrands.cars){
      keys.add(row.fields?.some(f=>f.key==="company"&&f.value)?"company":"shortCompany");
      keys.add("manager");
    }
    const fields=(row.fields||[]).filter(f=>keys.has(f.key));
    ContractReader.details(dlg.querySelector("dl"),{fields});
    if(!Cloud.agent && row.can_change && row.approved!=null){
      const item=SalesForms.ownershipRow(row,source);
      if(Cloud.canCreateDocument(item.entry.data)){
        const toggle=SalesForms.button(row.approved?"إلغاء الاعتماد":"اعتماد",()=>{
          dismiss();return SalesForms.changeOwnership(item);
        });
        dlg.querySelector("footer").append(toggle);
      }
    }
    dlg.onclose=()=>{dlg.remove();if(Cloud.agent)SalesForms.resetAgentBranch?.();};
    document.body.append(dlg);dlg.showModal();
  },
  async viewSigned(row){
    const dlg=$("archiveViewer"),body=$("archiveViewBody");
    const buyer=row.fields?.find(field=>field.key==="buyer")?.value;
    ArchiveOutput.show((buyer||row.title||"نقل ملكية")+" · النسخة الموقّعة",null);
    dlg.dataset.readOnly="true";
    dlg.dataset.ownershipId=row.id;
    const request=ArchiveOutput.previewRequest=new AbortController(),{signal}=request;
    const busy=Activity.indicator("جارٍ فتح النسخة الموقّعة");body.replaceChildren(busy);
    ArchiveOutput.viewerActions(false);
    try{
      const blob=await this.signed({company:row.company,id:row.unit_id||row.id,revision:row.revision_id||null},signal);
      signal.throwIfAborted();await ArchiveOutput.displayPDF(blob,signal,true);
      busy.remove();
    }catch(e){
      if(signal.aborted)return;
      const msg=document.createElement("p"),retry=document.createElement("button");
      msg.setAttribute("role","alert");msg.textContent=Diagnostics.failure(e,"read").message;
      retry.type="button";retry.textContent="إعادة المحاولة";retry.onclick=()=>this.viewSigned(row);
      body.replaceChildren(msg,retry);
    }
  }
};
