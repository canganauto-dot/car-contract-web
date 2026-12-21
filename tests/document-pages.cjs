// Builds supplied in arguments. Pass the Phase 2 build first and Phase 3 second.
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const { setTimeout: delay } = require("node:timers/promises");
const path = require("node:path");
const serve = require("./server.cjs");

const sizes = [40, 400, 1200];
// --compare-paged uses identical API capabilities for both release builds.
const comparePaged=process.argv.includes("--compare-paged");
const runs = comparePaged ? 5 : 3;
const buyer = i => "عميل تجريبي " + i;
const recordId = i => "arch-" + String(i).padStart(5,"0");

function dataSet(size){
  const today=new Date(Date.now()+3*3600000);
  // Keep the large fixtures in one Baghdad month, even when the suite runs at midnight on the 1st.
  const now=Date.UTC(today.getUTCFullYear(),today.getUTCMonth(),2,12);
  const rows = Array.from({length:size},(_,i)=>{
    const record=recordId(i), changed=new Date(now-i*1000).toISOString();
    const data={recordId:record,companyId:"bakheet",numberBranch:"الدورة",number:String(i+1),
      buyer:buyer(i),vin:"DUMMY"+i,contractType:"cash",total:"15000000",deposit:"12000000",
      contractDate:changed.slice(0,10)};
    const full={...data,notes:"dummy database snapshot ".repeat(540)};
    const row={record,type:"printed",company:"bakheet",branch:"الدورة",changed,version:2,revision:"revision-"+i,
      signed:i%2===0,seller:"موظف تجريبي",data,full};
    return row;
  });
  const draft={...rows[0],record:"private-draft",type:"draft",revision:null,signed:false};
  draft.data={...draft.data,recordId:"private-draft",buyer:"مسودة عقد تجريبية",number:"90"};
  draft.full={...draft.data,notes:"private full draft"};
  const form={...draft,record:"sales-draft",type:"form",data:{...draft.data,buyer:"مسودة استمارة تجريبية",number:"80"}};
  const picker=[draft,...Array.from({length:25},(_,i)=>{
    const record="older-draft-"+i;
    return {...draft,record,data:{...draft.data,recordId:record,buyer:"مسودة "+i,number:String(100+i)},
      changed:new Date(now-(i+1)*1000).toISOString()};
  }),{...form,changed:new Date(now-30000).toISOString()}];
  return {rows,draft,picker};
}
const median = samples => samples.toSorted((a,b)=>a-b)[Math.floor(samples.length/2)];

