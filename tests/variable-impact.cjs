const assert=require("node:assert/strict");
const {chromium}=require("playwright");
const serve=require("./server.cjs");

(async()=>{
  const web=await serve(process.env.CONTRACT_TEST_BUILD||"dist",{sampleFaces:true});
  const browser=await chromium.launch({channel:process.env.TEST_BROWSER_CHANNEL||"msedge"});
  try{
    const page=await browser.newPage({viewport:{width:1440,height:960}}),errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    await page.goto(web.url);await page.waitForFunction(()=>startReady);
    await page.evaluate(async()=>{
      if($("setupDialog").open)$("setupDialog").close();
      await Services.createContract();
      Object.assign(d,{vin:"TEST0000123456789",buyer:"تجربة",total:"1000000",deposit:"200000",
        payment:"100000",count:"7",warrantyYears:"5",brand:"deepal"});
      d.extras[0].amount="100000";
      render();
    });
    await page.evaluate(()=>{
      const layouts=cfg.design.documentLayouts??={};
      layouts[SheetLibrary.catalogScope]={...SheetLibrary.catalogLayout(),pages:[],variableRules:{
        remaining:{label:"المتبقي",source:"native",expression:"value + 10000",format:"money"}
      }};
      cfg.requiredFields=[];
      App.render();
    });
    for(const issueOnly of [false,true]){
      await page.evaluate(issue=>{void prepareDocumentOutput(issue);},issueOnly);
      await page.locator("#feedbackDialog[open]").waitFor({timeout:6500});
      const message=await page.locator("#feedbackMessage").textContent();
      assert.match(message,/710,000/,message);
      assert.match(message,issueOnly?/إصدار المستند/:/طباعة المستند/);
      await page.locator("#feedbackCancel").click();
      assert.equal(await page.evaluate(()=>Services.printCandidate==null),true);
    }
    console.log("PASS display discrepancy confirmation before print and issue, cancelling makes no print candidate");
    const scenario=await page.evaluate(async()=>{
      const layouts=cfg.design.documentLayouts??={};
      const catalog=layouts[SheetLibrary.catalogScope]={...SheetLibrary.catalogLayout(),pages:[]};
      const original=calculate(d);
      catalog.variableRules={
        charge:{source:"input",label:"الرسوم",value:"10,000",text:"{{value}} د.ع."},
        remaining:{source:"native",expression:"total - deposit - extras + charge",format:"money"},
        warrantyText:{source:"native",text:"ضمان {{warrantyYears}}"},
        nested:{source:"text",text:"{{remainingWords}}"},
        bad:{source:"formula",expression:"total / 0"},
      };
      App.render();DocumentInk.drain();
      const report=VariableRules.report($("pages").querySelectorAll('.paper[data-page="1"]'));
      const values=context(),intro=VariableRules.resolve(variableBase(),original,{
        scheduleIntro:{source:"native",text:"{{bad}}"},bad:catalog.variableRules.bad
      });
      const introReport=VariableRules.checkPage(intro.values,[{id:"installmentIntro",html:"{{count}}"}]);
      const rendered=ArchiveOutput.papers({kind:"draft",data:clone(d)},true,true,"simplex");
      const draft=VariableRules.report(rendered.children);
      const downstream=VariableRules.checkPage(values,[{html:"{{nested}}"}]);
      const fake=ContractTemplates.scoped(cfg.design);
      fake.pages.find(p=>p.id===1).nodes.push({id:"conditional-test",type:"text",x:20,y:100,w:60,h:7,
        fontSize:15,html:"{{bad}}",condition:"book-notes"});
      const check=()=>VariableRules.report(App.documentPages(fake,false,id=>id===1).papers.children).errors;
      d.notes="";const hidden=check();d.notes="تجربة";const shown=check();d.notes="";
      const scoped=VariableRules.resolve(variableBase(),original,{
        rate:{source:"input",value:"77",scope:"book:4"},
        subtotal:{source:"formula",expression:"rate+1",scope:"book:4"}
      },"subtotal");
      let cycle="";
      try{VariableRules.checkLinks("changanService",{changanService:{text:"{{warrantyText}}"}});}
      catch(e){cycle=e.message;}
      const candidate=Services.issueSnapshot(true);
      catalog.variableRules.warrantyText.text="حديث {{warrantyYears}}";
      await Services.savePrinted(candidate);
      const entry=Services.library.entries.find(e=>e.kind==="printed"&&e.data.recordId===d.recordId);
      entry.signedFile={dataUrl:"data:application/pdf;base64,JVBERi0="};
      const saved=Archive.config(entry);
      const archived=ArchiveOutput.papers(entry,true,true,"simplex");
      const issued=archived.firstElementChild.textContent;
      const old=VariableRules.rules(saved).warrantyText.text;
      const reg=VariableRules.rules().warrantyText.text;
      const second=Services.issueSnapshot(true);
      await Services.savePrinted(second);
      const replacement=Services.library.entries.find(e=>e.kind==="printed"&&e.data.recordId===d.recordId);
      const prev=VariableRules.rules(Archive.config(replacement.history[0])).warrantyText.text;
      const signatureKeptWithOriginal=!!Archive.signed(replacement.history[0])&&!Archive.signed(replacement);
      catalog.variableRules={};
      return {report,draft,downstream,introReport,hidden,shown,scope:scoped.values.subtotal,cycle,signatureKeptWithOriginal,
        remaining:values.remaining,words:values.remainingWords===words(710000),ledger:calculate(d).remaining,
        old,reg,prev,archived:issued.includes("710,000")&&!issued.includes("حديث")};
    });
    assert.equal(scenario.remaining,"710,000");assert.equal(scenario.words,true);assert.equal(scenario.ledger,700000);
    assert.match(scenario.report.warning,/710,000/);assert.match(scenario.draft.warning,/710,000/);
    assert.deepEqual(scenario.report.errors,[]);assert(scenario.downstream.warnings.length);
    assert.deepEqual(scenario.hidden,[]);assert.match(scenario.shown.join(),/bad/);
    assert.match(scenario.introReport.errors.join(),/scheduleIntro/);
    assert.equal(scenario.scope,"78");assert.match(scenario.cycle,/دائري/);
    assert.equal(scenario.old,"ضمان {{warrantyYears}}");assert.equal(scenario.prev,scenario.old);
    assert.match(scenario.reg,/حديث/);assert.equal(scenario.archived,true);
    assert.equal(scenario.signatureKeptWithOriginal,true);
    console.log("PASS original balance, decorated input, linked warnings, only visible errors, brand cycle, issue-time settings and signed-history layout");
    const verify=async scope=>{
      const result=await page.evaluate(scope=>{
        const catalog=SheetLibrary.catalogLayout();
        const values={source:"native",label:"رقم الهيكل",text:"{{value}} {{marker}}",marks:[{start:10,end:20,bold:true,color:"#aa2434"}]};
        catalog.variableRules={vin:values,marker:{source:"text",label:"علامة",text:"نص {{value}}",value:"افتراضي",scope}};
        d.vin="TEST0000123456789";d.bookValues??={};delete d.bookValues.marker;
        render({persist:false});DocumentInk.drain();
        if(context().marker!=="نص افتراضي")throw Error("Missing default in "+scope);
        if(scope.startsWith("book:")){
          const entry=$("bookInput-marker");
          if(entry?.value!=="افتراضي")throw Error("Missing nested letter field in "+scope+": "+entry?.value);
          entry.value="تجريبي";entry.dispatchEvent(new Event("change",{bubbles:true}));
        }else d.bookValues.marker="تجريبي";
        App.render();DocumentInk.drain();
        const active=ContractTemplates.scopeKey();
        const output=()=>[...$("pages").querySelectorAll(".paper")].some(el=>el.textContent.includes("نص تجريبي"));
        const found=output(),contains=App.displayPages.some(p=>documentVariables(p).has("vin"));
        const draft=ArchiveOutput.papers({kind:"draft",data:clone(d)},true,true,"simplex");
        const printed=[...draft.children].some(p=>p.textContent.includes("نص تجريبي"));
        catalog.variableRules.marker.scope="book:99999";render({persist:false});
        const leaked=output()||!!$("bookInput-marker");catalog.variableRules={};render({persist:false});
        return {active,contains,found,printed,leaked};
      },scope);
      assert.deepEqual(result,{active:scope,contains:true,found:true,printed:true,leaked:false},JSON.stringify(result));
      console.log("PASS "+scope+" preview and print, scoped change and reset");
    };
    for(const type of ["installment","cash","exchange","external"]){
      await page.evaluate(async type=>{
        const select=$("archiveContractType");select.value=type;await select.onchange({target:select});
      },type);
      await verify("contract:"+type);
    }
    await page.evaluate(()=>Workbench.start(4));await verify("book:4");
    await page.evaluate(async()=>{const select=$("bookType");select.value="0";await select.onchange({target:select});});
    await verify("book:0");
    const linked=await page.evaluate(()=>{
      const catalog=SheetLibrary.catalogLayout(),company=printedCompany(d);
      const car=cfg.cars[0],old=car.aliases;
      car.aliases=[...(old||[]),"اسم تجريبي"];
      d.car="اسم تجريبي";d.brand="auto";d.vin="MODELTEST001";
      const rule={company,vehicle:String(car.id),effect:"replace",text:"خاصة {{value}} {{manager}}"};
      const rules=catalog.variableRules={
        vin:{source:"native",label:"الشاصي",cases:[rule],otherwise:"hide"},
        example:{source:"text",label:"تداخل",text:"معرّف {{vin}}"}
      };
      const check=()=>{
        render({persist:false});DocumentInk.drain();
        const values=context(),copy=ArchiveOutput.papers({kind:"draft",data:clone(d)},true,true,"simplex");
        return [values.vin,values.example,copy.textContent.includes("MODELTEST001"),$("pages").textContent.includes("MODELTEST001")];
      };
      const shown=check(),manager=context().manager;
      d.car=cfg.cars[1].name;
      const hidden=check();
      d.car=car.name;rule.company="unselected";
      const mismatch=check();
      rule.company=company;
      const checkCases=cases=>validVariableRules({vin:{...rules.vin,cases}});
      const invalid=[[rule,rule],[{effect:"hide"}],[{...rule,brand:"changan"}],[{...rule,effect:"erase"}],[{...rule,text:"{{value"}]];
      const result={shown,hidden,mismatch,manager,valid:checkCases([rule]),invalid:invalid.some(checkCases),input:d.vin};
      car.aliases=old;catalog.variableRules={};return result;
    });
    assert.ok(linked.valid&&!linked.invalid);
    assert.equal(linked.input,"MODELTEST001");
    const line="خاصة MODELTEST001 "+linked.manager;
    assert.deepEqual(linked.shown,[line,"معرّف "+line,true,true]);
    assert.deepEqual(linked.hidden,["","معرّف ",false,false]);
    assert.deepEqual(linked.mismatch,linked.hidden);
    console.log("PASS combined company and vehicle triggers, aliases, nested replacement, hiding on preview and print, unchanged input");
    assert.deepEqual(errors,[]);
  }finally{await browser.close();web.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
