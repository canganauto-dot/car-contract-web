import test from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { readFileSync } from "node:fs";
import { fixture } from "./db.mjs";
import { login } from "../worker/auth.mjs";
import { download } from "../worker/files.mjs";
import { sha256 } from "../worker/data.mjs";

async function setup(t) {
  const DB = fixture();
  const { db } = DB;
  t.after(() => db.close());
  db.exec(`
 CREATE TABLE app__revisions(id TEXT PRIMARY KEY,contract_id TEXT,company_id TEXT,branch_id TEXT,
  state TEXT,custom_fields TEXT,finalized_at TEXT);
 CREATE TABLE contract_private__sales_forms(contract_key TEXT);
 CREATE TABLE app__contracts(id TEXT,kind TEXT,company_id TEXT,branch_id TEXT,client_key TEXT,current_revision_id TEXT,archive_removed_at TEXT);
 CREATE TABLE app__documents(id TEXT,company_id TEXT,branch_id TEXT,revision_id TEXT,version INTEGER,purpose TEXT,sha256 TEXT,byte_size INTEGER,object_key TEXT);
 CREATE TABLE contract_private__restored_revisions(revision_id TEXT,source_id TEXT);
 CREATE TABLE contract_private__transfer_scans(version_id INTEGER PRIMARY KEY,unit_id TEXT,revision_id TEXT,company_id TEXT,branch_id TEXT,object_key TEXT,sha256 TEXT,byte_size INTEGER);
 CREATE TABLE contract_private__transfer_prints(revision_id TEXT,page_id INTEGER,title TEXT,entry_id TEXT);
 CREATE TABLE public__ownership_qr(id TEXT,company TEXT,branch_id TEXT,record_key TEXT,sheet_key TEXT,issued_at TEXT,archive_removed_at TEXT,ownership_letter INTEGER,approved INTEGER,revision INTEGER,fingerprint TEXT);
 CREATE TABLE contract_private__removed_transfer_units(unit_id TEXT);
 CREATE TABLE app__audit_events(id INTEGER PRIMARY KEY,request_id TEXT,company_id TEXT,branch_id TEXT,actor_id TEXT,action TEXT,entity_type TEXT,entity_id TEXT,occurred_at TEXT,detail TEXT);
 INSERT INTO app__contracts VALUES('c','letter','co','a','rec','rev',NULL);
 INSERT INTO app__revisions VALUES('rev','c','co','a','finalized','{"standaloneBook":1}',CURRENT_TIMESTAMP);
 INSERT INTO contract_private__transfer_prints VALUES('rev',1,'page1','unit'),('rev',2,'page2','part');
 INSERT INTO public__ownership_qr VALUES('tag','bakheet','a','rec','book/2',CURRENT_TIMESTAMP,NULL,1,1,3,'live');
 UPDATE contract_private__branch_document_defaults SET rules='{}';`);
  db.exec(
    readFileSync(new URL("../worker/archive.sql", import.meta.url), "utf8"),
  );
  const password = crypto.randomUUID();
  db.prepare("INSERT INTO auth__users VALUES(?,?,NULL,NULL,NULL)").run(
    "user",
    bcrypt.hashSync(password, 10),
  );
  const bytes = new TextEncoder().encode("%PDF-1.4 test");
  const hash = await sha256(bytes);
  db.prepare(
    "INSERT INTO app__documents VALUES('doc','co','a','rev',1,'signed_pdf',?,?,'internal')",
  ).run(hash, bytes.length);
  let calls = 0;
  const env = {
    DB,
    ARCHIVE: {
      async get(key) {
        calls++;
        assert.equal(key, "internal");
        return { size: bytes.length, arrayBuffer: async () => bytes.buffer };
      },
    },
  };
  const sign = async () =>
    (await login(DB, { username: "example", password }, "test")).access_token;
  const params = {
    company: "bakheet",
    action: "file",
    record: "rec",
    revision: "rev",
    purpose: "signed_pdf",
  };
  return { env, db, params, sign, calls: () => calls };
}

test("only authorized documents, no use of user-supplied paths, trusted audit", async (t) => {
  const { env, db, params, sign, calls } = await setup(t);
  const token = await sign();
  for (const invalid of [
    { company: "other" },
    { record: "bad" },
    { revision: "wrong" },
    { purpose: "other" },
  ]) {
    await assert.rejects(download(env, token, { ...params, ...invalid }), {
      status: 403,
    });
  }
  assert.equal(calls(), 0);
  const response = await download(env, token, {
    ...params,
    path: "anything",
    actor: "forged",
  });
  assert.equal(await response.text(), "%PDF-1.4 test");
  assert.equal(
    db.prepare("select actor_id from app__audit_events").get().actor_id,
    "user",
  );
  db.exec("UPDATE app__contracts SET archive_removed_at=CURRENT_TIMESTAMP");
  await assert.rejects(download(env, token, params), { status: 403 });
  assert.equal(calls(), 1);
});

