// Drive both archive entry points with a two-sheet issued book and a two-page signed scan.
const assert=require("node:assert/strict"),{chromium}=require("playwright"),serve=require("./server.cjs"),path=require("node:path");
(async()=>{
 const web=await serve(path.resolve(__dirname,"../dist"),{staticHost:true});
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
  const row={id:qr,unit_id:unit,record,revision_id:revision,company,branch,issued_at:at,approved:true,revision:1,paper_only:false,standalone:true,page_id:12001,page_ids:[12001,100000001],sheet_key:"book:12001/100000001",title,fields};
  for(const department of ["agent","contracts"]){
   const page=await browser.newPage(),errors=[],calls=[];page.on("pageerror",e=>errors.push(e.message));
   let signed=false,config={};
   const account={userId:"fixture-"+department,name:"موظف اختبار",formsWorkspace:true,companies:[{id:company,role:"employee",department,sharedBrand:true,branches:[{id:"b",name:branch}],branchRoles:{b:"employee"}}]};
   const data={buyer:name,vin:"TEST-Q",companyId:company,recordId:record,numberBranch:branch,number:"71",contractDate:at.slice(0,10),standaloneBook:"12001",bookTitle:title,contractType:"installment",pages:[12001],verificationCodes:{"100000001":{id:qr,signature:"issued"}}};
   await page.route("**/functions/v1/contract-access",route=>{
    const p=route.request().postDataJSON();calls.push(p.action);
    if(p.action==="ownership_file"||p.action==="file")return route.fulfill({status:200,contentType:"application/pdf",body:pdf});
    const fixtures={login:{access_token:"dummy",refresh_token:"dummy",expires_at:Date.now()/1000+3600,account},session:account,layouts:{revision:"0",layouts:{}},paper_fields:{},agent_directory:[],alerts:[],forms_list:[],form_sellers:[],layout_revision:"0",diagnostic_report:true,
     list:[{record,printed:data,version:1,revision,issuedAt:at,signed}],ownership_list:[row],read:{config,history:[],signed},
     ownership_open:{id:unit,revision,company,branch,date:data.contractDate,number:"71",signed,standalone:true,title,fields,pages:[{id:12001,model:root,values:{buyer:name}},{id:100000001,model:attachment,qr,values:{vin:"TEST-Q"}}]}};
    return Object.hasOwn(fixtures,p.action)?route.fulfill({json:fixtures[p.action]}):route.fulfill({status:404,json:{error:"unexpected "+p.action}});
   });
   await page.goto(web.url);await page.locator("[name=username]").fill(department);await page.locator("[name=password]").fill("dummy");await page.getByRole("button",{name:"تسجيل الدخول",exact:true}).click();
   await page.waitForFunction(()=>typeof startReady!=="undefined"&&startReady);
   if(department==="contracts"){
    config=await page.evaluate(({root,attachment})=>{
     const c=clone(cfg),scope="book:12001",layout=c.design.documentLayouts[scope]||{pages:c.design.pages};
     layout.pages=[...layout.pages.filter(p=>![root.id,attachment.id].includes(p.id)),root,attachment];
     c.design.documentLayouts[scope]=layout;return c;
    },{root,attachment});
    await page.getByRole("navigation",{name:"قسم الأرشيف"}).getByRole("button",{name:"نقل الملكية",exact:true}).click();
   }
   const open=page.locator("#salesWorkspace").getByRole("button",{name,exact:true}),dlg=page.locator("#archiveViewer"),papers=dlg.locator("#archiveViewBody > .paper");
   await open.click();await papers.nth(1).waitFor({timeout:15000});
   assert.deepEqual(await papers.evaluateAll(rows=>rows.map(r=>r.dataset.page)),["12001","100000001"]);
   assert.equal(await papers.first().locator("[data-issued]").count(),0);assert.equal(await papers.last().locator("[data-issued]").getAttribute("data-issued"),qr);
   if(department==="agent"){assert(await dlg.locator("#viewPrint").isHidden());assert(await dlg.locator("#viewSave").isHidden());}
   await dlg.locator("#viewClose").click();signed=true;await open.click();
   if(department==="agent"){
    await dlg.locator("canvas").nth(1).waitFor();assert.equal(await dlg.locator("iframe").count(),0);
    assert(!calls.includes("file")&&!calls.includes("read")&&!calls.includes("list"));assert(calls.includes("ownership_file"));
    await page.emulateMedia({media:"print"});assert(await dlg.isHidden());await page.emulateMedia({media:"screen"});
   }else{await dlg.locator("iframe").waitFor();assert(calls.includes("file"));assert(await dlg.locator("#viewPrint").isVisible());}
   await dlg.locator("#viewClose").click();assert.deepEqual(errors,[]);await page.close();
  }
  console.log("PASS archive name opens both original sheets or the signed scan; agents view both without print controls or access to the contract API");
 }finally{await browser.close();await web.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
