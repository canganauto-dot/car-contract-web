import { test } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { staging } from "./db.mjs";
import { login } from "../worker/auth.mjs";
import { operation } from "../worker/operations.mjs";
import { verifyCode } from "../worker/qr.mjs";
import { recordScan } from "../worker/qr-scans.mjs";

async function setup(t) {
  const DB = staging(t),
    db = DB.db,
    env = { DB, WRITE_MODE: "enabled" };
  const password = crypto.randomUUID();
  db.exec(`
    INSERT INTO auth__users(id,is_sso_user,is_anonymous) VALUES('agent',0,0);
    INSERT INTO app__employees VALUES('agent','وكيل تجريبي',1,CURRENT_TIMESTAMP);
    INSERT INTO contract_private__handles VALUES('agent','testagent');
    INSERT INTO app__company_memberships VALUES('test','agent','staff',1,1,'agent');
    INSERT INTO contract_private__reservations VALUES('archived','test','br','demo','A',1,0,'1',1,2026);
    INSERT INTO contract_private__workspace_records(client_key,version,modified) VALUES('archived',1,CURRENT_TIMESTAMP);
    INSERT INTO contract_private__transfer_prints VALUES('rev',0,'نقل ملكية','unit');
  `);
  db.prepare("UPDATE auth__users SET encrypted_password=?").run(
    bcrypt.hashSync(password, 4),
  );
  const staff = (
    await login(DB, { username: "demofixture", password }, "local")
  ).access_token;
  const agent = (await login(DB, { username: "testagent", password }, "local"))
    .access_token;
  const run = (action, extra = {}, token = staff) =>
    operation(env, { company: "bakheet", action, ...extra }, token, "local");
  function make({
    sheet = "book:0/0",
    branch = "br",
    record = "archived",
    ownership = 1,
    locked = 1,
  } = {}) {
    const id = crypto.randomUUID();
    db.prepare(
      `INSERT INTO public__ownership_qr(id,buyer,vin,company,issued_by,issued_at,branch_id,record_key,sheet_key,approved,hidden_keys,revision,ownership_letter,app_only)
      VALUES(?,'hidden buyer','hidden VIN','bakheet','demo',CURRENT_TIMESTAMP,?,?,?,1,'[]',1,?,?)`,
    ).run(id, branch, record, sheet, ownership, locked);
    return id;
  }
  const count = () =>
    db
      .prepare(
        "SELECT count(*) AS n FROM app__audit_events WHERE action='qr_read'",
      )
      .get().n;
  const history = (before, token) =>
    run("ownership_scans", { id: "unit", before }, token);
  const timeline = async () =>
    (
      await run("read", {
        record: "archived",
        revision: "rev",
        includeTimeline: true,
      })
    ).timeline.filter((e) => e.kind.startsWith("qr_read"));
  return { db, env, staff, agent, run, make, count, history, timeline };
}

test("a supplemental agent can scan out of branch in agent view without gaining contract access",async t=>{
  const {db,run,make,count}=await setup(t);
  const id=make({branch:"br2",record:"transfer-B"});
  assert.equal(await run("qr_read",{id,readAs:"agent"}),null);
  db.exec("INSERT INTO cf_employee_departments VALUES('test','demo','agent')");
  assert.equal(await run("qr_read",{id}),null);
  assert.equal((await run("qr_read",{id,readAs:"agent"})).approved,true);
  assert.equal(count(),1);
  const other=make({branch:"br2",record:"not-a-transfer",ownership:0,sheet:"contract:cash/4"});
  assert.equal(await run("qr_read",{id:other,readAs:"agent"}),null);
  const rows=await run("ownership_list",{readAs:"agent"});
  assert.equal(rows.find(row=>row.id===id).can_change,false);
  assert.ok(!(await run("ownership_list")).some(row=>row.id===id));
});

