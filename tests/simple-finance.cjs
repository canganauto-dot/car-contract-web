// Mobile sales entry -> publication -> the same fields on the finance sheet.
// The API is isolated. No staff accounts, forms or photos are written to Supabase.
const assert=require("node:assert/strict");
const {chromium,devices}=require("playwright"),serve=require("./server.cjs");
(async()=>{
  const web=await serve(process.env.CONTRACT_TEST_BUILD||"dist");
  const browser=await chromium.launch({channel:process.env.TEST_BROWSER_CHANNEL||"msedge"});
  const records=new Map(),errors=[];
  const btn=(p,name)=>p.getByRole("button",{name,exact:true});
  async function login(department,device={}){
    const page=await browser.newPage(device);
    page.setDefaultTimeout(12000);
    page.on("pageerror",e=>errors.push(e.message));
    const account={formsWorkspace:true,name:"موظف تجريبي",userId:department,companies:[{
      id:"bakheet",sharedBrand:true,name:"لؤلؤة البخيت",department,role:"employee",
      branches:[{id:"main",name:"الدورة"}],branchRoles:{main:"employee"}
    }]};
    await page.route("**/functions/v1/contract-access",async route=>{
      const p=route.request().postDataJSON();
      let result={login:{account,access_token:"dummy",refresh_token:"dummy",expires_at:Date.now()/1000+3600},
        session:account,layouts:{revision:"0",layouts:{}},layout_revision:"0",paper_fields:{},form_brand_preference:"bakheet",
        form_sellers:[],alerts:[],agent_directory:[],template_catalog:[]}[p.action]??{};
      if(p.action==="forms_list")result=[...records.values()].filter(row=>row.published||department==="sales");
      if(p.action==="form_read")result=records.get(p.id);
      if(p.action==="form_save"||p.action==="form_publish"){
        assert.equal(department,"sales");
        const row=records.get(p.id)||{id:p.id,branch:p.branch,company:p.company,version:0};
        assert.equal(row.version,p.version);
        const {data}=p;
        Object.assign(row,{data,kind:data.contractType,buyer:data.buyer||data.externalSeller||data.externalBuyer,
          vin:data.vin,total:data.total,changed:new Date().toISOString()});
        if(p.action==="form_publish")row.published=row.changed;
        records.set(p.id,row);result={version:++row.version};
      }
      await route.fulfill({json:result});
    });
    await page.goto(web.url);
    const auth=page.locator("#startupThread form");
    await auth.locator("[name=username]").fill(department);
    await auth.locator("[name=password]").fill("fixture");
    await btn(auth,"تسجيل الدخول").click();
    await page.locator("#salesWorkspace .forms-register").waitFor();
    return page;
  }
  try{
    const sales=await login("sales",devices["Pixel 7"]);
    const scenarios=[
      ["cash","كاش","buyer","cashReceived"],["installment","أقساط","buyer","deposit"],
      ["exchange","استبدال","buyer","deposit"],["external","خارجي","externalSeller","cashReceived"]
    ];
    const expected=new Map();
    for(const [type,title,party,received] of scenarios){
      await btn(sales,"+ فورمة").click();
      await btn(sales.locator(".shell-dropdown:popover-open"),title).click();
      if(!expected.size)await sales.locator(".form-mode-toggle").tap();
      const quick=sales.locator(".simple-form");
      await quick.waitFor();
      const field=key=>quick.locator('[data-key="'+key+'"]');
      const customer="زبون "+title;
      const values={[party]:customer,[party+"Phone"]:"07700000000",[party+"Address"]:"عنوان تجريبي",
        car:"HUNTER",vin:"TESTNEW0000000001",total:"26000000",formFees:"125000",[received]:"5000000"};
      if(type==="exchange"){
        Object.assign(values,{oldCar:"EADO",oldVin:"TESTOLD0000000002"});
        assert.equal(await field("oldVin").getAttribute("aria-label"),"رقم شاصي المركبة القديمة");
        assert.equal(await field("vin").getAttribute("aria-label"),"رقم شاصي المركبة الجديدة");
      }else assert.equal(await field("oldVin").count(),0);
      assert.equal(await field(received).getAttribute("aria-label"),"المبلغ الواصل");
      assert.equal(await field(received==="deposit"?"cashReceived":"deposit").count(),0);
      for(const [key,value] of Object.entries(values))await field(key).fill(value);
      await field(received).blur();
      assert(await quick.evaluate(el=>el.scrollWidth<=el.clientWidth));
      if(type==="exchange"){
        await sales.locator(".form-mode-toggle").tap();
        for(const key of ["oldCar","oldVin","car","vin"])assert.equal(await sales.locator('.sales-paper [data-key="'+key+'"]').inputValue(),values[key]);
        await sales.locator(".form-mode-toggle").tap();
        await quick.waitFor();
      }
      await btn(sales,"نشر").tap();
      await sales.locator("#salesWorkspace .forms-register").waitFor();
      expected.set(customer,values);
    }
    const finance=await login("finance");
    for(const [customer,values] of expected){
      await btn(finance,customer).click();
      const sheet=finance.locator(".sales-paper");
      await sheet.first().waitFor();
      const rendered=await sheet.locator("svg.form-art text").allTextContents();
      for(const [key,value] of Object.entries(values)){
        const input=sheet.locator('[data-key="'+key+'"]');
        assert(await input.isDisabled());
        assert.equal(await input.inputValue(),value,key);
        const shown=["formFees","total","deposit","cashReceived"].includes(key)?Number(value).toLocaleString("en-US"):value;
        assert(rendered.includes(shown),customer+" missing "+key+" in the visible finance sheet");
      }
      console.log("PASS mobile publication to read-only finance sheet",customer);
      await btn(finance,"رجوع").click();
      await finance.locator(".forms-register").waitFor();
    }
    assert.deepEqual(errors,[]);
  }finally{await browser.close();await web.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
