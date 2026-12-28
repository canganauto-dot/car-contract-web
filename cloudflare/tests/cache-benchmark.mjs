// Isolated browser and Worker benchmark. All network requests are intercepted.
import test from "node:test";
import assert from "node:assert/strict";
import {seed} from "./cache-fixture.mjs";
import {writeFile} from "node:fs/promises";
import {signIn} from "./browser-session.mjs";

const delay=Number(process.env.BENCH_LATENCY||100);
const before=process.env.BENCH_BASELINE==="1";
test("register navigation benchmark",async t=>{
  const {DB,password}=await seed(t,before);
  let page,errors,calls,ready;
  const watched=["forms_list","ownership_list","agency_list","document_page","register_versions"];
  const samples={};
  async function run(scope,label=scope){
    const start=calls.length;
    const stats=await page.evaluate(async scope=>{
      const ui=SalesForms,t=performance.now();
      if(scope==="refresh")await ui.refreshButton.onclick();
      else{
      if(!["home","forms","drafts"].includes(scope))ui.setArchiveCollection(scope);
      await ui.open(["home","forms","drafts"].includes(scope)?scope:"archive");
      }
      const rect=ui.content.getBoundingClientRect();
      const data=["home","refresh"].includes(scope)?BakheetDesk.dashboard:null;
      return {ms:Math.round((performance.now()-t)*10)/10,
        rows:data?[data.rows.length,data.banks?.length,data.ownership?.length]:scope==="agencies"?ui.content.querySelectorAll(".agency-item").length:ui.displayedRows.length,
        height:rect.height,visible:!!ui.content.querySelector(data?".bk-metrics":".forms-register")};
    },scope);
    const requests=calls.slice(start).filter(k=>watched.includes(k));
    assert.ok(stats.visible,JSON.stringify({scope,stats,requests,errors}));
    assert.ok(stats.height>0);
    if(["home","refresh"].includes(scope))assert.deepEqual(stats.rows,[360,40,30]);
    if(scope==="agencies")assert.equal(stats.rows,12);
    if(scope==="settlements")assert.equal(stats.rows,10);
    (samples[label]??=[]).push({ms:stats.ms,requests,session:calls.slice(start).filter(s=>s==="session").length,rows:stats.rows});
  }
  for(let i=0;i<5;i++){
    ({page,errors,calls,ready}=await signIn(t,DB,"demofixture",password,{delay}));
    await run("home","cold");
    assert.deepEqual(errors,[]);
    if(i<4)await page.context().browser().close();
  }
  await run("contracts","prime-contracts");
  const registers=["forms","letters","settlements","banks","ownership","agencies","drafts"];
  for(const scope of registers)await run(scope,"prime-"+scope);
  for(let i=0;i<5;i++){
    for(const scope of ["home","contracts",...registers])await run(scope);
  }
  await run("home","pre-refresh");
  for(let i=0;i<5;i++)await run("refresh");
  for(let i=0;i<5;i++){
    const status=i%2?"مسلمة":"ملغاة";
    DB.db.prepare("INSERT INTO cf_bank_updates(contract_id,request,actor,author,stamp,status,note) VALUES('id406',?,'demo','Test',CURRENT_TIMESTAMP,?,'')").run(String(i),status);
    await run("refresh","bank-change");
    assert.ok(await page.evaluate(status=>BakheetDesk.dashboard.banks.some(b=>b.bankStatus===status),status));
  }
  for(let i=0;i<5;i++){
    const start=calls.length;
    await Promise.all([page.waitForEvent("load"),page.evaluate(()=>location.reload())]);
    await ready();
    const stats=await page.evaluate(()=>{
      const rect=SalesForms.content.getBoundingClientRect();
      return {ms:Math.round(performance.now()),height:rect.height,tab:SalesForms.currentTab,rows:BakheetDesk.dashboard?.rows.length};
    });
    assert.equal(stats.tab,"home");
    assert.equal(stats.rows,360);
    (samples.reload??=[]).push({...stats,requests:calls.slice(start).filter(k=>watched.includes(k))});
  }
  if(!before){
    for(const name of ["home","contracts",...registers])
      assert.ok(samples[name].every(v=>!v.requests.length),name);
    assert.ok(samples.refresh.every(v=>v.requests.join()==="register_versions"));
    for(const sample of samples["bank-change"])assert.deepEqual(sample.requests,["register_versions","document_page"]);
    for(const sample of samples.reload)assert.deepEqual(sample.requests,[]);
  }
  const result={delay,samples};
  console.log(Object.fromEntries(Object.entries(samples).map(([k,v])=>[k,[v.map(s=>s.ms),v[0].requests.length,v[0].rows]])));
  assert.deepEqual(errors,[]);
  await writeFile("work/cache-"+(before?"before":"after")+".json",JSON.stringify(result,null,2));
});
