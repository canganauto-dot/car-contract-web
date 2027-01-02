import test from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./db.mjs";
import { changeForm, needsAgency } from "../worker/form-changes.mjs";
import { revisionData } from "../worker/archive.mjs";
import { salesFigures } from "../worker/sales-figures.mjs";

test("a dashed final amount alone needs no review, but missing dates and invalid deposits still do",()=>{
  for(const contractType of ["installment","exchange"]){
    const data={contractType,number:"12",vin:"TEST",buyer:"عميل",total:"5500000",deposit:"1000000"};
    const plan={firstDate:"2030-01-31",count:"3",payment:"2500000"};
    const rows=[{},{plan:{...plan,payment:"2250000"}},{plan:{...plan,firstDate:""}},{deposit:"6000000"},{vin:""}]
      .map((changes,i)=>({record:String(i),branch:"A",signed:true,data:{...data,plan,...changes}}));
    const {figures}=salesFigures(rows,"contracts",false,[]);
    assert.deepEqual(figures[0].items.map(item=>item[4]),[0,0,1,1,1]);
  }
});

function setup(t) {
  const db = fixture();
  t.after(() => db.db.close());
  const q = db.db;
  q.exec(`
 ALTER TABLE app__employees ADD COLUMN display_name TEXT;
 UPDATE app__employees SET display_name='كاتب العقود';
 INSERT INTO app__employees VALUES('sales',1,'موظف تجريبي'),('manager',1,'مدير تجريبي'),('reader',1,'موظف مالية'),('other',1,'موظف آخر');
 INSERT INTO app__company_memberships VALUES('sales','co',1,'staff','sales'),('manager','co',1,'administrator','contracts'),('reader','co',1,'staff','finance'),('other','co',1,'staff','sales');
 INSERT INTO app__branch_memberships VALUES('co','a','sales',1,'employee'),('co','a','reader',1,'employee'),('co','b','other',1,'employee');
 CREATE TABLE app__contracts(client_key TEXT,archive_removed_at TEXT,current_revision_id TEXT,company_id TEXT,branch_id TEXT,kind TEXT);
 CREATE TABLE contract_private__sales_forms (id TEXT PRIMARY KEY,company_id TEXT,branch_id TEXT,author TEXT,data TEXT,version INTEGER,changed TEXT,published TEXT,approved TEXT,approver TEXT,contract_key TEXT UNIQUE,author_label TEXT,approver_label TEXT,created_at TEXT,approval_note TEXT,republished_at TEXT,removed_at TEXT,rejected_at TEXT,rejection_note TEXT,rejected_by TEXT,first_release TEXT,editor_origin INTEGER,original_author TEXT);
 CREATE TABLE contract_private__agency_items(id TEXT PRIMARY KEY,workspace TEXT,branch_id TEXT,form_id TEXT UNIQUE,receipt TEXT,overrides TEXT,received INTEGER,completed INTEGER,memo TEXT,active INTEGER,version INTEGER,created_at TEXT,batch_id TEXT);
 CREATE TABLE contract_private__form_history(form_id TEXT,version INTEGER,recorded_at TEXT,actor TEXT,action TEXT,snapshot TEXT,PRIMARY KEY(form_id,version));
 CREATE TABLE contract_private__form_alerts(id INTEGER PRIMARY KEY,recipient TEXT,company_id TEXT,branch_id TEXT,form_id TEXT,version INTEGER,kind TEXT,created_at TEXT,seen INTEGER,event_actor_name TEXT);
 CREATE TABLE contract_private__form_photos(form_id TEXT,id TEXT,kind TEXT,jpeg BLOB,PRIMARY KEY(form_id,id));
 CREATE TABLE contract_private__form_sources(id TEXT,live_form TEXT,sealed TEXT);
 CREATE TABLE contract_private__issued_forms(id TEXT,company_id TEXT,branch_id TEXT,source_id TEXT,fields TEXT,omitted TEXT);
 CREATE TABLE contract_private__trash(id TEXT,company_id TEXT,branch_id TEXT,kind TEXT,record TEXT,caption TEXT,payload TEXT,removed_at TEXT,expires_at TEXT);
 CREATE TABLE contract_private__agency_preferences(workspace TEXT,minimum INTEGER,maximum INTEGER,version INTEGER);
 CREATE TABLE app__audit_events(id INTEGER PRIMARY KEY,company_id TEXT,branch_id TEXT,actor_id TEXT,action TEXT,entity_type TEXT,entity_id TEXT,request_id TEXT,occurred_at TEXT,detail TEXT);
 CREATE TABLE contract_private__workspace_records(client_key TEXT PRIMARY KEY,draft TEXT,version INTEGER,modified TEXT,deleted_draft TEXT,deleted_by TEXT,draft_owner TEXT,draft_removed_at TEXT);
 CREATE TABLE contract_private__repeat_contracts(client_key TEXT,form_id TEXT);
 CREATE TABLE contract_private__reservations(client_key TEXT PRIMARY KEY,company_id TEXT,branch_id TEXT,assigned_by TEXT,branch_name TEXT,ordinal INTEGER,offline INTEGER,label TEXT,issued INTEGER,number_year INTEGER,UNIQUE(branch_name,offline,number_year,ordinal));
 CREATE TABLE contract_private__branch_serials(branch_name TEXT,offline INTEGER,following INTEGER,number_year INTEGER,PRIMARY KEY(branch_name,offline,number_year));
 `);
  const id = crypto.randomUUID();
  const data = {
    contractType: "cash",
    buyer: "تجربة",
    vin: "A1",
    formFees: "525",
    total: "560000",
    cashReceived: "25000",
    number: "999",
    recordId: "do-not-import",
  };
  const call = (who, action, version, extra = {}) =>
    changeForm(db, who, {
      company: "bakheet",
      branch: "A",
      action: "form_" + action,
      id,
      version,
      data,
      ...extra,
    });
  const read = () =>
    q.prepare("SELECT * FROM contract_private__sales_forms WHERE id=?").get(id);
  return { db, q, call, read, id, data };
}
test("fee selection uses real dinars, shorthand, Arabic numerals and manual override", () => {
  for (const v of ["500", "٥٢٥", "500,000", "٣٬٠٠٠٬٠٠٠"])
    assert.equal(needsAgency({ formFees: v }), true);
  assert.equal(needsAgency({ formFees: 300000 }), false);
  assert.equal(needsAgency({ formFees: 525, agencyChoice: "no" }), false);
  assert.equal(needsAgency({ formFees: 525 }, { maximum: 500000 }), false);
});
test("sales correction never changes an issued document, invalidates approval, and records history and notifications", async (t) => {
  const { db, q, call, read, id, data } = setup(t);
  await call("sales", "save", 0);
  assert.equal((await call("sales", "save", 0)).version, 1);
  await call("sales", "publish", 1);
  assert.equal(JSON.parse(read().data).number, undefined);
  assert.equal(
    q
      .prepare(
        "SELECT count(*) n FROM contract_private__agency_items WHERE active=1",
      )
      .get().n,
    1,
  );
  await assert.rejects(call("reader", "approve", 2, { approval_note: "ok" }), {
    status: 403,
  });
  await call("manager", "approve", 2, { approval_note: "ok" });
  q.prepare(
    "INSERT INTO contract_private__form_sources VALUES('source',?,NULL)",
  ).run(id);
  q.exec(
    `INSERT INTO contract_private__issued_forms VALUES('issued','co','a','source','{"number":"55"}','[]')`,
  );
  const doc = () =>
    revisionData(db, {
      company_id: "co",
      branch_id: "a",
      issued_form_id: "issued",
    });
  const before = await doc();
  await call("sales", "correct", 3, {
    data: { ...data, buyer: "اسم جديد", formFees: "300" },
  });
  assert.equal(JSON.parse(read().data).buyer, "اسم جديد");
  assert.equal(read().approved, null);
  assert.deepEqual(await doc(), before);
  assert.equal(
    q.prepare("SELECT count(*) n FROM contract_private__form_history").get().n,
    2,
  );
  assert.equal(
    q
      .prepare(
        "SELECT count(*) n FROM contract_private__agency_items WHERE active=1",
      )
      .get().n,
    0,
  );
  const events = q
    .prepare("SELECT kind,recipient FROM contract_private__form_alerts")
    .all();
  assert.deepEqual(
    events.filter((r) => r.recipient === "reader").map((r) => r.kind),
    ["published", "approved", "updated"],
  );
  assert.deepEqual(
    events.filter((r) => r.recipient === "sales").map((r) => r.kind),
    ["approved"],
  );
  assert.equal(
    events.some((r) => r.recipient === "other"),
    false,
  );
  await assert.rejects(call("other", "correct", 4), { status: 403 });
  q.exec(
    "UPDATE contract_private__sales_forms SET first_release='2000-01-01 12:00:00+00'",
  );
  await assert.rejects(call("sales", "correct", 4), { status: 403 });
  await call("sales", "remove_published", 4);
  assert.equal(
    q.prepare("SELECT count(*) n FROM contract_private__trash").get().n,
    1,
  );
  assert.deepEqual(await doc(), before);
});
test("seller assignment, stale saves, withdrawn forms and denial for finance or wrong branches", async (t) => {
  const { call, read, data } = setup(t);
  await assert.rejects(call("reader", "save", 0), { status: 403 });
  await assert.rejects(call("other", "save", 0), { status: 403 });
  await call("user", "save", 0);
  await assert.rejects(call("user", "publish", 1), { status: 400 });
  await assert.rejects(
    call("user", "publish", 1, { data: { ...data, formSellerId: "other" } }),
    { status: 400 },
  );
  await call("user", "publish", 1, {
    data: { ...data, formSellerId: "sales" },
  });
  assert.equal(read().author, "user");
  assert.equal(read().author_label, "موظف تجريبي");
  await assert.rejects(call("sales", "withdraw", 1), { status: 409 });
  await call("sales", "withdraw", 2);
  assert.equal(read().published, null);
  assert.equal(read().author, "sales");
  await call("sales", "delete", 3);
  await assert.rejects(call("sales", "save", 4), { status: 403 });
});
test("admins can withdraw and republish their own older forms without taking another employee's draft", async t => {
  const {db,q,call,id,data,read}=setup(t);
  const detail=actor=>formDetail(db,actor,{company:"bakheet",id});
  const input={data:{...data,formSellerId:"sales"}};
  await call("manager","save",0,input);
  await call("manager","publish",1,input);
  const age=()=>q.exec("UPDATE contract_private__sales_forms SET first_release='2000-01-01 12:00:00+00'");
  age();
  assert.equal((await detail("sales")).can_withdraw,false);
  await assert.rejects(call("sales","withdraw",2,{admin:true}),{status:403});
  const admin=await detail("manager");
  assert.equal(admin.can_withdraw,true);
  assert.equal(admin.edit_until,null);
  q.exec("UPDATE contract_private__sales_forms SET contract_key='linked'");
  assert.equal((await detail("manager")).can_withdraw,false);
  await assert.rejects(call("manager","withdraw",2),{status:403});
  q.exec("UPDATE contract_private__sales_forms SET contract_key=NULL");
  await call("manager","withdraw",2);
  await call("manager","publish",3,input);
  assert.equal(read().author,"manager");
  assert.equal(JSON.parse(read().data).formSellerId,"sales");
  q.exec("UPDATE contract_private__sales_forms SET author='sales', first_release=published");
  assert.equal((await detail("manager")).can_withdraw,false);
  await assert.rejects(call("manager","withdraw",4),{status:403});
  await call("sales","withdraw",4);
  age();
  await assert.rejects(call("sales","publish",5,input),{status:403});
});
test("identical photo retry, invalid replacement, payment conflict and stale seller change are denied atomically", async (t) => {
  const { call, data, read } = setup(t);
  const pic = crypto.randomUUID(),
    photoData = { [pic]: "/9j/2Q==" };
  const form = {
    ...data,
    formPhotos: [{ id: pic, kind: "vin" }],
    formSellerId: "sales",
  };
  await call("sales", "save", 0, { data: form, photoData });
  await call("sales", "save", 0, { data: form, photoData });
  await assert.rejects(
    call("sales", "save", 1, {
      data: { ...form, vin: "new" },
      photoData: { [pic]: "/9j/AA==" },
    }),
    { status: 400 },
  );
  await assert.rejects(
    call("sales", "publish", 1, {
      data: {
        ...form,
        cashReceived: data.total,
        cashPayments: [{ amount: "400" }],
      },
    }),
    { status: 400 },
  );
  assert.equal(read().version, 1);
  await call("sales", "publish", 1, { data: form });
  await assert.rejects(call("sales", "correct", 2, { data }), { status: 403 });
});
test("only one concurrent approval wins and a rejected form cannot be converted into an approval", async (t) => {
  const { call, read } = setup(t);
  await call("sales", "save", 0);
  await call("sales", "publish", 1);
  const results = await Promise.allSettled([
    call("manager", "approve", 2, { approval_note: "one" }),
    call("manager", "approve", 2, { approval_note: "two" }),
  ]);
  assert.equal(results.filter((x) => x.status === "fulfilled").length, 1);
  await call("manager", "reject", 3, { note: "تدقيق" });
  assert.equal(read().approved, null);
  await assert.rejects(
    call("manager", "approve", 4, { approval_note: "two" }),
    { status: 403 },
  );
});

