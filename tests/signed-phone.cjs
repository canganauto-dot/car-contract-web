// The OS camera is outside the browser. Exercise its file input boundary
// with synthetic photos, the real scanner and an in-memory upload target.
const assert=require("node:assert/strict");
const {chromium,devices}=require("playwright");
const serve=require("./server.cjs");

(async()=>{
  const browser=await chromium.launch();
  const server=await serve(process.env.CONTRACT_TEST_BUILD||"dist");
  try{
    for(const device of ["Pixel 5","iPhone 13"]){
      const page=await browser.newPage(devices[device]);
      const errors=[];
      page.setDefaultTimeout(12000);
      page.on("pageerror",error=>errors.push(error.message));
      await page.goto(server.url);
      await page.waitForFunction(()=>typeof startReady!=="undefined"&&startReady);
      const photo=await page.evaluate(async()=>{
        if($("setupDialog").open)$("setupDialog").close();
        window.cameraCalls=0;
        navigator.mediaDevices.getUserMedia=async()=>{
          cameraCalls++;
          throw new DOMException("denied","NotAllowedError");
        };
        const c=document.createElement("canvas"),g=c.getContext("2d");
        c.width=420;c.height=594;
        g.fillStyle="white";g.fillRect(0,0,420,594);
        g.fillStyle="#102050";g.fillRect(20,30,380,20);
        for(let y=90;y<540;y+=20)g.fillRect(40,y,340,2);
        await ContractFiles.open({data:{number:"1"}});
        return c.toDataURL().split(",")[1];
      });
      const file={name:"photo.png",mimeType:"image/png",buffer:Buffer.from(photo,"base64")};
      const phone=page.locator("#signedPhone"),finish=page.locator("#signedFinish");
      const choose=async button=>{
        const [picker]=await Promise.all([page.waitForEvent("filechooser"),button.click()]);
        return picker;
      };
      assert(await phone.isVisible());
      assert(await page.locator("#signedStage").isHidden());
      assert(await finish.isDisabled());
      assert.equal(await page.evaluate(()=>cameraCalls),0);
      const pick=await choose(phone);
      assert.equal(await pick.element().getAttribute("accept"),"image/*");
      assert.equal(await pick.element().getAttribute("capture"),"environment");
      assert(!pick.isMultiple());
      await pick.element().dispatchEvent("cancel");
      assert(await finish.isDisabled());
      await (await choose(phone)).setFiles(file);
      await page.locator("#signedFinish:enabled").waitFor();
      await page.locator("#signedShots img").click();
      await page.locator("dialog.scan-review [data-back]").click();
      const gallery=await choose(page.locator("#signedDevice"));
      assert(gallery.isMultiple());
      assert.equal(await gallery.element().getAttribute("capture"),null);
      await gallery.setFiles([file]);
      await page.locator("#signedShots img").nth(1).waitFor();
      assert.equal(await page.evaluate(()=>cameraCalls),0);
      await page.locator("#signedScanner").click();
      await page.locator('#signedDialog[data-camera-state="error"]').waitFor();
      assert.equal(await page.evaluate(()=>cameraCalls),1);
      await page.evaluate(()=>{
        navigator.mediaDevices.getUserMedia=async()=>{
          cameraCalls++;
          const c=document.createElement("canvas");c.width=420;c.height=594;
          const stream=c.captureStream(10);
          window.testTrack=stream.getVideoTracks()[0];
          const timer=setInterval(()=>{
            if(testTrack.readyState==="ended")clearInterval(timer);
            else c.getContext("2d").fillRect(0,0,420,594);
          },80);
          return stream;
        };
      });
      await page.locator("#signedDialog [data-camera-retry]").click();
      await page.locator("#signedCapture:enabled").waitFor();
      await page.setViewportSize({width:844,height:390});
      const returning=await choose(phone);
      assert.equal(await page.evaluate(()=>testTrack.readyState),"ended");
      await returning.element().dispatchEvent("cancel");
      assert.equal(await page.locator("#signedShots img").count(),2);
      await page.setViewportSize({width:360,height:740});
      await (await choose(phone)).setFiles(file);
      await page.locator("#signedShots img").nth(2).waitFor();
      await page.locator("#signedShots .capture-remove").nth(1).click();
      assert.equal(await page.locator("#signedShots img").count(),2);
      await page.evaluate(()=>{
        Object.defineProperty(Cloud,"enabled",{value:true});
        window.uploads=[];
        Cloud.file=async(entry,purpose,blob)=>{
          const pdf=await PDFLib.PDFDocument.load(await blob.arrayBuffer());
          uploads.push([entry.data.number,purpose,pdf.getPageCount()]);
        };
        ContractFiles.refreshSigned=Feedback.notice=()=>{};
      });
      await finish.click();
      await page.locator("#signedDialog").waitFor({state:"hidden"});
      assert.deepEqual(await page.evaluate(()=>uploads),[["1","signed_pdf",2]]);
      await page.evaluate(()=>ContractFiles.open({data:{number:"2"}}));
      const stale=await choose(phone);
      await page.evaluate(async()=>{
        $("signedDialog").close();
        await ContractFiles.open({data:{number:"3"}});
      });
      await stale.element().evaluate(input=>{
        const data=new DataTransfer();
        data.items.add(new File(["stale"],"stale.png",{type:"image/png"}));
        input.files=data.files;input.dispatchEvent(new Event("change"));
      });
      assert.deepEqual(await page.evaluate(()=>[ContractFiles.shots.length,!!ContractFiles.capturing,cameraCalls]),[0,false,2]);
      assert.deepEqual(errors,[]);
      await page.close();
      console.log("PASS",device,"native capture request, cancellation, gallery, preview, denied scanner, PDF and stale picker");
    }
  }finally{await browser.close();server.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
