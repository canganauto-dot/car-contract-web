import { buildPushPayload } from "@block65/webcrypto-web-push";
import { AuthError } from "./auth.mjs";
import { requestDevices } from "./employee-profile.mjs";
import { adminQuery } from "./staff.mjs";
import { alerts } from "./forms.mjs";
import { timestampUTC } from "./workspace.mjs";

function destination(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new AuthError(400);
  }
  const host = url.hostname;
  if (
    url.protocol !== "https:" ||
    url.hash ||
    url.username ||
    url.password ||
    url.port ||
    url.href.length > 2048 ||
    !(
      [
        "fcm.googleapis.com",
        "updates.push.services.mozilla.com",
        "web.push.apple.com",
      ].includes(host) ||
      host.endsWith(".push.apple.com") ||
      host.endsWith(".notify.windows.com")
    )
  )
    throw new AuthError(400);
  return url.href;
}
function identity(env) {
  const key = JSON.parse(env.FORM_VAPID_JWK);
  if (
    ![key.x, key.y, key.d].every(
      (s) => typeof s === "string" && /^[A-Za-z0-9_-]{43}$/.test(s),
    )
  )
    throw new Error("Push identity unavailable");
  const decode = (v) => atob(v.replaceAll("-", "+").replaceAll("_", "/") + "=");
  const publicKey = btoa(String.fromCharCode(4) + decode(key.x) + decode(key.y))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
  return {
    subject: "https://bakheet-contracts.pages.dev/",
    publicKey,
    privateKey: key.d,
  };
}
export function pushKey(env) {
  return { key: identity(env).publicKey };
}
function enabled(env) {
  return env.WRITE_MODE === "enabled" && env.SEND_PUSH === "enabled";
}
async function send(env, device, body, http) {
  if (!enabled(env)) throw new AuthError(403);
  const endpoint = destination(device.endpoint);
  const payload = await buildPushPayload(
    { data: JSON.stringify(body), options: { ttl: 86400, urgency: "high" } },
    {
      endpoint,
      expirationTime: null,
      keys: { auth: device.auth_key, p256dh: device.p256dh },
    },
    identity(env),
  );
  const response = await http(endpoint, {
    ...payload,
    // workerd at our compatibility date rejects "error". Never follow a
    // redirect carrying a signed provider request.
    redirect: "manual",
    signal: AbortSignal.timeout(8000),
  });
  await response.body?.cancel();
  if (!response.ok) console.warn("Push provider status", response.status);
  return response.ok
    ? "sent"
    : [404, 410].includes(response.status)
      ? "gone"
      : "retry";
}
export async function notifyAccountRequest(env,request,http=fetch){
  if(!enabled(env))return;
  const {results}=await requestDevices(env.DB,request);
  await Promise.allSettled(results.map(device=>send(env,device,{kind:"account",id:"account-"+request},http)));
}
export async function deviceAction(env, id, p, http = fetch) {
  const db = env.DB;
  const endpoint = destination(p.endpoint);
  const member = await db
    .prepare(
      `SELECT 1 FROM app__employees e JOIN app__company_memberships m ON m.employee_id=e.id AND m.active=1 JOIN app__companies c ON c.id=m.company_id AND c.active=1
 WHERE e.active=1 AND e.id=? AND m.department!='agent' LIMIT 1`,
    )
    .bind(id)
    .first();
  if (!member || env.WRITE_MODE !== "enabled") throw new AuthError(403);
  if (p.action === "push_unsubscribe") {
    await db
      .prepare(
        "DELETE FROM contract_private__form_devices WHERE endpoint=? AND recipient=?",
      )
      .bind(endpoint, id)
      .run();
    return true;
  }
  if (p.installedApp !== true) throw new AuthError(400);
  if (p.action === "push_subscribe") {
    if (
      typeof p.auth !== "string" ||
      typeof p.p256dh !== "string" ||
      !/^[A-Za-z0-9_-]{22}$/.test(p.auth) ||
      !/^[A-Za-z0-9_-]{87}$/.test(p.p256dh)
    )
      throw new AuthError(400);
    const [saved] = await db.batch([
      db.prepare(
        `INSERT INTO contract_private__form_devices(endpoint,recipient,auth_key,p256dh)
    VALUES(?,?,?,?) ON CONFLICT(endpoint) DO UPDATE SET auth_key=excluded.auth_key,p256dh=excluded.p256dh
    WHERE recipient=excluded.recipient RETURNING recipient`,
      )
      .bind(endpoint, id, p.auth, p.p256dh),
      db.prepare(`INSERT OR IGNORE INTO cf_app_push(endpoint)
        SELECT endpoint FROM contract_private__form_devices WHERE endpoint=? AND recipient=?`)
        .bind(endpoint,id),
    ]);
    if (!saved.results.length) throw new AuthError(403);
    return true;
  }
  if (p.action !== "push_test" || !enabled(env)) throw new AuthError(403);
  const device = await db
    .prepare(
      `UPDATE contract_private__form_devices SET tested_at=?
   WHERE endpoint=? AND recipient=? AND endpoint IN (SELECT endpoint FROM cf_app_push)
   AND (tested_at IS NULL OR tested_at<? OR EXISTS(${adminQuery})) RETURNING endpoint,auth_key,p256dh`,
    )
    .bind(timestampUTC(), endpoint, id, timestampUTC(Date.now() - 30000), id, p.company ?? null)
    .first();
  if (!device) throw new AuthError(429);
  const receipt = /^[a-f0-9-]{36}$/i.test(p.receipt) ? p.receipt : undefined;
  const outcome = await send(env, device, { kind: "test", receipt }, http);
  if (outcome !== "sent") throw new AuthError(outcome === "gone" ? 410 : 503);
  return true;
}

