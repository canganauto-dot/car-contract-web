const assert=require("node:assert/strict");
const path=require("node:path");
const {chromium}=require("playwright");
const serve=require("./server.cjs");

(async()=>{
  const web=await serve(process.env.CONTRACT_TEST_BUILD||"dist",{sampleFaces:true});
  const browser=await chromium.launch({channel:process.env.TEST_BROWSER_CHANNEL||"msedge"});
  try{
    const page=await browser.newPage({viewport:{width:1366,height:865}}),errors=[];
    page.on("pageerror",e=>{errors.push(e.message);console.error(e.stack);});
    page.setDefaultTimeout(6500);
    await page.goto(web.url);await page.waitForFunction(()=>startReady);
    await page.evaluate(async()=>{
      if($("setupDialog").open)$("setupDialog").close();
      await Services.createContract();
      Object.assign(d,{total:"1000000",deposit:"200000",payment:"100000",count:"7",warrantyYears:"5",brand:"deepal"});
      d.extras[0].amount="100000";render();
    });
    await page.locator("#settingsShortcut").click();
    await page.getByRole("button",{name:"المتغيرات",exact:true}).click();
    await page.getByRole("button",{name:"تحرير المتغيرات والمعادلات"}).click();
    const root=page.locator("#variableStudio"),field=name=>root.locator('[name="'+name+'"]');
    const output=root.locator('[data-place=output]');
    const save=async()=>{
      assert.equal(await field("save").isEnabled(),true,await field("status").textContent());
      await field("save").click();
      await page.waitForFunction(()=>!document.querySelector("#variableStudio .vs-body").inert);
      assert.match(await field("status").textContent(),/حُفظ/);
    };
    const select=async key=>{
      await field("search").fill(key);
      await root.locator('[data-key="'+key+'"]').click();
      assert.equal(await field("key").inputValue(),key);
    };
    const doc=field("documentFilter"),sheet=field("sheetFilter");
    const listed=()=>root.locator("[data-place=list] [data-key]").evaluateAll(items=>items.map(x=>x.dataset.key).sort());
    const expected=()=>page.evaluate(()=>{
      const root=$("variableStudio"),scope=root.querySelector("[name=documentFilter]").value,i=root.querySelector("[name=sheetFilter]").value;
      const pages=SheetLibrary.pages(scope);
      const page=pages[Number(i)],visible=documentVariables(page);
      if(page.nodes.some(n=>n.directory))for(const field of Object.keys(TransferLetter.contactFields))visible.add(field);
      return [...visible].filter(k=>VariableRules.validKey(k)&&k!=="customerPhoto").sort();
    });
    assert.ok(await sheet.isDisabled());
    await doc.selectOption("contract:installment");
    assert.ok((await sheet.locator("option").count())>3);
    await sheet.selectOption("0");
    assert.deepEqual(await listed(),await expected());
    await field("withDependencies").check();
    assert.ok((await listed()).includes("warrantyYears"));
    await field("withDependencies").uncheck();
    await sheet.selectOption("1");
    assert.deepEqual(await listed(),await expected());
    await doc.selectOption("contract:external");
    assert.ok((await sheet.locator("option").count())>=4);
    await doc.selectOption("book:0");
    assert.equal(await sheet.inputValue(),"");
    await sheet.selectOption("0");
    const book=await expected();
    assert.ok(book.includes("transferSulPhone"));
    assert.equal(await page.evaluate(()=>documentVariables(SheetLibrary.pages("book:0")[0]).has("transferSulPhone")),false);
    assert.deepEqual(await listed(),book);
    assert.ok(book.length>0);
    await field("search").fill("noSuchVariable123");
    assert.deepEqual(await listed(),[]);
    assert.ok(await root.locator("[data-place=empty]").isVisible());
    await field("search").fill("");
    assert.deepEqual(await listed(),book);
    await doc.selectOption("");
    await field("search").fill("الضمانوالصيانه");
    assert((await listed()).includes("warrantyText"));
    await select("warrantyText");await field("search").fill("");
    console.log("PASS document and sheet filters, direct and nested values, book change, empty and reset");
    assert.match(await output.textContent(),/ديبال/);
    assert.match(await field("text").inputValue(),/\{\{warrantyYears\}\}/);
    assert.equal(await root.locator("[data-place=deps] button").count(),2);
    const impact=root.locator("[data-place=impact]");
    await impact.locator("summary").click();
    await impact.locator('[data-scope="contract:installment"]').waitFor();
    assert.doesNotMatch(await impact.textContent(),/تعذّر فحص/);
    await impact.locator("summary").click();
    await field("text").evaluate(t=>{t.focus();const i=t.value.indexOf("warrantyYears");t.setSelectionRange(i,i+5);});
    await field("bold").click();await root.getByRole("button",{name:"أحمر",exact:true}).click();
    const preview=await output.locator("span").evaluateAll(nodes=>nodes.map(n=>[n.textContent,n.style.color,n.style.fontWeight,n.style.fontSize]));
    assert.deepEqual(preview,[["5","rgb(170, 36, 52)","700",""]]);
    if(process.env.STUDIO_SCREENSHOT)await page.screenshot({path:path.resolve("work/variables-desktop.png")});
    await save();
    const paper=await page.evaluate(()=>{
      d.warrantyYears="7";d.brand="changan";
      const ctx=context();
      const n={id:"warranty",fontSize:18,html:"قبل {{warrantyText}} بعد"};
      const el=documentTextContent(n,ctx);
      const rich=documentTextContent({...n,html:"<b>قبل {{warr</b>antyText}} بعد"},ctx);
      const token=documentTextContent({...n,html:"",tokenRich:{token:"warrantyText",runs:[{length:5},{length:4}]}},ctx);
      const ink=DocumentInk.runs(el,{size:18,weight:"400",color:"black"}).find(r=>r.text==="7");
      d.noWarranty=true;const empty=context().warrantyText;d.noWarranty=false;
      return {a:el.textContent,b:rich.textContent,ink,empty,token:token.querySelector("span span")?.textContent};
    });
    assert.match(paper.a,/شانجان/);assert.equal(paper.a,paper.b);assert.equal(paper.empty,"");
    assert.equal(paper.token,"7");assert.equal(paper.ink.style.size,18);assert.equal(paper.ink.style.weight,"700");
    console.log("PASS warranty, nested references, partial bold/color, unchanged size in paper ink and split tokens");
    await field("new").click();await field("label").fill("رسوم إضافية");await field("key").fill("testFees");
    await field("source").selectOption("input");await root.locator('[data-value=value]').fill("٢٠٬٠٠٠");await save();
    assert.equal(await page.locator('#contractPaper [data-key="bookValues.testFees"]').inputValue(),"٢٠٬٠٠٠");
    await field("new").click();await field("label").fill("الرصيد");await field("key").fill("net_value");
    await field("source").selectOption("formula");await field("format").selectOption("money");
    for(const invalid of ["total / 0","SUM(total,)","testFees + missingKey","window.alert(1)","net_value","ROUND(1,2,3)"]){
      await field("expression").fill(invalid);assert.equal(await field("save").isEnabled(),false,invalid);
    }
    await field("expression").fill("total - deposit - extras + testFees");
    assert.equal(await output.textContent(),"720,000");await save();
    await field("new").click();await field("label").fill("وصف المبلغ");await field("key").fill("testLine");
    await field("text").fill("المبلغ {{net_value}} {{buyer}}");await save();
    await field("new").click();await field("label").fill("ملخص المركبة");await field("key").fill("testSummary");
    assert.equal(await field("source").inputValue(),"text");
    assert(await field("add").isDisabled());
    assert.equal(await field("insert").locator('option[value=value]').count(),1);
    assert.equal(await field("insert").locator('optgroup option[value=testLine]').count(),1);
    const insert=async key=>{await field("insert").selectOption(key);await field("add").click();};
    await insert("value");
    assert.equal(await field("text").inputValue(),"{{value}}");
    assert(await field("save").isEnabled(),await field("status").textContent());
    const own=field("ownValue");
    await own.fill("أحمر");
    assert.equal(await output.textContent(),"أحمر");
    await field("source").selectOption("input");
    assert.equal(await root.locator('[data-value=value]').inputValue(),"أحمر");
    await root.locator('[data-value=value]').fill("أبيض");
    await field("source").selectOption("text");
    assert.equal(await field("text").inputValue(),"{{value}}");
    assert.equal(await output.textContent(),"أبيض");
    await own.fill("أحمر");
    await field("text").fill("لون {{value}} · {{vin}}");
    assert.match(await output.textContent(),/^لون أحمر · /);
    await field("text").fill("{{testSummary}}");
    assert.match(await field("status").textContent(),/دائري/);
    assert(await own.isHidden());
    await field("text").fill("لون {{value}} · {{vin}}");
    assert.equal(await own.inputValue(),"أحمر");
    await save();
    assert.equal(await own.inputValue(),"أحمر");
    const inputFor=key=>page.locator('#contractPaper [data-key="bookValues.'+key+'"]');
    assert.equal(await inputFor("testSummary").inputValue(),"أحمر");
    await field("new").click();await field("label").fill("بيانات المركبة");await field("key").fill("testDescription");
    await field("text").fill("{{testSummary}} · {{value}}");
    await own.fill("جديد");
    assert.match(await output.textContent(),/^لون أحمر · .* · جديد$/);
    if(process.env.STUDIO_SCREENSHOT)await page.screenshot({path:path.resolve("work/variables-self.png")});
    await save();
    await field("new").click();await field("label").fill("ملخص الطباعة");await field("key").fill("testPrinted");
    await field("text").fill("الشاصي ");
    await insert("vin");await page.keyboard.insertText(" · ");await insert("testLine");
    assert.equal(await field("text").inputValue(),"الشاصي {{vin}} · {{testLine}}");
    assert.match(await output.textContent(),/المبلغ 720,000/);
    await save();
    assert.equal(await inputFor("testPrinted").count(),0);
    await select("testFees");await field("text").fill("{{testPrinted}}");
    assert.match(await field("status").textContent(),/دائري/);
    await field("text").fill("{{value}}");await save();
    const dynamic=await page.evaluate(()=>{
      d.bookValues.testFees="10,000";d.buyer="<b>{{net_value}}</b>";d.vin="TESTVIN";
      const values=context(),body=documentTextContent({html:"{{testLine}}"},values);
      return [body.textContent,body.children.length,values.testPrinted];
    });
    assert.deepEqual(dynamic,["المبلغ 710,000 <b>{{net_value}}</b>",0,"الشاصي TESTVIN · المبلغ 710,000 <b>{{net_value}}</b>"]);
    await select("remaining");
    assert.equal(await field("expression").inputValue(),"total - deposit - extras");
    if(process.env.STUDIO_SCREENSHOT)await page.screenshot({path:path.resolve("work/variables-formula.png")});
    await field("expression").fill("total - deposit - extras + testFees");await save();
    assert.deepEqual(await page.evaluate(()=>[context().remainingWords===words(710000),calculate(d).remaining,context().remaining]),[true,700000,"710,000"]);
    await field("remove").click();await page.locator("#feedbackAccept").click();
    await page.waitForFunction(()=>context().remaining==="700,000");
    console.log("PASS editable formulas, chained form inputs, cycle and syntax checks, literal data, protected account balance, reset");
    await field("filter").selectOption("linkedRules");
    assert.ok((await listed()).includes("competentCourt"));
    await field("filter").selectOption("");
    await field("new").click();await field("label").fill("نص خاص");await field("key").fill("conditionalText");
    await field("text").fill("الأصل");await field("addCase").click();
    assert.ok(await field("save").isDisabled());
    const conditions=root.locator(".vs-case");
    const first=conditions.first().locator("select");
    const [company,other,vehicle]=await page.evaluate(()=>[cfg.companies[0].id,cfg.companies[1].id,"car:"+cfg.cars[0].id]);
    await first.nth(0).selectOption(company);await first.nth(1).selectOption(vehicle);
    await first.nth(2).selectOption("replace");await conditions.first().locator("textarea").fill("{{missingKey}}");
    assert.ok(await field("save").isDisabled());
    await conditions.first().locator("textarea").fill("تعديل {{value}}");
    await field("sampleCompany").selectOption(company);await field("sampleVehicle").selectOption(vehicle);
    assert.equal(await output.textContent(),"تعديل الأصل");
    await field("addCase").click();await conditions.last().locator("select").first().selectOption(company);
    await conditions.last().getByRole("button",{name:"تقديم الشرط"}).click();
    assert.equal(await output.textContent(),"مخفي وفق الشرط");
    await conditions.first().getByRole("button",{name:"تأخير الشرط"}).click();
    assert.equal(await output.textContent(),"تعديل الأصل");
    await field("sampleCompany").selectOption(other);assert.equal(await output.textContent(),"الأصل");
    await field("otherwise").selectOption("hide");assert.equal(await output.textContent(),"مخفي وفق الشرط");
    await save();
    console.log("PASS linked fields, preview, condition validation, priority, replacement and hiding");
    await page.setViewportSize({width:390,height:760});await select("warrantyText");
    if(process.env.STUDIO_SCREENSHOT)await page.screenshot({path:path.resolve("work/variables-mobile.png")});
    assert.equal(await root.evaluate(el=>[el,el.querySelector("main"),el.querySelector("fieldset")].every(n=>n.scrollWidth<=n.clientWidth+1)),true);
    await field("close").click();await page.reload();await page.waitForFunction(()=>startReady);
    assert.deepEqual(await page.evaluate(()=>{
      const spec=VariableRules.rules().conditionalText;
      return [spec.cases.length,spec.cases[0].effect,spec.cases[1].effect,spec.otherwise];
    }),[2,"replace","hide","hide"]);
    assert.equal(await page.evaluate(()=>FieldStudio.fields().net_value?.expression),"total - deposit - extras + testFees");
    assert.deepEqual(await page.evaluate(()=>{
      Object.assign(d,{buyer:"المشتري الأول",vin:"TESTVIN1",total:"1000000",deposit:"200000",payment:"100000",count:"8",
        contractType:"installment",extras:[],bookValues:{testFees:"20000"}});
      const scene=ContractTemplates.scoped(cfg.design);
      const node=BookModels.text("nested-line","ملخص","{{testPrinted}} · {{testDescription}}",10,30,180,8,16);
      scene.pages.find(p=>p.id===1).nodes.push(node);
      const onPaper=()=>App.documentPages(scene,false,id=>id===1).papers.querySelector('[data-node="nested-line"]').textContent;
      const first=onPaper();
      Object.assign(d,{buyer:"المشتري الثاني",vin:"TESTVIN2",total:"1200000"});
      Object.assign(d.bookValues,{testSummary:"أزرق",testDescription:"{{vin}}"});
      const second=onPaper();
      d.bookValues.testDescription="";
      return [first,second,context().testDescription];
    }),["الشاصي TESTVIN1 · المبلغ 820,000 المشتري الأول · لون أحمر · TESTVIN1 · جديد",
      "الشاصي TESTVIN2 · المبلغ 1,020,000 المشتري الثاني · لون أزرق · TESTVIN2 · {{vin}}","لون أزرق · TESTVIN2 · "]);
    console.log("PASS each composite uses its own default or document entry, including literal tokens and explicit blanks");
    console.log("PASS nested text via insertion menu, cycle protection, reload and live paper substitution");
    assert.deepEqual(errors,[]);
    console.log("PASS mobile fit and persistent settings after reload");
    const rules=await page.evaluate(()=>{
      const data={...d,total:"5500000",deposit:"300000",extras:[],phaseEnabled:true,phaseCount:"2",
        phasePayment:"600000",phaseSecondCount:"4",payment:"750000",firstDate:"2027-01-01",intervalMonths:"1"};
      d=data;
      const r=calculate(d),base=variableBase(r);
      const first=VariableRules.resolve(base,r,{
        fee:{source:"input",value:"500",scope:"contract:installment"},
        net:{source:"formula",expression:"remaining + fee",format:"money"},
        letters:{source:"formula",expression:"net",format:"words"},
        last:{source:"native",expression:VariableRules.outputs.last,format:"money"},
        greeting:{source:"toggle",on:"نعم",off:"لا"},
        brandName:{source:"company",values:{[printedCompany(d)]:"علامة تجريبية"}},
        sample:{source:"text",text:"{{brandName}} {{greeting}} {{net}}"},
        broken:{source:"formula",expression:"1/0"}
      });
      return [first.values.last===money(r.last),first.values.sample,first.values.letters===words(5200500),
        VariableRules.errors(first.values,[{nodes:[{html:"{{net}}"}]}]).length,
        VariableRules.errors(first.values,[{nodes:[{html:"{{broken}}"}]}]).length,
        arithmetic("IF(count, total / count, 0)",k=>k==="count"?0:1),
        validVariableRules({x:{source:"native",label:"أ",marks:[{start:0,end:1,fontSize:18}]}}),
        validVariableRules({x:{source:"native",label:"أ",marks:[{start:0,end:1,color:"#ffa500",bold:true}]}})];
    });
    assert.deepEqual(rules,[true,"علامة تجريبية لا 5,200,500",true,0,1,0,false,true]);
    console.log("PASS stage and linked math, company and toggle values, relevant print validation, restricted formatting");
    assert.deepEqual(await page.evaluate(()=>{
      const r=calculate(d),base=variableBase(r);
      const a=VariableRules.resolve(base,r,{total:{source:"native",expression:"value + 100000",format:"money"}});
      return [a.values.total,a.values.remaining,a.values.last,a.values.totalWords===words(5600000),a.values.lastWords===words(1100000),r.total];
    }),["5,600,000","5,300,000","1,100,000",true,true,5500000]);
    console.log("PASS downstream changes propagate once from totals to balances, final installments and words");
  }finally{await browser.close();web.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
