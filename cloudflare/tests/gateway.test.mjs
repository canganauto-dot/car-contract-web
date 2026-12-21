import gateway from "../gateway.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const origin = "https://bakheet-contracts.pages.dev";
function send(data, env, options = {}) {
  const method = options.method || "POST";
  return gateway.fetch(
    new Request(origin + "/api/contract-access" + (options.query || ""), {
      method,
      headers: {
        "cf-connecting-ip": "192.0.2.8",
        origin,
        "content-type": "application/json",
        ...options.headers,
      },
      body:
        method === "POST"
          ? data instanceof Uint8Array
            ? data
            : JSON.stringify(data)
          : undefined,
    }),
    env,
  );
}
test("maintenance and missing bindings never fall back to an old backend", async () => {
  for (const env of [{}, { BAKHEET: {}, MAINTENANCE: "1" }]) {
    const r = await send({ action: "login" }, env);
    assert.equal(r.status, 503);
    assert.match(r.headers.get("cache-control"), /no-store/);
  }
});
test("reject foreign requests, old setup actions, untrusted content and missing sessions", async () => {
  let called = 0;
  const guard = {
    BAKHEET: {
      requestOperation() {
        called++;
      },
      signedPDF() {
        called++;
      },
    },
  };
  for (const [data, options, code] of [
    [{ action: "issue" }, {}, 401],
    [{ action: "login" }, { headers: { origin: "https://example.com" } }, 403],
    [{ action: "login" }, { headers: { "sec-fetch-site": "cross-site" } }, 403],
    [{ action: "login" }, { method: "GET" }, 405],
    [{ action: "login" }, { headers: { "content-type": "text/plain" } }, 415],
    [{ action: "bootstrap" }, {}, 404],
    [{ action: "push_retry" }, {}, 404],
    [{ action: "request_access", message: "a".repeat(17000) }, {}, 413],
    [
      new Uint8Array(4),
      { headers: { "content-type": "application/pdf" } },
      401,
    ],
    [
      new Uint8Array(4),
      {
        headers: {
          "content-type": "application/pdf",
          authorization: "Bearer dummy",
        },
        query: "?path=forbidden",
      },
      400,
    ],
  ])
    assert.equal((await send(data, guard, options)).status, code);
  assert.equal(called, 0);
});
test("only the platform address and authorization header supply credentials", async () => {
  const env = {
    BAKHEET: {
      requestOperation(p, key, ip) {
        assert.deepEqual(p, { action: "session" });
        assert.equal(key, "authorized");
        assert.equal(ip, "192.0.2.8");
        return Response.json(true);
      },
    },
  };
  const r = await send(
    { action: "session", actor: "forged", bearer: "forged" },
    env,
    {
      headers: {
        authorization: "Bearer authorized",
        "x-forwarded-for": "untrusted",
      },
    },
  );
  assert.equal(r.status, 200);
});
test("browser sessions use a host cookie, with a separate non-secret selector", async () => {
  for (const remember of [true, false]) {
    const a = "a".repeat(64),
      b = "b".repeat(64),
      c = "c".repeat(64);
    const env = {
      BAKHEET: {
        requestOperation(input, token) {
          if (input.action === "refresh") {
            assert.equal(input.refresh_token, b);
            assert.equal(input.rememberedDevice, remember);
          }
          if (input.action === "logout") {
            assert.equal(token, c);
            return Response.json({ ok: true });
          }
          return Response.json({
            access_token: input.action === "login" ? a : c,
            refresh_token: b,
            expires_at: 1234,
            account: { userId: "example" },
          });
        },
        signedPDF(data, token) {
          assert.equal(token, a);
          return Response.json({ ok: true });
        },
      },
    };
    const start = await send({ action: "login", remember }, env);
    const cookie = start.headers.get("set-cookie"),
      data = await start.json();
    assert.match(
      cookie,
      /^__Host-bakheet-\w+=.*; Path=\/; HttpOnly; Secure; SameSite=Strict/,
    );
    assert.equal(cookie.includes("Max-Age=1209600"), remember);
    assert.match(start.headers.get("cache-control"), /no-store/);
    assert.deepEqual(Object.keys(data).sort(), [
      "account",
      "expires_at",
      "sessionKey",
    ]);
    const headers = { authorization: "Bearer " + data.sessionKey };
    assert.equal((await send({ action: "me" }, env, { headers })).status, 401);
    headers.cookie = cookie.split(";")[0];
    assert.equal(
      (
        await send({ action: "me" }, env, {
          headers: { ...headers, origin: "" },
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await send(new Uint8Array(8), env, {
          headers: { ...headers, "content-type": "application/pdf" },
        })
      ).status,
      200,
    );
    const renew = await send({ action: "refresh", remember: !remember, rememberedDevice: !remember }, env, {
      headers,
    });
    assert.equal((await renew.json()).sessionKey, data.sessionKey);
    assert.equal(
      renew.headers.get("set-cookie").includes("Max-Age="),
      remember,
    );
    headers.cookie = renew.headers.get("set-cookie").split(";")[0];
    const end = await send({ action: "logout" }, env, { headers });
    assert.match(end.headers.get("set-cookie"), /Max-Age=0/);
  }
});
test("the private session survives a lost cookie renewal once and is revoked on sign-out", async (t) => {
  const { fixture } = await import("./db.mjs");
  const { login, refresh, logout, actor } = await import("../worker/auth.mjs");
  const bcrypt = (await import("bcryptjs")).default,
    db = fixture();
  t.after(() => db.db.close());
  const password = crypto.randomUUID();
  db.db
    .prepare("INSERT INTO auth__users VALUES(?,?,NULL,NULL,NULL)")
    .run("user", bcrypt.hashSync(password, 5));
  const env = {
    BAKHEET: {
      async requestOperation(p, bearer, address) {
        try {
          if (p.action === "logout")
            return Response.json(await logout(db, bearer));
          if (p.action === "session")
            return Response.json(await actor(db, bearer));
          const tokens =
            p.action === "login"
              ? await login(db, p, address)
              : await refresh(db, p.refresh_token, p.rotation, p.rememberedDevice);
          return Response.json({
            ...tokens,
            account: { userId: (await actor(db, tokens.access_token)).id },
          });
        } catch (error) {
          if (!error.status) throw error;
          return Response.json(
            { error: error.message },
            { status: error.status },
          );
        }
      },
    },
  };
  const start = await send(
    { action: "login", username: "example", password },
    env,
  );
  const first = start.headers.get("set-cookie").split(";")[0];
  const headers = {
    authorization: "Bearer " + (await start.json()).sessionKey,
    cookie: first,
  };
  const retry = { action: "refresh", rotation: "1".repeat(64) };
  const lost = await send(retry, env, { headers });
  assert.equal(lost.status, 200);
  assert.equal(
    (await send({ action: "session" }, env, { headers })).status,
    401,
  );
  const recovered = await send({ ...retry, recover: true }, env, { headers });
  assert.equal(recovered.status, 200);
  assert.equal(
    (await send({ ...retry, recover: true }, env, { headers })).status,
    401,
  );
  headers.cookie = recovered.headers.get("set-cookie").split(";")[0];
  assert.equal(
    (await send({ action: "session" }, env, { headers })).status,
    200,
  );
  assert.equal(
    (await send({ action: "logout" }, env, { headers })).status,
    200,
  );
  assert.equal(
    (await send({ action: "session" }, env, { headers })).status,
    401,
  );
});
test("private service faults never expose payloads or server details", async () => {
  const r = await send(
    { action: "login" },
    {
      BAKHEET: {
        requestOperation() {
          throw Error("sensitive");
        },
      },
    },
  );
  assert.equal(r.status, 503);
  assert.doesNotMatch(await r.text(), /sensitive/);
});
