// Download the signed scan when available; otherwise render the issued form with its frozen layout.
const ArchiveDownloads = {
  filename(entry){
    const data=entry.data,packet=entry.transferPacket;
    const parts=[ContractFiles.customer(data)||data.buyer||"مستند",data.vin||"بدون شاصي",packet?.date||data.contractDate||"بدون تاريخ"];
    return parts.map(value=>String(value).replace(/[<>:"/\\|?*\x00-\x1f\u202a-\u202e\u2066-\u2069]/g,"-").trim().slice(0,75)).join(" - ")+".pdf";
  },
  async source(entry,blob){
    await WebResources.pdf();
    const saved=Archive.signed(entry)||entry.snapshot?.pdf;
    if(blob||saved?.startsWith("data:application/pdf")){
      const file=blob||await (await fetch(saved)).blob();
      const pdf=await PDFLib.PDFDocument.load(await file.arrayBuffer());
      return {entry,file,pdf,count:pdf.getPageCount()};
    }
    if(saved)return {entry,image:saved,count:1};
    const seen=new Set();
    const rendered=await ArchiveOutput.readyPapers(entry,false,true,"simplex");
    const papers=[...rendered.children].filter(p=>{
      const key=p.dataset.page;if(p.dataset.blank||seen.has(key))return false;
      seen.add(key);return true;
    });
    return {entry,papers,count:papers.length,number:entry.data.number};
  },
  async append(pdf,src,indices){
    if(src.pdf){
      for(const page of await pdf.copyPages(src.pdf,indices))pdf.addPage(page);
    }else if(src.image)await ArchiveOutput.appendSigned(pdf,src.image,false);
    else{
      if(src.entry.kind==="draft"){
        await ArchiveOutput.verifyDrafts([src.entry]);
        // Choosing pages must not reserve a number. A late claim on export
        // changes the printed header, so discard only those stale draft pages.
        if(src.number!==src.entry.data.number)src=await this.source(src.entry);
      }
      const papers=indices.map(i=>src.papers[i]);
      if(src.entry.kind==="draft"){
        await VariableRules.confirmDraft(papers);
        await DocumentQR.issue(papers.flatMap(p=>[...p.querySelectorAll("[data-qr-payload]")]),src.entry.data);
      }
      const images=new Map();
      for(const paper of papers){
        const image=await pdf.embedJpg(await ArchiveOutput.raster(paper,images));
        const page=pdf.addPage(PDFLib.PageSizes.A4);
        page.drawImage(image,{x:0,y:0,width:page.getWidth(),height:page.getHeight()});
      }
    }
  },
  async save(rows,resolve,mode,numbers,separate,progress){
    await WebResources.pdf();
    const multiple=rows.length>1,files=Object.create(null);
    const combined=multiple&&!separate?await PDFLib.PDFDocument.create():null;
    // Each completed document is one unit. Packaging and handing off the file is the last.
    let complete=0;
    if(multiple)progress?.(0,rows.length+1);
    for(const row of rows){
      const src=await resolve(row),name=this.filename(src.entry);
      const indices=Array.from({length:src.count},(_,i)=>i).filter(i=>mode==="full"||(mode==="first"?i===0:numbers.has(i+1)));
      if(!indices.length)throw Error("لا توجد صفحة مطابقة في "+name);
      let bytes;
      if(!combined&&src.file&&mode==="full")bytes=new Uint8Array(await src.file.arrayBuffer());
      else{
        const pdf=combined||await PDFLib.PDFDocument.create();
        await this.append(pdf,src,indices);
        if(!combined)bytes=await pdf.save();
      }
      if(!combined){
        if(!multiple){download(name,bytes,"application/pdf");return;}
        let unique=name,i=2;while(Object.hasOwn(files,unique))unique=name.slice(0,-4)+" ("+(i++)+").pdf";
        files[unique]=bytes;
      }
      if(multiple)progress?.(++complete,rows.length+1);
    }
    if(combined)download("كشف.pdf",await combined.save(),"application/pdf");
    else download("كشف.zip",ExcelExport.zip(files,"application/zip"),"application/zip");
  },
  choose(rows,resolve,initial="full"){
    if(!rows.length||Cloud.agent)return;
    const el=(tag,text)=>{const node=document.createElement(tag);if(text)node.textContent=text;return node;};
    const dialog=el("dialog"),head=el("h3","تنزيل المستندات"),pages=el("fieldset"),packing=el("fieldset"),list=el("div"),footer=el("footer"),message=el("output");
    dialog.className="archive-download-options";dialog.dir="rtl";dialog.ariaLabel=head.textContent;
    pages.append(el("legend","الصفحات"));packing.append(el("legend","تنسيق التنزيل"));
    const options=(group,name,values,current)=>values.map(([value,caption])=>{
      const label=el("label"),input=el("input");input.type="radio";input.name=name;input.value=value;input.checked=value===current;
      label.append(input,el("span",caption));group.append(label);return input;
    });
    const modes=options(pages,"pages",[["first","الصفحة الأولى فقط"],["custom","صفحات محددة"],["full","المستند كاملاً"]],initial);
    const packs=options(packing,"packing",[["merged","ملف PDF واحد مدمج"],["separate","ملف PDF لكل مستند (ZIP)"]],"merged");
    const picker=el("select"),checks=el("div"),chosen=new Set([1]);
    picker.ariaLabel="عرض أرقام صفحات المستند";checks.dataset.pages="";
    rows.forEach((r,i)=>picker.add(new Option(r.buyer||ContractFiles.customer(r.data||r.entry?.data||{})||("المستند "+(i+1)),String(i))));
    list.className="download-page-picker";picker.hidden=rows.length===1;list.append(picker,checks);list.hidden=true;
    if(rows.length>1)list.append(el("small","تُطبّق أرقام الصفحات المختارة على كل مستند."));
    let serial=0,preview=null;
    const load=async()=>{
      const id=++serial;list.hidden=!modes[1].checked;message.textContent="";checks.replaceChildren();go.disabled=false;
      if(list.hidden)return;
      go.disabled=true;const row=rows[Number(picker.value)];
      try{
        const src=await resolve(row);if(id!==serial||!dialog.open)return;
        preview={row,src};
        for(let i=1;i<=src.count;i++){
          const input=el("input"),label=el("label");input.type="checkbox";input.checked=chosen.has(i);
          input.onchange=()=>{if(input.checked)chosen.add(i);else chosen.delete(i);go.disabled=!chosen.size;};
          label.append(input,el("span","صفحة "+i));checks.append(label);
        }
        go.disabled=!chosen.size;
      }catch(error){if(id===serial&&dialog.open)message.textContent=error.message;}
    };
    const go=el("button","تنزيل"),cancel=el("button","رجوع");go.type=cancel.type="button";cancel.onclick=()=>Activity.dismiss(dialog);
    modes.forEach(input=>input.onchange=load);picker.onchange=load;
    go.onclick=async()=>{
      go.disabled=true;message.textContent="";
      try{
        const mode=modes.find(x=>x.checked).value;
        await Activity.blocking("جارٍ تجهيز ملفات التنزيل",(_,progress)=>
          this.save(rows,row=>preview?.row===row?preview.src:resolve(row),mode,chosen,packs[1].checked,progress),go);
        dialog.close();
      }catch(error){message.textContent=error.message;}finally{go.disabled=false;}
    };
    packing.hidden=rows.length<2;message.setAttribute("role","status");go.className="primary";footer.append(go,cancel);
    dialog.append(head,pages,list,packing,message,footer);dialog.onclose=()=>{++serial;preview=null;dialog.remove();};
    document.body.append(dialog);dialog.showModal();go.focus();
  }
};
