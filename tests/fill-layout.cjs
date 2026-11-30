const selectDocument=require("./select-document.cjs");
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");
const serve = require("./server.cjs");

(async () => {
  const web = await serve(process.env.CONTRACT_TEST_BUILD || path.resolve(__dirname, "../dist"));
  let browser;
  try {
    browser = await chromium.launch({channel:"msedge"});
    const page = await browser.newPage({viewport:{width:1440,height:900}});
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(web.url);
    await page.waitForFunction(() => startReady);
    if (await page.locator("#setupDialog").isVisible()) {
      await page.locator("#setupBranch").fill("الدورة");
      await page.locator("#setupOrganizer").fill("اختبار تجريبي");
      await page.locator("#setupTitle").fill("موظف العقود");
      await page.locator("#setupForm button").click();
      await page.locator("#setupDialog").waitFor({state:"hidden"});
    }
    await page.evaluate(async () => {await Services.createContract(); await document.fonts.ready;});
    const panel=page.locator(".fill-layout-panel");
    const settle=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    const paper=page.locator("#contractPaper");
    for(const width of [1440,1100,390]){
      await page.setViewportSize({width,height:900});const id=paper.locator('[data-key=buyerId]');
      await id.fill("123456789");await id.press("Tab");await settle();
      assert.equal(await id.inputValue(),"123456789");
      assert.equal(await paper.locator('[data-key=formFees]').count(),1);
      assert.equal(await page.locator("#cards").isVisible(),false);
      const sizes=await paper.evaluate(el=>["buyerId","buyerIdDate"].map(k=>el.querySelector('[data-key='+k+']').getBoundingClientRect().toJSON()));
      assert(sizes.every(r=>r.width>38&&r.height>8));
      assert(Math.min(sizes[0].right,sizes[1].right)-Math.max(sizes[0].left,sizes[1].left)<2);
    }
    await page.setViewportSize({width:1440,height:900});
    await selectDocument(page,"archiveContractType","exchange");
    assert(await paper.locator('[data-key=oldCar]').isVisible());
    await selectDocument(page,"archiveContractType","external");
    assert(await paper.locator('[data-key=externalSellerCompany]').isVisible());
    await selectDocument(page,"archiveContractType","cash");
    assert.equal(await paper.locator('[data-key=guarantor]').count(),0);
    const switchResult=await page.evaluate(async()=>{
      const select=$("archiveContractType");
      select.value="exchange";const first=select.onchange({target:select});
      select.value="external";const last=select.onchange({target:select});
      const signalled=$("taskProgress").hasAttribute("data-transition")&&getComputedStyle($("taskProgress")).display!=="none";
      await Promise.all([first,last]);
      return {signalled,type:d.contractType,finished:!$("taskProgress").hasAttribute("data-transition")};
    });
    assert.deepEqual(switchResult,{signalled:true,type:"external",finished:true});
    console.log("PASS rapid contract type changes give immediate feedback and render the last selection");
    const preview=await page.evaluate(async()=>{
      const select=$("archiveContractType");select.value="installment";
      const change=select.onchange({target:select});
      while(!DocumentInk.batch&&Activity.foreground.has("contract-type"))await new Promise(requestAnimationFrame);
      const yielded=!!$("pages").querySelector("[data-inking]");
      DocumentInk.drain();
      const finalized=!$("pages").querySelector("[data-inking]")&&!!$("pages").querySelector(".document-ink");
      await change;
      return {yielded,finalized};
    });
    assert.deepEqual(preview,{yielded:true,finalized:true});
    console.log("PASS the browser receives a frame during contract rendering and print can finish the ink immediately");

    await page.evaluate(()=>Workbench.start(4));
    assert.deepEqual(await page.locator("#bookFields > .book-entry-section h2").allTextContents(),["بيانات الكتاب","الأطراف","المركبة"]);
    assert.equal(await page.locator("#bookSection-parties .entry-caption").textContent(),"المخوّل بالقيادة");
    const bookBuyer=page.locator("#bookInput-buyer");
    const original=await bookBuyer.elementHandle();
    await bookBuyer.fill("اسم تجريبي"); await bookBuyer.press("Tab");await settle();
    assert(await original.evaluate(node=>node.isConnected && node===document.getElementById(node.id)));
    assert.equal(await page.evaluate(()=>d.buyer),"اسم تجريبي");
    await selectDocument(page,"bookType","12001");
    assert.deepEqual(await page.locator("#bookSection-parties .entry-caption").allTextContents(),["المشتري القديم","الزبون الجديد"]);
    await selectDocument(page,"bookType","12002");
    assert.equal(await page.locator("#bookSection-document .entry-caption").last().textContent(),"تاريخ انتهاء الاستخدام");
    await page.evaluate(()=>{(cfg.design.bookFillOrders||={})["book:0"]=["vin","color","buyer"];});
    await selectDocument(page,"bookType","0");
    assert.deepEqual(await page.locator("#bookFields > .book-entry-section h2").allTextContents(),["بيانات الكتاب","الأطراف","المركبة","الملاحظات"]);
    assert.equal(await page.locator("#bookInput-cashTransferNote").count(),1);
    await page.evaluate(()=>FillLayout.open());
    await panel.getByRole("button",{name:"+ حافظة",exact:true}).click();
    const bookGroup=await page.evaluate(()=>FillLayout.selected.slice("section:".length));
    await panel.getByRole("button",{name:"+ خانة",exact:true}).click();
    const bookField=await page.evaluate(()=>FillLayout.selected);
    await panel.getByRole("button",{name:"اعتماد",exact:true}).click();
    await panel.waitFor({state:"detached"});
    const heading=page.locator("#"+bookGroup+" .card-heading");
    await heading.click();
    await page.waitForFunction(id=>$(id).closest(".section-inner").inert,bookField);
    await heading.click();
    await page.waitForFunction(id=>!$(id).closest(".section-inner").inert,bookField);
    await page.locator("#"+bookField).fill("قيمة الكتاب");
    await page.locator("#"+bookField).press("Tab");
    assert.equal(await page.evaluate(key=>context()[key],bookField),"قيمة الكتاب");
    await page.evaluate(()=>{
      (cfg.design.fieldRegistry ||= {}).testScoped={scope:"book:0",source:"input",label:"اختبار"};
      (d.bookValues ||= {}).testScoped="خاص بنقل الملكية";
    });
    await selectDocument(page,"bookType","4");
    assert.equal(await page.locator("#"+bookGroup).count(),0);
    assert.equal(await page.evaluate(()=>context().testScoped),undefined);
    await selectDocument(page,"bookType","0");
    assert.equal(await page.evaluate(()=>context().testScoped),"خاص بنقل الملكية");
    assert.equal(await page.locator("#"+bookField).count(),1);
    assert.deepEqual(errors,[]);
    console.log("PASS books preserve inputs and isolate custom collapsible groups across book types");
  } finally {
    if(browser)await browser.close();
    web.close();
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
