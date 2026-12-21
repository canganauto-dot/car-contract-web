import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { startDiagnostic, dailyLimitResponse } from "../worker/diagnostics.mjs";

test("daily read and write limits report Baghdad reset without exposing SQL or confusing other failures", async (t) => {
  t.mock.method(Date, "now", () => Date.parse("2026-12-21T23:59:59.800Z"));
  const logs = [];
  t.mock.method(console, "error", (event) => logs.push(event));
  for (const kind of ["read", "write"]) {
    const inner = Error("D1_ERROR: Your account has exceeded D1's free tier daily row " + kind + " limit. SQL: private_info");
    const error = kind === "read" ? inner : Error("D1_ERROR: batch", {cause:inner});
    const response = dailyLimitResponse(error);
    startDiagnostic({action:"login"},kind==="write")(response,error);
    assert.equal(response.status,503);
    assert.equal(response.headers.get("retry-after"),"1");
    assert.match(response.headers.get("cache-control"),/no-store/);
    const body=await response.json();
    assert.equal(body.code,"daily_limit");
    assert.match(body.error,/٣ فجراً بتوقيت بغداد/);
    assert.doesNotMatch(JSON.stringify(body),/SQL|private_info/);
    assert.equal(logs.at(-1).reason,"d1_daily_limit");
  }
  assert.equal(dailyLimitResponse(Error("D1_ERROR: no such table")),null);
  assert.equal(dailyLimitResponse(Error("Rate limit exceeded")),null);
  assert.equal(dailyLimitResponse(null),null);
});

test("RPC diagnostics classify errors without recording private fields", (t) => {
  const logs = [];
  t.mock.method(console, "error", (event) => logs.push(event));
  const secret = "sensitive-value";
  const input = {
    action: "ownership_list",
    before: secret,
    record: secret,
    data: { buyer: secret },
    company: secret,
  };
  const error = Error("D1_TYPE_ERROR: Type 'undefined' " + secret);
  const response = Response.json({ error: secret }, { status: 500 });
  assert.equal(startDiagnostic(input)(response, error), response);
  assert.deepEqual(logs[0], {
    event: "contract_rpc",
    action: "ownership_list",
    status: 500,
    elapsedMs: logs[0].elapsedMs,
    reason: "d1_undefined",
    hasBefore: true,
    hasCursor: false,
  });
  startDiagnostic({ action: secret })(response, error);
  assert.equal(logs[1].action, "unknown");
  startDiagnostic(input, true)(response, error);
  assert.equal(logs[2].action, "signed_pdf");
  assert.ok(!JSON.stringify(logs).includes(secret));
  assert.equal(response.bodyUsed, false);
});

test("all routed actions are recognized and responses stay readable even if logging fails", async (t) => {
  const source = readFileSync(
    new URL("../worker/operations.mjs", import.meta.url),
    "utf8",
  );
  const log = t.mock.method(console, "log", () => {});
  const response = new Response("synthetic file");
  for (const [, action] of source.matchAll(/p[.]action\s*===\s*"([a-z_]+)"/g)) {
    assert.equal(startDiagnostic({ action })(response), response);
    const event = log.mock.calls.at(-1).arguments[0];
    assert.equal(event.action, action);
    assert.equal(event.status, 200);
    assert.ok(Number.isFinite(event.elapsedMs));
  }
  assert.ok(log.mock.callCount() > 80);
  log.mock.mockImplementation(() => {
    throw Error("unavailable");
  });
  assert.equal(startDiagnostic({ action: "file" })(response), response);
  assert.equal(await response.text(), "synthetic file");
});
