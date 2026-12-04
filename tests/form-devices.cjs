const assert=require("node:assert/strict");
const path=require("node:path");
const {chromium,devices}=require("playwright");
const serve=require("./server.cjs");

// Run against a local build so the normal contract editor can open without a cloud account.
(async()=>{
  const server=await serve(process.env.CONTRACT_TEST_BUILD||path.resolve(__dirname,"../dist"));
  const browser=await chromium.launch({channel:process.env.TEST_BROWSER_CHANNEL||"msedge"});
  try{
    for(const [name,options,phone] of [
      ["iPhone",devices["iPhone 13"],true],["Android",devices["Pixel 7"],true],
      ["iPad",devices["iPad (gen 7)"],false],["desktop",{viewport:{width:390,height:844}},false]
    ]){
      const context=await browser.newContext(options);
      try{
        const page=await context.newPage();
        await page.goto(server.url);
        await page.waitForFunction(()=>startReady);
        if(await page.locator("#setupDialog").isVisible()){
          await page.locator("#setupBranch").fill("الدورة");await page.locator("#setupOrganizer").fill("اختبار محلي");
          await page.locator("#setupTitle").fill("موظف العقود");await page.locator("#setupForm button").click();
          await page.locator("#setupDialog").waitFor({state:"hidden"});
        }
        await page.evaluate(async()=>{await Services.createContract();await document.fonts.ready;});
        const viewer=page.locator("#contractPaper form-paper-viewer");
        const field=k=>viewer.locator('[data-key="'+k+'"]');
        await field("buyer").waitFor();
        const structure=await viewer.evaluate(v=>{
          const at=k=>v.querySelector('[data-key="'+k+'"]').getBoundingClientRect();
          const b=at("buyer"),g=at("guarantor"),first=at("extras.0.amount"),note=at("notes"),p=v.querySelector(".sales-paper"),svg=p.querySelector(".form-art");
          return {sellerAtTop:at("formSellerName").top<b.top,phone:v.phone,stack:g.top>b.bottom&&note.top>first.bottom,side:b.top===g.top&&first.top===note.top,
            fits:p.offsetWidth<=v.area.clientWidth+1,art:getComputedStyle(svg).display!=="none",zoom:v.scale};
        });
        assert(structure.sellerAtTop,"seller is among the top editing controls");
        assert.equal(structure.phone,phone,name+" device detection");
        assert(structure.art&&structure.fits&&structure.zoom>0,JSON.stringify(structure));
        assert(phone?structure.stack:structure.side,name+" section order");
        if(name==="desktop"){
          const commit=async(k,v)=>{await field(k).fill(v);await field(k).press("Tab");};
          await commit("model","2024");await commit("plate","٢٤ A١٢٣٤");
          await page.waitForFunction(()=>d.companyId==="bakheet");
          await field("plateRegionOverride").selectOption("baghdad");
          await page.waitForFunction(()=>d.companyId==="imad"&&context().plate.includes("بغداد"));
          await field("companyId").selectOption("bakheet");
          await commit("model","2025");
          assert.deepEqual(await page.evaluate(()=>[normalizeData(clone(d)).plateCompanyMode,d.companyId,d.plateRegionOverride]),["manual","bakheet","baghdad"]);
          await field("companyId").selectOption("auto");
          await page.waitForFunction(()=>d.companyId==="imad");
          assert.deepEqual(await page.evaluate(()=>["٢١","22","۲۳","24"].map(n=>Plate.region(n+" س 123"))),Array(4).fill("north"));
          assert.equal(await page.evaluate(()=>Plate.region("123456")),"");
          assert.equal(await page.evaluate(()=>Plate.suggestedCompany({...fresh(),plate:"14 A1234",model:"2020"})),"imad");
          assert(await page.evaluate(()=>{cfg.plateCompanyRouting=false;const off=!Plate.suggestedCompany({...fresh(),plate:"22 A1234"});delete cfg.plateCompanyRouting;return off;}));
        }
        const buyer=field("buyer"),node=await buyer.elementHandle();await buyer.fill("بيانات تجربة");
        for(const size of [{width:375,height:430},{width:950,height:500}]){
          await page.setViewportSize(size);
          await viewer.evaluate(v=>v.resize());
          assert(await buyer.evaluate((el,original)=>el===original&&document.activeElement===el&&el.value==="بيانات تجربة",node));
          assert.equal(await viewer.evaluate(v=>v.phone),phone);
        }
        await page.setViewportSize(options.viewport);
        if(phone){
          await field("notes").focus();
          await page.waitForFunction(el=>{const r=el.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight+2;},await field("notes").elementHandle());
        }
        const check=await page.evaluate(()=>{
          const result=[];
          if(FormPaper.isPhone({userAgent:"Mozilla/5.0 (Macintosh; Intel Mac OS X) Safari/605",maxTouchPoints:5})||
             FormPaper.isPhone({userAgent:"Mozilla/5.0 (Linux; Android 14; Tablet) Chrome/130 Safari/537",maxTouchPoints:5}))return [];
          for(const contractType of ["cash","installment","exchange","external"]){
            const f={branch:"الدورة",approved:true,approved_by:"معتمد تجريبي",data:{...fresh(),contractType}};
            const paper=FormPaper.layout(f).flat(),screen=FormPaper.layout(f,{phone:FormPaper.isPhone()}).flat();
            const at=(sh,k)=>sh.find(s=>s.key===k),keys=sh=>sh.filter(s=>s.kind==="field").map(s=>s.key).sort();
            const [v]=FormPaper.editor(f,true),svg=v.querySelector(".form-art").viewBox.baseVal;
            const allWithin=screen.every(s=>s.x>=-.001&&s.y>=0&&s.x+s.w<=svg.width+.001&&s.y+s.h<=svg.height+.001);
            const old=at(screen,"oldCar"),car=at(screen,"car");
            const stamp=screen.find(s=>s.opacity===.73),seller=at(screen,"formSellerId");
            result.push({types:JSON.stringify(keys(paper))===JSON.stringify(keys(screen)),bounds:allWithin,
              sections:!FormPaper.isPhone()||((!old||old.y<car.y)&&stamp.y+stamp.h<seller.y),
              paper:paper.every(s=>s.x+s.w<=794.001&&s.y+s.h<=1123.001),width:svg.width});
          }
          return result;
        });
        assert(check.length===4&&check.every(r=>r.types&&r.bounds&&r.sections&&r.paper&&r.width===(phone?378:794)),JSON.stringify(check));
        console.log("PASS "+name+" form, field order, focus and print geometry");
      }finally{await context.close();}
    }
  }finally{await browser.close();await server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
