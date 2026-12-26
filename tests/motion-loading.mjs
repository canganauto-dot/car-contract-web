// Local Pages bundle with the same in-memory database and network isolation as release-browser.
import test from "node:test";
import assert from "node:assert/strict";
import bcrypt from "../cloudflare/node_modules/bcryptjs/index.js";
import {staging} from "../cloudflare/tests/db.mjs";
import {signIn} from "../cloudflare/tests/browser-session.mjs";

for(const mobile of [false,true])test("Dashboard skeletons and export progress — "+(mobile?"touch":"desktop"),async t=>{
  const db=staging(t),password=crypto.randomUUID();
  db.db.exec("UPDATE app__branch_memberships SET role='branch_manager' WHERE employee_id='demo'");
  db.db.prepare("UPDATE auth__users SET encrypted_password=? WHERE id='demo'").run(bcrypt.hashSync(password,4));
  const {page,errors}=await signIn(t,db,"demofixture",password);
  const session=mobile&&await page.context().newCDPSession(page);
  if(mobile){
    await session.send("Emulation.setTouchEmulationEnabled",{enabled:true,maxTouchPoints:5});
    await page.setViewportSize({width:390,height:844});
  }
  const hit=async button=>{
    if(!mobile)return button.press("Enter");
    await button.scrollIntoViewIfNeeded();
    const {x,y,width,height}=await button.boundingBox();
    await session.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x:x+width/2,y:y+height/2}]});
    await session.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
  };
  const capture=async name=>{
    if(process.env.MOTION_SHOTS)await page.screenshot({path:"work/loading-"+name+(mobile?"-mobile":"")+".png"});
  };
  await page.evaluate(()=>{
    SalesForms.reportRows=scopes=>new Promise(resolve=>{window["finish_"+scopes[0]]=resolve;});
    SalesForms.open("home");
  });
  const wait=page.locator('[data-skeleton=dashboard].loading-state');
  await wait.waitFor();
  await page.waitForFunction(()=>document.querySelector("[data-skeleton=dashboard]")?.enter?.playState==="finished");
  await capture("dashboard");
  const dimensions=await page.locator(".motion-totals").boundingBox();
  const fade=await page.evaluate(async()=>{
    window.finish_contracts([]);
    await new Promise(requestAnimationFrame);
    return !!document.querySelector(".motion-out");
  });
  assert(fade);
  const live=await page.locator(".bk-metrics").boundingBox();
  for(const key of ["x","y","height","width"])assert(Math.abs(dimensions[key]-live[key])<1,"metrics "+key);
  assert.equal(await wait.count(),0);
  const widget=page.locator('[data-widget="ownership"]');
  await widget.locator(".loading-state").waitFor();
  const pending=await widget.boundingBox();
  await page.locator(".motion-out").first().waitFor({state:"hidden"});
  await capture("sales");
  await page.evaluate(()=>{window.finish_ownership([]);window.finish_banks([]);});
  await widget.locator(".dash-meter").waitFor();
  await page.locator(".motion-out").first().waitFor({state:"hidden"});
  const loaded=await widget.boundingBox();
  assert.equal(loaded.width,pending.width);
  assert(Math.abs(loaded.height-pending.height)<3);
  await capture("finished");
  await page.evaluate(()=>{
    const read=SalesForms.pagedArchive.bind(SalesForms);
    SalesForms.pagedArchive=(...args)=>new Promise(resolve=>{window.finish_archive=()=>resolve(read(...args));});
    SalesForms.registerCache?.clear();
    SalesForms.setArchiveCollection("contracts");
    SalesForms.open("archive");
  });
  await page.locator('[data-skeleton=register].loading-state').waitFor();
  await page.waitForFunction(()=>document.querySelector("[data-skeleton=register]")?.enter?.playState==="finished");
  await capture("archive");
  await page.evaluate(()=>window.finish_archive());
  await page.locator(".forms-register").waitFor();
  await page.waitForFunction(()=>!document.querySelector(".motion-out"));
  await capture("archive-finished");
  assert(await page.evaluate(()=>{
    const quick=WorkspaceLoading.skeleton("fixture","register");
    const target=document.createElement("div");
    document.body.append(target);
    const transitioned=WorkspaceLoading.handoff(quick,target);
    target.remove();
    return !transitioned;
  }),"An immediate result doesn't wait for a loading effect");
  const dialog=page.locator(".archive-download-options");
  await page.evaluate(async()=>{
    await WebResources.pdf();
    const pdf=await PDFLib.PDFDocument.create();
    pdf.addPage([100,100]);
    const file=new Blob([await pdf.save()],{type:"application/pdf"});
    const rows=[{buyer:"A"},{buyer:"B"}];
    window.choose=()=>ArchiveDownloads.choose(rows,row=>new Promise((resolve,reject)=>{
      window["finish_"+row.buyer]=()=>resolve({pdf,file,count:1,entry:{data:{buyer:row.buyer}}});
      window.failDownload=()=>reject(new Error("fixture-error"));
    }));
    window.choose();
  });
  const download=dialog.locator("button.primary");
  const before=await download.boundingBox();
  await hit(download);
  const progress=page.locator(".operation-wait [role=progressbar]");
  await page.waitForFunction(()=>typeof window.finish_A==="function");
  assert.equal(await progress.getAttribute("aria-valuenow"),"0");
  await page.evaluate(()=>window.finish_A());
  await page.waitForFunction(()=>typeof window.finish_B==="function");
  assert.equal(await progress.getAttribute("aria-valuenow"),"33");
  assert.deepEqual(await download.boundingBox(),before);
  assert(await page.locator(".operation-wait").evaluate(el=>[getComputedStyle(el).backgroundColor,getComputedStyle(el,"::backdrop").backgroundColor].every(c=>c==="rgba(0, 0, 0, 0)")));
  await download.evaluate(button=>Promise.all(button.getAnimations({subtree:true}).filter(a=>a.effect.getTiming().iterations===1).map(a=>a.finished.catch(()=>{}))));
  assert(await download.evaluate(b=>getComputedStyle(b).color==="rgba(0, 0, 0, 0)"));
  await capture("download");
  const file=page.waitForEvent("download");
  const success=await page.evaluate(async()=>{
    window.finish_B();
    for(let i=0;i<60;i++){
      if(document.querySelector(".motion-complete"))return true;
      await new Promise(requestAnimationFrame);
    }
    return false;
  });
  assert(success);
  assert.equal((await file).suggestedFilename(),"كشف.pdf");
  await page.waitForFunction(()=>!document.querySelector(".motion-meter,.motion-complete,.operation-wait"));
  await page.emulateMedia({reducedMotion:"reduce"});
  assert(await page.evaluate(()=>{
    const skeleton=WorkspaceLoading.skeleton("fixture","register");
    document.body.append(skeleton);
    const moving=skeleton.getAnimations({subtree:true}).length;
    skeleton.remove();
    return !moving&&!skeleton.enter;
  }));
  await page.evaluate(()=>{delete window.finish_A;window.choose();});
  await hit(download);
  await page.waitForFunction(()=>typeof window.finish_A==="function");
  assert.equal(await download.evaluate(b=>b.getAnimations({subtree:true}).length),0);
  await page.evaluate(()=>window.failDownload());
  await dialog.getByText("fixture-error").waitFor();
  assert(await download.isEnabled());
  assert.equal(await page.locator(".motion-meter,.motion-complete,.operation-wait").count(),0);
  await dialog.getByText("رجوع").click();
  await page.evaluate(()=>{SalesForms.reportRows=()=>new Promise(resolve=>window.finishExcel=resolve);SalesForms.exportArchive();});
  const report=page.locator(".report-picker");
  await hit(report.locator("button.primary"));
  await report.locator(".motion-meter:not([data-determinate])").waitFor();
  await page.evaluate(()=>window.finishExcel([]));
  await report.getByText("لا توجد سجلات مطابقة لهذه الفلاتر.").waitFor();
  assert.equal(await page.locator(".motion-meter,.motion-complete").count(),0);
  assert.deepEqual(errors,[]);
});
