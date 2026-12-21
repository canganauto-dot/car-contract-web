import test from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { gzipSync } from "node:zlib";
import { fixture } from "./db.mjs";
import {
  login,
  refresh,
  actor,
  logout,
  expire,
  checkLimit,
} from "../worker/auth.mjs";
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
test("remembered devices renew past day 14 while temporary sessions keep their original cutoff", async (t) => {
  const { db, user } = setup(t);
  const day = 86400000;
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const start = Date.now();
  const temp = await login(db, user, "test");
  const saved = await login(db, { ...user, remember: true }, "test");
  const sessions = () => db.db.prepare(
    "SELECT started,expires,refresh_expires FROM cf_sessions ORDER BY refresh_expires",
  ).all();
  assert.deepEqual(sessions().map(s => s.refresh_expires - start), [14*day,14*day]);
  assert.equal(sessions()[1].expires - start, 3600000);
  t.mock.timers.tick(13*day);
  const temp2 = await refresh(db, temp.refresh_token);
  const saved2 = await refresh(db, saved.refresh_token, undefined, true);
  assert.equal(sessions()[0].refresh_expires, start + 14*day);
  assert.equal(sessions()[1].refresh_expires, Date.now() + 14*day);
  assert.equal(sessions()[1].started, start);
  t.mock.timers.tick(2*day);
  await expire(db);
  await assert.rejects(refresh(db, temp2.refresh_token), {status:401});
  await assert.rejects(actor(db, saved2.access_token), {status:401});
  const saved3 = await refresh(db, saved2.refresh_token, undefined, true);
  assert.equal((await actor(db, saved3.access_token)).id, "user");
  await assert.rejects(refresh(db, saved2.refresh_token, undefined, true), {status:401});
  t.mock.timers.tick(13*day);
  const saved4 = await refresh(db, saved3.refresh_token, undefined, true);
  assert.equal(sessions()[0].started, start);
  t.mock.timers.tick(14*day);
  await assert.rejects(refresh(db, saved4.refresh_token, undefined, true), {status:401});
  await expire(db);
  assert.equal(sessions().length, 0);
});
test("an existing remembered cookie can renew before the old cutoff, never after revocation", async (t) => {
  const { db, user } = setup(t);
  const old = await login(db, user, "test");
  db.db.exec("UPDATE cf_sessions SET refresh_expires=started+3600000");
  const renewed = await refresh(db, old.refresh_token, undefined, true);
  assert.ok(db.db.prepare("SELECT refresh_expires-started AS ttl FROM cf_sessions").get().ttl >= 14*86400000);
  db.db.exec("UPDATE app__employees SET active=0");
  await assert.rejects(refresh(db, renewed.refresh_token, undefined, true), {status:401});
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
  for (let i = 0; i < 4; i++)
    await assert.rejects(login(db, { ...user, password: "wrong" }, "test"), {
      status: 401,
    });
  await assert.rejects(
    login(db, { ...user, password: "wrong" }, "test"),
    (e) => e.status === 429 && e.retryAfter > 890 && e.retryAfter <= 900,
  );
  await assert.rejects(login(db, user, "other"), { status: 429 });
  for (let i = 0; i < 52; i++)
    await assert.rejects(
      login(db, { ...user, username: " EXAMPLE " }, "other"),
      { status: 429 },
    );
  await assert.rejects(login(db, { ...user, username: "different" }, "other"), {
    status: 401,
  });
  db.db.exec("UPDATE cf_login_limits SET window=0");
  for (let i = 0; i < 6; i++)
    assert.ok((await login(db, user, "test")).access_token);
  await expire(db);
  assert.equal(
    db.db.prepare("SELECT count(*) AS n FROM cf_login_limits").get().n,
    0,
  );
});
test("a successful sign-in resets consecutive failures only for its own user", async (t) => {
  const { db, user } = setup(t);
  for (let x = 0; x < 4; x++)
    await assert.rejects(
      login(db, { ...user, password: "mistake" }, "office"),
      { status: 401 },
    );
  assert.ok((await login(db, user, "office")).access_token);
  await assert.rejects(login(db, { ...user, password: "mistake" }, "office"), {
    status: 401,
  });
});
test("shared branch network and simultaneous login attempts", async (t) => {
  const { db, user } = setup(t);
  const attempts = await Promise.allSettled(
    Array.from({ length: 9 }, (_, i) =>
      checkLimit(db, "net" + i, user.username),
    ),
  );
  assert.equal(attempts.filter((a) => a.status === "fulfilled").length, 5);
  assert.equal(attempts.filter((a) => a.reason?.status === 429).length, 4);
  for (let i = 0; i < 50; i++) await checkLimit(db, "branch", "another" + i);
  await assert.rejects(checkLimit(db, "branch", "unrelated"), { status: 429 });
  assert.equal(
    typeof (await checkLimit(db, "elsewhere", "unrelated")),
    "function",
  );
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

import { runInNewContext } from "node:vm";
import { readFileSync as readClient } from "node:fs";
test("browser recovers a dropped rotation reply without accepting a replay", async (t) => {
  const { db, user } = setup(t);
  const s = readClient(new URL("../../cloud.js", import.meta.url), "utf8");
  const methods = s.slice(
    s.indexOf("  async rotateSession("),
    s.indexOf("  async gate("),
  );
  let stored,
    calls = 0;
  const client = runInNewContext("({" + methods + "})", {
    crypto,
    TextEncoder,
    navigator: { onLine: true },
    sessionStorage: {
      setItem: (k, x) => {
        stored = JSON.parse(x);
      },
    },
  });
  const original = await login(db, user, "test");
  Object.assign(client, {
    tokens: original,
    endpoint: "https://example.invalid/api/contract-access",
    accept(result) {
      this.tokens = result;
    },
    async call(action, p) {
      assert.equal(stored.rotation, p.rotation);
      const result = await refresh(db, p.refresh_token, p.rotation);
      if (++calls === 1)
        throw Object.assign(Error("lost"), { diagnostic: "network" });
      return result;
    },
  });
  await Promise.all([client.renew(), client.renew()]);
  assert.equal(calls, 2);
  assert.equal(client.tokens.refresh_token, stored.next);
  assert.equal((await actor(db, client.tokens.access_token)).id, "user");
  await assert.rejects(refresh(db, original.refresh_token, original.rotation), {
    status: 401,
  });
});
