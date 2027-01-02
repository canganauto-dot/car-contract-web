import { branchPolicy, canIssue } from "../worker/access.mjs";
import { permissions } from "../worker/management.mjs";
import { editStaff } from "../worker/accounts.mjs";
import { startDiagnostic } from "../worker/diagnostics.mjs";
// Integration checks on the local Worker database only. All identities and forms are synthetic.
import { test } from "node:test";
import assert from "node:assert/strict";
import { staging } from "./db.mjs";
import { repeat } from "../worker/repeat.mjs";
import { review, saveBrand } from "../worker/review.mjs";
import { layouts, templateCatalog, layoutInfo } from "../worker/layouts.mjs";
import { issue } from "../worker/issue.mjs";
import { reserve } from "../worker/numbers.mjs";
import { formFields } from "../worker/form-fields.mjs";
import { changeForm, convertForm } from "../worker/form-changes.mjs";
import { move } from "../worker/move.mjs";
import { documents, listRecords, revisionData } from "../worker/archive.mjs";
import { saveDraft } from "../worker/workspace.mjs";
import { listTrash } from "../worker/trash.mjs";
import { yearAt } from "../worker/numbers.mjs";

const company = "bakheet",
  author = "demo",
  manager = "boss";
const seller = "11111111-1111-4111-8111-111111111111",
  baseHash = "f".repeat(64),
  printBuild = "a".repeat(64);
function setup(t) {
  const db = staging(t);
  db.db.exec(`
    INSERT INTO auth__users(id,is_sso_user,is_anonymous) VALUES('boss',0,0),('${seller}',0,0);
    INSERT INTO app__employees VALUES('boss','مدير تجريبي',1,CURRENT_TIMESTAMP),('${seller}','بائع تجريبي',1,CURRENT_TIMESTAMP);
    INSERT INTO app__company_memberships VALUES('test','boss','administrator',1,1,'management'),('test','${seller}','staff',1,1,'sales');
    INSERT INTO app__branch_memberships VALUES('test','br','${seller}','employee',1);
  `);
  db.db
    .prepare(
      "INSERT INTO contract_private__print_seeds VALUES(?,?,CURRENT_TIMESTAMP)",
    )
    .run(
      printBuild,
      JSON.stringify({ config: { design: {} }, hashes: { "*": baseHash } }),
    );
  return db;
}
function makeIssue(db) {
  db.db.exec(
    "INSERT INTO contract_private__reservations VALUES('case','test','br','demo','A',2,0,'2',0,2025)",
  );
  return {
    company,
    record: "case",
    action: "issue",
    version: 0,
    data: {
      recordId: "case",
      number: "2",
      numberYear: 2025,
      numberBranch: "A",
      companyId: company,
      contractType: "cash",
      buyer: "مثال",
      formSellerId: seller,
      vin: "DEMO",
      cashReceived: "500",
      total: "500",
      contractDate: "2025-12-01",
      formFees: "525",
    },
    config: {
      design: {},
      issuedOwnershipPages: [{ id: 0, name: "نقل ملكية" }],
    },
    confirmedPrint: true,
    printRequest: crypto.randomUUID(),
  };
}
const count = (db, table) =>
  db.db.prepare("SELECT COUNT(*) AS n FROM " + table).get().n;

