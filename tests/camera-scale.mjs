// Test the hosted dialogs together without opening a physical camera or writing to an account.
import {test} from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {signIn} from "../cloudflare/tests/browser-session.mjs";
import {staging} from "../cloudflare/tests/db.mjs";
const bcrypt=createRequire(new URL("../cloudflare/package.json",import.meta.url))("bcryptjs");

test("ID, VIN and plate photos from disk round-trip through the worker without opening a camera",async t=>{
  const db=staging(t),password=crypto.randomUUID();
  db.db.prepare("UPDATE auth__users SET encrypted_password=? WHERE id='demo'").run(bcrypt.hashSync(password,4));
  db.db.exec("UPDATE app__company_memberships SET department='sales' WHERE employee_id='demo'");
  const {page,errors}=await signIn(t,db,"demofixture",password);
  await page.evaluate(async()=>{
    window.cameraCalls=0;
    navigator.mediaDevices.getUserMedia=async()=>{window.cameraCalls++;throw new DOMException("denied","NotAllowedError");};
    await SalesForms.open("forms");SalesForms.newForm(undefined,Cloud.company.id,"cash","A");
  });
  const gallery=page.locator("#salesWorkspace .form-photo-gallery:visible"),dialog=page.locator("#formPhotoCamera[open]");
  const buffer=await gallery.screenshot();
  for(const [i,subject] of ["الهوية","الشاصي","اللوحة"].entries()){
    const pick=gallery.getByRole("button",{name:"اختيار صورة "+subject+" من الجهاز",exact:true});
    const [chooser]=await Promise.all([page.waitForEvent("filechooser"),pick.click()]);
    await chooser.setFiles({name:"local.png",mimeType:"image/png",buffer});
    await dialog.locator("canvas.capture-still").waitFor();
    assert.equal(await gallery.locator(".form-photo-tile").count(),i);
    await dialog.locator("[data-accept]").click();
    await page.evaluate(()=>SalesForms.finishDraft());
  }
  const saved=await page.evaluate(async()=>{
    const f=SalesForms.active,scope={id:f.id,company:f.data.companyId};
    const {data}=await Cloud.request("form_read",scope);
    const photos=await Promise.all(data.formPhotos.map(ref=>Cloud.request("form_photo",{...scope,photo:ref.id})));
    return {kinds:data.formPhotos.map(ref=>ref.kind),valid:photos.every(jpeg=>jpeg.startsWith("/9j/")&&jpeg.length<=600000),cameraCalls};
  });
  assert.deepEqual(saved,{kinds:["identity","vin","vin"],valid:true,cameraCalls:0});
  assert.deepEqual(errors,[]);
});

