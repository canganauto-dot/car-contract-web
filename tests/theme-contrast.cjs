// Measure rendered colors on the staff archive and both QR entry points.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {chromium} = require("playwright");
const serve = require("./server.cjs");

const id = "00000000-0000-4000-8000-000000000026";
const account = {userId:"theme-fixture",name:"مدير الاختبار",formsWorkspace:true,companies:[
  {id:"bakheet",name:"لؤلؤة البخيت",role:"administrator",department:"contracts",sharedBrand:true,branches:[{id:"b",name:"الدورة"}],branchRoles:{}}
]};
const issuedAt=new Date().toISOString();
const records=[false,true].map((signed,i)=>({
  record:"theme-"+i,revision:"rev-"+i,version:1,signed,issuedAt,changed:issuedAt,
  printed:{companyId:"bakheet",numberBranch:"الدورة",recordId:"theme-"+i,contractType:"cash",number:String(i+1),buyer:"زبون تجريبي "+(i+1)}
}));
const documentInfo = {approved:true,brand:{code:"bakheet",name:"لؤلؤة البخيت"},fields:[
  ["number","العدد","26"],["buyer","المشتري","زبون تجريبي"],["car","المركبة","سيارة تجريبية"],
  ["plate","رقم اللوحة","11 A 12345"],["vin","الشاصي","TESTVIN12345678901"],["organizer","المنظّم","موظف الاختبار"]
].map(([key,label,value])=>({key,label,value}))};

function measure(checks) {
  const ctx=document.createElement("canvas").getContext("2d",{willReadFrequently:true});
  function luminance(color) {
    ctx.clearRect(0,0,1,1);
    ctx.fillStyle=color;
    ctx.fillRect(0,0,1,1);
    const [r,g,b,alpha]=ctx.getImageData(0,0,1,1).data;
    if(alpha!==255)throw Error("Non-opaque measurement "+color);
    const linear=v=>(v/=255)<=0.04045?v/12.92:((v+0.055)/1.055)**2.4;
    return linear(r)*0.2126+linear(g)*0.7152+linear(b)*0.0722;
  }
  function fills(style) {
    // The background color is a fallback. Test each visible gradient stop as well.
    const stops=style.backgroundImage.match(/(?:rgb|color)\([^)]+\)/g)||[];
    return [...new Set([style.backgroundColor,...stops])];
  }
  function background(element) {
    for(let p=element;p;p=p.parentElement){
      const style=getComputedStyle(p),color=style.backgroundColor;
      if(color!=="rgba(0, 0, 0, 0)"&&color!=="transparent")return fills(style);
    }
    throw Error("No background: "+element.tagName);
  }
  return checks.map(([selector,property="color",surface])=>{
    const el=document.querySelector(selector);
    if(!el)throw Error("Missing "+selector);
    const style=getComputedStyle(el);
    if(property==="borderTopColor"&&(style.borderTopStyle==="none"||parseFloat(style.borderTopWidth)<1))throw Error("Missing edge: "+selector);
    if(property==="backgroundColor"){
      for(const side of ["Top","Right","Bottom","Left"]){
        if(parseFloat(style["border"+side+"Width"]) && style["border"+side+"Color"]!=="rgba(0, 0, 0, 0)")
          throw Error("Unexpected button border: "+selector);
      }
    }
    const fg=property==="backgroundColor"?fills(style):[style[property]];
    const bg=background(surface?document.querySelector(surface):el);
    let weakest={ratio:Infinity};
    for(const fore of fg)for(const back of bg){
      const a=luminance(fore),b=luminance(back);
      const ratio=(Math.max(a,b)+0.05)/(Math.min(a,b)+0.05);
      if(ratio<weakest.ratio)weakest={selector,property,fore,back,ratio};
    }
    return weakest;
  });
}

