import { staging } from "./db.mjs";
import { issue } from "../worker/issue.mjs";
import { review } from "../worker/review.mjs";
import { agencies } from "../worker/agencies.mjs";
import { assignSeller, changeForm } from "../worker/form-changes.mjs";
import { readDocument, revisionData } from "../worker/archive.mjs";
import { repeat } from "../worker/repeat.mjs";
import { reserve } from "../worker/numbers.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const seller = "11111111-1111-4111-8111-111111111111";
const p = {
  action: "issue",
  record: "new",
  version: 0,
  company: "bakheet",
  data: {
    contractType: "cash",
    number: "2",
    numberBranch: "A",
    companyId: "bakheet",
    recordId: "new",
    buyer: "تجريبي",
    formSellerId: seller,
    vin: "AA1",
    cashReceived: "500",
    total: "500",
    contractDate: "2026-12-19",
    formFees: "525",
  },
  config: {
    design: { payload: "نص".repeat(50000) },
    issuedOwnershipPages: [{ id: 0, name: "نقل ملكية" }],
  },
  confirmedPrint: true,
  printRequest: crypto.randomUUID(),
};
function setup(t) {
  const db = staging(t);
  db.db.exec(`
 INSERT INTO auth__users(id,is_sso_user,is_anonymous) VALUES('${seller}',0,0);
 INSERT INTO app__employees VALUES('${seller}','بائع تجريبي',1,CURRENT_TIMESTAMP);
 INSERT INTO app__company_memberships VALUES('test','${seller}','staff',1,1,'sales');
 INSERT INTO app__branch_memberships VALUES('test','br','${seller}','employee',1);
 INSERT INTO contract_private__reservations VALUES('new','test','br','demo','A',2,0,'2',0,2026);
 `);
  return db;
}
test("a restricted branch checks the printed company at reservation, form save and issue without hiding past issues", async t=>{
  const db=setup(t);
  db.db.exec(`INSERT INTO app__companies(id,code,name,legal_name,active,created_at,shared_brand,brand_profile,plate_company_routing)
    VALUES('second','imad','عماد','شركة عماد',1,CURRENT_TIMESTAMP,1,'{}',1);
    INSERT INTO contract_private__branch_document_defaults VALUES('br','{"brand:imad":true,"brand:bakheet":false}',1);`);
  await assert.rejects(reserve(db,"demo",{company:"bakheet",branch:"A",mode:"claim",record:"elsewhere",document:{contractType:"cash"}}),{status:403});
  const form={action:"form_save",company:"bakheet",id:crypto.randomUUID(),version:0,branch:"A",data:p.data};
  await assert.rejects(changeForm(db,"demo",form),{status:403});
  await assert.rejects(issue(db,"demo",p),{status:403});
  const data={...p.data,printCompanyId:"imad"};
  assert.equal((await changeForm(db,"demo",{...form,data})).version,1);
  const receipt=await issue(db,"demo",{...p,data});
  assert.ok(receipt.revision);
  db.db.exec(`UPDATE contract_private__branch_document_defaults SET rules='{"brand:bakheet":true}' WHERE branch_id='br'`);
  const row=db.db.prepare("SELECT * FROM app__revisions WHERE id=?").get(receipt.revision);
  assert.equal((await revisionData(db,row)).printCompanyId,"imad");
});
test("reprinting a Mosul sale under a different brand sends the one pending agency to the printed company",async t=>{
  const db=setup(t);
  db.db.exec(`
    UPDATE app__branches SET name='الموصل',code='الموصل' WHERE id='br';
    UPDATE contract_private__reservations SET branch_name='الموصل' WHERE branch_id='br';
    INSERT INTO app__companies(id,code,name,legal_name,active,created_at,shared_brand,brand_profile,plate_company_routing)
     VALUES('auto','bakheet_auto','شركة السيارات','شركة السيارات',1,CURRENT_TIMESTAMP,1,'{}',1);
    INSERT INTO app__branches(id,company_id,code,name,active) VALUES('n','auto','الموصل','الموصل',1);
    INSERT INTO app__company_memberships VALUES('auto','demo','administrator',1,1,'management');
    UPDATE app__company_memberships SET role='administrator' WHERE employee_id='demo';
    INSERT INTO contract_private__branch_document_defaults VALUES('br','{"brand:bakheet":true,"brand:bakheet_auto":true}',1);
  `);
  const list=registry=>agencies(db,"demo",{workspace:"bakheet",registry,action:"agency_list"});
  let baseRevision;
  for(const printCompanyId of ["bakheet","bakheet_auto","bakheet"]){
    const request={...p,printRequest:crypto.randomUUID(),baseRevision,layoutFrom:baseRevision,
      data:{...p.data,printCompanyId,numberBranch:"الموصل"}};
    const result=await issue(db,"demo",request);
    assert.equal((await issue(db,"demo",request)).revision,result.revision);
    baseRevision=result.revision;
    const north=printCompanyId==="bakheet_auto";
    assert.equal((await list(north?"regular":"bakheet_auto")).items.length,0);
    const items=(await list(north?"bakheet_auto":"regular")).items;
    assert.deepEqual(items.map(i=>[i.branch,i.company,i.vin]),[["الموصل",printCompanyId,p.data.vin]]);
  }
});
test("replayed print preserves a single form, receipt, schedule, transfer, and agency item", async (t) => {
  const db = setup(t);
  const first = await issue(db, "demo", p);
  assert.equal(first.formPublishedNow, true);
  const retry = await issue(db, "demo", p);
  assert.equal(retry.revision, first.revision);
  assert.equal(retry.formPublishedNow, undefined);
  for (const table of [
    "contract_private__issued_forms",
    "contract_private__sales_forms",
    "contract_private__print_confirmations",
    "contract_private__agency_items",
    "contract_private__transfer_prints",
    "app__payment_schedule",
  ])
    assert.equal(
      db.db.prepare("select count(*) n from " + table).get().n,
      1,
      table,
    );
  const rev = db.db
    .prepare("select * from app__revisions where id=?")
    .get(first.revision);
  const fields = await revisionData(db, rev);
  assert.equal(fields.buyer, p.data.buyer);
  assert.equal(fields.formSellerName, "بائع تجريبي");
  const read = await readDocument(db, "demo", {
    ...p,
    revision: first.revision,
  });
  assert.deepEqual(read.config, p.config);
  await assert.rejects(
    issue(db, "demo", { ...p, data: { ...p.data, buyer: "آخر" } }),
    { status: 409 },
  );
});
test("republishing twice updates an old print without reissuing or losing its form, signed file or selected pages", async t => {
  const db = setup(t);
  const first = await issue(db, "demo", p);
  const one = sql => db.db.prepare(sql).get();
  const saved = () => db.db.prepare("SELECT id,issued_form_id,custom_fields,company_snapshot,content_sha256 FROM app__revisions WHERE id=?").get(first.revision);
  const revisionCount = one("SELECT count(*) n FROM app__revisions").n;
  const original = saved();
  const printBuild = "a".repeat(64), baseHash = "f".repeat(64);
  db.db.exec(`INSERT INTO auth__users(id,is_sso_user,is_anonymous) VALUES('manager',0,0);
    INSERT INTO app__employees VALUES('manager','مدير تجريبي',1,CURRENT_TIMESTAMP);
    INSERT INTO app__company_memberships VALUES('test','manager','administrator',1,1,'contracts');`);
  db.db.prepare("INSERT INTO app__documents VALUES('doc','test','br',?,'signed_pdf',1,'signed.pdf','hash',12,'application/pdf',1,'demo',CURRENT_TIMESTAMP)")
    .run(first.revision);
  db.db.prepare("INSERT INTO contract_private__print_seeds VALUES(?,?,CURRENT_TIMESTAMP)")
    .run(printBuild,JSON.stringify({config:{design:{payload:"x".repeat(90000)}},hashes:{"*":baseHash}}));
  let expected = "0";
  for (const name of ["first", "second"]) {
    const result = await review(db, "manager", {
      action:"publish",company:p.company,scope:"book:50",expected,printBuild,baseHash,
      layout:{pages:[{id:50,name,nodes:[]}]},
    });
    expected = result.revision;
    const read = await readDocument(db,"demo",{...p,revision:first.revision});
    assert.equal(read.config.design.documentLayouts["book:50"].pages[0].name, name);
    assert.deepEqual(read.config.issuedOwnershipPages,p.config.issuedOwnershipPages);
    assert.deepEqual(saved(),original);
    assert.equal(one("SELECT object_key FROM app__documents").object_key,"signed.pdf");
    assert.equal(one("SELECT count(*) n FROM app__revisions").n,revisionCount);
    assert.equal(one("SELECT count(*) n FROM contract_private__print_layouts").n,1);
    assert.equal(one("SELECT count(DISTINCT digest) n FROM cf_payload").n,1);
    assert.equal(one("SELECT count(*) n FROM app__template_versions v JOIN app__templates t ON v.template_id=t.id WHERE t.template_key='book:50'").n,1);
    assert.equal(one("SELECT count(*) n FROM pragma_foreign_key_check").n,0);
  }
  const legacy = await issue(db,"demo",{...p,printRequest:crypto.randomUUID(),baseRevision:first.revision});
  assert.equal(legacy.revision,first.revision);
  assert.equal(one("SELECT count(*) n FROM contract_private__print_layouts").n,1);
  assert.equal((await issue(db,"demo",p)).revision,first.revision);
});
test("two cash contracts can print the same manual label without replacing either archive record",async t=>{
  const db=setup(t);
  const first=await issue(db,"demo",p);
  db.db.exec("INSERT INTO contract_private__reservations VALUES('second','test','br','demo','A',3,0,'3',0,2026)");
  const record="second";
  const edited=await reserve(db,"demo",{company:p.company,branch:"A",record,mode:"edit",expected:"3",label:"2"});
  assert.equal(edited.number,"2");
  const other={...p,record,printRequest:crypto.randomUUID(),data:{...p.data,recordId:record,buyer:"مشتري آخر",vin:"BB2"}};
  const second=await issue(db,"demo",other);
  assert.notEqual(first.revision,second.revision);
  const archive=await documents(db,"demo",{mode:"archive",collection:"contracts",company:p.company});
  for(const doc of [p,other]){
    const {data}=archive.rows.find(row=>row.record===doc.record);
    assert.equal(data.number,"2");
    assert.equal(data.buyer,doc.data.buyer);
    assert.equal(data.vin,doc.data.vin);
  }
});
test("replacing a printed copy preserves prior data and the old signed-file source", async (t) => {
  const db = setup(t);
  const first = await issue(db, "demo", p);
  const other = await issue(db, "demo", {
    ...p,
    printRequest: crypto.randomUUID(),
    data: { ...p.data, buyer: "اسم جديد" },
    baseRevision: first.revision,
    layoutFrom: first.revision,
    config: { fixed: { x: 7 } },
  });
  assert.notEqual(first.revision, other.revision);
  assert.equal(other.formUpdatedNow, true);
  const read = await readDocument(db, "demo", {
    ...p,
    revision: other.revision,
  });
  assert.equal(read.config.fixed.x, 7);
  const current = db.db.prepare("SELECT * FROM app__revisions WHERE id=?").get(other.revision);
  assert.equal((await revisionData(db, current)).buyer, "اسم جديد");
  assert.equal(read.history[0].data.buyer, p.data.buyer);
  assert.equal((await issue(db, "demo", p)).superseded, true);
  assert.equal(
    db.db
      .prepare(
        "select count(*) n from contract_private__trash where kind='revision'",
      )
      .get().n,
    1,
  );
});
test("a seller reassignment on the form survives a replacement from an older contract", async (t) => {
  const db = setup(t);
  const first = await issue(db, "demo", p);
  const otherSeller = crypto.randomUUID();
  db.db.exec(`
    INSERT INTO auth__users(id,is_sso_user,is_anonymous) VALUES('${otherSeller}',0,0);
    INSERT INTO app__employees VALUES('${otherSeller}','البائع الجديد',1,CURRENT_TIMESTAMP);
    INSERT INTO app__company_memberships VALUES('test','${otherSeller}','staff',1,1,'sales');
    INSERT INTO app__branch_memberships VALUES('test','br','${otherSeller}','employee',1);
    UPDATE app__company_memberships SET role='administrator' WHERE employee_id='demo';
  `);
  const form = db.db.prepare("SELECT id,version FROM contract_private__sales_forms").get();
  await assignSeller(db, "demo", { ...form, company: p.company, seller: otherSeller });
  db.db.exec("UPDATE app__company_memberships SET role='staff' WHERE employee_id='demo'");
  const replacement = await issue(db, "demo", {
    ...p, printRequest: crypto.randomUUID(), baseRevision: first.revision,
    data: { ...p.data, buyerPhone: "07700000000" },
  });
  const row = db.db.prepare("SELECT * FROM contract_private__sales_forms").get();
  assert.equal(replacement.formUpdatedNow, true);
  assert.equal(row.author_label, "البائع الجديد");
  assert.equal(JSON.parse(row.data).formSellerId, otherSeller);
  assert.equal(JSON.parse(row.data).formSellerName, "البائع الجديد");
  assert.equal(JSON.parse(row.data).buyerPhone, "07700000000");
  assert.deepEqual(replacement.linkedSeller,{id:otherSeller,name:"البائع الجديد"});
  const stored=async revision=>revisionData(db,db.db.prepare("SELECT * FROM app__revisions WHERE id=?").get(revision));
  assert.equal((await stored(first.revision)).formSellerId, seller);
  assert.equal((await stored(replacement.revision)).formSellerId, otherSeller);
});
test("an unsuccessful replacement rolls back the form, history, alerts and archive source together", async (t) => {
  const db = setup(t);
  const first = await issue(db, "demo", p);
  const snapshot = () => ["sales_forms","form_sources","form_history","form_alerts","agency_items"]
    .map(name => db.db.prepare("SELECT * FROM contract_private__" + name).all());
  const before = snapshot();
  db.db.exec("CREATE TRIGGER abort_revision BEFORE INSERT ON app__revisions BEGIN SELECT RAISE(ABORT,'print interrupted'); END;");
  await assert.rejects(issue(db, "demo", {
    ...p, printRequest: crypto.randomUUID(), baseRevision: first.revision,
    data: { ...p.data, buyer: "تغيير لم يكتمل", formFees: "300" },
  }), /print interrupted/);
  assert.deepEqual(snapshot(), before);
});
test("legacy reprint confirmations cannot publish private forms or write to the archive", async (t) => {
  const db = setup(t);
  const issued = await issue(db, "demo", { ...p, confirmedPrint: false });
  assert.ok(issued.formSaved);
  assert.ok(!issued.formPublished);
  const changes=()=>db.db.prepare("select total_changes() as n").get().n;
  const before=changes();
  const confirmation = {
    ...p,
    action: "confirm_archive_print",
    revision: issued.revision,
    data: { buyer: "tampered" },
  };
  for (let i=0;i<2;i++)
    assert.deepEqual(await issue(db, "demo", confirmation), { revision: issued.revision, alreadyArchived: true });
  await assert.rejects(issue(db, "demo", { ...confirmation,revision:crypto.randomUUID() }), { status:409 });
  await assert.rejects(issue(db, seller, confirmation), { status:403 });
  assert.equal(changes(),before);
  assert.equal(db.db.prepare("select published from contract_private__sales_forms").get().published,null);
  assert.equal(
    JSON.parse(
      db.db.prepare("select data from contract_private__sales_forms").get()
        .data,
    ).buyer,
    p.data.buyer,
  );
});
test("missing seller, forbidden role, stale reservation and invalid totals leave no partial record", async (t) => {
  const db = setup(t);
  await assert.rejects(issue(db, seller, p), { status: 403 });
  await assert.rejects(
    issue(db, "demo", { ...p, data: { ...p.data, number: "3" } }),
    { status: 409 },
  );
  for (const patch of [
    { total: "0" },
    { formSellerId: "" },
    { contractDate: "2026-02-31" },
  ])
    await assert.rejects(
      issue(db, "demo", { ...p, data: { ...p.data, ...patch } }),
      { status: 400 },
    );
  assert.equal(
    db.db.prepare("select issued from contract_private__reservations").get()
      .issued,
    0,
  );
});
test("multi-page transfer is one unit with no sales form", async (t) => {
  const db = setup(t);
  const data = {
    ...p.data,
    standaloneBook: 12001,
    bookTitle: "نقل ملكية من زبون إلى آخر",
  };
  const config = {
    issuedOwnershipPages: [
      { id: 12001, name: data.bookTitle },
      { id: 0, name: "نقل ملكية" },
    ],
  };
  const result = await issue(db, "demo", { ...p, data, config });
  const units = db.db.prepare("select * from cf_transfer_register").all();
  assert.equal(units.length, 1);
  assert.equal(units[0].revision_id, result.revision);
  assert.deepEqual(JSON.parse(units[0].page_ids), [12001, 0]);
  assert.equal(
    db.db.prepare("select count(*) n from contract_private__sales_forms").get()
      .n,
    0,
  );
});
test("repeat sale is idempotent, price changes require a fresh approval", async (t) => {
  const db = setup(t);
  const first = await issue(db, "demo", p);
  db.db.exec(
    "update contract_private__sales_forms set approved=CURRENT_TIMESTAMP",
  );
  const form = db.db
    .prepare("select id from contract_private__sales_forms")
    .get();
  const input = {
    company: p.company,
    id: form.id,
    action: "repeat_create",
    revision: first.revision,
    record: p.record,
    request: crypto.randomUUID(),
  };
  const next = await repeat(db, "demo", input);
  assert.equal(await repeat(db, "demo", input), next);
  const draft = JSON.parse(
    db.db
      .prepare(
        "select draft from contract_private__workspace_records where client_key=?",
      )
      .get(next).draft,
  );
  const deal = { ...draft, total: "600", cashReceived: "600" };
  const payload = {
    ...p,
    record: next,
    version: 1,
    data: deal,
    printRequest: crypto.randomUUID(),
  };
  await assert.rejects(issue(db, "demo", payload), { status: 409 });
  await assert.rejects(
    reserve(db, "demo", {
      company: p.company,
      branch: "A",
      record: next,
      mode: "verify",
      number: deal.number,
      deal,
    }),
    { status: 409 },
  );
  db.db.exec(
    "update app__branch_memberships set role='branch_manager' where employee_id='demo'",
  );
  const rows = await repeat(db, "demo", { ...input, action: "repeat_list" });
  const pending = rows.find((v) => v.record === next).pending;
  assert.equal(pending.price, "600");
  await repeat(db, "demo", {
    ...input,
    record: next,
    action: "repeat_approve",
    terms: pending,
  });
  Object.assign(deal,await reserve(db,"demo",{
    company:p.company,branch:"A",record:next,mode:"print_number",deal,
  }));
  assert.ok((await issue(db, "demo", payload)).revision);
  const source = db.db.prepare("SELECT approved,data FROM contract_private__sales_forms WHERE id=?").get(form.id);
  assert.ok(source.approved);
  assert.equal(JSON.parse(source.data).total, p.data.total);
});

