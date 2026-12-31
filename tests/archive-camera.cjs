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
  const guide=page.getByText("أظهر حواف الورقة",{exact:true});
  assert.equal(await guide.count(),1);
  assert.equal(await signed.getAttribute("aria-describedby"),await guide.getAttribute("id"));
  async function fits(dialog,button){
   for(const size of [{width:1280,height:800},{width:390,height:844},{width:844,height:390}]){
    await page.setViewportSize(size);
    if(button==="#signedCapture"){
      assert(await guide.isVisible());
      const text=await guide.boundingBox(),video=await signed.locator("video").boundingBox();
      assert(text.y>=0&&text.y+text.height<=video.y,"guidance stays above the camera frame");
    }else assert(await guide.isHidden());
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
  for(const viewport of [{width:390,height:844},{width:844,height:390},{width:1280,height:800}]){
    await page.setViewportSize(viewport);
    const checks=await signed.locator("#signedFrame").evaluate(frame=>{
      const initial=frame.style.getPropertyValue("--sensor-ratio");
      const samples=[1,4/3,3/4,16/9,9/16].map(ratio=>{
        frame.style.setProperty("--sensor-ratio",ratio);
        const box=frame.getBoundingClientRect(),guide=frame.querySelector(".capture-guides").getBoundingClientRect();
        const grid=frame.querySelector(".capture-grid").getBoundingClientRect();
        return {ratio:guide.width/guide.height,clear:document.querySelector("#signedStage .capture-rail").getBoundingClientRect().bottom<=guide.top,
          aligned:grid.width===guide.width&&grid.height===guide.height&&
          grid.top===guide.top&&grid.left===guide.left,inside:guide.left>box.left&&guide.top>box.top&&
          guide.right<box.right&&guide.bottom<box.bottom,centered:Math.abs(guide.left+guide.right-box.left-box.right)<1&&
          Math.abs(guide.top+guide.bottom-box.top-box.bottom)<1};
      });
      frame.style.setProperty("--sensor-ratio",initial);
      return samples;
    });
    for(const c of checks)assert(c.clear&&c.aligned&&c.inside&&c.centered&&Math.abs(c.ratio-210/297)<.002,JSON.stringify(c));
  }
  console.log("PASS portrait A4 guides and grid on square, landscape and portrait sensors");
  await page.setViewportSize({width:390,height:844});
  const frame=await page.evaluate(()=>{
    const c=ContractFiles.camera.capture(4000,4000),g=c.getContext("2d");
    return [c.width,c.height,...[8,640,1271].map(x=>g.getImageData(x,330,1,1).data[0]>180?"red":"green")];
  });
  assert.deepEqual(frame,[1280,720,"red","green","red"],"the scanner receives the whole camera frame without a central crop");
  // Observe the flash in the click event, before a busy browser can finish
  // the animation while Playwright is waiting for its next round trip.
  await signed.evaluate(el=>el.addEventListener("click",()=>{
    window.shutterFlash=el.querySelector("#signedFrame").hasAttribute("data-captured");
  },{once:true}));
  await page.locator("#signedCapture").click();
  assert(await page.evaluate(()=>window.shutterFlash));
  await page.waitForFunction(()=>ContractFiles.shots.length===1&&!ContractFiles.capturing);
  assert(await signed.locator(".scan-outline").isHidden(),"colour bars must not look like a sheet");
  const info=await page.evaluate(async()=>{
   const video=$("signedVideo").getBoundingClientRect(),im=new Image();im.src=ContractFiles.shots[0];await im.decode();
   const c=document.createElement("canvas");c.width=im.width;c.height=im.height;const g=c.getContext("2d");g.drawImage(im,0,0);
   return {frame:video.width/video.height,width:im.width,height:im.height,left:g.getImageData(2,8,1,1).data[1],right:g.getImageData(im.width-3,8,1,1).data[1]};
  });assert.ok(Math.abs(info.frame-1280/720)<0.003,JSON.stringify(info));assert.ok(Math.abs(info.width/info.height-210/297)<0.002);
  assert.ok(info.left>220 && info.right>220);
  const ink=await page.evaluate(async()=>{
   const c=document.createElement("canvas");c.width=600;c.height=849;
   const g=c.getContext("2d"),background=g.createLinearGradient(0,0,600,0);
   background.addColorStop(0,"#a0a0a0");background.addColorStop(1,"#eeeeee");
   g.fillStyle=background;g.fillRect(0,0,600,849);
   g.fillStyle="#191919";g.fillRect(30,50,30,4);g.fillStyle="#2843aa";g.fillRect(30,97,30,6);
   g.fillStyle="#8d8d8d";g.fillRect(30,150,30,1);
   const blob=await ContractFiles.signedPage(c),img=await createImageBitmap(blob);
   g.drawImage(img,0,0,c.width,c.height);img.close();
   const pixel=y=>[...g.getImageData(40,y,1,1).data];
   return {paper:pixel(20),text:pixel(52),stamp:pixel(99),rule:pixel(150),bytes:blob.size};
  });
  assert.ok(ink.paper[0]>235&&ink.text[0]<60&&ink.stamp[2]>ink.stamp[0]+80);
  assert.ok(ink.paper[0]-ink.rule[0]>20,"fine grey ruling remains distinct from the paper");
  assert.ok(ink.bytes<70000);
  const folded=await page.evaluate(async()=>{
   const c=document.createElement("canvas");c.width=520;c.height=680;
   const g=c.getContext("2d");
   g.fillStyle="#303133";g.fillRect(0,0,c.width,c.height);
   // Top right corner is hidden beneath a turned page. Keep marks beside
   // both visible edges and at the foot, outside the inset document.
   g.fillStyle="#eee";g.beginPath();g.moveTo(68,74);g.lineTo(359,74);
   g.lineTo(447,148);g.lineTo(447,608);g.lineTo(68,608);g.closePath();g.fill();
   g.strokeStyle="#15151a";g.lineWidth=5;g.strokeRect(109,166,293,338);
   const marks=[[224,91],[430,270],[92,592]];
   g.fillStyle="#183cb9";for(const [x,y] of marks)g.fillRect(x-6,y-6,12,12);
   const image=await createImageBitmap(await ContractFiles.signedPage(c));
   const size=[image.width,image.height];
   g.drawImage(image,0,0,379,534);image.close();
   const colours=marks.map(([x,y])=>{const [r,,b]=g.getImageData(x-68,y-74,1,1).data;return b-r;});
   return {size,colours};
  });
  assert(folded.colours.every(v=>v>100)&&Math.abs(folded.size[1]-534)<12,JSON.stringify(folded));
  console.log("PASS turned page at the staple preserves the visible edge marks and footer");
  const letterheads=await page.evaluate(async()=>{
    // A dark company banner next to a folded corner on a low-contrast desk.
    // Its reverse lettering produces few of the dark strokes used to protect print.
    const samples=[];
    for(const side of [1,-1]){
      const c=document.createElement("canvas");c.width=576;c.height=768;
      const ctx=c.getContext("2d");ctx.translate(288,384);ctx.scale(side,side);ctx.translate(-288,-384);
      ctx.fillStyle="#c4c0b4";ctx.fillRect(0,0,576,768);
      ctx.fillStyle="#746f69";ctx.fillRect(47,69,447,634);
      ctx.fillStyle="#b3b1b6";ctx.fillRect(48,68,446,632);
      ctx.fillStyle="#938584";ctx.beginPath();ctx.moveTo(410,68);ctx.lineTo(494,68);
      ctx.lineTo(494,141);ctx.fill();
      ctx.fillStyle="#aaa";ctx.fillRect(0,0,576,68);
      ctx.fillStyle="#102b32";ctx.fillRect(78,106,389,34);
      ctx.fillStyle="#ccc";ctx.font="9px sans-serif";ctx.fillText("COMPANY     TRADING   OFFICE",90,124);
      ctx.fillStyle="#a32016";ctx.fillRect(70,98,12,34);
      ctx.fillStyle="#171b21";
      for(const y of [180,204,228,248])ctx.fillRect(140,y,300,3);
      ctx.strokeStyle="#252a32";ctx.strokeRect(76,260,392,45);
      ctx.fillStyle="#204599";ctx.fillRect(195,453,44,46);
      ctx.fillStyle="#253037";ctx.fillRect(78,642,385,28);
      const bitmap=await createImageBitmap(await ContractFiles.signedPage(c));
      c.width=bitmap.width;c.height=bitmap.height;
      ctx.drawImage(bitmap,0,0);bitmap.close();
      const pixels=ctx.getImageData(0,0,c.width,c.height).data;
      let banner=0,logo=0,footer=0,stamp=0;
      for(let k=0;k<pixels.length;k+=4){
        const r=pixels[k],g=pixels[k+1],b=pixels[k+2];
        const row=Math.floor(k/4/c.width),y=(side>0?row:c.height-1-row)/c.height;
        if(y<.15&&r+g+b<260)banner++;
        if(y<.15&&r>g+65)logo++;
        if(y>.86&&r+g+b<260)footer++;
        if(y>.52&&y<.7&&b>r+70)stamp++;
      }
      samples.push({side,width:c.width,height:c.height,banner,logo,footer,stamp});
    }
    return samples;
  });
  for(const s of letterheads){
    assert.ok(Math.abs(s.width-446)<9&&Math.abs(s.height-632)<9,JSON.stringify(s));
    assert.ok(s.banner>9000&&s.logo>250&&s.footer>8500&&s.stamp>1500,JSON.stringify(s));
  }
  console.log("PASS a dark inset letterhead cannot replace the paper edge in either orientation");
  const framed=await page.evaluate(async()=>{
    const c=document.createElement("canvas");c.width=544;c.height=768;
    const ctx=c.getContext("2d");
    // The phone sees a dark rim, a lighter desk, a skewed page and two ID cards.
    // A crop to the rim leaves the page tilted. Cropping to a card loses the other.
    ctx.fillStyle="#292b2b";ctx.fillRect(0,0,544,768);
    ctx.fillStyle="#9a735b";ctx.fillRect(11,15,522,738);
    ctx.fillStyle="#eee";ctx.beginPath();ctx.moveTo(141,97);ctx.lineTo(402,89);
    ctx.lineTo(499,669);ctx.lineTo(44,692);ctx.closePath();ctx.fill();
    for(const y of [159,397]){
      ctx.fillStyle="#d8eaed";ctx.fillRect(160,y,225,142);
      ctx.strokeStyle="#172528";ctx.lineWidth=5;ctx.strokeRect(160,y,225,142);
      ctx.fillStyle="#1b397b";ctx.fillRect(180,y+20,48,65);
    }
    ctx.fillStyle="#ed0080";
    for(const [x,y] of [[153,115],[414,645],[81,667]])ctx.fillRect(x-6,y-6,12,12);
    const img=await createImageBitmap(await ContractFiles.signedPage(c));
    const width=img.width,height=img.height;
    c.width=width;c.height=height;ctx.drawImage(img,0,0);img.close();
    const pixels=ctx.getImageData(0,0,width,height).data;
    const marks=[0,0,0],cards=[0,0];
    for(let y=0,k=0;y<height;y++)for(let x=0;x<width;x++,k+=4){
      const r=pixels[k],g=pixels[k+1],b=pixels[k+2];
      if(b>r+52)cards[y<height/2?0:1]++;
      if(r>g+75&&b>g+25){
        if(y<height*.10&&x<width*.12)marks[0]++;
        if(y>height*.93&&x>width*.75)marks[1]++;
        if(y>height*.93&&x<width*.15)marks[2]++;
      }
    }
    return {width,height,marks,cards};
  });
  assert(framed.marks.every(n=>n>15)&&framed.cards.every(n=>n>400),JSON.stringify(framed));
  assert(Math.abs(framed.width/framed.height-210/297)<.002,JSON.stringify(framed));
  console.log("PASS skewed paper wins over desk rim and preserves both cards");
  const quality=await page.evaluate(async()=>{
   const sheet=document.createElement("canvas");sheet.width=1654;sheet.height=2340;
   const pen=sheet.getContext("2d");
   pen.fillStyle="white";pen.fillRect(0,0,sheet.width,sheet.height);
   pen.fillStyle="black";pen.font="22px sans-serif";
   for(let y=70;y<2150;y+=42)pen.fillText("عقد تجريبي  •  رقم المركبة  10458  •  ABC123456789  •  12,550,000  •  تاريخ البيع  01/12/2026",84,y);
   pen.fillStyle="#1e48b8";pen.fillRect(200,2200,75,34);
   const original=await new Promise(resolve=>sheet.toBlob(resolve,"image/jpeg",.84));
   // Compare the JPEG quantization table to this browser's own 50% encoder.
   // Checking file size alone cannot catch a change of quality or a second encode.
   const jpegTable=async blob=>{
     const bytes=new Uint8Array(await blob.arrayBuffer());
     let i=2;
     while(i+4<bytes.length&&bytes[i]===255){
       const len=(bytes[i+2]<<8)+bytes[i+3];
       if(bytes[i+1]===0xdb)return Array.from(bytes.slice(i+4,i+2+len));
       if(len<2||bytes[i+1]===0xda)break;
       i+=len+2;
     }
     throw Error("Missing JPEG quantization table");
   };
   const target=await jpegTable(await new Promise(resolve=>sheet.toBlob(resolve,"image/jpeg",.50)));
   const direct=await ContractFiles.signedPage(sheet);
   const imported=await ContractFiles.imageBytes(original);
   const Worker=window.Worker;
   let local;
   try{window.Worker=undefined;local=await ContractFiles.signedPage(sheet);}
   finally{window.Worker=Worker;}
   const result=[];
   for(const source of [direct,new Blob([imported]),local]){
    const im=await createImageBitmap(source);
    const c=document.createElement("canvas");c.width=im.width;c.height=im.height;
    const ctx=c.getContext("2d");ctx.drawImage(im,0,0);
    const color=ctx.getImageData(im.width*.143,im.height*.947,1,1).data;
    const ink=ctx.getImageData(60,20,760,50).data;
    const signature=Array.from(new Uint8Array(await source.slice(0,2).arrayBuffer()));
    result.push({width:im.width,height:im.height,size:source.size,signature,atFifty:JSON.stringify(await jpegTable(source))===JSON.stringify(target),blue:color[2]-color[0],
     dark:ink.filter((v,i)=>i%4===0&&v<85).length});
    im.close();
   }
   return {result,initial:original.size};
  });
  for(const shot of quality.result){
    // The scanner uses the distance between the first and last pixel centres.
    assert.ok(shot.height===2339&&shot.width===1654,JSON.stringify(shot));
    assert.ok(shot.blue>90&&shot.dark>200,"small text and the coloured stamp survive compression");
    assert.deepEqual(shot.signature,[0xff,0xd8],"full-colour JPEG for both capture and import");
    assert.ok(shot.atFifty,"camera, imported photo and worker fallback must use the selected 50% quality");
    assert.ok(shot.size<500000,"dense page remains compact at the selected quality");
  }
  assert.deepEqual(quality.result[0],quality.result[2],"processing without a worker retains the same ink and dimensions");
  console.log("A4 fixture bytes before and after",quality.initial,quality.result.map(r=>r.size));
  const grain=await page.evaluate(async()=>{
    const sheet=document.createElement("canvas"),w=sheet.width=600,h=sheet.height=849;
    const g=sheet.getContext("2d"),image=g.createImageData(w,h);
    let seed=4507;
    const noise=()=>((seed=seed*16807%2147483647)/2147483647-.5)*18;
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const base=(.8+.2*x/w)*185,index=(y*w+x)*4;
      const value=y===130?base*.86:base+noise()+noise()+noise();
      for(let j=0;j<3;j++)image.data[index+j]=value+.55*noise();
      image.data[index+3]=255;
    }
    g.putImageData(image,0,0);
    g.fillStyle="#939e9b";g.fillRect(90,220,420,32);
    const bitmap=await createImageBitmap(await ContractFiles.signedPage(sheet));
    g.drawImage(bitmap,0,0,w,h);bitmap.close();
    const paper=g.getImageData(30,350,520,380).data,rule=g.getImageData(30,130,520,1).data;
    let dark=0,visible=0;
    for(let i=0;i<paper.length;i+=4)if((paper[i]+2*paper[i+1]+paper[i+2])/4<222)dark++;
    for(let i=0;i<rule.length;i+=4)if(rule[i]<232)visible++;
    const [r,green]=g.getImageData(300,236,1,1).data;
    return {speckles:dark/(520*380),thinLine:visible/520,tint:green-r};
  });
  assert.ok(grain.speckles<.005&&grain.thinLine>.85&&grain.tint>7,JSON.stringify(grain));
  console.log("PASS shaded paper loses isolated speckles, preserves thin ruling after JPEG",grain);
  const attachments=await page.evaluate(async()=>{
    const shapes=[];
    for(const [kind,ratio] of [["identity",1.586],["vin",3.6],["vin",1.414]]){
      const c=document.createElement("canvas"),w=c.width=768,h=c.height=588;
      const g=c.getContext("2d"),width=650,height=width/ratio;
      g.fillStyle="#343434";g.fillRect(0,0,w,h);g.translate(w/2,h/2);g.rotate(-.06);
      g.fillStyle="#eee";g.fillRect(-width/2,-height/2,width,height);
      g.fillStyle="#1246bc";g.fillRect(-width/2+14,-9,32,18);
      g.fillStyle="#bc2819";g.fillRect(width/2-46,-9,32,18);
      const file=await new Promise(resolve=>c.toBlob(resolve,"image/png"));
      for(const source of [c,file]){
        const scan=await DocumentScan.process(source,null,kind),ctx=scan.getContext("2d");
        const left=ctx.getImageData(30,scan.height/2,1,1).data;
        const right=ctx.getImageData(scan.width-30,scan.height/2,1,1).data;
        shapes.push({kind,ratio,actual:scan.width/scan.height,width:scan.width,ends:left[2]-left[0]>70&&right[0]-right[2]>70});
      }
    }
    return shapes;
  });
  for(const s of attachments)assert.ok(s.ends&&s.width>630&&s.width<670&&Math.abs(s.actual-s.ratio)<.05,JSON.stringify(s));
  console.log("PASS camera and gallery straighten card, long plate and A4 without cutting either end");
  const tinted=await page.evaluate(async()=>{
    // Simulate a shaded form photographed on a phone, including fine grey
    // ruling and a few pixels of red and blue varying from the main print.
    const sheet=document.createElement("canvas");sheet.width=1060;sheet.height=1499;
    const g=sheet.getContext("2d",{willReadFrequently:true});
    g.fillStyle="white";g.fillRect(0,0,1060,1499);
    g.font="21px sans-serif";
    for(let y=60;y<1400;y+=94){
      g.fillStyle="#d7e6eb";g.fillRect(50,y,960,28);
      g.fillStyle="#3a5568";g.fillRect(870,y,140,64);
      g.fillStyle="#182c40";g.fillText("TEST 123456789   1,500,000",160,y+54);
      g.fillStyle="#cccccc";g.fillRect(50,y+64,960,1);
    }
    g.fillStyle="#bc1821";g.fillRect(65,1455,10,3);
    g.fillStyle="#1938c1";g.fillRect(95,1455,10,3);
    const pixels=g.getImageData(0,0,1060,1499);
    let seed=33;
    for(let i=0;i<pixels.data.length;i++){
      if(i%4!==3)pixels.data[i]+=((seed=seed*16807%2147483647)%9)-4;
    }
    g.putImageData(pixels,0,0);
    const blob=await ContractFiles.signedPage(sheet),im=await createImageBitmap(blob);
    // Sample only the returned scan. Leftover source pixels outside a bad
    // crop would make missing footer stamps look present.
    sheet.width=im.width; sheet.height=im.height;
    g.drawImage(im,0,0);im.close();
    const px=(x,y)=>[...g.getImageData(x,y,1,1).data];
    return {bytes:blob.size,width:sheet.width,height:sheet.height,red:px(70,1456),blue:px(100,1456),
      line:px(90,124)[0],paper:px(90,130)[0]};
  });
  assert.ok(tinted.width>=1059&&tinted.height>=1498,"the inside table must not crop the A4 sheet");
  assert.ok(tinted.bytes<350000&&tinted.paper-tinted.line>20,JSON.stringify(tinted));
  // JPEG chroma subsampling softens these three-pixel strokes. Both must
  // still be visibly coloured and on the correct side of the spectrum.
  assert.ok(tinted.red[0]-Math.max(tinted.red[1],tinted.red[2])>50&&
    tinted.blue[2]-Math.max(tinted.blue[0],tinted.blue[1])>50,JSON.stringify(tinted));
  console.log("PASS noisy form retains thin lines and both pen colours",tinted.bytes);
  // Correct the sheet after capture. Never follow an inner border at the expense of a margin mark.
  await page.evaluate(()=>{window.skewedPaper=true;});
  await page.waitForFunction(()=>{
    const c=document.createElement("canvas"),g=c.getContext("2d");
    g.drawImage($("signedVideo"),400,12,8,8,0,0,1,1);
    return g.getImageData(0,0,1,1).data[1]<140;
  });
  await signed.locator("#signedFrame[data-page-edges]").waitFor();
  assert(await signed.locator(".scan-outline polygon").isVisible());
  const detectedPage=await page.evaluate(()=>ContractFiles.camera.edges.outline);
  await page.locator("#signedCapture").press("Enter");
  await page.waitForFunction(()=>ContractFiles.shots.length===2&&!ContractFiles.capturing);
  assert(await page.evaluate(()=>ContractFiles.shotEdits.size===2&&
    [...ContractFiles.shotEdits.values()].every(edit=>edit.photo instanceof Blob)),"keep compressed frames for pending edits");
  const capturedPage=await page.evaluate(()=>ContractFiles.shotEdits.get(ContractFiles.shots[1]).crop);
  for(const [i,p] of detectedPage.points.entries()){
    const q=capturedPage.points[i];
    assert(Math.abs(p.x/(detectedPage.width-1)-q.x/(capturedPage.width-1))<.012);
    assert(Math.abs(p.y/(detectedPage.height-1)-q.y/(capturedPage.height-1))<.012);
  }
  console.log("PASS live corners follow the outer sheet and match the saved crop");
  const scan=await page.evaluate(async()=>{
    const url=ContractFiles.shots[1],file=await (await fetch(url)).blob(),image=await createImageBitmap(file);
    const canvas=document.createElement("canvas");canvas.width=210;canvas.height=297;
    const ctx=canvas.getContext("2d");ctx.drawImage(image,0,0,210,297);
    const corners=[[6,6],[204,6],[204,291],[6,291]].map(([x,y])=>ctx.getImageData(x,y,1,1).data[0]);
    const left=ctx.getImageData(0,0,42,297).data;let red=0;
    for(let i=0;i<left.length;i+=4)if(left[i]>left[i+1]+65&&left[i]>left[i+2]+65)red++;
    const result={ratio:image.width/image.height,size:file.size,type:file.type,corners,local:url.startsWith("blob:"),red};
    image.close();return result;
  });
  assert(scan.red>24,'a mark outside the interior frame must remain on the scanned sheet');
  assert(scan.local&&scan.type==="image/jpeg"&&scan.size<120000);
  assert(Math.abs(scan.ratio-210/297)<.003&&scan.corners.every(v=>v>185),JSON.stringify(scan));
  console.log("PASS one shot corrects skew and keeps marks outside the inner frame");
  await signed.getByRole("button",{name:"معاينة الصفحة 2",exact:true}).click();
  const review=page.getByRole("dialog",{name:"معاينة الصفحة 2"});
  const before=await review.locator("img").boundingBox();
  assert(await review.locator("img").evaluate(el=>el.src===ContractFiles.shots[1]));
  await review.getByRole("button",{name:"تكبير الصفحة"}).click();
  assert((await review.locator("img").boundingBox()).width>before.width*1.9);
  await page.setViewportSize({width:390,height:710});
  const crop=page.locator("dialog.scan-crop"),edit=review.locator("[data-crop]");
  const prior=await page.evaluate(()=>ContractFiles.shots.slice());
  await edit.click();
  const corner=crop.locator(".crop-corner").first();
  const handles=()=>crop.locator(".crop-corner").evaluateAll(nodes=>nodes.map(b=>[b.style.left,b.style.top]));
  const detected=await handles();
  assert.equal(detected.length,4);
  assert(parseFloat(detected[0][0])>30,"editor opens on the detected sheet in the full landscape frame");
  for(const size of [{width:320,height:568},{width:844,height:390},{width:390,height:710}]){
    await page.setViewportSize(size);
    await crop.locator("[data-full]").click();
    assert(await crop.evaluate(d=>Array.from(d.querySelectorAll("button")).every(b=>{
      const r=b.getBoundingClientRect();return r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight;
    })),"crop controls fit "+size.width);
  }
  await crop.locator("[data-cancel]").click();
  assert.deepEqual(await page.evaluate(()=>ContractFiles.shots.slice()),prior);
  await edit.click();
  const box=await corner.boundingBox();
  await page.mouse.move(box.x+22,box.y+22);
  await page.mouse.down();await page.mouse.move(box.x+36,box.y+36,{steps:5});await page.mouse.up();
  assert(parseFloat((await handles())[0][0])>parseFloat(detected[0][0])+2);
  const moved=await handles();
  await corner.press("Shift+ArrowRight");
  const adjusted=await handles();
  assert(parseFloat(adjusted[0][0])>parseFloat(moved[0][0]));
  await crop.locator("[data-apply]").click();
  await crop.waitFor({state:"detached"});
  const changed=await page.evaluate(()=>ContractFiles.shots.slice());
  assert.equal(changed[0],prior[0]);assert.notEqual(changed[1],prior[1]);
  assert(await page.evaluate(()=>ContractFiles.shotEdits.get(ContractFiles.shots[1]).manual.length===4));
  await edit.click();
  assert.deepEqual(await handles(),adjusted,"editing again uses original-frame coordinates");
  await crop.locator("[data-auto]").click();
  assert.deepEqual(await handles(),detected);
  await crop.locator("[data-apply]").click();
  await crop.waitFor({state:"detached"});
  assert(await page.evaluate(async()=>{
    const src=ContractFiles.shots[1],auto=ContractFiles.shotEdits.get(src).auto;
    const a=new Uint8Array(await (await fetch(src)).arrayBuffer()),b=new Uint8Array(await auto.arrayBuffer());
    return a.length===b.length&&a.every((v,i)=>v===b[i]);
  }),"restore exact automatic JPEG");
  console.log("PASS manual crop drag, keyboard, cancel, re-edit, page isolation and restore");
  await review.getByRole("button",{name:"رجوع"}).click();assert.equal(await signed.locator(".capture-thumbnail").count(),2);
  await signed.getByRole("button",{name:"حذف الصفحة 1",exact:true}).click();assert.equal(await signed.locator(".capture-thumbnail").count(),1);
  assert.equal(await page.evaluate(()=>ContractFiles.shotEdits.size),1);
  // Hold a transferred frame until close. A stale scan must never attach to another record.
  await page.evaluate(()=>{
    DocumentScan.release();
    window.realWorker=window.Worker;
    window.Worker=class {
      postMessage(){window.processing=true;}
      terminate(){window.terminated=true;}
    };
  });
  await signed.locator("#signedCapture").click();
  await page.waitForFunction(()=>window.processing);
  await signed.locator("#signedCapture:enabled").waitFor();
  assert.equal(await signed.locator(".capture-pending").count(),1);
  for(const id of ["signedFinish","signedDevice"])
    assert(await signed.locator("#"+id).isDisabled(),"no save or import until the page is ready");
  await signed.locator("#signedCapture").click();
  await page.waitForFunction(()=>!ContractFiles.capturing&&ContractFiles.pendingShots.length===2);
  assert(await signed.locator("#signedCapture").isDisabled(),"cap the queue at two frames");
  assert.equal(await signed.locator(".capture-pending").count(),2);
  await page.locator("#signedClose").click();await page.waitForFunction(()=>window.fixtureTrack.readyState==="ended"&&!ContractFiles.shots.length);
  assert(await page.evaluate(()=>window.terminated&&!ContractFiles.capturing&&!ContractFiles.shotEdits.size &&
    !ContractFiles.pendingShots.length&&!ContractFiles.camera.edges.worker));
  await page.evaluate(()=>{window.Worker=realWorker;});
  console.log("PASS close cancels processing and releases all pending shots");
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
  const sizes=await page.evaluate(async bytes=>{
    const src=ContractFiles.shots[0],photo=await (await fetch(src)).blob();
    const original=await (await fetch("data:image/png;base64,"+bytes)).blob();
    const mixed=await ContractFiles.imageBytes(original);
    const sizes=[];
    for(const blob of [photo,new Blob([mixed])]){
      const bitmap=await createImageBitmap(blob);
      sizes.push([bitmap.width,bitmap.height]);bitmap.close();
    }
    return sizes;
  },bytes);
  assert.deepEqual(sizes[0],sizes[1]);
  assert(sizes[0][0]>=280&&sizes[0][1]>=400&&sizes[0][1]<=480,JSON.stringify(sizes));
  assert.equal(await signed.locator("#scanHint").count(),0);
  assert(await signed.locator("#signedFinish").isEnabled());
  console.log("PASS gallery photos follow the same page geometry in single and mixed uploads without camera permission");
  await signed.getByRole("button",{name:"معاينة الصفحة 1",exact:true}).click();
  const galleryReview=page.locator("dialog.scan-review:not(.scan-crop)");
  await galleryReview.locator("[data-crop]").click();
  await crop.locator("[data-full]").click();
  await corner.press("Shift+ArrowDown");
  await page.evaluate(()=>{window.Worker=undefined;});
  await crop.locator("[data-apply]").click();
  await crop.waitFor({state:"detached"});
  await page.evaluate(()=>{window.Worker=realWorker;});
  assert.equal(await page.evaluate(()=>ContractFiles.shotEdits.get(ContractFiles.shots[0]).manual[0].y),10);
  await galleryReview.locator("[data-back]").click();
  const saved=await page.evaluate(async()=>{
    // Exercise the real PDF path with an in-memory upload destination.
    const c=document.createElement("canvas");c.width=780;c.height=1103;
    const g=c.getContext("2d");
    g.fillStyle="white";g.fillRect(0,0,780,1103);
    for(const y of [170,680]){
      g.fillStyle="#ccdcee";g.fillRect(165,y,450,240);
      g.strokeStyle="#121212";g.lineWidth=7;g.strokeRect(165,y,450,240);
      g.fillStyle="#2244bb";g.fillRect(190,y+28,60,80);
    }
    const photo=await new Promise(r=>c.toBlob(r,"image/png"));
    await ContractFiles.importPages([photo]);
    const gradient=g.createLinearGradient(0,0,780,1103);
    for(let i=0;i<=12;i++)gradient.addColorStop(i/12,"hsl("+(i*30)+" 78% 55%)");
    g.fillStyle=gradient;g.fillRect(0,0,c.width,c.height);
    const worker=window.Worker;
    try{
      window.Worker=undefined;
      await ContractFiles.importPages([await new Promise(r=>c.toBlob(r,"image/png"))]);
    }finally{window.Worker=worker;}
    const pages=await Promise.all(ContractFiles.shots.map(src=>fetch(src).then(r=>r.blob())));
    const card=await createImageBitmap(pages[1]),ctx=c.getContext("2d");
    ctx.drawImage(card,0,0,780,1103);card.close();
    const markers=[230,750].map(y=>{const [r,,b]=ctx.getImageData(220,y,1,1).data;return b-r;});
    const uploads=[];
    Object.defineProperty(Cloud,"enabled",{value:true});
    Cloud.file=async(entry,purpose,blob)=>uploads.push({purpose,blob});
    ContractFiles.refreshSigned=Feedback.notice=()=>{};
    Feedback.error=error=>{throw error;};
    await ContractFiles.attach(ContractFiles.shots);
    const bytes=await uploads[0].blob.arrayBuffer();
    const pdf=await PDFLib.PDFDocument.load(bytes);
    const encoded=new TextDecoder("latin1").decode(bytes);
    const same=await Promise.all(pages.map(async file=>{
      const bytes=new Uint8Array(await file.arrayBuffer());
      return encoded.includes(new TextDecoder("latin1").decode(bytes));
    }));
    const reader=await ArchiveOutput.reader(),doc=await reader.getDocument({data:new Uint8Array(bytes),isEvalSupported:false}).promise;
    const differences=[];
    for(const [n,src] of pages.entries()){
      const sheet=await doc.getPage(n+1),viewport=sheet.getViewport({scale:1});
      c.width=Math.ceil(viewport.width);c.height=Math.ceil(viewport.height);
      await sheet.render({canvasContext:g,viewport}).promise;
      const rendered=g.getImageData(0,0,c.width,c.height).data;
      const im=await createImageBitmap(src),fit=Math.min(viewport.width/im.width,viewport.height/im.height);
      g.fillStyle="white";g.fillRect(0,0,c.width,c.height);
      g.drawImage(im,(viewport.width-fit*im.width)/2,(viewport.height-fit*im.height)/2,fit*im.width,fit*im.height);
      im.close();
      const expected=g.getImageData(0,0,c.width,c.height).data;
      let diff=0;
      for(let i=0;i<expected.length;i++)diff+=Math.abs(rendered[i]-expected[i]);
      differences.push(diff/expected.length);
    }
    await doc.destroy();
    const indexed=encoded.includes("/Indexed");
    return {uploads:uploads.length,purpose:uploads[0].purpose,markers,same,differences,indexed,types:pages.map(s=>s.type),sizes:pdf.getPages().map(p=>p.getSize())};
  });
  assert.equal(saved.uploads,1);assert.equal(saved.purpose,"signed_pdf");
  assert.ok(saved.markers.every(x=>x>90),"both cards remain at their positions on the white sheet");
  assert.deepEqual(saved.types,Array(3).fill("image/jpeg"));
  assert.equal(saved.indexed,false,"no indexed colour table in the saved PDF");
  assert.deepEqual(saved.same,[true,true,true],"embed the compressed samples without re-encoding");
  assert.ok(saved.differences.every(d=>d<3),JSON.stringify(saved));
  assert.ok(saved.sizes.length===3&&saved.sizes.every(s=>Math.abs(s.width-595.28)<.1&&Math.abs(s.height-841.89)<.1));
  console.log("PASS mixed three-page A4 PDF renders like the previews after one upload",saved.differences);
  console.log("PASS square and A4 captures, shutter feedback, keyboard, responsive controls, lens switch, permission recovery, reduced motion and stream release");
 }finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