test("multi-page transfer uses one unit, agent cannot download other archive files", async (t) => {
  const { env, db, params, sign, calls } = await setup(t);
  db.exec("UPDATE app__company_memberships SET department='agent'");
  const token = await sign();
  const transfer = { ...params, action: "ownership_file", id: "unit" };
  await assert.rejects(download(env, token, params), { status: 403 });
  await assert.rejects(download(env, token, { ...transfer, id: "part" }), {
    status: 403,
  });
  assert.equal(calls(), 0);
  const units = db.prepare("SELECT * FROM cf_transfer_files").all();
  assert.equal(units.length, 1);
  assert.equal(units[0].id, "tag");
  assert.deepEqual(JSON.parse(units[0].page_ids), [1, 2]);
  assert.equal((await download(env, token, transfer)).status, 200);
  db.exec(
    "INSERT INTO contract_private__removed_transfer_units VALUES('unit')",
  );
  await assert.rejects(download(env, token, transfer), { status: 403 });
});
test("a second agent duty grants transfer files only, never the source contract PDF",async t=>{
  const {env,db,params,sign}=await setup(t);
  db.exec(`
    UPDATE app__branch_memberships SET active=0;
    INSERT INTO cf_employee_departments VALUES('co','user','agent');
  `);
  const token=await sign();
  const transfer={...params,action:"ownership_file",id:"unit"};
  await assert.rejects(download(env,token,transfer),{status:403});
  await assert.rejects(download(env,token,{...params,readAs:"agent"}),{status:403});
  assert.equal((await download(env,token,{...transfer,readAs:"agent"})).status,200);
  db.exec("DELETE FROM cf_employee_departments");
  await assert.rejects(download(env,token,{...transfer,readAs:"agent"}),{status:403});
});
test("corrupted file and revoked access during download both fail closed", async (t) => {
  const { env, db, params, sign } = await setup(t);
  const token = await sign();
  const read = env.ARCHIVE.get;
  env.ARCHIVE.get = async (key) => {
    const file = await read(key);
    return { ...file, arrayBuffer: async () => new ArrayBuffer(file.size) };
  };
  await assert.rejects(download(env, token, params), /mismatch/);
  env.ARCHIVE.get = async (key) => {
    db.exec("UPDATE app__branch_memberships SET active=0");
    return read(key);
  };
  await assert.rejects(download(env, token, params), { status: 403 });
  assert.equal(
    db.prepare("select count(*) as n from app__audit_events").get().n,
    0,
  );
});

