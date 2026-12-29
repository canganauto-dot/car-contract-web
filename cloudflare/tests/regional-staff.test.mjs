import test from "node:test";
import assert from "node:assert/strict";
import { staging } from "./db.mjs";
import { profile } from "../worker/session.mjs";
import {
  branchPolicy,
  canWriteBrand,
  dashboardBranch,
} from "../worker/access.mjs";
import { agencyBranches } from "../worker/agency-access.mjs";
import { editStaff } from "../worker/accounts.mjs";
import { readDocument } from "../worker/archive.mjs";
import { reserve } from "../worker/numbers.mjs";

test("single-company regional staff stay isolated on mixed branches and after edits", async (t) => {
  const db = staging(t);
  db.db
    .exec(`INSERT INTO app__companies(id,code,name,legal_name,active,created_at,shared_brand,brand_profile,plate_company_routing)
    VALUES('auto','bakheet_auto','سيارات','سيارات',1,CURRENT_TIMESTAMP,1,'{}',1);
    UPDATE app__branches SET name='الموصل',code='الموصل' WHERE id='br';
    UPDATE app__branches SET name='أربيل',code='أربيل' WHERE id='br2';
    INSERT INTO app__branches(id,company_id,code,name,active) VALUES('a1','auto','الموصل','الموصل',1),('a2','auto','أربيل','أربيل',1);
    INSERT INTO contract_private__branch_document_defaults VALUES('br','{"brand:bakheet":true,"brand:bakheet_auto":true}',1),('br2','{"brand:bakheet_auto":true}',1);
    UPDATE app__company_memberships SET role='administrator' WHERE employee_id='demo';
    INSERT INTO app__company_memberships VALUES('auto','demo','administrator',1,1,'contracts');
    INSERT INTO auth__users(id,is_sso_user,is_anonymous) VALUES('local',0,0);
    INSERT INTO app__employees VALUES('local','مدير تجريبي',1,CURRENT_TIMESTAMP);
    INSERT INTO contract_private__handles VALUES('local','local.manager');
    INSERT INTO app__company_memberships VALUES('auto','local','staff',1,1,'contracts');
    INSERT INTO app__branch_memberships VALUES('auto','a1','local','branch_manager',1),('auto','a2','local','branch_manager',1);
  `);
  const policy = await branchPolicy(db, "local", "bakheet_auto");
  assert.equal(policy.size, 2);
  assert.ok(dashboardBranch(policy.get("a1")));
  assert.equal((await branchPolicy(db, "local", "bakheet")).size, 0);
  assert.ok(canWriteBrand(policy.get("a1"), { contractType: "cash" }));
  assert.ok(
    !canWriteBrand(policy.get("a1"), {
      printCompanyId: "bakheet",
      standaloneBook: "4",
    }),
  );
  assert.ok(
    canWriteBrand((await branchPolicy(db, "demo", "bakheet_auto")).get("a1"), {
      printCompanyId: "bakheet",
    }),
  );
  await assert.rejects(
    readDocument(db, "local", {
      company: "bakheet",
      record: "archived",
      revision: "rev",
    }),
    { status: 403 },
  );
  await assert.rejects(
    reserve(db, "local", {
      company: "bakheet_auto",
      branch: "الموصل",
      mode: "claim",
      record: "badbrand",
      document: { contractType: "cash", printCompanyId: "bakheet" },
    }),
    { status: 403 },
  );
  await editStaff(db, "demo", {
    action: "update",
    company: "bakheet_auto",
    target: "local",
    version: 1,
    username: "local.manager",
    name: "مدير تجربة",
    active: true,
    role: "branch_manager",
    branchRoles: { a2: "branch_manager" },
  });
  const account = await profile(db, "local");
  assert.deepEqual(
    account.companies.map((c) => c.id),
    ["bakheet_auto"],
  );
  assert.deepEqual(account.companies[0].branchIds, ["a2"]);
  const reduced = await branchPolicy(db, "local", "bakheet_auto");
  assert.deepEqual(
    [...(await agencyBranches(db, reduced, true)).keys()],
    ["a2"],
  );
});
