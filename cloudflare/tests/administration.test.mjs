import { test } from "node:test";
import assert from "node:assert/strict";
import { staging } from "./db.mjs";
import { editStaff } from "../worker/accounts.mjs";
import { requestAccess, review, saveBrand } from "../worker/review.mjs";
import { layouts } from "../worker/layouts.mjs";
import { move } from "../worker/move.mjs";
import { login, actor } from "../worker/auth.mjs";
import { branchPolicy, canIssue } from "../worker/access.mjs";
const p = {
  company: "bakheet",
  username: "sample.account",
  name: "موظف تجريبي",
};
const base = {
  company: p.company,
  scope: "book:50",
  expected: "0",
  layout: { pages: [{ id: 50, nodes: [] }] },
  baseHash: "f".repeat(64),
};
function setup(t) {
  const db = staging(t);
  db.db
    .prepare(
      "INSERT INTO contract_private__print_seeds VALUES(?,?,CURRENT_TIMESTAMP)",
    )
    .run(
      "a".repeat(64),
      JSON.stringify({
        config: { design: {} },
        hashes: { "*": base.baseHash },
      }),
    );
  db.db
    .exec(`INSERT INTO auth__users(id,is_sso_user,is_anonymous) VALUES('manager',0,0);
 INSERT INTO app__employees VALUES('manager','مدير تجريبي',1,CURRENT_TIMESTAMP);
 INSERT INTO app__company_memberships VALUES('test','manager','administrator',1,1,'contracts');`);
  return db;
}
test("staff requests require an administrator and deactivation invalidates active sessions across brands", async (t) => {
  const db = setup(t);
  await saveBrand(db, "manager", {
    brand: { id: "second", name: "شركة ثانية" },
  });
  await requestAccess(db, p);
  await requestAccess(db, p);
  const [request] = await review(db, "manager", {
    company: p.company,
    action: "pending",
  });
  const input = {
    ...p,
    requestId: request.id,
    action: "create",
    role: "employee",
    department: "contracts",
    branchRoles: { br: "employee", br2: "employee" },
    active: true,
    writingBranchIds: ["br"],
    defaultFormBranch: "br",
    password: crypto.randomUUID(),
  };
  await assert.rejects(editStaff(db, "demo", input), { status: 403 });
  await editStaff(db, "manager", input);
  const tokens = await login(db, input, "127.0.0.1");
  const target = (await actor(db, tokens.access_token)).id;
  assert.equal(
    (await branchPolicy(db, target, "bakheet")).get("br2").writing,
    false,
  );
  assert.equal(
    [...(await branchPolicy(db, target, "second")).values()].find(
      (v) => v.name === "A",
    ).writing,
    true,
  );
  await assert.rejects(
    editStaff(db, "manager", {
      ...input,
      action: "update",
      target,
      version: 4,
    }),
    { status: 409 },
  );
  await editStaff(db, "manager", {
    ...input,
    action: "update",
    target,
    version: 1,
    active: false,
  });
  await assert.rejects(actor(db, tokens.access_token), { status: 401 });
  assert.equal((await branchPolicy(db, target, "second")).size, 0);
});
test("approved layout is visible across brands, stale approval cannot overwrite newer versions", async (t) => {
  const db = setup(t);
  await review(db, "demo", { ...base, action: "propose" });
  const [entry] = await review(db, "manager", {
    action: "pending",
    company: p.company,
  });
  const approve = {
    company: p.company,
    requestId: entry.id,
    action: "approve_design",
  };
  await assert.rejects(review(db, "demo", approve), { status: 403 });
  await review(db, "manager", approve);
  await assert.rejects(review(db, "manager", { ...base, action: "publish" }), {
    status: 409,
  });
  await saveBrand(db, "manager", {
    brand: { id: "second", name: "شركة ثانية" },
  });
  const list = await layouts(db, "demo", { company: "second" });
  assert.equal(list.layouts[base.scope].layout.approvedLayout, true);
});
test("book distribution controls creation without granting administrative access", async (t) => {
  const db = setup(t);
  const branch = "e7a779ce-a42e-4467-a572-d1c457dc0b5a";
  db.db.exec(`update app__branches set id='${branch}' where id='br2'`);
  await review(db, "manager", {
    ...base,
    action: "publish",
    layout: { ...base.layout, initialBranches: [branch] },
  });
  const scope = (await branchPolicy(db, "demo", "bakheet")).get("br");
  assert.equal(await canIssue(db, scope, { standaloneBook: 50 }), false);
  assert.equal(scope.archive, true);
});
test("switching a draft brand keeps its branch and number and clears document-bound codes", async (t) => {
  const db = setup(t);
  await saveBrand(db, "manager", { brand: { id: "second", name: "اسم آخر" } });
  db.db
    .exec(`INSERT INTO contract_private__reservations VALUES('new','test','br','demo','A',9,0,'9',0,2026);
 INSERT INTO contract_private__workspace_records(client_key,draft,draft_owner,version,modified) VALUES('new','{}','demo',1,CURRENT_TIMESTAMP)`);
  const payload = {
    company: p.company,
    record: "new",
    destination: "second",
    changeId: crypto.randomUUID(),
    version: 1,
    data: {
      recordId: "new",
      companyId: "bakheet",
      numberBranch: "A",
      number: "9",
      contractType: "cash",
      verificationCodes: { 0: { id: "old" } },
    },
  };
  const result = await move(db, "demo", payload);
  assert.equal(result.number, "9");
  assert.deepEqual(await move(db, "demo", payload), result);
  const copy = JSON.parse(
    db.db.prepare("SELECT draft FROM contract_private__workspace_records").get()
      .draft,
  );
  assert.deepEqual(copy.verificationCodes, {});
  assert.equal(copy.companyId, "second");
});

test("publish and brand updates pin immutable editions for all shared brands", async (t) => {
  const db = setup(t),
    printBuild = "a".repeat(64);
  await assert.rejects(
    review(db, "manager", {
      ...base,
      action: "publish",
      printBuild: "b".repeat(64),
    }),
    { status: 409 },
  );
  const first = await review(db, "manager", {
    ...base,
    action: "publish",
    printBuild,
  });
  assert.equal(first.printAvailable, true);
  const versions = () =>
    db.db
      .prepare(
        "select version_key,settings from contract_private__print_editions join contract_private__print_layouts using(company_id,digest) order by contract_private__print_editions.rowid",
      )
      .all();
  const before = versions();
  assert.equal(before.length, 1);
  assert.ok(JSON.parse(before[0].settings).design.documentLayouts[base.scope]);
  for (const name of ["Second", "Edited"]) {
    await saveBrand(db, "manager", { brand: { id: "second", name } });
    for (const company of ["bakheet", "second"])
      assert.equal(
        (await layouts(db, "demo", { company, printBuild })).printAvailable,
        true,
      );
  }
  const after = versions();
  assert.equal(after.length, 5);
  assert.deepEqual(after[0], before[0]);
  assert.equal(JSON.parse(after[1].settings).companies[1].name, "Second");
  assert.equal(JSON.parse(after[4].settings).companies[1].name, "Edited");
});
