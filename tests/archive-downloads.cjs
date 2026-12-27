const assert=require("node:assert/strict"),fs=require("node:fs/promises"),path=require("node:path");
const {chromium}=require("playwright"),{PDFDocument}=require("../vendor/pdf-lib-1.17.1.min.js"),serve=require("./server.cjs");
(async()=>{
 const server=await serve(path.resolve(process.env.CONTRACT_TEST_BUILD||"dist"),{sampleFaces:true}),browser=await chromium.launch({channel:process.env.TEST_BROWSER_CHANNEL||"msedge"});
 try{
  const page=await browser.newPage({acceptDownloads:true});
  await page.route(server.url,async route=>{const response=await route.fetch();await route.fulfill({response,body:(await response.text()).replace(/<meta name="contract-cloud"[^>]*>/,"")});});
  await page.goto(server.url);await page.waitForFunction(()=>startReady);
  const signed=await PDFDocument.create();for(let w=201;w<=203;w++)signed.addPage([w,300]);
  await page.evaluate(base64=>{
   if($("setupDialog").open)$("setupDialog").close();
   const data={...fresh(),number:"17",recordId:"dummy",buyer:"زبون تجربة",vin:"TESTVIN123456789",contractDate:"2026-12-02",car:"سيارة تجربة",pages:[1,2]};
   window.docs=[0,1].map(i=>({kind:"printed",data:{...data,number:String(17+i)},signedFile:"data:application/pdf;base64,"+base64}));
  },Buffer.from(await signed.save()).toString("base64"));
  // Reproduce a previously issued installment revision whose only checked
  // sheet was 4. Rebuild from the same revision, never an older contract.
  const restored=await page.evaluate(async()=>{
   const entry={kind:"printed",config:clone(cfg),data:{...docs[0].data,number:"732",pages:[4],
    skipSchedule:"-1",skipCompanySheets:"9002",count:"12",deposit:"1000",payment:"1000",total:"13000",guarantor:"تجربة"}};
   const ids=papers=>[...new Set([...papers.children].filter(p=>p.dataset.page).map(p=>Number(p.dataset.page)))].sort((a,b)=>a-b);
   const render=(row,printing=false)=>ids(ArchiveOutput.papers(row,false,printing,"simplex"));
   const original=JSON.stringify(entry.data);
   await ArchiveOutput.view(entry);
   const preview=ids($("archiveViewBody"));
   const printing=render(ArchiveOutput.rows[0],true);
   const download=(await ArchiveDownloads.source(ArchiveOutput.rows[0])).papers.map(p=>Number(p.dataset.page)).sort((a,b)=>a-b);
   $("archiveViewer").close();
   const restricted=render({...entry,data:{...entry.data,guarantor:"",noWarranty:true}});
   const draft=render({...entry,kind:"draft"});
   return {preview,printing,download,restricted,draft,unchanged:original===JSON.stringify(entry.data)};
  });
  assert.deepEqual(restored.preview,[-1,1,2,3,4,5,6,7,8,9002]);
  assert.deepEqual(restored.printing,restored.preview);
  assert.deepEqual(restored.download,restored.preview);
  assert.deepEqual(restored.restricted,[-1,1,3,4,7,9002]);
  assert.deepEqual(restored.draft,[4]);
  assert(restored.unchanged);
  console.log("PASS single-sheet archive rebuilds eligible pages, schedule and company sheet without changing a revision or draft");
  const audit=await page.evaluate(async()=>{
   // The transfer has a scan even though the separate parent contract has none.
   const packet={...docs[1],cloudRevision:"parent",transferId:"unit",transferPacket:{signed:true}};
   const output=ArchiveOutput.output,materialize=Cloud.materialize,meta=document.createElement("meta");
   const result={reads:0};meta.name="contract-cloud";document.head.append(meta);
   try{
    Cloud.materialize=async entry=>{result.reads++;delete entry.signedFile;};
    ArchiveOutput.output=async rows=>{if(rows[0]===packet)result.signed=Archive.signed(packet)===docs[1].signedFile;};
    await ArchiveOutput.fromArchive([packet],"print");
    await ArchiveOutput.fromArchive([{...docs[0]}],"print");
   }finally{meta.remove();Cloud.materialize=materialize;ArchiveOutput.output=output;}
   const verify=ArchiveOutput.verifyDrafts,ready=ArchiveOutput.readyPapers,raster=ArchiveOutput.raster;
   try{
    const entry={kind:"draft",data:{number:"",recordId:"delayed-claim"}};
    ArchiveOutput.verifyDrafts=async()=>{entry.data.number="35";};
    ArchiveOutput.readyPapers=async()=>{const paper=document.createElement("article");paper.dataset.page="1";paper.textContent=entry.data.number;return {children:[paper]};};
    ArchiveOutput.raster=async paper=>{result.drawn=paper.textContent;};
    const doc={embedJpg:()=>({}),addPage:()=>({drawImage(){},getWidth(){},getHeight(){}})};
    await ArchiveDownloads.append(doc,await ArchiveDownloads.source(entry),[0]);
   }finally{ArchiveOutput.verifyDrafts=verify;ArchiveOutput.readyPapers=ready;ArchiveOutput.raster=raster;}
   return result;
  });
  assert.deepEqual(audit,{reads:1,signed:true,drawn:"35"});
  console.log("PASS print keeps the transfer scan separate and draft PDF contains the reserved number");
  await page.evaluate(()=>{
    window.archiveWrites=[];
    for(const [owner,key] of [[Cloud,"issue"],[Cloud,"write"],[BranchNumbers,"verify"],[DocumentQR,"issue"],[Services,"archivePrint"]]){
      owner[key]=()=>{archiveWrites.push(key);throw Error("Unexpected archive write: "+key);};
    }
  });
  const choices=page.locator(".archive-download-options");
  const open=async n=>{await page.evaluate(n=>ArchiveOutput.fromArchive(window.docs.slice(0,n),"download"),n);await choices.waitFor();};
  const receive=async()=>{
    const [file]=await Promise.all([page.waitForEvent("download"),choices.getByRole("button",{name:"تنزيل",exact:true}).click()]);
    await choices.waitFor({state:"detached"});
    return file;
  };
  await open(2);
  for(const width of [1280,360]){
    await page.setViewportSize({width,height:800});
    const fits=await choices.evaluate(dialog=>{
      const bounds=dialog.getBoundingClientRect();
      return bounds.left>=0&&bounds.right<=innerWidth&&bounds.width<=450&&
        [...dialog.querySelectorAll('input[type=radio]')].every(input=>{
          const mark=input.getBoundingClientRect(),caption=input.nextElementSibling.getBoundingClientRect();
          return mark.width<=24&&mark.width>=12&&mark.left-caption.right<18&&mark.left>=caption.right-1;
        });
    });
    assert(fits,"download options must keep captions beside the marks at "+width);
  }
  await page.setViewportSize({width:1280,height:840});
  await choices.getByLabel("صفحات محددة",{exact:true}).check();
  await choices.getByLabel("صفحة 1",{exact:true}).uncheck();await choices.getByLabel("صفحة 2",{exact:true}).check();
  let file=await receive();assert.equal(file.suggestedFilename(),"كشف.pdf");
  let pdf=await PDFDocument.load(await fs.readFile(await file.path()));assert.deepEqual(pdf.getPages().map(p=>p.getWidth()),[202,202]);
  await open(2);await choices.getByLabel("الصفحة الأولى فقط").check();await choices.getByLabel(/لكل مستند/).check();file=await receive();
  assert.equal(file.suggestedFilename(),"كشف.zip");const bytes=await fs.readFile(await file.path());
  const names=[];let offset=0;
  while(bytes.readUInt32LE(offset)===0x04034b50){
   assert(bytes.readUInt16LE(offset+6)&0x800);
   const size=bytes.readUInt32LE(offset+18),nameSize=bytes.readUInt16LE(offset+26),start=offset+30+nameSize;
   names.push(bytes.subarray(offset+30,start).toString("utf8"));pdf=await PDFDocument.load(bytes.subarray(start,start+size));
   assert.deepEqual(pdf.getPages().map(p=>p.getWidth()),[201]);offset=start+size;
  }
  assert.equal(new Set(names).size,2);assert(names.every(n=>n.includes("زبون تجربة - TESTVIN123456789 - 2026-12-02")));
  await open(2);
  file=await receive();
  pdf=await PDFDocument.load(await fs.readFile(await file.path()));
  assert.deepEqual(pdf.getPages().map(p=>p.getWidth()),[201,202,203,201,202,203]);
  // A scan and the form captured at issue share the record, including on narrow screens.
  for(const width of [1280,390]){
    await page.setViewportSize({width,height:800});
    await page.evaluate(()=>ArchiveOutput.view(docs[0]));
    const scan=page.locator(width===390?"#archiveViewBody .archive-scan canvas":"#archiveViewBody iframe").first();
    await scan.waitFor();
    await page.getByRole("button",{name:"عرض العقد الكامل",exact:true}).click();
    await page.locator("#archiveViewBody .scene-page").first().waitFor();
    assert(await page.evaluate(()=>ArchiveOutput.rows[0].regenerated && !ArchiveOutput.file && !!Archive.signed(docs[0])));
    await page.getByRole("button",{name:"عرض النسخة الموقّعة",exact:true}).click();
    await scan.waitFor();
    await page.getByRole("button",{name:"عرض الفورمة",exact:true}).click();
    const original=page.locator("#archiveViewBody .archived-form").first();
    assert((await original.textContent()).includes("TESTVIN123456789"));
    await page.getByRole("button",{name:"عرض النسخة الموقّعة",exact:true}).click();
    await scan.waitFor();await page.locator("#viewClose").click();
    await page.locator("#archiveViewer").waitFor({state:"hidden"});
  }
  await page.setViewportSize({width:1280,height:800});
  const order=await page.evaluate(async()=>{
    const result={},oldPrint=ArchiveOutput.printFile;
    const kinds=root=>[...root.children].map(el=>el.classList.contains("archived-form")?"form":el.classList.contains("print-blank")?"blank":el.classList.contains("signed-sheet")?"scan":el.dataset.page);
    ArchiveOutput.printFile=()=>{};
    try{
      for(const mode of ["simplex","duplex"]){
        $("printSides").value=mode;
        await ArchiveOutput.printSheets([docs[1]],false,new AbortController().signal);
        result[mode]=kinds(ArchiveOutput.printFrame.contentDocument.body);
      }
      await ArchiveOutput.printSheets([docs[1]],true,new AbortController().signal);
      result.face=kinds(ArchiveOutput.printFrame.contentDocument.body);
      const book={...docs[1],data:{...docs[1].data,standaloneBook:"12001"},transferPacket:{
        standalone:true,pages:[{id:12001},{id:100000001},{id:100000002}]}};
      await ArchiveOutput.printSheets([book],false,new AbortController().signal);
      result.signedBook=kinds(ArchiveOutput.printFrame.contentDocument.body);
      book.transferPacket.pages.pop();
      await ArchiveOutput.printSheets([book],false,new AbortController().signal);
      result.unknownBook=kinds(ArchiveOutput.printFrame.contentDocument.body);
      await ArchiveOutput.printSheets(docs,false,new AbortController().signal);
      result.batch=kinds(ArchiveOutput.printFrame.contentDocument.body);
      const live=d,home=Services.home,originalPages=[...$("pages").children];
      try{
        Services.home=false;d=normalizeData({...docs[1].data,contractType:"cash",pages:[1]});
        const page=document.createElement("article");page.className="paper";page.dataset.page="1";
        $("pages").replaceChildren(page);PrintPlan.prepare();result.live=kinds($("pages"));
      }finally{Services.home=home;d=live;$("pages").replaceChildren(...originalPages);}
      return result;
    }finally{ArchiveOutput.printFile=oldPrint;ArchiveOutput.printFrame=null;}
  });
  assert.deepEqual(order.simplex,["scan","scan","scan"]);
  assert.deepEqual(order.duplex,["scan","scan","scan"]);
  assert.deepEqual(order.batch,["scan","scan","scan","blank","scan","scan","scan"]);
  assert.deepEqual(order.signedBook,["scan","blank","scan","blank","scan","blank"]);
  assert.deepEqual(order.unknownBook,["scan","scan","scan"]);
  assert.deepEqual(order.face,["scan"]);
  assert.deepEqual(order.live,["1","blank","1","blank"]);
  const reused=await page.evaluate(async()=>{
    const row={kind:"printed",data:docs[1].data,cloudRevision:"signed"};
    const meta=document.createElement("meta");meta.name="contract-cloud";
    const blob=await (await fetch(docs[1].signedFile)).blob();
    const read=Cloud.materialize,print=ArchiveOutput.printFile;
    const stats={reads:0};
    try{
      document.head.append(meta);
      Cloud.materialize=async()=>{stats.reads++;return {file:blob,signed:true,timeline:[],history:[]};};
      ArchiveOutput.printFile=()=>{};
      await ArchiveOutput.view(row);
      await ArchiveOutput.fromArchive(ArchiveOutput.rows,"print");
      stats.scans=ArchiveOutput.printFrame.contentDocument.querySelectorAll(".signed-sheet").length;
      stats.attached=!!row.signedFile;
      return stats;
    }finally{
      $("archiveViewer").close();
      meta.remove();Cloud.materialize=read;ArchiveOutput.printFile=print;
    }
  });
  assert.deepEqual(reused,{reads:1,scans:3,attached:false});
  await page.evaluate(()=>{delete docs[0].signedFile;return ArchiveOutput.view(docs[0]);});
  await page.locator("#archiveViewBody .scene-page").first().waitFor();
  await page.locator("#viewContractPages").click();
  await page.locator("#archiveViewBody .archived-form").first().waitFor();
  await page.locator("#viewContractPages").click();await page.locator("#archiveViewBody .scene-page").first().waitFor();
  const [copy]=await Promise.all([page.waitForEvent("download"),page.locator("#viewCopy").click()]);
  const exported=JSON.parse(await fs.readFile(await copy.path(),"utf8"));
  assert.equal(exported.data.number,"17");
  assert.equal(exported.data.vin,"TESTVIN123456789");
  await page.locator("#viewSave").click();await choices.getByLabel("الصفحة الأولى فقط").check();file=await receive();
  assert.equal(file.suggestedFilename(),"زبون تجربة - TESTVIN123456789 - 2026-12-02.pdf");
  pdf=await PDFDocument.load(await fs.readFile(await file.path()));assert.equal(pdf.getPageCount(),1);
  assert(pdf.getPages()[0].node.Resources().lookup(require("../vendor/pdf-lib-1.17.1.min.js").PDFName.of("XObject")).keys().length>0);
  if(process.env.ARCHIVE_PROOF_PDF)await file.saveAs(process.env.ARCHIVE_PROOF_PDF);
  assert.deepEqual(await page.evaluate(()=>archiveWrites),[]);
  console.log("PASS archived form, full-page preview, generated face export, signed page selection and Arabic ZIP names with collisions");
 }finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
