// Run against hosted builds using the same dummy draft and template fixtures.
const assert=require("node:assert/strict");
const {chromium}=require("playwright");
const {setTimeout:delay}=require("node:timers/promises");
const serve=require("./server.cjs");
const median=values=>values.slice().sort((a,b)=>a-b)[values.length>>1];
const makeDraft=()=>({
  companyId:"bakheet",recordId:"profile-draft",number:"P-01",numberBranch:"الدورة",contractType:"cash",
  contractDate:"2026-11-29",contractTime:"11:50",manualContractDate:true,manualContractTime:true,total:"18000000",cashReceived:"18000000",
  buyer:"المشتري التجريبي",vin:"DUMMYVIN01",notes:"ملاحظات العقد التجريبي",car:"شانجان",
});
async function sample(browser,directory,verify,pdf){
  const site=await serve(directory,{sampleFaces:true});
  const context=await browser.newContext({serviceWorkers:"block",acceptDownloads:true});
  try{
    let stored=makeDraft(),version=7,deny=false;
    const writes=[],errors=[];
    let releaseWrite, receiveWrite;
    const firstWrite = new Promise(resolve => {receiveWrite=resolve;});
    const firstResponse = new Promise(resolve => {releaseWrite=resolve;});
    const account={userId:"fixture-user",name:"الموظف التجريبي",formsWorkspace:true,documentPages:true,
      companies:[{id:"bakheet",role:"administrator",department:"contracts",branches:[{name:"الدورة",id:"branch"}]}]};
    await context.route("**/functions/v1/contract-access",async route=>{
      const p=route.request().postDataJSON();
      const fixed={login:{access_token:"dummy",refresh_token:"dummy",expires_at:Date.now()/1000+3600,account},
        session:account, layouts:{revision:"0",layouts:{}},layout_revision:"0",
        diagnostic_report:true,agent_directory:[],alerts:[],forms_list:[],form_sellers:[],list:[],number:{number:"P-01"}};
      let data=fixed[p.action];
      if(p.action==="document_page"){
        const rows=p.mode==="entry"?[{type:"draft",record:stored.recordId,company:"bakheet",branch:"الدورة",
          changed:new Date().toISOString(),version,data:stored}]:[];
        data={rows,scope:"fixture",more:false};
      }
      if(p.action==="draft"){
        writes.push(p);
        if(p.data.buyer==="التعديل الأول") {receiveWrite();await firstResponse;}
        await delay(22);
        if(deny||p.version!==version)return route.fulfill({status:409,json:{error:"Version conflict"}});
        stored=p.data;data={version:++version};
      }
      if(data===undefined)throw Error("Unexpected fixture request "+p.action);
      await route.fulfill({json:data}).catch(error=>{if(!/abort|closed|handled|finished/i.test(error.message))throw error;});
    });
    const page=await context.newPage();
    page.setDefaultTimeout(12000);
    page.on("pageerror",e=>errors.push(e.message));
    await page.goto(site.url);
    const login=page.locator("#startupThread form");
    await login.locator('[name=username]').fill("dummy");
    await login.locator('[name=password]').fill("dummy");
    await login.evaluate(el=>el.requestSubmit());
    await page.waitForFunction(()=>typeof App!=="undefined" && typeof Cloud!=="undefined" && typeof DocumentInk!=="undefined");
    await page.evaluate(()=>{
      window.editorProfile={};
      const track=(owner,key,name,asynchronous=false)=>{
        const original=owner[key];
        owner[key]=function(...args){
          const start=performance.now(),entry=window.editorProfile[name]??={count:0,ms:0};
          entry.count++;
          try{const result=original.apply(this,args);
            if(asynchronous)return Promise.resolve(result).finally(()=>{entry.ms+=performance.now()-start;});
            return result;
          }finally{if(!asynchronous)entry.ms+=performance.now()-start;}
        };
      };
      track(App,"init","initialize",true);
      track(window,"normalizeData","normalize");
      track(window,"buildInputs","build");
      track(App,"render","render");
      track(App,"documentPages","pages");
      track(DocumentInk,"raster","ink");
      track(ContractPaper,"commit","commit");
      track(window,"saveDraft","schedule");
      track(window,"putDB","localWrites");
      const write=Cloud.write;
      Cloud.write=function(action,data,...rest){
        return write.call(this,action,data,...rest).then(result=>{
          if(action==="draft")window.editorAck={buyer:data.buyer,ms:performance.now()};return result;
        });
      };
    });
    await page.waitForFunction(()=>typeof startReady!=="undefined"&&startReady&&SalesForms.listing);
    const initial=await page.evaluate(()=>editorProfile.initialize);
    const open=await page.evaluate(async()=>{
      await SalesForms.leave(false);
      const entry=await Cloud.getDocument("profile-draft","draft");
      window.editorProfile={};
      window.editorOpenedAt=performance.now();
      await Services.openEntry(entry);
      return {ms:performance.now()-editorOpenedAt,profile:editorProfile};
    });
    const fullOpen=await page.evaluate(async()=>{
      while(DocumentInk.batch)await Activity.afterPaint();
      return {ms:performance.now()-editorOpenedAt,profile:editorProfile};
    });
    // Allow a scheduled save from opening the draft to surface.
    await delay(720);
    const writesOnOpen=writes.length;
    const field=page.locator('#contractPaper [data-key="buyer"]');
    await field.focus();
    const typed=await field.evaluate(async input=>{
      const samples=[];
      for(const key of "اختبار"){
        const start=performance.now();
        input.value+=key;input.dispatchEvent(new InputEvent("input",{bubbles:true,data:key,inputType:"insertText"}));
        await new Promise(requestAnimationFrame);samples.push(performance.now()-start);
      }
      return samples;
    });
    const edit=await field.evaluate(async input=>{
      window.editorProfile={};
      const start=performance.now();
      window.commitStarted=start;
      input.value="المشتري بعد التعديل";
      input.dispatchEvent(new Event("change",{bubbles:true}));
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
      return {ms:performance.now()-start,profile:editorProfile};
    });
    await page.waitForFunction(()=>window.editorAck?.buyer==="المشتري بعد التعديل");
    const saveAck=await page.evaluate(()=>editorAck.ms-commitStarted);
    const burstFrom=writes.length;
    const burst=await page.evaluate(async()=>{
      window.editorProfile={};
      const start=performance.now();
      for(const text of ["تعديل ١","تعديل ٢","آخر نص عربي"]){
        const field=document.querySelector('#contractPaper [data-key="buyer"]');
        field.value=text;field.dispatchEvent(new Event("change",{bubbles:true}));
      }
      await new Promise(requestAnimationFrame);await new Promise(requestAnimationFrame);
      return {ms:performance.now()-start,profile:editorProfile};
    });
    await page.waitForFunction(()=>window.editorAck?.buyer==="آخر نص عربي");
    const burstWrites=writes.length-burstFrom;
    assert.equal(stored.buyer,"آخر نص عربي");
    if(verify){
      assert.equal(writesOnOpen,0);
      assert.equal(burstWrites,1);
      assert.equal(burst.profile.render?.count,1);
      assert.equal(burst.profile.schedule?.count,1);
      assert.equal(await page.evaluate(()=>document.querySelector("#pages").textContent.includes("آخر نص عربي")),true);

      const queued = page.evaluate(()=>{
        const field=document.querySelector('#contractPaper [data-key="buyer"]');
        field.value="التعديل الأول";field.dispatchEvent(new Event("change",{bubbles:true}));
        return Services.flush();
      });
      await Promise.race([firstWrite,delay(5000).then(()=>{throw Error("First save did not reach the server");})]);
      await page.evaluate(()=>{
        const field=document.querySelector('#contractPaper [data-key="buyer"]');
        field.value="التعديل الثاني";field.dispatchEvent(new Event("change",{bubbles:true}));
        window.finishedSecondSave=Services.flush();
      });
      releaseWrite();await queued;
      await page.evaluate(()=>window.finishedSecondSave);
      assert.equal(stored.buyer,"التعديل الثاني");
      assert.deepEqual(writes.slice(-2).map(({version})=>version),[version-2,version-1]);

      await field.fill("تعديل قبل الانتقال");
      await page.evaluate(()=>SalesForms.open("drafts"));
      assert.equal(stored.buyer,"تعديل قبل الانتقال");
      const beforeReopen=writes.length;
      await page.evaluate(async()=>{
        await SalesForms.leave(false);
        await Services.openEntry(await Cloud.getDocument("profile-draft","draft"));
      });
      await page.evaluate(()=>Services.flush());
      assert.equal(writes.length,beforeReopen);

      deny=true;
      const count=writes.length;
      await page.evaluate(async()=>{
        const field=document.querySelector('#contractPaper [data-key="buyer"]');
        field.value="محفوظ محلياً فقط";field.dispatchEvent(new Event("change",{bubbles:true}));
        const status=await Services.flush().catch(error=>error.status);if(status!==409)throw Error("Expected conflict");
      });
      assert.equal(writes.length,count+1);
      const downloadReady=page.waitForEvent("download");
      await page.evaluate(()=>ContractFiles.save());
      const download=await downloadReady;
      const result=JSON.parse(require("node:fs").readFileSync(await download.path(),"utf8"));
      assert.equal(result.data.buyer,"محفوظ محلياً فقط");
      assert.equal((await page.evaluate(()=>getDB("draft"))).buyer,"محفوظ محلياً فقط");
      assert.equal(stored.buyer,"تعديل قبل الانتقال");
      await delay(550);
      assert.equal(writes.length,count+1);
      assert.deepEqual(errors,[]);
    }
    if(pdf){
      const printBuyer="آخر اسم قبل الطباعة";
      await page.evaluate(buyer=>{
        const previous=d.buyer;
        d.pages=[1];d.skipTransferLetter=true;d.buyer=buyer;render({persist:false});
        for(const el of DocumentQR.selected())d.verificationCodes[el.dataset.qrPage]={
          id:"9c11c594-b460-4e57-8674-31b04dd28567",signature:el.dataset.qrPayload,
        };
        d.buyer=previous;render({persist:false});
        BranchNumbers.printing=BranchNumbers.signature(d);
        window.addEventListener("beforeprint",()=>{
          window.editorPrint={buyer:d.buyer,face:document.querySelector('#pages [data-page="1"]')?.textContent,
            blocked:document.body.classList.contains("number-print-blocked")};
        },{once:true});
      },printBuyer);
      await field.fill(printBuyer);
      if(process.argv.includes("--commit-before-print"))await field.evaluate(input=>input.blur());
      const bytes=await page.pdf({path:pdf,preferCSSPageSize:true,printBackground:true});
      const printed=await page.evaluate(()=>window.editorPrint);
      assert.equal(printed.buyer,printBuyer);
      assert.ok(printed.face.includes(printed.buyer));
      assert.equal(printed.blocked,false);
      const output=await page.evaluate(async binary=>{
        const reader=await ArchiveOutput.reader(),doc=await reader.getDocument({data:Uint8Array.from(binary),isEvalSupported:false}).promise;
        try{
          const pages=[];
          for(let i=1;i<=doc.numPages;i++){
            const paper=await doc.getPage(i),viewport=paper.getViewport({scale:1});
            const canvas=document.createElement("canvas");canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
            const ctx=canvas.getContext("2d");await paper.render({canvasContext:ctx,viewport}).promise;
            const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;
            const hash=await crypto.subtle.digest("SHA-256",pixels);
            pages.push({width:viewport.width,height:viewport.height,hash:Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,"0")).join("")});
          }
          return pages;
        }finally{await doc.destroy();}
      },Array.from(bytes));
      assert.ok(output.length>=2,"the cash contract prints two copies of the face");
      assert.ok(output.every(({width,height})=>Math.abs(width-595.28)<2 && Math.abs(height-841.89)<2));
      console.log(JSON.stringify({pdf:output}));
    }
    return {initial,open,fullOpen,edit,burst,typing:median(typed),saveAck,writesOnOpen,burstWrites};
  }finally{await context.close();site.close();}
}
(async()=>{
  const [directory]=process.argv.slice(2);
  const pdf=process.argv.find(arg=>arg.startsWith("--pdf="))?.slice(6);
  const baseline=process.argv.find(arg=>arg.startsWith("--compare="))?.slice(10);
  assert.ok(directory,"Provide the hosted build directory");
  assert.ok(!pdf||!baseline,"Run PDF output independently from timing comparisons");
  const browser=await chromium.launch({channel:"msedge"});
  try{
    const builds=baseline?[baseline,directory]:[directory], samples=new Map(builds.map(dir=>[dir,[]]));
    for(let n=0;n<(pdf?1:5);n++){
      const order=n%2===0?builds:builds.slice().reverse();
      for(const dir of order)samples.get(dir).push(await sample(browser,dir,dir===directory&&process.argv.includes("--verify")&&n===0,pdf));
    }
    console.log(JSON.stringify(baseline
      ? {baseline:summarize(samples.get(baseline)),candidate:summarize(samples.get(directory))}
      : summarize(samples.get(directory))));
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});

function summarize(samples){
    const metrics={};
    for(const key of ["typing","saveAck","writesOnOpen","burstWrites"])
      metrics[key]=median(samples.map(s=>s[key]));
    metrics.initialization=median(samples.map(s=>s.initial?.ms||0));
    for(const key of ["open","fullOpen","edit","burst"]){
      metrics[key]={ms:median(samples.map(s=>s[key].ms)),profile:{}};
      for(const operation of Object.keys(samples[0][key].profile)){
        metrics[key].profile[operation]=Object.fromEntries(["count","ms"].map(stat=>
          [stat,median(samples.map(s=>s[key].profile[operation]?.[stat]||0))]));
      }
    }
    return metrics;
}
