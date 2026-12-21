import { test } from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { staging } from "./db.mjs";
import { issue } from "../worker/issue.mjs";
import { issueQR, changeQR } from "../worker/qr-write.mjs";
import { verifyCode } from "../worker/qr.mjs";
import { transfers } from "../worker/ownership.mjs";

const heading = "نقل ملكية",
  primary = "12001",
  attachment = "100000001";
const office = { company: "bakheet", branch: "A", record: "letter" };
const party = (buyer, vin) => [
  { key: "buyer", label: "الاسم", value: buyer },
  { key: "vin", label: "الشاصي", value: vin },
];
const vehicle = (value) => [{ key: "plate", label: "اللوحة", value }];
function setup(t) {
  const db = staging(t);
  db.db.exec(
    "INSERT INTO contract_private__reservations VALUES('letter','test','br','demo','A',2,0,'2',0,2026)",
  );
  const count = () =>
    db.db.prepare("SELECT count(*) AS n FROM public__ownership_qr").get().n;
  const info = async (id) => {
    const v = await verifyCode(db, id, "demo");
    return Object.fromEntries(
      [...v.fields, ...(v.staffFields || [])].map((f) => [f.key, f.value]),
    );
  };
  const rows = () =>
    transfers(db, "demo", {
      action: "ownership_list",
      company: office.company,
    });
  const plan = async ({
    book = "0",
    pages = [book],
    buyer = "المشتري",
    vin = "OLD",
    plate = "123",
    base,
    locked = true,
    legacy = false,
  } = {}) => {
    const codes = {};
    for (const page of pages) {
      codes[page] = await issueQR(db, "demo", {
        ...office,
        ...(base ? { baseRevision: base.revision } : {}),
        sheet: "book:" + book + "/" + page,
        transferBook: book,
        transferPages: pages,
        ...(legacy ? {} : { ownership: true }),
        vehicleVin: vin,
        appOnly: locked,
        fields: party(buyer, vin),
        letter: vehicle(plate),
      });
    }
    const sheets = [...new Set([book, ...pages])].map((id) => ({
      id: Number(id),
      name: heading,
    }));
    const req = {
      ...office,
      action: "issue",
      version: base?.version ?? 0,
      baseRevision: base?.revision,
      printRequest: crypto.randomUUID(),
      data: {
        standaloneBook: book,
        bookTitle: heading,
        contractType: "cash",
        recordId: office.record,
        companyId: office.company,
        numberBranch: office.branch,
        number: "2",
        buyer,
        vin,
        plate,
        contractDate: "2026-12-19",
        verificationCodes: codes,
      },
      config: {
        design: {},
        issuedOwnershipPages: sheets,
        issuedBookPages: sheets,
      },
    };
    return { codes, req, commit: () => issue(db, "demo", req) };
  };
  return { db, plan, count, info, rows };
}

test("an archived misclassified transfer is repaired in place after confirmation, even with an empty or corrected VIN", async (t) => {
  const { db, plan, count, info, rows } = setup(t);
  const first = await plan({ vin: "", legacy: true });
  const { id } = first.codes[0];
  const base = await first.commit();
  assert.equal(
    (await rows())[0].id,
    id,
    "old clients omitting the flag now classify page 0 correctly",
  );
  // Simulate the older Worker, which omitted ownership status and private fields.
  db.db.exec(
    "DELETE FROM contract_private__ownership_letter_content; UPDATE public__ownership_qr SET ownership_letter=0",
  );
  // The archive recognizes the pinned ID even before a confirmed amendment.
  const [legacy] = await rows();
  assert.equal(legacy.id, id);
  assert.equal(legacy.paper_only, false);
  assert.equal(db.db.prepare("SELECT ownership_letter FROM public__ownership_qr WHERE id=?").get(id).ownership_letter, 0);
  const amend = {
    base,
    buyer: "المصحّح",
    vin: "CORRECT",
    plate: "789",
    locked: false,
  };
  const draft = await plan(amend);
  assert.equal(draft.codes[0].id, id);
  assert.ok(draft.codes[0].change);
  assert.equal(draft.codes[0].appOnly, true);
  assert.deepEqual(
    (await plan(amend)).codes,
    draft.codes,
    "a repeated print attempt is the same staged amendment",
  );
  assert.deepEqual(await info(id), { buyer: "المشتري", vin: "" });
  assert.equal(count(), 1);
  await assert.rejects(
    issue(db, "demo", {
      ...draft.req,
      data: { ...draft.req.data, vin: "different" },
    }),
    { status: 409 },
  );
  assert.deepEqual(await info(id), { buyer: "المشتري", vin: "" });
  const updated = await draft.commit();
  assert.equal((await draft.commit()).revision, updated.revision);
  assert.deepEqual(await info(id), {
    buyer: amend.buyer,
    vin: amend.vin,
    plate: "789",
  });
  assert.deepEqual(await verifyCode(db, id), { locked: true });
  assert.equal((await rows())[0].id, id);
  assert.equal((await rows())[0].paper_only, false);
  assert.equal(count(), 1);
  await assert.rejects(plan({ ...amend, buyer: "نسخة قديمة" }), {
    status: 409,
  });
  // The editor normalizes optional flags when reopening a committed amendment.
  const unchanged = structuredClone(draft.req);
  unchanged.version = updated.version;
  unchanged.baseRevision = updated.revision;
  unchanged.printRequest = crypto.randomUUID();
  unchanged.data.notes = "تعديل لا يخص الباركود";
  unchanged.data.verificationCodes[0].pending = false;
  const after = await issue(db, "demo", unchanged);
  const withoutVin = await plan({ base: after, vin: "" });
  assert.equal(withoutVin.codes[0].id, id);
  await withoutVin.commit();
  assert.equal((await info(id)).vin, "");
  assert.equal(count(), 1);
});

