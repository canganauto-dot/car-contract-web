// In-memory benchmark. No network, D1 credentials or production records.
// Usage: node cloudflare/tests/performance.mjs [path-to-baseline-checkout] [delay-ms] [runs]
import { strict as assert } from "node:assert";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as pause } from "node:timers/promises";
import { staging } from "./db.mjs";
import { operation } from "../worker/operations.mjs";
import { sha256 } from "../worker/data.mjs";

const [root, delay = "0", runs = "7"] = process.argv.slice(2);
const original = root
  ? (
      await import(
        pathToFileURL(resolve(root, "cloudflare/worker/operations.mjs"))
      )
    ).operation
  : null;
const db = staging({ after() {} });
const sql = db.db;
const token = "a".repeat(64);
const now = Date.now();
const hash = await sha256(new TextEncoder().encode(token));
sql
  .prepare(
    "INSERT INTO cf_sessions VALUES ('benchmark','demo',?,'unused',?,?,?)",
  )
  .run(hash, now, now + 3600000, now + 7200000);
sql.exec(`
 INSERT INTO app__companies(id,code,name,legal_name,active,created_at,shared_brand,brand_profile,plate_company_routing)
 VALUES('second','other','second','second',1,CURRENT_TIMESTAMP,1,'{}',1);
 INSERT INTO app__branches(id,company_id,code,name,active) VALUES('shared','second','X','A',1);
 INSERT INTO app__company_memberships VALUES('second','demo','staff',1,1,'contracts');
 INSERT INTO app__branch_memberships VALUES('second','shared','demo','employee',1);`);
const sellers = Array.from(
  { length: 8 },
  (_, i) => "11111111-1111-4111-8111-11111111111" + i,
);
for (const [i, s] of sellers.entries())
  sql.exec(`
 INSERT INTO auth__users(id,is_sso_user,is_anonymous) VALUES('${s}',0,0);
 INSERT INTO app__employees VALUES('${s}','Seller ${String.fromCharCode(65 + i)}',1,CURRENT_TIMESTAMP);
 INSERT INTO app__company_memberships VALUES('test','${s}','staff',1,1,'sales');
 INSERT INTO app__branch_memberships VALUES('test','br','${s}','employee',1);`);
const ticket = (i) => ({
  company: "bakheet",
  record: "record-" + i,
  version: 0,
  data: {
    recordId: "record-" + i,
    number: String(i),
    companyId: "bakheet",
    numberBranch: "A",
    contractType: "cash",
    buyer: "Fixture " + i,
    total: "500",
    cashReceived: "500",
    vin: "DEMO-" + i,
    contractDate: "2026-12-19",
    formSellerId: sellers[i % 8],
    formFees: "525",
  },
});
const makeIssue = (i) => ({
  ...ticket(i),
  action: "issue",
  config: { issuedOwnershipPages: [{ id: 0, name: "Transfer" }] },
  confirmedPrint: true,
  printRequest: crypto.randomUUID(),
});
let issued;
const reserve = sql.prepare(
  "INSERT INTO contract_private__reservations VALUES(?, 'test','br','demo','A',?,0,?,0,2026)",
);
for (let i = 2; i < 34; i++) {
  reserve.run("record-" + i, i, String(i));
  if (i < 32)
    issued = await (original || operation)(
      { DB: db, WRITE_MODE: "enabled" },
      makeIssue(i),
      token,
      "local",
    );
}
sql.exec(`${process.env.LEGACY_LABELS ? "UPDATE contract_private__sales_forms SET author_label=NULL;" : ""}
 DELETE FROM contract_private__form_alerts WHERE recipient='demo';
 INSERT INTO contract_private__form_alerts(recipient,company_id,branch_id,form_id,version,kind,created_at,seen,event_actor_name)
 SELECT 'demo',company_id,branch_id,id,version,'published',changed,0,'Fixture' FROM contract_private__sales_forms;`);