test("the northern issuer and signer follow the exact QR, including a customer transfer's second sheet",async t=>{
  const {db,run,make,agent}=await setup(t);
  db.exec(`INSERT INTO app__companies(id,code,name,legal_name,active,created_at,shared_brand,brand_profile,plate_company_routing)
    VALUES('cars','bakheet_auto','شركة السيارات','اسم أحدث',1,CURRENT_TIMESTAMP,1,'{"manager":"مدير أحدث"}',1)`);
  const letter=[
    {key:"company",label:"الشركة",value:"شركة السيارات المطبوعة"},
    {key:"manager",label:"المدير المفوض",value:"مدير وقت الطباعة"}
  ];
  for(const customer of [false,true]){
    const page=customer?"100000001":"0",id=make({sheet:customer?"book:12001/"+page:"book:0/0"});
    db.prepare("UPDATE app__revisions SET custom_fields=? WHERE id='rev'").run(JSON.stringify({
      printCompanyId:"bakheet_auto",standaloneBook:customer?"12001":"0",externalBuyer:"الاسم السابق",
      verificationCodes:{[page]:{id}}
    }));
    db.prepare("INSERT INTO contract_private__ownership_letter_content(id,fields) VALUES(?,?)").run(id,JSON.stringify(letter));
    assert.deepEqual(await run("qr_verify",{id}),{locked:true});
    for(const token of [undefined,agent]){
      const info=await run("qr_read",{id},token);
      assert.equal(info.brand.printedName,letter[0].value);
      assert.equal(info.staffFields.find(f=>f.key==="manager").value,letter[1].value);
      assert.equal(info.staffFields.find(f=>f.key==="externalBuyer")?.value,customer?"الاسم السابق":undefined);
      assert.equal(info.fields.find(f=>f.key==="buyer").label,customer?"الزبون الجديد":"المشتري");
    }
    db.prepare("UPDATE public__ownership_qr SET app_only=0,hidden_keys=? WHERE id=?").run('["manager","company","externalBuyer"]',id);
    const hidden=await run("qr_read",{id},agent);
    assert.equal(hidden.brand.printedName,undefined);
    assert.ok(!hidden.staffFields.some(f=>["company","externalBuyer","manager"].includes(f.key)));
    db.prepare("UPDATE public__ownership_qr SET hidden_keys='[]' WHERE id=?").run(id);
    const outside=await run("qr_verify",{id});
    assert.equal(outside.brand.printedName,undefined);
    assert.equal(outside.staffFields,undefined);
    assert.ok(!outside.fields.some(f=>["company","externalBuyer","manager"].includes(f.key)));
    db.prepare("UPDATE public__ownership_qr SET approved=0 WHERE id=?").run(id);
    const revoked=await run("qr_read",{id},agent);
    assert.equal(revoked.brand.printedName,undefined);
    assert.equal(revoked.staffFields,undefined);
  }
});

test("plate fallback is bound to the printed QR and respects hidden, private and revoked fields", async t=>{
  const {db,run,make,agent}=await setup(t);
  const id=make({locked:0}), other=make({locked:0});
  db.prepare("UPDATE app__revisions SET custom_fields=?").run(JSON.stringify({
    standaloneBook:"0",verificationCodes:{0:{id}},bookValues:{plate:"11A12345"},
  }));
  const read=async (code=id,actor=agent)=>{
    const info=await run("qr_read",{id:code},actor);
    return [...info.fields,...(info.staffFields||[])].filter(f=>f.key==="plate").map(f=>f.value);
  };
  assert.deepEqual(await read(),["11A12345"]);
  assert.deepEqual(await read(other),[]);
  assert.ok(!(await run("qr_verify",{id})).fields.some(f=>f.key==="plate"));
  db.prepare("UPDATE public__ownership_qr SET details=? WHERE id=?")
    .run(JSON.stringify([{key:"plate",label:"اللوحة",value:" "}]),id);
  assert.deepEqual(await read(),["11A12345"]);
  assert.equal((await run("qr_verify",{id})).fields[0].value,"11A12345");
  db.prepare("UPDATE public__ownership_qr SET hidden_keys=? WHERE id=?").run('["plate"]',id);
  assert.deepEqual(await read(),[]);
  assert.deepEqual((await run("qr_verify",{id})).fields,[]);
  db.prepare("UPDATE public__ownership_qr SET hidden_keys='[]',approved=0 WHERE id=?").run(id);
  assert.deepEqual(await read(),[]);
});

