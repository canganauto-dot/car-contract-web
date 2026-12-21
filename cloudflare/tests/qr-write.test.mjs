import { staging } from "./db.mjs";
import { issueQR, changeQR, qrOnIssue } from "../worker/qr-write.mjs";
import { verifyCode } from "../worker/qr.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const fields = [{ label: "الاسم", key: "buyer", value: "مثال" }];
const p = {
  company: "bakheet",
  branch: "A",
  record: "sample",
  sheet: "book:0/0",
  ownership: true,
  fields,
  letter: [{ key: "vin", label: "الشاصي", value: "000" }],
};
test("standard ownership pages are classified even when the client omits ownership", async (t) => {
  const db = staging(t);
  const { ownership, ...payload } = p;
  for (const sheet of ["book:0/0", "contract:cash/0", "book:12001/12001"]) {
    const request = { ...payload, sheet, appOnly: true };
    const q = await issueQR(db, "demo", request);
    assert.equal(
      db.db
        .prepare("SELECT ownership_letter FROM public__ownership_qr WHERE id=?")
        .get(q.id).ownership_letter,
      1,
    );
    assert.deepEqual(
      JSON.parse(
        db.db
          .prepare(
            "SELECT fields FROM contract_private__ownership_letter_content WHERE id=?",
          )
          .get(q.id).fields,
      ),
      p.letter,
    );
    assert.equal((await issueQR(db, "demo", request)).id, q.id);
    assert.deepEqual(await verifyCode(db, q.id), { locked: true });
  }
  const ordinary = await issueQR(db, "demo", {
    ...payload,
    sheet: "book:12/12",
  });
  assert.equal(
    db.db
      .prepare("SELECT ownership_letter FROM public__ownership_qr WHERE id=?")
      .get(ordinary.id).ownership_letter,
    0,
  );
});

test("an exact offline retry preserves an unflagged transfer and respects approval permissions", async (t) => {
  const db = staging(t);
  const request = {
    ...p,
    ownership: undefined,
    appOnly: true,
    reserved: crypto.randomUUID(),
  };
  const { id } = await issueQR(db, "demo", request);
  db.db.exec(`
    DELETE FROM contract_private__ownership_letter_content;
    UPDATE public__ownership_qr SET ownership_letter=0,approved=0;
  `);
  db.db.exec(
    `INSERT INTO contract_private__branch_document_defaults(branch_id,version,rules) VALUES('br',1,'{"book:0":false}')`,
  );
  await assert.rejects(
    changeQR(db, "demo", { id, revision: 1, approved: true }),
    { status: 403 },
  );
  db.db.exec("DELETE FROM contract_private__branch_document_defaults");
  // v23 repairs a pending offline receipt once, before any revision exists.
  const first = await issueQR(db, "demo", request);
  assert.equal(first.revision, 2);
  assert.equal(first.id, id);
  const before = db.db.prepare("SELECT total_changes() AS n").get().n;
  const retry = await issueQR(db, "demo", request);
  assert.equal(retry.id, id);
  assert.equal(retry.approved, false);
  await assert.rejects(issueQR(db, "demo", { ...request, letter: [] }), {
    status: 409,
  });
  assert.equal(db.db.prepare("SELECT total_changes() AS n").get().n, before);
});

test("locked codes require staff access, retry does not re-approve or disclose fields", async (t) => {
  const db = staging(t);
  const q = await issueQR(db, "demo", { ...p, appOnly: true });
  assert.deepEqual(await verifyCode(db, q.id), { locked: true });
  assert.equal((await verifyCode(db, q.id, "demo")).approved, true);
  assert.equal(await verifyCode(db, q.id, "unknown"), null);
  await changeQR(db, "demo", { id: q.id, revision: 1, approved: false });
  await assert.rejects(
    changeQR(db, "demo", { id: q.id, revision: 1, approved: true }),
    { status: 409 },
  );
  const retry = await issueQR(db, "demo", p);
  assert.equal(retry.id, q.id);
  assert.equal(retry.approved, false);
  assert.equal(retry.appOnly, true);
  assert.deepEqual((await verifyCode(db, q.id, "demo")).fields, []);
});
test("codes respect branch restrictions, template restrictions and named correction rights", async (t) => {
  const db = staging(t);
  await assert.rejects(issueQR(db, "demo", { ...p, branch: "B" }), {
    status: 403,
  });
  db.db.exec(
    `insert into contract_private__branch_document_defaults(branch_id,version,rules) values('br',1,'{"book:0":false}')`,
  );
  await assert.rejects(issueQR(db, "demo", p), { status: 403 });
  db.db.exec("delete from contract_private__branch_document_defaults");
  await assert.rejects(
    issueQR(db, "demo", { ...p, fields: fields.concat(fields) }),
    { status: 400 },
  );
  const q = await issueQR(db, "demo", p);
  const correction = {
    action: "ownership_correct",
    id: q.id,
    revision: 1,
    values: { buyer: "تعديل" },
  };
  await assert.rejects(changeQR(db, "demo", correction), { status: 403 });
  db.db.exec("update app__branch_memberships set role='branch_manager'");
  await changeQR(db, "demo", correction);
  assert.equal((await verifyCode(db, q.id)).fields[0].value, "تعديل");
});
test("offline receipt binds the original code to private fields", async (t) => {
  const db = staging(t),
    reserved = crypto.randomUUID();
  const q = await issueQR(db, "demo", { ...p, reserved });
  assert.equal(q.id, reserved);
  await assert.rejects(issueQR(db, "demo", { ...p, reserved, letter: [] }), {
    status: 409,
  });
  await assert.rejects(
    issueQR(db, "demo", { ...p, reserved, record: "other" }),
    { status: 409 },
  );
});
test("transfer amendments keep the existing code until replacement is committed", async (t) => {
  const db = staging(t);
  db.db
    .exec(`insert into contract_private__reservations values('archived','test','br','demo','A',1,0,'1',1,2026);
 update app__contracts set kind='letter',letter_key='0';
 update app__revisions set custom_fields='{"standaloneBook":0,"vin":"A1"}';
 insert into contract_private__transfer_prints values('rev',0,'نقل','entry');`);
  const q = await issueQR(db, "demo", { ...p, record: "archived" });
  const request = {
    ...p,
    record: "archived",
    transferBook: 0,
    vehicleVin: "A1",
    fields: [{ ...fields[0], value: "حديث" }],
  };
  const a = await issueQR(db, "demo", request);
  assert.equal(a.id, q.id);
  assert.ok(a.change);
  assert.equal((await verifyCode(db, q.id)).fields[0].value, "مثال");
  const data = { standaloneBook: 0, vin: "A1", verificationCodes: { 0: a } };
  const args = [
    db,
    { branch: "br" },
    "demo",
    { ...request, data, config: {} },
    "rev",
    {},
    "2026-12-19",
  ];
  const jobs = await qrOnIssue(...args);
  await db.batch(jobs);
  assert.equal((await verifyCode(db, q.id)).fields[0].value, "حديث");
  await assert.rejects(qrOnIssue(...args), { status: 409 });
});
