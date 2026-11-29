// Exercise the published entry points with a disposable staff account and no live writes.
const assert=require("node:assert/strict"),path=require("node:path");
const {chromium}=require("playwright"),serve=require("./server.cjs");

(async()=>{
  const server=await serve(path.resolve(__dirname,"../dist"),{staticHost:true});
  const browser=await chromium.launch(process.env.TEST_BROWSER_CHANNEL?{channel:process.env.TEST_BROWSER_CHANNEL}:{});
  try{
    const page=await browser.newPage(),errors=[],actions=[],published=[];
    page.on("pageerror",err=>errors.push(err.message));
    const account={userId:"test-admin",name:"مدير الاختبار",formsWorkspace:true,companies:[{id:"bakheet",name:"لؤلؤة البخيت",role:"administrator",department:"contracts",sharedBrand:true,branches:[{id:"b",name:"الدورة"}],branchRoles:{}}]};
    await page.route("**/functions/v1/contract-access",route=>{
      const p=route.request().postDataJSON();actions.push(p.action);
      if(p.action==="publish"){published.push(p.scope);return route.fulfill({json:{revision:"1"}});}
      const fixtures={login:{access_token:"fixture",refresh_token:"fixture",expires_at:Date.now()/1000+3600,account},session:account,layout_revision:"0",layouts:{revision:"0",layouts:{}},paper_fields:{},list:[],agent_directory:[],alerts:[],form_sellers:[],forms_list:[]};
      if(!Object.hasOwn(fixtures,p.action))return route.fulfill({status:400,json:{error:"Unexpected operation "+p.action}});
      return route.fulfill({json:fixtures[p.action]});
    });
    await page.goto(server.url);
    await page.locator("[name=username]").fill("admin");await page.locator("[name=password]").fill("fixture");
    await page.getByRole("button",{name:"تسجيل الدخول",exact:true}).click();
    await page.waitForFunction(()=>typeof startReady!=="undefined"&&startReady);
    const bar=page.locator("#workspaceHeader"),settings=page.locator("#settingsDrawer"),picker=page.getByRole("dialog",{name:"اختيار قالب للتعديل"});
    async function choose(){
      await bar.getByRole("button",{name:"الأدوات والإعدادات"}).click();
      const group=settings.locator(".settings-option").filter({has:page.getByText("التصاميم والملء",{exact:true})});
      if(!await group.evaluate(el=>el.open))await group.locator("summary").first().click();
      await settings.getByRole("button",{name:"تصميم المستند",exact:true}).click();
      const scope=picker.getByLabel("العقد أو الكتاب");
      assert.equal(await scope.inputValue(),"");assert(await picker.getByRole("button",{name:"فتح القالب"}).isDisabled());
      return scope;
    }
    await choose();await picker.getByRole("button",{name:"رجوع"}).click();assert(await settings.isVisible());
    await page.reload();await settings.getByRole("button",{name:"تصميم المستند",exact:true}).waitFor();
    async function open(scope,key,selectedPage){
      await scope.selectOption(key);
      if(selectedPage!==undefined)await picker.getByLabel("الصفحة").selectOption(selectedPage);
      await picker.getByRole("button",{name:"فتح القالب"}).click();
      await page.waitForFunction(key=>App.mode==="design"&&ContractTemplates.scopeKey()===key&&!WorkspaceShell.launchingEditor,key);
      assert(await page.evaluate(()=>!d.recordId&&!d.number));
    }
    await settings.getByRole("button",{name:"تصميم المستند",exact:true}).click();
    await open(picker.getByLabel("العقد أو الكتاب"),"book:0");assert.equal(await page.evaluate(()=>App.page),0);
    await page.reload();await page.waitForFunction(()=>typeof startReady!=="undefined"&&startReady&&App.mode==="design"&&!WorkspacePosition.restoring);
    assert.deepEqual(await page.evaluate(()=>[ContractTemplates.scopeKey(),App.page]),["book:0",0]);
    const qrButton=page.locator('[data-action="qr"]').first(),qr=page.locator("dialog.verification-dialog");
    await qrButton.click();await qr.getByRole("button",{name:"حذف الباركود"}).click();
    assert(await page.evaluate(()=>App.current().qrRemoved&&!App.current().nodes.some(n=>n.binding==="documentQR")));
    await qrButton.click();await qr.getByRole("button",{name:"إضافة باركود"}).click();
    assert(await page.evaluate(()=>App.selected()[0].binding==="documentQR"));
    await page.keyboard.press("Delete");
    assert(await page.evaluate(()=>!App.current().nodes.some(n=>n.binding==="documentQR")));
    const manage=page.locator("dialog.sheet-library"),pageButton=page.locator('[data-action="page"]').first();
    await pageButton.click();
    assert.equal(await manage.locator("output").textContent(),"ownership");
    await manage.getByLabel("العملية").selectOption("edit");
    await manage.getByLabel("رمز الصفحة",{exact:true}).fill("driving");
    await manage.getByRole("button",{name:"حفظ التعديل"}).click();
    assert(await manage.getByLabel("رمز الصفحة",{exact:true}).evaluate(el=>!el.validity.valid));
    await manage.getByLabel("رمز الصفحة",{exact:true}).fill("نقل-خاص");
    await manage.getByRole("button",{name:"حفظ التعديل"}).click();
    assert.equal(await page.evaluate(()=>App.current().sheetCode),"نقل-خاص");
    await pageButton.click();await manage.getByLabel("المصدر").selectOption("book:0");
    assert.equal(await manage.getByLabel("رمز الصفحة",{exact:true}).inputValue(),"نقل-خاص");
    await manage.getByLabel("اسم الصفحة").fill("نسخة الفرع");await manage.getByRole("button",{name:"إضافة",exact:true}).click();
    assert.deepEqual(await page.evaluate(()=>[App.current().sheetCode,App.current().name,App.current().qrRemoved]),["نقل-خاص","نسخة الفرع",true]);
    await page.getByRole("button",{name:"اعتماد التصميم",exact:true}).click();await page.locator("#salesWorkspace .forms-register").waitFor();
    await page.evaluate(async()=>{await SalesForms.leave(false);Services.home=false;d.contractType="installment";d.buyer="اختبار احتفاظ";App.scene=null;render();});
    const cashScope=await choose();
    await page.evaluate(()=>{const flush=Services.flush.bind(Services);Services.flush=async()=>{Services.flush=flush;await new Promise(resolve=>window.finishTestFlush=resolve);return flush();};});
    const cashReady=open(cashScope,"contract:cash","1");
    await page.waitForFunction(()=>typeof window.finishTestFlush==="function");
    assert(await page.locator(".workspace").isHidden());
    await page.evaluate(()=>window.finishTestFlush());await cashReady;
    await page.locator(".workspace").waitFor();
    assert.equal(await page.evaluate(()=>App.page),1);
    await bar.getByRole("button",{name:"رجوع",exact:true}).click();
    assert.deepEqual(await page.evaluate(()=>[ContractTemplates.scopeKey(),d.buyer]),["contract:installment","اختبار احتفاظ"]);
    assert.deepEqual(published,["book:0"]);
    await open(await choose(),"book:12001");
    await pageButton.click();
    assert.equal(await manage.locator("output").textContent(),"ownership-customer-transfer");
    await manage.getByRole("button",{name:"إلغاء"}).click();
    account.companies[0].role="employee";account.companies[0].department="finance";
    await page.reload();await page.locator("#salesWorkspace .forms-register").waitFor();
    assert.equal(await page.evaluate(()=>SalesForms.currentTab),"forms");
    assert.equal(await page.evaluate(()=>App.mode==="design"),false);
    assert.equal(await page.getByRole("button",{name:"الأدوات والإعدادات"}).count(),0);
    assert(!actions.some(a=>["reserve","issue","draft","propose"].includes(a)));
    assert.deepEqual(errors,[]);console.log("PASS explicit template selection, letter zero, named contract, page, cancel and restoring draft");
  }finally{await browser.close();await server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
