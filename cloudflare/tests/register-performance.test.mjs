import assert from "node:assert/strict";
import test from "node:test";
import { documents } from "../worker/archive.mjs";
import { transfers } from "../worker/ownership.mjs";
import { staging } from "./db.mjs";

function seed(t, size) {
  const db = staging(t);
  const q = db.db;
  q.exec(`
    INSERT INTO app__branch_memberships VALUES ('test','br2','demo','employee',1);
    INSERT INTO app__branches(id,company_id,code,name,active) VALUES ('denied','test','Z','Hidden',1);
    BEGIN;
  `);
  const insert = (table, values) => {
    const fields = Object.keys(values);
    q.prepare(
      "INSERT INTO " +
        table +
        " (" +
        fields.join(",") +
        ") VALUES (" +
        fields.map(() => "?").join(",") +
        ")",
    ).run(...Object.values(values));
  };
  const revision = q
    .prepare("SELECT * FROM app__revisions WHERE id='rev'")
    .get();
  for (let n = 0; n < size; n++) {
    const record = "bulk-" + n,
      id = "doc-" + n,
      rev = "rev-" + n;
    const branch = n === 0 ? "denied" : n % 2 ? "br" : "br2";
    const name = branch === "br" ? "A" : branch === "br2" ? "B" : "Hidden";
    const changed = "2026-12-20 21:00:00." + String(n).padStart(6, "0") + "+00";
    insert("contract_private__reservations", {
      client_key: record,
      company_id: "test",
      branch_id: branch,
      assigned_by: "demo",
      branch_name: name,
      ordinal: n + 2,
      offline: 0,
      label: String(n + 2),
      issued: 1,
      number_year: 2026,
    });
    insert("contract_private__workspace_records", {
      client_key: record,
      version: 1,
      modified: changed,
    });
    insert("app__contracts", {
      id,
      company_id: "test",
      branch_id: branch,
      kind: "cash",
      created_by: "demo",
      created_at: changed,
      client_key: record,
      current_revision_id: rev,
    });
    insert("app__revisions", {
      ...revision,
      id: rev,
      contract_id: id,
      branch_id: branch,
      finalized_at: changed,
      custom_fields: JSON.stringify({ contractType: "cash", buyer: record }),
    });
    if (n % 2)
      insert("cf_revision_index", {
        revision_id: rev,
        fields: JSON.stringify({ contractType: "cash", buyer: record }),
        organizer: "Example",
      });
    insert("contract_private__transfer_prints", {
      revision_id: rev,
      page_id: 0,
      title: "Book",
      entry_id: "unit-" + n,
    });
  }
  q.exec("COMMIT");
  return db;
}

test("archive windows keep exact cursor ordering, limit the first page and intersect branch access", async (t) => {
  const db = seed(t, 263);
  db.db.exec("UPDATE app__branch_memberships SET role='branch_manager' WHERE employee_id='demo'");
  const read = (p) =>
    documents(db, "demo", { company: "bakheet", mode: "archive", ...p });
  const changes = db.db.prepare("SELECT total_changes() n").get().n;
  assert.equal((await read({})).rows.length, 25);
  assert.equal((await read({ size: 500 })).rows.length, 100);
  const params = { bulk: true, size: 500, branches: ["A", "B", "Hidden"] };
  const a = await read(params);
  assert.equal(a.rows.length, 250);
  const summary=await read({...params,overview:true,collection:"contracts"});
  assert.equal(summary.rows.length,262);
  assert.equal(summary.more,false);
  assert.deepEqual(summary.rows.slice(0,250).map(r=>r.record),a.rows.map(r=>r.record));
  assert.equal((await read({...params,overview:true,collection:"contracts",report:true})).rows.length,250);
  assert.equal(a.more, true);
  const last = a.rows.at(-1);
  const next = {
    ...params,
    scope: a.scope,
    cursor: last.record,
    cursorKind: last.type,
    before: last.changed,
  };
  const b = await read(next);
  assert.equal(b.more, false);
  assert.deepEqual(
    [...a.rows, ...b.rows].map((r) => r.record),
    Array.from({ length: 262 }, (_, n) => "bulk-" + (262 - n)),
  );
  assert.equal(
    (await read({ ...params, branches: ["B", "Hidden"] })).rows.length,
    131,
  );
  assert.equal(
    (await read({ ...params, branches: ["Hidden"] })).rows.length,
    0,
  );
  assert.equal(db.db.prepare("SELECT total_changes() n").get().n, changes);
  // An old label on a reservation must behave identically with either selector.
  db.db.exec("UPDATE contract_private__reservations SET branch_name='Prior' WHERE client_key='bulk-2'");
  const old = await read({ branch: "Prior" });
  assert.equal(old.rows.length, 1);
  assert.deepEqual(await read({ branches: ["Prior","Hidden"] }), old);
  db.db.exec(
    "UPDATE app__branch_memberships SET active=0 WHERE branch_id='br2'",
  );
  assert.deepEqual(await read(next), { scopeChanged: true });
});

