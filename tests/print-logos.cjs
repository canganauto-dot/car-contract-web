const assert=require("node:assert/strict"),{chromium,devices}=require("playwright"),serve=require("./server.cjs");
(async()=>{
  const web=await serve(process.env.CONTRACT_TEST_BUILD||"dist",{sampleFaces:true});
  const browser=await chromium.launch({channel:process.env.TEST_BROWSER_CHANNEL||"msedge"});
  try{
    const page=await browser.newPage(devices["Pixel 5"]),errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    await page.goto(web.url);
    await page.waitForFunction(()=>typeof startReady!=="undefined"&&startReady);
    await page.evaluate(async()=>{
      if($("setupDialog").open)$("setupDialog").close();
      cfg.fixed.branch="الدورة";cfg.fixed.organizer="اختبار";
      await Services.createContract();
      cfg.requiredFields=[];
      Feedback.ask=async()=>true;
      Feedback.notice=ContractFiles.outputError=async err=>{throw Error(err.message||err);};
      Object.assign(d,{vin:"TEST0000123456789",buyer:"تجربة",total:"1000000",deposit:"200000",
        payment:"100000",count:"8",warrantyYears:"5",brand:"deepal",pages:[1]});
      render();
    });
    const results=await page.evaluate(async()=>{
      if(!FormPaper.isPhone())throw Error("Expected phone layout");
      const original=Object.fromEntries(cfg.companies.map(c=>[c.id,c.imageValues.headerLogo]));
      const reviewed={
        bakheet:"assets/media/fb3e070d2a1d39bf473ab6e53879f8b3fcbbc5b8cfd625d673fc3b913fefc847.png",
        imad:"assets/media/8f625eb9642cf78fb699185c2b2e15bdc94b132a7fc3098c1ef1a77a56618043.png"
      };
      const src=el=>el.src||el.getAttribute("href");
      const logos=root=>[...root.querySelectorAll("[data-print-logo]")];
      const report=[];
      async function inspect(label,root,id,faces,covers){
        const items=logos(root);
        const headers=items.filter(el=>el.localName==="img");
        const forms=items.filter(el=>el.localName==="image");
        if(headers.length!==faces||forms.length!==covers)throw Error(label+" logo count "+headers.length+"/"+forms.length);
        if(faces&&new Set(headers.map(src)).size!==1)throw Error(label+" copy mismatch");
        if(!covers&&root.querySelector(".archived-form"))throw Error(label+" unexpected form");
        const asset=new Image();asset.src=reviewed[id];await asset.decode();
        for(const logo of [headers[0],forms[0]].filter(Boolean)){
          const html=logo.localName==="img",box=logo.parentElement.style;
          const ratio=html?parseFloat(box.width)/parseFloat(box.height):logo.width.baseVal.value/logo.height.baseVal.value;
          if(html?logo.style.objectFit!=="fill":logo.getAttribute("preserveAspectRatio")!=="none")
            throw Error(label+" transparent margins");
          const image=new Image();image.src=src(logo);await image.decode();
          const w=image.width,h=image.height;
          if(Math.abs(w/h-ratio)>.01)throw Error(label+" wrong aspect ratio");
          const canvas=document.createElement("canvas");canvas.width=w;canvas.height=h;
          const ctx=canvas.getContext("2d",{willReadFrequently:true});
          ctx.drawImage(image,0,0);
          const actual=ctx.getImageData(0,0,w,h).data;
          ctx.fillStyle="white";ctx.fillRect(0,0,w,h);
          const scale=Math.min(w/asset.width,h/asset.height);
          ctx.drawImage(asset,(w-asset.width*scale)/2,(h-asset.height*scale)/2,asset.width*scale,asset.height*scale);
          const expected=ctx.getImageData(0,0,w,h).data;
          let error=0;
          for(let i=0;i<actual.length;i++){
            if(i%4===3&&actual[i]!==255)throw Error(label+" transparent pixel");
            error+=Math.abs(actual[i]-expected[i]);
          }
          if(error/actual.length>2)throw Error(label+" logo shifted or stretched");
          for(const x of [0,w-1])for(const y of [0,h-1])
            if(actual.slice((y*w+x)*4,(y*w+x+1)*4).some(v=>v<250))throw Error(label+" dark corner");
        }
        if(covers&&!root.querySelector('image:not([data-print-logo])[href="'+WebResources.url(d.customerPhoto)+'"]'))
          throw Error(label+" customer image changed");
        report.push(label);
      }
      d.customerPhoto=ContractAssets.logos.imad;
      for(const id of ["bakheet","imad"]){
        d.printCompanyId=id===d.companyId?"":id;
        render();
        const pages=$("pages"),preview=src(logos(pages)[0]);
        let printed;
        window.print=()=>{
          window.dispatchEvent(new Event("beforeprint"));
          printed=pages.cloneNode(true);
          window.dispatchEvent(new Event("afterprint"));
        };
        await prepareDocumentOutput(false);
        await Services.printPending;
        if(src(logos(pages)[0])!==preview||preview!==WebResources.url(reviewed[id]))throw Error("Preview changed");
        if(cfg.companies.find(c=>c.id===id).imageValues.headerLogo!==original[id])throw Error("Saved logo overwritten");
        await inspect(id+" editor",printed,id,2,0);
        const form=ArchiveOutput.formPages({data:clone(d)});
        await WebResources.preparePrintLogos(form);
        await inspect(id+" separate form",form,id,0,1);
        ArchiveOutput.printFile=()=>{};
        await ArchiveOutput.printSheets([{kind:"printed",data:clone(d)}],false);
        await inspect(id+" archive",ArchiveOutput.printFrame.contentDocument,id,2,0);
        await ArchiveOutput.printSheets([{kind:"printed",data:clone(d)}],true);
        await inspect(id+" face only",ArchiveOutput.printFrame.contentDocument,id,2,0);
        await BlankModel.open();
        const dlg=document.querySelector(".blank-model[open]"),get=name=>dlg.querySelector('[name="'+name+'"]');
        if(get("company").value!==id)throw Error("Blank print ignored the current letterhead");
        get("scope").value="book:"+BankTerms.id;
        await get("scope").onchange();
        if(!get("company").disabled||get("company").value!=="bakheet")throw Error("Bank letterhead was not fixed");
        get("scope").value="contract:installment";
        await get("scope").onchange();
        if(get("company").disabled||get("company").value!==id)throw Error("Blank print lost the selected letterhead");
        for(const check of dlg.querySelectorAll(".blank-options input"))check.checked=!!check.closest("label").querySelector('[data-page="1"]');
        let blank;
        const observer=new MutationObserver(()=>{
          const frame=dlg.querySelector("iframe");
          if(frame)frame.contentWindow.print=()=>{blank=frame.contentDocument;};
        });
        observer.observe(dlg,{childList:true});
        await get("print").onclick();
        observer.disconnect();
        await inspect(id+" blank",blank,id,1,0);
        dlg.close();
      }
      return report;
    });
    console.log("PASS",results.join(", "));
    assert.deepEqual(errors,[]);
  }finally{await browser.close();web.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