test("a transfer carrying its only code on the attachment keeps it when editing and switching both ways", async (t) => {
  const { plan, count, info, rows } = setup(t);
  const dual = { book: primary, pages: [attachment] };
  const first = await plan(dual),
    id = first.codes[attachment].id;
  let base = await first.commit();
  for (const [shape, buyer] of [
    [dual, "الثاني"],
    [{}, "الثالث"],
    [dual, "الرابع"],
  ]) {
    const next = await plan({ ...shape, base, buyer });
    assert.equal(Object.values(next.codes)[0].id, id);
    base = await next.commit();
    assert.equal((await info(id)).buyer, buyer);
    const list = await rows();
    assert.equal(list.length, 1);
    assert.equal(list[0].id, id);
    assert.equal(count(), 1);
  }
});

test("two independently printed codes stay distinct and changing approval during preview cannot partially replace a letter", async (t) => {
  const { db, plan, info, count } = setup(t);
  const first = await plan();
  const firstId = first.codes[0].id;
  const dual = {
    book: primary,
    pages: ["0", primary],
    buyer: "مشتري آخر",
    base: await first.commit(),
  };
  const changed = await plan(dual);
  const otherId = changed.codes[0].id;
  assert.equal(changed.codes[primary].id, firstId);
  assert.notEqual(firstId, otherId);
  const again = {
    ...dual,
    base: await changed.commit(),
    buyer: "تحديث ثان",
    vin: "REVISED",
  };
  const next = await plan(again);
  assert.equal(next.codes[primary].id, firstId);
  assert.equal(next.codes[0].id, otherId);
  await changeQR(db, "demo", { id: otherId, revision: 1, approved: false });
  await assert.rejects(next.commit(), { status: 409 });
  assert.equal((await info(firstId)).buyer, dual.buyer);
  assert.equal((await verifyCode(db, otherId, "demo")).approved, false);
  const fresh = await plan(again);
  assert.equal(fresh.codes[0].approved, false);
  await fresh.commit();
  assert.equal((await info(firstId)).buyer, again.buyer);
  assert.equal((await verifyCode(db, otherId, "demo")).approved, false);
  assert.equal(count(), 2);
  assert.equal(
    db.db
      .prepare("SELECT count(*) n FROM contract_private__transfer_qr_changes")
      .get().n,
    0,
  );
});