import { documents } from "../worker/archive.mjs";
import { editorLink } from "../worker/forms.mjs";
test("a contract editor cannot offer publication from an archive after branch archive rights are removed", async (t) => {
  const db = setup(t);
  await issue(db, "demo", p);
  const link = () =>
    editorLink(db, "demo", { company: p.company, editorRecord: p.record });
  assert.equal((await link()).published, true);
  db.db.exec(
    `INSERT INTO contract_private__branch_document_defaults VALUES('br','{"archive":false}',1)`,
  );
  await assert.rejects(link(), { status: 403 });
  assert.deepEqual(
    (await documents(db, "demo", { company: p.company, mode: "archive" })).rows,
    [],
  );
});
test("document picker restricts forms to the selected active branch and the draft owner", async (t) => {
  const db = setup(t);
  db.db
    .exec(`INSERT INTO app__branch_memberships VALUES('test','br2','demo','employee',1);
    INSERT INTO contract_private__sales_forms(id,company_id,branch_id,author,data,version,changed,created_at,editor_origin)
    VALUES('alpha','test','br','demo','{"buyer":"A"}',1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,0),
    ('beta','test','br2','demo','{"buyer":"B"}',1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,0),
    ('other','test','br','${seller}','{"buyer":"Other"}',1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,0)`);
  const list = async (branch) =>
    (
      await documents(db, "demo", {
        company: "bakheet",
        mode: "picker",
        branch,
      })
    ).rows
      .map((x) => x.record)
      .sort();
  assert.deepEqual(await list(), ["alpha", "beta"]);
  assert.deepEqual(await list("B"), ["beta"]);
  db.db.exec(
    "UPDATE app__branch_memberships SET active=0 WHERE branch_id='br2'",
  );
  assert.deepEqual(await list("B"), []);
});

