// Hosted bundle only. The session helper routes all requests to a disposable local database.
import {test} from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {signIn} from "../cloudflare/tests/browser-session.mjs";
import {staging} from "../cloudflare/tests/db.mjs";
const bcrypt=createRequire(new URL("../cloudflare/package.json",import.meta.url))("bcryptjs");

for(const mobile of [false,true])test("Workspace controls, "+(mobile?"phone":"desktop"),async t=>{
  const DB=staging(t),password=crypto.randomUUID();
  DB.db.prepare("UPDATE auth__users SET encrypted_password=? WHERE id='demo'").run(bcrypt.hashSync(password,4));
  DB.db.exec("UPDATE app__branch_memberships SET role='branch_manager' WHERE employee_id='demo'");
  const {page,errors}=await signIn(t,DB,"demofixture",password);
  await page.setViewportSize(mobile?{width:390,height:844}:{width:1366,height:820});
  const touch=mobile && !process.env.TEST_FIREFOX && await page.context().newCDPSession(page);
  if(touch)await touch.send("Emulation.setTouchEmulationEnabled",{enabled:true,maxTouchPoints:5});
  const hit=async locator=>{
    if(!touch)return locator.click();
    await locator.scrollIntoViewIfNeeded();
    const r=await locator.boundingBox();
    await touch.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x:r.x+r.width/2,y:r.y+r.height/2}]});
    await touch.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
  };
  await page.evaluate(()=>SalesForms.open("home"));
  await page.locator(".bk-metrics").waitFor();
  await page.evaluate(()=>document.fonts.ready);
  const input=page.locator(".bk-find input");
  if(mobile){
    await hit(page.locator(".bk-controls > .bk-phone-only"));
    await input.waitFor();
    assert(await input.evaluate(el=>el===document.activeElement));
    assert(await page.locator(".bk-find").evaluate(el=>el.getAnimations({subtree:true}).some(a=>a.effect.getKeyframes().some(f=>f.clipPath))));
    await page.keyboard.press("Escape");
    await page.keyboard.press("Control+k");
    await page.waitForFunction(()=>document.activeElement===BakheetDesk.search);
    await input.fill("اختبار");
    await hit(page.locator(".bk-find button"));
    await input.waitFor({state:"hidden"});
    await page.keyboard.press("/");
    await input.waitFor();
    assert.equal(await input.inputValue(),"اختبار");
    await input.fill("");
    await page.keyboard.press("Escape");
    await input.waitFor({state:"hidden"});
  }else{
    await page.keyboard.press("Control+k");
    assert(await input.evaluate(el=>el===document.activeElement));
    await page.keyboard.press("Escape");
  }
  const period=page.locator(".dash-period");
  const range=period.getByRole("button",{name:"فترة مخصصة"});
  const track=async locator=>assert(await locator.evaluate(group=>{
    const box=group.getBoundingClientRect();
    return parseFloat(getComputedStyle(group).borderRadius)>=box.height/2 &&
      [...group.querySelectorAll("button")].every(b=>{
        const r=b.getBoundingClientRect();
        return r.left>=box.left-1 && r.right<=box.right+1 && r.top>=box.top-1 && r.bottom<=box.bottom+1;
      });
  }),"rounded track contains every choice");
  await track(period);
  assert(await range.isVisible());
  const rangeFont=await range.evaluate(button=>getComputedStyle(button).fontSize);
  await hit(period.locator("button").first());
  await period.locator('button[aria-pressed=true]').first().waitFor();
  await page.waitForFunction(()=>!!document.querySelector(".dash-period [aria-pressed=true]:first-child"));
  assert(await period.locator(".motion-indicator").count(),"period transition");
  assert.equal(await range.evaluate(button=>getComputedStyle(button).fontSize),rangeFont,"calendar stays compact during glide");
  await hit(period.locator("button").nth(1));
  await page.waitForFunction(()=>document.querySelector(".dash-period button:nth-child(2)")?.getAttribute("aria-pressed")==="true");
  await period.locator(".motion-indicator").waitFor({state:"detached"});
  await page.locator(".bk-metrics").waitFor();
  await hit(page.locator(".dash-edit"));
  const check=page.locator(".dash-options input").first();
  await check.waitFor();
  const original=await check.isChecked();
  await hit(check);
  assert.notEqual(await check.isChecked(),original);
  assert(await check.evaluate(el=>getComputedStyle(el,"::before").animationName==="motion-thumb"));
  await check.press("Space");
  assert.equal(await check.isChecked(),original);
  await page.keyboard.press("Escape");
  const menu=page.locator("#workspaceHeader .workspace-menu");
  await hit(menu.locator("summary"));
  await menu.locator(":scope > div").waitFor();
  await page.keyboard.press("Escape");
  await menu.locator("summary").press("Enter");
  await menu.locator("summary").press("Escape");
  assert.equal(await menu.evaluate(el=>el.open),false);
  if(mobile){
    await hit(page.locator(".bk-bottom").getByRole("button",{name:"الفورمات",exact:true}));
    await page.locator(".bk-bottom .motion-indicator").waitFor({timeout:2000});
  }else await page.evaluate(()=>SalesForms.open("forms"));
  const tabs=page.locator(".forms-register .register-tabs");
  await tabs.waitFor();
  await track(tabs);
  await hit(tabs.locator("button").nth(1));
  await page.waitForFunction(()=>document.querySelector('.register-tabs button:nth-child(2)[aria-current=true]'));
  assert(await tabs.evaluate(group=>{
    const node=group.querySelector(".motion-indicator");
    return node && node.offsetHeight===group.querySelector("[aria-current=true]").offsetHeight &&
      parseFloat(getComputedStyle(node).borderRadius)>=node.offsetHeight/2;
  }),"form status glides as a full-height pill");
  await tabs.locator(".motion-indicator").waitFor({state:"detached"});
  await page.evaluate(()=>{SalesForms.setArchiveCollection("contracts");return SalesForms.open("archive")});
  const filters=page.locator(".register-filter-toggle").first();
  const reset=page.locator(".filter-reset");
  assert(await reset.isVisible() && await reset.isDisabled());
  const bounds=()=>page.locator(".register-search,.filter-reset").evaluateAll(els=>
    els.map(el=>[el.offsetLeft,el.offsetWidth,el.offsetHeight]));
  const initial=await bounds();
  assert(await page.locator(".bk-lookup").evaluate(group=>{
    const field=group.querySelector(".register-search input"), actions=group.querySelector(".bk-filters");
    const a=field.getBoundingClientRect(),b=actions.getBoundingClientRect();
    return Math.abs(a.left-b.right)<1 && Math.abs(a.height-b.height)<1 &&
      parseFloat(getComputedStyle(field).borderTopRightRadius)>=a.height/2;
  }),"RTL search and filter controls share one continuous edge");
  if(await filters.getAttribute("aria-expanded")==="false")await hit(filters);
  const choices=page.locator(".filter-fields fieldset").first();
  await choices.waitFor();
  await hit(choices.locator("label").nth(1));
  assert(await choices.locator(".motion-indicator").count(),"segment transition");
  assert(await reset.isEnabled());
  assert.deepEqual(await bounds(),initial,"the active count and reset do not resize search");
  await hit(choices.locator("label").nth(2));
  await choices.locator(".motion-indicator").waitFor({state:"detached"});
  assert(await choices.locator("input").nth(2).isChecked());
  const fill=await choices.locator("input:checked + span").evaluate(el=>getComputedStyle(el).backgroundColor);
  const bridge=await choices.evaluate(group=>{
    const captions=group.querySelectorAll("label span");
    group.querySelectorAll("input")[1].click();
    const node=group.querySelector(".motion-indicator"),player=node.getAnimations()[0];
    player.pause();
    player.currentTime=player.effect.getTiming().duration*.21;
    const rect=node.getBoundingClientRect();
    const connected=[captions[1],captions[2]].every(el=>{
      const r=el.getBoundingClientRect();
      return Math.min(rect.right,r.right)-Math.max(rect.left,r.left)>r.width*.25;
    });
    const wider=rect.width>Math.max(captions[1].offsetWidth,captions[2].offsetWidth);
    const color=getComputedStyle(node).backgroundColor;
    group.querySelectorAll("input")[2].click();
    const next=group.querySelector(".motion-indicator").getBoundingClientRect();
    return {connected,wider,color,continuous:Math.abs(next.left-rect.left)<2&&Math.abs(next.right-rect.right)<2};
  });
  assert.deepEqual(bridge,{connected:true,wider:true,color:fill,continuous:true});
  const trigger=page.locator(".filter-fields button[aria-controls]").first();
  await hit(trigger);
  const list=page.locator(".filter-menu:popover-open").first();
  await list.waitFor();
  await page.waitForFunction(()=>document.querySelector(".filter-menu:popover-open")?.style.transformOrigin);
  const rect=await list.boundingBox();
  assert(rect.x>=-1 && rect.x+rect.width<=page.viewportSize().width+1);
  await page.keyboard.press("Escape");
  await list.waitFor({state:"detached"});
  await trigger.press("Enter");
  await list.waitFor();
  await page.keyboard.press("Escape");
  await page.emulateMedia({reducedMotion:"reduce"});
  await hit(reset);
  assert(await reset.isDisabled() && await reset.isVisible());
  assert.deepEqual(await bounds(),initial);
  assert(await choices.locator("input").first().isChecked());
  assert.equal(await choices.locator(".motion-indicator").count(),0);
  await hit(trigger);
  await list.waitFor();
  assert.deepEqual(await list.evaluate(el=>el.getAnimations().map(a=>a.transitionProperty||a.animationName)),[]);
  await page.keyboard.press("Escape");
  assert.deepEqual(errors,[]);
});

