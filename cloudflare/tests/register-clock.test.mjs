import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { staging } from "./db.mjs";

test("register versions are repeatable and isolate private drafts, publishing, deletion and branch access",t=>{
  const {db}=staging(t);
  const read=()=>db.prepare("SELECT * FROM cf_register_clock WHERE id=1").get();
  const changes=sql=>{
    const before=read();
    db.exec(sql);
    const after=read();
    return Object.keys(after).filter(k=>after[k]!==before[k]);
  };
  const install=readFileSync(new URL("../worker/register-clock.sql",import.meta.url),"utf8");
  assert.deepEqual(changes(install),[]);
  assert.deepEqual(changes(`INSERT INTO contract_private__sales_forms
    (id,company_id,branch_id,author,data,version,changed,created_at,editor_origin)
    VALUES('working','test','br','demo','{}',1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,0)`),["form_drafts"]);
  assert.deepEqual(changes("UPDATE contract_private__sales_forms SET version=2 WHERE id='working'"),["form_drafts"]);
  assert.deepEqual(changes("UPDATE contract_private__sales_forms SET published=CURRENT_TIMESTAMP WHERE id='working'"),["forms"]);
  assert.deepEqual(changes("DELETE FROM contract_private__sales_forms WHERE id='working'"),["forms"]);
  assert.deepEqual(changes("UPDATE app__contracts SET archive_removed_at=CURRENT_TIMESTAMP WHERE id='doc'"),["documents"]);
  assert.deepEqual(changes("UPDATE app__contracts SET archive_removed_at=NULL WHERE id='doc'"),["documents"]);
  assert.deepEqual(changes("UPDATE app__branch_memberships SET active=0 WHERE employee_id='demo'"),["access"]);
  assert.deepEqual(changes("BEGIN; DELETE FROM app__branch_memberships; ROLLBACK"),[]);
});