test("a changed edition or fixed print setting creates a distinct reprint", async (t) => {
  const db = setup(t);
  let baseRevision;
  for (const [n, label] of [
    [1, "one"],
    [2, "two"],
    [2, "three"],
  ]) {
    const digest = Buffer.alloc(32, n),
      designVersion = String(n).repeat(64) + ":0";
    db.db
      .prepare(
        "INSERT OR IGNORE INTO contract_private__print_layouts VALUES(?,?,?)",
      )
      .run("test", digest, JSON.stringify({ design: { name: "V" + n } }));
    db.db
      .prepare(
        "INSERT OR IGNORE INTO contract_private__print_editions VALUES(?,?,?)",
      )
      .run("test", designVersion, digest);
    const q = {
      ...p,
      baseRevision,
      designVersion,
      config: {
        fixed: { organizer: label },
        issuedOwnershipPages: p.config.issuedOwnershipPages,
      },
      printRequest: crypto.randomUUID(),
    };
    const res = await issue(db, "demo", q);
    assert.notEqual(res.revision, baseRevision);
    assert.equal((await issue(db, "demo", q)).revision, res.revision);
    const read = await readDocument(db, "demo", {
      ...q,
      revision: res.revision,
    });
    assert.equal(read.config.fixed.organizer, label);
    assert.equal(read.config.design.name, "V" + n);
    baseRevision = res.revision;
  }
});
test("archive applies UTC date, branch and microsecond cursor before pagination", async (t) => {
  const db = setup(t);
  const first = await issue(db, "demo", p);
  db.db.exec(
    "INSERT INTO contract_private__reservations VALUES('archived','test','br','demo','A',1,0,'1',1,2026);INSERT INTO contract_private__workspace_records(client_key,version,modified) VALUES('archived',1,CURRENT_TIMESTAMP);UPDATE app__revisions SET finalized_at=CASE WHEN id='rev' THEN '2026-12-19 12:00:00.123001+00' ELSE '2026-12-19 12:00:00.123+00:00' END",
  );
  const query = {
    mode: "archive",
    company: "bakheet",
    size: 1,
    from: "2026-12-19T15:00:00+03:00",
    until: "2026-12-20T00:00:00Z",
  };
  const day = await documents(db, "demo", {
    ...query,
    from: "2026-12-19",
    until: "2026-12-20",
  });
  assert.equal(day.more, true);
  const page = await documents(db, "demo", query);
  assert.equal(page.more, true);
  const [row] = page.rows;
  assert.equal(row.record, "archived");
  const next = await documents(db, "demo", {
    ...query,
    before: row.changed,
    cursor: row.record,
    cursorKind: row.type,
  });
  assert.equal(next.more, false);
  assert.equal(next.rows[0].revision, first.revision);
  for (const extra of [
    { branch: "B" },
    { collection: "letters" },
    { until: "2026-12-19T12:00:00.123Z" },
  ])
    assert.deepEqual(
      (await documents(db, "demo", { ...query, ...extra })).rows,
      [],
    );
});