import { upload } from "../worker/upload.mjs";
import { PDFDocument } from "pdf-lib";
import { clearReplacedScans } from "../worker/replaced-scans.mjs";
async function pdf(title) {
  const doc = await PDFDocument.create();
  doc.setTitle(title);
  doc.addPage();
  return (await doc.save()).buffer;
}
async function uploader(t) {
  const { env, db, params, sign } = await setup(t);
  const token = await sign();
  db.exec(`ALTER TABLE app__contracts ADD COLUMN voided_at TEXT;
 ALTER TABLE app__revisions ADD COLUMN issued_form_id TEXT;
 ALTER TABLE app__documents ADD COLUMN page_count INTEGER;
 ALTER TABLE app__documents ADD COLUMN mime_type TEXT;
 ALTER TABLE app__documents ADD COLUMN created_by TEXT;
 ALTER TABLE app__documents ADD COLUMN created_at TEXT;
 ALTER TABLE contract_private__transfer_scans ADD COLUMN actor_id TEXT;
 ALTER TABLE contract_private__transfer_scans ADD COLUMN request_id TEXT;
 ALTER TABLE contract_private__transfer_scans ADD COLUMN created_at TEXT;
 CREATE UNIQUE INDEX docs_v ON app__documents(revision_id,purpose,version);
 CREATE UNIQUE INDEX docs_k ON app__documents(object_key);`);
  const objects = new Map();
  env.WRITE_MODE = "enabled";
  env.ARCHIVE = {
    async put(name, bytes, options) {
      assert.equal(await sha256(bytes), options.sha256);
      assert.equal(options.onlyIf.get("If-None-Match"), "*");
      if (objects.has(name)) return null;
      objects.set(name, bytes);
      return { size: bytes.byteLength };
    },
    async get(name) {
      const data = objects.get(name);
      return data
        ? { size: data.byteLength, arrayBuffer: async () => data }
        : null;
    },
  };
  const p = { ...params, request: crypto.randomUUID() };
  return { env, db, token, p, objects };
}
test("only verified replacements retire a scan, and a failed object deletion can be retried",async t=>{
  const {env,db,token,p,objects}=await uploader(t);
  db.exec(`ALTER TABLE app__revisions ADD COLUMN customer_photo_id TEXT;
    CREATE TABLE contract_private__upload_jobs(object_key TEXT,document_id TEXT);
    CREATE TABLE storage__objects(name TEXT);
    DELETE FROM app__documents;`);
  const one=await sizes(401);
  await upload(env,token,p,one);
  await upload(env,token,{...p,request:crypto.randomUUID(),append:"1"},await sizes(402));
  const [old,latest]=[...objects.keys()];
  const merged=objects.get(latest);
  assert.equal(db.prepare("SELECT object_key FROM cf_replaced_scans").get().object_key,old);
  objects.set(latest,one);
  await clearReplacedScans(env);
  assert.equal(db.prepare("SELECT count(*) n FROM app__documents").get().n,2);
  objects.set(latest,merged);
  env.ARCHIVE.delete=async()=>{throw Error("offline")};
  await assert.rejects(clearReplacedScans(env),/offline/);
  assert.equal(db.prepare("SELECT detached FROM cf_replaced_scans").get().detached,1);
  env.ARCHIVE.delete=async key=>objects.delete(key);
  await clearReplacedScans(env);
  assert.deepEqual([...objects.keys()],[latest]);
  assert.equal(db.prepare("SELECT count(*) n FROM cf_replaced_scans").get().n,0);
  await upload(env,token,p,one);
  assert.deepEqual(await widths(env,token,p),[401,402]);
});
test("signed uploads: immutable versions, lost reply, new request for the same content and retry of an older request", async (t) => {
  const { env, db, token, p, objects } = await uploader(t);
  const one = await pdf("one"),
    two = await pdf("two");
  const call = (data, request = p.request) =>
    upload(env, token, { ...p, request }, data);
  await assert.rejects(call(new TextEncoder().encode("%PDF-bad").buffer), {
    status: 400,
  });
  await call(one);
  await call(one);
  await call(one, crypto.randomUUID());
  await assert.rejects(call(two), { status: 409 });
  await call(two, crypto.randomUUID());
  await call(one);
  assert.equal(objects.size, 2);
  assert.equal(
    db
      .prepare(
        "SELECT COUNT(*) AS n FROM app__audit_events WHERE action='upload'",
      )
      .get().n,
    2,
  );
  const items = db
    .prepare(
      "SELECT version,page_count,sha256 FROM app__documents ORDER BY version",
    )
    .all();
  assert.deepEqual(
    items.map((x) => x.version),
    [1, 2, 3],
  );
  assert.equal(items[2].page_count, 1);
  const result = await download(env, token, p);
  assert.equal(await sha256(await result.arrayBuffer()), await sha256(two));
});
async function sizes(...widths) {
  const doc = await PDFDocument.create();
  for (const width of widths) doc.addPage([width,800]);
  return (await doc.save()).buffer;
}
async function widths(env, token, params) {
  const blob = await download(env,token,params);
  return (await PDFDocument.load(await blob.arrayBuffer())).getPages().map(p=>p.getWidth());
}

test("append keeps old pages, supports multi-page imports, retries and explicit replacement", async t => {
  const {env,db,p,token}=await uploader(t);
  const call=(bytes,extra={})=>upload(env,token,{...p,request:crypto.randomUUID(),...extra},bytes);
  await call(await sizes(401,402));
  const more=await sizes(403,404), add={append:"1",request:crypto.randomUUID()};
  await call(more,add);await call(more,add);
  assert.deepEqual(await widths(env,token,p),[401,402,403,404]);
  assert.equal(db.prepare("SELECT page_count FROM app__documents ORDER BY version DESC LIMIT 1").get().page_count,4);
  await assert.rejects(call(more,{request:add.request}),{status:409});
  await call(await sizes(405));
  assert.deepEqual(await widths(env,token,p),[405]);
});