async function run(browser, directory, paged, size, verify){
  const server=await serve(path.resolve(directory));
  const context=await browser.newContext({serviceWorkers:"block"});
  try{
    const {rows,draft,picker}=dataSet(size), profile={formsWorkspace:true,documentPages:paged,name:"اختبار",userId:"staff",
      companies:[{id:"bakheet",name:"شركة تجريبية",role:"administrator",department:"contracts",branches:[{id:"branch",name:"الدورة"}]}]};
    const monthStart=Date.parse(rows[0].changed.slice(0,7)+"-01T00:00:00+03:00");
    const edges=[-86400001,-86400000,-1].map((offset,i)=>({...rows[0],record:"edge"+i,changed:new Date(monthStart+offset).toISOString(),
      data:{...rows[0].data,buyer:"حد الفترة "+i}}));
    const ownership=rows.slice(0,27).map((r,i)=>({id:"qr-"+i,company:r.company,record:r.record,branch:r.branch,
      issued_at:r.changed,revision:1,approved:i%2===0,fields:[{key:"buyer",value:"نقل تجريبي "+i}]}));
    const removed=Array.from({length:112},(_,i)=>({id:"trash-"+i,kind:"draft",caption:"مسودة "+i,removed_at:rows[i%rows.length].changed,company:"bakheet"}));
    const trace=[], ownershipRequests=[];
    let scope="authorized", rejectMore=false, deferMore, deferFirstDetail;
    await context.route("**/functions/v1/contract-access",async route=>{
      const p=route.request().postDataJSON();
      let data;
      if(p.action==="login")data={access_token:"dummy",refresh_token:"dummy",expires_at:Date.now()/1000+3600,account:profile};
      else if(p.action==="layouts")data={revision:"0",layouts:{}};
      else if(p.action==="layout_revision")data="0";
      else if(["agent_directory","alerts","forms_list","form_sellers"].includes(p.action))data=[];
      else if(p.action==="trash_list"){
        const offset=p.cursor?removed.findIndex(r=>r.id===p.cursor)+1:0;data=removed.slice(offset,offset+100);
      }
      else if(p.action==="ownership_list"){
        const offset=p.cursor?ownership.findIndex(r=>r.id===p.cursor)+1:0;
        data=ownership.slice(offset,offset+25);
        ownershipRequests.push(p);
      }
      else if(p.action==="read")data={config:{},history:[]};
      else if(p.action==="list"){
        const offset=p.after?rows.findIndex(r=>r.record===p.after)+1:0;
        data=rows.slice(offset,offset+16).map(r=>({record:r.record,version:r.version,revision:r.revision,changed:r.changed,
          issuedAt:r.changed,printed:r.full,signed:r.signed,seller:r.seller}));
      }else if(p.action==="document_page"){
        let set=p.mode==="entry"?[...rows,draft].filter(r=>r.record===p.record&&(!p.kind||r.type===p.kind)):
          p.mode==="archive"?[...rows,...edges.toReversed()]:p.mode==="links"?rows.filter(r=>p.records.includes(r.record)):p.mode==="picker"?picker:[draft];
        if(p.from)set=set.filter(r=>Date.parse(r.changed)>=Date.parse(p.from));
        if(p.until)set=set.filter(r=>Date.parse(r.changed)<Date.parse(p.until));
        const offset=p.cursor?set.findIndex(r=>r.record===p.cursor)+1:0;
        if(rejectMore&&p.cursor)scope="reduced";
        if(p.scope&&p.scope!==scope)data={scopeChanged:true};
        else data={scope,more:offset+(p.size||25)<set.length,
          rows:set.slice(offset,offset+(p.size||25)).map(({full,...r})=>p.mode==="entry"?{...r,data:full}:r)};
        if(p.mode==="archive"&&p.cursor&&deferMore){
          const pending=deferMore;deferMore=null;await pending;
        }
        if(p.mode==="entry"&&p.record===recordId(0)&&deferFirstDetail){
          const pending=deferFirstDetail;deferFirstDetail=null;await pending;
        }
      }else throw Error("Unsupported test operation "+p.action);
      const body=JSON.stringify(data);
      if(p.action==="list"||p.action==="document_page"){
        trace.push({p,bytes:Buffer.byteLength(body),at:performance.now()});
        await delay(16);
      }
      await route.fulfill({contentType:"application/json",body}).catch(error=>{
        if(!/abort|handled|closed|finished/i.test(error.message))throw error;
      });
    });
    const page=await context.newPage();
    page.setDefaultTimeout(10000);
    await page.goto(server.url);
    const auth=page.locator('#startupThread form');
    await auth.locator('[name=username]').fill("dummy");
    await auth.locator('[name=password]').fill("dummy");
    await auth.evaluate(form=>form.requestSubmit());
    await page.waitForFunction(()=>typeof SalesForms!=="undefined");
    await page.evaluate(()=>{
      const register=SalesForms.register;
      window.registerMs=0;
      SalesForms.register=function(...args){
        const start=performance.now();
        try{return register.apply(this,args);}
        finally{window.registerMs+=performance.now()-start;}
      };
    });

    const register=page.locator("#salesWorkspace");
    await register.getByRole("button",{name:buyer(0),exact:true}).waitFor();
    await page.waitForFunction(()=>SalesForms.listing===true);
    const metrics={ms:Math.round(performance.now()-trace[0].at),requests:trace.length,
      bytes:trace.reduce((n,item)=>n+item.bytes,0),render:await page.evaluate(()=>window.registerMs)};
    if(size===1200){
      const start=performance.now(), index=trace.length;
      await register.getByRole("searchbox",{name:"\u0628\u062d\u062b",exact:true}).fill("DUMMY"+(size-1));
      await register.getByRole("button",{name:buyer(size-1),exact:true}).waitFor();
      metrics.searchMs=Math.round(performance.now()-start);
      metrics.searchRequests=trace.length-index;
      metrics.searchBytes=trace.slice(index).reduce((sum,row)=>sum+row.bytes,0);
    }
    if(verify&&paged){
      const bar=page.locator("#workspaceHeader"),scope=bar.getByRole("navigation",{name:"مساحة العمل"});
      await scope.getByRole("button",{name:"الأرشيف",exact:true}).click();
      const archive=scope.locator(".shell-dropdown:popover-open");
      assert.deepEqual(await archive.getByRole("button").allTextContents(),["عقود","نقل ملكية","كتب","الوكالات"]);
      assert.equal(await archive.getByRole("button",{name:"عقود",exact:true}).getAttribute("aria-current"),"true");
      await page.keyboard.press("Escape");
      assert.deepEqual(await scope.locator(":scope > button").allTextContents(),["الأرشيف","الفورمات"]);
      assert.deepEqual(await bar.locator(".shell-commands .shell-create").allTextContents(),["+ عقد","+ فورمة","+ كتاب"]);
      const addBook=bar.getByRole("button",{name:"+ كتاب",exact:true});
      await addBook.click();
      await addBook.click();
      assert.equal(await bar.locator(".shell-dropdown:popover-open").count(),0);
      await addBook.focus();await page.keyboard.press("ArrowDown");
      const searchBooks=bar.getByRole("searchbox",{name:"بحث في الخيارات"});
      await searchBooks.waitFor();
      assert(await searchBooks.evaluate(el=>el===document.activeElement));
      await searchBooks.fill("تـخويلقياده");
      const matches=bar.locator(".shell-dropdown:popover-open").getByRole("button");
      assert.deepEqual(await matches.allTextContents(),["تخويل قيادة"]);
      await page.keyboard.press("ArrowDown");
      assert(await matches.evaluate(el=>el===document.activeElement));
      await page.keyboard.press("Escape");
      assert(await addBook.evaluate(el=>el===document.activeElement));
      await page.keyboard.press("/");
      assert(await register.getByRole("searchbox",{name:"بحث",exact:true}).evaluate(el=>el===document.activeElement));
      await page.keyboard.press("Tab");
      const desktop=page.viewportSize();
      const initialScale=await page.evaluate(()=>UIPreferences.value.scale);
      await page.emulateMedia({reducedMotion:"reduce"});
      const filters=register.locator(".register-filter-toggle");
      await filters.click();
      for(const [width,scale] of [[320,100],[365,100],[390,100],[440,100],[540,100],[768,100],[851,100],[1061,100],[1280,100],[390,130],[320,130],[1280,80]]){
        await page.setViewportSize({width,height:800});
        await page.evaluate(s=>UIPreferences.set("scale",s),scale);
        const faults=await bar.evaluate(b=>{
          const panel=b.getBoundingClientRect(),tabs=b.querySelector(".workspace-navigation").getBoundingClientRect();
          const tools=b.querySelector(".shell-utilities").getBoundingClientRect();
          const issues=tabs.right<=tools.right?["navigation is not on the right"]:[];
          const controls=[...b.querySelectorAll("button,select,summary")].filter(el=>el.checkVisibility()&&el.offsetWidth);
          for(const [index,button] of controls.entries()){
            const r=button.getBoundingClientRect(),name=button.ariaLabel||button.textContent.trim();
            if(r.left<panel.left-1||r.right>panel.right+1)issues.push("outside: "+name);
            for(const other of controls.slice(index+1)){
              const s=other.getBoundingClientRect();
              if(r.right>s.left+1&&s.right>r.left+1&&r.bottom>s.top+1&&s.bottom>r.top+1)
                issues.push(name+" overlaps "+(other.ariaLabel||other.textContent.trim()));
            }
          }
          return issues;
        });
        if(width===390&&scale===100)assert((await bar.boundingBox()).height<=100,"two compact rows on phones");
        assert.deepEqual(faults,[],"header at "+width+"px, "+scale+"%: "+faults.join(", "));
        const filterIssues=await register.locator(".forms-register").evaluate(panel=>{
          const size=getComputedStyle(panel.querySelector(".register-search input")).fontSize;
          const controls=panel.querySelectorAll(".filter-period-select span,.register-filters :is(input,select,button,fieldset label span)");
          return [...controls].filter(el=>!el.closest("[hidden]")&&el.checkVisibility()&&(getComputedStyle(el).fontSize!==size||el.scrollWidth>el.clientWidth+1||!el.clientHeight))
            .map(el=>el.ariaLabel||el.closest("label")?.firstChild.textContent||el.textContent);
        });
        assert.deepEqual(filterIssues,[],"filter typography at "+width+"px, "+scale+"%: "+filterIssues.join(", "));
      }
      await filters.click();
      await page.evaluate(s=>UIPreferences.set("scale",s),initialScale);
      await page.emulateMedia({reducedMotion:"no-preference"});
      await page.setViewportSize(desktop);
      // Only fetch the first batch until the user requests more or selects a whole month.
      assert.equal(trace.length,1);assert.equal(trace[0].p.size,25);
      assert.equal(await register.locator("tbody tr").count(),25);
      await register.getByRole("button",{name:"إظهار المزيد",exact:true}).click();
      await register.getByRole("button",{name:buyer(49),exact:true}).waitFor();
      assert.equal(await register.locator("tbody tr").count(),50);
      const selectAll=register.getByRole("checkbox",{name:"تحديد جميع نتائج الأرشيف",exact:true});
      await selectAll.check();
      assert.equal(await register.locator("tbody .register-index input:checked").count(),50);
      await selectAll.uncheck();
      assert.equal(await register.locator("tbody .register-index input:checked").count(),0);
      assert.ok(trace.at(-1).p.cursor);assert.equal(trace.at(-1).p.size,25);
      const rangeChoice=register.getByLabel("تاريخ السجل");
      await rangeChoice.selectOption("current");
      await register.getByRole("button",{name:buyer(size-1),exact:true}).waitFor();
      await rangeChoice.selectOption("recent");
      await page.waitForFunction(()=>document.querySelectorAll("#salesWorkspace .forms-lists tbody tr").length===25);
      assert.equal(trace[0].p.mode,"archive");
      const dateOrder=register.locator("thead .date-order");
      const firstBuyer=register.locator("tbody tr").first().locator(".forms-name");
      await dateOrder.click();
      await register.locator("th[aria-sort=ascending]").waitFor();
      assert.equal(await firstBuyer.textContent(),buyer(size-1));
      assert.equal(await register.locator("tbody tr").count(),25);
      await register.getByRole("button",{name:"إظهار المزيد",exact:true}).click();
      assert.equal(await register.locator("tbody tr").last().locator(".forms-name").textContent(),buyer(size-50));
      await page.setViewportSize({width:390,height:844});
      await register.locator(".compact-order").click();
      assert.equal(await firstBuyer.textContent(),buyer(0));
      await register.locator(".compact-order").click();
      assert.equal(await firstBuyer.textContent(),buyer(size-1));
      await page.setViewportSize(desktop);
      await page.getByRole("button",{name:"تحديث",exact:true}).click();
      await register.locator("th[aria-sort=descending]").waitFor();
      assert.equal(await firstBuyer.textContent(),buyer(0));
      console.log("PASS date sort includes all pages, phone order toggle and refresh to newest first");
      const search=register.getByRole("searchbox",{name:"بحث",exact:true});
      await search.fill("DUMMY");await page.waitForFunction(n=>document.querySelectorAll("#salesWorkspace .forms-lists tbody tr").length===n,size);
      assert.equal(await register.getByRole("button",{name:"إظهار المزيد"}).count(),0);
      await search.fill("DUMMY"+(size-1));
      const late=register.getByRole("button",{name:buyer(size-1),exact:true});
      await late.waitFor();
      assert.ok(trace.some(t=>t.p.cursor));
      await page.evaluate(()=>{ArchiveOutput.view=entry=>{window.openedDetails=entry;};});
      await late.click();
      await page.waitForFunction(()=>window.openedDetails?.data.notes?.includes("snapshot"));
      assert.equal(trace.at(-1).p.mode,"entry");

      await search.fill("");
      let releaseDetail;
      deferFirstDetail=new Promise(resolve=>{releaseDetail=resolve;});
      const firstDetail=page.waitForRequest(req=>req.postDataJSON()?.record===recordId(0)&&req.postDataJSON()?.mode==="entry");
      await register.getByRole("button",{name:buyer(0),exact:true}).click();
      await firstDetail;
      await register.getByRole("button",{name:buyer(1),exact:true}).click();
      await page.waitForFunction(id=>window.openedDetails?.data.recordId===id,recordId(1));
      releaseDetail();
      await page.waitForFunction(()=>!Activity.foreground.has("archive-detail"));
      assert.equal(await page.evaluate(()=>window.openedDetails.data.recordId),recordId(1));
      assert(await page.locator("#taskProgress").isHidden());
      const selection=register.getByLabel("تاريخ السجل"),previous=new Date(monthStart-1+3*3600000).toISOString().slice(0,10);
      await selection.selectOption("previous");
      await register.getByRole("button",{name:"حد الفترة 0",exact:true}).waitFor();
      assert.equal(await register.locator("tbody tr").count(),3);
      const beforeDates=trace.length;
      await selection.selectOption("range");
      assert(await selection.isHidden(),"date shortcuts replace the compact picker when expanded");
      const start=register.getByRole("group",{name:"من تاريخ",exact:true});
      const end=register.getByRole("group",{name:"إلى تاريخ",exact:true});
      const fillDate=(group,iso)=>group.getByPlaceholder("dd").fill(iso.split("-").reverse().join("/"));
      const values=group=>group.locator("[data-date-part]").evaluateAll(parts=>parts.map(input=>input.value));
      const rangeForm=register.locator("#registerDateRange");
      const baghdadToday=await page.evaluate(()=>today().split("-").reverse());
      assert.deepEqual(await values(start),baghdadToday);
      assert.deepEqual(await values(end),baghdadToday);
      assert.equal(await register.locator("#registerMonth,[data-period=custom],option[value=custom]").count(),0);
      await register.getByRole("button",{name:"مسح من تاريخ"}).click();
      await start.getByPlaceholder("dd").pressSequentially("٣١٠١٢٠٢٨");
      await start.getByRole("button",{name:"من تاريخ · زيادة الشهر"}).click();
      assert.deepEqual(await values(start),["29","02","2028"]);
      await start.getByPlaceholder("dd").press("ArrowUp");
      assert.deepEqual(await values(start),["01","03","2028"]);
      await start.getByRole("button",{name:"من تاريخ · إنقاص اليوم"}).click();
      assert.deepEqual(await values(start),["29","02","2028"]);
      await fillDate(end,"2028-02-30");
      assert.equal(await rangeForm.evaluate(f=>f.checkValidity()),false);
      await end.getByPlaceholder("dd").fill("2028-02-28");
      assert.deepEqual(await values(end),["28","02","2028"]);
      assert.equal(await rangeForm.evaluate(f=>f.checkValidity()),false);
      await register.getByRole("button",{name:"مسح إلى تاريخ"}).click();
      assert.deepEqual(await values(end),["","",""]);
      assert.equal(await rangeForm.evaluate(f=>f.checkValidity()),true);
      await fillDate(start,previous);
      await fillDate(end,rows[0].changed.slice(0,10));
      assert.equal(trace.length,beforeDates,"editing a custom range must not refetch");
      const apply=register.getByRole("button",{name:"تطبيق الفترة"});
      assert(await apply.evaluate(b=>b.parentElement.lastElementChild===b&&b.form?.id==="registerDateRange"));
      await apply.click();
      await register.getByRole("button",{name:buyer(size-1),exact:true}).waitFor();
      assert.equal(await register.locator("tbody tr").count(),size+2);
      assert.equal(trace.slice(beforeDates).filter(t=>!t.p.cursor).length,1,"confirm once, then paginate");
      assert(await rangeForm.isHidden());
      assert.equal(await register.getByRole("button",{name:"حد الفترة 0",exact:true}).count(),0);
      let release;
      deferMore=new Promise(resolve=>{release=resolve;});
      const requested=page.waitForRequest(req=>req.method()==="POST"&&req.postDataJSON()?.cursor);
      await register.locator('[data-period="current"]').click();
      await requested;
      await register.getByRole("button",{name:buyer(0),exact:true}).waitFor();
      assert(await register.getByLabel("تحديد جميع نتائج الأرشيف").isDisabled());
      await page.evaluate(()=>SalesForms.registerView.update(SalesForms.displayedRows));
      assert(await register.getByLabel("تحديد جميع نتائج الأرشيف").isDisabled());
      assert.equal(await register.getByRole("button",{name:buyer(size-1),exact:true}).count(),0);
      await page.evaluate(()=>SalesForms.open("drafts"));
      await register.getByRole("button",{name:"مسودة عقد تجريبية",exact:true}).waitFor();
      release();
      assert.equal(await register.getByRole("button",{name:buyer(25),exact:true}).count(),0);

      await page.evaluate(()=>Workbench.chooseDraft());
      const picker=page.locator(".draft-picker");
      await picker.getByText("مسودة عقد تجريبية",{exact:true}).waitFor();
      assert.equal(await picker.locator("tbody tr").count(),27);
      await picker.getByLabel("ترتيب المسودات").selectOption("number");
      await picker.getByText("مسودة استمارة تجريبية",{exact:true}).waitFor();
      assert.equal(await picker.locator("tbody tr").first().locator("td").nth(1).innerText(),"80");
      await picker.getByRole("button",{name:"إلغاء"}).click();

      rejectMore=true;
      await page.evaluate(()=>SalesForms.open("archive"));
      await register.getByText("تغيّرت صلاحيات السجل.",{exact:false}).waitFor();
      assert.equal(await register.locator("tbody tr").count(),0);
      rejectMore=false;
      await register.getByRole("button",{name:"إعادة المحاولة",exact:true}).click();
      await register.getByRole("button",{name:buyer(0),exact:true}).waitFor();

      await page.evaluate(()=>WorkspaceShell.trash());
      const trash=page.getByRole("dialog",{name:"المحذوفات"});
      assert.equal(await trash.locator(".recycle-item").count(),112);
      await trash.locator(".date-order").click();
      assert.equal(await trash.locator(".recycle-item strong").first().textContent(),"مسودة 111");
      const trashPeriod=trash.getByLabel("تاريخ السجل");
      await trashPeriod.selectOption("range");
      const trashStart=trash.getByRole("group",{name:"من تاريخ",exact:true,includeHidden:true});
      await fillDate(trashStart,"2028-02-29");
      await trashPeriod.selectOption("previous");
      assert.deepEqual(await values(trashStart),["","",""]);
      assert.equal(await trash.locator(".recycle-item").count(),0);
      await trash.getByLabel("تاريخ السجل").selectOption("current");
      assert.equal(await trash.locator(".recycle-item").count(),112);
      await trash.getByRole("button",{name:"إغلاق"}).click();
      const mark=trace.length;
      await serve.collection(register,"نقل ملكية");
      // The first 25 rows can render before the rest of this month's records arrive.
      await register.getByRole("button",{name:"نقل تجريبي 26",exact:true}).waitFor();
      assert.equal(await register.locator("tbody tr").count(),27);
      assert.equal(ownershipRequests.length,2);
      assert.deepEqual(trace.slice(mark).map(t=>t.p.mode),["links","links"]);
      if(await filters.getAttribute("aria-expanded")==="false")await filters.click();
      const approval=register.getByRole("group",{name:"الاعتماد",exact:true});
      const approved=approval.getByRole("radio",{name:"معتمد",exact:true});
      const chips=register.locator(".filter-tags button");
      await approved.check();
      assert.equal(await register.locator("tbody tr").count(),14);
      await approved.press("ArrowDown");
      assert.equal(await register.locator("tbody tr").count(),13);
      assert.equal(ownershipRequests.length,2,"a status change filters the loaded records");
      await page.keyboard.press("Escape");
      assert(await filters.evaluate(el=>document.activeElement===el));
      assert(await register.locator(".register-filters").isHidden());
      await chips.filter({hasText:"غير معتمد"}).click();
      assert.equal(await register.locator("tbody tr").count(),27);
      await filters.click();
      await register.locator('[data-period="range"]').click();
      await fillDate(start,"2028-02-29");await page.keyboard.press("Escape");
      assert(await rangeForm.isHidden());
      assert.equal(ownershipRequests.length,2,"cancel discards pending dates");
      await register.locator('[data-period="week"]').click();
      await register.locator('[data-period="week"][aria-pressed="true"]').waitFor();
      const bounds=await page.evaluate(()=>SalesForms.registerDates(SalesForms.filterState("archive")));
      assert.equal(Date.parse(bounds.until)-Date.parse(bounds.from),7*86400000);
      assert(bounds.from.endsWith("T00:00:00+03:00"));
      const clearAll=register.getByRole("button",{name:"مسح الكل",exact:true});
      assert(await clearAll.evaluate(b=>b.previousElementSibling?.dataset.period==="range"&&b.offsetHeight>=48));
      await clearAll.click();
      await clearAll.waitFor({state:"hidden"});
      await register.locator('[data-period="recent"][aria-pressed="true"]').waitFor();
      assert.equal(await chips.count(),0);
      assert.equal(await register.locator("tbody tr").count(),25);
      console.log("PASS immediate approval filtering, keyboard navigation, remove, cancel, Baghdad week and clear all");
      const exports=await page.evaluate(async()=>{
        const library=await Cloud.archive(undefined,false);
        return [library.entries.length,library.entries.every(r=>r.data.notes.includes("snapshot"))];
      });
      assert.deepEqual(exports,[size,true]);
      const fired=await page.evaluate(()=>{
        let calls=0;
        Cloud.watchRefresh("fixture",()=>calls++);
        Cloud.refreshJobs.get("fixture").due=0;
        window.dispatchEvent(new Event("focus"));
        document.dispatchEvent(new Event("visibilitychange"));
        window.dispatchEvent(new Event("focus"));
        return calls;
      });
      assert.equal(fired,1);
      console.log("PASS whole-month registers, inclusive cross-month range, search, full detail and export, next-page cancellation, mixed draft sort, ownership paging, scope reset, and coalesced refresh events");
    }
    return metrics;
  }finally{await context.close();server.close();}
}
(async()=>{
  const browser=await chromium.launch({channel:process.env.TEST_BROWSER_CHANNEL||"msedge"});
  try{
    const [before,after]=process.argv.slice(2);
    if(before&&!after){await run(browser,before,true,140,true);return;}
    assert.ok(before&&after,"Provide the hosted build path, or a baseline and candidate for benchmarks");
    for(const size of sizes){
      const samples={before:[],after:[]};
      for(let runIndex=0;runIndex<runs;runIndex++){
        for(const label of runIndex%2?["after","before"]:["before","after"]){
          const candidate=label==="after";
          samples[label].push(await run(browser,candidate?after:before,comparePaged||candidate,size,candidate&&size===400&&runIndex===0));
        }
      }
      const summary=Object.fromEntries(Object.entries(samples).map(([label,list])=>[label,
        Object.fromEntries(Object.keys(list[0]).map(key=>[key,Math.round(median(list.map(m=>m[key]))*10)/10]))]));
      console.log(JSON.stringify({size,...summary}));
    }
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