test("a lost print response and two simultaneous retries do not duplicate financial or archive rows", async (t) => {
  const db = setup(t),
    payload = makeIssue(db);
  const batch = db.batch.bind(db);
  let drop = true;
  db.batch = async (statements) => {
    const res = await batch(statements);
    if (drop && count(db, "contract_private__print_confirmations")) {
      drop = false;
      throw new Error("simulated lost acknowledgement");
    }
    return res;
  };
  await assert.rejects(issue(db, author, payload), /lost acknowledgement/);
  const [a, b] = await Promise.all([
    issue(db, author, payload),
    issue(db, author, payload),
  ]);
  assert.equal(a.revision, b.revision);
  assert.ok(!a.formPublishedNow && !b.formPublishedNow);
  for (const table of [
    "contract_private__print_confirmations",
    "contract_private__issued_forms",
    "contract_private__sales_forms",
    "app__payment_schedule",
    "contract_private__transfer_prints",
    "contract_private__agency_items",
  ])
    assert.equal(count(db, table), 1, table);
});
test("a simultaneous replacement keeps one current contract, both previous versions and the correct stale receipt", async (t) => {
  const db = setup(t),
    p = makeIssue(db);
  const issued = await issue(db, author, p);
  const amendments = ["النسخة أ", "النسخة ب"].map((buyer) => ({
    ...p,
    version: issued.version,
    baseRevision: issued.revision,
    printRequest: crypto.randomUUID(),
    data: { ...p.data, buyer },
  }));
  const results = await Promise.all(
    amendments.map((q, i) => issue(db, i ? manager : author, q)),
  );
  const stored = db.db
    .prepare(
      "select current_revision_id as id from app__contracts where client_key='case'",
    )
    .get();
  assert.equal(results.filter((r) => r.revision === stored.id).length, 1);
  assert.equal(count(db, "contract_private__print_confirmations"), 3);
  const trash = await listTrash(db, manager, { company });
  assert.equal(trash.length, 2);
  const earlier = await issue(db, author, p);
  assert.equal(earlier.superseded, true);
  assert.equal(count(db, "contract_private__sales_forms"), 1);
  const current = db.db.prepare("SELECT version, data FROM contract_private__sales_forms WHERE contract_key='case'").get();
  assert.equal(current.version, 3);
  assert.equal(count(db, "contract_private__form_history"), 2);
  for (const [i, result] of results.entries()) {
    const revision = db.db.prepare("SELECT * FROM app__revisions WHERE id=?").get(result.revision);
    assert.equal((await revisionData(db, revision)).buyer, amendments[i].data.buyer);
    if (result.revision === stored.id)
      assert.equal(JSON.parse(current.data).buyer, amendments[i].data.buyer);
  }
  assert.equal(
    db.db
      .prepare("select count(*) n from app__contracts where client_key='case'")
      .get().n,
    1,
  );
});
test("first print corrects the original sales form once, keeping its seller, photos and separate notes", async (t) => {
  const db = setup(t);
  const pic = crypto.randomUUID(), id = crypto.randomUUID();
  const data = {
    contractType: "exchange", buyer: "الاسم الأول", vin: "NEW", oldVin: "OLD",
    total: "500", deposit: "500", exchangeManual: "1", formFees: "300",
    formSellerId: seller, contractDate: "2026-01-14", exchangeOldDebt: "200",
    formInstallmentNote: "معلومة خاصة بالفورمة", notes: "ملاحظة المبيعات",
    formPhotos: [{ id: pic, kind: "identity" }],
  };
  const sale = { company, id, branch: "A", data };
  await changeForm(db, seller, { ...sale, action: "form_save", version: 0, photoData: { [pic]: "/9j/2Q==" } });
  await changeForm(db, seller, { ...sale, action: "form_publish", version: 1 });
  await changeForm(db, manager, { company, id, action: "form_approve", version: 2, approval_note: "موافق" });
  const { record } = await convertForm(db, author, { company, id, version: 3 });
  const draft = JSON.parse(db.db.prepare("SELECT draft FROM contract_private__workspace_records WHERE client_key=?").get(record).draft);
  assert.equal(draft.number,"");
  const {number}=await reserve(db,author,{company,branch:draft.numberBranch,record,mode:"print_number"});
  const read = () => db.db.prepare("SELECT * FROM contract_private__sales_forms WHERE id=?").get(id);
  const before = read();
  assert.ok(before.approved);
  const print = {
    company, record, action: "issue", version: 1, config: { design: {} },
    confirmedPrint: true, printRequest: crypto.randomUUID(),
    data: { ...draft, number, buyer: "الاسم المصحح", total: "600", deposit: "600", vin: "CORRECT",
      notes: "ملاحظة مصححة\nذمة المركبة القديمة: 200", formFees: "525", formPhotos: [] },
  };
  const result = await issue(db, author, print);
  assert.equal(result.formUpdatedNow, true);
  assert.equal(result.formPublishedNow, undefined);
  const updated = read(), next = JSON.parse(updated.data);
  assert.equal(updated.version, before.version + 1);
  for (const key of ["id", "author", "author_label", "branch_id", "published", "first_release", "contract_key"])
    assert.equal(updated[key], before[key], key);
  assert.equal(updated.approved, null);
  assert.equal(updated.approval_note, null);
  assert.ok(updated.republished_at);
  for (const key of ["buyer", "vin", "total", "deposit", "formFees"]) assert.equal(next[key], print.data[key]);
  for (const key of ["formSellerId", "formInstallmentNote", "exchangeOldDebt", "formPhotos"])
    assert.deepEqual(next[key], data[key]);
  assert.equal(next.notes, "ملاحظة مصححة");
  assert.equal(count(db, "contract_private__form_photos"), 1);
  assert.equal(count(db, "contract_private__sales_forms"), 1);
  assert.equal(db.db.prepare("SELECT receipt FROM contract_private__agency_items WHERE form_id=?").get(id).receipt, result.revision);
  const snapshot = db.db.prepare("SELECT snapshot FROM contract_private__form_history WHERE form_id=? AND action='form_correct'").get(id);
  assert.equal(JSON.parse(snapshot.snapshot).data.buyer, data.buyer);
  assert.equal(JSON.parse(snapshot.snapshot).approved_by, "مدير تجريبي");
  assert.equal((await issue(db, author, print)).formUpdatedNow, undefined);
  assert.deepEqual(read(), updated);
  assert.equal(db.db.prepare("SELECT count(*) n FROM contract_private__form_alerts WHERE kind='updated' AND recipient=?").get(manager).n, 1);
  await changeForm(db, manager, { company, id, action: "form_approve", version: updated.version, approval_note: "موافق مجدداً" });
  const approved = read();
  const same = await issue(db, author, { ...print, printRequest: crypto.randomUUID(), data: { ...print.data, pages: [1], contractTime: "11:30" } });
  assert.equal(same.formUpdatedNow, undefined);
  assert.deepEqual(read(), approved);
});
test("form field serialization retains overrides, attachment metadata, both phases and additional payments", () => {
  const fields = {
    contractType: "exchange",
    buyer: "زبون",
    oldVin: "OLD",
    vin: "NEW",
    plateCompanyMode: "manual",
    plateRegionOverride: "other",
    oldPlateRegionOverride: "north",
    firstAuto: false,
    firstDate: "2028-02-29",
    phaseEnabled: true,
    phaseCount: "5",
    phasePayment: "300",
    phaseSecondCount: "3",
    count: "8",
    payment: "500",
    agencyChoice: "no",
    formFees: "525000",
    formInstallmentNote: "حقل مستقل",
    exchangeOldDebt: "80",
    bookValues: { ex1: "نعم", ex2: false, ex3: 0 },
    formPhotos: [{ id: crypto.randomUUID(), kind: "vin" }],
    customerPhoto: "data:image/jpeg;base64,/9j/AA==",
    extras: [
      { label: "أ", amount: "1,000", date: "2028-06-02", enabled: true },
    ],
  };
  const saved = formFields({
    ...fields,
    recordId: "not a field",
    verificationCodes: { 0: {} },
    signedFile: "sample",
  });
  assert.deepEqual(saved, fields);
  assert.deepEqual(formFields(saved), saved);
  assert.throws(
    () =>
      formFields({
        ...fields,
        formPhotos: Array(25).fill(fields.formPhotos[0]),
      }),
    { status: 400 },
  );
  assert.throws(() => formFields({ ...fields, customerPhoto: "invalid" }), {
    status: 400,
  });
});
test("a form converted in a different numbering year keeps the reservation year in its draft", async (t) => {
  const db = setup(t);
  t.mock.timers.enable({
    apis: ["Date"],
    now: Date.parse("2026-12-31T21:05:00Z"),
  });
  const year = yearAt(new Date());
  assert.equal(year, 2027);
  const p = {
    id: crypto.randomUUID(),
    company,
    branch: "A",
    data: {
      contractType: "exchange",
      buyer: "تجربة",
      vin: "NEW",
      oldVin: "OLD",
      exchangeOldDebt: "200",
      notes: "ملاحظة",
      contractDate: "2025-12-30",
      formFees: "525",
      formSellerId: seller,
      firstAuto: false,
      firstDate: "2026-01-31",
    },
  };
  await changeForm(db, seller, { ...p, action: "form_save", version: 0 });
  await changeForm(db, seller, { ...p, action: "form_publish", version: 1 });
  const conv = await convertForm(db, author, { company, id: p.id, version: 2 });
  const record = db.db
    .prepare(
      "SELECT number_year,draft FROM contract_private__reservations JOIN contract_private__workspace_records USING(client_key) WHERE client_key=?",
    )
    .get(conv.record);
  const draft = JSON.parse(record.draft);
  assert.equal(record.number_year, year);
  assert.equal(draft.notes, "ملاحظة\nذمة المركبة القديمة: 200");
  assert.equal(draft.formSellerId, seller);
  assert.equal(draft.numberYear, record.number_year);
});
test("copying a prior-year issue to another brand reserves only one new number and clears its old code, signature and edit pointer", async (t) => {
  t.mock.timers.enable({
    apis: ["Date"],
    now: Date.parse("2026-12-31T21:05:00Z"),
  });
  const db = setup(t),
    p = makeIssue(db);
  const issued = await issue(db, author, p);
  await saveBrand(db, manager, { brand: { id: "second", name: "تجريبي ٢" } });
  const change = {
    company,
    destination: "second",
    record: p.record,
    changeId: crypto.randomUUID(),
    version: issued.version,
    data: {
      ...p.data,
      rewriteRevision: issued.revision,
      verificationCodes: { 0: { id: "old" } },
      signedFile: "old",
      printCompanyId: company,
    },
  };
  const result = await move(db, author, change);
  assert.equal(result.copied, true);
  assert.deepEqual(await move(db, author, change), result);
  assert.equal(count(db, "contract_private__reservations"), 2);
  const row = db.db
    .prepare(
      "SELECT number_year,draft FROM contract_private__reservations JOIN contract_private__workspace_records USING(client_key) WHERE client_key=?",
    )
    .get(result.record);
  const saved = JSON.parse(row.draft);
  assert.equal(saved.companyId, "second");
  assert.equal(saved.signedFile, undefined);
  assert.deepEqual(saved.verificationCodes, {});
  assert.equal(saved.numberYear, row.number_year);
  assert.equal(saved.rewriteRevision, undefined);
  assert.equal(saved.printCompanyId, undefined);
  const [source] = (
    await documents(db, author, {
      company,
      record: p.record,
      mode: "entry",
      kind: "printed",
    })
  ).rows;
  assert.equal(source.data.number, "2");
  assert.equal(source.data.numberYear, 2025);
  assert.equal(source.revision, issued.revision);
});