test("repair identifies only printed transfer codes, preserves status and exposes the existing last reader to authorized staff", async (t) => {
  const { db, plan, info, rows } = setup(t);
  const first = await plan({ vin: "SAME", legacy: true });
  const original = first.codes[0].id;
  const base = await first.commit();
  const dbs = db.db;
  const patch = readFileSync(
    new URL("../worker/repair-transfer-codes.sql", import.meta.url),
    "utf8",
  );
  dbs.exec(`
    UPDATE public__ownership_qr SET ownership_letter=0 WHERE record_key='letter';
    DELETE FROM contract_private__ownership_letter_content;
    INSERT INTO auth__users(id,is_sso_user,is_anonymous) VALUES('agent',0,0);
    INSERT INTO app__employees VALUES('agent','قارئ الفرع',1,CURRENT_TIMESTAMP);
    INSERT INTO app__company_memberships VALUES('test','agent','staff',1,1,'agent');
    INSERT INTO contract_private__transfer_prints VALUES('rev',0,'نقل ملكية','linked');
    INSERT INTO public__ownership_qr(id,buyer,vin,company,issued_by,issued_at,branch_id,record_key,sheet_key,approved,hidden_keys,revision,ownership_letter,app_only)
      VALUES('attached','','','bakheet','demo',CURRENT_TIMESTAMP,'br','archived','contract:cash/0',0,'[]',6,0,1),
        ('not-final','','','bakheet','demo',CURRENT_TIMESTAMP,'br','archived','contract:cash/0',1,'[]',5,0,1),
        ('other-branch','','','bakheet','demo',CURRENT_TIMESTAMP,'br2','archived','contract:cash/0',1,'[]',1,0,1),
        ('unprinted','','','bakheet','demo',CURRENT_TIMESTAMP,'br','letter','book:0/0',1,'[]',1,0,1);
    INSERT INTO cf_revision_index VALUES('rev','{"contractType":"cash","verificationCodes":{"0":{"id":"attached"}}}',NULL);
  `);
  await verifyCode(db, original, "demo", crypto.randomUUID());
  const unflagged = await rows();
  assert.deepEqual(unflagged.map((r) => r.id).sort(), [original, "attached"].sort());
  assert.ok(unflagged.every((row) => !row.paper_only));
  assert.equal(unflagged.find((r) => r.id === "attached").approved, false);
  assert.equal(unflagged.find((r) => r.id === original).last_scan.actor, "موظف تجريبي");
  const update = dbs.prepare(patch);
  assert.equal(update.run().changes, 2);
  assert.equal(update.run().changes, 0);
  const list = await rows();
  assert.equal(list.length, 2);
  const row = list.find((r) => r.record === "letter"),
    attached = list.find((r) => r.record === "archived");
  assert.equal(row.id, original);
  assert.equal(row.approved, true);
  assert.equal(row.paper_only, false);
  assert.equal(row.can_change, true);
  assert.equal(row.last_scan.actor, "موظف تجريبي");
  assert.equal(attached.id, "attached");
  assert.equal(attached.approved, false);
  assert.equal(attached.revision, 7);
  assert.equal(attached.last_scan, undefined);
  assert.deepEqual(await verifyCode(db, original), { locked: true });
  assert.equal(
    (await verifyCode(db, original, "agent", crypto.randomUUID())).approved,
    true,
  );
  assert.equal(
    (await rows()).find((r) => r.id === original).last_scan.actor,
    "قارئ الفرع",
  );
  const correction = await plan({ base, buyer: "بعد التعديل", vin: "NEW" });
  assert.equal(correction.codes[0].id, original);
  await correction.commit();
  const edited = (await rows()).find((r) => r.id === original);
  assert.equal(edited.last_scan.actor, "قارئ الفرع");
  assert.equal((await info(original)).vin, "NEW");
  const history = await transfers(db, "demo", {
    company: office.company,
    action: "ownership_scans",
    id: edited.unit_id,
  });
  assert.deepEqual(
    history.rows.map((r) => r.actor),
    ["قارئ الفرع", "موظف تجريبي"],
  );
  assert.ok(
    (
      await transfers(db, "agent", {
        company: office.company,
        action: "ownership_list",
      })
    ).every((r) => !r.last_scan),
  );
});

test("replacing a printed contract also updates its transfer attachment in place", async (t) => {
  const { db, info, count } = setup(t);
  const write = async (buyer, vin, base) => {
    const q = await issueQR(db, "demo", {
      ...office,
      sheet: "contract:external/0",
      fields: party(buyer, vin),
      letter: vehicle("321"),
      baseRevision: base?.revision,
      vehicleVin: vin,
      appOnly: true,
    });
    const result = await issue(db, "demo", {
      ...office,
      version: base?.version ?? 0,
      baseRevision: base?.revision,
      action: "issue",
      printRequest: crypto.randomUUID(),
      confirmedPrint: true,
      config: { design: {}, issuedOwnershipPages: [{ id: 0, name: heading }] },
      data: {
        recordId: office.record,
        companyId: office.company,
        numberBranch: office.branch,
        number: "2",
        externalBuyer: buyer,
        vin,
        contractType: "external",
        total: "500",
        cashReceived: "500",
        contractDate: "2026-12-19",
        verificationCodes: { 0: q },
      },
    });
    return { ...result, id: q.id };
  };
  const base = await write("الأول", "ORIGINAL");
  const after = await write("الثاني", "UPDATED", base);
  assert.equal(after.id, base.id);
  assert.deepEqual(await info(base.id), {
    buyer: "الثاني",
    vin: "UPDATED",
    plate: "321",
  });
  assert.equal(count(), 1);
});