test("agents recover a legacy transfer plate only from the exact older printed page",async t=>{
  const {db,run,agent,make}=await setup(t);
  const old=make({ownership:0}), current=make({ownership:0}), unrelated=make({ownership:0});
  const data=(id,plate)=>JSON.stringify({standaloneBook:"0",plate,verificationCodes:{0:{id}}});
  db.prepare("UPDATE app__revisions SET custom_fields=? WHERE id='rev'").run(data(old,"11A12345"));
  db.prepare(`INSERT INTO app__revisions(id,company_id,branch_id,contract_id,revision_no,state,lock_version,template_version_id,contract_date,contract_time,date_manually_set,time_manually_set,timezone,company_snapshot,organizer_snapshot,notes,transfer_note,no_warranty,custom_fields,print_options,calculation_version,finalized_by,finalized_at)
    SELECT 'new',company_id,branch_id,contract_id,2,state,lock_version,template_version_id,contract_date,contract_time,date_manually_set,time_manually_set,timezone,company_snapshot,organizer_snapshot,notes,transfer_note,no_warranty,?,print_options,calculation_version,finalized_by,finalized_at FROM app__revisions WHERE id='rev'`)
    .run(data(current,"22B54321"));
  db.exec("UPDATE app__contracts SET current_revision_id='new' WHERE id='doc'");
  const read=id=>run("qr_read",{id},agent);
  assert.equal((await read(old)).staffFields.find(f=>f.key==="plate").value,"11A12345");
  assert.equal((await read(current)).staffFields.find(f=>f.key==="plate").value,"22B54321");
  assert.equal(await read(unrelated),null);
  assert.deepEqual(await run("qr_verify",{id:old}),{locked:true});
});

test("an unflagged printed transfer keeps its own barcode, approval and history", async (t) => {
  const { db, run, make, agent, history } = await setup(t);
  const id = make({ ownership: 0 });
  const other = make({ ownership: 0 });
  db.exec("UPDATE app__contracts SET kind='letter'");
  db.prepare("UPDATE app__revisions SET custom_fields=?").run(
    JSON.stringify({ standaloneBook: "0", verificationCodes: { 0: { id } } }),
  );
  assert.ok((await run("qr_read", { id })).approved);
  await run("qr_read", { id: other });
  const before = db.prepare("SELECT total_changes() AS n").get().n;
  const [row] = (await run("ownership_list", { includeLinks: true })).items;
  assert.equal(row.paper_only, false);
  assert.equal(row.id, id);
  assert.equal(row.approved, true);
  assert.equal(row.last_scan.actor, "موظف تجريبي");
  assert.equal((await history()).rows.length, 1);
  const [view] = await run("ownership_list", {}, agent);
  assert.equal(view.id, id);
  assert.equal(view.can_change, false);
  assert.equal(view.last_scan, undefined);
  assert.equal((await run("ownership_open", { id: "unit" })).pages[0].qr, id);
  assert.equal(db.prepare("SELECT total_changes() AS n").get().n, before);
  assert.deepEqual(await run("qr_verify", { id }, null), { locked: true });
  db.prepare("UPDATE public__ownership_qr SET approved=0 WHERE id=?").run(id);
  const [revoked] = await run("ownership_list");
  assert.equal(revoked.approved, false);
  assert.equal(revoked.paper_only, false);
  db.prepare(
    "UPDATE public__ownership_qr SET archive_removed_at=CURRENT_TIMESTAMP WHERE id=?",
  ).run(id);
  assert.deepEqual(await run("ownership_list"), []);
});

test("a contract attachment uses the issued form index, never another barcode on the same sheet", async (t) => {
  const { db, run, make } = await setup(t);
  const sheet = "contract:cash/0";
  const id = make({ sheet, ownership: 0 });
  make({ sheet, ownership: 0 });
  const newer = make({ sheet });
  db.prepare(
    "UPDATE public__ownership_qr SET issued_at='2099-01-01' WHERE id=?",
  ).run(newer);
  db.prepare(
    "INSERT INTO cf_revision_index(revision_id,fields) VALUES('rev',?)",
  ).run(JSON.stringify({ verificationCodes: { 0: { id } } }));
  const [row] = await run("ownership_list");
  assert.equal(row.id, id);
  assert.equal(row.paper_only, false);
  assert.equal((await run("ownership_open", { id: "unit" })).pages[0].qr, id);
  db.prepare(
    "UPDATE public__ownership_qr SET ownership_letter=1 WHERE id=?",
  ).run(id);
  assert.equal((await run("ownership_list"))[0].id, id);
});

