import { staging } from "./db.mjs";
import {
  removeDocument,
  manageTrash,
  listTrash,
  removeTransfer,
  expireTrash,
  savePrevious,
} from "../worker/trash.mjs";
import { readDocument } from "../worker/archive.mjs";
import { timestampUTC } from "../worker/workspace.mjs";
import { verifyCode } from "../worker/qr.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const p = {
  company: "bakheet",
  action: "remove_issued",
  record: "archived",
  revision: "rev",
  version: 1,
};
function setup(t) {
  const db = staging(t);
  db.db.exec(`
 INSERT INTO contract_private__reservations VALUES('archived','test','br','demo','A',1,0,'1',1,2026);
 INSERT INTO contract_private__workspace_records(client_key,version,modified) VALUES('archived',1,CURRENT_TIMESTAMP);
 INSERT INTO auth__users(id,is_sso_user,is_anonymous) VALUES('admin',0,0),('other',0,0);
 INSERT INTO app__employees VALUES('admin','مسؤول',1,CURRENT_TIMESTAMP),('other','موظف',1,CURRENT_TIMESTAMP);
 INSERT INTO app__company_memberships VALUES('test','admin','administrator',1,1,'management'),('test','other','staff',1,1,'contracts');
 INSERT INTO app__branch_memberships VALUES('test','br2','other','employee',1);
 `);
  return db;
}
const undo = (db, id, user = "demo") =>
  manageTrash(db, user, { company: p.company, action: "trash_restore", id });
