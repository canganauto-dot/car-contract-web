import { test } from "node:test";
import assert from "node:assert/strict";
import { staging } from "./db.mjs";
import { jsonObject } from "../worker/data.mjs";
import { issueQR } from "../worker/qr-write.mjs";
import { verifyCode } from "../worker/qr.mjs";
import { editStaff } from "../worker/accounts.mjs";
import { requestAccess, review, saveBrand } from "../worker/review.mjs";
import { layouts } from "../worker/layouts.mjs";
import { move } from "../worker/move.mjs";
import { login, actor } from "../worker/auth.mjs";
import { branchPolicy, canIssue } from "../worker/access.mjs";
const p = {
  company: "bakheet",
  username: "sample.account",
  phone:"٠٧٧٠ ١٢٣ ٤٥٦٧",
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
test("new account requests keep only the chosen job and optional other note for an administrator", async t=>{
  const db=setup(t);
  const pending=actor=>review(db,actor,{company:p.company,action:"pending"});
  for (const requestedRole of ["", "invalid", ["sales"], null])
    await assert.rejects(requestAccess(db,{...p,requestedRole}),{status:400});
  for (const roleNote of [{}, "x".repeat(241)])
    await assert.rejects(requestAccess(db,{...p,requestedRole:"other",roleNote}),{status:400});
  const rows=[
    ["sales",""],["contracts",""],["finance",""],["hr",""],["agent",""],
    ["administrator",""],["branch_manager",""],["other","خدمة الزبائن"],["other",""]
  ];
  for (const [i,[requestedRole,note]] of rows.entries()) {
    const request={...p,username:"request"+i,requestedRole,
      roleNote:requestedRole==="other"?" "+note+" ":"stale",role:"administrator",active:true,password:"not-stored"};
    await requestAccess(db,request);
    await requestAccess(db,request);
  }
  await assert.rejects(pending("demo"),{status:403});
  const list=await pending("manager");
  assert.equal(list.length,rows.length);
  for(const r of list) {
    assert.deepEqual([r.requestedRole,r.roleNote],rows[Number(r.subject.slice(7))]);
    const data=JSON.parse(db.db.prepare("SELECT payload FROM contract_private__approvals WHERE id=?").get(r.id).payload);
    assert.deepEqual(data,{name:p.name,phone:"07701234567",requestedRole:r.requestedRole,...(r.roleNote?{roleNote:r.roleNote}:{})});
  }
  const r=list.find(item=>item.requestedRole==="administrator");
  const decision={company:p.company,action:"reject",requestId:r.id};
  await assert.rejects(review(db,"demo",decision),{status:403});
  await review(db,"manager",decision);
  assert.equal((await pending("manager")).length,rows.length-1);
  await assert.rejects(editStaff(db,"manager",{...p,requestId:r.id,username:r.subject,action:"create",
    role:"employee",department:"sales",active:true,branchRoles:{br:"employee"},password:crypto.randomUUID()}),{status:409});
  assert.equal(db.db.prepare("SELECT COUNT(*) AS total FROM contract_private__handles WHERE username LIKE 'request%'").get().total,0);
});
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
  assert.equal(request.phone,"07701234567");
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
test("employee edits apply the branch, identity and optional password together, or save nothing",async t=>{
  const db=setup(t),password=crypto.randomUUID(),next=crypto.randomUUID();
  const input={...p,action:"create",role:"employee",department:"contracts",active:true,
    branchIds:["br"],branchRoles:{br:"employee"},password};
  await editStaff(db,"manager",input);
  const token=await login(db,input,"test");
  const target=(await actor(db,token.access_token)).id;
  const update={...p,action:"update",role:"employee",department:"contracts",active:true,
    target,version:1,branchIds:["br2"],branchRoles:{br2:"employee"},name:"موظف آخر",newPassword:next};
  const snapshot=()=>db.db.prepare("SELECT display_name AS name,version FROM app__employees JOIN app__company_memberships ON id=employee_id WHERE employee_id=?").get(target);
  await assert.rejects(editStaff(db,"manager",{...update,newPassword:"123"}),{status:400});
  await assert.rejects(editStaff(db,"manager",{...update,version:0}),{status:409});
  await assert.rejects(editStaff(db,"manager",{...update,branchIds:["br"]}),{status:400});
  await assert.rejects(editStaff(db,"manager",{...update,role:"branch_manager"}),{status:400});
  await assert.rejects(editStaff(db,"demo",update),{status:403});
  assert.deepEqual({...snapshot()},{name:p.name,version:1});
  assert.equal((await actor(db,token.access_token)).id,target);
  assert.deepEqual(await editStaff(db,"manager",update),{passwordChanged:true});
  assert.deepEqual({...snapshot()},{name:update.name,version:2});
  await assert.rejects(actor(db,token.access_token),{status:401});
  const fresh=await login(db,{username:p.username,password:next},"test");
  assert.equal((await actor(db,fresh.access_token)).id,target);
  assert.deepEqual([...(await branchPolicy(db,target,p.company)).keys()],["br2"]);
  assert.equal(JSON.stringify(db.db.prepare("SELECT detail FROM app__audit_events").all()).includes(next),false);
});
test("a new membership outside the administrator's scope cancels a pending employee edit",async t=>{
  const db=setup(t),batch=db.batch;
  db.db.exec(`INSERT INTO app__companies(id,code,name,legal_name,active,created_at,shared_brand,brand_profile,plate_company_routing)
    VALUES('other','separate','Other','Other',1,CURRENT_TIMESTAMP,0,'{}',0)`);
  db.batch=jobs=>{
    db.db.exec("INSERT INTO app__company_memberships VALUES('other','demo','staff',1,1,'contracts')");
    return batch(jobs);
  };
  await assert.rejects(editStaff(db,"manager",{...p,action:"update",target:"demo",role:"employee",
    version:1,active:true,branchIds:["br2"],branchRoles:{br2:"employee"}}),{status:409});
  assert.equal(db.db.prepare("SELECT username FROM contract_private__handles WHERE employee='demo'").get().username,"demofixture");
  assert.equal(db.db.prepare("SELECT count(*) n FROM app__audit_events").get().n,0);
  assert.deepEqual([...(await branchPolicy(db,"demo",p.company)).keys()],["br"]);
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
test("new books distributed to all respect branches restricted to selected transfers", async t=>{
  const db=setup(t);
  db.db.exec(`INSERT INTO contract_private__branch_document_defaults VALUES('br','{"books":false,"book:0":true,"book:12001":true}',1)`);
  await review(db,"manager",{...base,action:"publish",layout:{...base.layout,initialBranches:"all"}});
  const grant=(await branchPolicy(db,"demo","bakheet")).get("br");
  for(const n of [0,12001,50])
    assert.equal(await canIssue(db,grant,{standaloneBook:n}),n!==50);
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

const imageScope = "contract:image-library";
const printBuild = "a".repeat(64);
const stock = "assets/media/" + "1".repeat(64) + ".jpg";
const png =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
function imagePublish(expected = "0") {
  return {
    ...base,
    expected,
    scope: imageScope,
    action: "publish",
    printBuild,
    baseHash: "b".repeat(64), // Independent of bundled document layouts.
    layout: {
      pages: [],
      imageLibrary: {
        companyImageSlots: [
          { id: "headerLogo", label: "الشعار" },
          { id: "letterhead", label: "الترويسة", builtin: "company" },
          { id: "image_sample", label: "صورة", builtin: "" },
        ],
        deletedCompanyImageSlots: [],
        vehicleImageSlots: [
          { id: "receipt", label: "الضمان" },
          { id: "maintenance", label: "الصيانة" },
        ],
        vehicleImages: {
          changan: { receipt: stock, maintenance: png },
          deepal: {},
          "car:car-1": { maintenance: "" },
        },
        vehicleImageModels: [
          { id: "car-1", name: "تجريبي", aliases: ["مثال"], brand: "changan" },
        ],
      },
    },
  };
}
async function edition(db, revision, company = "bakheet") {
  const row = db.db
    .prepare(
      `SELECT settings FROM contract_private__print_editions e
    JOIN contract_private__print_layouts l USING(company_id,digest)
    JOIN app__companies c ON c.id=e.company_id
    WHERE c.code=? AND version_key=?`,
    )
    .get(company, printBuild + ":" + revision);
  return jsonObject(db, row.settings);
}
test("image publication is admin-only, shared across companies and pinned to immutable editions", async (t) => {
  const db = setup(t);
  db.db
    .prepare(
      "UPDATE contract_private__print_seeds SET settings=json_set(settings,'$.config.deletedCompanyImageSlots',json_array('image_old'))",
    )
    .run();
  const publish = imagePublish();
  publish.layout.imageLibrary.deletedCompanyImageSlots = ["image_old"];
  await assert.rejects(review(db, "demo", publish), { status: 403 });
  for (const actor of ["demo", "manager"])
    await assert.rejects(review(db, actor, { ...publish, action: "propose" }), {
      status: 403,
    });
  const first = await review(db, "manager", publish);
  const before = await edition(db, first.revision);
  for (const [key, value] of Object.entries(publish.layout.imageLibrary))
    assert.deepEqual(before[key], value);
  assert.equal(before.imageSeparationVersion, 1);
  // Deletions already present in the bundled defaults aren't new user edits.
  assert.equal(
    Object.hasOwn(before.companies[0].imageValues, "image_old"),
    false,
  );
  assert.equal(Object.hasOwn(before.design.documentLayouts, imageScope), false);
  await assert.rejects(review(db, "manager", publish), { status: 409 });

  const brand = {
    id: "second",
    name: "شركة ثانية",
    imageValues: { headerLogo: png },
  };
  const request = { brand, expected: first.revision, printBuild };
  await assert.rejects(saveBrand(db, "demo", request), { status: 403 });
  await assert.rejects(
    saveBrand(db, "manager", { ...request, printBuild: "f".repeat(64) }),
    { status: 409 },
  );
  const added = await saveBrand(db, "manager", request);
  assert.equal(added.printAvailable, true);
  const list = await layouts(db, "demo", {
    company: "second",
    printBuild,
    layoutVersions: {},
  });
  assert.equal(list.revision, added.revision);
  assert.equal(list.printAvailable, true);
  assert.deepEqual(
    list.layouts[imageScope].layout.imageLibrary,
    publish.layout.imageLibrary,
  );
  assert.deepEqual(
    (await edition(db, added.revision, "second")).vehicleImages,
    before.vehicleImages,
  );
  await assert.rejects(
    saveBrand(db, "manager", {
      ...request,
      brand: { ...brand, name: "stale" },
    }),
    { status: 409 },
  );

  const change = imagePublish(added.revision);
  const images = change.layout.imageLibrary.vehicleImages;
  images.changan.receipt = "";
  delete images["car:car-1"].maintenance;
  const next = await review(db, "manager", change);
  const after = await edition(db, next.revision, "second");
  assert.deepEqual(after.vehicleImages, images);
  assert.equal(after.companies[1].name, brand.name);
  assert.equal(after.companies[1].imageValues.headerLogo, png);
  assert.deepEqual(await edition(db, first.revision), before);
});

test("versioned company saves validate new and existing brand images and preserve explicit blanks", async (t) => {
  const db = setup(t);
  const brand = {
    id: "second",
    name: "شركة ثانية",
    background: stock,
    imageValues: { letterhead: stock, headerLogo: png },
  };
  const save = (expected, changes) =>
    saveBrand(db, "manager", {
      expected,
      printBuild,
      brand: { ...brand, ...changes },
    });
  await assert.rejects(
    save("0", { background: "https://example.invalid/test.jpg" }),
    { status: 400 },
  );
  const added = await save("0");
  const first = await edition(db, added.revision, brand.id);
  assert.equal(first.companies[1].background, stock);
  assert.deepEqual(first.companies[1].imageValues, brand.imageValues);
  for (const imageValues of [
    [],
    null,
    { headerLogo: "data:image/png;base64,invalid" },
    { constructor: stock },
    { letterhead: null },
  ]) {
    await assert.rejects(save(added.revision, { imageValues }), {
      status: 400,
    });
  }
  const blank = {
    background: "",
    imageValues: { letterhead: "", headerLogo: "" },
  };
  const updated = await save(added.revision, blank);
  const after = await edition(db, updated.revision, brand.id);
  assert.equal(after.companies[1].background, "");
  assert.deepEqual(after.companies[1].imageValues, blank.imageValues);
  assert.deepEqual(await edition(db, added.revision, brand.id), first);
});

test("slot deletion clears live company and QR images in the same transaction, preserving other fields and prior editions", async (t) => {
  const db = setup(t);
  const profile = {
    background: png,
    imageValues: { headerLogo: png, letterhead: png, image_sample: stock },
    values: { custom: "kept" },
  };
  db.db
    .prepare("UPDATE app__companies SET brand_profile=? WHERE id='test'")
    .run(JSON.stringify(profile));
  const brand = { ...profile, id: "second", name: "شركة ثانية" };
  assert.equal(await saveBrand(db, "manager", { brand }), true);
  const q = await issueQR(db, "demo", {
    company: "bakheet",
    branch: "A",
    record: "sample",
    sheet: "book:0/0",
    fields: [{ key: "buyer", label: "الاسم", value: "مثال" }],
  });
  const logo = async () => (await verifyCode(db, q.id)).brand.logo;
  assert.equal(await logo(), png);
  const list = await layouts(db, "demo", { company: "bakheet" });
  const first = await review(db, "manager", imagePublish(list.revision));
  const change = imagePublish(list.revision);
  const library = change.layout.imageLibrary;
  library.deletedCompanyImageSlots = ["headerLogo", "letterhead"];
  library.companyImageSlots = library.companyImageSlots.slice(2);
  await assert.rejects(review(db, "manager", change), { status: 409 });
  assert.equal(await logo(), png);

  change.expected = first.revision;
  const role = db.db.prepare(
    "UPDATE app__company_memberships SET role=? WHERE employee_id='manager' AND company_id<>'test'",
  );
  role.run("staff");
  await assert.rejects(review(db, "manager", change), { status: 403 });
  assert.equal(await logo(), png);
  role.run("administrator");
  const next = await review(db, "manager", change);
  assert.equal(await logo(), "");
  for (const company of ["bakheet", "second"]) {
    const row = db.db
      .prepare("SELECT brand_profile FROM app__companies WHERE code=?")
      .get(company);
    const saved = await jsonObject(db, row.brand_profile);
    assert.deepEqual(saved.imageValues, {
      headerLogo: "",
      letterhead: "",
      image_sample: stock,
    });
    assert.equal(saved.background, "");
    assert.deepEqual(saved.values, profile.values);
    const original = await edition(db, first.revision, company);
    const current = await edition(db, next.revision, company);
    for (const item of original.companies)
      assert.deepEqual(item.imageValues, profile.imageValues);
    for (const item of current.companies)
      assert.deepEqual(item.imageValues, saved.imageValues);
  }
  db.db.exec(
    "CREATE TRIGGER no_rewrite BEFORE UPDATE OF brand_profile ON app__companies BEGIN SELECT RAISE(ABORT,'unexpected brand rewrite'); END;",
  );
  await review(db, "manager", { ...change, expected: next.revision });
});

test("the registry rejects unrelated settings, unsafe sources, bad keys, and orphaned overrides", async (t) => {
  const db = setup(t);
  for (const mutate of [
    (x, layout) => layout.pages.push({ id: 99, nodes: [] }),
    (x, layout) => (layout.paperFields = {}),
    (x) => (x.design = {}),
    (x) => (x.companyImageSlots[0].builtin = "company"),
    (x) => x.deletedCompanyImageSlots.push("headerLogo"),
    (x) => x.deletedCompanyImageSlots.push("__proto__"),
    (x) => x.vehicleImageSlots.push(x.vehicleImageSlots[0]),
    (x) => (x.vehicleImageSlots[0].label = " "),
    (x) => (x.vehicleImages.changan.constructor = ""),
    (x) => (x.vehicleImages.changan.receipt = "https://example.invalid/a.jpg"),
    (x) => (x.vehicleImages.changan.receipt = "assets/media/../test.png"),
    (x) =>
      (x.vehicleImages.changan.receipt =
        "data:image/png;base64,AAAAAAAAAAAAAAAA"),
    (x) => (x.vehicleImages.changan.receipt = png.replace("png", "jpeg")),
    (x) => (x.vehicleImages.changan.receipt = null),
    (x) => (x.vehicleImages.other = {}),
    (x) => (x.vehicleImageModels[0].aliases = [{}]),
    (x) => (x.vehicleImageModels[0].brand = "other"),
    (x) => (x.vehicleImageModels = []),
    (x) => delete x.vehicleImages["car:car-1"],
  ]) {
    const request = imagePublish();
    mutate(request.layout.imageLibrary, request.layout);
    await assert.rejects(
      review(db, "manager", request),
      { status: 400 },
      String(mutate),
    );
  }
  const response = await layouts(db, "demo", { company: "bakheet" });
  assert.equal(response.revision, "0");
  assert.equal(Object.hasOwn(response.layouts, imageScope), false);
});