import { convertForm, assignSeller } from "../worker/form-changes.mjs";
test("double conversion creates one unnumbered draft that a colleague cannot read", async (t) => {
  const { q, db, call, id, data } = setup(t);
  const form = { ...data, contractType: "exchange", exchangeOldDebt: "123" };
  await call("sales", "save", 0, { data: form });
  await call("sales", "publish", 1, { data: form });
  const p = { id, company: "bakheet", version: 2 };
  const [a, b] = await Promise.all([
    convertForm(db, "user", p),
    convertForm(db, "user", p),
  ]);
  assert.equal(a.record, b.record);
  assert.equal(
    q.prepare("SELECT count(*) n FROM contract_private__reservations").get().n,
    1,
  );
  const draft = JSON.parse(
    q.prepare("SELECT draft FROM contract_private__workspace_records").get()
      .draft,
  );
  assert.equal(draft.number, "");
  assert.equal(db.db.prepare("SELECT count(*) AS n FROM contract_private__branch_serials").get().n,0);
  assert.equal(draft.notes, "ذمة المركبة القديمة: 123");
  assert.equal(draft.formSellerId, "sales");
  assert.deepEqual(await convertForm(db, "manager", p), { state: "private" });
  await assert.rejects(convertForm(db, "sales", p), { status: 403 });
});
test("admin assigns a salesperson without losing the original author or allowing cross-branch reassignment", async (t) => {
  const { db, call, read, id } = setup(t);
  await call("user", "save", 0);
  const p = { company: "bakheet", id, version: 1, seller: "sales" };
  await assert.rejects(assignSeller(db, "user", p), { status: 403 });
  await assert.rejects(assignSeller(db, "manager", { ...p, seller: "other" }), {
    status: 400,
  });
  assert.equal((await assignSeller(db, "manager", p)).version, 2);
  assert.equal(read().author, "sales");
  assert.equal(read().original_author, "user");
});