// This job is internal. Do not expose a push retry or a secret in a public URL.
// Claim few devices so we can re-evaluate each recipient's current grants.
export async function drain(env, http = fetch) {
  if (!enabled(env)) return 0;
  const db = env.DB,
    now = timestampUTC(),
    lease = crypto.randomUUID();
  const [, jobs] = await db.batch([
    db
      .prepare(
        `DELETE FROM contract_private__form_push_queue WHERE expires_at<=? OR EXISTS(
          SELECT 1 FROM contract_private__form_alerts
          WHERE id=contract_private__form_push_queue.alert_id AND seen=1)`,
      )
      .bind(now),
    db
      .prepare(
        `UPDATE contract_private__form_push_queue SET lease=?,retry_after=? WHERE (endpoint,alert_id) IN (
    SELECT q.endpoint,q.alert_id FROM contract_private__form_push_queue q JOIN contract_private__form_alerts a ON a.id=q.alert_id AND a.seen=0
    JOIN contract_private__form_devices d ON d.endpoint=q.endpoint AND d.recipient=a.recipient
    JOIN cf_app_push app ON app.endpoint=d.endpoint WHERE q.retry_after<=strftime('%Y-%m-%d %H:%M:%f000+00','now')
    ORDER BY q.retry_after,q.alert_id LIMIT 3) RETURNING endpoint,alert_id`,
      )
      .bind(lease, timestampUTC(Date.now() + 90000)),
  ]);
  for (const job of jobs.results) {
    const args = [job.endpoint, job.alert_id, lease];
    const device = await db
      .prepare(
        `SELECT d.endpoint,d.recipient,d.auth_key,d.p256dh,c.code FROM contract_private__form_push_queue q
    JOIN contract_private__form_alerts n ON n.id=q.alert_id AND n.seen=0 JOIN app__companies c ON c.id=n.company_id AND c.active=1
    JOIN contract_private__form_devices d ON d.endpoint=q.endpoint AND d.recipient=n.recipient
    JOIN cf_app_push app ON app.endpoint=d.endpoint
    WHERE q.endpoint=? AND q.alert_id=? AND q.lease=?`,
      )
      .bind(...args)
      .first();
    if (!device) continue;
    let outcome = "retry";
    try {
      const list = await alerts(db, device.recipient, {
        action: "alerts",
        company: device.code,
        beforeId: job.alert_id + 1,
        onlyPushId: job.alert_id,
      });
      const notice = list.find((n) => n.id === job.alert_id && !n.seen);
      if (!notice) outcome = "skip";
      else {
        // Device banners can be read on a locked screen.
        const details = notice.details
          ? {
              publisher: String(notice.details.publisher || "").slice(0, 100),
              branch: String(notice.branch || "").slice(0, 100),
            }
          : null;
        outcome = await send(
          env,
          device,
          { id: job.alert_id, kind: notice.kind, details },
          http,
        );
      }
    } catch (e) {
      if (e instanceof AuthError && e.status === 403) outcome = "skip";
      else
        console.warn(
          "Push attempt failed",
          e instanceof TypeError ? "transport" : "delivery",
        );
    }
    if (outcome === "gone")
      await db
        .prepare(
          `DELETE FROM contract_private__form_devices WHERE endpoint=? AND auth_key=? AND p256dh=? AND recipient=? AND EXISTS(
     SELECT 1 FROM contract_private__form_push_queue WHERE endpoint=? AND alert_id=? AND lease=?)`,
        )
        .bind(
          device.endpoint,
          device.auth_key,
          device.p256dh,
          device.recipient,
          ...args,
        )
        .run();
    else if (outcome === "retry")
      await db
        .prepare(
          "UPDATE contract_private__form_push_queue SET lease=NULL,retry_after=? WHERE endpoint=? AND alert_id=? AND lease=?",
        )
        .bind(timestampUTC(Date.now() + 300000), ...args)
        .run();
    else
      await db
        .prepare(
          "DELETE FROM contract_private__form_push_queue WHERE endpoint=? AND alert_id=? AND lease=?",
        )
        .bind(...args)
        .run();
  }
  return jobs.results.length;
}
