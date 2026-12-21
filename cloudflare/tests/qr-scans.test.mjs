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