test("Portrait and signed camera zoom stay independent of app scale, ID framing and previous captures",async t=>{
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
    window.zoomRequests=[];
    navigator.mediaDevices.getUserMedia=async({video})=>{
      const deviceId=video.deviceId?.exact||"normal";
      if(deviceId==="wide"&&window.rejectWide)throw new DOMException("missing lens","NotFoundError");
      clearInterval(timer);paint();timer=setInterval(paint,100);
      const stream=source.captureStream(10);
      const track=window.fixtureTrack=stream.getVideoTracks()[0];
      let zoom=window.fixtureZoom;
      track.getSettings=()=>({zoom,deviceId,facingMode:"environment"});
      track.getCapabilities=()=>window.zoomRange?{zoom:{min:.5,max:5}}:{};
      track.getConstraints=()=>video;
      track.applyConstraints=async constraints=>{
        zoomRequests.push(constraints);
        if(window.fixedLens)throw new DOMException("fixed lens","NotSupportedError");
        zoom=constraints.advanced?.[0]?.zoom;
      };
      // Send the last frame even when the timer stopped between two stream ticks.
      window.showQR=id=>{clearInterval(timer);window.fixtureQRCode(id);track.requestFrame?.();};
      return stream;
    };
    navigator.mediaDevices.enumerateDevices=async()=>window.pairedLenses?[
      {kind:"videoinput",deviceId:"normal",label:"Back Wide Angle Camera"},
      {kind:"videoinput",deviceId:"wide",label:"Back Ultra Wide Camera"}
    ]:[];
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

  for(const [kind,label] of [["identity","تصوير الهوية"],["vin","تصوير الشاصي"],["vin","تصوير اللوحة"]]){
    await page.evaluate(([kind,label])=>FormPhotos.capture(SalesForms.active={data:{}},kind,null,()=>{},label),[kind,label]);
    await checkFrame(form,720/1280);
    await form.locator(".capture-shutter").click();
    assert.deepEqual(await edges(form.locator("canvas.capture-still")),["red","red"],label);
    assert.ok(await form.locator(".capture-rail").isHidden());
    await close(form);
  }
  await page.evaluate(()=>{SalesForms.active=null;window.fixtureZoom=2;return ContractFiles.open({data:{}});});
  const signed=page.locator("#signedDialog");
  await checkFrame(signed,720/1280);
  assert.deepEqual(await page.evaluate(()=>zoomRequests.map(c=>[c.resizeMode.ideal,c.advanced[0].zoom])),[["none",1]]);
  assert.equal(await page.evaluate(()=>fixtureTrack.getSettings().zoom),1);
  await signed.locator(".capture-shutter").click();
  await page.waitForFunction(()=>ContractFiles.shots.length===1&&!ContractFiles.capturing);
  const shot=await page.evaluate(async()=>{
    const image=await createImageBitmap(await (await fetch(ContractFiles.shots[0])).blob());
    const canvas=document.createElement("canvas"),ctx=canvas.getContext("2d");
    canvas.width=image.width;canvas.height=image.height;
    ctx.drawImage(image,0,0);image.close();
    const redEdge=x=>{
      const [r,g,b]=ctx.getImageData(x,canvas.height/2,1,1).data;
      return r>g+80&&r>b+80;
    };
    const margin=Math.floor((canvas.width-720*canvas.height/1280)/2);
    return [canvas.width,canvas.height,redEdge(margin+12),redEdge(canvas.width-margin-12)];
  });
  // The A4 warp measures between the first and last pixel centres.
  assert.deepEqual(shot.slice(0,2),[904,1279],"an uncropped 720×1280 frame fits onto an A4 page");
  assert.deepEqual(shot.slice(2),[true,true],"saved A4 JPEG includes both edges at 1×");
  assert.equal(await signed.locator("#signedCount").textContent(),"الصفحات 1");
  await signed.locator("#signedZoom").press("ArrowRight");
  assert.equal(await signed.locator("#signedZoom").inputValue(),"1.05");
  await signed.locator('[data-scale="2"]').click();
  assert.equal(await page.evaluate(()=>ContractFiles.camera.zoom),2);
  // Unsupported track zoom uses the same centre crop in the preview and scan.
  const crop=await page.evaluate(()=>{
    const c=ContractFiles.camera.capture(4000,4000);
    return [c.width,c.height,c.getContext("2d").getImageData(5,200,1,1).data[1]];
  });
  assert.deepEqual(crop,[360,640,255]);
  await signed.locator('[data-scale="1"]').click();
  await page.evaluate(()=>{
    window.previousCapture=window.ImageCapture;
    window.ImageCapture=class {
      async takePhoto(){
        if(window.stillError)throw new Error("Unavailable");
        const c=document.createElement("canvas"),g=c.getContext("2d");
        c.width=1440;c.height=2560;g.fillStyle="white";g.fillRect(0,0,c.width,c.height);
        g.fillStyle="#122052";g.fillRect(100,150,1100,55);
        return new Promise(resolve=>c.toBlob(resolve));
      }
    };
    const process=ContractFiles.signedPage;
    window.framesSeen=[];
    ContractFiles.signedPage=function(canvas,...args){
      framesSeen.push([canvas.width,canvas.height]);
      return process.call(this,canvas,...args);
    };
  });
  for(const n of [2,3]){
    await signed.locator("#signedCapture").click();
    await page.waitForFunction(n=>ContractFiles.shots.length===n&&!ContractFiles.capturing,n);
    if(n===2)await page.evaluate(()=>{window.stillError=true;});
  }
  assert.deepEqual(await page.evaluate(()=>framesSeen),[[1440,2560],[720,1280]]);
  assert.equal(await signed.locator("#signedCount").textContent(),"الصفحات 3");
  await signed.locator(".capture-remove").first().click();
  assert.equal(await signed.locator("#signedCount").textContent(),"الصفحات 2");
  await page.evaluate(()=>{window.ImageCapture=window.previousCapture;});
  await close(signed);
  await page.evaluate(()=>{window.fixtureZoom=1;return ContractFiles.open({data:{}});});
  await signed.locator(".capture-shutter:enabled").waitFor();
  assert.equal(await page.evaluate(()=>zoomRequests.length),1,"1× needs no lens adjustment");
  await close(signed);
  await page.evaluate(()=>{window.fixtureZoom=2;window.fixedLens=true;return ContractFiles.open({data:{}});});
  await signed.locator(".capture-shutter:enabled").waitFor();
  assert.equal(await page.evaluate(()=>ContractFiles.camera.zoom),1,"a fixed lens still uses no software zoom");
  assert.ok(await signed.locator("[data-camera-wide]").isHidden());
  await close(signed);
  await page.evaluate(()=>{
    delete window.fixedLens;window.fixtureZoom=1;window.pairedLenses=true;
    return ContractFiles.open({data:{}});
  });
  const lens=(dlg,label)=>dlg.getByRole("button",{name:"التبديل إلى العدسة "+label});
  const active=()=>page.evaluate(()=>fixtureTrack.getSettings().deviceId);
  await lens(signed,"الواسعة").waitFor();
  assert.ok(await signed.locator("[data-camera-switch]").isHidden(),"no duplicate control for a single rear pair");
  await page.evaluate(()=>{window.oldLens=fixtureTrack;});
  await lens(signed,"الواسعة").click();
  await lens(signed,"العادية").waitFor();
  assert.equal(await active(),"wide");
  assert.equal(await page.evaluate(()=>oldLens.readyState),"ended");
  await lens(signed,"العادية").click();
  await lens(signed,"الواسعة").waitFor();
  assert.equal(await active(),"normal");
  await page.evaluate(()=>{window.oldLens=fixtureTrack;window.rejectWide=true;});
  await lens(signed,"الواسعة").click();
  await page.waitForFunction(()=>oldLens!==fixtureTrack&&fixtureTrack.readyState==="live"&&!$("signedCapture").disabled);
  assert.equal(await active(),"normal","unavailable wide lens restores normal camera");
  await close(signed);
  await page.evaluate(()=>{
    delete window.pairedLenses;delete window.rejectWide;
    window.zoomRange=true;window.fixtureZoom=2;
    return ContractFiles.open({data:{}});
  });
  const currentZoom=()=>page.evaluate(()=>fixtureTrack.getSettings().zoom);
  await signed.locator("#signedCapture:enabled").waitFor();
  assert.equal(await signed.locator("#signedCount").textContent(),"");
  await signed.locator('[data-scale="2"]').click();
  await page.waitForFunction(()=>fixtureTrack.getSettings().zoom===2&&!$("signedCapture").disabled);
  assert.equal(await page.evaluate(()=>ContractFiles.camera.zoom),1,"no double crop with camera zoom");
  await lens(signed,"الواسعة").click();
  assert.equal(await currentZoom(),.5);
  assert.equal(await signed.locator("#signedZoomValue").textContent(),"0.5×");
  await signed.locator('[data-scale="1"]').click();
  await page.waitForFunction(()=>fixtureTrack.getSettings().zoom===1&&!$("signedCapture").disabled);
  await page.evaluate(()=>{fixtureTrack.applyConstraints=async()=>{};});
  await signed.locator('[data-scale="2"]').click();
  assert.equal(await page.evaluate(()=>ContractFiles.camera.zoom),2,"ignored lens requests fall back to digital zoom");
  await close(signed);
  await page.evaluate(()=>{
    window.fixtureZoom=2;
    return FormPhotos.capture(SalesForms.active={data:{}},"identity",null,()=>{},"تصوير الهوية");
  });
  await lens(form,"الواسعة").waitFor();
  assert.equal(await currentZoom(),1);
  await lens(form,"الواسعة").click();
  assert.equal(await currentZoom(),.5);
  await lens(form,"العادية").click();
  assert.equal(await currentZoom(),1);
  await close(form);
  await page.evaluate(()=>{SalesForms.active=null;delete window.zoomRange;delete window.fixtureZoom;});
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