test("repeat from an approved form after the Baghdad New Year keeps the source year on the archive and the new year on the draft", async (t) => {
  const db = setup(t),
    p = makeIssue(db);
  t.mock.timers.enable({
    apis: ["Date"],
    now: Date.parse("2025-12-31T20:59:59Z"),
  });
  const issued = await issue(db, author, p);
  db.db.exec(
    "UPDATE contract_private__sales_forms SET approved=CURRENT_TIMESTAMP",
  );
  const { id } = db.db
    .prepare("SELECT id FROM contract_private__sales_forms")
    .get();
  t.mock.timers.tick(1100);
  const input = {
    company,
    id,
    action: "repeat_create",
    revision: issued.revision,
    record: p.record,
    request: crypto.randomUUID(),
  };
  const key = await repeat(db, author, input);
  assert.equal(await repeat(db, author, input), key);
  const current = db.db
    .prepare(
      "SELECT number_year,draft FROM contract_private__reservations JOIN contract_private__workspace_records USING(client_key) WHERE client_key=?",
    )
    .get(key);
  const data = JSON.parse(current.draft);
  assert.equal(current.number_year, 2026);
  assert.equal(data.number, "");
  assert.equal(data.numberYear, current.number_year);
  assert.equal(
    db.db
      .prepare(
        "SELECT number_year FROM contract_private__reservations WHERE client_key='case'",
      )
      .get().number_year,
    2025,
  );
});
test("admins can recover old templates across brands without reviving other entries or bypassing revisions", async (t) => {
  const db = setup(t);
  await saveBrand(db, manager, { brand: { id: "second", name: "تجريبي ٢" } });
  t.mock.timers.enable({
    apis: ["Date"],
    now: Date.parse("2027-01-01T03:15:00Z"),
  });
  const scope = "contract:template-catalog";
  const publish = (expected, retiredTemplates, brand = company) =>
    review(db, manager, {
      action: "publish",
      company: brand,
      scope,
      baseHash,
      printBuild,
      expected,
      layout: {
        pages: [],
        retiredTemplates,
        bookColors: { "book:4": "#113ca3" },
      },
    });
  const start = await layoutInfo(db, manager, {
    action: "layout_revision",
    company,
  });
  const one = await publish(start, ["book:4"]);
  const initial = await layouts(db, author, {
    company: "second",
    layoutVersions: {},
    printBuild,
  });
  assert.equal(initial.layouts[scope].layout.bookColors["book:4"], "#113ca3");
  const unchanged = await layouts(db, author, {
    company,
    layoutVersions: initial.versions,
    printBuild,
  });
  assert.deepEqual(Object.keys(unchanged.layouts), []);
  t.mock.timers.tick(259200000 - 1);
  const restore = await publish(one.revision, []);
  assert.deepEqual(await templateCatalog(db, author, "second"), []);
  t.mock.timers.tick(1);
  const two = await publish(restore.revision, ["book:4"]);
  assert.equal(two.retiredAt["book:4"], Date.now());
  t.mock.timers.tick(259200000 - 1);
  const three = await publish(two.revision, ["book:4", "book:5"], "second");
  assert.equal(three.retiredAt["book:4"], two.retiredAt["book:4"]);
  t.mock.timers.tick(1);
  await assert.rejects(publish(two.revision, ["book:5"]), { status: 409 });
  await assert.rejects(review(db,author,{company,action:"publish",scope,expected:three.revision,
    baseHash,printBuild,layout:{pages:[],retiredTemplates:[]},role:"administrator"}),{status:403});
  assert.deepEqual(await templateCatalog(db, author, company), [
    "book:4",
    "book:5",
  ]);
  const four=await publish(three.revision, ["book:5"]);
  assert.equal(four.retiredAt["book:5"],three.retiredAt["book:5"]);
  assert.deepEqual(await templateCatalog(db, author, "second"), ["book:5"]);
  t.mock.timers.tick(259200000 * 10);
  await publish(four.revision, [], "second");
  assert.deepEqual(await templateCatalog(db, author, company), []);
});
test("designs with equal timestamps pick the higher version for the editor and form field list", async (t) => {
  const db = setup(t);
  t.mock.timers.enable({
    apis: ["Date"],
    now: Date.parse("2026-12-31T21:05:00Z"),
  });
  const scope = "contract:cash";
  const publish = (expected, marker) =>
    review(db, manager, {
      action: "publish",
      company,
      scope,
      baseHash,
      printBuild,
      expected,
      layout: { pages: [{ id: 1, nodes: [] }], paperFields: { marker } },
    });
  const first = await publish("0", "old");
  const latest = await publish(first.revision, "current");
  db.db.exec(
    "UPDATE app__template_versions SET id='same-'||version WHERE template_id=(SELECT id FROM app__templates WHERE template_key='contract:cash')",
  );
  const loaded = await layouts(db, author, {
    company,
    layoutVersions: {},
    printBuild,
  });
  const fields = await layoutInfo(db, author, {
    company,
    action: "paper_fields",
  });
  assert.equal(loaded.revision, latest.revision);
  assert.equal(fields[scope].marker, "current");
  assert.deepEqual(loaded.layouts[scope].layout.paperFields, fields[scope]);
});

