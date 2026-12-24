import { fixture } from "./db.mjs";
import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { deviceAction, drain, pushKey, notifyAccountRequest } from "../worker/notifications.mjs";
async function setup(t) {
  const DB = fixture(),
    db = DB.db;
  t.after(() => db.close());
  db.exec(`ALTER TABLE app__employees ADD COLUMN display_name TEXT;
 UPDATE app__employees SET display_name='Test';
 CREATE TABLE contract_private__form_devices(endpoint TEXT PRIMARY KEY, recipient TEXT, auth_key TEXT, p256dh TEXT, tested_at TEXT);
 CREATE TABLE contract_private__form_push_queue(endpoint TEXT REFERENCES contract_private__form_devices(endpoint) ON DELETE CASCADE, alert_id INTEGER, lease TEXT, retry_after TEXT, expires_at TEXT, PRIMARY KEY(endpoint,alert_id));
 CREATE TABLE contract_private__form_alerts(id INTEGER PRIMARY KEY,kind TEXT,seen INTEGER,recipient TEXT,company_id TEXT,branch_id TEXT,form_id TEXT,created_at TEXT,event_actor_name TEXT);
 CREATE TABLE contract_private__sales_forms(id TEXT, data TEXT, author TEXT, published TEXT, removed_at TEXT);
 INSERT INTO contract_private__sales_forms VALUES('form','{"vin":"example"}','user',CURRENT_TIMESTAMP,NULL);`);
  db.exec(readFileSync(new URL("../worker/app-push.sql",import.meta.url),"utf8"));
  db.exec(
    readFileSync(new URL("../worker/activate.sql", import.meta.url), "utf8"),
  );
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const client = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  );
  const env = {
    DB,
    FORM_VAPID_JWK: JSON.stringify(
      await crypto.subtle.exportKey("jwk", pair.privateKey),
    ),
    WRITE_MODE: "enabled",
    SEND_PUSH: "enabled",
  };
  const subscription = {
    action: "push_subscribe",
    installedApp:true,
    endpoint: "https://fcm.googleapis.com/fcm/send/fixture",
    auth: Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString(
      "base64url",
    ),
    p256dh: Buffer.from(
      await crypto.subtle.exportKey("raw", client.publicKey),
    ).toString("base64url"),
  };
  const queue = () =>
    db.exec(
      "INSERT INTO contract_private__form_alerts VALUES(NULL,'published',0,'user','co','a','form',CURRENT_TIMESTAMP,'demo')",
    );
  return { env, queue, subscription, db };
}
test("only the installed app receives pushes when a recipient also has a browser subscription",async t=>{
  const {env,db,queue,subscription}=await setup(t);
  const browser=subscription.endpoint+"-browser";
  db.prepare("INSERT INTO contract_private__form_devices(endpoint,recipient,auth_key,p256dh) VALUES(?,?,?,?)")
    .run(browser,"user",subscription.auth,subscription.p256dh);
  await assert.rejects(deviceAction(env,"user",{...subscription,endpoint:browser,installedApp:undefined}),{status:400});
  await deviceAction(env,"user",subscription);
  await deviceAction(env,"user",subscription);
  queue();
  const sent=[];
  const http=async url=>{sent.push(url);return new Response(null,{status:201});};
  assert.equal(await drain(env,http),1);
  assert.equal(await drain(env,http),0);
  assert.deepEqual(sent,[subscription.endpoint]);
  assert.equal(db.prepare("SELECT count(*) n FROM contract_private__form_devices").get().n,2);
  await deviceAction(env,"user",{action:"push_unsubscribe",endpoint:subscription.endpoint});
  assert.equal(db.prepare("SELECT count(*) n FROM cf_app_push").get().n,0);
});
test("admins can retry their own installed app test immediately, without obtaining access to another device",async t=>{
  const {env,subscription,db}=await setup(t);
  await deviceAction(env,"user",subscription);
  const p={action:"push_test",installedApp:true,endpoint:subscription.endpoint,company:"bakheet"};
  let sent=0;
  const http=async()=>{sent++;return new Response(null,{status:201});};
  await deviceAction(env,"user",p,http);
  await assert.rejects(deviceAction(env,"user",{...p,admin:true},http),{status:429});
  db.exec(`UPDATE app__company_memberships SET role='administrator';
    INSERT INTO app__employees VALUES('second',1,'demo');
    INSERT INTO app__company_memberships VALUES('second','co',1,'administrator','contracts')`);
  await assert.rejects(deviceAction(env,"second",p,http),{status:429});
  await assert.rejects(deviceAction(env,"user",{...p,company:"other"},http),{status:429});
  await assert.rejects(deviceAction(env,"user",{...p,installedApp:false},http),{status:400});
  await deviceAction(env,"user",p,http);
  await deviceAction(env,"user",p,http);
  assert.equal(sent,3);
});
test("subscription stays bound to its owner and provider, key cannot reveal the signing identity", async (t) => {
  const { env, subscription: p, db } = await setup(t);
  assert.deepEqual(Object.keys(pushKey(env)), ["key"]);
  assert.equal(pushKey(env).key.length, 87);
  await assert.rejects(
    deviceAction(env, "user", {
      ...p,
      endpoint: "https://example.invalid/device",
    }),
    { status: 400 },
  );
  await deviceAction(env, "user", p);
  db.exec(
    "INSERT INTO app__employees VALUES('second',1,'demo'); INSERT INTO app__company_memberships VALUES('second','co',1,'staff','contracts')",
  );
  await assert.rejects(deviceAction(env, "second", p), { status: 403 });
  await deviceAction(env, "second", { ...p, action: "push_unsubscribe" });
  assert.equal(
    db.prepare("SELECT count(*) n FROM contract_private__form_devices").get().n,
    1,
  );
});
test("notifications use an encrypted payload, retry lease, and recheck branch permissions", async (t) => {
  const { env, subscription: p, db, queue } = await setup(t);
  await deviceAction(env, "user", p);
  let count = 0;
  const http = async (url, opts) => {
    count++;
    assert.equal(url, p.endpoint);
    assert.equal(opts.redirect, "manual");
    assert.equal(new Request(url, opts).redirect, "manual");
    assert.equal(
      new Headers(opts.headers).get("content-encoding"),
      "aes128gcm",
    );
    assert.equal(
      Buffer.from(opts.body).includes(Buffer.from("example")),
      false,
    );
    return new Response(null, { status: count === 1 ? 503 : 201 });
  };
  queue();
  assert.equal(await drain({ ...env, SEND_PUSH: "off" }, http), 0);
  assert.equal(await drain(env, http), 1);
  assert.equal(await drain(env, http), 0);
  db.exec("UPDATE contract_private__form_push_queue SET retry_after='2000'");
  assert.equal(await drain(env, http), 1);
  assert.equal(count, 2);
  assert.equal(
    db.prepare("SELECT count(*) n FROM contract_private__form_push_queue").get()
      .n,
    0,
  );
  queue();
  db.exec("UPDATE app__branch_memberships SET active=0");
  assert.equal(await drain(env, http), 1);
  assert.equal(count, 2);
});
test("no messages to stale devices, seen alerts or disabled staging", async (t) => {
  const { env, subscription: p, db, queue } = await setup(t);
  await deviceAction(env, "user", p);
  queue();
  db.exec("UPDATE contract_private__form_alerts SET seen=1");
  let count = 0;
  const gone = async () => {
    count++;
    return new Response(null, { status: 410 });
  };
  assert.equal(await drain(env, gone), 0);
  queue();
  await drain(env, gone);
  assert.equal(count, 1);
  assert.equal(
    db.prepare("SELECT count(*) n FROM contract_private__form_devices").get().n,
    0,
  );
});