test("no barcode is inferred from an unrelated, unissued or missing code", async (t) => {
  const { db, run, make } = await setup(t);
  make({ ownership: 0 });
  for (const id of [
    null,
    crypto.randomUUID(),
    make({ ownership: 0, branch: "br2" }),
    make({ ownership: 0, record: "different" }),
    make({ ownership: 0, sheet: "book:0/47/0" }),
  ]) {
    db.prepare("UPDATE app__revisions SET custom_fields=?").run(
      JSON.stringify({ verificationCodes: id ? { 0: { id } } : {} }),
    );
    const rows = await run("ownership_list");
    assert.equal(rows.length, 1);
    assert.equal(rows[0].paper_only, true);
    assert.equal(rows[0].can_change, false);
    assert.equal(
      (await run("ownership_open", { id: "unit" })).pages[0].qr,
      null,
    );
  }
});

test("authenticated scan binds the signed-in reader to the printed record, keeping their name after a rename", async (t) => {
  const { db, agent, run, make, count, history, timeline } = await setup(t);
  const id = make(),
    scanId = crypto.randomUUID();
  assert.equal((await run("ownership_list"))[0].last_scan, undefined);
  assert.equal(
    (await run("ownership_open", { id: "unit" })).last_scan,
    undefined,
  );
  assert.equal(count(), 0);
  const p = {
    id,
    scanId,
    actor: "demo",
    name: "forged",
    company: "other",
    branch: "B",
    approved: false,
  };
  const results = await Promise.all([
    run("qr_read", p, agent),
    run("qr_read", p, agent),
  ]);
  assert.equal(count(), 1);
  assert.ok(results.every((r) => r.approved && !("last_scan" in r)));
  const stored = db
    .prepare("SELECT * FROM app__audit_events WHERE action='qr_read'")
    .get();
  assert.equal(stored.actor_id, "agent");
  assert.equal(stored.company_id, "test");
  assert.equal(stored.branch_id, "br");
  assert.equal(stored.entity_id, id);
  assert.equal(stored.request_id, scanId);
  assert.doesNotMatch(stored.detail, /hidden|forged/);
  db.exec(
    "UPDATE app__employees SET display_name='بعد التعديل' WHERE id='agent'",
  );
  const latest = {
    actor: "وكيل تجريبي",
    at: stored.occurred_at,
    approved: true,
  };
  assert.ok(Number.isFinite(Date.parse(latest.at)));
  assert.deepEqual((await run("ownership_list"))[0].last_scan, latest);
  assert.deepEqual(
    (await run("ownership_open", { id: "unit" })).last_scan,
    latest,
  );
  assert.deepEqual(
    (await run("document_page", { mode: "archive" })).rows[0].last_scan,
    latest,
  );
  assert.deepEqual((await run("list"))[0].last_scan, latest);
  assert.deepEqual((await history()).rows, [latest]);
  assert.deepEqual(
    (await timeline()).map((r) => [r.kind, r.actor]),
    [["qr_read", latest.actor]],
  );
  assert.equal(count(), 1);
  await run("qr_read", { id, scanId });
  assert.equal(count(), 2, "different employee, same request id");
  db.exec("UPDATE public__ownership_qr SET approved=0,revision=revision+1");
  assert.equal((await run("qr_read", { id }, agent)).approved, false);
  assert.equal(count(), 3);
  const recent = (await history()).rows;
  assert.deepEqual(
    recent.map((x) => x.actor),
    ["بعد التعديل", "موظف تجريبي", latest.actor],
  );
  assert.equal(recent[0].approved, false);
  assert.ok(
    (await timeline()).some(
      (r) => r.kind === "qr_read_rejected" && r.actor === "بعد التعديل",
    ),
  );
});

test("a public code records a signed-in colleague from another branch without exposing the archive", async (t) => {
  const { run, make, count, db } = await setup(t);
  const id = make({ locked: 0, branch: "br2", record: "public" });
  assert.ok((await run("qr_verify", { id }, null)).approved);
  assert.equal(count(), 0);
  assert.ok((await run("qr_read", { id })).approved);
  assert.equal(count(), 1);
  const read = db
    .prepare(
      "SELECT actor_id,branch_id FROM app__audit_events WHERE action='qr_read'",
    )
    .get();
  assert.equal(read.actor_id, "demo");
  assert.equal(read.branch_id, "br2");
  await assert.rejects(run("ownership_scans", { id }), { status: 403 });
  assert.ok(!(await run("ownership_list")).some((row) => row.id === id));
});