test("dashboard scopes intersect managed branches without narrowing the normal archive or reports", async t=>{
  const db=seed(t,11), q=db.db;
  const read=(p={})=>documents(db,"demo",{company:"bakheet",mode:"archive",collection:"contracts",...p});
  const summary={overview:true,bulk:true,branches:["A","B"]};
  assert.equal((await read()).rows.length,10);
  await assert.rejects(read(summary),{status:403});
  await assert.rejects(read({dashboard:true}),{status:403});
  q.exec("UPDATE app__branch_memberships SET role='branch_manager' WHERE branch_id='br'");
  assert.deepEqual((await read(summary)).rows.map(r=>r.branch),Array(5).fill("A"));
  assert.equal((await read({...summary,branches:["B"]})).rows.length,0);
  assert.equal((await read({report:true})).rows.length,10);
  assert.equal((await read({branch:"B"})).rows.length,5);
  q.exec("INSERT INTO contract_private__branch_document_defaults VALUES('br','{\"archive\":false}',1)");
  await assert.rejects(read(summary),{status:403});
  assert.equal((await read()).rows.length,5);
});

test("dashboard keeps the published seller identity even when a linked form names another seller", async t=>{
  const db=seed(t,10),q=db.db;
  q.exec("UPDATE app__branch_memberships SET role='branch_manager' WHERE branch_id='br'");
  const add=(n,fields)=>{
    q.prepare("UPDATE cf_revision_index SET fields=? WHERE revision_id=?")
      .run(JSON.stringify({contractType:"cash",total:1000,...fields}),"rev-"+n);
    q.prepare(`INSERT INTO contract_private__sales_forms
      (id,company_id,branch_id,author,data,version,changed,contract_key,author_label,created_at,editor_origin)
      VALUES(?,'test','br','demo','{"formSellerId":"other"}',1,CURRENT_TIMESTAMP,?,'Other',CURRENT_TIMESTAMP,0)`)
      .run("form-"+n,"bulk-"+n);
  };
  add(9,{formSellerId:"seller",formSellerName:"Published"});
  add(7,{formSellerId:"other",formSellerName:"Other"});
  add(5,{formSellerId:"demo"});
  add(3,{formSellerName:"Name only"});
  add(1,{});
  const changes=q.prepare("SELECT total_changes() n").get().n;
  for(const dashboard of [true,false]){
    const {figures}=await documents(db,"demo",{company:"bakheet",mode:"archive",collection:"contracts",
      overview:true,figures:true,dashboard,branches:["A"]});
    const sellers=new Map(figures.flatMap(g=>g.items.map(([id])=>[id,[g.sellerId,g.seller]])));
    assert.deepEqual(sellers.get("bulk-9"),["seller","Published"]);
    assert.deepEqual(sellers.get("bulk-7"),["other","Other"]);
    assert.deepEqual(sellers.get("bulk-5"),["demo","موظف تجريبي"]);
    assert.deepEqual(sellers.get("bulk-3"),[undefined,"Name only"]);
    assert.deepEqual(sellers.get("bulk-1"),["other","Other"]);
  }
  assert.equal(q.prepare("SELECT total_changes() n").get().n,changes);
});