import { alerts } from "../worker/forms.mjs";
test("alerts retain unread counts, cursor and active branch restrictions", async (t) => {
  const { env, db, queue } = await setup(t);
  for (let i = 0; i < 35; i++) queue();
  const query = { company: "bakheet" };
  const first = await alerts(env.DB, "user", query);
  assert.equal(first.length, 25);
  assert.equal(first[0].unread_count, 35);
  assert.equal(first[0].details.vin, "example");
  assert.equal(
    (await alerts(env.DB, "user", { ...query, beforeId: first.at(-1).id }))
      .length,
    10,
  );
  assert.equal(
    (await alerts(env.DB, "user", { ...query, onlyPushId: 7 }))[0].id,
    7,
  );
  await alerts(env.DB, "user", {
    ...query,
    action: "alerts_seen",
    through: 34,
  });
  assert.equal((await alerts(env.DB, "user", query))[0].unread_count, 1);
  db.exec("UPDATE app__branches SET active=0");
  assert.deepEqual(await alerts(env.DB, "user", query), []);
});

test("bounded inbox fills filtered pages and counts older unseen alerts only once", async (t) => {
  const { env, db, queue } = await setup(t);
  for (let i=0;i<85;i++) queue();
  const read = (args={}) => alerts(env.DB,"user",{company:"bakheet",...args});
  db.exec("UPDATE contract_private__form_alerts SET seen=1 WHERE id NOT IN (1,20,68,85)");
  let first=await read();
  assert.deepEqual(first.map(n=>n.id),Array.from({length:25},(_,i)=>85-i));
  assert.equal(first[0].unread_count,4);
  db.exec("UPDATE contract_private__form_alerts SET branch_id='b' WHERE id>=62");
  first=await read();
  assert.deepEqual(first.map(n=>n.id),Array.from({length:25},(_,i)=>61-i));
  assert.equal(first[0].unread_count,2);
  const more=await read({beforeId:first.at(-1).id});
  assert.equal(more[0].id,36);
  assert.equal(more.length,25);
  assert.equal(more[0].unread_count,undefined);
  db.exec("UPDATE app__branches SET active=0 WHERE id='b'");
  assert.deepEqual(await read(),first);
  assert.deepEqual(await read({onlyPushId:85}),[]);
});

