const BankTerms=require("../bank-terms.js");
const assert=require("node:assert/strict"),path=require("node:path");
const {chromium}=require("playwright"),serve=require("./server.cjs");
(async()=>{
  const web=await serve(path.resolve(process.env.CONTRACT_TEST_BUILD||"dist"));
  const browser=await chromium.launch({channel:process.env.TEST_BROWSER_CHANNEL||"msedge"});
  try{
    const page=await browser.newPage(),errors=[];
    page.on("pageerror",error=>errors.push(error.message));
    const accounts=[["bakheet","لؤلؤة البخيت"],["imad","عماد الأرض"]].map(([id,name])=>({id,name,sharedBrand:true,
      department:"contracts",role:"administrator",branches:[{id:"b-"+id,name:"الدورة"}],branchRoles:{}}));
    const account={userId:"office-staff",name:"منظّم الفحص",formsWorkspace:true,documentPages:true,companies:accounts};
    page.setDefaultTimeout(12000);
    let next=30,catalog={version:0,banks:[]},catalogReads=0,updates=[],archived=null;
    await page.route(/\/(?:functions\/v1|api)\/contract-access$/,async route=>{
      const p=route.request().postDataJSON();
      if(p.action==="layouts"){
        const transport=await page.evaluate(async()=>{
          const line=key=>BookModels.text(key,key,"{{buyer}}",10,45,140,15,21);
          return {baseHash:await PagesTemplates.baseHash("book:184106"),layout:{approvedLayout:true,pages:[
            {id:184106,name:"عرض | نقل",sheetCode:"sheet-trans",removedBindings:["branch"],nodes:[line("transport")]},
            {id:100000003,name:"التخويل",sheetCode:"drivingTrans",sourcePage:4,addedFor:"book:184106",nodes:[line("authorisation")]}
          ]}};
        });
        return route.fulfill({json:{revision:"1",layouts:{"book:184106":transport}}});
      }
      if(p.action==="bank_catalog")catalogReads++;
      if(p.action==="bank_catalog_save")catalog={version:catalog.version+1,banks:p.banks};
      if(p.action==="bank_append")updates.unshift({seq:updates.length+1,stamp:new Date().toISOString(),author:"منظّم الفحص",note:p.note,status:p.status??updates[0]?.status??"مرشّح"});
      const result={bank_catalog:catalog,bank_catalog_save:catalog,bank_history:{updates,canUpdate:true},bank_append:{updates,canUpdate:true},login:{account,sessionKey:"cookie."+"a".repeat(32),expires_at:Date.now()/1000+3600},
        session:account,layout_revision:"1",form_sellers:[],alerts:[],agent_directory:[],
        form_brand_preference:true,number:{number:String(next++)},draft:{version:1},document_page:{rows:p.collection==='banks'&&archived?[{...archived,bankUpdate:updates[0]}]:[],more:false,scope:"desk"}};
      return route.fulfill({json:result[p.action]??{}});
    });
    await page.goto(web.url);
    const auth=page.locator("#startupThread form");
    await auth.locator("[name=username]").fill("office");await auth.locator("[name=password]").fill("fixture");
    await auth.getByRole("button",{name:"تسجيل الدخول",exact:true}).click();
    const bar=page.locator("#workspaceHeader"),fields=page.locator("#bookFields");
    const addBook=async title=>{
      if(await page.locator("#salesWorkspace").isHidden())await serve.collection(bar,"كتب");
      await page.locator("#salesWorkspace.bk-register").waitFor();
      const list=page.locator(".bk-rail .bk-template-list").last();
      await list.locator(".bk-template").first().waitFor();
      const items=await list.locator(".bk-template").allTextContents();
      assert(items.indexOf("نقل ملكية")<items.indexOf("تخويل قيادة"));
      assert(items.indexOf("استخدام")<items.indexOf("التنازل"));
      await page.locator(".bk-rail").getByRole("button",{name:title==="ترشيح مصرفي"?"إضافة عقد ترشيح":"إضافة كتاب "+title,exact:true}).click();
      await fields.getByRole("heading",{name:title,exact:true}).waitFor();
      assert.equal(await fields.locator("#bookInput-branch").inputValue(),"الدورة");
      assert.deepEqual(await page.evaluate(()=>{
        const sheet=App.displayPages[0];
        BookModels.branchHeader(sheet);
        return [ctx.branch,sheet.nodes.filter(n=>n.html?.includes("{{branch}}")).length,
          $("pages").querySelector(".scene-page").transferValues.branch];
      }),title==="عرض | نقل"?["الدورة",0,undefined]:["الدورة",1,"الدورة"]);
    };
    const set=async(id,value)=>{const input=fields.locator("#bookInput-"+id);await input.fill(value);await input.press("Tab");};

    await page.locator("#salesWorkspace.bk-register").waitFor();
    await addBook("عرض | نقل");
    assert.deepEqual(await page.evaluate(()=>[String(d.standaloneBook),BankTerms.is(d),BookModels.errors(d),
      App.displayPages.map(p=>[p.id,p.sheetCode])]),["184106",false,[],[[184106,"sheet-trans"],[100000003,"drivingTrans"]]]);
    assert.equal(await fields.locator("#bookSection-bank").count(),0);
    await fields.locator("#bookCompany").selectOption("imad");
    await page.waitForFunction(()=>printedCompany(d)==="imad");
    await addBook("ترشيح مصرفي");
    assert.equal(await fields.locator("#bookCompany").inputValue(),"bakheet");
    assert.ok(await fields.locator("#bookCompany").isDisabled());
    assert.equal(await page.evaluate(()=>Services.selectCompany("imad")),false);
    await fields.locator(".bank-settings").click();
    const settings=page.locator(".bank-admin");
    await settings.getByLabel("اسم المصرف",{exact:true}).fill("مصرف الاختبار");
    await settings.locator("summary").click();
    await settings.getByLabel("الدورة",{exact:true}).fill("بغداد الجديدة");
    const priceRow=async (car,year,price)=>{
      await settings.getByRole("button",{name:"+ تسعيرة"}).click();
      const line=settings.locator(".bank-prices .bank-price").last();
      await line.locator("input").nth(0).fill(car);
      await line.locator("input").nth(1).fill(year);
      await line.locator("input").nth(2).fill(price);
    };
    const priceList=settings.locator(".bank-prices .bank-price");
    const searchPrice=settings.getByLabel("البحث في التسعيرات");
    assert.equal(await priceList.count(),await page.evaluate(()=>new Set(cfg.cars.map(c=>BankTerms.key(c.name))).size));
    await searchPrice.fill("UNI-T");
    await settings.locator(".bank-price:visible input[aria-label='السعر بالدينار']").fill("٣٠٬٠٠٠٬٠٠٠");
    await priceRow("شانجان UNI-T","2026","32000000");
    const downloading=page.waitForEvent("download");
    await settings.getByRole("button",{name:"تنزيل Excel"}).click();
    const download=await downloading;
    assert.equal(download.suggestedFilename(),"أسعار مصرف الاختبار.xlsx");
    if(process.env.BANK_SCREENSHOTS)await download.saveAs(path.join(process.env.BANK_SCREENSHOTS,"test-prices.xlsx"));
    const badRows=await page.evaluate(()=>{
      const item={car:"UNI-T",year:"2026",price:"٣٢٬٠٠٠٬٠٠٠",row:2};
      const problems=[[item,{...item,car:"uni-t ",year:"٢٠٢٦",row:3}],[{...item,year:"26"}],
        [{...item,price:"0"}],[{...item,price:"-10"}],[{...item,price:"32,00,000"}]];
      return problems.map(rows=>{try{BankPrices.rows(rows);return "";}catch(e){return e.message;}});
    });
    assert.match(badRows[0],/مكررة.*2.*3/);
    assert.match(badRows[1],/الموديل/);
    for(const problem of badRows.slice(2))assert.match(problem,/سعراً صحيحاً/);
    await settings.getByRole("button",{name:"+ مصرف"}).click();
    await settings.getByLabel("اسم المصرف",{exact:true}).fill("مصرف ثان");
    const prelim=settings.getByRole("combobox",{name:"أوراق الترشيح",exact:true});
    const lien=settings.getByRole("combobox",{name:"المركبة عند التسليم",exact:true});
    assert.equal(await prelim.inputValue(),"yes");
    assert.equal(await lien.inputValue(),"no");
    await prelim.selectOption("no");
    await lien.selectOption("yes");
    assert.match(await settings.locator(".bank-policy small").innerText(),/الحجز المروري/);
    const firstPrice=priceList.first().getByLabel("السعر بالدينار"),secondPrice=priceList.nth(1).getByLabel("السعر بالدينار");
    assert.equal(await firstPrice.inputValue(),"30,000,000");
    assert.equal(await secondPrice.inputValue(),"32,000,000");
    await firstPrice.fill("34000000");
    await priceList.nth(1).getByRole("button",{name:"حذف التسعيرة"}).click();
    const review=page.locator(".bank-review[open]");
    await settings.getByRole("button",{name:"نسخ الأسعار"}).click();
    assert.equal(await review.locator("tbody tr").count(),2);
    await review.getByRole("button",{name:"إلغاء"}).click();
    assert.equal(await firstPrice.inputValue(),"34,000,000");
    await settings.locator('input[type="file"]').setInputFiles({name:"broken.xlsx",mimeType:"application/octet-stream",buffer:Buffer.from("invalid")});
    await settings.locator("output").filter({hasText:"تعذّرت قراءة ملف Excel"}).waitFor();
    assert.equal(await firstPrice.inputValue(),"34,000,000");
    assert.equal(await review.count(),0);
    assert.equal(catalog.version,0);
    const chooser=page.waitForEvent("filechooser");
    await settings.getByRole("button",{name:"رفع Excel"}).click();
    await (await chooser).setFiles({name:download.suggestedFilename(),mimeType:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer:require("node:fs").readFileSync(await download.path())});
    await review.waitFor();
    assert.equal(await review.locator("tbody tr").count(),2);
    if(process.env.BANK_SCREENSHOTS)await review.screenshot({path:path.join(process.env.BANK_SCREENSHOTS,"price-review.png")});
    await review.getByRole("button",{name:"تطبيق التغييرات"}).click();
    assert.equal(catalog.version,0);
    assert.equal(await firstPrice.inputValue(),"30,000,000");
    assert.equal(await secondPrice.inputValue(),"32,000,000");
    await secondPrice.fill("34000000");
    await secondPrice.press("Tab");
    if(process.env.BANK_SCREENSHOTS)await settings.screenshot({path:path.join(process.env.BANK_SCREENSHOTS,"bank-settings.png")});
    await settings.getByRole("button",{name:"حفظ التغييرات"}).click();
    await settings.waitFor({state:"hidden"});
    assert.deepEqual(catalog.banks.map(b=>[b.requiresPreliminary,b.vehicleLien]),[[true,false],[false,true]]);
    assert.deepEqual(catalog.banks.map(b=>b.prices.map(p=>[p.year,p.price])),[
      [["",30000000],["2026",32000000]],[["",30000000],["2026",34000000]]]);
    await fields.locator("#nomBank").selectOption({label:"مصرف الاختبار"});
    await set("buyer","محمود عادل صبحي محمد");
    const phones=fields.locator(".bank-phones");
    assert.equal(await phones.locator("input[type=tel]").count(),2);
    assert.deepEqual(await phones.locator(".book-row-title").allTextContents(),["الهاتف"]);
    await set("buyerPhone","07701234567");
    await page.waitForFunction(()=>[...document.querySelectorAll("#pages .scene-page")].every(p=>p.textContent.includes("07701234567")));
    for(const phone of await page.locator('#pages [data-node$="-buyerPhone"]').allTextContents())
      assert.equal(phone.trim(),"07701234567");
    await set("buyerPhone2","07801234567");
    await set("buyerId","110220333388");
    await set("buyerIdFrom","مديرية الجنسية والمعلومات المدنية");
    await set("buyerAddress","بغداد / الدورة");
    await set("district","٤٢١");
    await set("street","٢٣");
    await set("house","٧");
    await set("notes","هذه ملاحظات العقد الابتدائي");
    const vehicle=fields.locator("#bookInput-car");
    await vehicle.click();
    await page.getByRole("option",{name:/شانجان UNI-T/}).first().click();
    await page.waitForFunction(()=>d.bookValues.nomPrice==="30000000");
    await set("model","2025");
    await page.waitForFunction(()=>ctx.nomFinance==="30,000,000"&&ctx.model==="2025");
    await fields.locator("#bookInput-model").click();
    await page.getByRole("option",{name:"2026",exact:true}).click();
    const margin=fields.locator("#nomMargin");
    const enterMargin=async v=>{await margin.fill(v);await margin.press("Tab");};
    await enterMargin("٢٬٠٠٠٬٠٠٠");
    await set("color","رصاصي");
    await set("plate","11 ق 61460");
    await set("vin","LS5A2DKE7TA001234");
    // The price can already be current while the last input still awaits the next paint.
    await page.waitForFunction(()=>{
      const papers=[...document.querySelectorAll("#pages .scene-page")];
      return papers.length===2&&papers.every(p=>p.transferValues?.vin==="LS5A2DKE7TA001234"&&p.transferValues.nomFinance==="30,000,000");
    });
    assert.deepEqual(await page.evaluate(()=>[ctx.nomBank,ctx.nomBranch,ctx.nomPrice,ctx.nomMargin,ctx.nomFinance,BookModels.errors(d),overflowIssues()]),["مصرف الاختبار","بغداد الجديدة","32,000,000","2,000,000","30,000,000",[],[]]);
    assert.deepEqual(await page.evaluate(()=>App.displayPages.map(p=>[p.id,Schedule.enabled(p.id)])),[[BankTerms.id,true],[BankTerms.preliminary,true]]);
    assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll("#pages .scene-page")].map(p=>p.transferValues?.nomFinance)),["30,000,000","30,000,000"]);
    for(const id of [BankTerms.id,BankTerms.preliminary]){
      const paper=page.locator('#pages .paper[data-page="'+id+'"]');
      assert.equal(await paper.locator('[data-node="book-'+id+'-model"]').textContent(),"2026");
      assert.equal(await paper.locator('[data-node="book-'+id+'-car"]').textContent(),"شانجان UNI-T");
      if(process.env.BANK_SCREENSHOTS)await paper.screenshot({path:path.join(process.env.BANK_SCREENSHOTS,"bank-model-"+id+".png")});
    }
    const printed=await page.evaluate(()=>{
      const originals={...d,companyId:"imad",printCompanyId:"imad",bookNoCompany:true};
      const draft=normalizeData(originals),history=normalizeData(originals,{archived:true});
      const sheets=[...document.querySelectorAll("#pages .scene-page")];
      const blank=BlankModel.sheets("book:"+BankTerms.id,"imad");
      return {
        brand:printedCompany(d),draft:[printedCompany(draft),draft.bookNoCompany,draft.bookValues.buyerPhone2],
        history:[printedCompany(history),history.bookNoCompany],
        blank:[blank.length,blank[1].paper.textContent.includes("لؤلؤة البخيت"),blank[1].paper.textContent.includes(d.buyer)],
        branch:BankNominations.values({bookValues:{nomBranch:"فرع السماوة"}}).nomOffice,
        papers:sheets.map(p=>p.textContent),
        simplex:PrintPlan.arrange(sheets,d,false,"simplex").map(p=>p.dataset.page),
        duplex:PrintPlan.arrange(sheets,d,false,"duplex").map(p=>p.dataset.page||null)
      };
    });
    assert.equal(printed.brand,"bakheet");
    assert.deepEqual(printed.draft,["bakheet",false,"07801234567"]);
    assert.deepEqual(printed.history,["imad",true]);
    assert.deepEqual(printed.blank,[2,true,false]);
    assert.equal(printed.branch,"فرع السماوة");
    const [letter,contract]=printed.papers;
    assert.deepEqual(await page.evaluate(()=>{
      const [letter,contract]=App.displayPages;
      const node=(p,key)=>p.nodes.find(n=>n.id==="book-"+p.id+"-"+key);
      const labels=letter.nodes.filter(n=>n.id.endsWith("-label"));
      const keys=["buyer","buyerAddress","buyerId","buyerIdFrom","buyerPhone","district","street","house"];
      return [
        letter.nodes.some(n=>n.binding==="company"),contract.nodes.some(n=>n.binding==="company"),
        contract.nodes.some(n=>n.binding==="companySlot"&&n.slot==="headerLogo"),
        keys.every(key=>{const n=node(contract,key);return n.textDecoration==="underline"&&!n.fill&&!n.strokeWidth;}),
        labels.every(n=>n.w===labels[0].w&&n.x===labels[0].x&&n.h===labels[0].h),
        node(letter,"buyer-label").fill!==node(letter,"car-label").fill,
        [letter,contract].every(p=>node(p,"buyerPhone").html.includes("{{buyerPhone2}}")&&!node(p,"buyerPhone2-label"))
      ];
    }),[true,false,true,true,true,true,true]);
    const layoutErrors=await page.evaluate(()=>{
      const contract=App.displayPages[1],prefix="book-"+contract.id+"-";
      const nodes=new Map(contract.nodes.map(n=>[n.id.slice(prefix.length),n]));
      const errors=[];
      const groups={
        seller:["firstParty","representative","address"],
        purchaser:["buyer","buyerId","buyerIdFrom","buyerPhone","buyerAddress","house","street","district"],
        vehicle:["car","model","color","vin","plate","nomPrice","nomFinance","notes"]
      };
      let bottom=0;
      for(const [section,keys] of Object.entries(groups)){
        const frame=nodes.get(section+"-frame");
        if(!frame?.strokeWidth||frame.y<=bottom){errors.push(section);continue;}
        bottom=frame.y+frame.h;
        for(const key of keys){
          const n=nodes.get(key);
          if(!n||n.x<frame.x||n.x+n.w>frame.x+frame.w||n.y<frame.y||n.y+n.h>bottom||frame.z>=(n.z||0))errors.push(key);
        }
      }
      for(const img of document.querySelectorAll('#pages [data-page="'+contract.id+'"] .document-ink')){
        const box=img.parentElement;
        if(parseFloat(img.style.height)>box.clientHeight+1)errors.push(box.dataset.node+" overflow");
      }
      return errors;
    });
    assert.deepEqual(layoutErrors,[]);
    for(const sheet of printed.papers){
      assert.match(sheet,/الموديل/);
      for(const value of ["محمود عادل صبحي محمد","07701234567","07801234567","مصرف الاختبار","فرع بغداد الجديدة","32,000,000","30,000,000","UNI-T","2026","رصاصي","LS5A2DKE7TA001234","61460"])
        assert.ok(sheet.includes(value),"Missing bank field: "+value);
      assert.doesNotMatch(sheet,/\{\{|عماد الأرض|الهاتف الثاني/);
      assert.equal(sheet.split("الهاتف").length,2);
    }
    assert.match(letter,/ترشيح اسم/);
    assert.match(letter,/2,000,000/);
    assert.ok(!letter.includes("هذه ملاحظات العقد الابتدائي"));
    for(const value of ["عقد ابتدائي","لؤلؤة البخيت","بغداد / الدورة","٤٢١","٢٣","٧","مديرية الجنسية والمعلومات المدنية","110220333388","هذه ملاحظات العقد الابتدائي","غير قابلة للاسترجاع","مبلغ القرض من الفرع المانح","تسجيل السيارة","خلال شهر"])
      assert.ok(contract.includes(value),"Missing preliminary field: "+value);
    const ids=[BankTerms.id,BankTerms.preliminary].map(String);
    assert.deepEqual(printed.simplex,ids);
    assert.deepEqual(printed.duplex,[ids[0],null,ids[1],null]);
    await enterMargin("33000000");
    assert.ok(await page.evaluate(()=>BookModels.errors(d).length));
    await enterMargin("");
    await page.waitForFunction(()=>ctx.nomFinance==="32,000,000");
    assert.equal(await page.evaluate(()=>ctx.nomMargin),"");
    const beforeSwitch=catalogReads;
    await fields.locator("#nomBank").selectOption({label:"مصرف ثان"});
    await page.waitForFunction(()=>ctx.nomFinance==="34,000,000"&&ctx.nomBranch==="الدورة");
    assert.deepEqual(await page.evaluate(async()=>{
      const papers=await ArchiveOutput.readyPapers({kind:"printed",data:clone(d),config:clone(cfg)},false);
      return [d.bookValues.nomPreliminary,d.bookValues.nomLien,App.displayPages.map(p=>p.id),
        [...papers.children].map(p=>+p.dataset.page),document.querySelectorAll("#pages .scene-page").length];
    }),[false,true,[BankTerms.id],[BankTerms.id],1]);
    await fields.locator("#nomBank").selectOption({label:"مصرف الاختبار"});
    await enterMargin("2000000");
    await page.waitForFunction(()=>ctx.nomFinance==="30,000,000");
    assert.deepEqual(await page.evaluate(()=>[d.bookValues.nomPreliminary,d.bookValues.nomLien,d.buyerId,d.notes]),
      [true,false,"110220333388","هذه ملاحظات العقد الابتدائي"]);
    assert.equal(catalogReads,beforeSwitch);
    assert.deepEqual(await page.evaluate(async()=>{
      const bank=BankNominations.ui.banks.find(b=>b.id===d.bookValues.nomBankId);
      const stale=clone(d);
      const changes={banks:[{...bank,requiresPreliminary:false,vehicleLien:true}]};
      await BankNominations.verify(stale,changes);
      const copy={...clone(d),rewriteRevision:"printed"};
      await BankNominations.verify(copy,changes);
      return [stale.bookValues.nomPreliminary,stale.bookValues.nomLien,copy.bookValues.nomPreliminary,copy.bookValues.nomLien];
    }),[false,true,true,false]);
    assert.deepEqual(await page.evaluate(()=>PrintPlan.arrange([...document.querySelectorAll("#pages .scene-page")],d,false,"duplex").map(x=>x.dataset.page).filter(Boolean)),[BankTerms.id,BankTerms.preliminary].map(String));
    archived=await page.evaluate(()=>({type:"printed",record:d.recordId,branch:"الدورة",company:d.companyId,changed:new Date().toISOString(),organizer:"منظّم الفحص",revision:"1",data:clone(d)}));
    catalog.banks[0].prices[1].price=36000000;
    assert.deepEqual(await page.evaluate(async()=>{
      const entry={kind:"printed",data:clone(d),config:clone(cfg)};
      let blocked=false;
      try{await BankNominations.verify(d);}catch(e){blocked=e.message.includes("التسعيرة");}
      const pages=await ArchiveOutput.readyPapers(entry,false);
      return [blocked,...[...pages.children].map(p=>p.textContent.includes("30,000,000")&&!p.textContent.includes("34,000,000"))];
    }),[true,true,true]);
    await serve.collection(bar,"المصارف");
    const reg=page.locator(".bank-register");
    const follow=reg.locator(".bank-follow");
    await follow.click();
    const log=page.locator("dialog.bank-dialog");
    const push=async note=>{
      await log.locator("textarea").fill(note);
      await log.getByRole("button",{name:"حفظ المتابعة"}).click();
      await log.locator(".bank-timeline li").first().getByText(note,{exact:true}).waitFor();
    };
    await log.locator("select").selectOption({label:"قيد المتابعة"});
    await push("استلم المصرف النسخة");
    await push("بانتظار موعد التسليم");
    assert.deepEqual(await log.locator(".bank-note").allTextContents(),["بانتظار موعد التسليم","استلم المصرف النسخة"]);
    await log.getByRole("button",{name:"إغلاق"}).click();
    assert.equal(await follow.innerText(),"قيد المتابعة");
    await follow.click();
    await log.locator(".bank-timeline li").last().waitFor();
    assert.equal(await log.locator("time").count(),2);
    await log.getByRole("button",{name:"إغلاق"}).click();
    assert.deepEqual(errors,[]);
    assert.equal(await reg.getByText("30,000,000",{exact:false}).count(),1);
    const search=page.locator(".register-search input");
    await search.fill("غير موجود");
    await follow.waitFor({state:"hidden"});
    await search.fill("بانتظار موعد");
    await follow.waitFor({state:"visible"});
    await search.fill("");
    await page.locator(".register-filter-toggle").click();
    const filters=page.locator("#registerFilters");
    assert.ok((await filters.textContent()).includes("الحالة"));
    assert.ok(await page.locator(".register-bank .filter-select").isVisible());
    assert.equal(await filters.locator(".register-bank").count(),0);
    assert.equal(await filters.getByText("الشركة",{exact:true}).count(),0);
    const delivery=key=>filters.locator('input[name="register-delivery"][value="'+key+'"]').check();
    await delivery("yes");await follow.waitFor({state:"hidden"});
    await delivery("no");await follow.waitFor();
    await follow.click();
    await log.locator("select").selectOption({label:"تم تسليم المركبة"});
    await push("تم التسليم للزبون");
    await log.getByRole("button",{name:"إغلاق"}).click();
    await follow.waitFor({state:"hidden"});
    await delivery("yes");await follow.waitFor();
    assert.deepEqual(await page.evaluate(()=>BankTerms.statuses.map(s=>BankTerms.delivered(s))),
      [false,false,false,false,false,false,false,false,true,true,true]);
    assert.equal(await reg.locator(".bank-phone bdi").innerText(),"07701234567");
    assert.equal(await reg.getByText("ترشيح مصرفي",{exact:true}).count(),0);
    await page.locator(".register-filter-toggle").click();
    await page.setViewportSize({width:390,height:800});
    await page.waitForFunction(()=>document.querySelector(".bank-register tbody tr").getBoundingClientRect().width<400);
    assert.ok(await reg.evaluate(t=>t.scrollWidth<=t.clientWidth+2));
    await follow.click();
    await log.locator("time").first().waitFor();
    assert.ok(await log.evaluate(t=>t.scrollWidth<=t.clientWidth+2));
    await log.getByRole("button",{name:"إغلاق"}).click();
    await page.evaluate(()=>BankNominations.settings());
    await settings.getByLabel("المصرف المراد تعديله").selectOption("1");
    assert.equal(await prelim.inputValue(),"no");
    assert.equal(await lien.inputValue(),"yes");
    assert.ok(await settings.evaluate(t=>t.scrollWidth<=t.clientWidth+2));
    await settings.locator(".bank-price-title").evaluate(el=>el.scrollIntoView({block:"start"}));
    assert.ok(await settings.getByRole("button",{name:"حفظ التغييرات"}).evaluate(el=>el.getBoundingClientRect().bottom<innerHeight));
    if(process.env.BANK_SCREENSHOTS)await settings.screenshot({path:path.join(process.env.BANK_SCREENSHOTS,"price-phone.png")});
    await settings.getByRole("button",{name:"إغلاق"}).click();
    assert.deepEqual(errors,[]);
    await page.setViewportSize({width:1366,height:768});
    for(const key of ["book:"+BankTerms.id,"book:"+BankTerms.delivery]){
      await page.evaluate(async key=>{
        const sources=new Map(SheetLibrary.sources({drafts:true}));
        await WorkspaceShell.openDesign(key,sources.get(key),null,true);
      },key);
      const dlg=page.locator("dialog.book-order-editor[open]");
      const pick=dlg.locator(".book-editor-properties select").first();
      await pick.waitFor();
      const isNomination=key==="book:"+BankTerms.id;
      assert.equal(await pick.locator('option[value="nomMargin"]').count(),Number(isNomination));
      assert.equal(await pick.locator('option[value="vin"]').count(),1);
      if(isNomination){
        await pick.selectOption("nomMargin");
        await dlg.getByRole("button",{name:"نقل لأعلى",exact:true}).click();
        const title=dlg.getByLabel("عنوان الخانة",{exact:true});
        await title.fill("هامش الاختبار");await title.press("Tab");
        assert.equal(await dlg.locator('[data-book-key="nomMargin"] span').textContent(),"هامش الاختبار");
        assert.deepEqual(await dlg.locator("#bookSection-bank label").evaluateAll(ls=>ls.map(l=>l.dataset.bookKey)),
          ["nomBank","nomBranch","nomMargin","nomPrice","nomFinance"]);
        assert.ok(await dlg.locator("#nomFinance").evaluate(el=>el.readOnly));
      }
      await dlg.getByRole("button",{name:"رجوع",exact:true}).click();
      await page.waitForFunction(()=>!BookEntry.draft&&!WorkspaceShell.preview);
    }
    await page.evaluate(()=>VariableStudio.open("nomPledge"));
    const studio=page.locator("#variableStudio");
    await studio.locator('[name="documentFilter"]').selectOption("book:"+BankTerms.delivery);
    await studio.locator('[data-key="nomPledge"]').click();
    const variant=studio.locator('[name="settlementPart"]'),text=studio.locator('[name="text"]');
    await variant.selectOption("bankPledgeHeld");
    assert.match(await text.inputValue(),/الحجز المروري لصالح \{\{nomBank\}\}/);
    await variant.selectOption("bankPledgeFree");
    assert.match(await text.inputValue(),/السنوية.*\{\{nomBank\}\}/);
    assert.doesNotMatch(await text.inputValue(),/الحجز/);
    assert.deepEqual(errors,[]);
    console.log("PASS bank price entry, office mapping, two-year quotes, optional margin, per-bank pages and lien, archive timeline, search and phone layout");
  }finally{await browser.close();await web.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