test("home figures use the indexed sale and financial projection without reading photos or exposing buyers",async t=>{
  const db=seed(t,16),q=db.db;
  const read=(p={})=>documents(db,"demo",{company:"bakheet",mode:"archive",collection:"contracts",
    bulk:true,overview:true,dashboard:true,figures:true,brandNames:["البخيت"],branches:["A","B"],...p});
  await assert.rejects(read(),{status:403});
  q.exec("UPDATE app__branch_memberships SET role='branch_manager' WHERE branch_id='br'");
  const doc={contractType:"installment",buyer:"عميل خاص",number:"100",vin:"PRIVATE-VIN",
    formSellerId:"s",formSellerName:"موظف",deposit:1000,total:10000,
    extras:[{amount:500,date:"2026-12-18"}]};
  const set=(i,fields)=>q.prepare("UPDATE cf_revision_index SET fields=? WHERE revision_id=?")
    .run(JSON.stringify({...doc,...fields}),"rev-"+i);
  // A packed pointer with no associated chunks fails if the dashboard tries
  // to recover the original image-bearing revision instead of the finance row.
  const pointer=Buffer.alloc(37);
  pointer.set([255,66,75,49,84]);
  for(const i of [1,3,5]){
    set(i,{contractType:i===5?"exchange":"installment"});
    q.prepare("UPDATE app__revisions SET custom_fields=?,contract_date='2026-12-01' WHERE id=?").run(pointer,"rev-"+i);
    q.prepare(`INSERT INTO app__revision_finance
      (revision_id,company_id,branch_id,mode,currency,total,initial_amount,installment_count,installment_amount,
       first_due_date,interval_months,phase_count,phase_amount,cash_split,payment_note)
      VALUES(?,'test','br','installment','IQD',10000,1000,5,?,'2027-01-01',1,2,2500,0,'')`)
      .run("rev-"+i,i===3?2000:1500);
  }
  set(7,{contractType:"cash",cashReceived:"٢٬٠٠٠"});
  set(9,{contractType:"external",externalBuyer:"شركة البخيت"});
  set(11,{contractType:"external",externalBuyer:"عميل خاص",externalSellerCompany:"bakheet",cashReceived:"500"});
  set(13,{contractType:"cash"});
  set(15,{contractType:"external",externalBuyer:"طرف آخر"});
  const changes=q.prepare("SELECT total_changes() AS n").get().n;
  const rows=new Map();
  let cursor;
  do{
    const page=await read({size:3,...cursor});
    assert.ok(!JSON.stringify(page).match(/عميل خاص|PRIVATE-VIN|2027-01-01/));
    for(const group of page.figures){
      assert.equal(group.branch,"A");
      for(const [record,total,paid,signed,review] of group.items){
        assert.equal(total,10000);assert.equal(signed,0);
        assert.ok(!rows.has(record));
        rows.set(record,[group.category,paid,review]);
      }
    }
    cursor=page.next;
  }while(cursor);
  assert.equal(rows.size,8);
  assert.deepEqual(rows.get("bulk-1"),["sale",1000,0]);
  // The first four instalments exceed the balance. A dashed fifth amount is allowed.
  assert.deepEqual(rows.get("bulk-3"),["sale",1000,0]);
  assert.deepEqual(rows.get("bulk-5"),["sale",1000,0]);
  assert.deepEqual(rows.get("bulk-7"),["sale",2000,0]);
  assert.deepEqual(rows.get("bulk-9"),["purchase",null,0]);
  assert.deepEqual(rows.get("bulk-11"),["sale",500,0]);
  assert.deepEqual(rows.get("bulk-13"),["sale",1500,0]);
  assert.deepEqual(rows.get("bulk-15"),["other",null,0]);
  assert.deepEqual((await read({branches:["B"]})).figures,[]);
  assert.equal(q.prepare("SELECT total_changes() AS n").get().n,changes);
});

test("combined ownership page preserves links, date boundaries, grants, legacy responses and cursor revocation", async (t) => {
  const db = seed(t, 108);
  const read = (p) =>
    transfers(db, "demo", {
      company: "bakheet",
      action: "ownership_list",
      ...p,
    });
  const params = {
    includeLinks: true,
    bulk: true,
    from: "2026-12-21T00:00:00+03:00",
    before: "2026-12-22T00:00:00+03:00",
  };
  const a = await read(params);
  assert.equal(a.items.length, 100);
  assert.equal(a.links.rows.length, 100);
  const legacy = await read({});
  assert.ok(Array.isArray(legacy));
  assert.deepEqual(legacy, a.items.slice(0, 25));
  const links = await documents(db, "demo", {
    company: "bakheet",
    mode: "links",
    records: legacy.map((x) => x.record),
  });
  const single = await read({ includeLinks: true });
  assert.deepEqual(single.links, links);
  assert.equal(
    (await read({ ...params, branches: ["A", "Hidden"] })).items.length,
    54,
  );
  assert.deepEqual(
    await read({ ...params, from: "2026-12-22T00:00:00+03:00" }),
    [],
  );
  const last = a.items.at(-1);
  const next = {
    ...params,
    scope: a.links.scope,
    cursor: last.id,
    before: last.issued_at,
  };
  const b = await read(next);
  assert.equal(b.items.length, 7);
  assert.equal(
    new Set([...a.items, ...b.items].map((r) => r.record)).size,
    107,
  );
  db.db.exec(
    "UPDATE app__branch_memberships SET active=0 WHERE branch_id='br2'",
  );
  assert.deepEqual((await read(next)).links, { scopeChanged: true });
  db.db.exec("UPDATE app__company_memberships SET department='agent'");
  assert.ok(Array.isArray(await read({})));
  await assert.rejects(read({ includeLinks: true }), { status: 403 });
});