test("an expired push provider response cannot delete a renewed device subscription on the same browser", async (t) => {
  const { env, subscription, db, queue } = await setup(t);
  await deviceAction(env, "user", subscription);
  queue();
  let attempts = 0;
  const next = {
    ...subscription,
    auth: Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString(
      "base64url",
    ),
  };
  await drain(env, async () => {
    attempts++;
    await deviceAction(env, "user", next);
    return new Response(null, { status: 410 });
  });
  assert.equal(attempts, 1);
  assert.equal(
    db.prepare("SELECT auth_key FROM contract_private__form_devices").get()
      .auth_key,
    next.auth,
  );
  queue();
  let sent = 0;
  await drain(env, async () => {
    sent++;
    return new Response(null, { status: 201 });
  });
  assert.ok(
    sent >= 1,
    "a newer alert must still reach the renewed subscription",
  );
});
test("a push interrupted by loss of the connection and then marked read is not delivered late", async (t) => {
  const { env, subscription, db, queue } = await setup(t);
  await deviceAction(env, "user", subscription);
  queue();
  let attempts = 0;
  const fail = async () => {
    attempts++;
    throw new TypeError("disconnected");
  };
  await drain(env, fail);
  await drain(env, fail);
  assert.equal(attempts, 1);
  db.exec(
    "UPDATE contract_private__form_alerts SET seen=1; UPDATE contract_private__form_push_queue SET retry_after='2020-01-01 00:00:00.000000+00'",
  );
  await drain(env, fail);
  assert.equal(attempts, 1);
});

test("an employee change goes only to devices of active reviewers while pending", async t=>{
  const {env,subscription,db}=await setup(t);
  db.exec(`
    INSERT INTO app__employees VALUES('manager',1,'Admin'),('unrelated',1,'Other');
    INSERT INTO app__company_memberships VALUES('manager','co',1,'administrator','contracts'),
      ('unrelated','other',1,'administrator','contracts');
    INSERT INTO cf_account_changes(employee,company,kind,handle,created) VALUES('user','co','username','newlogin',1);
  `);
  for(const id of ["manager","user","unrelated"])
    await deviceAction(env,id,{...subscription,endpoint:subscription.endpoint+"-"+id});
  db.prepare("INSERT INTO contract_private__form_devices(endpoint,recipient,auth_key,p256dh) VALUES(?,?,?,?)")
    .run(subscription.endpoint+"-browser","manager",subscription.auth,subscription.p256dh);
  const seen=[];
  const http=async (url,opts)=>{
    seen.push([url,new Headers(opts.headers).get("content-encoding")]);
    return new Response(null,{status:201});
  };
  await notifyAccountRequest(env,1,http);
  assert.deepEqual(seen,[[subscription.endpoint+"-manager","aes128gcm"]]);
  db.exec("UPDATE app__company_memberships SET active=0 WHERE employee_id='manager'");
  await notifyAccountRequest(env,1,http);
  db.exec("UPDATE app__company_memberships SET active=1 WHERE employee_id='manager';UPDATE cf_account_changes SET state='rejected'");
  await notifyAccountRequest(env,1,http);
  assert.equal(seen.length,1);
});