test("append never replaces a missing, corrupt, or concurrently changed base", async t=>{
  const {env,db,p,token,objects}=await uploader(t);
  const add=()=>sizes(403).then(data=>upload(env,token,{...p,append:"1",request:crypto.randomUUID()},data));
  await assert.rejects(add(),{status:409});
  db.exec("DELETE FROM app__documents");
  await assert.rejects(add(),{status:409});
  await upload(env,token,p,await sizes(401));
  const base=[...objects][0];
  objects.set(base[0],new ArrayBuffer(base[1].byteLength));
  await assert.rejects(add(),{status:409});
  objects.set(...base);
  const put=env.ARCHIVE.put;
  env.ARCHIVE.put=async(...args)=>{
    env.ARCHIVE.put=put;
    await upload(env,token,{...p,request:crypto.randomUUID()},await sizes(402));
    return put(...args);
  };
  await assert.rejects(add(),{status:409});
  assert.deepEqual(await widths(env,token,p),[402]);
});

test("a restored document and an older standalone transfer can append to the visible file",async t=>{
  const {env,db,p,token,objects}=await uploader(t);
  db.exec("DELETE FROM app__documents");
  await upload(env,token,p,await sizes(501));
  db.exec("UPDATE app__documents SET revision_id='prior';INSERT INTO contract_private__restored_revisions VALUES('rev','prior')");
  const add=async n=>upload(env,token,{...p,request:crypto.randomUUID(),append:"1"},await sizes(n));
  await add(502);
  assert.equal(db.prepare("SELECT count(*) n FROM cf_replaced_scans").get().n,0);
  assert.deepEqual(await widths(env,token,p),[501,502]);
  const old=await sizes(601);
  objects.set("original-scan",old);
  db.exec("DELETE FROM app__documents");
  db.prepare(`INSERT INTO contract_private__transfer_scans(unit_id,revision_id,company_id,branch_id,object_key,sha256,byte_size)
    SELECT unit_id,revision_id,company_id,branch_id,'original-scan',?,? FROM cf_transfer_files WHERE standalone=1 LIMIT 1`)
    .run(await sha256(old),old.byteLength);
  await add(602);
  assert.deepEqual(await widths(env,token,p),[601,602]);
});

test("upload branch, staging lock and removal during transfer are rechecked", async (t) => {
  const { env, db, token, p, objects } = await uploader(t);
  const one = await pdf("one");
  await assert.rejects(
    upload({ ...env, WRITE_MODE: undefined }, token, p, one),
    { status: 403 },
  );
  await assert.rejects(upload(env, token, { ...p, company: "other" }, one), {
    status: 403,
  });
  await assert.rejects(upload(env, token, { ...p, revision: "bad" }, one), {
    status: 403,
  });
  assert.equal(objects.size, 0);
  const send = env.ARCHIVE.put;
  env.ARCHIVE.put = async (...args) => {
    const result = await send(...args);
    db.exec("UPDATE app__contracts SET archive_removed_at='now'");
    return result;
  };
  await assert.rejects(upload(env, token, p, one), { status: 403 });
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM cf_upload_receipts").get().n,
    0,
  );
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM app__documents").get().n,
    1,
  );
});
test("upload transaction failure can resume against immutable private object", async (t) => {
  const { env, db, token, p, objects } = await uploader(t);
  const one = await pdf("one");
  db.exec(
    "CREATE TRIGGER fail BEFORE INSERT ON app__audit_events BEGIN SELECT RAISE(ABORT,'stop'); END",
  );
  await assert.rejects(upload(env, token, p, one), /stop/);
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM cf_upload_receipts").get().n,
    0,
  );
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM app__documents").get().n,
    1,
  );
  db.exec("DROP TRIGGER fail");
  assert.equal(await upload(env, token, p, one), true);
  assert.equal(objects.size, 1);
});
test("separately signed transfer never overwrites the contract PDF", async (t) => {
  const { env, db, token, p } = await uploader(t);
  db.exec(
    "UPDATE app__contracts SET kind='cash'; UPDATE app__revisions SET custom_fields='{}'",
  );
  const id = db
    .prepare("SELECT unit_id FROM cf_transfer_files WHERE standalone=0 LIMIT 1")
    .get().unit_id;
  const params = { ...p, transfer: id };
  const one = await pdf("transfer");
  assert.equal(await upload(env, token, params, one), true);
  assert.equal(await upload(env, token, params, one), true);
  const append={...params,append:"1",request:crypto.randomUUID()}, extra=await sizes(485);
  await upload(env,token,append,extra);await upload(env,token,append,extra);
  const pages=await widths(env,token,{action:"ownership_file",company:p.company,id,revision:p.revision});
  assert.equal(pages.length,2);assert.equal(pages[1],485);
  assert.equal(
    db
      .prepare("SELECT COUNT(*) AS n FROM contract_private__transfer_scans")
      .get().n,
    2,
  );
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM app__documents").get().n,
    1,
  );
});
