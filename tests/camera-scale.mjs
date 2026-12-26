// Test the hosted dialogs together without opening a physical camera or writing to an account.
import {test} from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {signIn} from "../cloudflare/tests/browser-session.mjs";
import {staging} from "../cloudflare/tests/db.mjs";
const bcrypt=createRequire(new URL("../cloudflare/package.json",import.meta.url))("bcryptjs");

test("Only the customer portrait zooms, independently of app scale and previous captures",async t=>{
  const db=staging(t),password=crypto.randomUUID();
  db.db.prepare("UPDATE auth__users SET encrypted_password=? WHERE id='demo'").run(bcrypt.hashSync(password,4));
  const {page,errors}=await signIn(t,db,"demofixture",password);
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.evaluate(()=>{
    const source=document.createElement("canvas"),g=source.getContext("2d");
    source.width=720;source.height=1280;
    window.fixtureQRCode=id=>{
      const qr=window.qrcode(0,"M");qr.addData(id);qr.make();
      const n=qr.getModuleCount(),step=8;
      g.fillStyle="white";g.fillRect(0,0,720,1280);
      g.fillStyle="black";
      for(let y=0;y<n;y++)for(let x=0;x<n;x++)if(qr.isDark(y,x))
        g.fillRect(360+(x-n/2)*step,640+(y-n/2)*step,step,step);
    };
    // A 10% zoom would remove both edge markers from any of these crops.
    const paint=()=>{
      g.fillStyle="lime";g.fillRect(0,0,720,1280);
      g.fillStyle="red";g.fillRect(0,0,28,1280);g.fillRect(692,0,28,1280);
      g.fillStyle="blue";g.fillRect(220,0,280,1280);
    };
    let timer;
    navigator.mediaDevices.getUserMedia=async()=>{
      clearInterval(timer);paint();timer=setInterval(paint,100);
      const stream=source.captureStream(10);
      window.fixtureTrack=stream.getVideoTracks()[0];
      window.showQR=id=>{clearInterval(timer);window.fixtureQRCode(id);};
      return stream;
    };
    navigator.mediaDevices.enumerateDevices=async()=>[];
  });
  const close=async dialog=>{
    await dialog.evaluate(el=>el.close());
    await page.waitForFunction(()=>fixtureTrack.readyState==="ended");
  };
  const checkFrame=async (dialog,ratio,scale=1)=>{
    await dialog.locator(".capture-shutter:enabled").waitFor();
    for(const [width,height] of [[390,844],[844,390],[1366,768]]){
      await page.setViewportSize({width,height});
      const sizes=await dialog.evaluate(el=>[100,110,130,80].map(percent=>{
        UIPreferences.set("scale",percent,false);
        const rect=selector=>el.querySelector(selector).getBoundingClientRect();
        const frame=rect(".capture-frame"),video=rect("video"),box=el.getBoundingClientRect();
        const inside=r=>r.left>=-1&&r.top>=-1&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1;
        return {fits:[box,frame,rect(".capture-shutter")].every(inside),width:frame.width,height:frame.height,
          x:video.width/frame.width,y:video.height/frame.height};
      }));
      for(const size of sizes){
        assert.ok(size.fits,JSON.stringify({width,height,size}));
        assert.ok(Math.abs(size.width/size.height-ratio)<.002);
        assert.ok(Math.abs(size.x-scale)<.001&&Math.abs(size.y-scale)<.001);
        assert.deepEqual(size,sizes[0]);
      }
    }
    await page.setViewportSize({width:390,height:844});
    await page.evaluate(()=>UIPreferences.set("scale",110,false));
  };
  const edges=async canvas=>canvas.evaluate(c=>[.02,.98].map(x=>{
    const [r,g,b]=c.getContext("2d").getImageData(c.width*x,c.height/2,1,1).data;
    return r>200?"red":g>200?"green":b>200?"blue":"unknown";
  }));
  const portrait=page.locator("#cameraDialog"),form=page.locator("#formPhotoCamera");
  await page.evaluate(()=>Services.openCamera());
  await checkFrame(portrait,1,1.1);
  await portrait.locator("#cameraZoom").press("End");
  await checkFrame(portrait,1,3);
  await portrait.locator(".capture-shutter").click();
  assert.deepEqual(await edges(portrait.locator("canvas.capture-still")),["blue","blue"]);
  await close(portrait);

  for(const [kind,label,ratio] of [["identity","تصوير الهوية",85.6/53.98],["vin","تصوير الشاصي",1],["vin","تصوير اللوحة",1]]){
    await page.evaluate(([kind,label])=>FormPhotos.capture(SalesForms.active={data:{}},kind,null,()=>{},label),[kind,label]);
    await checkFrame(form,ratio);
    await form.locator(".capture-shutter").click();
    assert.deepEqual(await edges(form.locator("canvas.capture-still")),["red","red"],label);
    assert.ok(await form.locator(".capture-rail").isHidden());
    await close(form);
  }
  await page.evaluate(()=>{SalesForms.active=null;return ContractFiles.open({data:{}});});
  const signed=page.locator("#signedDialog");
  await checkFrame(signed,210/297);
  await signed.locator(".capture-shutter").click();
  await page.waitForFunction(()=>ContractFiles.shots.length===1&&!ContractFiles.capturing);
  assert.equal(await page.evaluate(()=>ContractFiles.sources.get(ContractFiles.shots[0]).width),720);
  await close(signed);
  const code=crypto.randomUUID(),scans=[];
  await page.route("**/api/contract-access",route=>{
    const payload=route.request().postDataJSON();
    if(payload.action!=="qr_read")return route.fallback();
    scans.push(payload.id);
    return route.fulfill({json:{approved:true,fields:[]}});
  });
  await page.evaluate(()=>WorkspaceShell.reader());
  const reader=page.locator(".reader-window");
  await reader.locator("video[data-playing]").waitFor();
  assert.ok(await reader.evaluate(el=>{
    const video=el.querySelector("video").getBoundingClientRect();
    return Math.abs(video.width-innerWidth)<1&&Math.abs(video.bottom-innerHeight)<1;
  }));
  await page.evaluate(id=>window.showQR(id),code);
  await reader.locator('[data-state="approved"]').waitFor();
  assert.deepEqual(scans,[code]);
  await close(reader);
  await page.evaluate(()=>Services.openCamera());
  await checkFrame(portrait,1,1.1);
  await portrait.locator(".capture-shutter").click();
  assert.deepEqual(await edges(portrait.locator("canvas.capture-still")),["green","green"]);
  await close(portrait);
  assert.deepEqual(errors,[]);
});