test("a stale offline client cannot assign the prior year to an ordinary draft or its printed form, and retrying the same print stays idempotent", async (t) => {
  const db = setup(t),
    p = makeIssue(db);
  db.db.exec(
    "UPDATE contract_private__reservations SET number_year=2027 WHERE client_key='case'",
  );
  p.data.numberYear = 2026;
  p.data.contractDate = "2027-01-01";
  const saved = await saveDraft(db, author, p);
  const raw = db.db
    .prepare(
      "SELECT draft FROM contract_private__workspace_records WHERE client_key='case'",
    )
    .get();
  assert.equal(JSON.parse(raw.draft).numberYear, 2027);
  p.version = saved.version;
  const first = await issue(db, author, p);
  const again = await issue(db, author, p);
  assert.equal(first.revision, again.revision);
  const [entry] = (
    await documents(db, author, {
      company,
      mode: "entry",
      kind: "printed",
      record: "case",
    })
  ).rows;
  assert.equal(entry.data.numberYear, 2027);
  assert.equal(p.data.numberYear, 2026);
});

test("a legacy draft with an absent or stale year gets the reservation year on both read paths without writing back", async (t) => {
  const db = setup(t);
  for (const [i, numberYear] of [undefined, 2026].entries()) {
    const key = "legacy-" + i;
    db.db
      .prepare(
        "INSERT INTO contract_private__reservations VALUES(?,'test','br','demo','A',?,0,?,0,2027)",
      )
      .run(key, i + 1, String(i + 1));
    const raw = JSON.stringify({
      recordId: key,
      companyId: company,
      number: String(i + 1),
      numberYear,
      contractType: "cash",
      numberBranch: "A",
    });
    db.db
      .prepare(
        "INSERT INTO contract_private__workspace_records(client_key,draft,draft_owner,version,modified) VALUES(?,?,?,1,CURRENT_TIMESTAMP)",
      )
      .run(key, raw, author);
    const open = (
      await documents(db, author, {
        company,
        record: key,
        mode: "entry",
        kind: "draft",
      })
    ).rows[0];
    const sync = (await listRecords(db, author, { company })).find(
      (row) => row.record === key,
    );
    assert.equal(open.data.numberYear, 2027);
    assert.equal(sync.draft.numberYear, 2027);
    assert.equal(
      db.db
        .prepare(
          "SELECT draft FROM contract_private__workspace_records WHERE client_key=?",
        )
        .get(key).draft,
      raw,
    );
  }
});

