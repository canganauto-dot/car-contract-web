import { test } from "node:test";
import assert from "node:assert/strict";
import { staging } from "./db.mjs";
import { transfers } from "../worker/ownership.mjs";

function setup(t) {
  const db = staging(t);
  const put = db.db.prepare(`INSERT INTO public__ownership_qr
    (id,buyer,vin,company,issued_by,issued_at,branch_id,record_key,sheet_key,details,
     approved,hidden_keys,revision,ownership_letter,app_only)
    VALUES(?,'Example','TEST','bakheet','demo',?,?,?,'book:0/0',?,1,'[]',1,1,1)`);
  const add = (id, at, branch = "br") =>
    put.run(
      id,
      at,
      branch,
      "record-" + id,
      JSON.stringify([{ key: "buyer", label: "Buyer", value: "Sample " + id }]),
    );
  const list = (params = {}, actor = "demo") =>
    transfers(db, actor, {
      action: "ownership_list",
      company: "bakheet",
      ...params,
    });
  return { db, add, list };
}

test("issued transfer books carry their own side settings without disclosing other sheets", async (t) => {
  const {db} = setup(t);
  const scope = "book:12001", extra = 100000001, hidden = 100000002;
  const blank = "blank:ce2bb1cb-ac8f-4412-935f-73073fc76788";
  const page = id => ({id, nodes:[], addedFor:scope});
  const layout = {
    pages: [page(12001), page(extra), page(hidden)],
    printLayouts: {
      [scope]: [extra+":1", blank, "12001:1", hidden+":1", "blank:auto-0"],
      [scope+":single"]: {12001:false, [extra]:true, [hidden]:true},
    },
  };
  const settings = {
    issuedBookPages: [{id:12001},{id:extra}],
    design: {documentLayouts: {[scope]: layout}},
  };
  db.db.exec("UPDATE app__contracts SET kind='letter' WHERE id='doc'");
  db.db.prepare("UPDATE app__revisions SET custom_fields=?,company_snapshot=? WHERE id='rev'")
    .run(JSON.stringify({standaloneBook:"12001"}), JSON.stringify(settings));
  db.db.exec("INSERT INTO contract_private__transfer_prints VALUES('rev',12001,'Transfer','unit')");
  const packet = await transfers(db, "demo", {action:"ownership_open", company:"bakheet",id:"unit"});
  assert.deepEqual(packet.pages.map(p=>[p.id,p.single]), [[12001,false],[extra,true]]);
  assert.deepEqual(packet.printOrder,[extra+":1",blank,"12001:1"]);
});

test("reprint takes the approved layout, keeping the issued buyer, number, plate, pages and QR",async t=>{
  const {db,add}=setup(t);
  add("barcode","2026-11-01T10:00:00Z");
  db.db.exec(`UPDATE app__contracts SET kind='letter' WHERE id='doc';
    UPDATE public__ownership_qr SET record_key='archived' WHERE id='barcode';
    INSERT INTO contract_private__transfer_prints VALUES('rev',0,'Transfer','unit');
    INSERT INTO contract_private__print_seeds VALUES('build','{}',CURRENT_TIMESTAMP);
    INSERT INTO contract_private__layout_heads VALUES('test','approved');`);
  const config=label=>({design:{documentLayouts:{"book:0":{transferLetter:{
    id:0,name:label,nodes:[{text:"{{buyer}} {{plate}} {{number}}"}]
  }}}}});
  const data={standaloneBook:"0",number:"42",buyer:"Buyer",plate:"22P100",verificationCodes:{0:{id:"barcode"}}};
  db.db.prepare("UPDATE app__revisions SET custom_fields=?,company_snapshot=? WHERE id='rev'")
    .run(JSON.stringify(data),JSON.stringify({...config("old"),issuedBookPages:[{id:0,values:{plate:""}}]}));
  db.db.prepare("INSERT INTO contract_private__print_layouts VALUES('test',X'01',?)").run(JSON.stringify(config("latest")));
  db.db.exec("INSERT INTO contract_private__print_editions VALUES('test','build:approved',X'01')");
  const read=currentTemplate=>transfers(db,"demo",{action:"ownership_open",company:"bakheet",id:"unit",currentTemplate});
  const before=db.db.prepare("SELECT total_changes() n").get().n;
  const live=await read(true);
  assert.equal(live.currentTemplate,true);
  assert.equal(live.pages.length,1);
  assert.equal(live.pages[0].model.name,"latest");
  assert.equal(live.pages[0].qr,"barcode");
  assert.deepEqual({...live.pages[0].values},{number:"42",buyer:"Buyer",plate:"22P100"});
  assert.equal((await read(false)).pages[0].model.name,"old");
  assert.equal(db.db.prepare("SELECT total_changes() n").get().n,before);
});

