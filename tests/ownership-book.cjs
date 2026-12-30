// Drive both archive entry points with a two-sheet issued book and a two-page signed scan.
const assert=require("node:assert/strict"),{chromium,devices}=require("playwright"),serve=require("./server.cjs"),path=require("node:path");
async function checkPhoneLayout(page,dialog,sheet){
 const width=page.viewportSize().width;
 await page.waitForFunction(()=>{const b=document.getElementById("archiveViewBody");return b.scrollWidth<=b.clientWidth+2;});
 const title=await dialog.locator("#viewTitle").boundingBox(),close=await dialog.locator("#viewClose").boundingBox(),actions=await dialog.locator(".archive-view-actions").boundingBox();
 assert(title.width>width*.7&&title.x>close.x&&Math.abs(title.y+title.height/2-close.y-close.height/2)<2);
 assert(await dialog.locator(".archive-view-actions").evaluate(el=>el.scrollWidth<=el.clientWidth+1),"all actions fit without horizontal scrolling");
 assert(actions.y>=close.y+close.height&&actions.width<=width&&actions.height<=45,"actions occupy one compact row");
 const viewport=await dialog.locator("#archiveViewBody").boundingBox(),paper=await sheet.boundingBox();
 assert(paper.x>=viewport.x&&paper.x+paper.width<=viewport.x+viewport.width+1&&paper.width>viewport.width*.9,"whole page fits the available width");
}
async function pinchAndPan(page,dialog,sheet){
 const client=await page.context().newCDPSession(page);
 const send=(type,touchPoints)=>client.send("Input.dispatchTouchEvent",{type,touchPoints});
 const p=(x,y,id)=>({x,y,id});
 const body=dialog.locator("#archiveViewBody"),area=await body.boundingBox(),x=Math.round(area.x+area.width/2),y=Math.round(area.y+area.height/3),initial=await sheet.boundingBox();
 try{
   await send("touchStart",[p(x-30,y,1),p(x+30,y,2)]);
   for(let i=0;i<6;i++)await send("touchMove",[p(x-40-i*8,y,1),p(x+40+i*8,y,2)]);
   await send("touchEnd",[]);
   assert((await sheet.boundingBox()).width>initial.width*1.7,"two fingers zoom the page");
   const start=await body.evaluate(el=>[el.scrollLeft,el.scrollTop]);
   await send("touchStart",[p(x,y,1)]);
   for(let i=1;i<=7;i++)await send("touchMove",[p(x-i*9,y-i*11,1)]);
   await send("touchEnd",[]);
   await page.waitForFunction(([sx,sy])=>{const el=document.getElementById("archiveViewBody");return el.scrollLeft>sx+5&&el.scrollTop>sy+5;},start);
   await dialog.locator("#viewZoom").selectOption("1");
   assert(Math.abs((await sheet.boundingBox()).width-initial.width)<2);
 }finally{await client.detach();}
}
(async()=>{
 const web=await serve(process.env.CONTRACT_TEST_BUILD||path.resolve(__dirname,"../dist"),{staticHost:true});
 const browser=await chromium.launch(process.env.TEST_BROWSER_CHANNEL?{channel:process.env.TEST_BROWSER_CHANNEL}:{});
 try{
  const capture=await browser.newPage();
  await capture.setContent('<style>@page{size:A4}section{break-after:page}</style><section>Signed sheet one</section><div>Signed sheet two</div>');
  const pdf=await capture.pdf({preferCSSPageSize:true});await capture.close();
  const qr="7268d5c9-83a2-4f86-b551-997981474510",unit="8676653b-8a4e-43f6-b2d8-69927be70585",name="زبون اختبار الصفحتين",record="transfer-demo",branch="الدورة",company="bakheet";
  const at=new Date().toISOString(),revision="3b9150ab-65dd-4971-a951-19442999cf1b",title="نقل ملكية من زبون لآخر";
  const t=(id,html)=>({id,type:"text",x:10,y:20,w:170,h:12,html,fontSize:18});
  const root={id:12001,name:title,qrRemoved:true,nodes:[t("customer","{{buyer}}")]};
  const attachment={id:100000001,sourcePage:0,addedFor:"book:12001",name:"كتاب نقل الملكية",nodes:[t("vehicle","{{vin}}"),{id:"code",name:"باركود",binding:"documentQR",type:"image",x:10,y:44,w:35,h:35}]};
  const fields=[{key:"buyer",label:"المشتري",value:name},{key:"vin",label:"الشاصي",value:"TEST-Q"}];
  const row={signed:true,id:qr,unit_id:unit,record,revision_id:revision,company,branch,issued_at:at,approved:true,revision:1,paper_only:false,standalone:true,page_id:12001,page_ids:[12001,100000001],sheet_key:"book:12001/100000001",title,fields};
  const unsignedName="زبون بلا مرفق";
  const unsigned={...row,id:"unsigned",unit_id:"unsigned",record:"unsigned",signed:false,fields:[{...fields[0],value:unsignedName},fields[1]]};
  for(const mobile of [false,true])for(const department of ["agent","contracts"]){
   const page=await browser.newPage(mobile?{...devices["Pixel 7"],viewport:{width:360,height:740}}:{}),errors=[],calls=[];page.on("pageerror",e=>errors.push(e.message));
   let signed=false,config={},failScan=mobile&&department==="agent";
   const account={userId:"fixture-"+department,name:"موظف اختبار",formsWorkspace:true,companies:[{id:company,role:"employee",department,sharedBrand:true,branches:[{id:"b",name:branch}],branchRoles:{b:"employee"}}]};
   const data={buyer:name,vin:"TEST-Q",companyId:company,recordId:record,numberBranch:branch,number:"71",contractDate:at.slice(0,10),standaloneBook:"12001",bookTitle:title,contractType:"installment",pages:[12001],verificationCodes:{"100000001":{id:qr,signature:"issued"}}};
   const contract={...data,recordId:"mobile-contract",buyer:"زبون اختبار العقد",bookTitle:"",standaloneBook:"",contractType:"cash",pages:[1],verificationCodes:{}};
   await page.route(/\/(?:api|functions\/v1)\/contract-access(?:\?.*)?$/,route=>{
    const p=route.request().postDataJSON();calls.push(p.action);
    if(p.action==="ownership_open")assert.equal(p.currentTemplate,true);
    if(p.action==="ownership_file"){
      assert.deepEqual([p.company,p.id,p.revision],[company,unit,revision]);
      if(failScan){failScan=false;return route.fulfill({status:503,body:""});}
    }
    if(p.action==="ownership_file"||p.action==="file")return route.fulfill({status:200,contentType:"application/pdf",body:pdf});
    const fixtures={login:{access_token:"dummy",refresh_token:"dummy",expires_at:Date.now()/1000+3600,account},session:account,layouts:{revision:"0",layouts:{}},paper_fields:{},agent_directory:[],alerts:[],forms_list:[],form_sellers:[],layout_revision:"0",diagnostic_report:true,
     list:[{record,printed:data,version:1,revision,issuedAt:at,signed},{record:contract.recordId,printed:contract,version:1,revision:"contract-revision",issuedAt:at,signed:false}],ownership_list:[row,unsigned],read:{config,history:[],signed},
     ownership_open:{id:unit,revision,company,branch,date:data.contractDate,number:"71",signed,standalone:true,title,fields,pages:[{id:12001,model:root,values:{buyer:name}},{id:100000001,model:attachment,qr,values:{vin:"TEST-Q"}}]}};
    return Object.hasOwn(fixtures,p.action)?route.fulfill({json:fixtures[p.action]}):route.fulfill({status:404,json:{error:"unexpected "+p.action}});
   });
   await page.goto(web.url+(department==="agent"?"?agent-archive=1":""));await page.locator("[name=username]").fill(department);await page.locator("[name=password]").fill("dummy");await page.getByRole("button",{name:"تسجيل الدخول",exact:true}).click();
   await page.waitForFunction(()=>typeof startReady!=="undefined"&&startReady);
   if(department==="contracts"){
    const reprint=await page.evaluate(attachment=>{
      const old=attachment.nodes[0];
      old.html="السيد {{transferAddressee}} المحترم";
      attachment.nodes.push({...old,id:"transfer-to",html:"إلى / السيد وكيل شركة  {{shortCompany}} المحترم"},
        {...old,id:"stationery",html:"{{shortCompany}}"});
      const packet={company:"bakheet_auto",brand:{id:"bakheet_auto",name:"لؤلؤة البخيت لتجارة السيارات"},
        fields:[{key:"transferAddressee",value:"وكيل فرع قديم"}],
        pages:[{id:attachment.id,model:attachment,values:{transferAddressee:"اسم محفوظ"}}]};
      const paper=OwnershipOutput.papers(packet);
      return [...["vehicle","transfer-to","stationery"].map(id=>paper.querySelector('[data-node="'+id+'"]').textContent.trim().replace(/\s+/g," ")),old.html];
    },attachment);
    assert.deepEqual(reprint,["السيد وكيل شركة لؤلؤة البخيت المحترم","إلى / السيد وكيل شركة لؤلؤة البخيت المحترم",
      "لؤلؤة البخيت لتجارة السيارات","السيد {{transferAddressee}} المحترم"]);
    config=await page.evaluate(({root,attachment})=>{
     const c=clone(cfg),scope="book:12001",layout=c.design.documentLayouts[scope]||{pages:c.design.pages};
     layout.pages=[...layout.pages.filter(p=>![root.id,attachment.id].includes(p.id)),root,attachment];
     c.design.documentLayouts[scope]=layout;return c;
    },{root,attachment});
    const output=await page.evaluate(({root,attachment})=>{
      const packet={company:"bakheet",standalone:true,pages:[{id:root.id,model:root},{id:attachment.id,model:attachment}]};
      const pages=(mode,printing=true)=>Array.from(ArchiveOutput.papers({transferPacket:packet},false,printing,mode).children,p=>p.dataset.page||"_");
      const natural=pages("duplex"),simple=pages("simplex"),preview=pages("duplex",false);
      packet.printOrder=[attachment.id+":1",root.id+":1"];
      for(const p of packet.pages)p.single=false;
      return {natural,simple,preview,paired:pages("duplex")};
    },{root,attachment});
    assert.deepEqual(output,{natural:["12001","_","100000001","_"],simple:["12001","100000001"],preview:["12001","100000001"],paired:["100000001","12001"]});
    if(mobile){
      // Render the real print frame through Chromium's paged-media engine, including empty backs.
      const html=await page.evaluate(async({root,attachment})=>{
        const original=ArchiveOutput.printFile,mode=$("printSides").value;
        try{
          $("printSides").value="duplex"; ArchiveOutput.printFile=()=>{};
          const packet={company:"bakheet",standalone:true,pages:[
            {id:root.id,model:root,values:{buyer:"TEST-BUYER"}},
            {id:attachment.id,model:attachment,values:{vin:"TEST-VEHICLE"}}]};
          await ArchiveOutput.printSheets([{kind:"printed",data:{},transferPacket:packet}],false);
          return ArchiveOutput.printFrame.contentDocument.documentElement.outerHTML;
        }finally{
          $("printSides").value=mode;ArchiveOutput.printFile=original;
          ArchiveOutput.printFrame?.remove();ArchiveOutput.printFrame=null;
        }
      },{root,attachment});
      const printTab=await browser.newPage(devices["Pixel 7"]);
      await printTab.setContent(html.replace("<head>",'<head><base href="'+web.url+'">'));
      await printTab.evaluate(async()=>{await document.fonts.ready;await Promise.all([...document.images].map(img=>img.decode()));});
      const bytes=await printTab.pdf({preferCSSPageSize:true,printBackground:true});
      await printTab.close();
      const pages=await page.evaluate(async bytes=>{
        const reader=await ArchiveOutput.reader();
        const pdf=await reader.getDocument({data:Uint8Array.from(bytes),isEvalSupported:false}).promise;
        try{
          const output=[];
          for(let i=1;i<=pdf.numPages;i++){
            const page=await pdf.getPage(i),viewport=page.getViewport({scale:.5});
            const canvas=document.createElement("canvas");
            canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
            const ctx=canvas.getContext("2d");
            await page.render({canvasContext:ctx,viewport}).promise;
            const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;
            output.push([Math.abs(viewport.width/viewport.height-210/297)<.004,pixels.some(v=>v<245)]);
          }
          return output;
        }finally{await pdf.destroy();}
      },[...bytes]);
      assert.deepEqual(pages,[[true,true],[true,false],[true,true],[true,false]]);
      console.log("PASS rendered mobile transfer PDF has two A4 fronts, each followed by an empty back");
    }
    await serve.collection(page,"نقل ملكية");
   }
   if(department==="agent"){
    const reader=page.getByRole("button",{name:"قارئ الباركود",exact:true});
    await reader.waitFor();
    const check=()=>reader.evaluate(button=>{
      const b=button.getBoundingClientRect(),v=visualViewport,menu=document.querySelector("#workspaceHeader .workspace-menu").getBoundingClientRect();
      return {hit:b.width*v.scale,top:(b.top-v.offsetTop)*v.scale,left:(b.left-v.offsetLeft)*v.scale,
        circular:Math.abs(b.width-b.height)<1&&getComputedStyle(button).borderRadius==="50%",clearance:menu.left-b.right};
    });
    const anchored=await check();
    assert(anchored.hit>=62&&anchored.top>=0&&anchored.top<28&&anchored.left>=0&&anchored.left<28&&anchored.circular&&anchored.clearance>=0,JSON.stringify(anchored));
    if(mobile){
     await page.locator('meta[name="viewport"]').evaluate(el=>{el.content="width=980";});
     await page.waitForFunction(()=>visualViewport.scale<.6&&innerWidth>=980);
     const desktopMode=await check();
     assert(desktopMode.hit>=44&&desktopMode.top>=0&&desktopMode.top<28&&desktopMode.circular&&desktopMode.clearance>=0,JSON.stringify(desktopMode));
     await page.locator('meta[name="viewport"]').evaluate(el=>{el.content="width=device-width,initial-scale=1";});
     await page.waitForFunction(()=>visualViewport.scale===1);
    }
    await reader.click();
    const scanner=page.getByRole("dialog",{name:"قارئ الباركود"});
    await scanner.waitFor();
    await scanner.getByRole("button",{name:"العودة للعقود"}).click();
    await reader.waitFor();
   }
   const open=page.locator("#salesWorkspace").getByRole("button",{name,exact:true}),dlg=page.locator("#archiveViewer"),papers=dlg.locator("#archiveViewBody > .paper");
   const transfer=open.locator("xpath=ancestor::tr"),cell=transfer.locator("td").nth(department==="agent"?1:3);
   if(department==="contracts"){
     const upload=await transfer.locator(".register-upload").boundingBox(),more=await transfer.locator(".row-more").boundingBox();
     assert(upload&&more&&Math.abs(more.height-upload.height)<1&&Math.abs(more.y-upload.y)<1,"transfer actions share one height and baseline");
     await transfer.getByRole("checkbox").check();
     assert(!await dlg.isVisible());await transfer.getByRole("checkbox").uncheck();
   }
   const light=page.locator("dialog.ownership-verdict");
   const requests=calls.length;
   const unsignedOpen=page.locator("#salesWorkspace").getByRole("button",{name:unsignedName,exact:true});
   if(mobile)await unsignedOpen.tap();else await unsignedOpen.click();
   await light.getByRole("heading",{name:"معتمد",exact:true}).waitFor();
   assert.equal(await light.locator("[data-field=buyer] dd").innerText(),unsignedName);
   assert.equal(await light.locator("[data-field=vin] dd").innerText(),"TEST-Q");
   assert(!await dlg.isVisible());
   if(mobile)for(const width of [320,390]){
     await page.setViewportSize({width,height:740});
     assert(await light.evaluate(d=>d.scrollWidth<=d.clientWidth+1 && d.getBoundingClientRect().width<=innerWidth));
   }
   await light.getByRole("button",{name:"إغلاق"}).click();
   await unsignedOpen.press("Enter");await light.waitFor();
   assert(!calls.slice(requests).some(c=>["read","file","ownership_open","ownership_file","qr_read"].includes(c)));
   if(department==="agent"){
     assert.equal(await light.getByRole("button").count(),1);
     await page.emulateMedia({media:"print"});assert(await light.isHidden());await page.emulateMedia({media:"screen"});
   }
   await light.getByRole("button",{name:"إغلاق"}).click();
   if(department==="contracts"){
     const menu=transfer.locator(".row-more");
     await page.evaluate(()=>{ArchiveOutput.printFile=function(){
       window.printedTransfer=Array.from(this.printFrame.contentDocument.querySelectorAll(".paper[data-page]"),
         p=>[p.dataset.page,p.querySelector("[data-issued]")?.dataset.issued||null]);
     };});
     await menu.click();await page.getByRole("button",{name:"طباعة",exact:true}).click();
     await page.waitForFunction(()=>window.printedTransfer);
     assert.deepEqual(await page.evaluate(()=>window.printedTransfer),[["12001",null],["100000001",qr]]);
     assert(!calls.includes("file")&&!calls.includes("ownership_file"));
     await dlg.locator("#viewClose").click();await dlg.waitFor({state:"hidden"});
     await menu.click();await page.getByRole("button",{name:"عرض النسخة الموقّعة",exact:true}).click();
     const scans=dlg.locator(".archive-scan");await scans.nth(1).waitFor({state:"attached"});assert.equal(await scans.count(),2);
     for(const sheet of await scans.all()){await sheet.scrollIntoViewIfNeeded();await sheet.locator("canvas").waitFor();}
     assert.equal(await dlg.locator("iframe").count(),0);
     assert(calls.includes("ownership_file"));
     if(mobile){
       await checkPhoneLayout(page,dlg,scans.last());
       const width=(await scans.first().boundingBox()).width;
       await dlg.locator("#viewZoom").selectOption("2");
       assert((await scans.first().boundingBox()).width>width*1.7);
       await dlg.locator("#viewZoom").selectOption("1");
       await page.setViewportSize({width:740,height:360});
       await checkPhoneLayout(page,dlg,scans.last());
     }
     await dlg.locator("#viewClose").click();
   }else assert(!calls.includes("ownership_file")&&!calls.includes("list"));
   for(const target of [open,cell]){
     const before=calls.length,retry=failScan;
     if(mobile)await target.tap();else await target.click();
     if(retry)await dlg.getByRole("button",{name:"إعادة المحاولة"}).click();
     await dlg.locator(".archive-scan").nth(1).waitFor({state:"attached"});
     assert.equal(await dlg.locator(".archive-scan").count(),2);
     assert.equal(await dlg.getAttribute("data-ownership-id"),qr);
     assert.equal(await dlg.getAttribute("data-read-only"),"true");
     assert.equal(await dlg.locator("#viewPrint").isVisible(),false);
     assert(!await light.isVisible());
     assert.deepEqual(calls.slice(before).filter(c=>["read","file","ownership_open","ownership_file","qr_read"].includes(c)),retry?["ownership_file","ownership_file"]:["ownership_file"]);
     await dlg.locator("#viewClose").click();await dlg.waitFor({state:"hidden"});
   }
   if(mobile&&department==="contracts"){
    await page.setViewportSize({width:320,height:740});signed=false;
    await serve.collection(page,"عقود");
    const archived=page.locator("#salesWorkspace").getByRole("row").filter({has:page.getByRole("button",{name:contract.buyer,exact:true})});
    await archived.locator("td").nth(5).tap();
    await papers.first().waitFor();await checkPhoneLayout(page,dlg,papers.first());
    assert((await dlg.locator("#viewTitle").innerText()).includes(contract.buyer));
    await pinchAndPan(page,dlg,papers.first());
    await dlg.locator("#viewClose").click();
   }
   assert.deepEqual(errors,[]);await page.close();
  }
  console.log("PASS archive contracts, transfer books and signed scans; mobile two-row toolbar, fit on rotation, touch zoom/pan, fixed dialog size and agent view permissions");
 }finally{await browser.close();await web.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
