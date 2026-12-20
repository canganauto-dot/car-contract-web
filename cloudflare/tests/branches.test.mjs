import {
  directory,
  formPreference,
  createBranch,
} from "../worker/branches.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./db.mjs";
function setup(t) {
  const db = fixture(),
    q = db.db;
  t.after(() => q.close());
  q.exec(`ALTER TABLE app__companies ADD COLUMN form_priority_id TEXT;
 ALTER TABLE app__companies ADD COLUMN plate_company_routing INTEGER DEFAULT 1;
 CREATE TABLE contract_private__agent_provinces(workspace TEXT,branch TEXT,province TEXT,PRIMARY KEY(workspace,branch));
 CREATE TABLE contract_private__agent_contacts(workspace TEXT,province TEXT,name TEXT,agency_no TEXT,agency_date TEXT,agency_from TEXT,PRIMARY KEY(workspace,province));
 CREATE TABLE contract_private__branch_agent_mandates(workspace TEXT,branch TEXT,name TEXT,agency_no TEXT,agency_date TEXT,agency_from TEXT,PRIMARY KEY(workspace,branch));
 CREATE TABLE app__audit_events(id INTEGER PRIMARY KEY,company_id TEXT,actor_id TEXT,action TEXT,entity_type TEXT,entity_id TEXT,occurred_at TEXT,detail TEXT);
 UPDATE app__branches SET name='الدورة' WHERE id='b';
 UPDATE app__branches SET name='الموصل' WHERE id='a';
 UPDATE app__company_memberships SET role='administrator';`);
  const read = () =>
    directory(db, "user", { company: "bakheet", action: "agent_directory" });
  const save = (previous, changes) =>
    directory(db, "user", {
      company: "bakheet",
      action: "agent_directory_save",
      previous,
      agents: [{ ...previous[0], ...changes }],
    });
  return { q, db, read, save };
}
test("a branch manager may edit the local agent but cannot change province or other branches", async (t) => {
  const { q, read, save } = setup(t);
  const previous = await read();
  assert.equal(previous.length, 1);
  assert.equal(previous[0].province, "نينوى");
  const saved = await save(previous, {
    name: "مثال",
    agencyDate: "2026-06-03",
  });
  assert.deepEqual(await read(), saved);
  await assert.rejects(save(previous, { name: "قديم" }), { status: 409 });
  q.exec(
    "UPDATE app__company_memberships SET role='staff';UPDATE app__branch_memberships SET role='branch_manager'",
  );
  const local = await save(saved, { name: "محلي" });
  assert.deepEqual(await read(), local);
  await assert.rejects(save(local, { province: "different" }), { status: 403 });
  q.exec("UPDATE app__company_memberships SET role='administrator'");
  const replaced = await save(local, { name: "مركزي" });
  assert.equal(replaced[0].name, "مركزي");
  assert.deepEqual(await read(), replaced);
});
test("shared branch and company settings require the correct administrator and propagate exactly once", async (t) => {
  const { q, db } = setup(t);
  const p = { company: "bakheet", action: "province_create", name: "أربيل" };
  await assert.rejects(createBranch(db, "user", p), { status: 403 });
  await assert.rejects(
    formPreference(db, "user", { ...p, preferred: "other" }, true),
    { status: 403 },
  );
  q.exec(
    "INSERT INTO app__company_memberships VALUES('user','other',1,'administrator','contracts')",
  );
  await createBranch(db, "user", p);
  await createBranch(db, "user", p);
  assert.equal(
    q.prepare("SELECT count(*) n FROM app__branches WHERE name='أربيل'").get()
      .n,
    2,
  );
  assert.equal(
    await formPreference(db, "user", { ...p, preferred: "other" }, true),
    "other",
  );
  assert.equal(await formPreference(db, "user", p, false), "other");
  await assert.rejects(
    formPreference(db, "user", { ...p, plateRouting: false }, false),
    { status: 403 },
  );
  assert.equal(
    await formPreference(db, "user", { ...p, plateRouting: false }, true),
    false,
  );
  assert.equal(
    await formPreference(db, "user", { ...p, plateRouting: null }, false),
    false,
  );
});