import { formsList, formDetail } from "../worker/forms.mjs";
test("register reads compact summaries, keeps private form data for authorized detail and honors department/branch visibility", async (t) => {
  const { db, q } = setup(t);
  q.exec(`INSERT INTO app__employees VALUES('hr',1,'قسم الموارد البشرية');
    INSERT INTO app__company_memberships VALUES('hr','co',1,'staff','hr');`);
  const photo = "data:image/jpeg;base64," + "x".repeat(150000);
  const add = q.prepare(`INSERT INTO contract_private__sales_forms
    (id,company_id,branch_id,author,data,version,changed,published,created_at)
    VALUES (?, 'co',?,? ,?,1,CURRENT_TIMESTAMP,?,CURRENT_TIMESTAMP)`);
  for (const [record, branch, author, seller] of [
    ["one", "a", "user", "sales"],
    ["two", "a", "user", null],
    ["three", "b", "other", "other"],
    ["draft", "a", "user", "sales"],
  ])
    add.run(
      record,
      branch,
      author,
      JSON.stringify({
        contractType: "cash",
        buyer: record,
        formSellerId: seller,
        customerPhoto: photo,
      }),
      record === "draft" ? null : "2026-08-20 12:00:00+00",
    );
  const lookup = { company: "bakheet" };
  let rows;
  const watched = {
    ...db,
    prepare(sql) {
      const st = db.prepare(sql);
      if (!sql.includes("contract_private__sales_forms s JOIN app__companies"))
        return st;
      return {
        bind(...params) {
          return {
            all() {
              const r = st.bind(...params).all();
              rows = r.results;
              return r;
            },
          };
        },
      };
    },
  };
  const list = async (who) =>
    (await formsList(watched, who, lookup)).map((x) => x.id).sort();
  assert.deepEqual(await list("manager"), ["draft", "one", "three", "two"]);
  assert.ok(JSON.stringify(rows).length < 5000);
  assert.deepEqual(await list("sales"), ["one"]);
  assert.deepEqual(await list("reader"), ["one", "two"]);
  assert.deepEqual(await list("hr"), ["one", "three", "two"]);
  assert.deepEqual(await list("other"), ["three"]);
  const read = (actor, id) => formDetail(watched, actor, { ...lookup, id });
  assert.equal((await read("hr", "one")).data.customerPhoto, photo);
  assert.equal(rows.length, 1);
  assert.equal((await read("sales", "one")).data.customerPhoto, photo);
  await assert.rejects(read("hr", "draft"), { status: 403 });
  await assert.rejects(read("reader", "three"), { status: 403 });
  await assert.rejects(read("sales", "two"), { status: 403 });
});