test("ownership first page uses an exclusive Baghdad deadline without a cursor", async (t) => {
  const { db, add, list } = setup(t);
  add("prior", "2026-12-31 20:59:59.999999+00");
  add("boundary", "2026-12-31 21:00:00+00");
  add("after", "2026-12-31 21:00:00.000001+00");
  add("other", "2026-12-31 20:59:59.999999+00", "br2");
  const before = "2027-01-01T00:00:00+03:00";
  const changes = db.db.prepare("SELECT total_changes() n").get().n;
  for (const p of [
    { before },
    { before, cursor: null },
    { before: "2026-12-31T21:00:00Z" },
    { before, branch: "A", search: "sample prior" },
  ]) {
    assert.deepEqual(
      (await list(p)).map((r) => r.id),
      ["prior"],
    );
  }
  assert.deepEqual(
    (await list()).map((r) => r.id),
    ["after", "boundary", "prior"],
  );
  assert.deepEqual(await list({ before, branch: "B" }), []);
  await assert.rejects(list({ before }, "unknown"), { status: 403 });
  assert.equal(db.db.prepare("SELECT total_changes() n").get().n, changes);
});

test("ownership pagination preserves microseconds, equal times, and every ID through search", async (t) => {
  const { add, list } = setup(t);
  const ids = Array.from(
    { length: 51 },
    (_, i) => "unit" + String(i).padStart(2, "0"),
  );
  for (const [i, id] of ids.entries())
    add(id, "2026-12-19 06:30:01." + (i % 2 ? "123000+00" : "123+00:00"));
  add("later", "2026-12-19 06:30:01.123001+00");
  add("earlier", "2026-12-19 06:30:01.122999+00");
  for (const search of ["", "sample"]) {
    const seen = [];
    let cursor = { before: "2026-12-20T00:00:00+03:00" };
    for (const size of [25, 25, 3]) {
      const rows = await list({ ...cursor, search });
      assert.equal(rows.length, size);
      seen.push(...rows.map((r) => r.id));
      const end = rows.at(-1);
      cursor = { before: end.issued_at, cursor: end.id };
    }
    assert.deepEqual(seen, ["later", ...ids, "earlier"]);
    assert.deepEqual(await list({ ...cursor, search }), []);
  }
});

test("ownership rejects malformed page bounds without an internal error", async (t) => {
  const { list } = setup(t);
  for (const p of [
    { before: "invalid" },
    { before: "2026-12-21T00:00:00Z", cursor: {} },
    { before: 123 },
  ]) {
    await assert.rejects(list(p), { status: 400 });
  }
});

test("agent can list and open dated ownership entries without receiving edit rights", async (t) => {
  const { db, add, list } = setup(t);
  db.db.exec(
    "UPDATE app__company_memberships SET department='agent' WHERE employee_id='demo'",
  );
  add("visible", "2026-12-15 02:30:00.100000+00");
  add("hidden", "2026-12-15 02:30:00.300000+00");
  db.db.exec(
    "UPDATE public__ownership_qr SET archive_removed_at=CURRENT_TIMESTAMP WHERE id='hidden'",
  );
  const [entry, ...rest] = await list({
    before: "2027-01-01T00:00:00+03:00",
    branch: "A",
  });
  assert.equal(rest.length, 0);
  assert.equal(entry.id, "visible");
  assert.equal(entry.can_change, false);
  const opened = await transfers(db, "demo", {
    action: "ownership_open",
    company: "bakheet",
    id: entry.unit_id,
  });
  assert.equal(opened.id, entry.unit_id);
  assert.equal(opened.branch, "A");
  await assert.rejects(
    transfers(db, "demo", {
      action: "ownership_open",
      company: "bakheet",
      id: "hidden",
    }),
    { status: 403 },
  );
});