const issue = makeIssue(33);
const jobs = {
  session: (call) => call({ action: "session" }),
  detail: (call) =>
    call({
      action: "read",
      record: "record-31",
      revision: issued.revision,
      includeTimeline: true,
    }),
  contracts: (call) =>
    call({ action: "document_page", mode: "archive", size: 25 }),
  ownership: async (call) => {
    const result = await call({
      action: "ownership_list",
      includePrinted: true,
      includeLinks: true,
    });
    if (!Array.isArray(result))
      return { items: result.items, links: result.links };
    const records = [...new Set(result.map((r) => r.record))];
    return {
      items: result,
      links: await call({ action: "document_page", mode: "links", records }),
    };
  },
  alerts: (call) => call({ action: "alerts" }),
  forms: (call) => call({ action: "forms_list" }),
  draft: (call) => call({ action: "draft", ...ticket(32) }),
  issue: (call) => call(issue),
};
async function run(action, fn, latency) {
  const stats = { trips: 0, statements: 0, calls: 0 };
  async function trip(count, op) {
    stats.trips++;
    stats.statements += count;
    if (latency) await pause(latency);
    return op();
  }
  const raw = new WeakMap();
  function wrap(stmt) {
    const wrapped = { bind: (...args) => wrap(stmt.bind(...args)) };
    for (const key of ["all", "first", "run", "raw"])
      if (stmt[key]) wrapped[key] = () => trip(1, () => stmt[key]());
    raw.set(wrapped, stmt);
    return wrapped;
  }
  const DB = {
    prepare: (query) => wrap(db.prepare(query)),
    batch: (stmts) =>
      trip(stmts.length, () => db.batch(stmts.map((s) => raw.get(s)))),
  };
  const call = (p) => {
    stats.calls++;
    return fn(
      { DB, WRITE_MODE: "enabled" },
      { company: "bakheet", ...p },
      token,
      "local",
    );
  };
  // Savepoints below isolate all fixture writes.
  const snapshot = sql.prepare("SELECT total_changes() AS n").get().n;
  const start = performance.now();
  const value = await jobs[action](call);
  const ms = performance.now() - start;
  if (action !== "draft" && action !== "issue")
    assert.equal(sql.prepare("SELECT total_changes() AS n").get().n, snapshot);
  if (action === "contracts" || action === "alerts")
    assert.equal((value.rows || value).length, 25);
  if (action === "forms") assert.equal(value.length, 30);
  if (action === "ownership") {
    assert.equal(value.items.length, 25);
    assert.equal(value.links.rows.length, 25);
  }
  if (action === "draft") assert.equal(value.version, 1);
  if (action === "issue") {
    assert.ok(value.revision);
    assert.equal(value.formPublishedNow, true);
    const { revision, issuedAt, ...receipt } = value;
    const payments = sql
      .prepare(
        "SELECT ordinal,kind,label,amount,due_date FROM app__payment_schedule WHERE revision_id=? ORDER BY ordinal",
      )
      .all(revision);
    return { value: { receipt, payments }, ms, ...stats };
  }
  return { value, ms, ...stats };
}
const versions = original ? [original, operation] : [operation];
const outputs = {};
// DB wrapper batch uses BEGIN. Use savepoints here to roll back each fixture operation.
db.batch = (stmts) => {
  sql.exec("SAVEPOINT batch1");
  try {
    const rows = stmts.map((s) => s.all());
    sql.exec("RELEASE batch1");
    return rows;
  } catch (e) {
    sql.exec("ROLLBACK TO batch1; RELEASE batch1");
    throw e;
  }
};
const clean = (key, value) => (key === "passwordClock" ? 0 : value);
for (const action of Object.keys(jobs)) {
  const stats = versions.map(() => []);
  for (let i = 0; i <= Number(runs); i++) {
    let prior;
    for (const j of i % 2
      ? [...versions.keys()].reverse()
      : [...versions.keys()]) {
      sql.exec("SAVEPOINT bench");
      const sample = await run(action, versions[j], i ? Number(delay) : 0);
      sql.exec("ROLLBACK TO bench; RELEASE bench");
      const value = JSON.stringify(sample.value, clean);
      if (prior) assert.deepEqual(JSON.parse(value), JSON.parse(prior), action);
      prior = value;
      if (i) stats[j].push(sample);
    }
  }
  outputs[action] = stats.map((group) => {
    const times = group.map((r) => r.ms).sort((a, b) => a - b);
    const at = (p) => +times[Math.ceil(times.length * p) - 1].toFixed(2);
    const { trips, statements, calls } = group[0];
    return { calls, trips, statements, median: at(0.5), p95: at(0.95) };
  });
}
sql.close();
console.log(
  JSON.stringify(
    {
      legacyLabels: !!process.env.LEGACY_LABELS,
      delay: Number(delay),
      runs: Number(runs),
      outputs,
    },
    null,
    2,
  ),
);