test("archive restore requires an authorized branch and consumes the trash receipt once", async (t) => {
  const db = setup(t);
  await assert.rejects(removeDocument(db, "other", p), { status: 403 });
  await removeDocument(db, "demo", p);
  await assert.rejects(readDocument(db, "demo", p), { status: 403 });
  assert.deepEqual(await listTrash(db, "other", p), []);
  const [entry] = await listTrash(db, "demo", p);
  assert.equal(entry.kind, "document");
  assert.equal(entry.can_purge, false);
  await assert.rejects(undo(db, entry.id, "other"), { status: 403 });
  await assert.rejects(
    manageTrash(db, "demo", { ...p, id: entry.id, action: "trash_purge" }),
    { status: 403 },
  );
  await undo(db, entry.id);
  await assert.rejects(undo(db, entry.id), { status: 409 });
  assert.equal(
    (await readDocument(db, "demo", { ...p, includeTimeline: true }))
      .timeline[0].kind,
    "issued",
  );
});
test("manager must explicitly confirm the exact staff draft before hiding its parent", async (t) => {
  const db = setup(t);
  db.db.exec(
    `UPDATE contract_private__workspace_records SET draft='{"contractType":"cash"}',draft_owner='demo'`,
  );
  await assert.rejects(removeDocument(db, "admin", p), {
    status: 409,
    archiveDraftVersion: 1,
  });
  await assert.rejects(
    removeDocument(db, "admin", { ...p, closeDraftVersion: 2 }),
    { status: 409 },
  );
  await removeDocument(db, "admin", { ...p, closeDraftVersion: 1 });
  const rows = await listTrash(db, "admin", p);
  assert.equal(rows.length, 2);
  const draft = rows.find((v) => v.kind === "draft");
  await assert.rejects(undo(db, draft.id), { status: 409 });
  await undo(db, rows.find((v) => v.kind === "document").id);
  await undo(db, draft.id, "admin");
  assert.equal(
    db.db
      .prepare("select draft_owner from contract_private__workspace_records")
      .get().draft_owner,
    "demo",
  );
});
test("expiration removes the recoverable copy without touching the issued revision", async (t) => {
  const db = setup(t);
  db.db.exec(
    `UPDATE contract_private__workspace_records SET draft='{"contractType":"cash"}',draft_owner='demo'`,
  );
  await removeDocument(db, "demo", { ...p, action: "remove" });
  const [row] = await listTrash(db, "admin", p);
  db.db.exec(
    "update contract_private__trash set expires_at='2000-01-01 00:00:00+00'",
  );
  await assert.rejects(undo(db, row.id), { status: 409 });
  await expireTrash({ DB: db, WRITE_MODE: "enabled" });
  assert.equal(
    db.db
      .prepare("select deleted_draft from contract_private__workspace_records")
      .get().deleted_draft,
    null,
  );
  assert.equal(
    db.db.prepare("select count(*) n from app__revisions").get().n,
    1,
  );
});
test("paper-only transfer hides independently from its contract", async (t) => {
  const db = setup(t);
  db.db.exec(
    "insert into contract_private__transfer_prints values('rev',0,'نقل ملكية','unit')",
  );
  await removeTransfer(db, "demo", {
    ...p,
    action: "ownership_remove",
    id: "unit",
    archiveRevision: "rev",
  });
  assert.equal(
    db.db.prepare("select count(*) n from cf_transfer_register").get().n,
    0,
  );
  await readDocument(db, "demo", p);
  const [row] = await listTrash(db, "demo", p);
  await undo(db, row.id);
  assert.equal(
    db.db.prepare("select count(*) n from cf_transfer_register").get().n,
    1,
  );
});
test("restoring a transfer restores only its printed QR data, including an unindexed legacy sheet", async (t) => {
  const db = setup(t);
  const main = crypto.randomUUID(),
    legacy = crypto.randomUUID();
  const original = {
    standaloneBook: "12001",
    buyer: "القديم",
    verificationCodes: { 12001: { id: main } },
  };
  const field = (key, value) => JSON.stringify([{ key, label: key, value }]);
  db.db.exec(`
    UPDATE app__contracts SET kind='letter',letter_key='12001';
    INSERT INTO contract_private__transfer_prints VALUES
      ('rev',12001,'نقل ملكية من زبون لآخر','main'),('rev',0,'نقل ملكية','second');
  `);
  db.db
    .prepare("UPDATE app__revisions SET custom_fields=?")
    .run(JSON.stringify(original));
  const add = db.db.prepare(`INSERT INTO public__ownership_qr
   (id,buyer,vin,company,issued_at,branch_id,record_key,sheet_key,approved,hidden_keys,revision,ownership_letter,app_only,details)
   VALUES(?,'القديم','LEGACY','bakheet',?,?,?,?,1,'[]',1,1,0,?)`);
  add.run(
    main,
    "2026-01-01",
    "br",
    "archived",
    "book:12001/12001",
    field("buyer", "القديم"),
  );
  add.run(legacy, "2026-01-02", "br", "archived", null, null);
  // Never borrow another sheet, branch, record, or newer QR in place of an explicit reference.
  add.run("older", "2026-01-01", "br", "archived", "book:12001/0", null);
  add.run(
    "unprinted",
    "2026-01-03",
    "br",
    "archived",
    "book:12001/12001",
    null,
  );
  add.run("elsewhere", "2026-01-03", "br2", "archived", "book:12001/0", null);
  add.run("different", "2026-01-03", "br", "another", "book:12001/0", null);
  add.run("unrelated", "2026-01-03", "br", "archived", "book:12004/0", null);
  add.run("removed", "2026-01-03", "br", "archived", "book:12001/0", null);
  db.db.exec(
    "UPDATE public__ownership_qr SET archive_removed_at=CURRENT_TIMESTAMP WHERE id='removed'",
  );
  const letter = db.db.prepare(
    "INSERT INTO contract_private__ownership_letter_content VALUES(?,?)",
  );
  letter.run(main, field("vin", "OLD"));
  const previous = db.db
    .prepare(
      `SELECT kind,current_revision_id,custom_fields FROM app__contracts c
    JOIN app__revisions r ON r.id=c.current_revision_id`,
    )
    .get();
  await db.batch([
    await savePrevious(
      db,
      { company: "test", branch: "br" },
      p.company,
      p.record,
      previous,
      timestampUTC(),
    ),
  ]);
  const receipt = db.db
    .prepare("SELECT id,payload FROM contract_private__trash")
    .get();
  assert.deepEqual(
    JSON.parse(receipt.payload)
      .codes.map((q) => q.id)
      .sort(),
    [main, legacy].sort(),
  );
  const current = {
    ...original,
    buyer: "الجديد",
    verificationCodes: { 12001: { id: main }, 0: { id: legacy } },
  };
  db.db
    .prepare(
      `INSERT INTO app__revisions(id,company_id,branch_id,contract_id,revision_no,state,lock_version,template_version_id,contract_date,contract_time,date_manually_set,time_manually_set,timezone,company_snapshot,organizer_snapshot,notes,transfer_note,no_warranty,custom_fields,print_options,calculation_version,finalized_by,finalized_at)
    SELECT 'v2',company_id,branch_id,contract_id,2,state,lock_version,template_version_id,contract_date,contract_time,date_manually_set,time_manually_set,timezone,company_snapshot,organizer_snapshot,notes,transfer_note,no_warranty,?,print_options,calculation_version,finalized_by,finalized_at FROM app__revisions`,
    )
    .run(JSON.stringify(current));
  db.db.exec(`UPDATE app__contracts SET current_revision_id='v2';
    INSERT INTO contract_private__transfer_prints VALUES
      ('v2',12001,'نقل ملكية من زبون لآخر','main2'),('v2',0,'نقل ملكية','second2');`);
  db.db
    .prepare(
      `UPDATE public__ownership_qr SET app_only=1,approved=(id<>?),revision=2,details=?,
    sheet_key=coalesce(sheet_key,'book:12001/0') WHERE id IN (?,?)`,
    )
    .run(main, field("buyer", "الجديد"), main, legacy);
  db.db
    .prepare(
      "UPDATE contract_private__ownership_letter_content SET fields=? WHERE id=?",
    )
    .run(field("vin", "NEW"), main);
  letter.run(legacy, field("vin", "NEW"));
  const privateFields = (id) =>
    db.db
      .prepare(
        "SELECT fields FROM contract_private__ownership_letter_content WHERE id=?",
      )
      .get(id)?.fields;
  await assert.rejects(undo(db, receipt.id, "other"), { status: 403 });
  await undo(db, receipt.id);
  assert.equal(privateFields(main), field("vin", "OLD"));
  assert.equal(privateFields(legacy), undefined);
  assert.deepEqual(await verifyCode(db, legacy), { locked: true });
  assert.equal((await verifyCode(db, main, "demo")).approved, false);
  const restored = await verifyCode(db, legacy, "demo");
  assert.deepEqual(
    restored.fields.map((f) => f.value),
    ["القديم", "LEGACY"],
  );
  assert.deepEqual(restored.staffFields, []);
  assert.equal(
    db.db
      .prepare("SELECT count(*) n FROM public__ownership_qr WHERE revision>1")
      .get().n,
    2,
  );
  const [redo] = await listTrash(db, "demo", p);
  await undo(db, redo.id);
  assert.equal(privateFields(legacy), field("vin", "NEW"));
  assert.equal(
    (await verifyCode(db, legacy, "demo")).fields[0].value,
    "الجديد",
  );
  assert.equal((await verifyCode(db, main, "demo")).approved, false);
});