test("changing writing branches clears the old default but preserves archive rights, including in the second brand", async (t) => {
  const db = setup(t);
  await saveBrand(db, manager, { brand: { id: "second", name: "تجريبي ٢" } });
  const staff = {
    company,
    action: "create",
    username: "qa.staff",
    name: "موظف تجريبي",
    role: "employee",
    department: "contracts",
    branchRoles: { br: "employee", br2: "employee" },
    active: true,
    writingBranchIds: ["br"],
    defaultFormBranch: "br",
    password: crypto.randomUUID(),
  };
  await editStaff(db, manager, staff);
  const target = db.db
    .prepare(
      "SELECT employee FROM contract_private__handles WHERE username='qa.staff'",
    )
    .get().employee;
  await permissions(db, manager, {
    company,
    action: "document_permissions_save",
    branch: "br",
    employee: target,
    version: 0,
    rules: { "book:0": false },
  });
  await permissions(db, manager, {
    company,
    action: "document_permissions_save",
    branch: "br2",
    version: 0,
    rules: { "book:0": false, archive: false },
  });
  await permissions(db, manager, {
    company,
    action: "document_permissions_save",
    branch: "br2",
    employee: target,
    version: 0,
    rules: { "book:0": true },
  });
  const before = await branchPolicy(db, target, company);
  assert.equal(before.get("br").writing, true);
  assert.equal(before.get("br2").writing, false);
  assert.equal(before.get("br2").archive, false);
  assert.equal(before.get("br").archive, true);
  assert.equal(
    await canIssue(db, before.get("br"), { standaloneBook: "0" }),
    false,
  );
  const update = {
    ...staff,
    action: "update",
    target,
    version: 1,
    writingBranchIds: ["br2"],
  };
  delete update.password;
  await assert.rejects(editStaff(db, manager, update), { status: 400 });
  delete update.defaultFormBranch;
  await editStaff(db, manager, update);
  assert.equal(
    db.db
      .prepare(
        "SELECT COUNT(*) AS n FROM contract_private__form_branch_defaults WHERE employee=?",
      )
      .get(target).n,
    0,
  );
  for (const brand of [company, "second"]) {
    const policies = [...(await branchPolicy(db, target, brand)).values()];
    const a = policies.find((v) => v.name === "A"),
      b = policies.find((v) => v.name === "B");
    assert.equal(a.writing, false);
    assert.equal(b.writing, true);
    assert.equal(a.archive, before.get("br").archive);
    assert.equal(b.archive, before.get("br2").archive);
    assert.equal(await canIssue(db, b, { standaloneBook: "0" }), true);
  }
});
test("diagnostics distinguish missing print data, storage, invalid input and connection failures without copying details", (t) => {
  const items = [];
  t.mock.method(console, "error", (event) => items.push(event));
  const examples = [
    [Error("D1_TYPE_ERROR: undefined hidden"), "d1_undefined"],
    [Error("D1_TYPE_ERROR: hidden"), "d1_type"],
    [Error("D1_ERROR: hidden"), "d1_query"],
    [Error("R2 hidden"), "object_storage"],
    [Error("Missing issued form"), "missing_issued_form"],
    [Error("Missing print layout"), "missing_layout"],
    [Error("Storage hidden mismatch"), "storage_mismatch"],
    [Error("invalid payload hidden"), "payload"],
    [Object.assign(Error("hidden"), { name: "TimeoutError" }), "timeout"],
    [Object.assign(Error("hidden"), { name: "AbortError" }), "cancelled"],
    [new SyntaxError("hidden"), "syntax"],
    [new TypeError("hidden"), "type"],
    [new RangeError("hidden"), "range"],
    [Error("hidden"), "other"],
  ];
  for (const [error, expected] of examples) {
    const response = new Response("hidden", { status: 503 });
    assert.equal(
      startDiagnostic({
        action: "ownership_list",
        before: "hidden",
        cursor: "hidden",
      })(response, error),
      response,
    );
    assert.equal(items.at(-1).reason, expected);
    assert.equal(response.bodyUsed, false);
  }
  assert.doesNotMatch(JSON.stringify(items), /hidden/);
});

