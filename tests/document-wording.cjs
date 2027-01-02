const assert=require("node:assert/strict");
const {chromium}=require("playwright");
const serve=require("./server.cjs");

(async()=>{
  const web=await serve(process.env.CONTRACT_TEST_BUILD||"dist",{sampleFaces:true});
  const browser=await chromium.launch({channel:process.env.TEST_BROWSER_CHANNEL||"msedge"});
  try{
    const page=await browser.newPage({viewport:{width:1320,height:920}}),errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    page.setDefaultTimeout(8000);
    await page.goto(web.url);await page.waitForFunction(()=>startReady);
    await page.evaluate(async()=>{
      if($("setupDialog").open)$("setupDialog").close();
      await Services.createContract();
      await VariableStudio.open("exchangePaymentText");
    });
    const signatures=await page.evaluate(()=>{
      const label=(id,agent,html="{{agent}}",tokenRich=null)=>
        documentTextContent({id,html,tokenRich},{agent}).textContent.trim();
      const name="حسن كريم";
      return [
        label("sig-agent",name),label("cash-sig-agent",name),label("sig-agent",""),
        label("value-agent",name),label("cash-value-agent",name),
        label("sig-agent",name,"الوكيل: {{agent}}"),label("sig-agent",name,"توقيع {{agent}}"),
        label("sig-agent",name,""),label("sig-agent",name,"<b>{{ag</b>ent}}"),
        label("sig-agent",name,"",{token:"agent",runs:[{length:2,style:{color:"red"}},{length:7}]}),
        label("sig-agent","الوكيل: "+name)
      ];
    });
    assert.deepEqual(signatures,["الوكيل: حسن كريم","الوكيل: حسن كريم","","حسن كريم","حسن كريم",
      "الوكيل: حسن كريم","توقيع حسن كريم","","الوكيل: حسن كريم","الوكيل: حسن كريم","الوكيل: حسن كريم"]);
    const root=page.locator("#variableStudio"),field=name=>root.locator('[name="'+name+'"]');
    const text=field("text"),part=field("settlementPart");
    const save=async()=>{
      assert(await field("save").isEnabled(),await field("status").textContent());
      await field("save").click();
      await page.waitForFunction(()=>!document.querySelector("#variableStudio .vs-body").inert);
      assert.match(await field("status").textContent(),/حُفظ/);
    };
    const select=async key=>{
      await field("search").fill(key);
      await root.locator('[data-key="'+key+'"]').click();
      assert.equal(await field("key").inputValue(),key);
    };
    const choose=async key=>{
      await part.selectOption(key);assert.equal(await part.inputValue(),key);
      assert.doesNotMatch(await text.inputValue(),/\{\{value\}\}/);
    };
    assert.match(await text.inputValue(),/يدفع.*\{\{total\}\}/);
    await text.fill("{{exchangePaymentText}}");assert.match(await field("status").textContent(),/دائري/);
    await text.fill("الفرق {{total}} من {{payerTitle}} إلى {{payeeTitle}}");await save();
    await choose("swapPayment");
    await text.fill("بتاريخ {{itemDate}} يسدّد {{itemAmount}}");
    await text.evaluate(t=>{const i=t.value.indexOf("itemAmount");t.focus();t.setSelectionRange(i,i+3);});
    await field("bold").click();await save();
    await select("cashTransferNote");await choose("transferDueText");
    await text.fill("عند التحويل يسدّد {{remaining}}");await save();
    await select("externalBuyer");await choose("buyerDelegate");
    await text.fill("عن {{partyCompany}}، {{partyName}}");await save();
    await select("notes");await choose("purchasePayment");
    await text.fill("في {{itemDate}} مبلغ {{itemAmount}}");await save();
    await select("bankName");await choose("openBankName");
    await text.fill("مصرف التحقق");await save();
    await field("documentFilter").selectOption("book:184102");
    assert.equal(await part.inputValue(),"closeBankName");
    assert.equal(await text.inputValue(),"مصرف نور العراق الإسلامي");
    await field("documentFilter").selectOption("book:184101");
    assert.equal(await text.inputValue(),"مصرف التحقق");
    await field("documentFilter").selectOption("");
    await select("totalWords");await choose("totalWordsPhrase");
    await text.fill("فقط {{amountInWords}} دينار");await save();
    await select("scheduleLabel0");await choose("scheduleRegular");
    await text.fill("تسلسل {{itemNumber}}");await save();
    await select("schedulePage");await choose("schedulePagination");
    await text.fill("ورقة {{pageNumber}} من {{pageCount}}");await save();
    await select("warrantyService");await choose("deepalService");await text.fill("صيانة تجريبية");await save();
    await select("duration");await choose("termHalf");await text.fill("{{yearText}} وستة أشهر");await save();
    await select("company");
    const companyRows=root.locator("[data-place=rows] textarea");
    assert((await companyRows.first().inputValue()).includes("شركة"));
    assert.equal(await text.isVisible(),false);
    const second=await companyRows.nth(1).getAttribute("data-value");
    await companyRows.nth(1).fill("شركة ثانية للفحص");await save();
    const changed=await page.evaluate(()=>VariableRules.rules().company.values);
    assert.deepEqual(changed,{[second]:"شركة ثانية للفحص"});
    await select("buyerIdFrom");await text.fill("محل الإصدار الافتراضي");await save();
    await select("phaseFirstLine");await text.fill("صيغة أولى: {{phaseCount}} · {{phaseAmount}}");await save();
    await select("phaseSecondLine");await text.fill("صيغة ثانية: {{phaseSecondCount}} · {{payment}}");await save();
    await select("exchangePaymentText");await choose("swapPayment");
    if(process.env.STUDIO_SCREENSHOT)await root.screenshot({path:process.env.STUDIO_SCREENSHOT});
    await field("close").click();
    await page.evaluate(()=>Workbench.start(0));
    assert.equal(await page.locator("#bookInput-cashTransferNote").count(),1);
    assert.equal(await page.locator("#bookInput-total,#bookInput-deposit").count(),0);
    assert.deepEqual(await page.evaluate(()=>{
      d=fresh();const old=App.phasePreview;App.phasePreview=true;
      const papers=App.documentPages(ContractTemplates.scoped(cfg.design),true,id=>id===1).papers;
      App.phasePreview=old;
      const first=context().buyerIdFrom;d.buyerIdFrom="يدوي";
      return [first,context().buyerIdFrom,papers.textContent.includes("صيغة أولى"),papers.textContent.includes("صيغة ثانية")];
    }),["محل الإصدار الافتراضي","يدوي",true,true]);
    const results=await page.evaluate(()=>{
      d={...fresh(),contractType:"exchange",contractDate:"2026-12-15",firstDate:"2027-01-15",
        buyer:"زبون للفحص",total:"10000000",deposit:"1000000",count:"18",payment:"300000",brand:"deepal",
        extras:[{amount:"400000",enabled:true,date:"2027-01-22"},{amount:"500000",enabled:true,date:"2027-02-23"}]};
      const a=context(),stages=a.exchangePaymentText,output=documentTextContent({html:"{{exchangePaymentText}}"},a);
      const bold=a[VariableRules.ink].exchangePaymentText.filter(run=>run.bold).map(r=>r.text);
      const words=a.totalWords,term=a.duration,firstService=a.warrantyText;
      d.exchangePayer="0";d.brand="changan";d.extras[1].amount="700000";const b=context();
      d.contractType="cash";d.cashReceived="1000000";d.cashTransferLetter=d.cashPayAtTransfer=true;
      d.cashTransferNote="ملاحظة {{buyer}}";d.pages=[0,1];
      const transfer=TransferLetter.withNote(context()).cashTransferNote;
      const paper=ArchiveOutput.papers({kind:"draft",data:clone(d)},false,true,"simplex");
      const printed=paper.querySelector('[data-page="0"]')?.textContent||"";
      d.cashPayAtTransfer=false;
      const omitted=TransferLetter.withNote(context()).cashTransferNote;
      const company=cfg.companies[0];
      d.contractType="external";d.externalBuyerCompany=company.id;
      d.cashPayments=[{amount:"600000",date:"2027-07-15"}];d.notes="نص شخصي";
      const ext=context();
      d={...fresh(),standaloneBook:"12001",externalBuyer:"تاجر {{buyer}}"};
      const dealer=context().externalBuyer;
      d={...fresh(),standaloneBook:"184101"};
      const open=context().bankName;
      d.bookValues={bankName:"اختيار العميل"};const override=context().bankName;
      delete d.bookValues.bankName;d.standaloneBook="184102";const close=context().bankName;
      d={...fresh(),contractType:"installment",total:"900000",payment:"1000",deposit:"0",count:"120"};
      Schedule.entries=Schedule.rows(d);
      const view=id=>VariableRules.resolve({...variableBase(),...Schedule.values({id})},calculate(d)).values;
      const first=view(-1),second=view(-2);
      return {stages,paper:output.textContent,bold,words,term,firstService,secondService:b.warrantyText,modified:b.exchangePaymentText,
        transfer,printed,omitted,company:company.fullName||"شركة "+company.name,manager:company.manager,representative:ext.externalBuyer,
        notes:ext.notes,dealer,open,override,close,table:[first.schedulePage,first.scheduleLabel0,second.schedulePage,second.scheduleLabel0,second.scheduleLabel11,second.scheduleLabel12],
        rules:JSON.stringify(VariableRules.rules())};
    });
    assert.equal(results.paper,results.stages);
    assert.match(results.stages,/الفرق 10,000,000 من الطرف الثاني إلى الطرف الأول/);
    assert.match(results.stages,/22\/01\/2027 يسدّد 400,000، بتاريخ 23\/02\/2027 يسدّد 500,000/);
    assert.deepEqual(results.bold,["400,000","500,000"]);
    assert.match(results.modified,/من الطرف الأول إلى الطرف الثاني/);assert.match(results.modified,/700,000/);
    assert.equal(results.words,"فقط عشرة ملايين دينار");assert.equal(results.term,"سنة وستة أشهر");
    assert.match(results.firstService,/صيانة تجريبية/);assert.doesNotMatch(results.secondService,/صيانة تجريبية/);
    assert.equal(results.transfer,"عند التحويل يسدّد 9,000,000\nملاحظة {{buyer}}");
    assert.match(results.printed,/عند التحويل يسدّد 9,000,000/);
    assert.equal(results.omitted,"ملاحظة {{buyer}}");
    assert.equal(results.representative,"عن "+results.company+"، "+results.manager);
    assert.match(results.notes,/السداد: في 15\/07\/2027 مبلغ 600,000.* · نص شخصي/);
    assert.match(results.stages,/المتبقي: 9,000,000[\s\S]*400,000/);
    assert.equal(results.dealer,"تاجر {{buyer}}");
    assert.deepEqual([results.open,results.override,results.close],["مصرف التحقق","اختيار العميل","مصرف نور العراق الإسلامي"]);
    assert.deepEqual(results.table,["ورقة 1 من 2","تسلسل 1","ورقة 2 من 2","تسلسل 109","الأخير · 120",""]);
    assert.doesNotMatch(results.rules,/زبون للفحص|نص شخصي|اختيار العميل|9,000,000/);
    await page.reload();await page.waitForFunction(()=>startReady);
    await page.evaluate(()=>VariableStudio.open("exchangeStageIntro"));
    await choose("swapPayment");assert.equal(await text.inputValue(),"بتاريخ {{itemDate}} يسدّد {{itemAmount}}");
    assert.deepEqual(errors,[]);
    console.log("PASS editable contract and letter wording, variant selection, dates, print, schedule, literal input and persistence");
  }finally{await browser.close();await web.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
