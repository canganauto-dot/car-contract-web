const assert=require("node:assert/strict");
const path=require("node:path");
const {chromium,devices}=require("playwright");
const serve=require("./server.cjs");

async function checkLandscapeKeyboard(page,viewer,field){
  const landscape={width:1080,height:810},keyboardHeight=430;
  await page.setViewportSize(landscape);
  const view=await viewer.elementHandle();
  const settled=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const settledZoom=async()=>{await settled();return viewer.evaluate(v=>v.scale);};
  const expectFieldVisible=async key=>{
    const input=await field(key).elementHandle();
    await page.waitForFunction(el=>{
      const viewport=visualViewport,area=el.closest(".form-paper-area").getBoundingClientRect(),box=el.getBoundingClientRect();
      const x=box.left+box.width/2,top=Math.max(area.top,viewport.offsetTop),bottom=Math.min(area.bottom,viewport.offsetTop+viewport.height);
      return document.activeElement===el&&box.top>=top-2&&box.bottom<=bottom+2&&x>=Math.max(area.left,viewport.offsetLeft)-2&&x<=Math.min(area.right,viewport.offsetLeft+viewport.width)+2;
    },input,{timeout:5000});
  };
  for(const mode of ["overlay","resize"]){
    // Safari can reduce only the visual viewport. Embedded browsers may resize the layout too.
    if(mode==="resize"){
      await page.locator("#paperActionsToggle").click();
      await page.getByRole("button",{name:"تكبير الاستمارة",exact:true}).click();
      await page.keyboard.press("Escape");
    }
    const before=await settledZoom();
    await field("buyer").focus();
    await settled();
    if(mode==="overlay"){
      await page.evaluate(height=>{
        Object.defineProperty(visualViewport,"height",{value:height,configurable:true});
        visualViewport.dispatchEvent(new Event("resize"));
      },keyboardHeight);
    }else await page.setViewportSize({...landscape,height:keyboardHeight});
    await page.waitForFunction(([v,base])=>v.scale>base+.01,[view,before],{timeout:5000});
    await expectFieldVisible("buyer");
    await field("payment").focus();
    await expectFieldVisible("payment");
    await field("payment").fill("50000");
    assert.equal(await field("payment").inputValue(),"50000");
    if(mode==="resize")await field("payment").blur();
    if(mode==="overlay"){
      await page.evaluate(()=>{delete visualViewport.height;visualViewport.dispatchEvent(new Event("resize"));});
    }else await page.setViewportSize(landscape);
    await page.waitForFunction(([v,base])=>Math.abs(v.scale-base)<.01,[view,before],{timeout:5000});
    await field("payment").blur();
  }
  console.log("PASS landscape iPad keyboard zoom, field tracking and restoration of fit and manual zoom");
}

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
        await page.locator("#paperActionsToggle").click();
        assert(await page.locator("#paperActions #printForm").isVisible());
        assert(await page.locator("#publishEditorForm").isHidden());
        assert(await page.locator("#paperActions").evaluate(el=>{const r=el.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1;}));
        await page.keyboard.press("Escape");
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
        if(name==="iPad")await checkLandscapeKeyboard(page,viewer,field);
        if(name==="desktop"){
          const commit=async(k,v)=>{await field(k).fill(v);await field(k).press("Tab");};
          const addresses=[["buyerAddress","district","street","house"],["guarantorAddress","guarantorDistrict","guarantorStreet","guarantorHouse"]];
          for(const [i,part] of addresses.entries()){
            const dest=addresses[1-i],data=[i?"النجف":"بغداد","101","5",String(i+3)];
            for(const [j,key] of part.entries())await commit(key,data[j]);
            await field(dest[0]).fill("=");
            assert.deepEqual(await Promise.all(dest.map(k=>field(k).inputValue())),data);
            assert.deepEqual(await page.evaluate(keys=>keys.map(k=>d[k]),dest),data);
          }
          const plate=field("plate");
          const cases=await page.evaluate(()=>{
            const variants=["11 ق 61460","61460 ق 11","١١ ٦١٤٦٠ ق","61460 11 ق","ق ۱۱ ۶۱۴۶۰","ق 61460 11",
              "\u200f٦١٤٦٠-ق/١١\u200e","11ق61460","61460ق11","ق1161460","6146011ق"];
            return variants.map(value=>[Plate.region(value),Plate.parse(value).text,Plate.clean(Plate.printed(value))]);
          });
          for(const row of cases)assert.deepEqual(row,["baghdad","11 ق 61460","11 ق 61460"]);
          assert.deepEqual(await page.evaluate(()=>["ق 61460","٦١٤٦٠ ق","Q61460","61460Q"].map(plate=>[
            Plate.suggestedCompany({...fresh(),model:"2023",plate}),Plate.suggestedCompany({...fresh(),model:"2024",plate}),
            Plate.clean(Plate.printed(plate))
          ])),["ق 61460","61460 ق","Q61460","61460Q"].map(x=>["bakheet","imad",x]));
          await commit("model","2024");
          await plate.pressSequentially("٦١٤٦٠ ق ١١");
          assert.equal(await plate.inputValue(),"61460 ق 11");
          await plate.press("Tab");
          await page.waitForFunction(()=>d.plate==="11 ق 61460"&&d.companyId==="imad");
          assert.equal(await plate.inputValue(),"11 ق 61460");
          assert.deepEqual(await plate.evaluate(input=>[getComputedStyle(input).direction,getComputedStyle(input).unicodeBidi]),["ltr","isolate-override"]);
          assert(await page.evaluate(()=>{
            const display=FormPaper.displayValue({type:"plate",value:d.plate});
            return display===context().plate&&display==="\u206611 \u2066ق\u2069 61460\u2069";
          }));
          await commit("plate","ق ٠١٤٦٠ ٢٢");
          await page.waitForFunction(()=>d.companyId==="bakheet"&&d.plate==="22 ق 01460");
          await commit("plate","ق 61460");
          await page.waitForFunction(()=>d.companyId==="imad"&&d.plate==="ق 61460"&&Plate.clean(context().plate)===d.plate);
          await commit("plate","٢٤ A١٢٣٤");
          await page.waitForFunction(()=>d.companyId==="bakheet");
          await field("plateRegionOverride").selectOption("baghdad");
          await page.waitForFunction(()=>d.companyId==="imad"&&Plate.effective(d)==="baghdad"&&!context().plate.includes("بغداد"));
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
