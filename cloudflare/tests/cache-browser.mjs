// Run against a local hosted build only. browser-session intercepts all HTTP.
import test from "node:test";
import assert from "node:assert/strict";
import {seed} from "./cache-fixture.mjs";
import {signIn} from "./browser-session.mjs";

const lists=calls=>calls.filter(k=>["forms_list","ownership_list","agency_list","document_page"].includes(k));
const bankChange=db=>db.exec("INSERT INTO cf_bank_updates(contract_id,request,actor,author,stamp,status,note) VALUES('id406','edit','demo','Test',CURRENT_TIMESTAMP,'ملغاة','')");
const home=page=>page.evaluate(()=>SalesForms.open("home"));
const readyHome=page=>page.waitForFunction(()=>typeof BakheetDesk!=="undefined"&&BakheetDesk.dashboard?.banks?.length===40&&SalesForms.listing);
const storeCount=()=>new Promise((resolve,reject)=>{
  const request=indexedDB.open("bakheet-registers-v1");
  request.onerror=()=>reject(request.error);
  request.onsuccess=()=>{
    const db=request.result;
    const query=db.transaction("pages").objectStore("pages").count();
    query.onsuccess=()=>{db.close();resolve(query.result);};
  };
});

test("remembered login reuses encrypted pages only after authentication and clears them on logout",async t=>{
  const {DB,password}=await seed(t);
  const {page,calls,errors,ready}=await signIn(t,DB,"demofixture",password);
  await home(page);
  await page.waitForFunction(async()=>new Promise(resolve=>{
    Cloud.registerCache.disk.ready.then(db=>{
      const query=db.transaction("pages").objectStore("pages").count();
      query.onsuccess=()=>resolve(query.result>=4);
    });
  }));
  assert.ok(await page.evaluate(async()=>{
    const cache=Cloud.registerCache;
    const db=await cache.disk.ready;
    const rows=await new Promise(resolve=>{
      const request=db.transaction("pages").objectStore("pages").getAll();
      request.onsuccess=()=>resolve(request.result);
    });
    return rows.every(row=>Object.keys(row).sort().join()==="bytes,iv,until"&&row.iv.length===12&&
      !new TextDecoder().decode(row.bytes).includes("TEST1"))&&
      !JSON.stringify([localStorage,sessionStorage,Cloud.account]).includes(cache.key);
  }));
  const start=calls.length;
  await Promise.all([page.waitForEvent("load"),page.evaluate(()=>location.reload())]);
  await ready();
  await home(page);
  await readyHome(page);
  assert.ok(calls.slice(start).includes("session"));
  assert.deepEqual(lists(calls.slice(start)),[]);
  assert.equal(await page.evaluate(()=>BakheetDesk.dashboard.rows.length),360);
  assert.ok(await page.evaluate(storeCount)>=4);
  await page.evaluate(()=>Cloud.logout());
  await page.locator("[name=username]").waitFor();
  assert.equal(await page.evaluate(storeCount),0);
  assert.deepEqual(errors,[]);
});

test("background checks, refresh coalescing, changed sections, selection protection and permission revocation",async t=>{
  const {DB,password}=await seed(t);
  const {page,calls,errors}=await signIn(t,DB,"demofixture",password);
  await home(page);
  let start=calls.length;
  assert.ok(await page.evaluate(async()=>{
    const metrics=document.querySelector(".bk-metrics");
    await Promise.all([SalesForms.checkRegister(false),SalesForms.checkRegister(true)]);
    return metrics===document.querySelector(".bk-metrics");
  }));
  assert.equal(calls.slice(start).filter(x=>x==="register_versions").length,1);
  assert.deepEqual(lists(calls.slice(start)),[]);
  start=calls.length;
  bankChange(DB.db);
  await page.evaluate(async()=>{
    SalesForms.selected.add("protected");
    await SalesForms.checkRegister(false);
    SalesForms.selected.clear();
  });
  assert.deepEqual(lists(calls.slice(start)),[]);
  await page.evaluate(async()=>{
    Cloud.registerCache.checkedAt=0;
    window.dispatchEvent(new Event("focus"));
  });
  await page.waitForFunction(()=>BakheetDesk.dashboard?.banks?.some(row=>row.bankStatus==="ملغاة"));
  assert.deepEqual(lists(calls.slice(start)),["document_page"]);
  await page.evaluate(()=>SalesForms.open("archive"));
  assert.equal(await page.evaluate(()=>SalesForms.displayedRows.length),25);
  DB.db.exec(`INSERT INTO contract_private__branch_document_defaults VALUES('br','{"archive":false}',1)`);
  await page.evaluate(()=>SalesForms.checkRegister(true));
  assert.ok(await page.evaluate(()=>!Cloud.canBrowseArchive()&&!BakheetDesk.dashboard&&!document.querySelector(".bk-metrics")));
  assert.deepEqual(errors,[]);
});

