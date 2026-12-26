import {test} from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {signIn} from "../cloudflare/tests/browser-session.mjs";
import {staging} from "../cloudflare/tests/db.mjs";

const bcrypt=createRequire(new URL("../cloudflare/package.json",import.meta.url))("bcryptjs");

test("Dashboard reorder and boundary motion preserve scrolling and keyboard controls",async t=>{
  const DB=staging(t), password=crypto.randomUUID();
  DB.db.prepare("UPDATE auth__users SET encrypted_password=? WHERE id='demo'").run(bcrypt.hashSync(password,4));
  DB.db.exec("UPDATE app__branch_memberships SET role='branch_manager' WHERE employee_id='demo'");
  const {page,errors}=await signIn(t,DB,"demofixture",password);
  await page.setViewportSize({width:1280,height:620});
  await page.evaluate(()=>SalesForms.open("home"));
  const edit=page.locator(".bk-main .dash-edit"), view=page.locator("#salesWorkspace>div:has(>.bk-main)");
  await edit.waitFor();
  await page.evaluate(()=>document.fonts.ready);

  const nextFrame=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const bounds=await view.boundingBox();
  const bar=page.locator(".workspace-scroll-thumb.shown");
  const geometry=el=>[el.clientWidth,el.offsetWidth,el.firstElementChild.getBoundingClientRect().x];
  const before=await view.evaluate(geometry);
  assert.equal(before[0],before[1],"no space reserved for the left scrollbar");
  await page.mouse.move(60,bounds.y+15);
  assert.equal(await bar.count(),0);
  await page.mouse.move(3,bounds.y+15);
  await bar.waitFor();
  assert.deepEqual(await view.evaluate(geometry),before);
  const thumb=await bar.boundingBox();
  await page.mouse.down();
  await page.mouse.move(50,bounds.y+90,{steps:5});
  assert(await view.evaluate(el=>el.scrollTop>0));
  assert((await bar.boundingBox()).y>thumb.y);
  await page.mouse.up();
  await bar.waitFor({state:"detached"});
  await view.evaluate(el=>el.scrollTop=0);
  await view.evaluate(el=>{el.tabIndex=0;el.focus();});
  await page.keyboard.press("PageDown");
  await page.waitForFunction(()=>SalesForms.content.scrollTop>0);
  await view.evaluate(el=>{el.scrollTo({top:0,behavior:"instant"});el.removeAttribute("tabindex");});
  assert.equal(await bar.count(),0);
  const list=page.locator(".dash-options");
  const order=()=>list.locator("li").evaluateAll(rows=>rows.map(row=>row.dataset.widget));
  const center=async item=>{
    const rect=await item.boundingBox();
    return {x:rect.x+rect.width/2,y:rect.y+rect.height/2};
  };
  const settled=()=>page.waitForFunction(()=>![...document.querySelectorAll(".dash-options > li")].some(row=>row.getAnimations().length));
  await page.mouse.move(bounds.x+bounds.width/2,bounds.y+bounds.height*.5);
  await page.mouse.wheel(0,95);
  await page.waitForFunction(()=>SalesForms.content.scrollTop>0);
  assert.equal(await view.evaluate(el=>el.style.translate),"","no stretch during normal scrolling");
  await view.evaluate(el=>el.scrollTop=el.scrollHeight);
  const edge=await view.evaluate(el=>el.scrollTop);
  await page.mouse.wheel(0,120);
  await page.waitForFunction(()=>SalesForms.content.style.translate.startsWith("0px -"));
  assert.equal(await view.evaluate(el=>el.scrollTop),edge);
  await page.waitForFunction(()=>getComputedStyle(SalesForms.content).translate==="none");
  await view.evaluate(el=>el.scrollTop=0);
  await edit.click();

  const rows=list.locator("li"), initial=await order();
  const first=rows.first(), second=rows.nth(1);
  const a=await center(second.locator(":scope > svg")), b=await center(first.locator(":scope > svg"));
  await page.mouse.move(a.x,a.y);await page.mouse.down();
  await page.mouse.move(b.x,b.y,{steps:8});
  await page.mouse.move(b.x-5,b.y);
  assert.equal(await second.getAttribute("data-motion-lift"),"");
  await page.mouse.up();
  assert.deepEqual((await order()).slice(0,2),[initial[1],initial[0]]);
  assert.equal(await list.locator("[data-motion-lift]").count(),0);
  await settled();
  await first.locator(".lower").press("Enter");
  assert.deepEqual(await order(),initial);
  assert.equal(await second.locator(".lower").evaluate(el=>el===document.activeElement),true);
  await settled();

  if(!process.env.TEST_FIREFOX){
    const cdp=await page.context().newCDPSession(page);
    await cdp.send("Emulation.setTouchEmulationEnabled",{enabled:true});
    const send=(type,point)=>cdp.send("Input.dispatchTouchEvent",{type,touchPoints:point?[point]:[]});
    await page.setViewportSize({width:390,height:800});
    await nextFrame();
    const handle=await center(first.locator(":scope > svg"));
    const destination=await center(second.locator(":scope > svg"));
    for(const type of ["touchCancel","touchEnd"]){
      await send("touchStart",handle);
      await send("touchMove",destination);
      await nextFrame();
      assert.equal(await first.getAttribute("data-motion-lift"),"");
      assert.equal(await first.evaluate(el=>getComputedStyle(el).boxShadow!=="none"),true);
      await send(type);
      await settled();
      assert.equal(await list.locator("[data-motion-lift], .over").count(),0);
      assert.equal((await order())[0],type==="touchCancel"?initial[0]:initial[1]);
    }
    await page.keyboard.press("Escape");
    await list.waitFor({state:"hidden"});
    const p={x:135,y:300},offset=()=>view.evaluate(el=>parseFloat(el.style.translate.split(" ")[1]));
    await send("touchStart",p);
    const delta=[];
    for(const amount of [50,100,150]){
      await send("touchMove",{...p,y:p.y+amount});
      await nextFrame();
      delta.push(await offset());
    }
    assert(delta[0]>0&&delta[2]>delta[1]&&delta[1]>delta[0]&&delta[2]-delta[1]<delta[1]-delta[0],JSON.stringify(delta));
    await send("touchEnd");
    await page.waitForFunction(()=>getComputedStyle(SalesForms.content).translate==="none");
    await send("touchStart",p);
    await send("touchMove",{...p,y:235});
    await send("touchMove",{...p,y:185});
    await send("touchEnd");
    await page.waitForFunction(()=>SalesForms.content.scrollTop>0);
    assert.equal(await view.evaluate(el=>el.style.translate),"");
    await cdp.detach();
    await view.evaluate(el=>el.scrollTop=0);
    await edit.click();
  }
  await page.emulateMedia({reducedMotion:"reduce"});
  const original=await order();
  await second.locator(".raise").click();
  assert.equal((await order())[0],original[1]);
  assert.equal(await list.evaluate(el=>[...el.children].some(row=>row.getAnimations().length)),false);
  await page.keyboard.press("Escape");
  await list.waitFor({state:"hidden"});
  await view.evaluate(el=>el.dispatchEvent(new WheelEvent("wheel",{bubbles:true,deltaY:-110})));
  assert.equal(await view.evaluate(el=>el.style.translate),"");
  // Synthetic issued rows keep the archive scrollable in an empty database.
  await page.emulateMedia({reducedMotion:"no-preference"});
  await page.route("**/api/contract-access",route=>{
    const p=route.request().postDataJSON();
    if(p.action!=="document_page"||p.mode!=="archive")return route.fallback();
    const rows=Array.from({length:28},(_,i)=>({
      record:"motion"+i,type:"printed",branch:"A",company:"bakheet",changed:new Date().toISOString(),
      data:{contractType:"cash",buyer:"اختبار",total:"4000",number:String(i+1)}
    }));
    return route.fulfill({json:{rows,scope:"mock",more:false}});
  });
  DB.db.exec("UPDATE cf_register_clock SET documents=hex(randomblob(12)) WHERE id=1");
  await page.evaluate(()=>Cloud.registerCache.check());
  await page.evaluate(()=>{SalesForms.setArchiveCollection("contracts");return SalesForms.open("archive");});
  const archive=page.locator("#salesWorkspace>div:has(>.forms-register)");
  await archive.locator("tbody tr").first().waitFor();
  await page.mouse.move(2,(await archive.boundingBox()).y+25);
  await bar.waitFor();
  await page.mouse.move(120,340);
  await bar.waitFor({state:"detached"});
  const edgePull=await archive.evaluate(el=>{
    el.scrollTop=0;
    const wheel=new WheelEvent("wheel",{bubbles:true,cancelable:true,deltaY:-90});
    el.querySelector("tbody tr").dispatchEvent(wheel);
    return !wheel.defaultPrevented&&el.scrollTop===0&&parseFloat(el.style.translate.split(" ")[1])>0;
  });
  assert(edgePull);
  await page.waitForFunction(()=>getComputedStyle(SalesForms.content).translate==="none");
  assert.deepEqual(errors,[]);
});