test("invalid, anonymous, locked, deleted and read-only checks cannot create or expose a named scan", async (t) => {
  const { env, db, agent, run, make, count, history } = await setup(t);
  const id = make(),
    other = make({ branch: "br2", record: "other" }),
    pub = make({ locked: 0, record: "public" });
  const external = await run(
    "qr_verify",
    { id: pub, actor: "demo", scanId: crypto.randomUUID() },
    null,
  );
  assert.ok(external.approved);
  assert.deepEqual(await run("qr_verify", { id }, null), { locked: true });
  assert.equal(await run("qr_read", { id: other }), null);
  assert.equal(await run("qr_read", { id: "not a code" }), null);
  assert.equal(await run("qr_read", { id: crypto.randomUUID() }), null);
  await assert.rejects(run("qr_read", { id, scanId: "spoof" }), {
    status: 400,
  });
  await assert.rejects(run("qr_read", { id }, null), { status: 401 });
  await verifyCode(env.DB, id, "demo");
  env.WRITE_MODE = "disabled";
  assert.ok((await run("qr_read", { id })).approved);
  assert.equal(count(), 0);
  env.WRITE_MODE = "enabled";
  await run("qr_read", { id }, agent);
  assert.equal(count(), 1);
  assert.equal(
    (await run("ownership_list", {}, agent)).find((r) => r.id === id).last_scan,
    undefined,
  );
  assert.equal(
    (await run("ownership_open", { id: "unit" }, agent)).last_scan,
    undefined,
  );
  await assert.rejects(history(null, agent), { status: 403 });
  await assert.rejects(run("ownership_scans", { id: other }), { status: 403 });
  await assert.rejects(history("bad"), { status: 400 });
  db.prepare(
    "UPDATE public__ownership_qr SET archive_removed_at=CURRENT_TIMESTAMP WHERE id=?",
  ).run(id);
  assert.equal(await run("qr_read", { id }), null);
  assert.equal(count(), 1);
  await assert.rejects(history(), { status: 403 });
});

test("a two-page transfer retains both reads in one archive unit and paginates without duplicates", async (t) => {
  const { db, agent, run, make, count, history } = await setup(t);
  const first = make({ sheet: "book:12001/12001" }),
    second = make({ sheet: "book:12001/0" });
  db.exec(
    "UPDATE app__contracts SET kind='letter'; INSERT INTO contract_private__transfer_prints VALUES('rev',12001,'نقل ملكية من زبون لآخر','letter')",
  );
  db.prepare("UPDATE app__revisions SET custom_fields=?").run(
    JSON.stringify({
      standaloneBook: "12001",
      verificationCodes: { 12001: { id: first }, 0: { id: second } },
    }),
  );
  for (let i = 0; i < 26; i++)
    await run(
      "qr_read",
      { id: i === 25 ? second : first, scanId: crypto.randomUUID() },
      i === 25 ? agent : undefined,
    );
  assert.equal(count(), 26);
  const rows = await run("ownership_list");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].unit_id, "letter");
  assert.equal(rows[0].last_scan.actor, "وكيل تجريبي");
  db.exec("UPDATE app__branch_memberships SET role='branch_manager' WHERE employee_id='demo'");
  const summary=await run("ownership_list",{overview:true,bulk:true,includeLinks:true});
  assert.deepEqual(summary.items.map(r=>[r.id,r.scanned]),[[rows[0].id,true]]);
  const one = await run("ownership_scans", { id: "letter" });
  assert.equal(one.more, true);
  assert.equal(one.rows.length, 25);
  assert.equal(one.rows[0].actor, "وكيل تجريبي");
  await run("qr_read", { id: first });
  const two = await run("ownership_scans", {
    id: "letter",
    before: one.before,
  });
  assert.deepEqual([two.rows.length, two.more, two.before], [1, false, null]);
  await assert.rejects(history(), { status: 403 });
});

