import assert from "node:assert/strict";
import test from "node:test";
import { documents } from "../worker/archive.mjs";
import { transfers } from "../worker/ownership.mjs";
import { staging } from "./db.mjs";

function seed(t, size) {
  const db = staging(t);
  const q = db.db;
  q.exec(`
    INSERT INTO app__branch_memberships VALUES ('test','br2','demo','employee',1);
    INSERT INTO app__branches(id,company_id,code,name,active) VALUES ('denied','test','Z','Hidden',1);
    BEGIN;
  `);
  const insert = (table, values) => {
    const fields = Object.keys(values);
    q.prepare(
      "INSERT INTO " +
        table +
        " (" +
        fields.join(",") +
        ") VALUES (" +
        fields.map(() => "?").join(",") +
        ")",
    ).run(...Object.values(values));
  };
  const revision = q
    .prepare("SELECT * FROM app__revisions WHERE id='rev'")
    .get();
  for (let n = 0; n < size; n++) {
    const record = "bulk-" + n,
      id = "doc-" + n,
      rev = "rev-" + n;
    const branch = n === 0 ? "denied" : n % 2 ? "br" : "br2";
    const name = branch === "br" ? "A" : branch === "br2" ? "B" : "Hidden";
    const changed = "2026-12-20 21:00:00." + String(n).padStart(6, "0") + "+00";
    insert("contract_private__reservations", {
      client_key: record,
      company_id: "test",
      branch_id: branch,
      assigned_by: "demo",
      branch_name: name,
      ordinal: n + 2,
      offline: 0,
      label: String(n + 2),
      issued: 1,
      number_year: 2026,
    });
    insert("contract_private__workspace_records", {
      client_key: record,
      version: 1,
      modified: changed,
    });
    insert("app__contracts", {
      id,
      company_id: "test",
      branch_id: branch,
      kind: "cash",
      created_by: "demo",
      created_at: changed,
      client_key: record,
      current_revision_id: rev,
    });
    insert("app__revisions", {
      ...revision,
      id: rev,
      contract_id: id,
      branch_id: branch,
      finalized_at: changed,
      custom_fields: JSON.stringify({ contractType: "cash", buyer: record }),
    });
    if (n % 2)
      insert("cf_revision_index", {
        revision_id: rev,
        fields: JSON.stringify({ contractType: "cash", buyer: record }),
        organizer: "Example",
      });
    insert("contract_private__transfer_prints", {
      revision_id: rev,
      page_id: 0,
      title: "Book",
      entry_id: "unit-" + n,
    });
  }
  q.exec("COMMIT");
  return db;
}

test("archive windows keep exact cursor ordering, limit the first page and intersect branch access", async (t) => {
  const db = seed(t, 263);
  db.db.exec("UPDATE app__branch_memberships SET role='branch_manager' WHERE employee_id='demo'");
  const read = (p) =>
    documents(db, "demo", { company: "bakheet", mode: "archive", ...p });
  const changes = db.db.prepare("SELECT total_changes() n").get().n;
  assert.equal((await read({})).rows.length, 25);
  assert.equal((await read({ size: 500 })).rows.length, 100);
  const params = { bulk: true, size: 500, branches: ["A", "B", "Hidden"] };
  const a = await read(params);
  assert.equal(a.rows.length, 250);
  const summary=await read({...params,overview:true,collection:"contracts"});
  assert.equal(summary.rows.length,262);
  assert.equal(summary.more,false);
  assert.deepEqual(summary.rows.slice(0,250).map(r=>r.record),a.rows.map(r=>r.record));
  assert.equal((await read({...params,overview:true,collection:"contracts",report:true})).rows.length,250);
  assert.equal(a.more, true);
  const last = a.rows.at(-1);
  const next = {
    ...params,
    scope: a.scope,
    cursor: last.record,
    cursorKind: last.type,
    before: last.changed,
  };
  const b = await read(next);
  assert.equal(b.more, false);
  assert.deepEqual(
    [...a.rows, ...b.rows].map((r) => r.record),
    Array.from({ length: 262 }, (_, n) => "bulk-" + (262 - n)),
  );
  assert.equal(
    (await read({ ...params, branches: ["B", "Hidden"] })).rows.length,
    131,
  );
  assert.equal(
    (await read({ ...params, branches: ["Hidden"] })).rows.length,
    0,
  );
  assert.equal(db.db.prepare("SELECT total_changes() n").get().n, changes);
  // An old label on a reservation must behave identically with either selector.
  db.db.exec("UPDATE contract_private__reservations SET branch_name='Prior' WHERE client_key='bulk-2'");
  const old = await read({ branch: "Prior" });
  assert.equal(old.rows.length, 1);
  assert.deepEqual(await read({ branches: ["Prior","Hidden"] }), old);
  db.db.exec(
    "UPDATE app__branch_memberships SET active=0 WHERE branch_id='br2'",
  );
  assert.deepEqual(await read(next), { scopeChanged: true });
});

