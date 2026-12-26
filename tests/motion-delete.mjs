// Run against the hosted Pages build. All API traffic is intercepted by the in-memory fixture.
import assert from "node:assert/strict";
import test from "node:test";
import {createRequire} from "node:module";
import {signIn} from "../cloudflare/tests/browser-session.mjs";
import {staging} from "../cloudflare/tests/db.mjs";
const bcrypt=createRequire(new URL("../cloudflare/package.json",import.meta.url))("bcryptjs");

test("destructive confirmation requires an uninterrupted hold with no instant action", async t=>{
  const DB=staging(t), password=crypto.randomUUID();
  DB.db.prepare("UPDATE auth__users SET encrypted_password=? WHERE id='demo'").run(bcrypt.hashSync(password,4));
  const {page,errors,calls}=await signIn(t,DB,"demofixture",password);
  const dialog=page.locator("#feedbackDialog"), hold=dialog.locator(".delete-hold");
  const ask=async()=>{
    await page.evaluate(()=>{
      window.answer=null;
      Feedback.askDelete("حذف هذه المسودة؟").then(ok=>window.answer=ok);
    });
    await hold.waitFor();
    assert.equal(await dialog.getByRole("button").count(),2);
    assert.equal(await dialog.locator("#feedbackAccept").count(),0);
    assert.equal(await hold.evaluate(el=>el.type),"button");
    assert.equal(await page.evaluate(()=>document.activeElement.id),"feedbackCancel");
  };
  const check=async value=>{
    await page.waitForFunction(value=>window.answer===value,value,{timeout:3500});
    assert.equal(await hold.count(),0);
  };
  const center=async()=>{
    const box=await hold.boundingBox();
    return {x:box.x+box.width/2,y:box.y+box.height/2};
  };
  await ask();
  await hold.click();
  const {x,y}=await center();
  await page.mouse.move(x,y);
  await page.mouse.down();
  await page.waitForTimeout(300);
  const clipped=()=>hold.locator("span").evaluate(el=>getComputedStyle(el).clipPath);
  const rightInset = Number((await clipped()).match(/\s([\d.]+)%/)?.[1]);
  assert(rightInset > 0 && rightInset < 100);
  await page.mouse.up();
  await page.waitForTimeout(250);
  assert.match(await clipped(),/100%/);
  await page.mouse.down();
  await page.mouse.move(1,1);
  await page.mouse.up();
  await hold.focus();
  await page.keyboard.down("Space");
  await page.keyboard.press("Escape");
  await page.keyboard.up("Space");
  await check(false);
  await ask();
  await page.mouse.move(x,y);
  await page.evaluate(()=>{Feedback.notice("تنبيه بعد الحذف");});
  const start=Date.now();
  await page.mouse.down();
  await page.waitForTimeout(250);
  assert.equal(await page.evaluate(()=>window.answer),null);
  await check(true);
  assert(Date.now()-start>=1500);
  await page.mouse.up();
  await dialog.getByText("تنبيه بعد الحذف").waitFor();
  await dialog.locator("#feedbackAccept").click();

  await ask();
  await hold.press("Enter");
  await hold.press("Space");
  await hold.evaluate(el=>el.click());
  await page.waitForTimeout(1550);
  assert.equal(await page.evaluate(()=>window.answer),null);
  await dialog.locator("#feedbackCancel").click();
  await check(false);
  await ask();
  await hold.focus();
  await page.keyboard.down("Space");
  await check(true);
  await page.keyboard.up("Space");
  await page.evaluate(()=>{window.answer=null;Feedback.ask("متابعة؟").then(ok=>window.answer=ok);});
  await page.locator("#feedbackAccept").waitFor();
  assert.equal(await hold.count(),0);
  assert.equal(await page.locator("#feedbackAccept").innerText(),"تأكيد");
  await page.locator("#feedbackAccept").click();
  await check(true);

  await page.setViewportSize({width:320,height:620});
  await ask();
  assert(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  if(!process.env.TEST_FIREFOX){
    const client=await page.context().newCDPSession(page);
    await client.send("Emulation.setTouchEmulationEnabled",{enabled:true});
    const touch=async type=>client.send("Input.dispatchTouchEvent",{
      type,touchPoints:type==="touchStart"?[await center()]:[]
    });
    await touch("touchStart");
    await page.waitForTimeout(180);
    await touch("touchEnd");
    await page.waitForTimeout(1550);
    assert.equal(await page.evaluate(()=>window.answer),null);
    await touch("touchStart");
    await check(true);
    await touch("touchEnd");
    await ask();
  }
  await page.emulateMedia({reducedMotion:"reduce"});
  await hold.focus();
  await page.keyboard.down("Enter");
  assert.equal(await hold.locator("span").evaluate(el=>el.getAnimations().length),0);
  await check(true);
  await page.keyboard.up("Enter");
  assert(!calls.some(name=>/remove|delete|purge/.test(name)));
  assert.deepEqual(errors,[]);
});
