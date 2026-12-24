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
    let next=30,catalog={version:0,banks:[]},updates=[],archived=null;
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
    await addBook("ترشيح مصرفي");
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
    await priceRow("شانجان UNI-T","","٣٠٬٠٠٠٬٠٠٠");
    await priceRow("شانجان UNI-T","2026","32000000");
    await settings.getByRole("button",{name:"+ مصرف"}).click();
    await settings.getByLabel("اسم المصرف",{exact:true}).fill("مصرف ثان");
    await priceRow("شانجان UNI-T","","34000000");
    await settings.getByRole("button",{name:"حفظ التغييرات"}).click();
    await settings.waitFor({state:"hidden"});
    await fields.locator("#nomBank").selectOption({label:"مصرف الاختبار"});
    await set("buyer","محمود عادل صبحي محمد");
    await set("buyerPhone","07701234567");
    await set("buyerId","110220333388");
    await set("buyerAddress","بغداد / الدورة");
    const vehicle=fields.locator("#bookInput-car");
    await vehicle.click();
    await page.getByRole("option",{name:/شانجان UNI-T/}).first().click();
    await page.waitForFunction(()=>d.bookValues.nomPrice==="30000000");
    await set("model","2026");
    const margin=fields.locator("#nomMargin");
    const enterMargin=async v=>{await margin.fill(v);await margin.press("Tab");};
    await enterMargin("٢٬٠٠٠٬٠٠٠");
    await set("color","رصاصي");
    await page.waitForFunction(()=>ctx.nomFinance==="30,000,000"&&ctx.nomMargin==="2,000,000"&&ctx.nomPrice==="32,000,000");
    assert.deepEqual(await page.evaluate(()=>[ctx.nomBank,ctx.nomBranch,ctx.nomPrice,ctx.nomMargin,ctx.nomFinance,BookModels.errors(d),overflowIssues()]),["مصرف الاختبار","بغداد الجديدة","32,000,000","2,000,000","30,000,000",[],[]]);
    assert.deepEqual(await page.evaluate(()=>App.displayPages.map(p=>[p.id,Schedule.enabled(p.id)])),[[BankTerms.id,true],[BankTerms.preliminary,true]]);
    assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll("#pages .scene-page")].map(p=>p.transferValues?.nomFinance)),["30,000,000","30,000,000"]);
    await enterMargin("33000000");
    assert.ok(await page.evaluate(()=>BookModels.errors(d).length));
    await enterMargin("");
    await page.waitForFunction(()=>ctx.nomFinance==="32,000,000");
    await fields.locator("#nomBank").selectOption({label:"مصرف ثان"});
    await page.waitForFunction(()=>ctx.nomFinance==="34,000,000"&&ctx.nomBranch==="الدورة");
    await fields.locator("#nomBank").selectOption({label:"مصرف الاختبار"});
    await enterMargin("2000000");
    await page.waitForFunction(()=>ctx.nomFinance==="30,000,000");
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
    assert.deepEqual(errors,[]);
    console.log("PASS bank price entry, office mapping, two-year quotes, optional margin, both pages, archive timeline, search and phone layout");
  }finally{await browser.close();await web.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