test("recovery creates a new immutable revision with the original schedule and trusted signature source", async (t) => {
  const db = setup(t);
  db.db
    .exec(`INSERT INTO app__payment_schedule VALUES('pay','test','br','rev',1,'cash','total',15,'2026-02-01');
 INSERT INTO app__revisions(id,company_id,branch_id,contract_id,revision_no,state,lock_version,template_version_id,contract_date,contract_time,date_manually_set,time_manually_set,timezone,company_snapshot,organizer_snapshot,notes,transfer_note,no_warranty,custom_fields,print_options,calculation_version,finalized_by,finalized_at)
 SELECT 'v2',company_id,branch_id,contract_id,2,state,lock_version,template_version_id,contract_date,contract_time,date_manually_set,time_manually_set,timezone,company_snapshot,organizer_snapshot,notes,transfer_note,no_warranty,'{"contractType":"cash","buyer":"B"}',print_options,calculation_version,finalized_by,finalized_at FROM app__revisions;
 UPDATE app__contracts SET current_revision_id='v2';
 INSERT INTO contract_private__trash VALUES('recovery','test','br','revision','archived','A','{"revision":"rev"}',CURRENT_TIMESTAMP,'2099-01-01')`);
  await undo(db, "recovery");
  assert.equal(
    db.db.prepare("select count(*) n from app__revisions").get().n,
    3,
  );
  assert.equal(
    db.db
      .prepare(
        "select amount from app__payment_schedule join app__contracts on current_revision_id=revision_id",
      )
      .get().amount,
    15,
  );
  assert.equal(
    db.db
      .prepare("select source_id from contract_private__restored_revisions")
      .get().source_id,
    "rev",
  );
  assert.equal((await listTrash(db, "demo", p))[0].kind, "revision");
});
