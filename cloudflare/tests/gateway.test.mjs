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
