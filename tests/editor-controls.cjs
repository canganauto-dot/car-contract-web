const assert=require("node:assert/strict"),path=require("node:path");
const {chromium}=require("playwright"),serve=require("./server.cjs");

(async()=>{
  const site=await serve(path.resolve("dist"),{sampleFaces:true});
  const browser=await chromium.launch({channel:process.env.TEST_BROWSER_CHANNEL||"msedge"});
  try{
    const page=await browser.newPage({viewport:{width:1280,height:840}}),errors=[];
    page.on("pageerror",error=>errors.push(error.message));
    await page.route(site.url,async route=>{
      const response=await route.fetch();
      await route.fulfill({response,body:(await response.text()).replace(/<meta name="contract-cloud"[^>]*>/,"")});
    });
    await page.goto(site.url);await page.waitForFunction(()=>startReady);
    const ids=await page.evaluate(async()=>{
      if($("setupDialog").open)$("setupDialog").close();
      await Services.createContract();await App.enter();
      const front=App.create("text"),back=App.create("text");
      Object.assign(front,{html:"بداية نهاية",x:140,y:70,w:65,h:12,z:61});
      Object.assign(back,{html:"الطبقة السفلى",x:174,y:94,w:35,h:12,z:60});
      App.render();return [front.id,back.id];
    });
    const select=id=>page.evaluate(id=>{App.selection.clear();App.select(id);},id);
    await select(ids[0]);
    for(const width of [1280,390]){
      await page.setViewportSize({width,height:840});
      await page.waitForFunction(()=>!document.querySelector("#fillPanel").getClientRects().length);
      assert((await page.locator("#pageRail").boundingBox()).height>=54,"page thumbnails are reachable");
      for(const selector of ["#nodeName","#fontSize",'[data-action="approve"]']){
        const field=page.locator(selector);await field.scrollIntoViewIfNeeded();
        assert(await field.evaluate(el=>{const r=el.getBoundingClientRect();return r.width&&r.left>=-1&&r.right<=innerWidth+1&&el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));}),selector+" reachable at "+width);
      }
    }
    console.log("PASS document properties and approval are reachable on desktop and phone without the fill form overlay");
    await page.setViewportSize({width:1280,height:840});
    const box=page.locator('#pages [data-node="'+ids[0]+'"]');
    await box.dblclick();
    await page.evaluate(()=>{
      const content=App.editing.element,range=document.createRange();
      range.setStart(content.firstChild,6);range.collapse(true);
      getSelection().removeAllRanges();getSelection().addRange(range);
    });
    await page.waitForFunction(()=>App.range?.collapsed&&App.range.startOffset===6);
    const vars=page.locator("#insertVariable");await vars.click();await vars.selectOption("buyer");
    assert.equal(await page.evaluate(id=>App.node(id).html,ids[0]),"بداية {{buyer}}نهاية");
    await vars.selectOption("vin");
    assert.equal(await page.evaluate(id=>App.node(id).html,ids[0]),"بداية {{buyer}}نهاية{{vin}}");
    await page.evaluate(()=>{const d=document.createElement("dialog");d.id="dummyEditorDialog";d.innerHTML="<button>إغلاق</button>";document.body.append(d);d.showModal();});
    await page.keyboard.press("Delete");assert(await box.count());await page.keyboard.press("Escape");
    assert.equal(await page.evaluate(()=>App.selection.size),1);
    console.log("PASS variable insertion preserves surrounding text and closed editing appends at the end; dialog shortcuts preserve the selection");
    await page.evaluate(ids=>{App.selection=new Set(ids);App.drawSelection();App.inspector();},ids);
    await page.locator('[title="يسار تحت"]').click();assert.equal(await page.locator('[title="يسار تحت"]').getAttribute("aria-pressed"),"true");
    assert(await page.locator('[data-action="editText"]').isDisabled());assert(await page.locator("#aspectLock").isDisabled());
    await page.locator('[data-action="duplicate"]').click();
    const copies=await page.evaluate(()=>App.selected().sort((a,b)=>a.z-b.z).map(n=>[n.html,n.x,n.y]));
    assert.deepEqual(copies,[["الطبقة السفلى",175,99],["بداية {{buyer}}نهاية{{vin}}",141,75]]);
    await page.locator('[data-action="undo"]').click();
    await page.evaluate(ids=>{App.selection=new Set(ids);App.drawSelection();App.inspector();},ids);
    await page.keyboard.press("Control+c");
    await page.locator('#pageRail [data-page="2"] button').click();
    await page.keyboard.press("Control+v");
    assert.deepEqual(await page.evaluate(()=>App.selected().sort((a,b)=>a.z-b.z).map(n=>[n.x,n.y])),[[174,94],[140,70]]);
    await page.locator('[data-action="undo"]').click();await page.locator('[data-action="redo"]').click();
    assert(await page.evaluate(()=>App.current().nodes.some(n=>n.html==="الطبقة السفلى")));
    await page.evaluate(()=>App.leave());await page.evaluate(()=>App.enter());
    await page.locator('#pageRail [data-page="2"] button').click();
    assert(await page.evaluate(()=>App.current().nodes.some(n=>n.html==="الطبقة السفلى")));
    await page.evaluate(()=>{
      const owner=App.current(),qr=DocumentQR.make(owner);owner.qrFields=["vin","car","model"];owner.nodes.push(qr);
      App.render();App.selection=new Set([qr.id]);App.inspector();
    });
    await page.locator("#editorCopy").click();await page.locator("#editorPaste").click();
    assert.equal(await page.evaluate(()=>App.current().nodes.filter(n=>n.binding==="documentQR").length),1);
    await page.locator('#pageRail [data-page="1"] button').click();await page.locator("#editorPaste").click();
    assert.deepEqual(await page.evaluate(()=>DocumentQR.selection(App.current(),App.selected()[0])),["vin","car","model"]);
    await select(ids[0]);await box.scrollIntoViewIfNeeded();
    await page.keyboard.press("Control+Equal");assert.equal(await page.evaluate(()=>Number($("zoom").value)>0),true);
    await page.keyboard.press("Control+0");assert.equal(await page.locator("#zoom").inputValue(),"fit");
    const oldInk=await box.locator(".document-ink").evaluate(el=>el.style.width);
    const handle=await page.locator(".handle-w").boundingBox();
    await page.mouse.move(handle.x+handle.width/2,handle.y+handle.height/2);
    await page.mouse.down();await page.mouse.move(handle.x-39,handle.y+handle.height/2,{steps:5});await page.mouse.up();
    assert.notEqual(await box.locator(".document-ink").evaluate(el=>el.style.width),oldInk);
    assert.deepEqual(errors,[]);
    console.log("PASS group stacking and edge spacing, cross-page paste, undo, redo, draft recovery, QR field retention and text reflow after drag resize");
  }finally{await browser.close();site.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
