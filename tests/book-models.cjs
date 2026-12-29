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
    let next=30;
    await page.route(/\/(?:functions\/v1|api)\/contract-access$/,route=>{
      const p=route.request().postDataJSON();
      const result={login:{account,sessionKey:"cookie."+"a".repeat(32),expires_at:Date.now()/1000+3600},
        session:account,layouts:{revision:"0",layouts:{}},layout_revision:"0",form_sellers:[],alerts:[],agent_directory:[],
        form_brand_preference:true,number:{number:String(next++)},draft:{version:1},document_page:{rows:[],more:false,scope:"desk"}};
      return route.fulfill({json:result[p.action]??{}});
    });
    await page.goto(web.url);
    const auth=page.locator("#startupThread form");
    await auth.locator("[name=username]").fill("office");await auth.locator("[name=password]").fill("fixture");
    await auth.getByRole("button",{name:"تسجيل الدخول",exact:true}).click();
    await page.locator("#salesWorkspace.bk-register").waitFor();
    const bar=page.locator("#workspaceHeader"),fields=page.locator("#bookFields");
    const addBook=async title=>{
      if(await page.locator("#salesWorkspace").isHidden())await serve.collection(bar,"كتب");
      const list=page.locator('.bk-template-list[aria-label="إضافة كتاب"]');
      await list.getByRole("button").first().waitFor();
      const items=await list.getByRole("button").allTextContents();
      assert(items.indexOf("نقل ملكية")<items.indexOf("تخويل قيادة"));
      assert(items.indexOf("استخدام")<items.indexOf("التنازل"));
      await list.getByRole("button",{name:"إضافة كتاب "+title,exact:true}).click();
      await fields.getByRole("heading",{name:title,exact:true}).waitFor();
      assert.equal(await fields.locator("#bookInput-branch").inputValue(),"الدورة");
      assert.deepEqual(await page.evaluate(()=>{
        const sheet=App.displayPages[0];
        BookModels.branchHeader(sheet);
        return [ctx.branch,sheet.nodes.filter(n=>n.html?.includes("{{branch}}")).length,
          $("pages").querySelector(".scene-page").transferValues.branch];
      }),["الدورة",1,"الدورة"]);
    };
    const set=async(id,value)=>{const input=fields.locator("#bookInput-"+id);await input.fill(value);await input.press("Tab");};
    const bookValues=()=>page.evaluate(()=>Object.assign({},ctx));
    for(const title of ["فتح حساب","غلق حساب"]){
      await addBook(title);
      assert.equal(await fields.locator("#bookCompany").inputValue(),"bakheet");
      assert(await fields.locator("#bookCompany").isDisabled());
      const opening=title==="فتح حساب";
      assert.equal(await fields.locator("#bookInput-bankName").inputValue(),opening?"مصرف نور العراق الاسلامي":"مصرف نور العراق الإسلامي");
      const body=await page.evaluate(()=>App.displayPages[0].nodes.find(n=>n.id.endsWith("-body")).html);
      assert(body.includes(opening?"مع تزويدهم بدفاتر صكوك":"راجين من مصرفكم الموقر التفضل باتخاذ الإجراءات اللازمة"));
      await set("bankName","مصرف الاختبار");await set("buyer","عميل الاختبار");await set("notes","ملاحظة للكتاب");
      await page.waitForFunction(()=>ctx.bankName==="مصرف الاختبار"&&ctx.notes==="ملاحظة للكتاب");
    }
    for(const title of ["نقل ملكية","تخويل قيادة","تعهد استلام مركبة","تعهد تسليم مركبة"]){
      await addBook(title);
      if(title==="نقل ملكية"){
        const places=await page.locator("#pages .letter-directory tr").evaluateAll(rows=>rows.map(r=>r.cells[0].textContent));
        assert(places.includes("ملعب الشعب")&&places.includes("البصرة")&&!places.includes("الرستمية"));
        const kept=await page.evaluate(()=>{
          const node=structuredClone(App.displayPages[0].nodes.find(n=>n.id==="transfer-agents"));
          const row="<tr><td><span> الرستمية </span></td><td>قديم</td><td>٠</td></tr>";
          node.html=node.html.replace("<tbody>","<tbody>"+row+row);
          const copy={...node,id:"copy"},other={...node,id:"vehicle",directory:false};
          const sheet={nodes:[node,copy,other]};
          TransferLetter.updateAgentRows(sheet);
          TransferLetter.updateAgentRows(sheet);
          return sheet.nodes.map(n=>n.html.includes("قديم"));
        });
        assert.deepEqual(kept,[false,false,true]);
        const transfer=await page.evaluate(()=>{
          const previous={cfg,d,ctx};
          try{
            const agent={branch:"أربيل",name:"وكيل توقيع تجريبي",agencyNo:"789"};
            cfg={...cfg,offlineAgentConfigured:false,provinceAgents:[agent],
              companies:cfg.companies.map(c=>({...c,transferAddressee:"اسم قديم"}))};
            d={...d,numberBranch:agent.branch};
            const sheet=clone(App.displayPages[0]);
            const title=sheet.nodes.find(n=>n.id==="transfer-to");
            title.html="إلى / السيد <b>{{transferAddressee}}</b> المحترم";
            sheet.qrFields=["buyer","transferAddressee","vin"];
            TransferLetter.upgradeAddressee(sheet);
            TransferLetter.upgradeAddressee(sheet);
            const lines=["bakheet","imad"].map(id=>{
              d.printCompanyId=d.companyId=id;
              ctx=context();
              return App.renderNode(title,sheet.id,false,sheet).textContent;
            });
            return {lines,agent:ctx.agent,no:ctx.agencyNo,qr:DocumentQR.selection(sheet),
              retired:"transferAddressee" in ctx||documentVariables(sheet).has("transferAddressee")||
                !!$("editTransferAddressee")||!!$("bookInput-transferAddressee")};
          }finally{({cfg,d,ctx}=previous);}
        });
        assert.deepEqual(transfer,{lines:["إلى / السيد وكيل شركة لؤلؤة البخيت المحترم","إلى / السيد وكيل شركة عماد الأرض المحترم"],
          agent:"وكيل توقيع تجريبي",no:"789",qr:["buyer","vin"],retired:false});
      }
      assert.equal(await fields.locator("#bookCompany option[value=imad]").count(),1);
      const car=fields.locator("#bookInput-car");
      await car.fill("HUNTER");
      await page.getByRole("option",{name:/HUNTER/}).first().click();
      assert.match(await page.evaluate(()=>d.car),/HUNTER/);
      const identity=()=>page.evaluate(()=>[d.companyId,d.numberBranch,d.number,d.recordId]);
      const original=await identity();
      await set("model","٢٠٢٣");await set("plate","١١ A12345");
      assert.equal(await fields.locator("#bookCompany").inputValue(),"bakheet");
      if(title==="نقل ملكية")assert.match(await page.locator('#pages [data-node="transfer-to"]').first().textContent(),/وكيل شركة لؤلؤة البخيت/);
      await set("model","2024");
      assert.equal(await fields.locator("#bookCompany").inputValue(),"imad");
      if(title==="نقل ملكية")assert.match(await page.locator('#pages [data-node="transfer-to"]').first().textContent(),/وكيل شركة عماد الأرض/);
      await fields.locator("#bookCompany").selectOption("pin");
      await set("plate","٢٢ B45678");
      assert.equal(await fields.locator("#bookCompany").inputValue(),"imad");
      await fields.locator("#bookCompany").selectOption("auto");
      assert.equal(await fields.locator("#bookCompany").inputValue(),"bakheet");
      await fields.locator("#bookCompany").selectOption("none");
      await set("plate","11 A12345");
      assert.equal(await fields.locator("#bookCompany").inputValue(),"none");
      assert.deepEqual(await identity(),original);
      if(!title.startsWith("تعهد"))continue;
      await set("buyer","عميل الاختبار");await set("vin","DUMMYVIN0123456789");
      const html=await page.evaluate(()=>App.displayPages[0].nodes.find(n=>n.id.endsWith("-body")).html);
      assert(html.includes(title.includes("استلام")?"بأاستلامي":"بتسليمي"));
      assert(html.includes("العشائرية"));
      await page.waitForFunction(()=>ctx.vin==="DUMMYVIN0123456789");
    }
    await addBook("تسوية");
    const waiver=fields.getByLabel("إظهار فقرة التنازل");
    const debt=fields.getByLabel("تسوية بدون مركبة"),bill=fields.getByLabel("طباعة كمبيالة");
    assert(!await debt.isChecked()&&!await bill.isChecked());
    const waiverParagraph=page.locator('#pages [data-node="book-184105-waiver"]');
    assert(await waiver.isChecked());
    await page.waitForFunction(()=>ctx.settlementWaiverText?.includes("بتنازلي عن المركبة"));
    await waiverParagraph.waitFor({state:"visible"});
    assert.deepEqual(await page.evaluate(()=>{
      const legacy=JSON.parse(JSON.stringify(d));
      delete legacy.bookValues.settlementWaiver;
      return [normalizeData(d).bookValues.settlementWaiver,BookModels.values(normalizeData(legacy,{archived:true})).settlementWaiverText];
    }),[true,""]);
    await set("model","2024");await set("plate","١١A12345");
    await page.waitForFunction(()=>printedCompany(d)==="imad");
    await set("plate","٦١٤٦٠ ق ٢٢");
    await page.waitForFunction(()=>printedCompany(d)==="bakheet"&&Plate.clean(ctx.plate)==="22 ق 61460");
    await set("plate","61460 ق 11");
    await page.waitForFunction(()=>printedCompany(d)==="imad"&&Plate.clean(ctx.plate)==="11 ق 61460");
    assert.equal(await fields.locator("#bookInput-plate").inputValue(),"11 ق 61460");
    await set("plate","ق 61460");
    await set("model","2023");
    await page.waitForFunction(()=>printedCompany(d)==="bakheet"&&Plate.clean(ctx.plate)==="ق 61460");
    await fields.locator("#bookCompany").selectOption("imad");
    await set("plate","٢٢A12345");
    assert.equal(await fields.locator("#bookCompany").inputValue(),"imad");
    await set("total","10000000");
    await page.waitForFunction(()=>ctx.settlementSummary==="خلال يومين من تاريخ توقيع");
    assert.deepEqual(await page.evaluate(()=>BookModels.errors(d)),[]);
    assert((await page.evaluate(()=>App.displayPages[0].nodes.find(n=>n.id.endsWith("-body")).html)).includes("حجز السيارة والتصرف بها"));
    await fields.getByRole("button",{name:"أقساط شهرية",exact:true}).click();
    await page.evaluate(()=>{
      const date=$("contractDate");date.value="2028-01-31";date.dispatchEvent(new Event("change"));
    });
    await page.waitForFunction(()=>d.firstDate==="2028-02-29"&&d.manualContractDate);
    await page.evaluate(()=>{
      const date=$("contractDate");date.value="";date.dispatchEvent(new Event("change"));
    });
    await page.waitForFunction(()=>d.firstDate===addMonths(today(),1)&&!d.manualContractDate);
    const input=async(label,value)=>{const el=fields.locator(".settlement-controls").getByLabel(label,{exact:true});await el.fill(value);await el.press("Tab");};
    await input("قيمة القسط الاعتيادي","3000000");await input("عدد الأقساط مع الأخير","3");
    const due=new Date(Date.now()+3*86400000).toISOString().slice(0,10);
    await input("تاريخ أول قسط (dd/mm/yyyy)",due.split("-").reverse().join("/"));
    assert(await waiver.isChecked());
    await page.waitForFunction(()=>ctx.settlementSummary?.includes("4,000,000")&&ctx.settlementWaiverText&&App.displayPages.some(x=>x.id===-1));
    const data=await page.evaluate(()=>{
      const pages=[...$("pages").querySelectorAll(".scene-page")];
      return {rows:BookModels.repayment(d).rows,duplex:PrintPlan.arrange(pages,d,false,"duplex").map(p=>p.dataset.page),
        face:PrintPlan.arrange(pages,d,true,"duplex").map(p=>p.dataset.page),errors:BookModels.errors(d),overflow:overflowIssues()};
    });
    assert.deepEqual(data.rows.map(r=>r.value),[3000000,3000000,4000000]);
    assert.deepEqual(data.duplex,["184105","-1"]);assert.deepEqual(data.face,["184105"]);
    assert.deepEqual(data.errors,[]);assert.deepEqual(data.overflow,[]);
    await set("buyer","زبون التسوية");
    const enteredPlate=await fields.locator("#bookInput-plate").inputValue();
    await debt.check();
    assert.equal(await waiver.count(),0);
    assert.equal(await fields.locator("#bookSection-vehicle").count(),0);
    assert.equal(await page.evaluate(()=>ctx.settlementWaiverText),"");
    await bill.check();
    await fields.locator("#bookInput-buyerId").fill("123456789");
    await fields.locator("#bookInput-buyerId").press("Tab");
    await page.waitForFunction(()=>ctx.buyerId==="123456789");
    const printed=await page.evaluate(()=>{
      const data=Services.issueSnapshot().data;
      const copy=JSON.parse(ContractFiles.pack(d)).data;
      const entry={data,kind:"printed",config:cfg};
      const pages=(mode,face=false)=>[...ArchiveOutput.papers(entry,face,true,mode).children];
      const simple=pages("simplex");
      return {plate:data.plate,stored:copy.plate,buyer:data.buyer,bill:data.bookValues.settlementBill,
        text:simple.map(p=>p.textContent),overflow:overflowIssues(),
        simple:simple.map(p=>p.dataset.page),duplex:pages("duplex").map(p=>p.dataset.page||"_"),
        face:pages("simplex",true).map(p=>p.dataset.page),
        notes:simple.at(-1).querySelectorAll('[data-node$="-title"]').length};
    });
    assert(!printed.plate&&!printed.stored&&printed.bill);
    assert.equal(printed.buyer,"زبون التسوية");
    assert.deepEqual(printed.simple,["184105","-1","7"]);
    assert.deepEqual(printed.duplex,["184105","-1","7","_"]);
    assert.deepEqual(printed.face,["184105"]);
    assert.doesNotMatch(printed.text.join(" "),/المركبة|السيارة|التنازل|بتنازلي|حجز|الشاصي|اللوحة|12345A/);
    assert.match(printed.text[0],/أتعهد بتسديد/);
    assert.match(printed.text[0],/4,000,000/);
    assert.match(printed.text[2],/10,000,000/);
    assert.match(printed.text[2],/عشرة ملايين/);
    assert.match(printed.text[2],/123456789/);
    assert.equal(printed.notes,1);
    assert.deepEqual(printed.overflow,[]);
    await debt.uncheck();
    assert.equal(await fields.locator("#bookInput-plate").inputValue(),enteredPlate);
    assert(await waiver.isChecked()&&await bill.isChecked());
    await page.locator('#pageRail [data-page="7"] input[type="checkbox"]').click();
    assert(!await bill.isChecked());
    assert(await page.locator('#pageRail [data-page="-1"] input[type="checkbox"]').isChecked());
    assert.equal(await page.locator('#pages [data-page="7"]').count(),0);
    await waiver.uncheck();
    await page.waitForFunction(()=>ctx.settlementWaiverText==="");
    await waiverParagraph.waitFor({state:"detached"});
    assert.equal(await page.evaluate(()=>normalizeData(JSON.parse(JSON.stringify(d))).bookValues.settlementWaiver),false);
    await page.evaluate(()=>{Workbench.switchBook(4);Workbench.switchBook(184105);});
    assert.equal(await waiver.isChecked(),false);
    await fields.getByRole("button",{name:"دفعات",exact:true}).click();
    assert.equal(await waiver.isChecked(),false);
    await fields.getByRole("button",{name:"إضافة دفعة",exact:true}).click();
    await input("قيمة الدفعة 1","4000000");
    await fields.getByRole("button",{name:"إضافة دفعة",exact:true}).click();
    await input("قيمة الدفعة 2","6000000");
    await page.waitForFunction(()=>ctx.settlementSummary?.includes("6,000,000"));
    assert.deepEqual(await page.evaluate(()=>BookModels.errors(d)),[]);
    assert.equal((await bookValues()).settlementSummary.includes("عددها (2)"),true);
    await debt.check();
    await bill.check();
    assert(await bill.isChecked());
    const paymentPages=await page.evaluate(()=>{
      const exported=JSON.parse(ContractFiles.pack(d)).data;
      const imported=normalizeData(exported);
      const papers=ArchiveOutput.papers({kind:"draft",data:imported,config:cfg},false,true,"simplex");
      return {pages:[...papers.children].map(p=>p.dataset.page),text:[...papers.children].map(p=>p.textContent),
        mode:BookModels.mode(imported),bill:BookModels.withBill(imported),skip:imported.skipSchedule};
    });
    assert.deepEqual([paymentPages.pages,paymentPages.mode,paymentPages.bill,paymentPages.skip],
      [["184105","-1","7"],"payments",true,""]);
    assert.match(paymentPages.text[0],/6,000,000/);
    assert.match(paymentPages.text[2],/10,000,000/);
    assert.doesNotMatch(paymentPages.text.join(" "),/المركبة|السيارة|التنازل|حجز/);
    await bill.uncheck();
    assert(await debt.isChecked());
    await debt.uncheck();
    await fields.getByRole("button",{name:"حذف الدفعة 1"}).click();
    await page.waitForFunction(()=>BookModels.errors(d).some(e=>e.includes("مجموع الدفعات")));
    const dealer=await page.evaluate(()=>{
      const page={id:12004,name:"نقل ملكية نيم",nodes:[{id:"buyer",x:19,y:105,w:174,html:"{{buyer}}"}]};
      BookModels.nim(page);BookModels.nim(page);
      return {parties:DocumentQR.parties(page),nodes:page.nodes.map(n=>n.html)};
    });
    assert.deepEqual(dealer.parties,{externalBuyer:"التاجر",buyer:"المشتري"});
    assert.deepEqual(dealer.nodes,["{{buyer}}","التاجر","{{externalBuyer}}"]);
    assert.deepEqual(errors,[]);
    console.log("PASS bank and vehicle letters, company routing, settlement waiver defaults and opt-out, payments and installment reverse, dealer field");
  }finally{await browser.close();await web.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
