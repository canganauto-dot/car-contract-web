import test from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { fixture } from "./db.mjs";
import { actor, login } from "../worker/auth.mjs";
import {
  writingBranch,
  nextMidnight,
  schedule,
  changePassword,
  renameSelf,
  members,
} from "../worker/staff.mjs";
function setup(t) {
  const db = fixture();
  const { db: q } = db;
  t.after(() => q.close());
  q.exec(`ALTER TABLE app__employees ADD COLUMN display_name TEXT;
 ALTER TABLE app__company_memberships ADD COLUMN version INTEGER DEFAULT 1;
 CREATE TABLE app__audit_events(company_id TEXT,actor_id TEXT,action TEXT,entity_type TEXT,entity_id TEXT,occurred_at TEXT,detail TEXT);
 CREATE TABLE contract_private__form_branch_defaults(workspace TEXT,employee TEXT,branch_id TEXT,PRIMARY KEY(workspace,employee));
 UPDATE app__company_memberships SET role='administrator';
 UPDATE app__employees SET display_name='admin';
 UPDATE app__branches SET code='الدورة' WHERE id='a';
 INSERT INTO app__employees VALUES('staff',1,'Test');
 INSERT INTO contract_private__handles VALUES('staff','staffdemo');
 INSERT INTO app__company_memberships VALUES('staff','co',1,'staff','contracts',1);
 INSERT INTO app__branch_memberships VALUES('co','a','staff',1,'employee');
 `);
  const password = crypto.randomUUID();
  const hash = bcrypt.hashSync(password, 5);
  for (const who of ["staff", "user"])
    q.prepare("INSERT INTO auth__users VALUES(?,?,NULL,NULL,NULL)").run(
      who,
      hash,
    );
  return { db, q, password };
}
test("password schedules are atomic, authorized across memberships and due at Baghdad midnight", async (t) => {
  const { db, q } = setup(t);
  assert.equal(
    nextMidnight(Date.parse("2026-12-31T20:59Z")),
    "2026-12-31T21:00:00.000Z",
  );
  assert.equal(
    nextMidnight(Date.parse("2026-12-31T21:00Z")),
    "2027-01-01T21:00:00.000Z",
  );
  const p = { company: "bakheet", targets: ["staff", "user", "staff"] };
  await assert.rejects(schedule(db, "staff", p), { status: 403 });
  q.exec(
    "INSERT INTO app__company_memberships VALUES('staff','other',1,'staff','contracts',1)",
  );
  await assert.rejects(schedule(db, "user", p), { status: 403 });
  assert.equal(
    q
      .prepare(
        "SELECT count(*) n FROM contract_private__staff_password_deadlines",
      )
      .get().n,
    0,
  );
  q.exec(
    "INSERT INTO app__company_memberships VALUES('user','other',1,'administrator','contracts',1)",
  );
  const result = await schedule(db, "user", p);
  assert.equal(result.count, 2);
  await schedule(db, "user", p);
  assert.equal(
    q.prepare("SELECT count(*) n FROM app__audit_events").get().n,
    2,
  );
});
test("staff listing, default branch, stale branch and role restrictions", async (t) => {
  const { db } = setup(t);
  const p = { company: "bakheet", expected: "a", defaultFormBranch: "b" };
  await assert.rejects(writingBranch(db, "staff", p), { status: 403 });
  await assert.rejects(members(db, "staff", p), { status: 403 });
  await writingBranch(db, "user", p);
  await assert.rejects(writingBranch(db, "user", p), { status: 409 });
  const team = await members(db, "user", p);
  assert.equal(team.length, 2);
  assert.equal(team.find((m) => m.id === "user").defaultFormBranch, "b");
  assert.deepEqual(team.find((m) => m.id === "staff").branchIds, ["a"]);
});
test("password reset immediately revokes old sessions, requires admin rights everywhere and never logs a password", async (t) => {
  const { db, q, password } = setup(t);
  const before = await login(db, { username: "staffdemo", password }, "test");
  const next = crypto.randomUUID();
  const p = {
    action: "reset",
    company: "bakheet",
    password: next,
    target: "staff",
  };
  await assert.rejects(changePassword(db, "staff", p, "test"), { status: 403 });
  q.exec(
    "INSERT INTO app__company_memberships VALUES('staff','other',1,'staff','contracts',1)",
  );
  await assert.rejects(changePassword(db, "user", p, "test"), { status: 403 });
  q.exec("DELETE FROM app__company_memberships WHERE company_id='other'");
  await changePassword(db, "user", p, "test");
  await assert.rejects(actor(db, before.access_token), { status: 401 });
  await assert.rejects(login(db, { username: "staffdemo", password }, "test"), {
    status: 401,
  });
  await login(db, { username: "staffdemo", password: next }, "test");
  assert.ok(
    !JSON.stringify(
      q.prepare("SELECT * FROM app__audit_events").all(),
    ).includes(next),
  );
});
test("administrator rename must confirm password and supply the right version", async (t) => {
  const { db, password } = setup(t);
  const p = {
    company: "bakheet",
    name: "مدير تجريبي",
    username: "example",
    phone:"07701234567",
    version: 1,
    current: password,
  };
  await assert.rejects(
    renameSelf(db, "user", { ...p, current: "wrong" }, "test"),
    { status: 401 },
  );
  await assert.rejects(renameSelf(db,"user",{...p,username:"admintest"},"test"),{status:400});
  await renameSelf(db, "user", p, "test");
  const me=(await members(db,"user",p)).find(m=>m.id==="user");
  assert.equal(me.phone,p.phone);
  assert.equal(me.name,p.name);
  await assert.rejects(renameSelf(db, "user", p, "test"), { status: 409 });
  assert.equal(
    (await members(db, "user", p)).find((m) => m.id === "user").username,
    p.username,
  );
});
