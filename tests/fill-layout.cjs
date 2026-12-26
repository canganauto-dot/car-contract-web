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
      const sizes=await paper.evaluate(el=>["buyerId","buyerIdDate"].map(k=>{
        const field=el.querySelector('[data-key='+k+']');
        return (field.closest(".paper-date")||field).getBoundingClientRect().toJSON();
      }));
      assert(sizes.every(r=>r.width>38&&r.height>8));
      assert(Math.min(sizes[0].right,sizes[1].right)-Math.max(sizes[0].left,sizes[1].left)<2);
    }
    await page.setViewportSize({width:1440,height:900});
    await selectDocument(page,"archiveContractType","exchange");
    assert(await paper.locator('[data-key=oldCar]').isVisible());
    await selectDocument(page,"archiveContractType","external");
    assert(await paper.locator('[data-key=externalSellerCompany]').isVisible());
    async function enter(key,value) {
      const input=paper.locator('[data-key="'+key+'"]');
      await input.fill(value);await input.press("Tab");
    }
    for(const key of ["externalSellerCompany","externalBuyerCompany"])
      await paper.locator('[data-key="'+key+'"]').selectOption("");
    await enter("externalBuyer","مشتري خارجي");
    await enter("externalBuyerPhone","07700000001");
    await enter("externalSeller","بائع خارجي");
    await selectDocument(page,"archiveContractType","installment");
    assert.equal(await paper.locator('[data-key=buyer]').inputValue(),"");
    await enter("buyer","المشتري الحالي");
    await enter("buyerPhone","07700000002");
    await enter("guarantor","كفيل الأقساط");
    await selectDocument(page,"archiveContractType","cash");
    assert.equal(await paper.locator('[data-key=guarantor]').count(),0);
    const info=await page.evaluate(()=>{
      const issued=Services.issueSnapshot(true).data;
      const json=JSON.parse(ContractFiles.pack(d)).data;
      return [issued,json].map(v=>[v.buyer,v.buyerPhone,v.externalBuyer||"",v.externalSeller||"",v.externalBuyerPhone||"",v.guarantor||""]);
    });
    for(const customer of info)assert.deepEqual(customer,["المشتري الحالي","07700000002","","","",""]);
    console.log("PASS active parties only after external, installment and cash transitions, print and JSON");
    const historical=await page.evaluate(async()=>{
      const covered={...fresh(),contractType:"installment",total:"10000000",deposit:"0",count:"3",payment:"5000000",
         contractDate:"2026-12-17",firstDate:"2027-01-17",firstAuto:false};
      const old=normalizeData(covered,{archived:true}),freshCopy=normalizeData(old);
      const archived=calculate(old),edited=calculate(freshCopy);
      // Prior instalments covering the balance now trigger a warning. Missing
      // the actual payment amount must still block a new draft before printing.
      const invalid={...covered,payment:"0"};
      let blocked=false;
      try{await ArchiveOutput.verifyDrafts([{kind:"draft",data:invalid}],true);}catch(e){blocked=e.message.includes("قيمة الأقساط");}
      const previous={...d};
      d.contractDate="2026-10-01";
      Services.dateChanged("2026-10-02");
      const retained=receivedDate(d);
      Object.assign(d,previous);
      const imported=normalizeData({...covered,depositDate:"2026-12-16",depositAuto:undefined});
      return [archived.last,edited.last,edited.errors.length,edited.omitFinalAmount,edited.lastDate,
        edited.installmentWarning.includes("17/03/2027"),blocked,retained,"depositDate" in imported];
    });
    assert.deepEqual(historical,[5000000,0,0,true,"2027-03-17",true,true,"2026-10-02",false]);
    console.log("PASS historical overage retained, invalid new schedule blocked, legacy receipts preserved and obsolete receipt dates stripped from active drafts");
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
    assert.equal(await page.locator("#bookSection-parties .book-row-title").textContent(),"المخوّل بالقيادة");
    const bookBuyer=page.locator("#bookInput-buyer");
    const original=await bookBuyer.elementHandle();
    await bookBuyer.fill("اسم تجريبي"); await bookBuyer.press("Tab");await settle();
    assert(await original.evaluate(node=>node.isConnected && node===document.getElementById(node.id)));
    assert.equal(await page.evaluate(()=>d.buyer),"اسم تجريبي");
    await selectDocument(page,"bookType","12001");
    assert.deepEqual(await page.locator("#bookSection-parties .book-row-title").allTextContents(),["المشتري القديم","الزبون الجديد"]);
    await selectDocument(page,"bookType","12002");
    assert.equal(await page.locator("#bookSection-document .book-row-title").last().textContent(),"تاريخ انتهاء الاستخدام");
    await page.evaluate(()=>{(cfg.design.bookFillOrders||={})["book:0"]=["vin","color","buyer"];});
    await selectDocument(page,"bookType","0");
    assert.deepEqual(await page.locator("#bookFields > .book-entry-section h2").allTextContents(),["بيانات الكتاب","الأطراف","المركبة","الملاحظات"]);
    assert.equal(await page.locator("#bookInput-cashTransferNote").count(),1);
    for(const width of [1440,390]){
      await page.setViewportSize({width,height:900});
      const geometry=await page.locator("#bookFields").evaluate(host=>{
        const rects=[...host.querySelectorAll("label")].map(l=>l.getBoundingClientRect()).filter(r=>r.width&&r.height);
        return rects.length>0&&rects.every((r,i)=>rects.every((s,j)=>i===j||Math.min(r.right,s.right)-Math.max(r.left,s.left)<1||Math.min(r.bottom,s.bottom)-Math.max(r.top,s.top)<1));
      });
      assert(geometry,"book entry rows overlap or are missing at "+width);
    }
    await page.setViewportSize({width:1440,height:900});
    await page.evaluate(()=>FillLayout.open());
    const edit=page.locator(".book-order-editor");
    await edit.getByRole("button",{name:"إضافة خانة"}).click();
    const added=edit.locator('[data-key^=field_]').last(),key=await added.getAttribute("data-key");
    await added.getByRole("textbox").fill("المستلم");await added.getByRole("combobox").selectOption("parties");
    await edit.getByRole("button",{name:"اعتماد الترتيب"}).click();
    await edit.waitFor({state:"detached"});
    const input=page.locator("#bookInput-"+key);
    await input.fill("قيمة الكتاب");await input.press("Tab");
    assert.equal(await page.evaluate(key=>context()[key],key),"قيمة الكتاب");
    assert.equal(await input.locator("..").locator("span").first().textContent(),"المستلم");
    await selectDocument(page,"bookType","4");assert.equal(await input.count(),0);
    await selectDocument(page,"bookType","0");assert.equal(await input.count(),1);
    await page.evaluate(()=>{d.buyer="اسم خاص لا يجوز طباعته";BlankModel.open();});
    const blank=page.getByRole("dialog",{name:"طباعة نموذج فارغ"});
    await blank.locator('[name="scope"]').selectOption("contract:installment");
    const pages=blank.locator(".blank-options input");
    assert(await pages.count()>1);
    assert(!await blank.locator(".blank-options").textContent().then(t=>t.includes("اسم خاص لا يجوز طباعته")));
    await blank.locator('[name="all"]').uncheck();assert(await blank.locator('[name=print]').isDisabled());
    await pages.nth(1).check();
    const selectedId=await pages.nth(1).locator("..").locator(".paper").getAttribute("data-page");
    assert(selectedId);
    for (const mode of ["simplex","duplex"]) {
      await blank.locator('[name="sides"]').selectOption(mode);
      await page.evaluate(()=>{
        window.blankOutput=null;
        const dlg=document.querySelector(".blank-model");
        new MutationObserver((_,o)=>{
          const frame=dlg.querySelector("iframe");
          if(!frame)return;
          frame.contentWindow.print=()=>window.blankOutput=[...frame.contentDocument.querySelectorAll(".paper")]
            .map(p=>p.dataset.blank==="true"&&p.childElementCount===0?"blank":p.dataset.page);
          o.disconnect();
        }).observe(dlg,{childList:true});
      });
      await blank.locator('[name=print]').click();
      await page.waitForFunction(()=>Array.isArray(window.blankOutput));
      assert.deepEqual(await page.evaluate(()=>window.blankOutput),mode==="simplex"?[selectedId]:[selectedId,"blank"]);
    }
    await blank.locator('[name="scope"]').selectOption("book:12001");
    assert(await pages.count()>=1);assert.equal(await blank.locator("[data-qr-payload]").count(),0);
    await blank.getByRole("button",{name:"إغلاق"}).click();
    assert.equal(await page.evaluate(()=>d.buyer),"اسم خاص لا يجوز طباعته");
    if(await page.locator("#settingsDrawer").isVisible())await page.locator("#closeSettings").click();
    const source=await page.evaluate(()=>({kind:"printed",id:"printed:"+d.recordId,data:clone(d),updatedAt:Date.now()}));
    await page.evaluate(async entry=>{
      window.print=()=>{window.copyPrinted=d.recordId;};
      Feedback.ask=async()=>true;
      // The standalone local host has no verification service. QR issuance
      // itself is covered by the hosted and offline ownership suites.
      DocumentQR.issueSelected=async()=>{};
      await Archive.rewrite(entry);
    },source);
    await page.locator("#printShortcut").click();
    await page.getByRole("button",{name:"طباعة بعدد جديد",exact:true}).click();
    await page.waitForFunction(id=>d.recordId!==id,source.data.recordId);
    await page.waitForFunction(()=>window.copyPrinted===d.recordId);
    const copy=await page.evaluate(()=>({number:d.number,buyer:d.buyer,book:d.standaloneBook}));
    assert.notEqual(copy.number,source.data.number);assert.equal(copy.book,source.data.standaloneBook);assert.equal(copy.buyer,source.data.buyer);
    await page.evaluate(entry=>Archive.rewrite(entry),source);
    await page.locator("#printShortcut").click();
    const choices=page.locator("#archiveRewriteActions");
    for(const label of ["طباعة واستبدال","تصدير فقط","تصدير JSON"])assert(await choices.getByRole("button",{name:label,exact:true}).isVisible());
    await choices.getByRole("button",{name:"رجوع"}).click();
    await page.waitForFunction(id=>d.recordId===id,source.data.recordId);
    assert.deepEqual(await page.evaluate(()=>[d.number,d.rewriteRevision]),[source.data.number,String(source.updatedAt)]);
    assert.deepEqual(errors,[]);
    console.log("PASS books preserve inputs and isolate title and field order across book types");
  } finally {
    if(browser)await browser.close();
    web.close();
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
