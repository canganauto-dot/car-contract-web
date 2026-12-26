// Measure the hosted UI against an isolated database, including late assets and a warm session.
import {test} from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {openLogin} from "../cloudflare/tests/browser-session.mjs";
import {staging} from "../cloudflare/tests/db.mjs";
const bcrypt=createRequire(new URL("../cloudflare/package.json",import.meta.url))("bcryptjs");

function observe(){
  window.shifts=[];
  new PerformanceObserver(list=>{
    for(const entry of list.getEntries())if(!entry.hadRecentInput)
      shifts.push({value:entry.value,nodes:entry.sources.map(({node})=>node?.id||node?.className||node?.nodeName)});
  }).observe({type:"layout-shift",buffered:true});
}

async function check(page,phase){
  const entries=await page.evaluate(async()=>{
    await document.fonts.ready;
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    return window.shifts.splice(0);
  });
  // Bound even the sum of all shifts, independent of how a browser groups them.
  const score=entries.reduce((total,s)=>total+s.value,0);
  assert.ok(score<.02,phase+" moved "+JSON.stringify(entries));
  console.log(phase,score.toFixed(5));
}

for(const [width,height,tab,compact,reducedMotion] of [
  [1366,768,"archive",false,"no-preference"],
  [1920,1080,"archive",false,"reduce"],
  [1920,1080,"forms",true,"no-preference"],
  [375,667,"forms",false,"no-preference"]
]){
  test("Stable sign-in and "+tab+" at "+width,async t=>{
    const DB=staging(t),password=crypto.randomUUID();
    DB.db.prepare("UPDATE auth__users SET encrypted_password=? WHERE id='demo'").run(bcrypt.hashSync(password,4));
    if(tab==="forms")DB.db.exec("UPDATE app__company_memberships SET department='sales' WHERE employee_id='demo'");
    const {page,errors,ready}=await openLogin(t,DB);
    if(!await page.evaluate(()=>PerformanceObserver.supportedEntryTypes.includes("layout-shift")))
      return t.skip("Browser does not expose layout shifts");
    await page.setViewportSize({width,height});
    await page.emulateMedia({reducedMotion});
    await page.addInitScript(observe);
    await page.evaluate(flag=>localStorage.setItem("bk-compact",String(flag)),compact);
    let release;
    const wait=new Promise(resolve=>release=resolve);
    await page.route("**/assets/js/hosted-entry.js*",async route=>{await wait;await route.fallback();});
    await page.reload({waitUntil:"commit"});
    const form=page.locator("form.staff-login"),username=form.locator("[name=username]");
    await username.waitFor();
    const before=await username.boundingBox();
    release();
    await form.locator("[data-eye]:enabled").waitFor();
    await page.locator(".login-gallery img").evaluateAll(images=>Promise.all(images.map(img=>img.decode())));
    await check(page,"sign-in "+width);
    const after=await username.boundingBox();
    for(const axis of ["x","y","width","height"])assert.ok(Math.abs(before[axis]-after[axis])<2,"username "+axis);

    // Hold the login beyond the recent-input exemption. Measure the first visible
    // register even if restoring a local snapshot needs another frame.
    await page.route("**/api/contract-access",async route=>{
      if(route.request().postDataJSON().action==="login")await new Promise(resolve=>setTimeout(resolve,650));
      await route.fallback();
    });
    await username.fill("demofixture");
    await form.locator("[name=password]").fill(password);
    await form.locator("[name=remember]").check();
    await form.locator("[type=submit]").click();
    await ready();
    assert.equal(await page.evaluate(()=>SalesForms.currentTab),tab);
    await check(page,"new session "+width);
    if(width>760){
      const toggle=page.locator(".bk-collapse");
      await toggle.click();
      await page.waitForFunction(()=>!document.body.classList.contains("bk-rail-changing"));
      assert.equal(await page.evaluate(()=>document.body.classList.contains("bk-mini")),!compact);
      const rail=await page.locator(".bk-rail").boundingBox();
      const panel=await page.locator("#salesWorkspace").boundingBox();
      assert.ok(Math.abs(rail.x-panel.x-panel.width)<1,"rail touches register");
    }
    await page.reload();
    await ready();
    await page.waitForFunction(()=>!document.documentElement.hasAttribute("data-restoring-position"));
    await check(page,"reload "+width);
    assert.deepEqual(errors,[]);
  });
}
