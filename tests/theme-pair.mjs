import {test} from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {signIn} from "../cloudflare/tests/browser-session.mjs";
import {staging} from "../cloudflare/tests/db.mjs";
const bcrypt=createRequire(new URL("../cloudflare/package.json",import.meta.url))("bcryptjs");

test("Appearance shortcut keeps two device themes across navigation and reload",async t=>{
  const db=staging(t),password=crypto.randomUUID();
  db.db.prepare("UPDATE auth__users SET encrypted_password=? WHERE id='demo'").run(bcrypt.hashSync(password,4));
  db.db.exec("UPDATE app__branch_memberships SET role='branch_manager' WHERE employee_id='demo'");
  const {page,ready,errors}=await signIn(t,db,"demofixture",password);
  const mode=page.locator(".bk-rail [data-theme-switch]");
  const palette=()=>page.locator("html").getAttribute("data-palette");
  const reload=async()=>{await page.reload();await ready();await mode.waitFor({state:"attached"});};
  await page.setViewportSize({width:1366,height:850});
  await page.evaluate(()=>localStorage.setItem("contract-ui-v1", JSON.stringify({
    version:3,theme:"sand",scale:110
  })));
  await reload();
  assert.equal(await palette(),"sand");
  await mode.click();
  assert.equal(await palette(),"graphite");
  await mode.press("Enter");
  assert.equal(await palette(),"sand");
  assert(await mode.evaluate(el=>el===document.activeElement));
  await page.locator("#workspaceHeader .workspace-menu summary").click();
  await page.locator("#workspaceHeader").getByRole("button",{name:"المظهر",exact:true}).click();
  const panel=page.getByRole("dialog",{name:"المظهر"});
  const choose=id=>panel.locator('.theme-tile:has(input[value="'+id+'"])').click();
  await choose("ember");
  await choose("rose");
  assert.match(await panel.locator('[data-pair-mode=dark]').innerText(),/نحاسي/);
  assert.match(await panel.locator('[data-pair-mode=light]').innerText(),/وردي/);
  await panel.getByRole("button",{name:"إغلاق"}).click();
  assert.match(await mode.getAttribute("aria-label"),/نحاسي/);
  await mode.click();
  assert.equal(await palette(),"ember");
  await reload();
  assert.equal(await palette(),"ember");
  assert.equal(await page.evaluate(()=>UIPreferences.value.scale),110);
  await page.setViewportSize({width:390,height:800});
  await page.locator(".bk-bottom").getByRole("button",{name:"المزيد"}).click();
  for(const id of ["rose","ember","rose"]){
    await mode.click();
    assert.equal(await palette(),id);
  }
  assert.deepEqual(await page.evaluate(()=>UIPreferences.validate({
    theme:"black-gold",pair:{light:"ember",dark:"unknown"}
  }).pair),{light:"cloud",dark:"black-gold"});
  assert.deepEqual(errors,[]);
});
