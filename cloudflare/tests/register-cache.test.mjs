import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
import {staging} from "./db.mjs";
import {registerAccess,registerVersions} from "../worker/register-cache.mjs";
import {operation} from "../worker/operations.mjs";

const sql=readFileSync(new URL("../worker/register-cache.sql",import.meta.url),"utf8");

test("register metadata installs twice without editing business rows and disabled metadata falls back to live reads",async t=>{
  const DB=staging(t),db=DB.db;
  const snapshot=()=>db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name<>'cf_register_versions' ORDER BY name").all()
    .map(({name})=>[name,db.prepare('SELECT * FROM "' + name + '"').all()]);
  const before=snapshot();
  db.exec(sql);
  const versions=await registerVersions(DB);
  assert.equal(Object.keys(versions).length,9);
  db.exec(sql);
  assert.deepEqual(await registerVersions(DB),versions);
  assert.deepEqual(snapshot(),before);
  db.exec("DELETE FROM cf_register_versions WHERE section='ready'");
  assert.equal(await registerVersions(DB),null);
  db.exec("DROP TABLE cf_register_versions");
  assert.equal(await registerVersions(DB),null);
});

test("only authenticated requests get tokens and only the original session can recover its local key",async t=>{
  const DB=staging(t);
  DB.db.exec(sql);
  await assert.rejects(operation({DB},{action:"register_versions"},"invalid","192.0.2.1"),e=>e.status===401);
  const a=await registerAccess(DB,{session:"first"});
  assert.equal(a.key.length,64);
  assert.deepEqual(a,await registerAccess(DB,{session:"first"}));
  assert.notEqual(a.key,(await registerAccess(DB,{session:"second"})).key);
  assert.equal(await registerAccess(DB,{}),null);
});

test("committed writes invalidate dependent sections while a failed transaction preserves all tokens",async t=>{
  const DB=staging(t),db=DB.db;
  db.exec(sql);
  const change=async(statement,expected)=>{
    const a=await registerVersions(DB);
    db.exec(statement);
    const b=await registerVersions(DB);
    assert.deepEqual(Object.keys(a).filter(k=>a[k]!==b[k]).sort(),expected.sort());
  };
  await change("BEGIN;UPDATE app__contracts SET voided_at=CURRENT_TIMESTAMP;ROLLBACK",[]);
  await change("INSERT INTO cf_bank_updates(contract_id,request,actor,author,stamp,status,note) VALUES('doc','x','demo','Test',CURRENT_TIMESTAMP,'ملغاة','')",["banks"]);
  await change("UPDATE cf_bank_updates SET status='مسلمة'",["banks"]);
  await change("DELETE FROM cf_bank_updates",["banks"]);
  await change("INSERT INTO app__audit_events(company_id,branch_id,actor_id,action,entity_type,occurred_at,detail) VALUES('test','br','demo','qr_read','document_qr',CURRENT_TIMESTAMP,'{}')",["ownership","scans"]);
  await change("UPDATE app__branch_memberships SET active=0",["access"]);
  await change("UPDATE app__contracts SET kind='letter',letter_key='184106'",["contracts","drafts","forms","ownership","banks"]);
});
