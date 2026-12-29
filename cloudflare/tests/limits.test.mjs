import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import bcrypt from "bcryptjs";
import { fixture } from "./db.mjs";
import { admit, tooMany, supportedAction } from "../worker/limits.mjs";
import { operation } from "../worker/operations.mjs";
import { upload } from "../worker/upload.mjs";
import { login } from "../worker/auth.mjs";
import gateway from "../gateway.mjs";

const source = (path) =>
  readFileSync(new URL("../" + path, import.meta.url), "utf8");
const { ratelimits } = JSON.parse(source("wrangler.live.json"));
function environment() {
  return Object.fromEntries(
    ratelimits.map(({ name, simple }) => {
      const slots = new Map();
      return [
        name,
        {
          limit({ key }) {
            const now = Date.now();
            let row = slots.get(key);
            if (!row || row.end <= now)
              slots.set(key, (row = { end: now + simple.period * 1000, n: 0 }));
            return { success: ++row.n <= simple.limit };
          },
        },
      ];
    }),
  );
}
test("every supported operation is classified and both deployments use distinct counters", async () => {
  const actions = source("worker/diagnostics.mjs")
    .split("\x60")[1]
    .trim()
    .split(/\s+/);
  assert.ok(actions.length >= 106);
  const routed = [
    ...source("worker/operations.mjs").matchAll(/p\.action\s*===\s*"(\w+)"/g),
  ].map((m) => m[1]);
  assert.ok(routed.length > 80);
  const env = environment();
  for (const action of new Set([...actions, ...routed])) {
    assert.ok(supportedAction(action), action);
    if (action !== "request_access")
      await (
        await admit(env, action, "office")
      )?.("employee-" + action);
  }
  await assert.rejects(admit(env, "unclassified", "office"), { status: 403 });
  await assert.rejects(admit(env, "list", ""), { status: 400 });
  const other = JSON.parse(source("wrangler.json")).ratelimits;
  assert.deepEqual(
    other.map(({ name, simple }) => [name, simple]),
    ratelimits.map(({ name, simple }) => [name, simple]),
  );
  assert.equal(
    new Set([...ratelimits, ...other].map((r) => r.namespace_id)).size,
    ratelimits.length * 2,
  );
});
test("limits isolate staff on the same network and include a non-cacheable cooldown", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const env = environment();
  const charge = await admit(env, "push_test", "office");
  for (let i = 0; i < 5; i++) await charge("a");
  await assert.rejects(
    (await admit(env, "push_test", "another"))("a"),
    (err) => {
      const r = tooMany(err);
      assert.equal(r.status, 429);
      assert.equal(r.headers.get("Retry-After"), "60");
      assert.match(r.headers.get("Cache-Control"), /no-store/);
      return true;
    },
  );
  await charge("b");
  await (
    await admit(env, "list", "office")
  )("a");
  t.mock.timers.tick(60000);
  await charge("a");
});
test("shared signup reservation persists across locations and expires", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const DB = fixture();
  t.after(() => DB.db.close());
  const env = { ...environment(), DB };
  const request = (e) => admit(e, "request_access", "office");
  for (let i = 0; i < 5; i++) await request(env);
  await assert.rejects(request(env), { status: 429, retryAfter: 60 });
  const results = await Promise.allSettled(
    Array.from({ length: 10 }, () => request({ ...environment(), DB })),
  );
  assert.equal(results.filter((x) => x.status === "fulfilled").length, 7);
  await assert.rejects(request({ ...environment(), DB }), {
    status: 429,
    retryAfter: 3600,
  });
  const row = DB.db.prepare("SELECT * FROM cf_login_limits").get();
  assert.equal(row.attempts, 12);
  assert.ok(!row.subject.includes("office"));
  await admit(env, "request_access", "different");
  t.mock.timers.tick(3600000);
  await request(env);
});
test("session identity is charged before operation, file access or storage", async (t) => {
  const DB = fixture();
  t.after(() => DB.db.close());
  const user = { username: "example", password: crypto.randomUUID() };
  DB.db
    .prepare("INSERT INTO auth__users VALUES(?,?,NULL,NULL,NULL)")
    .run("user", bcrypt.hashSync(user.password, 10));
  const { access_token } = await login(DB, user, "test");
  const stop = async (id) => {
    assert.equal(id, "user");
    throw Error("stopped");
  };
  for (const action of [
    "password_status",
    "file",
    "ownership_file",
    "issue",
    "draft",
    "remove",
  ])
    await assert.rejects(
      operation(
        { DB, WRITE_MODE: "enabled" },
        { action, actor: "other" },
        access_token,
        "test",
        stop,
      ),
      /stopped/,
    );
  await assert.rejects(
    upload(
      { DB, WRITE_MODE: "enabled" },
      access_token,
      {
        purpose: "signed_pdf",
        record: "a",
        revision: "b",
        request: crypto.randomUUID(),
      },
      new TextEncoder().encode("%PDF-data").buffer,
      stop,
    ),
    /stopped/,
  );
});
test("burst and total cover different actions, including PDF upload", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const env = environment();
  for (let j = 0; j < 4; j++) {
    for (let i = 0; i < 60; i++)
      await (
        await admit(env, ["list", "read", "session", "members"][j], "office")
      )("user");
    await assert.rejects((await admit(env, "signed_pdf", "office"))("user"), {
      status: 429,
      retryAfter: 10,
    });
    t.mock.timers.tick(11000);
  }
  await assert.rejects((await admit(env, "draft", "office"))("user"), {
    status: 429,
    retryAfter: 60,
  });
  t.mock.timers.tick(16000);
  await (
    await admit(env, "draft", "office")
  )("user");
});
test("both gateway and private service cap network bursts and recover", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const env = environment();
  const bad = (address) =>
    gateway.fetch(
      new Request("https://test.invalid/api/contract-access", {
        headers: { "CF-Connecting-IP": address },
      }),
      {},
    );
  for (let i = 0; i < 360; i++) {
    assert.equal((await bad("office")).status, 405);
    await admit(env, "list", "office");
  }
  assert.equal((await bad("office")).status, 429);
  await assert.rejects(admit(env, "read", "office"), {
    status: 429,
    retryAfter: 10,
  });
  assert.equal((await bad("another")).status, 405);
  t.mock.timers.tick(10000);
  assert.equal((await bad("office")).status, 405);
  await admit(env, "list", "office");
});

test("gateway counts streamed PDF bytes before forwarding and releases the budget", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const block = new Uint8Array(1000000);
  let sent = 0;
  const env = {
    BAKHEET: {
      signedPDF(p, bearer, bytes, address) {
        sent++;
        assert.equal(address, "upload-office");
        return Response.json(true);
      },
    },
  };
  const send = () =>
    gateway.fetch(
      new Request("https://test.invalid/api/contract-access", {
        method: "POST",
        duplex: "half",
        headers: {
          "CF-Connecting-IP": "upload-office",
          "Content-Type": "application/pdf",
          authorization: "Bearer " + "a".repeat(64),
        },
        body: new ReadableStream({
          start(controller) {
            for (let i = 0; i < 13; i++) controller.enqueue(block);
            controller.close();
          },
        }),
      }),
      env,
    );
  for (let i = 0; i < 4; i++) assert.equal((await send()).status, 200);
  assert.equal((await send()).status, 429);
  assert.equal(sent, 4);
  t.mock.timers.tick(10000);
  assert.equal((await send()).status, 200);
});
