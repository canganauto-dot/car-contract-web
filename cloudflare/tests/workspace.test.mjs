import { fixture } from "./db.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { checkEditor, saveDraft } from "../worker/workspace.mjs";
function setup(t) {
  const db = fixture();
  t.after(() => db.db.close());
  db.db
    .exec(`CREATE TABLE contract_private__reservations(client_key TEXT PRIMARY KEY, company_id TEXT, branch_id TEXT, assigned_by TEXT, branch_name TEXT, label TEXT, issued INTEGER);
 CREATE TABLE contract_private__workspace_records(client_key TEXT PRIMARY KEY, draft TEXT, version INTEGER, modified TEXT, draft_owner TEXT, draft_removed_at TEXT);
 CREATE TABLE app__contracts(id TEXT, client_key TEXT,company_id TEXT, branch_id TEXT, current_revision_id TEXT, archive_removed_at TEXT, voided_at TEXT,kind TEXT);
 CREATE TABLE app__revisions(id TEXT,contract_id TEXT,company_id TEXT,branch_id TEXT,state TEXT, custom_fields TEXT, issued_form_id TEXT);
 CREATE TABLE contract_private__repeat_contracts(client_key TEXT, form_id TEXT);
 CREATE TABLE contract_private__sales_forms(id TEXT, branch_id TEXT, company_id TEXT);
 INSERT INTO contract_private__reservations VALUES('doc','co','a','user','A','55',0);`);
  const p = {
    company: "bakheet",
    record: "doc",
    version: 0,
    data: {
      contractType: "cash",
      recordId: "doc",
      number: "55",
      numberBranch: "A",
      companyId: "bakheet",
      buyer: "تجربة",
    },
  };
  const issue = () =>
    db.db.exec(`UPDATE contract_private__reservations SET issued=1;
 INSERT INTO app__contracts VALUES('one','doc','co','a','current',NULL,NULL,'cash');
 INSERT INTO app__revisions VALUES('current','one','co','a','finalized','{}',NULL),('old','one','co','a','finalized','{}',NULL);
 UPDATE contract_private__branch_document_defaults SET rules='{"archive":true}'`);
  return {
    db,
    p,
    issue,
    save: (data = {}, body = {}) =>
      saveDraft(db, "user", { ...p, ...body, data: { ...p.data, ...data } }),
  };
}
test("a shared workspace accepts only the branch's allowed printed company in a draft",async t=>{
  const {db,save}=setup(t);
  db.db.exec(`UPDATE contract_private__branch_document_defaults SET rules='{"brand:bakheet":false,"brand:other":true}'`);
  await assert.rejects(save({}),{status:403});
  await assert.rejects(save({printCompanyId:"bakheet"}),{status:403});
  await assert.rejects(save({printCompanyId:"other",bookNoCompany:true}),{status:403});
  assert.equal((await save({printCompanyId:"other"})).version,1);
});
test("draft duplicate delivery strips transport state and protects transfer restriction", async (t) => {
  const { db, save } = setup(t);
  assert.deepEqual(await save({ signedFile: "x", updatedAt: "never" }), {
    version: 1,
    revision: null,
  });
  assert.deepEqual(await save(), { version: 1 });
  const row = db.db
    .prepare("SELECT * FROM contract_private__workspace_records")
    .get();
  assert.equal(row.draft_owner, "user");
  const data = JSON.parse(row.draft);
  assert.equal(data.transferExcluded, true);
  assert.equal(data.signedFile, undefined);
  assert.equal(data.updatedAt, undefined);
  await assert.rejects(save({ buyer: "تعديل" }), { status: 409 });
  assert.equal((await save({ buyer: "تعديل" }, { version: 1 })).version, 2);
});
test("concurrent drafts are conditional, and cannot revive a deleted record", async (t) => {
  const { db, save } = setup(t);
  const writes = await Promise.allSettled([
    save({ buyer: "a" }),
    save({ buyer: "b" }),
  ]);
  assert.equal(writes.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(writes.find((r) => r.status === "rejected").reason.status, 409);
  db.db.exec(
    "UPDATE contract_private__workspace_records SET draft=NULL,draft_owner=NULL,draft_removed_at='now'",
  );
  await assert.rejects(save({}, { version: 1 }), { status: 409 });
});
test("draft denied across employees, branches, restricted book and false repeat form", async (t) => {
  const { db, save } = setup(t);
  await assert.rejects(save({ standaloneBook: "4" }), { status: 403 });
  await assert.rejects(save({ repeatFormId: "false-id" }), { status: 403 });
  for (const values of [
    { number: "54" },
    { numberBranch: "B" },
    { companyId: "other" },
    { printCompanyId: "invalid" },
  ])
    await assert.rejects(save(values), { status: 400 });
  db.db.exec("UPDATE contract_private__reservations SET assigned_by='other'");
  await assert.rejects(save(), { status: 403 });
  db.db.exec(
    "UPDATE contract_private__reservations SET assigned_by='user',branch_id='b'",
  );
  await assert.rejects(save(), { status: 403 });
});
test("archive edit verifies access, base revision, active draft and document removal", async (t) => {
  const { db, p, issue, save } = setup(t);
  issue();
  const check = (revision, forPrint) =>
    checkEditor(db, "user", { ...p, revision, forPrint });
  await assert.rejects(check("old"), { status: 409 });
  assert.equal(await check("old", true), true);
  assert.equal(await check("current"), true);
  await assert.rejects(save({}, { baseRevision: "old" }), { status: 409 });
  await save({}, { baseRevision: "current" });
  db.db.exec(
    "UPDATE contract_private__workspace_records SET draft_owner='someone'",
  );
  await assert.rejects(check("current"), { status: 409 });
  await assert.rejects(save({}, { baseRevision: "current", version: 1 }), {
    status: 409,
  });
  db.db.exec("UPDATE app__contracts SET archive_removed_at='now'");
  await assert.rejects(check("current", true), { status: 403 });
  await assert.rejects(save(), { status: 403 });
});
