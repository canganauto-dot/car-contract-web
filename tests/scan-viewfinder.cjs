// A real video element driven by a deterministic phone-sized canvas stream.
const assert=require("node:assert/strict"),path=require("node:path");
const {chromium,firefox}=require("playwright"),serve=require("./server.cjs");
(async()=>{
  const browser=await (process.env.TEST_FIREFOX?firefox:chromium).launch();
  const server=await serve(process.env.CONTRACT_TEST_BUILD||path.resolve(__dirname,"../dist"));
  try{
    const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true});
    const errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    await page.goto(server.url);
    await page.waitForFunction(()=>startReady);
    await page.evaluate(async()=>{
      if($("setupDialog").open)$("setupDialog").close();
      const source=document.createElement("canvas");
      source.width=720;source.height=960;
      const g=source.getContext("2d",{alpha:false});
      window.scene=1;
      const paint=()=>{
        g.fillStyle="#594639";g.fillRect(0,0,720,960);
        if(!window.scene)return;
        g.save();
        g.translate(scene===1?70:178,130);
        g.fillStyle="#fcfcfa";g.fillRect(0,0,472,668);
        g.strokeStyle="#222";g.lineWidth=4;g.strokeRect(22,27,428,615);
        g.fillStyle="#222";g.font="16px sans-serif";
        for(let y=60;y<570;y+=24)g.fillText("عقد تجريبي   123456789   رقم السيارة   ٢٣٤٥٦",58,y);
        g.fillStyle=scene===1?"#cc2020":"#1555cc";g.fillRect(170,580,125,46);
        g.restore();
      };
      paint();window.timer=setInterval(paint,50);
      const still=document.createElement("canvas");
      still.width=1440;still.height=1920;
      const save=async()=>{
        paint();
        still.getContext("2d").drawImage(source,0,0,1440,1920);
        return new Promise(resolve=>still.toBlob(resolve,"image/jpeg",.94));
      };
      window.photos=[null,await save()];scene=2;photos.push(await save());scene=1;paint();
      navigator.mediaDevices.getUserMedia=async()=>source.captureStream(18);
      navigator.mediaDevices.enumerateDevices=async()=>[];
      window.ImageCapture=class {async takePhoto(){return photos[window.override||scene];}};
      await ContractFiles.open({data:{}});
    });
    const frame=page.locator("#signedFrame"),shutter=page.locator("#signedCapture");
    const ready=()=>page.locator("#signedCapture:enabled").waitFor({timeout:5000});
    const awaitLeft=async x=>page.waitForFunction(x=>{
      const edge=ContractFiles.camera.edges.outline;
      return edge&&Math.abs(edge.points[0].x/(edge.width-1)-x)<.014;
    },x,{timeout:6500});
    const close=async()=>{
      await page.locator("#signedClose").click();
      await page.waitForFunction(()=>!ContractFiles.camera.stream&&!ContractFiles.camera.edges.worker);
    };
    await ready();
    await awaitLeft(70/720);
    assert.equal(await page.locator("#signedGuide").textContent(),"تم تحديد الحواف");
    assert(await frame.locator("polygon").isVisible());
    await page.evaluate(()=>ContractFiles.camera.changeZoom(1.1));
    await awaitLeft(.5+(70/720-.5)*1.1);
    await page.evaluate(()=>{window.scene=0;});
    await page.waitForFunction(()=>!$("signedFrame").hasAttribute("data-page-edges"));
    assert.equal(await page.locator("#signedGuide").textContent(),"أظهر حواف الورقة");
    assert(await frame.locator(".capture-guides").isVisible());
    await page.evaluate(()=>{window.scene=1;return ContractFiles.camera.changeZoom(1);});
    await awaitLeft(70/720);
    console.log("PASS outline tracks zoom, drops on a page turn and reacquires the next sheet");

    // Keep the first full-resolution decode pending. The camera should already
    // allow another exposure without preparing two full-size pages at once.
    await page.evaluate(()=>{
      const decode=DocumentScan.decode;
      window.decodes=0;
      DocumentScan.decode=async file=>{
        if(++window.decodes===1)await new Promise(resolve=>window.unblock=resolve);
        return decode(file);
      };
    });
    await shutter.tap();
    await page.waitForFunction(()=>window.unblock);
    await ready();
    assert(await page.locator("#signedFinish").isDisabled());
    assert.equal(await page.locator(".capture-pending").count(),1);
    await page.evaluate(()=>{window.scene=2;});
    await awaitLeft(178/720);
    await shutter.tap();
    await page.waitForFunction(()=>!ContractFiles.capturing&&ContractFiles.pendingShots.length===2);
    assert(await shutter.isDisabled());
    assert.equal(await page.evaluate(()=>window.decodes),1);
    assert.equal(await page.locator(".capture-pending").count(),2);
    await page.evaluate(()=>unblock());
    await page.waitForFunction(()=>ContractFiles.shots.length===2&&!ContractFiles.pendingShots.length);
    const scans=await page.evaluate(async()=>Promise.all(ContractFiles.shots.map(async(src,i)=>{
      const {crop,photo,auto}=ContractFiles.shotEdits.get(src);
      const c=document.createElement("canvas");c.width=210;c.height=297;
      const g=c.getContext("2d"),img=await createImageBitmap(auto);
      g.drawImage(img,0,0,210,297);img.close();
      const [r,,b]=g.getImageData(104,267,1,1).data;
      return {colour:r-b,edge:crop.points[0].x,width:crop.width,original:photo===photos[i+1]};
    })));
    assert(scans[0].colour>70&&scans[1].colour< -70,JSON.stringify(scans));
    for(const [i,shot] of scans.entries()){
      assert(shot.original&&shot.width===1440,JSON.stringify(shot));
      assert(Math.abs(shot.edge-[140,356][i])<4);
    }
    assert(await page.locator("#signedFinish").isEnabled());
    assert.equal(await page.locator(".capture-pending").count(),0);
    console.log("PASS second exposure during slow decoding, FIFO, correct marks and independent manual originals");

    // Move between the preview and a driver's later still exposure.
    await page.evaluate(()=>{window.override=1;});
    await awaitLeft(178/720);
    await shutter.tap();
    await page.waitForFunction(()=>ContractFiles.shots.length===3&&!ContractFiles.capturing);
    const actual=await page.evaluate(()=>ContractFiles.shotEdits.get(ContractFiles.shots[2]).crop.points[0].x);
    assert(Math.abs(actual-140)<4,"stale outline leaked into the next scan");
    await close();
    console.log("PASS a high-resolution still with different edges supersedes stale preview coordinates");

    await page.evaluate(()=>{
      // Playback can continue even if the browser never notifies us of a
      // new video frame or a background worker accepts a frame but stalls.
      $("signedVideo").requestVideoFrameCallback=()=>42;
      window.Worker=class {
        postMessage(){}
        terminate(){window.detectorStopped=true;}
      };
      return ContractFiles.open({data:{}});
    });
    await ready();
    await awaitLeft(178/720);
    assert(await page.evaluate(()=>window.detectorStopped&&!ContractFiles.camera.edges.worker));
    assert(await frame.locator(".scan-outline").isVisible());
    await close();
    console.log("PASS live outline recovers when frame notifications and worker replies stall");

    await page.evaluate(()=>{
      window.Worker=undefined;window.ImageCapture=undefined;
      return ContractFiles.open({data:{}});
    });
    await ready();
    await awaitLeft(178/720);
    assert(await frame.locator(".scan-outline").isVisible());
    await shutter.tap();
    await page.waitForFunction(()=>ContractFiles.shots.length===1&&!ContractFiles.capturing);
    assert(await page.evaluate(()=>ContractFiles.shotEdits.size===1));
    await close();
    assert.deepEqual(errors,[]);
    console.log("PASS capture and manual editing remain available without workers or still-photo support");
  }finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
