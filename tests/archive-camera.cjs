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
   window.previewSamples=[];
   $("signedCapture").addEventListener("click",()=>{
     const video=$("signedVideo"),box=video.getBoundingClientRect();
     const scale=Math.max(box.width/video.videoWidth,box.height/video.videoHeight);
     const polygon=document.querySelector("#signedFrame .scan-outline polygon");
     const screenPoints=polygon.parentElement.hasAttribute("data-paper-found")?
       Array.from(polygon.points,p=>p.matrixTransform(polygon.getScreenCTM())):
       [{x:box.left,y:box.top},{x:box.right,y:box.top},{x:box.right,y:box.bottom},{x:box.left,y:box.bottom}];
     const corners=screenPoints.map(p=>({x:(p.x-box.left-box.width/2)/scale+video.videoWidth/2,
       y:(p.y-box.top-box.height/2)/scale+video.videoHeight/2}));
     previewSamples.push(corners);
   },true);
   window.extraSearches=0;
   const search=DocumentScan.find;
   DocumentScan.find=function(...args){
     if(ContractFiles.capturing)extraSearches++;
     return search.apply(this,args);
   };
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
  assert.equal(await page.evaluate(()=>window.extraSearches),0);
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
  const cases=await page.evaluate(()=>{
    const run=(width,height,pts,outer,inner,shadow=false)=>{
      const c=document.createElement("canvas");c.width=width;c.height=height;
      const g=c.getContext("2d");g.fillStyle=outer;g.fillRect(0,0,width,height);
      g.beginPath();pts.forEach(([x,y],i)=>i?g.lineTo(x,y):g.moveTo(x,y));g.closePath();
      g.fillStyle=inner;g.fill();g.clip();
      const cx=width/2;
      for(let y=180;y<620;y+=28){g.fillStyle="#333";g.font="15px sans-serif";g.fillText("وثيقة اختبار 123456789",cx-102,y);}
      if(shadow){
       const gradient=g.createLinearGradient(width*.38,0,width*.75,height);
       gradient.addColorStop(0,"#00000001");gradient.addColorStop(.5,"#00000060");gradient.addColorStop(1,"#00000025");
       g.fillStyle=gradient;g.fillRect(0,0,width,height);
      }
      const t=performance.now();
      const points=[];const result=[224,412].map(size=>{
        const quad=DocumentScan.find(c,width,height,true,size);
        points.push(quad?.map(({x,y})=>[Math.round(x),Math.round(y)]));return quad?Math.round(Math.max(...quad.map((p,i)=>Math.hypot(p.x-pts[i][0],p.y-pts[i][1])))):null;
      });
      return {errors:result,failed:result.some(e=>e===null||e>=22)?points:undefined,ms:Math.round(performance.now()-t)};
    };
    const paper=[[160,93],[591,127],[546,760],[104,693]];
    return [run(700,850,paper,"#dfdfdf","#efefef"),
     run(700,850,paper,"#f5f5f5","#e4e4e4"),
     run(700,850,paper,"#b0b0b0","#ededed",true),
     run(700,850,paper,"#aabed2","#bbbbbb"),
     run(700,850,paper,"#292525","#8a8a8a",true),
     run(1920,800,[[748,97],[1180,80],[1160,707],[776,695]],"#424240","#c9c9c9",true)];
  });
  console.log("Corner error (px), preview + capture time",JSON.stringify(cases));
  assert(cases.every(c=>c.errors.every(err=>err!==null&&err<22)));
  const paper=await page.evaluate(async()=>{
    const canvas=document.createElement("canvas");canvas.width=840;canvas.height=940;
    const ctx=canvas.getContext("2d"),points=[[190,90],[682,154],[621,859],[97,762]];
    ctx.fillStyle="#413a34";ctx.fillRect(0,0,840,940);
    ctx.beginPath();points.forEach(([x,y],i)=>i?ctx.lineTo(x,y):ctx.moveTo(x,y));ctx.closePath();
    const shade=ctx.createLinearGradient(80,0,750,890);shade.addColorStop(0,"#c6c2b9");shade.addColorStop(1,"#f4f1e9");
    ctx.fillStyle=shade;ctx.fill();
    ctx.save();ctx.setTransform(.96,.14,-.14,1,211,178);ctx.font="20px sans-serif";ctx.fillStyle="#303238";
    for(let y=0;y<480;y+=35)ctx.fillText("Dummy signed archival document 123456789",0,y);
    ctx.fillStyle="#3d60be";ctx.fillRect(304,485,68,23);ctx.restore();
    const corners=DocumentScan.find(canvas,840,940,true);
    const src=await new Promise(resolve=>canvas.toBlob(resolve));
    const jpeg=await ContractFiles.imageBytes(new File([src],"sheet.png",{type:"image/png"}));
    const bitmap=await createImageBitmap(new Blob([jpeg],{type:"image/jpeg"}));
    const result=document.createElement("canvas");result.width=bitmap.width;result.height=bitmap.height;
    const out=result.getContext("2d");out.drawImage(bitmap,0,0);bitmap.close();
    const px=out.getImageData(0,0,result.width,result.height).data;
    let blue=0,xSum=0,ySum=0,bright=0;
    for(let i=0;i<px.length;i+=4){
      if(px[i]>190&&px[i+1]>190&&px[i+2]>190)bright++;
      if(px[i+2]>px[i]+65&&px[i+2]>px[i+1]+35){blue++;xSum+=(i/4)%result.width;ySum+=Math.floor(i/4/result.width);}
    }
    ctx.fillStyle="#f3f3f3";ctx.fillRect(0,0,840,940);ctx.fillStyle="#222";ctx.fillText("One signature on a pale background",180,410);
    const ambiguous=DocumentScan.page(canvas,840,940);
    const uncropped=await new Promise(resolve=>canvas.toBlob(resolve));
    const fallback=await createImageBitmap(new Blob([await ContractFiles.imageBytes(uncropped)],{type:"image/jpeg"}));
    const fallbackSize=[fallback.width,fallback.height];fallback.close();
    return {corners,points,ratio:result.width/result.height,white:bright/(px.length/4),blue,
      stamp:[xSum/blue/result.width,ySum/blue/result.height],fallback:!ambiguous,fallbackSize,bytes:jpeg.byteLength};
  });
  assert.ok(paper.corners,"a skewed page should be detected");
  paper.corners.forEach((p,i)=>assert.ok(Math.hypot(p.x-paper.points[i][0],p.y-paper.points[i][1])<17));
  assert.ok(Math.abs(paper.ratio-210/297)<.003&&paper.white>.84);
  assert.ok(paper.blue>400&&paper.stamp[0]>.62&&paper.stamp[1]>.65&&paper.bytes<300000);
  assert.ok(paper.fallback);assert.deepEqual(paper.fallbackSize,[840,940]);
  console.log("PASS automatic paper corners, perspective, ink colour and full-image fallback");

  await page.evaluate(()=>{window.skewedPaper=true;});
  await signed.locator(".scan-outline[data-paper-found]").waitFor();
  await page.waitForFunction(()=>!$("signedCapture").disabled);
  await page.locator("#signedCapture").press("Enter");await page.waitForFunction(()=>ContractFiles.shots.length===2);
  const agreement=await page.evaluate(()=>{
    const saved=ContractFiles.shots.map(src=>ContractFiles.sources.get(src));
    const mismatch=saved.map((source,i)=>Math.max(...source.corners.map((p,k)=>
      Math.hypot(p.x-previewSamples[i][k].x,p.y-previewSamples[i][k].y))));
    const real=[[455,65],[860,108],[800,650],[430,607]];
    const paper=Math.max(...saved[1].corners.map((p,k)=>Math.hypot(p.x-real[k][0],p.y-real[k][1])));
    return {mismatch,paper,reviews:saved.map(s=>s.review),extraSearches};
  });
  console.log("Saved vs visible corners (px)",agreement);
  assert.equal(agreement.extraSearches,0);
  assert.deepEqual(agreement.reviews,[true,false]);
  assert(agreement.mismatch[0]<1.5&&agreement.mismatch[1]<.1&&agreement.paper<14);
  const scan=await page.evaluate(async()=>{
    const url=ContractFiles.shots[1],file=await (await fetch(url)).blob(),image=await createImageBitmap(file);
    const canvas=document.createElement("canvas");canvas.width=210;canvas.height=297;
    const ctx=canvas.getContext("2d");ctx.drawImage(image,0,0,210,297);
    const corners=[[6,6],[204,6],[204,291],[6,291]].map(([x,y])=>ctx.getImageData(x,y,1,1).data[0]);
    const left=ctx.getImageData(0,0,20,297).data;let red=0;
    for(let i=0;i<left.length;i+=4)if(left[i]>left[i+1]+65&&left[i]>left[i+2]+65)red++;
    const result={ratio:image.width/image.height,size:file.size,type:file.type,corners,local:url.startsWith("blob:"),red};
    image.close();return result;
  });
  assert(scan.red>24,'a mark outside the interior frame must remain on the scanned sheet');
  assert(scan.local&&scan.type==="image/jpeg"&&scan.size<120000);
  assert(Math.abs(scan.ratio-210/297)<.003&&scan.corners.every(v=>v>215),JSON.stringify(scan));
  console.log("PASS live video detects the sheet and stores a locally rectified portrait A4 JPEG");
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
  assert(await page.evaluate(()=>!ContractFiles.sources.get(ContractFiles.shots[0]).review));
  assert(await signed.locator("#signedFinish").isEnabled());
  console.log("PASS gallery page detection without camera permission");
  await signed.locator("#signedClose").click();
  console.log("PASS square and A4 captures, shutter feedback, keyboard, responsive controls, lens switch, permission recovery, reduced motion and stream release");
 }finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