(async()=>{
  const server=await serve(process.env.CONTRACT_TEST_BUILD||path.resolve(__dirname,"../dist"),{staticHost:true});
  const browser=await chromium.launch(process.env.TEST_BROWSER_CHANNEL?{channel:process.env.TEST_BROWSER_CHANNEL}:{});
  const min={text:Infinity,control:Infinity,fill:Infinity};
  function verify(palette,values) {
    for(const {selector,property,fore,back,ratio} of values){
      const group=property==="backgroundColor"?"fill":property==="color"?"text":"control";
      const minimum={fill:1.25,text:4.5,control:3};
      assert(ratio >= minimum[group],palette+" "+selector+" "+property+" "+fore+" on "+back+" = "+ratio.toFixed(2));
      min[group]=Math.min(min[group],ratio);
    }
  }
  try{
    const ctx=await browser.newContext({viewport:{width:1280,height:820},colorScheme:"dark",reducedMotion:"reduce",serviceWorkers:"block"});
    await ctx.route("**/functions/v1/contract-access",route=>{
      const {action}=route.request().postDataJSON();
      const fixtures={login:{access_token:"fixture",refresh_token:"fixture",expires_at:Date.now()/1000+3600,account},
        session:account,layout_revision:"0",layouts:{revision:"0",layouts:{}},diagnostic_report:true,diagnostic_list:[],paper_fields:{},
        list:records,document_permissions_get:{rules:{},defaults:{}},agent_directory:[],alerts:[],form_sellers:[],forms_list:[],qr_read:documentInfo,qr_verify:documentInfo};
      return route.fulfill({json:fixtures[action]??[]});
    });
    const app=await ctx.newPage();
    await app.goto(server.url);
    await app.locator("[name=username]").fill("test");await app.locator("[name=password]").fill("fixture");
    await app.getByRole("button",{name:"تسجيل الدخول",exact:true}).click();
    await app.waitForFunction(()=>typeof SalesForms!=="undefined"&&SalesForms.listing);
    const ids=await app.evaluate(()=>Object.keys(UIPreferences.themes));
    assert.equal(ids.length,16);
    for(const saved of ["pure-black","rose","silver","black-gold"])assert(ids.includes(saved));
    const setTheme=key=>app.evaluate(id=>UIPreferences.set("theme",id),key);
    await serve.collection(app,"عقود");
    await app.locator(".document-register .register-upload").first().waitFor();
    const assertCairo=async(page,selectors)=>{
      await page.evaluate(async()=>document.fonts.ready);
      for(const selector of selectors){
        const font=await page.locator(selector).first().evaluate(node=>getComputedStyle(node).fontFamily.split(",")[0].replace(/["']/g,""));
        assert.equal(font,"Cairo",selector);
      }
      assert(await page.evaluate(async()=> (await document.fonts.load('600 16px "Cairo"',"المركبة")).some(f=>f.status==="loaded")));
    };
    await assertCairo(app,[".bk-rail .bk-template","#workspaceHeader .register-search input",".document-register .forms-name"]);
    assert(await app.locator(".bk-rail .bk-logo").evaluate(async logo=>{
      await logo.decode();
      const css=getComputedStyle(logo);
      return css.objectFit==="cover"&&logo.clientWidth>110&&logo.clientWidth/logo.clientHeight>5;
    }),"The sidebar must show only the Arabic band of the enlarged wordmark");
    const archiveChecks=[
      ["#workspaceHeader .filter-period-select"],["#bkShell .bk-template"],
      ["#workspaceHeader .bk-title"],["#bkShell .bk-links button[aria-current=page]"],
      ["#workspaceHeader .workspace-menu summary"],["#salesWorkspace .register-search input"],
      ["#workspaceHeader .workspace-menu summary","backgroundColor","#workspaceHeader"],
      ["#salesWorkspace button[aria-controls=registerFilters]","backgroundColor","#workspaceHeader"],
      [".document-register .row-more","backgroundColor",".forms-register"],
      [".document-register .register-upload","backgroundColor",".forms-register"],
      [".document-register [data-signed=false] svg","stroke"],
      [".document-register [data-signed=true] svg","stroke"],
      ["#salesWorkspace .register-search input","borderTopColor","#workspaceHeader"]
    ];
    const output=process.env.THEME_SCREENSHOTS;
    if(output)fs.mkdirSync(output,{recursive:true});
    for(const key of ids){
      await setTheme(key);
      const surfaces=await app.evaluate(()=>{
        const target=document.documentElement.dataset.theme==="dark"?"rgb(0, 0, 0)":"rgb(255, 255, 255)";
        return ["#salesWorkspace","#workspaceHeader",".bk-rail",".forms-register"].filter(selector=>{
          const style=getComputedStyle(document.querySelector(selector));
          return style.backgroundColor!==target||style.backgroundImage!=="none";
        });
      });
      assert.deepEqual(surfaces,[],key+" neutral archive surfaces");
      verify(key,await app.evaluate(measure,archiveChecks));
      if(output&&["silver","black-gold","midnight","rose","pure-black","deep-ocean"].includes(key)){
        await app.setViewportSize(key==="silver"?{width:390,height:800}:{width:1280,height:820});
        await app.screenshot({path:path.join(output,"archive-"+key+".png")});
      }
    }
    await app.setViewportSize({width:1280,height:820});
    for(const menu of [".bk-rail .bk-template-list:not(.bk-books) button:nth-child(2)",".bk-write-form",".bk-books button:nth-child(2)"]){
      const item=app.locator(menu);
      await app.mouse.move(10,5);
      const fill=()=>item.evaluate(el=>getComputedStyle(el).backgroundColor);
      const resting=await fill();
      await item.hover();
      assert.notEqual(await fill(),resting,menu+" hover");
      for(const key of ids){
        await setTheme(key);
        verify(key,await app.evaluate(measure,[[menu],[menu,"backgroundColor",".bk-rail"]]));
      }
    }
    await app.locator(".bk-rail").getByRole("button",{name:"الإعدادات",exact:true}).click();
    const drawer=app.locator("#settingsDrawer");
    await drawer.getByText("الفروع",{exact:true}).click();
    await drawer.getByText("صلاحيات الفرع",{exact:true}).click();
    await drawer.locator(".document-permission-options summary").first().waitFor();
    await assertCairo(app,["#settingsDrawer .settings-option>summary",".document-permission-options summary"]);
    for(const key of ids){
      await setTheme(key);
      verify(key,await app.evaluate(measure,[
        [".branch-option:not([open])>summary"],[".branch-option[open]>summary"],[".document-permission-options summary"]
      ]));
    }
    const panel=app.locator("#settingsDrawer .settings-option").filter({has:app.getByText("المظهر",{exact:true})}).first();
    if(!await panel.evaluate(el=>el.open))await panel.locator("summary").first().click();
    const tiles=app.locator("#settingsDrawer .theme-tile");
    assert.equal(await tiles.count(),ids.length);
    await tiles.filter({hasText:"أسود وذهبي"}).click();
    assert.equal(await tiles.locator("input:checked").inputValue(),"black-gold");
    verify("tiles",await app.evaluate(measure,ids.map(id=>['.theme-tile:has(input[value="'+id+'"]) .theme-tile-face'])));
    await app.locator("#workspaceHeader .shell-back").click();
    await app.locator("#workspaceHeader .workspace-menu summary").click();
    await app.locator("#workspaceHeader").getByRole("button",{name:"المظهر",exact:true}).click();
    const appearance=app.getByRole("dialog",{name:"المظهر"});
    const light=appearance.getByRole("group",{name:"الثيمات الفاتحة"});
    const dark=appearance.getByRole("group",{name:"الثيمات الداكنة"});
    assert.equal(await light.getByRole("radio").first().inputValue(),"cloud");
    assert.equal(await dark.getByRole("radio").first().inputValue(),"graphite");
    assert.equal(await appearance.locator("input:checked").inputValue(),"black-gold");
    await light.locator(".theme-tile").first().click();
    await appearance.getByRole("button",{name:"إغلاق"}).click();
    assert.equal(await tiles.locator("input:checked").inputValue(),"cloud");
    await setTheme("silver");
    const publicPage=await ctx.newPage();
    await publicPage.goto(server.url+"reader/index.html?id="+id);
    await publicPage.getByRole("heading",{name:"معتمد",exact:true}).waitFor();
    assert.equal(await publicPage.locator("html").getAttribute("data-palette"),"silver");
    const image=await app.evaluate(id=>DocumentQR.picture({id,appOnly:true}).split(",")[1],id);
    await app.locator("#workspaceHeader .workspace-menu summary").click();
    await app.locator("#workspaceHeader").getByRole("button",{name:"ماسح الباركود"}).click();
    const reader=app.locator(".reader-window[open]");
    await reader.locator("#qrImage").setInputFiles({name:"fixture.png",mimeType:"image/png",buffer:Buffer.from(image,"base64")});
    await reader.getByRole("heading",{name:"معتمد",exact:true}).waitFor();
    for(const site of [app,publicPage])await assertCairo(site,["#verdict","#details [data-field=buyer] dd"]);
    const detailsChecks=[["#verdict"],["#details [data-field=buyer] dt"],["#details [data-field=buyer] dd"],
      ["#details [data-field=vin] dd"],["#details [data-field=note] dt"],["#details [data-field=note] dd"]];
    for(const key of ids){
      await setTheme(key);
      await publicPage.waitForFunction(id=>document.documentElement.dataset.palette===id,key);
      const staff=await app.evaluate(measure,detailsChecks),external=await publicPage.evaluate(measure,detailsChecks);
      assert.deepEqual(staff,external,key+" public/staff colors");
      verify(key,staff);
      verify(key,await app.evaluate(measure,[
        [".qr-result [data-next]"],[".qr-result [data-next]","backgroundColor",".qr-result-content"],
        [".reader-window .shell-back","backgroundColor",".reader-window header"]
      ]));
      assert.equal(await publicPage.locator("meta[name=theme-color]").getAttribute("content"),
        await app.locator("meta[name=theme-color]").getAttribute("content"));
    }
    for(const [key,width,height] of [["silver",390,800],["black-gold",1280,820],["rose",320,640]]){
      await setTheme(key);await app.setViewportSize({width,height});
      const geometry=await reader.evaluate(el=>{
        const root=el.querySelector(".qr-result"),card=el.querySelector(".qr-result-content"),button=card.querySelector("[data-next]");
        return {fits:root.scrollWidth===root.clientWidth&&card.scrollWidth===card.clientWidth,height:button.getBoundingClientRect().height};
      });
      assert(geometry.fits&&geometry.height>=44,key+" layout");
      if(output)await app.screenshot({path:path.join(output,key+".png")});
    }
    documentInfo.approved=false;
    await publicPage.reload();
    await publicPage.getByRole("heading",{name:"مرفوض",exact:true}).waitFor();
    for(const key of ids){
      await setTheme(key);
      await publicPage.waitForFunction(id=>document.documentElement.dataset.palette===id,key);
      verify(key,await publicPage.evaluate(measure,[["#verdict"]]));
    }
    await publicPage.emulateMedia({colorScheme:"light"});
    assert.equal(await publicPage.locator("html").getAttribute("data-palette"),ids.at(-1));
    console.log("PASS "+ids.length+" themes on mobile and desktop. Minimum text "+min.text.toFixed(2)+":1, button fill "+min.fill.toFixed(2)+":1, controls "+min.control.toFixed(2)+":1.");
    await ctx.close();
  }finally{await browser.close();await server.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
