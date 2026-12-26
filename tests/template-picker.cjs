// Exercise the published entry points with a disposable staff account and no live writes.
const assert=require("node:assert/strict"),path=require("node:path");
const {chromium}=require("playwright"),serve=require("./server.cjs");

(async()=>{
  const server=await serve(path.resolve(process.env.CONTRACT_TEST_BUILD||path.resolve(__dirname,"../dist")),{staticHost:true});
  const browser=await chromium.launch(process.env.TEST_BROWSER_CHANNEL?{channel:process.env.TEST_BROWSER_CHANNEL}:{});
  try{
    const page=await browser.newPage(),errors=[],actions=[],published=[],layouts={};
    page.on("pageerror",err=>errors.push(err.message));
    const account={userId:"test-admin",name:"مدير الاختبار",formsWorkspace:true,companies:[{id:"bakheet",name:"لؤلؤة البخيت",role:"administrator",department:"contracts",sharedBrand:true,branches:[{id:"b",name:"الدورة"}],branchRoles:{}}]};
    let holdPublish,notifyPublish,publishDenied=false;
    await page.route(/\/(?:functions\/v1|api)\/contract-access$/,async route=>{
      const p=route.request().postDataJSON();actions.push(p.action);
      if(p.action==="publish"){
        if(publishDenied)return route.fulfill({status:403,json:{error:"لا تملك صلاحية الاعتماد."}});
        notifyPublish?.();if(holdPublish)await holdPublish;
        published.push(p.scope);layouts[p.scope]={baseHash:p.baseHash,layout:p.layout};
        return route.fulfill({json:{revision:String(published.length)}});
      }
      const revision=String(published.length);
      const fixtures={login:{sessionKey:"cookie."+"a".repeat(32),expires_at:Date.now()/1000+3600,account},session:account,layout_revision:revision,layouts:{revision,layouts},template_catalog:layouts["contract:template-catalog"]?.layout.retiredTemplates||[],diagnostic_report:true,diagnostic_list:[],paper_fields:{},list:[],agent_directory:[],alerts:[],form_sellers:[],forms_list:[]};
      if(!Object.hasOwn(fixtures,p.action))return route.fulfill({status:400,json:{error:"Unexpected operation "+p.action}});
      return route.fulfill({json:fixtures[p.action]});
    });
    await page.goto(server.url);
    await page.locator("[name=username]").fill("admin");await page.locator("[name=password]").fill("fixture");
    await page.getByRole("button",{name:"تسجيل الدخول",exact:true}).click();
    await page.waitForFunction(()=>typeof startReady!=="undefined"&&startReady);
    const bar=page.locator("#workspaceHeader"),settings=page.locator("#settingsDrawer"),picker=page.getByRole("dialog",{name:"اختيار قالب للتعديل"});
    await page.waitForFunction(()=>SalesForms.listing);
    await page.evaluate(()=>{
      const ready=SharedDefaults.ready;
      SharedDefaults.ready=async function(...args){
        SharedDefaults.ready=ready;
        await new Promise(resolve=>{window.releaseSettings=resolve;});
        return ready.apply(this,args);
      };
    });
    await page.locator(".bk-rail").getByRole("button",{name:"الإعدادات",exact:true}).click();
    await page.waitForFunction(()=>typeof window.releaseSettings==="function");
    await page.locator(".bk-rail").getByRole("button",{name:"الفورمات",exact:true}).click();
    await page.waitForFunction(()=>SalesForms.currentTab==="forms"&&SalesForms.listing);
    await page.evaluate(()=>window.releaseSettings());
    await page.waitForFunction(()=>!Activity.foreground.has("settings"));
    await page.locator(".bk-rail").getByRole("button",{name:"الإعدادات",exact:true}).waitFor({state:"visible"});
    assert(await settings.isHidden());
    await serve.collection(bar,"كتب");
    await page.waitForFunction(()=>SalesForms.listing&&SalesForms.registerLocation.collection==="letters");
    await serve.collection(bar,"نقل ملكية");
    await page.waitForFunction(()=>SalesForms.listing&&SalesForms.registerLocation.collection==="ownership");
    await serve.collection(bar,"كتب");
    await page.waitForFunction(()=>SalesForms.listing&&SalesForms.registerLocation.collection==="letters");
    assert.equal(await page.locator(".bk-rail").getByRole("button",{name:"الكتب",exact:true}).getAttribute("aria-current"),"page");
    await serve.collection(bar,"عقود");
    await page.waitForFunction(()=>SalesForms.listing&&SalesForms.registerLocation.collection==="contracts");
    console.log("PASS late settings launch cannot replace the active register; switching archives marks the correct section");
    const errorCheck=await page.evaluate(async()=>{
      const fetcher=window.fetch;
      try{
        const cases=[];
        for(const fail of [()=>Promise.reject(new TypeError("Failed to fetch")),()=>Promise.reject(new DOMException("deadline","TimeoutError")),()=>Promise.resolve(new Response("bad",{status:502}))]){
          window.fetch=fail;
          try{await Cloud.send('{"action":"document_page"}',"test",false);}catch(e){cases.push(e.diagnostic);}
        }
        return cases;
      }finally{window.fetch=fetcher;}
    });
    assert.deepEqual(errorCheck,["network","timeout","server"]);
    await bar.locator(".workspace-menu summary").click();
    await bar.getByRole("button",{name:"سجل الأخطاء"}).click();
    await page.getByRole("dialog").filter({hasText:"لا توجد أخطاء مسجّلة"}).getByRole("button",{name:"إغلاق"}).click();
    const steady=await page.evaluate(async()=>{
      const search=SalesForms.panel.querySelector(".register-search input[type=search]");
      search.focus();search.value="اختبار";search.dispatchEvent(new Event("input"));
      const entry=Activity.entrance;
      await SalesForms.open("archive",false,true);
      return document.activeElement===search&&search.value==="اختبار"&&Activity.entrance===entry;
    });
    assert(steady,"background updates must preserve search focus and skip the entrance animation");
    await page.emulateMedia({reducedMotion:"reduce"});
    await serve.drafts(bar);
    await page.waitForFunction(()=>SalesForms.currentTab==="drafts"&&SalesForms.listing);
    assert.equal(await page.evaluate(()=>SalesForms.content.getAnimations().length),0);
    await page.emulateMedia({reducedMotion:"no-preference"});
    const arrival=await page.evaluateHandle(()=>Activity.entrance);
    await serve.collection(bar,"عقود");
    await page.waitForFunction(()=>SalesForms.currentTab==="archive"&&SalesForms.listing);
    assert(await page.evaluate(previous=>!!Activity.entrance&&Activity.entrance!==previous,arrival));
    await arrival.dispose();
    async function choose(){
      if(!await settings.isVisible()&&await bar.evaluate(b=>b.parentElement.id==="toolbar"&&b.classList.contains("bk-document-bar"))){
        await bar.locator(".workspace-menu summary").click();
        await bar.locator(".workspace-menu").getByRole("button",{name:"الأدوات والإعدادات"}).click();
      }else if(!await settings.isVisible())await page.locator(".bk-rail").getByRole("button",{name:"الإعدادات",exact:true}).click();
      await settings.waitFor({state:"visible"});
      const group=settings.locator(".settings-option").filter({has:page.getByText("التصاميم والملء",{exact:true})});
      if(!await group.evaluate(el=>el.open))await group.locator("summary").first().click();
      await settings.getByRole("button",{name:"تصميم المستند",exact:true}).click();
      const scope=picker.getByLabel("العقد أو الكتاب");
      assert.equal(await scope.inputValue(),"");assert(await picker.getByRole("button",{name:"فتح القالب"}).isDisabled());
      return scope;
    }
    {
      const scope=await choose();
      await page.evaluate(()=>{
        const read=App.readDraft;
        App.readDraft=async function(...args){
          App.readDraft=read;
          await new Promise(resolve=>{window.releaseDesign=resolve;});
          return read.apply(this,args);
        };
      });
      await scope.selectOption("contract:cash");
      await picker.getByRole("button",{name:"فتح القالب"}).click();
      await page.waitForFunction(()=>typeof window.releaseDesign==="function");
      assert(await page.locator("main.workspace").isHidden());
      await bar.getByRole("button",{name:"الفورمات",exact:true}).click();
      await page.waitForFunction(()=>SalesForms.listing&&SalesForms.currentTab==="forms");
      await page.evaluate(()=>window.releaseDesign());
      await page.waitForFunction(()=>!WorkspaceShell.launchingEditor);
      assert(await page.evaluate(()=>App.mode==="fill"&&!WorkspaceShell.previewContext));
      assert(await page.locator("main.workspace").isHidden());
      await serve.collection(bar,"عقود");
      await page.waitForFunction(()=>SalesForms.listing&&SalesForms.currentTab==="archive");
      console.log("PASS leaving during design load discards the preview and keeps the selected register");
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
    await page.evaluate(async()=>{
      const scope="book:0",scene=ContractTemplates.scoped(cfg.design,scope);
      scene.transferLetter.name="مسودة اختبار محفوظة";
      await putDB("designDraft:"+scope,{version:6,scope,scene,baseRevision:cfg.sharedRevision});
      db.close();
    });
    await open(picker.getByLabel("العقد أو الكتاب"),"book:0");assert.equal(await page.evaluate(()=>App.page),0);
    assert.equal(await page.evaluate(()=>App.scene.transferLetter.name),"مسودة اختبار محفوظة","reopen the database and recover the saved design");
    const originalSize=page.viewportSize();
    for(const width of [1366,390]){
      await page.setViewportSize({width,height:800});
      const layout=await page.locator(".design-tools").evaluate(el=>{
        const bounds=el.getBoundingClientRect(),buttons=[...el.querySelectorAll("button")].filter(b=>b.checkVisibility()).map(b=>b.getBoundingClientRect());
        return {above:Math.min(...buttons.map(b=>b.top))-bounds.top,below:bounds.bottom-Math.max(...buttons.map(b=>b.bottom)),
          canvas:document.getElementById("canvas").getBoundingClientRect().top,overflows:document.documentElement.scrollWidth>innerWidth};
      });
      assert(layout.above>=4&&Math.abs(layout.above-layout.below)<=1.5,"editor toolbar must have even vertical clearance");
      assert(layout.canvas<400&&!layout.overflows,"paper should be visible on entry");
    }
    await page.setViewportSize(originalSize);
    await page.reload();await page.waitForFunction(()=>typeof startReady!=="undefined"&&startReady&&App.mode==="design"&&!WorkspacePosition.restoring);
    assert.deepEqual(await page.evaluate(()=>[ContractTemplates.scopeKey(),App.page]),["book:0",0]);
    const sample=await page.evaluate(()=>{
      const node=App.create("text");
      Object.assign(node,{x:40,y:45,w:75,h:14,z:100,html:"النص الأول"});
      App.selection.clear();App.render();return node.id;
    });
    const box=page.locator('#pages [data-node="'+sample+'"]');
    await box.click();assert.equal(await page.evaluate(()=>App.editing),null);
    const before=await box.boundingBox(),x=before.x+before.width/2,y=before.y+before.height/2;
    await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+18,y+12,{steps:5});await page.mouse.up();
    const moved=await box.boundingBox();assert(moved.x>before.x+5 && moved.y>before.y+4);
    await box.dblclick();
    assert(await box.locator("[contenteditable=true]").evaluateAll(nodes=>nodes.some(node=>node===document.activeElement)),"double-click must focus the editable text");
    await page.keyboard.insertText("النص المعدل");await page.locator("#layoutPrint").click();
    assert.equal(await page.evaluate(id=>App.node(id).html,sample),"النص المعدل");
    const order=page.locator("#printLayoutDialog"),orderButton=page.getByRole("button",{name:"ترتيب الصفحات",exact:true});
    const bookCode=order.getByRole("textbox").first();
    assert.equal(await bookCode.inputValue(),"ownership");
    await bookCode.fill("رمز-ملغى");await order.getByRole("button",{name:"إغلاق"}).click();
    await orderButton.click();assert.equal(await bookCode.inputValue(),"ownership");
    await order.getByRole("button",{name:"إغلاق"}).click();
    const qrButton=page.locator('[data-action="qr"]').first(),qr=page.locator("dialog.verification-dialog");
    await qrButton.click();
    await qr.locator('input[value="car"]').check();await qr.locator('input[value="color"]').check();
    await qr.getByRole("button",{name:"حفظ",exact:true}).click();
    await qrButton.click();await qr.getByRole("button",{name:"حذف الباركود"}).click();
    assert(await page.evaluate(()=>App.current().qrRemoved&&!App.current().nodes.some(n=>n.binding==="documentQR")));
    await qrButton.click();await qr.getByRole("button",{name:"إضافة باركود"}).click();
    assert(await page.evaluate(()=>App.selected()[0].binding==="documentQR"));
    assert(await page.evaluate(()=>["car","color"].every(k=>JSON.parse($("pages").querySelector("[data-qr-payload]").dataset.qrPayload).fields.some(f=>f.key===k))));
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
    const single=manage.locator('input[name="single"]');
    assert(await single.isChecked());
    await single.uncheck();
    await manage.getByLabel("اسم الصفحة").fill("نسخة الفرع");await manage.getByRole("button",{name:"إضافة",exact:true}).click();
    assert.deepEqual(await page.evaluate(()=>[App.current().sheetCode,App.current().name,App.current().qrRemoved]),["نقل-خاص","نسخة الفرع",true]);
    await orderButton.click();
    const flags=order.locator(".layout-side input");
    assert.deepEqual(await flags.evaluateAll(xs=>xs.map(x=>x.checked)),[true,false]);
    await flags.last().check();
    assert.equal(await order.locator(".layout-auto").count(),2);
    await order.getByRole("button",{name:"إغلاق",exact:true}).click();
    await orderButton.click();
    assert.equal(await flags.last().isChecked(),false);
    await flags.last().check();
    const copies=order.getByRole("textbox");
    assert.deepEqual(await copies.evaluateAll(nodes=>nodes.map(el=>el.value)),["نقل-خاص","نقل-خاص"]);
    await copies.nth(0).fill("رمز-مستقل");await copies.nth(1).fill("رمز-مستقل");
    await order.getByRole("button",{name:"حفظ",exact:true}).click();
    assert(await copies.nth(1).evaluate(el=>!el.validity.valid));
    assert.equal(await page.evaluate(()=>App.current(0).sheetCode),"نقل-خاص");
    await copies.nth(1).fill("نقل-خاص");
    await order.locator(".layout-row").last().getByRole("button",{name:"↑"}).click();
    assert.equal(await copies.nth(1).inputValue(),"رمز-مستقل");
    await order.locator(".layout-row").first().getByRole("button",{name:"＋ فراغ"}).click();
    assert.equal(await order.locator(".layout-row").nth(1).getByRole("textbox").count(),0);
    await order.getByRole("button",{name:"حفظ",exact:true}).click();
    assert.deepEqual(await page.evaluate(()=>[App.current(0).sheetCode,App.current().sheetCode]),["رمز-مستقل","نقل-خاص"]);
    assert.deepEqual(await page.evaluate(()=>PrintPlan.arrange([...$("pages").children],d,false,"duplex").map(p=>p.dataset.page||"blank")),[String(await page.evaluate(()=>App.page)),"blank","0","blank"]);
    assert.deepEqual(await page.evaluate(()=>PrintPlan.arrange([...$("pages").children],d,false,"simplex").map(p=>p.dataset.page)),[String(await page.evaluate(()=>App.page)),"0"]);
    await orderButton.click();
    assert(await flags.first().isChecked());
    assert.equal(await order.locator(".layout-auto").count(),1);
    await order.getByRole("button",{name:"إغلاق",exact:true}).click();
    await orderButton.click();await order.getByRole("button",{name:"الترتيب التلقائي"}).click();
    await order.getByRole("button",{name:"حفظ",exact:true}).click();
    assert.equal(await page.evaluate(()=>App.scene.printLayouts["book:0"]),undefined);
    let release;
    holdPublish=new Promise(resolve=>release=resolve);
    const received=new Promise(resolve=>notifyPublish=resolve);
    await page.getByRole("button",{name:"اعتماد التصميم",exact:true}).click();await received;
    const wait=page.getByRole("dialog",{name:"جارٍ اعتماد التصميم"});assert(await wait.isVisible());
    await page.keyboard.press("Escape");assert(await wait.isVisible());
    release();await wait.waitFor({state:"detached"});
    const designs=settings.locator("details[open]").filter({has:page.getByText("التصاميم والملء",{exact:true})});
    await designs.getByRole("button",{name:"إضافة قالب عقد",exact:true}).click();
    await page.locator("dialog.template-dialog").getByRole("button",{name:"إلغاء"}).click();
    await designs.getByRole("button",{name:"إضافة قالب كتاب",exact:true}).click();
    await page.locator("dialog[open]").getByRole("button",{name:"إغلاق"}).click();
    assert.equal(await page.evaluate(()=>App.mode),"fill");
    await settings.getByRole("button",{name:"رجوع",exact:true}).click();
    await page.locator("#salesWorkspace .forms-register").waitFor();
    await page.evaluate(async()=>{await SalesForms.leave(false);Services.home=false;d.contractType="installment";d.buyer="اختبار احتفاظ";App.scene=null;render();});
    const cashScope=await choose();
    await page.evaluate(()=>{const flush=Services.flush.bind(Services);Services.flush=async()=>{Services.flush=flush;await new Promise(resolve=>window.finishTestFlush=resolve);return flush();};});
    const cashReady=open(cashScope,"contract:cash","1");
    await page.waitForFunction(()=>typeof window.finishTestFlush==="function");
    assert(await page.locator(".workspace").isHidden());
    await page.evaluate(()=>window.finishTestFlush());await cashReady;
    await page.locator(".workspace").waitFor();
    assert.equal(await page.evaluate(()=>App.page),1);
    await orderButton.click();
    assert.equal(await order.getByRole("textbox").first().inputValue(),"face-cash");
    const codes=await order.getByRole("textbox").evaluateAll(nodes=>nodes.map(el=>el.value));
    assert.equal(codes.filter(code=>code==="face-cash").length,1);
    await order.getByRole("textbox").first().fill("driving");
    await order.getByRole("button",{name:"حفظ",exact:true}).click();
    assert(await order.getByRole("textbox").first().evaluate(el=>!el.validity.valid));
    await order.getByRole("button",{name:"إغلاق"}).click();
    await bar.getByRole("button",{name:"رجوع",exact:true}).click();
    assert.deepEqual(await page.evaluate(()=>[ContractTemplates.scopeKey(),d.buyer]),["contract:installment","اختبار احتفاظ"]);
    assert.deepEqual(published,["book:0"]);
    await open(await choose(),"book:12001");
    await pageButton.click();
    assert.equal(await manage.locator("output").textContent(),"ownership-customer-transfer");
    await manage.getByRole("button",{name:"إلغاء"}).click();
    const storageCases=await page.evaluate(async()=>{
      const nativePut=IDBObjectStore.prototype.put,nativeGet=IDBObjectStore.prototype.get;
      IDBObjectStore.prototype.put=function(value,key){
        if(key==="abort-test"){const request=nativePut.call(this,value,key);this.transaction.abort();return request;}
        if(key?.startsWith("designDraft:")||["backups","config","beforeApprovalBackup"].includes(key))
          throw new DOMException("Test full storage","QuotaExceededError");
        return nativePut.call(this,value,key);
      };
      const aborted=await putDB("abort-test",true).then(()=>false,e=>e.diagnostic);
      const scope=ContractTemplates.scopeKey(),node=App.create("text");
      node.html="مسودة مؤقتة";App.persist();await App.draftQueue;
      const status=$("saveStatus").textContent;
      await WorkspaceShell.startDesign("contract:exchange","استبدال",1,false);
      await WorkspaceShell.startDesign(scope,"كتاب",null,false);
      IDBObjectStore.prototype.get=function(key){
        if(key==="designDraft:contract:installment")throw new DOMException("Test unavailable storage","InvalidStateError");
        return nativeGet.call(this,key);
      };
      const retained=App.node(node.id)?.html;
      await WorkspaceShell.startDesign("contract:installment","أقساط",1,false);
      const readFailure=$("saveStatus").textContent;
      IDBObjectStore.prototype.get=nativeGet;
      await WorkspaceShell.startDesign(scope,"كتاب",null,false);
      window.restoreDesignStorage=()=>{IDBObjectStore.prototype.put=nativePut;};
      return {aborted,retained,status,readFailure,otherState:Diagnostics.identify(new DOMException("inactive item","InvalidStateError"),"renderer")};
    });
    assert.equal(storageCases.aborted,"storage");assert.equal(storageCases.retained,"مسودة مؤقتة");
    assert.match(storageCases.status,/مؤقتاً/);assert.match(storageCases.readFailure,/فُتحت النسخة المعتمدة/);
    assert.equal(storageCases.otherState,"renderer");
    publishDenied=true;
    const approve=page.getByRole("button",{name:"اعتماد التصميم",exact:true});
    await approve.click();await page.locator("#feedbackAccept").click();
    assert.equal(await page.evaluate(()=>App.mode),"design");assert.deepEqual(published,["book:0"]);
    publishDenied=false;await approve.click();
    await page.waitForFunction(()=>App.mode==="fill"&&!App.approving);
    assert.deepEqual(published,["book:0","book:12001"]);
    await page.evaluate(()=>window.restoreDesignStorage());
    // A cache which became read-only overnight must still expose yesterday's saved draft.
    await page.evaluate(async()=>{
      const scope="contract:cash",scene=ContractTemplates.scoped(cfg.design,scope);
      scene.cashTemplate.name="مسودة محفوظة قبل امتلاء التخزين";
      await putDB("designDraft:"+scope,{version:6,scope,scene,baseRevision:cfg.sharedRevision});
      sessionStorage.setItem("fixture-read-only-start","1");
    });
    await page.addInitScript(()=>{
      if(!sessionStorage.getItem("fixture-read-only-start"))return;
      sessionStorage.removeItem("fixture-read-only-start");
      const put=IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put=function(value,key){
        if(key==="config"){IDBObjectStore.prototype.put=put;throw new DOMException("Full on startup","QuotaExceededError");}
        return put.call(this,value,key);
      };
    });
    await page.reload();await page.waitForFunction(()=>typeof startReady!=="undefined"&&startReady&&
      !document.documentElement.hasAttribute("data-restoring-position")&&!WorkspaceShell.launchingEditor);
    const recovered=await page.evaluate(async()=>{
      await SharedDefaults.ready();await WorkspaceShell.startDesign("contract:cash","عقد نقدي",1,false);
      return {name:App.scene.cashTemplate.name,temporary:!!sessionStore};
    });
    assert.deepEqual(recovered,{name:"مسودة محفوظة قبل امتلاء التخزين",temporary:true});
    console.log("PASS design draft recovery after disconnect, aborted writes, per-template temporary edits and hosted approval with full storage");
    await bar.getByRole("button",{name:"رجوع",exact:true}).click();
    await page.waitForFunction(()=>App.mode!=="design"&&!WorkspaceShell.previewContext&&!SalesForms.panel.hidden&&SalesForms.listing);
    await choose();await picker.getByRole("button",{name:"رجوع"}).click();
    // Leave the previous test's intentionally temporary, read-only session.
    await page.reload();
    await page.waitForFunction(()=>typeof startReady!=="undefined"&&startReady&&!WorkspacePosition.restoring&&!sessionStore);
    await settings.getByRole("button",{name:"إضافة قالب كتاب",exact:true}).click();
    const bookDialog=page.locator(".studio-dialog[open]");
    const beforeNew=published.length;
    const created=async title=>{
      await page.waitForFunction(title=>typeof startReady!=="undefined"&&startReady&&App.mode==="design"&&!WorkspaceShell.launchingEditor&&
        WorkspaceShell.previewContext?.title===title&&!WorkspacePosition.restoring,title);
      assert(await settings.isHidden());
      assert(await picker.isHidden());
      assert(await approve.isVisible());
      assert(await page.evaluate(()=>!d.recordId&&!d.number&&App.page===App.displayPages[0].id));
      return page.evaluate(()=>ContractTemplates.scopeKey());
    };
    const finish=async()=>{
      await approve.click();
      await page.waitForFunction(()=>App.mode==="fill"&&!App.approving);
      await settings.getByRole("button",{name:"إضافة قالب كتاب",exact:true}).waitFor();
    };
    await bookDialog.getByLabel("اسم الكتاب").fill("كتاب الفرع التجريبي");
    await bookDialog.getByLabel("إتاحة الكتاب").selectOption("selected");
    await bookDialog.getByRole("button",{name:"حفظ القالب"}).click();
    assert(await bookDialog.isVisible());
    await bookDialog.getByLabel("الدورة").check();
    await bookDialog.getByRole("button",{name:"حفظ القالب"}).click();
    await bookDialog.waitFor({state:"detached"});
    const newScope=await created("كتاب الفرع التجريبي");
    assert.match(newScope,/^book:\d+$/);
    assert.equal(published.length,beforeNew);
    assert.equal(await page.evaluate(()=>App.current().id),Number(newScope.slice(5)));
    assert.equal(await page.evaluate(()=>Workbench.bookChoices().some(([name])=>name==="كتاب الفرع التجريبي")),false);
    const mark=await page.evaluate(async()=>{
      const node=App.create("text");node.html="قبل الاعتماد";App.render();App.persist();await App.draftQueue;return node.id;
    });
    await page.reload();
    assert.equal(await created("كتاب الفرع التجريبي"),newScope);
    assert.equal(await page.evaluate(id=>App.node(id)?.html,mark),"قبل الاعتماد");
    publishDenied=true;await approve.click();await page.locator("#feedbackAccept").click();
    assert.equal(await created("كتاب الفرع التجريبي"),newScope);
    publishDenied=false;await finish();
    assert.deepEqual(published.slice(beforeNew),[newScope]);
    assert.deepEqual(layouts[newScope].layout.initialBranches,["b"]);
    assert.equal(layouts[newScope].layout.pages[0].name,"كتاب الفرع التجريبي");
    assert(layouts[newScope].layout.pages[0].nodes.some(n=>n.id===mark));
    assert(await page.evaluate(()=>Workbench.bookChoices().some(([name])=>name==="كتاب الفرع التجريبي")));
    await settings.getByRole("button",{name:"إضافة قالب عقد",exact:true}).click();
    const contractDialog=page.locator("dialog.template-dialog[open]");
    await contractDialog.getByLabel("اسم القالب").fill("نقدي مخصص");
    await contractDialog.locator("[name=base]").selectOption("cash");
    await contractDialog.getByRole("button",{name:"حفظ القالب"}).click();
    const newContract=await created("نقدي مخصص");
    assert.match(newContract,/^contract:template-/);
    assert.equal(await page.evaluate(()=>d.contractType),"cash");
    assert.equal(published.length,beforeNew+1);
    const listed=()=>page.evaluate(async()=>(await SalesForms.typeChoices(()=>{},true)).some(([name])=>name==="نقدي مخصص"));
    assert.equal(await listed(),false);
    const contractMark=await page.evaluate(()=>{
      const node=App.create("text");node.html="تعديل القالب الجديد";App.render();return node.id;
    });
    await finish();
    assert(await listed());
    assert.equal(published.at(-1),newContract);
    const contract=layouts[newContract].layout.contractTemplates.find(t=>"contract:"+t.id===newContract);
    assert.equal(contract.name,"نقدي مخصص");
    assert(contract.pages[0].page.nodes.some(n=>n.id===contractMark));
    await settings.getByRole("button",{name:"إضافة قالب كتاب",exact:true}).click();
    await bookDialog.getByLabel("اسم الكتاب").fill("نسخة كتاب الفرع");
    await bookDialog.getByLabel("ابدأ من صفحة").selectOption({label:"كتاب الفرع التجريبي"});
    await bookDialog.getByRole("button",{name:"حفظ القالب"}).click();
    const copy=await created("نسخة كتاب الفرع");
    assert.notEqual(copy,newScope);
    assert.equal(await page.evaluate(id=>App.node(id)?.html,mark),"قبل الاعتماد");
    await finish();
    assert.equal(published.at(-1),copy);
    assert.equal(layouts[copy].layout.initialBranches,"all");
    assert.equal(layouts[copy].layout.pages[0].name,"نسخة كتاب الفرع");
    console.log("PASS new book and contract open in their own editor, reload, retry and explicit first approval");
    await settings.getByRole("button",{name:"إدارة القوالب",exact:true}).click();
    const catalog=page.getByRole("dialog",{name:"إدارة القوالب"});
    const renameable="تعهد استلام مركبة";
    await catalog.getByLabel("لون "+renameable).evaluate(el=>{el.value="#302030";el.dispatchEvent(new Event("change"));});
    await page.waitForFunction(()=>PagesTemplates.latest.layouts["contract:template-catalog"]?.layout.bookColors?.["book:184103"]==="#302030");
    assert.equal(await page.evaluate(()=>Workbench.bookChoices().find(([t])=>t==="تعهد استلام مركبة")[3]),"#302030");
    const publishedBook=await page.evaluate(async key=>{
      const base=await PagesTemplates.read();
      return [base.letterTemplates.find(t=>"book:"+t.id===key)?.name,
        SheetLibrary.bookColor(184103,base.design)];
    },newScope);
    assert.deepEqual(publishedBook,["كتاب الفرع التجريبي","#302030"]);
    console.log("PASS branch selection, new book publishing and color settings");
    await catalog.getByRole("button",{name:"حذف قالب "+renameable,exact:true}).click();
    await page.locator("#feedbackCancel").click();
    assert(await catalog.getByRole("button",{name:"حذف قالب "+renameable,exact:true}).isVisible());
    await catalog.getByRole("button",{name:"حذف قالب "+renameable,exact:true}).click();
    await page.locator("#feedbackDialog .delete-hold").click({delay:1700});
    await catalog.getByRole("button",{name:"استعادة قالب "+renameable,exact:true}).waitFor();
    publishDenied=true;
    await catalog.getByRole("button",{name:"حذف قالب نقدي",exact:true}).click();
    await page.locator("#feedbackDialog .delete-hold").click({delay:1700});
    await page.locator("#feedbackAccept").click();
    assert(await catalog.getByRole("button",{name:"حذف قالب نقدي",exact:true}).isVisible());
    publishDenied=false;
    await catalog.getByRole("button",{name:"حذف قالب نقدي",exact:true}).click();
    await page.locator("#feedbackDialog .delete-hold").click({delay:1700});
    await catalog.getByRole("button",{name:"استعادة قالب نقدي",exact:true}).waitFor();
    assert.deepEqual(layouts["contract:template-catalog"].layout.retiredTemplates,["book:184103","contract:cash"]);
    // Simulate a new build hash; the catalog is independent of the page layouts it hides.
    layouts["contract:template-catalog"].baseHash="0".repeat(64);
    assert.deepEqual(await page.evaluate(async()=>{
      const base=await PagesTemplates.read();
      const data={...fresh(),standaloneBook:"184103"};
      const scene=ContractTemplates.scoped(cfg.design,"book:184103");
      const byContract=await SalesForms.typeChoices(()=>{},true);
      const byForm=await SalesForms.typeChoices(()=>{});
      return [SheetLibrary.retired("book:184103",base.design),SheetLibrary.retired("contract:cash",base.design),
        Workbench.bookChoices().some(([name])=>name==="تعهد استلام مركبة"),
        byContract.some(([name])=>name==="كاش"),byForm.some(([name])=>name==="كاش"),
        SheetLibrary.catalog().some(([scope])=>scope==="book:184103"),
        Letters.pages(scene,scene.pages,data.standaloneBook)[0]?.id];
    }),[true,true,false,false,false,true,184103]);
    await catalog.getByRole("button",{name:"استعادة قالب "+renameable,exact:true}).click();
    await page.locator("#feedbackAccept").click();
    await catalog.getByRole("button",{name:"حذف قالب "+renameable,exact:true}).waitFor();
    assert(await page.evaluate(()=>Workbench.bookChoices().some(([name])=>name==="تعهد استلام مركبة")));
    await catalog.getByRole("button",{name:"رجوع",exact:true}).click();
    console.log("PASS template removal, restoration, publication errors and use of archived layouts");

    // Use the actual settings route, a newly published letter and a fresh page load.
    const launchLetter=async()=>{
      await settings.getByRole("button",{name:"تصميم المستند",exact:true}).click();
      await open(picker.getByLabel("العقد أو الكتاب"),newScope);
    };
    const publishLetter=async()=>{
      await page.getByRole("button",{name:"اعتماد التصميم",exact:true}).click();
      await page.waitForFunction(()=>App.mode==="fill"&&!App.approving);
      await settings.waitFor({state:"visible"});
    };
    await launchLetter();
    const variableBox=await page.evaluate(()=>{
      const node=App.create("text");Object.assign(node,{html:"{{qaLetterField}}",x:30,y:50,z:999});
      App.render();App.persist();return node.id;
    });
    await publishLetter();
    assert(!("initialBranches" in layouts[newScope].layout));
    const containsField=()=>layouts[newScope].layout.pages.some(p=>p.nodes.some(n=>n.id===variableBox));
    assert(containsField());
    await launchLetter();
    assert.equal(await page.locator("#bookInput-qaLetterField").count(),1);
    await page.locator('#pages [data-node="'+variableBox+'"]').click();
    await page.locator('[data-action="delete"]').click();
    assert.equal(await page.locator("#bookInput-qaLetterField").count(),0);
    await publishLetter();
    assert(!containsField());
    await page.reload();
    await settings.getByRole("button",{name:"تصميم المستند",exact:true}).waitFor();
    await launchLetter();
    assert.equal(await page.locator("#bookInput-qaLetterField").count(),0);
    assert.equal(await page.locator('#pages [data-node="'+variableBox+'"]').count(),0);
    await page.evaluate(()=>App.leave());
    console.log("PASS approved variable box removed from hosted layout and fill after reload");
    account.companies[0].role="employee";account.companies[0].department="sales";
    await page.reload();await page.locator("#salesWorkspace .forms-register").waitFor();
    assert.equal(await page.evaluate(()=>SalesForms.currentTab),"forms");
    assert.equal(await page.evaluate(()=>App.mode==="design"),false);
    assert.equal(await page.locator(".workspace-menu button").filter({hasText:"سجل الأخطاء"}).count(),0);
    assert.equal(await page.getByRole("button",{name:"الأدوات والإعدادات"}).count(),0);
    await serve.newForm(page);
    const formTypes=page.locator('form-paper-viewer select[data-key="contractType"]');
    assert.equal(await formTypes.inputValue(),"installment");
    assert.equal(await formTypes.locator('option[value="cash"]').count(),0);
    assert(actions.includes("template_catalog"));
    assert(!actions.some(a=>["reserve","issue","draft","propose"].includes(a)));
    assert.deepEqual(errors,[]);console.log("PASS template selection and resume, double-click text editing and dragging, page order and page code validation");
  }finally{await browser.close();await server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
