const assert=require("node:assert/strict"),path=require("node:path");
const {chromium}=require("playwright"),serve=require("./server.cjs");
(async()=>{
 const server=await serve(process.env.CONTRACT_TEST_BUILD||path.resolve(__dirname,"../dist")),browser=await chromium.launch({channel:process.env.TEST_BROWSER_CHANNEL||"msedge"});
 try{
  const page=await browser.newPage();await page.goto(server.url);await page.waitForFunction(()=>startReady);
  await page.evaluate(()=>{
   if($("setupDialog").open)$("setupDialog").close();
   const source=document.createElement("canvas");source.width=1280;source.height=720;
   const g=source.getContext("2d");const paint=()=>{
    if(window.skewedPaper){
     g.fillStyle="#3a3c40";g.fillRect(0,0,1280,720);
     g.fillStyle="#e3e4e0";g.beginPath();g.moveTo(455,65);g.lineTo(860,108);g.lineTo(800,650);g.lineTo(430,607);g.closePath();g.fill();
     g.fillStyle="#222";for(let y=160;y<570;y+=30)g.fillRect(492,y,270,3);
     // A heavier inner printed frame competes with the actual page.
     g.strokeStyle="#161617";g.lineWidth=10;g.beginPath();g.moveTo(486,118);g.lineTo(816,155);
     g.lineTo(770,603);g.lineTo(465,566);g.closePath();g.stroke();
     g.fillStyle="#2344aa";g.fillRect(710,554,44,20);
     g.fillStyle="#bc2121";g.fillRect(456,278,12,42);
    }else{g.fillStyle="red";g.fillRect(0,0,1280,720);g.fillStyle="lime";g.fillRect(377,0,526,720);}
   };
   paint();window.paintInterval=setInterval(paint,85);
   navigator.mediaDevices.getUserMedia=window.openFixtureCamera=async options=>{
    window.requestedLens=options?.video?.deviceId?.exact;
    const stream=source.captureStream(12);window.fixtureTrack=stream.getVideoTracks()[0];return stream;
   };
   navigator.mediaDevices.enumerateDevices=async()=>["back","front"].map(deviceId=>({kind:"videoinput",deviceId}));
   ContractFiles.open({data:{}});
  });
  const signed=page.locator("#signedDialog"),portrait=page.locator("#cameraDialog");
  await page.waitForFunction(()=>$("signedDialog").dataset.cameraState==="live");
  async function fits(dialog,button){
   for(const size of [{width:1280,height:800},{width:390,height:844},{width:844,height:390}]){
    await page.setViewportSize(size);
    assert(await dialog.evaluate((el,selector)=>{
     const box=el.getBoundingClientRect(),shutter=el.querySelector(selector).getBoundingClientRect();
     return box.left>=0&&box.top>=0&&box.right<=innerWidth+1&&box.bottom<=innerHeight+1&&
       shutter.left>=box.left&&shutter.right<=box.right&&shutter.bottom<=box.bottom&&el.scrollWidth<=el.clientWidth+1;
    },button),"camera controls fit "+size.width+"x"+size.height);
   }
   await page.setViewportSize({width:390,height:844});
  }
  await fits(signed,"#signedCapture");
  await page.evaluate(()=>{window.firstTrack=fixtureTrack;});
  await signed.getByRole("button",{name:"تبديل الكاميرا"}).click();
  await page.waitForFunction(()=>requestedLens==="front"&&firstTrack.readyState==="ended"&&fixtureTrack.readyState==="live"&&!$("signedCapture").disabled);
  await signed.getByRole("button",{name:"شبكة المحاذاة"}).click();
  assert(await signed.locator(".capture-grid").isVisible());
  await page.locator("#signedCapture").click();assert(await signed.locator("[data-captured]").count());
  await page.waitForFunction(()=>ContractFiles.shots.length===1&&!ContractFiles.capturing);
  assert.equal(await signed.locator(".scan-outline,#scanHint").count(),0);
  const info=await page.evaluate(async()=>{
   const video=$("signedVideo").getBoundingClientRect(),im=new Image();im.src=ContractFiles.shots[0];await im.decode();
   const c=document.createElement("canvas");c.width=im.width;c.height=im.height;const g=c.getContext("2d");g.drawImage(im,0,0);
   return {frame:video.width/video.height,width:im.width,height:im.height,left:g.getImageData(2,8,1,1).data[1],right:g.getImageData(im.width-3,8,1,1).data[1]};
  });assert.ok(Math.abs(info.frame-210/297)<0.003);assert.ok(Math.abs(info.width/info.height-210/297)<0.002);
  assert.ok(info.left>220 && info.right>220);
  const ink=await page.evaluate(()=>{
   const c=document.createElement("canvas");c.width=600;c.height=849;
   const g=c.getContext("2d"),background=g.createLinearGradient(0,0,600,0);
   background.addColorStop(0,"#a0a0a0");background.addColorStop(1,"#eeeeee");
   g.fillStyle=background;g.fillRect(0,0,600,849);
   g.fillStyle="#191919";g.fillRect(30,50,30,4);g.fillStyle="#2843aa";g.fillRect(30,97,30,6);
   ContractFiles.enhanceScan(c);
   const pixel=y=>[...g.getImageData(40,y,1,1).data];
   return {paper:pixel(20),text:pixel(52),stamp:pixel(99),bytes:c.toDataURL("image/jpeg",.84).length*.75};
  });
  assert.ok(ink.paper[0]>235&&ink.text[0]<60&&ink.stamp[2]>ink.stamp[0]+80);
  assert.ok(ink.bytes<70000);
  const compact=await page.evaluate(async()=>{
   const sheet=document.createElement("canvas");sheet.width=1654;sheet.height=2340;
   const pen=sheet.getContext("2d");
   pen.fillStyle="white";pen.fillRect(0,0,sheet.width,sheet.height);
   pen.fillStyle="black";pen.font="22px sans-serif";
   for(let y=70;y<2150;y+=42)pen.fillText("عقد تجريبي  •  رقم المركبة  10458  •  ABC123456789  •  12,550,000  •  تاريخ البيع  01/12/2026",84,y);
   pen.fillStyle="#1e48b8";pen.fillRect(200,2200,75,34);
   const original=await ContractFiles.jpeg(sheet,.84);
   const compact=await ContractFiles.signedPage(sheet);
   const imported=await ContractFiles.imageBytes(original);
   const cropped=await ContractFiles.renderPage(sheet,ContractFiles.pageBounds(sheet.width,sheet.height));
   const result=[];
   for(const source of [compact,new Blob([imported],{type:"image/jpeg"}),cropped]){
    const im=await createImageBitmap(source);
    const c=document.createElement("canvas");c.width=im.width;c.height=im.height;
    const ctx=c.getContext("2d");ctx.drawImage(im,0,0);
    const color=ctx.getImageData(177,1660,1,1).data;
    const ink=ctx.getImageData(60,20,760,50).data;
    result.push({width:im.width,height:im.height,size:source.size,blue:color[2]-color[0],
     dark:ink.filter((v,i)=>i%4===0&&v<85).length});
    im.close();
   }
   return {result,initial:original.size};
  });
  for(const shot of compact.result){
    assert.equal(shot.height,1754);assert.ok(Math.abs(shot.width-1240)<=1);
    assert.ok(shot.blue>90&&shot.dark>200,"small text and the coloured stamp survive compression");
    assert.ok(shot.size<compact.initial,"camera, imported image and manual crop all shrink");
  }
  console.log("A4 fixture bytes before and after",compact.initial,compact.result.map(r=>r.size));
  // Switch content inside the same frame. A skewed sheet, thick border and
  // table lines must not change the selected region or straighten the image.
  await page.evaluate(()=>{window.skewedPaper=true;});
  await page.waitForFunction(()=>{
    const c=document.createElement("canvas"),g=c.getContext("2d");
    g.drawImage($("signedVideo"),400,12,8,8,0,0,1,1);
    return g.getImageData(0,0,1,1).data[1]<140;
  });
  await page.locator("#signedCapture").press("Enter");
  await page.waitForFunction(()=>ContractFiles.shots.length===2&&!ContractFiles.capturing);
  const saved=await page.evaluate(()=>ContractFiles.shots.map(src=>{
    const {width,height,corners}=ContractFiles.sources.get(src);
    return {width,height,corners};
  }));
  assert.deepEqual(saved[0],saved[1]);
  assert.deepEqual(saved[1].corners,[{x:0,y:0},{x:508,y:0},{x:508,y:719},{x:0,y:719}]);
  const scan=await page.evaluate(async()=>{
    const url=ContractFiles.shots[1],file=await (await fetch(url)).blob(),image=await createImageBitmap(file);
    const canvas=document.createElement("canvas");canvas.width=210;canvas.height=297;
    const ctx=canvas.getContext("2d");ctx.drawImage(image,0,0,210,297);
    const corners=[[6,6],[204,6],[204,291],[6,291]].map(([x,y])=>ctx.getImageData(x,y,1,1).data[0]);
    const left=ctx.getImageData(23,0,18,297).data;let red=0;
    for(let i=0;i<left.length;i+=4)if(left[i]>left[i+1]+65&&left[i]>left[i+2]+65)red++;
    const result={ratio:image.width/image.height,size:file.size,type:file.type,corners,local:url.startsWith("blob:"),red};
    image.close();return result;
  });
  assert(scan.red>24,'a mark outside the interior frame must remain on the scanned sheet');
  assert(scan.local&&scan.type==="image/jpeg"&&scan.size<120000);
  assert(Math.abs(scan.ratio-210/297)<.003&&scan.corners.every(v=>v<150),JSON.stringify(scan));
  console.log("PASS live A4 frame keeps the margins around skewed paper and interior rules");
  await signed.getByRole("button",{name:"معاينة الصفحة 2",exact:true}).click();
  const review=page.getByRole("dialog",{name:"معاينة الصفحة 2"});
  const before=await review.locator("img").boundingBox();
  assert(await review.locator("img").evaluate(el=>el.src===ContractFiles.shots[1]));
  await review.getByRole("button",{name:"تكبير الصفحة"}).click();
  assert((await review.locator("img").boundingBox()).width>before.width*1.9);
  await page.setViewportSize({width:390,height:710});
  const old=await page.evaluate(()=>ContractFiles.shots[1]);
  await review.locator("[data-bounds]").click();
  const adjust=page.locator(".scan-adjust"),knob=adjust.locator(".scan-corner").first();
  await adjust.locator("[data-apply]:enabled").waitFor();
  await page.waitForTimeout(320);
  const bounds=await knob.boundingBox();
  assert((await adjust.locator(".scan-photo").boundingBox()).height>320);
  assert(bounds.width>36&&bounds.x>=0&&bounds.y>=0);
  await page.mouse.move(bounds.x+22,bounds.y+22);
  await page.mouse.down();await page.mouse.move(bounds.x+34,bounds.y+31);
  assert(await adjust.locator(".scan-lens").isVisible());
  if(process.env.TEST_SCREENSHOTS)await page.screenshot({path:'work/crop-qa.png'});
  await page.mouse.up();assert(await adjust.locator(".scan-lens").isHidden());
  assert((await knob.boundingBox()).x>bounds.x+9);
  await adjust.locator("[data-apply]").click();await adjust.waitFor({state:"detached"});
  assert(await page.evaluate(old=>!ContractFiles.sources.has(old)&&ContractFiles.sources.size===2&&ContractFiles.shots[1]!==old,old));
  console.log("PASS drag corners and reprocess a local original at phone size");
  await review.getByRole("button",{name:"رجوع"}).click();assert.equal(await signed.locator(".capture-thumbnail").count(),2);
  await signed.getByRole("button",{name:"حذف الصفحة 1",exact:true}).click();assert.equal(await signed.locator(".capture-thumbnail").count(),1);
  await page.locator("#signedClose").click();await page.waitForFunction(()=>window.fixtureTrack.readyState==="ended"&&!ContractFiles.shots.length&&!ContractFiles.sources.size);
  await page.evaluate(()=>Services.openCamera());await fits(portrait,"#takeCustomerPhoto");
  assert.equal(await portrait.locator("#cameraZoomValue").innerText(),"110%");
  await portrait.locator("#cameraFrame").hover();await page.mouse.wheel(0,-100);
  await page.waitForFunction(()=>Services.cameraZoom>1.1);
  await portrait.locator("#takeCustomerPhoto").press("Space");
  await page.waitForFunction(()=>$("cameraFrame").hasAttribute("data-captured"));
  assert(!await page.evaluate(()=>d.customerPhoto));
  await portrait.getByRole("button",{name:"إعادة الالتقاط"}).click();
  await portrait.locator("#takeCustomerPhoto").click();
  await portrait.getByRole("button",{name:"اعتماد الصورة"}).click();
  await page.waitForFunction(()=>!$("cameraDialog").open && fixtureTrack.readyState==="ended");
  const square=await page.evaluate(async()=>{const img=new Image();img.src=d.customerPhoto;await img.decode();return img.width>0&&img.width===img.height;});assert(square);
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.evaluate(()=>{navigator.mediaDevices.getUserMedia=async()=>{throw new DOMException("denied","NotAllowedError")};return Services.openCamera();});
  assert(await portrait.getByText(/اسمح باستخدام الكاميرا/).isVisible());
  assert(await portrait.getByRole("button",{name:"تحميل صورة"}).isEnabled());
  await page.evaluate(()=>{navigator.mediaDevices.getUserMedia=openFixtureCamera;});
  await portrait.getByRole("button",{name:"إعادة المحاولة"}).click();
  await portrait.locator("#takeCustomerPhoto").click();
  assert.equal(await portrait.locator(".capture-frame").evaluate(el=>getComputedStyle(el,"::after").animationName),"none");
  await page.evaluate(()=>{window.approvedPortrait=d.customerPhoto;});
  await portrait.getByRole("button",{name:"إغلاق"}).click();
  assert(await page.evaluate(()=>d.customerPhoto===approvedPortrait));
  await page.waitForFunction(()=>!$("cameraDialog").open);
  await page.evaluate(()=>{
   navigator.mediaDevices.getUserMedia=()=>new Promise(resolve=>{window.grantLate=resolve;});
   Services.openCamera();
  });
  await portrait.locator("#closeCamera").click();
  await page.evaluate(()=>{navigator.mediaDevices.getUserMedia=openFixtureCamera;return Services.openCamera();});
  await page.evaluate(async()=>{
   window.currentTrack=fixtureTrack;
   const late=await openFixtureCamera();window.lateTrack=late.getVideoTracks()[0];grantLate(late);
  });
  await page.waitForFunction(()=>lateTrack.readyState==="ended"&&currentTrack.readyState==="live");
  await portrait.locator("#closeCamera").click();
  await page.evaluate(()=>{navigator.mediaDevices.getUserMedia=async()=>{throw new DOMException("denied","NotAllowedError");};ContractFiles.open({data:{}});});
  await signed.getByText(/اسمح باستخدام الكاميرا/).waitFor();
  assert(await signed.locator("#signedDevice").isEnabled());
  assert((await signed.locator("#signedDevice").boundingBox()).y>=(await signed.locator("#signedFrame").boundingBox()).y);
  const bytes=await page.evaluate(()=>{
    const c=document.createElement("canvas");c.width=360;c.height=480;
    const g=c.getContext("2d");g.fillStyle="#ddd";g.fillRect(0,0,360,480);g.fillStyle="#eee";g.fillRect(40,35,285,405);
    return c.toDataURL().split(",")[1];
  });
  await page.locator("#signedInput").setInputFiles({name:"paper.png",mimeType:"image/png",buffer:Buffer.from(bytes,"base64")});
  await page.waitForFunction(()=>ContractFiles.shots.length===1&&!ContractFiles.capturing);
  const sizes=await page.evaluate(async()=>{
    const src=ContractFiles.shots[0],photo=await (await fetch(src)).blob();
    const original=ContractFiles.sources.get(src).blob;
    const mixed=await ContractFiles.imageBytes(original);
    const sizes=[];
    for(const blob of [photo,new Blob([mixed],{type:"image/jpeg"})]){
      const bitmap=await createImageBitmap(blob);
      sizes.push([bitmap.width,bitmap.height]);bitmap.close();
    }
    return sizes;
  });
  assert.deepEqual(sizes,[[360,480],[360,480]]);
  assert.equal(await signed.locator("#scanHint").count(),0);
  assert(await signed.locator("#signedFinish").isEnabled());
  console.log("PASS gallery photos stay uncropped in single and mixed uploads without camera permission");
  await signed.locator("#signedClose").click();
  console.log("PASS square and A4 captures, shutter feedback, keyboard, responsive controls, lens switch, permission recovery, reduced motion and stream release");
 }finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