test("form pagination preserves every row across equivalent timestamp formats and honours Baghdad month", async (t) => {
  const { q, db } = setup(t);
  const add = q.prepare(`INSERT INTO contract_private__sales_forms
    (id,company_id,branch_id,author,data,version,changed,published,created_at,first_release)
    VALUES (?, 'co','a','sales','{"buyer":"تجربة"}',1,?,?,?,?)`);
  const short = "2026-12-31 21:00:00.123+00";
  const full = "2026-12-31 21:00:00.123000+00";
  for (let i = 0; i <= 100; i++)
    add.run(
      String(i).padStart(3, "0"),
      i === 0 ? short : full,
      full,
      full,
      full,
    );
  const last = "2026-12-31 20:59:59.999999+00";
  add.run("earlier", last, last, last, last);
  const query = { company: "bakheet", month: "2027-01" };
  const first = await formsList(db, "reader", query);
  const after = await formsList(db, "reader", {
    ...query,
    before: first.at(-1).changed,
    cursor: first.at(-1).id,
  });
  assert.equal(first.length, 100);
  assert.equal(after.length, 1);
  assert.equal(first[0].id, "000");
  assert.equal(after[0].id, "100");
  assert.deepEqual(
    (await formsList(db, "reader", { ...query, month: "2026-12" })).map(
      (x) => x.id,
    ),
    ["earlier"],
  );
});

test("history lists the last saved snapshot for managers only", async (t) => {
  const { db, call, q, data, id } = setup(t);
  await call("sales", "save", 0);
  await call("sales", "publish", 1);
  await call("sales", "correct", 2, { data: { ...data, buyer: "Published" } });
  q.prepare("UPDATE contract_private__sales_forms SET data=?").run(
    JSON.stringify({ buyer: "Private" }),
  );
  const query = { company: "bakheet", scope: "history" };
  const items = await formsList(db, "manager", query);
  assert.equal(items.length, 1);
  assert.equal(items[0].id, id);
  assert.equal(items[0].buyer, data.buyer);
  assert.deepEqual(await formsList(db, "sales", query), []);
  assert.deepEqual(
    await formsList(db, "manager", {
      ...query,
      before: items[0].changed,
      cursor: id,
    }),
    [],
  );
});