test("blocked storage still supports memory hits, live exports and retries after a failed refresh",async t=>{
  const {DB,password}=await seed(t);
  const {page,calls,errors,ready}=await signIn(t,DB,"demofixture",password);
  await page.addInitScript(()=>Object.defineProperty(window,"indexedDB",{get(){throw Error("disabled");}}));
  await page.reload();await ready();
  await home(page);
  const start=calls.length;
  await home(page);
  assert.deepEqual(lists(calls.slice(start)),[]);
  await page.evaluate(()=>SalesForms.reportRows(["contracts"],[],BakheetDesk.period.from,BakheetDesk.period.to,SalesForms.listTicket));
  assert.deepEqual(lists(calls.slice(start)),["document_page","document_page"]);
  bankChange(DB.db);
  let fail=true;
  await page.route("**/api/contract-access",route=>{
    if(fail&&route.request().postDataJSON().action==="register_versions")
      return route.fulfill({status:503,json:{error:"temporary"}});
    return route.fallback();
  });
  await page.evaluate(()=>SalesForms.checkRegister(true));
  assert.ok(await page.evaluate(()=>SalesForms.status.textContent&&BakheetDesk.dashboard.rows.length===360));
  fail=false;
  await page.evaluate(()=>SalesForms.checkRegister(true));
  assert.ok(await page.evaluate(()=>BakheetDesk.dashboard.banks.some(b=>b.bankStatus==="ملغاة")));
  assert.deepEqual(errors,[]);
});

test("return to home paints the saved numbers before a slow clock, then refreshes only changed data",async t=>{
  const {DB,password}=await seed(t);
  const {page,calls,errors}=await signIn(t,DB,"demofixture",password);
  const slow=async change=>{
    await page.evaluate(()=>SalesForms.open("archive"));
    const start=calls.length;
    await page.evaluate(()=>{
      for(const entry of RegisterCache.entries.values())
        if(entry.group.startsWith("home-"))entry.time=Date.now()-50000;
      RegisterCache.checkedAt=Date.now()-51000;
    });
    if(change)bankChange(DB.db);
    let release,signal;
    const block=new Promise(resolve=>release=resolve);
    const received=new Promise(resolve=>signal=resolve);
    const hold=async route=>{
      if(route.request().postDataJSON().action==="register_versions"){
        signal();await block;
      }
      await route.fallback();
    };
    await page.route("**/api/contract-access",hold);
    try{
      const opening=home(page);
      await page.locator(".bk-sales-totals").waitFor({timeout:3000});
      assert.equal(await page.locator(".bk-sales-totals strong").last().textContent(),"360");
      assert.deepEqual(lists(calls.slice(start)),[]);
      await Promise.race([received,new Promise((_,reject)=>setTimeout(()=>reject(Error("No version check")),3000))]);
      release();await opening;
      await page.waitForFunction(()=>!RegisterCache.pending&&SalesForms.listing);
      if(change)await page.waitForFunction(()=>BakheetDesk.dashboard.banks?.some(r=>r.bankStatus==="ملغاة"));
      assert.deepEqual(lists(calls.slice(start)),change?["document_page"]:[]);
      assert.equal(calls.slice(start).filter(k=>k==="register_versions").length,1);
    }finally{release();await page.unroute("**/api/contract-access",hold);}
  };
  await home(page);
  await slow(false);
  await slow(true);
  // An invalidation during the read must discard that response even if the
  // subsequent clock check sees no further changes.
  const race=await page.evaluate(async()=>{
    const original=SalesForms.reportRows;
    let reads=0;
    RegisterCache.clear("home-contracts");
    SalesForms.reportRows=async function(scopes,...args){
      if(scopes.includes("contracts")&&++reads===1){
        RegisterCache.clear("home-contracts");
        return [];
      }
      return original.call(this,scopes,...args);
    };
    try{
      await SalesForms.open("home");
      return [reads,BakheetDesk.dashboard.rows.length];
    }finally{SalesForms.reportRows=original;}
  });
  assert.deepEqual(race,[2,360]);
  assert.deepEqual(errors,[]);
});

test("late and aborted reads cannot overwrite a newer snapshot, branch and date filters have distinct keys",async t=>{
  const {DB,password}=await seed(t);
  const {page,errors}=await signIn(t,DB,"demofixture",password);
  const result=await page.evaluate(async()=>{
    const c=Cloud.registerCache,ticket=SalesForms.listTicket;
    const slot=q=>c.open("contracts",q);
    const late=slot(["race"]);
    c.clear("contracts");
    slot(["race"]).put({rows:[{name:1}]});
    late.put({rows:[{name:"late"}]});
    slot(["A","2026-01"]).put({rows:[{name:2}]});
    slot(["A","2026-01"]).value.rows[0].name=99;
    const abort=new AbortController();abort.abort();
    const read=c.open("forms",["aborted"]);
    let denied=false;
    try{await read.restore(abort.signal);}catch(e){denied=e.name==="AbortError";}
    return [slot(["race"]).value.rows[0].name,slot(["A","2026-01"]).value.rows[0].name,
      !!slot(["B","2026-01"]).value,!!slot(["A","2026-02"]).value,denied];
  });
  assert.deepEqual(result,[1,2,false,false,true]);
  assert.deepEqual(errors,[]);
});

test("transfer-only agent reuses a search without inheriting other archive access",async t=>{
  const {DB,password}=await seed(t,false,false);
  DB.db.exec("UPDATE app__company_memberships SET department='agent'");
  const {page,calls,errors}=await signIn(t,DB,"demofixture",password,{agentArchive:true});
  assert.ok(await page.evaluate(()=>Cloud.agent&&SalesForms.agentRows.length===25));
  const start=calls.length;
  await page.evaluate(()=>SalesForms.ownershipRefresh(0));
  assert.deepEqual(lists(calls.slice(start)),[]);
  DB.db.exec("INSERT INTO app__audit_events(company_id,branch_id,actor_id,action,entity_type,occurred_at,detail) VALUES('test','br','demo','qr_read','document_qr',CURRENT_TIMESTAMP,'{}')");
  await page.evaluate(()=>SalesForms.ownershipRefresh(0));
  assert.deepEqual(lists(calls.slice(start)),["ownership_list"]);
  assert.deepEqual(errors,[]);
});
