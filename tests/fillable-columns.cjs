const assert=require("node:assert/strict"), {chromium}=require("playwright");
const serve=require("./server.cjs");
(async()=>{
  const server=await serve(require("path").resolve(process.env.CONTRACT_TEST_BUILD||"dist"),{sampleFaces:"missing"});
  const browser=await chromium.launch({channel:process.env.TEST_BROWSER_CHANNEL||"msedge"});
  try{
    const page=await browser.newPage({viewport:{width:1520,height:990}});
    page.setDefaultTimeout(9000);
    const errors=[];page.on("pageerror",e=>errors.push(e.message));
    await page.goto(server.url);await page.waitForFunction(()=>typeof startReady!=="undefined"&&startReady);
    await page.evaluate(async()=>{
      if($("setupDialog").open)$("setupDialog").close();
      await Services.createContract(4);await App.enter();SmartTables.wizard();
    });
    const dialog=page.locator(".smart-dialog");
    for(const box of await dialog.locator("[data-column]").all())await box.uncheck();
    for(const [name,code] of [["رقم الشاصي","VIN"],["اللون","PAINT"]]){
      await dialog.locator(".smart-add-column").click();
      const cell=dialog.locator(".smart-column").last();
      await cell.locator("[data-caption]").fill(name);await cell.locator("[data-binding]").fill(code);
    }
    const code=dialog.locator("[data-binding]").last();
    for(const bad of ["VIN","VIN1","buyer","constructor"]){
      await code.fill(bad);await dialog.locator(".save-table").click();
      assert(await dialog.locator(".smart-error").innerText());
    }
    await code.fill("PAINT");await dialog.locator("[name=numbered]").check();
    if(process.env.AGENCY_SAMPLES){
      await code.blur();
      await dialog.screenshot({path:process.env.AGENCY_SAMPLES+"/table-options.png"});
    }
    await dialog.locator(".save-table").click();
    const id=await page.evaluate(()=>{
      const n=App.selected()[0];
      const text=App.create("text");text.html="{{VIN}} | {{VIN1}} | {{PAINT2}}";
      text.y=54;App.render();return n.id;
    });
    assert.equal(await page.locator("#bookInput-VIN1").count(),0);
    await page.evaluate(()=>{cfg.design=clone(App.scene);App.leave();Workbench.form();});
    const cell=(name,n)=>page.locator('.table-entry input[aria-label="'+name+' '+n+'"]');
    const paste=async(input,text,html="")=>input.evaluate((el,[text,html])=>{
      el.focus();const clip=new DataTransfer();clip.setData("text/plain",text);
      if(html)clip.setData("text/html",html);
      el.dispatchEvent(new ClipboardEvent("paste",{clipboardData:clip,cancelable:true,bubbles:true}));
    },[text,html]);
    await paste(cell("رقم الشاصي",1),"V01\tأبيض\r\nV02\tأسود\r\nV03\tأحمر\r\n");
    assert.equal(await cell("اللون",3).inputValue(),"أحمر");
    await page.evaluate(()=>{
      const clipboard=text=>({getData:type=>type==="text/plain"?text:""});
      for(const sample of ["x".repeat(2000001),"a\t"+"b".repeat(501),"a\tb\tc","a\nb\nc\nd"]){
        let rejected=false;
        try{SmartTables.clipboardRows(clipboard(sample),2,2);}catch{rejected=true;}
        if(!rejected)throw Error("oversized table was accepted");
      }
    });
    if(process.env.AGENCY_SAMPLES)await page.locator(".table-entry").screenshot({path:process.env.AGENCY_SAMPLES+"/entry.png"});
    assert.deepEqual(await page.evaluate(()=>[ctx.VIN,ctx.VIN1,ctx.PAINT2]),["V01","V02","أحمر"]);
    await paste(cell("رقم الشاصي",2),"V22\nV33");
    await paste(cell("رقم الشاصي",1),"V11\tرمادي");
    await paste(cell("اللون",2),"",'<table><tr><td>ذهبي</td></tr><tr><td>أزرق</td></tr></table>');
    assert.equal(await cell("رقم الشاصي",3).inputValue(),"V33");
    assert.equal(await cell("اللون",2).inputValue(),"ذهبي");
    const saved=await page.evaluate(id=>{
      const packed=normalizeData(JSON.parse(ContractFiles.pack(d)).data);
      const copy=clone(packed);
      const key=Object.keys(copy.tableData[id][0]).find(k=>copy.tableData[id][0][k]==="V11");
      copy.tableData[id][0][key]="NEW";
      const changed=Services.fingerprint(copy)!==Services.fingerprint(packed);
      d=packed;render();
      return {changed,values:[ctx.VIN,ctx.VIN1,ctx.VIN2,ctx.PAINT,ctx.PAINT2]};
    },id);
    assert.deepEqual(saved,{changed:true,values:["V11","V22","V33","رمادي","أزرق"]});
    assert.match(await page.locator("#pages .smart-node").last().textContent(),/V33/);
    await page.locator(".table-entry button[aria-label='حذف السطر 2']").click();
    assert.deepEqual(await page.evaluate(()=>[ctx.VIN,ctx.VIN1,ctx.PAINT1]),["V11","V33","أزرق"]);
    await paste(cell("رقم الشاصي",1),"S01\t{{company}}");
    assert.match(await page.locator("#pages .smart-node").last().textContent(),/\{\{company\}\}/);
    await paste(cell("رقم الشاصي",1),Array.from({length:50},(_,i)=>"S"+i+"\tأبيض").join("\n"));
    assert(await page.locator("#pages .smart-node").count()>=2);
    assert.equal(await page.evaluate(()=>ctx.VIN49),"S49");
    await page.evaluate(()=>{document.activeElement.blur();App.enter();});
    await page.waitForFunction(()=>App.mode==="design");
    await page.evaluate(id=>SmartTables.wizard(App.node(id)),id);
    await dialog.locator(".smart-column:visible [data-caption]").first().fill("شاصي المركبة");
    await dialog.locator(".smart-column:visible").last().getByRole("button",{name:"تقديم العمود"}).click();
    await dialog.locator(".save-table").click();
    await page.evaluate(()=>{cfg.design=clone(App.scene);App.leave();Workbench.form();});
    assert.equal(await cell("شاصي المركبة",1).inputValue(),"S0");
    assert.equal(await page.locator(".table-entry tbody input").first().inputValue(),"أبيض");
    assert.equal(await page.evaluate(()=>ctx.VIN1),"S1");
    assert.deepEqual(errors,[]);
    console.log("PASS authored tables, variable validation, paste matrix/row/column/HTML, JSON, row removal, pagination");
  }finally{await browser.close();server.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