test("a linked repeat sale for the same buyer retains the customer photo on the new record", async (t) => {
  const db = setup(t),
    p = makeIssue(db);
  const photo = "data:image/jpeg;base64,/9j/AA==";
  p.data.customerPhoto = photo;
  const issued = await issue(db, author, p);
  const source = (
    await documents(db, author, {
      company,
      mode: "entry",
      record: p.record,
      kind: "printed",
    })
  ).rows[0];
  assert.equal(
    source.data.customerPhoto,
    photo,
    "the original must contain the photo",
  );
  db.db.exec(
    "UPDATE contract_private__sales_forms SET approved=CURRENT_TIMESTAMP",
  );
  const { id } = db.db
    .prepare("SELECT id FROM contract_private__sales_forms")
    .get();
  const key = await repeat(db, author, {
    company,
    id,
    action: "repeat_create",
    revision: issued.revision,
    record: p.record,
    request: crypto.randomUUID(),
  });
  const [copy] = (
    await documents(db, author, {
      company,
      mode: "entry",
      record: key,
      kind: "draft",
    })
  ).rows;
  assert.equal(copy.data.buyer, source.data.buyer);
  assert.notEqual(copy.record, source.record);
  assert.notDeepEqual(
    [copy.data.numberYear, copy.data.number],
    [source.data.numberYear, source.data.number],
  );
  assert.equal(copy.data.signedFile, undefined);
  assert.equal(Object.keys(copy.data.verificationCodes || {}).length, 0);
  assert.equal(
    copy.data.customerPhoto,
    photo,
    "the same buyer should keep their photo on a linked repeat",
  );
});