test("branch permission thumbs stay inside their tracks when toggled",async t=>{
  const db=staging(t),password=crypto.randomUUID();
  db.db.prepare("UPDATE auth__users SET encrypted_password=? WHERE id='demo'").run(bcrypt.hashSync(password,4));
  db.db.exec("UPDATE app__company_memberships SET role='administrator' WHERE employee_id='demo'");
  const {page,errors}=await signIn(t,db,"demofixture",password);
  await page.locator(".bk-rail").getByRole("button",{name:"الإعدادات",exact:true}).click();
  const settings=page.locator("#settingsDrawer");
  await settings.getByText("الفروع",{exact:true}).click();
  await settings.getByText("صلاحيات الفرع",{exact:true}).click();
  const toggle=settings.locator(".permission-toggle input").first();
  await toggle.waitFor();
  await page.emulateMedia({reducedMotion:"reduce"});
  for(const width of [1366,390]){
    await page.setViewportSize({width,height:820});
    for(const checked of [false,true]){
      await toggle.setChecked(checked);
      assert(await toggle.evaluate(el=>{
        const thumb=getComputedStyle(el,"::before");
        const x=parseFloat(thumb.left)+(parseFloat(thumb.translate)||0);
        return el.offsetWidth>el.offsetHeight && x>=2 && x+parseFloat(thumb.width)<=el.offsetWidth-2 &&
          parseFloat(thumb.height)===el.offsetHeight-4;
      }));
      assert.equal(await toggle.evaluate(el=>el.nextElementSibling.textContent),checked?"متاح":"محجوب");
    }
  }
  assert.deepEqual(errors,[]);
});
