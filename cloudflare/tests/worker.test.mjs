import test from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { gzipSync } from "node:zlib";
import { fixture } from "./db.mjs";
import { login, refresh, actor, logout } from "../worker/auth.mjs";
import { branchPolicy, canIssue } from "../worker/access.mjs";
import { unpack, sha256 } from "../worker/data.mjs";
function setup(t) {
  const db = fixture();
  t.after(() => db.db.close());
  const user = { username: "example", password: crypto.randomUUID() };
  db.db
    .prepare("INSERT INTO auth__users VALUES(?,?,NULL,NULL,NULL)")
    .run("user", bcrypt.hashSync(user.password, 10));
  return { db, user };
}
test("authenticate, rotate once, reject replay and sign out", async (t) => {
  const { db, user } = setup(t);
  const params = await login(db, user, "test");
  assert.equal((await actor(db, params.access_token)).id, "user");
  const current = await refresh(db, params.refresh_token);
  await assert.rejects(refresh(db, params.refresh_token), { status: 401 });
  await assert.rejects(actor(db, params.access_token), { status: 401 });
  assert.equal((await actor(db, current.access_token)).id, "user");
  await logout(db, current.access_token);
  await assert.rejects(actor(db, current.access_token), { status: 401 });
  await assert.rejects(refresh(db, current.refresh_token), { status: 401 });
});
test("wrong identity, wrong password and expired deadline", async (t) => {
  const { db, user } = setup(t);
  await assert.rejects(login(db, { ...user, username: "nobody" }, "test"), {
    status: 401,
  });
  await assert.rejects(login(db, { ...user, password: "wrong" }, "test"), {
    status: 401,
  });
  const s = await login(db, user, "test");
  db.db.exec(
    "INSERT INTO contract_private__staff_password_deadlines VALUES('user',datetime('now','-2 days'),NULL,'co',NULL,NULL)",
  );
  await assert.rejects(actor(db, s.access_token), { status: 401 });
  await assert.rejects(refresh(db, s.refresh_token), { status: 401 });
  assert.deepEqual(await login(db, user, "test"), {
    passwordChangeRequired: true,
  });
  db.db.exec(
    "CREATE TABLE app__audit_events(company_id TEXT,actor_id TEXT,action TEXT,entity_type TEXT,entity_id TEXT,occurred_at TEXT,detail TEXT)",
  );
  await assert.rejects(
    login(db, { ...user, newPassword: "short" }, "test", true),
    { status: 400 },
  );
  const next = crypto.randomUUID() + "a1";
  assert.deepEqual(
    await login(db, { ...user, newPassword: next }, "test", true),
    { changed: true },
  );
  await assert.rejects(login(db, user, "test"), { status: 401 });
  const renewed = await login(db, { ...user, password: next }, "test");
  assert.ok(renewed.access_token);
  assert.equal(
    db.db.prepare("SELECT count(*) AS n FROM app__audit_events").get().n,
    1,
  );
});
test("deactivate and reactivate revokes both tokens", async (t) => {
  const { db, user } = setup(t);
  const s = await login(db, user, "test");
  db.db.exec("UPDATE app__employees SET active=0");
  await assert.rejects(login(db, user, "test"), { status: 401 });
  db.db.exec("UPDATE app__employees SET active=1");
  await assert.rejects(actor(db, s.access_token), { status: 401 });
  await assert.rejects(refresh(db, s.refresh_token), { status: 401 });
});
test("login throttling applies before credential verification", async (t) => {
  const { db, user } = setup(t);
  for (let i = 0; i < 10; i++)
    await assert.rejects(login(db, { ...user, password: "wrong" }, "test"), {
      status: 401,
    });
  await assert.rejects(login(db, user, "other"), { status: 429 });
});
test("individual issue permission does not grant archive, company or branch access", async (t) => {
  const { db } = setup(t);
  const scope = await branchPolicy(db, "user", "bakheet");
  assert.equal(scope.size, 1);
  assert.equal(scope.get("a").archive, false);
  assert.equal(await canIssue(db, scope.get("a"), { standaloneBook: 2 }), true);
  assert.equal(
    await canIssue(db, scope.get("a"), { standaloneBook: 3 }),
    false,
  );
  assert.equal(
    await canIssue(db, scope.get("b"), { standaloneBook: 2 }),
    false,
  );
  assert.equal((await branchPolicy(db, "user", "other")).size, 0);
  db.db.exec("UPDATE app__company_memberships SET role='administrator'");
  assert.equal((await branchPolicy(db, "user", "bakheet")).size, 2);
  assert.equal((await branchPolicy(db, "user", "other")).size, 0);
});
test("agent sees transfer-only archive and may not issue", async (t) => {
  const { db } = setup(t);
  db.db.exec("UPDATE app__company_memberships SET department='agent'");
  const grants = await branchPolicy(db, "user", "bakheet");
  for (const id of ["a", "b"]) {
    assert.equal(grants.get(id).archive, false);
    assert.equal(grants.get(id).transfer, true);
    assert.equal(
      await canIssue(db, grants.get(id), { contractType: "cash" }),
      false,
    );
  }
});
test("large field integrity, text impersonation and missing data", async (t) => {
  const { db } = setup(t);
  const text = "قالب عقد ".repeat(5400);
  const raw = Buffer.from(text);
  const id = await sha256(raw);
  const ref = Buffer.concat([
    Buffer.from([255, 66, 75, 49, 84]),
    Buffer.from(id, "hex"),
  ]);
  db.db.exec("CREATE TABLE cf_payload(digest TEXT,part INTEGER,content BLOB)");
  db.db.prepare("INSERT INTO cf_payload VALUES(?,0,?)").run(id, gzipSync(raw));
  assert.equal(await unpack(db, ref), text);
  assert.equal(await unpack(db, id), id);
  db.db.prepare("UPDATE cf_payload SET content=?").run(gzipSync("changed"));
  await assert.rejects(unpack(db, ref), /digest/);
  db.db.exec("DELETE FROM cf_payload");
  await assert.rejects(unpack(db, ref), /Missing/);
});