test("legacy transfers match the sheet segment, and a concurrent revision change cannot silently lose a read", async (t) => {
  const { env, db, run, make, count } = await setup(t);
  const first = make({ sheet: "book:12001/12001" });
  const second = make({ sheet: "book:12001/0" });
  const unrelated = make({ sheet: "book:12001/47/0" });
  db.exec(
    "UPDATE app__contracts SET kind='letter'; INSERT INTO contract_private__transfer_prints VALUES('rev',12001,'نقل ملكية من زبون لآخر','letter')",
  );
  db.prepare("UPDATE app__revisions SET custom_fields=?").run(
    JSON.stringify({
      standaloneBook: "12001",
      verificationCodes: { 12001: { id: first } },
    }),
  );
  await run("qr_read", { id: unrelated });
  assert.equal(
    (await run("ownership_list")).find((r) => r.unit_id === "letter").last_scan,
    undefined,
  );
  assert.deepEqual((await run("ownership_scans", { id: "letter" })).rows, []);
  await run("qr_read", { id: second });
  assert.equal((await run("ownership_scans", { id: "letter" })).rows.length, 1);
  const old = db
    .prepare(
      "SELECT *, 'test' AS company_id,'rev' AS current_revision_id FROM public__ownership_qr WHERE id=?",
    )
    .get(second);
  db.prepare(
    "UPDATE public__ownership_qr SET approved=0,revision=revision+1 WHERE id=?",
  ).run(second);
  await assert.rejects(recordScan(env.DB, "demo", crypto.randomUUID(), old), {
    status: 409,
  });
  assert.equal(count(), 2);
});

test("separate attachment, book and contract codes cannot borrow each other's scan or another branch's history", async (t) => {
  const { db, agent, run, make, history } = await setup(t);
  const id = make(),
    extra = make({ sheet: "book:12/12", ownership: 0 }),
    different = make({ branch: "br2", record: "archived" });
  db.prepare("UPDATE app__revisions SET custom_fields=?").run(
    JSON.stringify({
      verificationCodes: { 0: { id }, 12: { id: extra }, 8: { id: different } },
    }),
  );
  await run("qr_read", { id: different }, agent);
  assert.deepEqual((await history()).rows, []);
  assert.equal(
    (await run("document_page", { mode: "archive" })).rows[0].last_scan,
    undefined,
  );
  await run("qr_read", { id: extra });
  assert.deepEqual((await history()).rows, []);
  assert.equal(
    (await run("document_page", { mode: "archive" })).rows[0].last_scan.actor,
    "موظف تجريبي",
  );
  db.exec(
    `INSERT INTO contract_private__branch_document_defaults VALUES('br','{"archive":false}',1)`,
  );
  await assert.rejects(history(), { status: 403 });
  assert.deepEqual((await run("document_page", { mode: "archive" })).rows, []);
});

test("dashboard transfer summaries page without links, suppress details and honor access changes",async t=>{
  const {db,run,make,agent}=await setup(t);
  const options={overview:true,bulk:true,includeLinks:true};
  await assert.rejects(run("ownership_list",options),{status:403});
  db.exec("UPDATE app__branch_memberships SET role='branch_manager' WHERE employee_id='demo'");
  const first=make();
  await run("qr_read",{id:first});
  for(let i=0;i<500;i++)make({record:"legacy-"+i});
  make({branch:"br2",record:"outside"});
  const page=await run("ownership_list",options);
  assert.equal(page.items.length,500);
  assert.ok(!page.links);
  const last=page.items.at(-1);
  const next={...options,before:last.issued_at,cursor:last.id,scope:page.scope};
  const more=await run("ownership_list",next);
  const all=[...page.items,...more.items];
  assert.equal(all.length,501);
  assert.equal(new Set(all.map(r=>r.id)).size,501);
  assert.equal(all.filter(r=>r.scanned).length,1);
  assert.equal(all.find(r=>r.id===first).scanned,true);
  assert.deepEqual(Object.keys(all[0]).sort(),["branch","id","issued_at","scanned"]);
  await assert.rejects(run("ownership_list",options,agent),{status:403});
  db.exec("INSERT INTO app__branch_memberships VALUES('test','br2','demo','employee',1)");
  assert.deepEqual((await run("ownership_list",next)).items.map(row=>row.id),more.items.map(row=>row.id));
  db.exec("UPDATE app__branch_memberships SET role='branch_manager' WHERE branch_id='br2' AND employee_id='demo'");
  assert.deepEqual(await run("ownership_list",next),{scopeChanged:true});
});
