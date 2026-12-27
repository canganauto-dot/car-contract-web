// Exercised by branch-access.cjs using real routines on a disposable database.
const assert=require("node:assert/strict"),path=require("node:path"),fs=require("node:fs");
module.exports=async(page,insert)=>{
  const out=process.env.AGENCY_SAMPLES;
  if(out)fs.mkdirSync(out,{recursive:true});
  const button=(name,root=page)=>root.getByRole("button",{name,exact:true});
  await button("الإعدادات",page.locator(".bk-rail")).click();
  await page.getByText("الوكالات وطلب الإصدار",{exact:true}).click();
  const form=page.locator(".agency-settings"),input=k=>form.locator('[name="'+k+'"]');
  await input("minimum").fill("٥٢٥");await input("maximum").fill("400000");
  await button("حفظ الإعدادات",form).click();
  assert.match(await form.locator("output").innerText(),/راجع/);
  await input("maximum").fill("600000");
  await input("title").fill("طلب تنظيم وكالات المركبات");
  await input("wording").fill("يرجى التفضّل بتنظيم الوكالات للمركبات المدرجة في الجدول أدناه، وإشعار قسم العقود عند الإنجاز.");
  await button("حفظ الإعدادات",form).click();
  await form.getByText("تم حفظ إعدادات الوكالات.").waitFor();
  assert.deepEqual(await page.evaluate(()=>["500","524999","٥٢٥","525,000","600","601"].map(formFees=>AgencyChoice.required({formFees}))),[false,false,true,true,true,false]);
  if(out)await form.screenshot({path:path.join(out,"agency-settings.png")});
  await page.locator("#closeSettings").click();
  const sample=[
    ["أحمد علي كريم","الدورة","bakheet","11 A 20481","UNI-K","أصل الهوية مرفق"],
    ["نور حسين خالد","الدورة","imad","11 K 41325","CS55 Plus",""],
    ["سارة عمر خليل","البياع","imad","11 T 13472","EADO",""],
    ["حسن فاضل جاسم","النجف","bakheet","15 Q 26214","HUNTER Plus","تم تدقيق الاسم"],
    ["مريم ماجد سالم","الجادرية","imad","11 B 61307","UNI-V",""],
    ["مثال غير واصل","الدورة","bakheet","11 H 20211","CS35 Plus","قيد المتابعة"]
  ];
  const seed=async i=>{
    const [name,branch,company,plate,car,notes]=sample[i];
    await insert({name,branch,company,plate,car,notes,model:"2026",vin:"TEST00000T00000"+(30+i),memo:notes,received:i!==5});
  };
  for(const i of [0,1,5])await seed(i);
  await page.locator("#settingsDrawer").waitFor({state:"hidden"});
  await page.locator(".register-search input:visible").first().waitFor();
  await button("الوكالات",page.locator(".bk-rail")).click();
  const grid=page.locator(".agency-register");
  const preview=page.locator(".agency-preview");
  const create=async(count,name)=>{
    await button("إصدار طلب وكالات",grid).click();
    assert.equal(await page.locator(".agency-pick input:checked").count(),count);
    await button("معاينة الطلب ("+count+")").click();
    await page.waitForFunction(()=>document.querySelector(".agency-preview footer button")?.disabled===false);
    const frame=preview.frameLocator("iframe");
    assert.equal(await frame.locator("h1").innerText(),"طلب تنظيم وكالات المركبات");
    const entries=frame.locator("tbody tr.agency-row");
    assert.equal(await entries.count(),count);
    assert.equal(await entries.first().locator("td bdi").first().getAttribute("dir"),"ltr");
    assert.equal(await entries.first().locator("td bdi").count(),2);
    assert.deepEqual(await frame.locator("th").allTextContents(),["ت","الاسم","الفرع","الشركة","اللوحة","رقم الشاصي","الملاحظات"]);
    assert(await entries.evaluateAll(rows=>rows.every(({cells})=>
      cells.length===7&&cells[4].querySelector("bdi")&&cells[5].querySelector("bdi[dir=ltr]")&&
      /^\d\d/.test(cells[4].textContent.replace(/[\u2066-\u2069]/g,""))&&/^TEST\w{13}$/.test(cells[5].textContent))));
    assert.equal(await entries.first().locator("td bdi").last().evaluate(n=>getComputedStyle(n).fontFamily===getComputedStyle(n.closest("tr")).fontFamily),true);
    assert(await frame.locator("th,.agency-row td,bdi").evaluateAll(cells=>cells.every(c=>Number(getComputedStyle(c).fontWeight)>=700)));
    assert(await entries.evaluateAll(rows=>rows.every((row,i)=>{
      const name=getComputedStyle(row.cells[1]);
      return [...row.cells].every(c=>{
        const style=getComputedStyle(c);
        return style.fontSize==="16px"&&Math.abs(parseFloat(style.lineHeight)-14.4)<0.05;
      })
        && (name.backgroundColor==="rgb(239, 244, 248)")===(i%2===1);
    })));
    assert.equal(await frame.locator("main > footer").count(),1);
    assert.equal(await frame.locator("table footer").count(),0);
    assert(await frame.locator("main").evaluate(node=>{
      const rect=sel=>node.querySelector(sel).getBoundingClientRect();
      return rect("table").bottom<rect("footer").top&&
        rect("footer").bottom>node.getBoundingClientRect().top+.95*node.getBoundingClientRect().height;
    }));
    assert(!/\bimad\b/.test(await frame.locator("tbody").innerText()));
    assert(!await frame.getByText("مثال غير واصل").count());
    if(out){
      const html=await frame.locator("html").evaluate(node=>node.outerHTML);
      const pdf=await page.context().newPage();
      await pdf.goto(new URL("assets/css/contract-font.css",page.url()).href);
      await pdf.setContent("<!doctype html>"+html);
      await pdf.emulateMedia({media:"print"});
      await pdf.evaluate(async()=>{await document.fonts.ready;await document.querySelector("img").decode();});
      await pdf.pdf({path:path.join(out,name+".pdf"),format:"A4",preferCSSPageSize:true,printBackground:true});
      await pdf.close();
    }
    await preview.locator("iframe").evaluate(f=>{f.contentWindow.print=()=>{};});
    await button("طباعة الطلب",preview).click();
    await button("تمت الطباعة",preview).click();
    await preview.waitFor({state:"hidden"});
    await grid.locator(".agency-group").filter({hasText:"طلب رقم"}).first().waitFor();
  };
  await create(2,"agency-single");
  for(const i of [2,3,4])await seed(i);
  await page.evaluate(()=>SalesForms.open("archive"));
  await create(3,"agency-branches");
  await grid.locator(".agency-group").filter({hasText:"طلب رقم 2"}).waitFor();
  let lists=0;
  page.on("request",r=>{if(r.method()==="POST"&&r.postDataJSON()?.action==="agency_list")lists++;});
  const row=grid.locator(".agency-item").filter({hasText:sample[0][0]});
  await button("غير منجزة",row).click();
  await row.getByText("منجزة",{exact:true}).waitFor();
  assert(await row.locator(".agency-include input").isDisabled());
  assert.equal(await row.locator(".agency-vin").evaluate(el=>getComputedStyle(el).fontFamily===getComputedStyle(el.closest(".agency-item")).fontFamily),true);
  const stacked=()=>row.locator(".agency-identifiers").evaluate(n=>n.children.length===2&&
    n.firstElementChild.getBoundingClientRect().bottom<=n.lastElementChild.getBoundingClientRect().top+1);
  assert(await stacked(),"desktop register stacks the plate and chassis");
  const pending=grid.locator(".agency-item").filter({hasText:sample[5][0]});
  assert.equal(await button("غير منجزة",pending).count(),0);
  await pending.locator(".agency-note-text").click();
  await button("ملاحظة يدوية",pending).click();
  await pending.locator("textarea").fill("قيد المراجعة");
  if(out)await pending.screenshot({path:path.join(out,"agency-inline.png")});
  await button("حفظ",pending).click();
  await pending.getByText("قيد المراجعة").waitFor();
  await pending.locator(".agency-note-text").click();
  await button("ملاحظة يدوية",pending).click();
  await pending.locator("textarea").fill("إلغاء التعديل");
  await button("إلغاء",pending).click();
  assert(await pending.getByText("قيد المراجعة").isVisible());
  assert.equal(await page.locator(".agency-dialog[open]").count(),0);
  assert.equal(lists,0,"editing one agency must not refetch the register");
  await page.mouse.move(0,0);
  if(out)await grid.screenshot({path:path.join(out,"agency-archive.png")});
  const search=page.locator(".register-search input");await search.fill("0000030");
  assert.equal(await grid.locator(".agency-item").count(),1);
  await search.fill("خالد");
  assert.equal(await grid.locator(".agency-item").count(),1);
  await search.fill("");
  await page.setViewportSize({width:390,height:844});
  assert(await grid.evaluate(g=>g.scrollWidth<=g.clientWidth+1));
  assert(await stacked(),"phone register stacks the plate and chassis");
  await page.evaluate(()=>{SalesForms.panel.scrollTop=0;SalesForms.content.scrollTop=0;});
  await page.waitForFunction(()=>document.querySelector(".agency-bar").getBoundingClientRect().top>=document.querySelector("#workspaceHeader").getBoundingClientRect().bottom-1);
  if(out)await page.screenshot({path:path.join(out,"agency-mobile.png"),animations:"disabled"});
  console.log("PASS agency preferences, fees, authorized print preview, confirmed single & multi-branch batches, search and completion");
};