test("dashboard scopes intersect managed branches without narrowing the normal archive or reports", async t=>{
  const db=seed(t,11), q=db.db;
  const read=(p={})=>documents(db,"demo",{company:"bakheet",mode:"archive",collection:"contracts",...p});
  const summary={overview:true,bulk:true,branches:["A","B"]};
  assert.equal((await read()).rows.length,10);
  await assert.rejects(read(summary),{status:403});
  await assert.rejects(read({dashboard:true}),{status:403});
  q.exec("UPDATE app__branch_memberships SET role='branch_manager' WHERE branch_id='br'");
  assert.deepEqual((await read(summary)).rows.map(r=>r.branch),Array(5).fill("A"));
  assert.equal((await read({...summary,branches:["B"]})).rows.length,0);
  assert.equal((await read({report:true})).rows.length,10);
  assert.equal((await read({branch:"B"})).rows.length,5);
  q.exec("INSERT INTO contract_private__branch_document_defaults VALUES('br','{\"archive\":false}',1)");
  await assert.rejects(read(summary),{status:403});
  assert.equal((await read()).rows.length,5);
});

test("combined ownership page preserves links, date boundaries, grants, legacy responses and cursor revocation", async (t) => {
  const db = seed(t, 108);
  const read = (p) =>
    transfers(db, "demo", {
      company: "bakheet",
      action: "ownership_list",
      ...p,
    });
  const params = {
    includeLinks: true,
    bulk: true,
    from: "2026-12-21T00:00:00+03:00",
    before: "2026-12-22T00:00:00+03:00",
  };
  const a = await read(params);
  assert.equal(a.items.length, 100);
  assert.equal(a.links.rows.length, 100);
  const legacy = await read({});
  assert.ok(Array.isArray(legacy));
  assert.deepEqual(legacy, a.items.slice(0, 25));
  const links = await documents(db, "demo", {
    company: "bakheet",
    mode: "links",
    records: legacy.map((x) => x.record),
  });
  const single = await read({ includeLinks: true });
  assert.deepEqual(single.links, links);
  assert.equal(
    (await read({ ...params, branches: ["A", "Hidden"] })).items.length,
    54,
  );
  assert.deepEqual(
    await read({ ...params, from: "2026-12-22T00:00:00+03:00" }),
    [],
  );
  const last = a.items.at(-1);
  const next = {
    ...params,
    scope: a.links.scope,
    cursor: last.id,
    before: last.issued_at,
  };
  const b = await read(next);
  assert.equal(b.items.length, 7);
  assert.equal(
    new Set([...a.items, ...b.items].map((r) => r.record)).size,
    107,
  );
  db.db.exec(
    "UPDATE app__branch_memberships SET active=0 WHERE branch_id='br2'",
  );
  assert.deepEqual((await read(next)).links, { scopeChanged: true });
  db.db.exec("UPDATE app__company_memberships SET department='agent'");
  assert.ok(Array.isArray(await read({})));
  await assert.rejects(read({ includeLinks: true }), { status: 403 });
});
