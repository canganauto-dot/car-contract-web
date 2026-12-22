const assert=require("node:assert/strict");
const {chromium}=require("playwright");
const serve=require("./server.cjs");

(async()=>{
  const web=await serve(process.env.CONTRACT_TEST_BUILD||"dist");
  const browser=await chromium.launch({channel:process.env.TEST_BROWSER_CHANNEL||"msedge"});
  try{
    const page=await browser.newPage({viewport:{width:1420,height:940}}),errors=[];
    page.setDefaultTimeout(7000);
    page.on("pageerror",e=>errors.push(e.message));
    await page.goto(web.url);await page.waitForFunction(()=>startReady);
    await page.evaluate(async()=>{
      if($("setupDialog").open)$("setupDialog").close();
      await Services.createContract();
      await VariableStudio.open("settlementSummary");
    });
    const dialog=page.locator("#variableStudio"),field=k=>dialog.locator('[name="'+k+'"]');
    const part=field("settlementPart"),text=field("text"),preview=dialog.locator("[data-place=output]");
    const save=async()=>{
      assert.equal(await field("save").isEnabled(),true,await field("status").textContent());
      await field("save").click();
      await page.waitForFunction(()=>!document.querySelector("#variableStudio .vs-body").inert);
      assert.match(await field("status").textContent(),/حُفظ/);
    };
    const choose=async key=>{
      await part.selectOption(key);
      assert.equal(await part.inputValue(),key);
      assert(!((await text.inputValue()).includes("{{value}}")));
      assert(!await page.locator("#feedbackDialog").isVisible());
    };
    assert.equal(await field("key").inputValue(),"settlementSummary");
    await field("documentFilter").selectOption("book:184105");
    await field("sheetFilter").selectOption("0");
    await field("search").fill("طريقة السداد");
    await dialog.locator('[data-key="settlementSummary"]').click();
    assert.equal(await text.inputValue(),"خلال يومين من تاريخ توقيع");
    await text.fill("خلال ثلاثة أيام من توقيع التسوية");await save();
    await choose("settlementInstallments");
    assert.match(await text.inputValue(),/أقساط شهرية/);
    assert.match(await preview.textContent(),/1,000,000/);
    const terms="يبدأ السداد في {{settleStart}} بمبلغ {{settlePayment}}، والعدد {{settleCount}}، وآخرها {{settleLast}} في {{settleEnd}}";
    await text.fill(terms);
    await text.evaluate(t=>{const i=t.value.indexOf("settleLast");t.focus();t.setSelectionRange(i,i+2);});
    await field("bold").click();await save();
    await choose("settlementSingle");
    assert.doesNotMatch(await text.inputValue(),/القسط الاعتيادي/);
    await choose("settlementPayments");
    assert.match(await preview.textContent(),/دفعة 2/);
    await text.fill("عدد الدفعات {{settleCount}}، {{settleRows}}الأخيرة {{settleLast}} في {{settleEnd}}");await save();
    await choose("settleRows");
    await text.fill("بتاريخ {{settleDate}} تُسدّد {{settleLabel}} بمبلغ {{settleAmount}}.");
    assert.match(await preview.textContent(),/دفعة 1 بمبلغ 500,000/);await save();
    await choose("settlementInstallments");assert.equal(await text.inputValue(),terms);
    if(process.env.STUDIO_SCREENSHOT)await dialog.screenshot({path:process.env.STUDIO_SCREENSHOT});
    await field("close").click();
    await page.evaluate(async()=>{
      await Workbench.start(184105);
      Object.assign(d,{buyer:"زبون اختباري",total:"10000000",count:"3",payment:"3000000",firstDate:"2027-04-01"});
      render();
    });
    const output=page.locator("#settlementTotals");
    assert.equal(await output.textContent(),"خلال ثلاثة أيام من توقيع التسوية");
    const mode=label=>page.locator(".settlement-controls").getByRole("button",{name:label,exact:true}).click();
    await mode("أقساط شهرية");
    const line="يبدأ السداد في 01/04/2027 بمبلغ 3,000,000، والعدد 3، وآخرها 4,000,000 في 01/06/2027";
    await page.waitForFunction(s=>ctx.settlementSummary===s,line);
    assert.equal(await output.textContent(),line);
    assert(await page.evaluate(()=>ctx[VariableRules.ink].settlementSummary.some(r=>r.bold&&r.text==="4,000,000")));
    const result=await page.evaluate(()=>{
      d.payment="2000000";d.bookValues.settlementText="ملاحظة تخص هذا الكتاب {{buyer}}";
      render();
      const pages=ArchiveOutput.papers({kind:"draft",data:clone(d)},true,true,"simplex");
      return {summary:ctx.settlementSummary,printed:pages.textContent,rows:BookModels.repayment(d).rows.map(r=>r.value),
        rules:JSON.stringify(VariableRules.rules()),extra:$("bookFields").querySelectorAll('[id^="bookInput-settle"]').length};
    });
    assert.match(result.summary,/6,000,000/);assert.match(result.summary,/\{\{buyer\}\}/);
    assert.match(result.printed,/يبدأ السداد/);assert.match(result.printed,/6,000,000/);
    assert.deepEqual(result.rows,[2000000,2000000,6000000]);assert.equal(result.extra,0);
    assert.doesNotMatch(result.rules,/زبون اختباري|ملاحظة تخص|6,000,000/);
    const sample=await page.evaluate(()=>{
      d.bookValues={settlementMode:"payments"};
      d.extras=["2027-06-02","2027-05-02","2027-04-02"].map((date,i)=>({date,amount:["7000000","2000000","1000000"][i],enabled:true}));
      const multiple=context().settlementSummary;
      d.extras=[{date:"2027-05-01",amount:"10000000",enabled:true}];
      const single=context().settlementSummary;
      d.bookValues={settlementText:"نص يدوي خاص"};const manual=context().settlementSummary;
      d.bookValues={settlementMode:"installments"};d.count="1";d.extras=[];
      return [multiple,single,manual,context().settlementSummary];
    });
    assert.equal(sample[0],"عدد الدفعات 3، بتاريخ 02/04/2027 تُسدّد دفعة 1 بمبلغ 1,000,000. بتاريخ 02/05/2027 تُسدّد دفعة 2 بمبلغ 2,000,000. الأخيرة 7,000,000 في 02/06/2027");
    assert.equal(sample[1],"عدد الدفعات 1، الأخيرة 10,000,000 في 01/05/2027");
    assert.equal(sample[2],"نص يدوي خاص");assert.doesNotMatch(sample[3],/القسط الاعتيادي|يبدأ السداد/);
    assert.match(sample[3],/10,000,000/);
    assert.deepEqual(await page.evaluate(()=>{
      const rule={source:"native",text:"قبل {{value}} بعد",marks:[{start:4,end:13,bold:true}]};
      const expanded=VariableStudio.editableText("settlementWaiverText",rule,"native");
      const old=VariableRules.resolve(variableBase(),calculate(d),{settlementSummary:rule});
      const hidden=VariableRules.resolve(variableBase(),calculate(d),{settlementWaiverText:{source:"native",text:"تنازل معدّل"}});
      return [expanded.text==="قبل "+BookModels.waiverText+" بعد",expanded.marks[0].end===4+BookModels.waiverText.length,
        old.values.settlementSummary.startsWith("قبل يسدّد"),hidden.values.settlementWaiverText];
    }),[true,true,true,""]);
    await page.reload();await page.waitForFunction(()=>startReady);
    await page.evaluate(()=>VariableStudio.open("settlementSummary"));
    await choose("settlementInstallments");assert.equal(await text.inputValue(),terms);
    assert.deepEqual(errors,[]);
    console.log("PASS editable settlement variants, live amounts, repeated sorted payments, preview and print");
  }finally{await browser.close();await web.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
