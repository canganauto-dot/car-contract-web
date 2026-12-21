import bcrypt from "bcryptjs";
import { sha256 } from "./data.mjs";

export class AuthError extends Error {
  constructor(status = 401) {
    super(
      status === 410
        ? "انتهى اشتراك الجهاز. فعّل الإشعارات من جديد."
        : status === 503
          ? "تعذّر إرسال الإشعار. أعد المحاولة لاحقاً."
          : status === 413
            ? "حجم الطلب أكبر من المسموح."
            : status === 400
              ? "راجع بيانات الطلب."
              : status === 403
                ? "لا تملك صلاحية هذه العملية."
                : status === 429
                  ? "محاولات كثيرة. حاول لاحقاً."
                  : "راجع اسم المستخدم وكلمة المرور.",
    );
    this.status = status;
  }
}
const encode = (s) => new TextEncoder().encode(s);
const digest = (s) => sha256(encode(s));
const token = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
const valid = (s) => typeof s === "string" && /^[0-9a-f]{64}$/.test(s);
const minute = 60 * 1000;
const sessionLifetime = 14 * 24 * 60 * minute;
const accessLifetime = 60 * minute;

// A fixed work factor for unknown usernames. No session can be created without
// an active DB row and a matching password in that row.
const dummy = "$2a$10$" + ".".repeat(53);
const active = `
 JOIN app__employees e ON e.id=u.id AND e.active=1
 LEFT JOIN contract_private__staff_password_deadlines d ON d.employee=e.id
 WHERE u.deleted_at IS NULL
 AND (u.banned_until IS NULL OR julianday(CASE WHEN substr(u.banned_until,-3)='+00' THEN u.banned_until||':00' ELSE u.banned_until END)<=julianday('now'))
 AND EXISTS(SELECT 1 FROM app__company_memberships m JOIN app__companies c ON c.id=m.company_id
              WHERE m.employee_id=e.id AND m.active=1 AND c.active=1)
`;
const current =
  " AND (d.due_at IS NULL OR julianday(CASE WHEN substr(d.due_at,-3)='+00' THEN d.due_at||':00' ELSE d.due_at END)>julianday('now'))";
const currentSession =
  current +
  " AND (d.valid_after IS NULL OR julianday(CASE WHEN substr(d.valid_after,-3)='+00' THEN d.valid_after||':00' ELSE d.valid_after END)<=julianday(s.started/1000.0,'unixepoch'))";

// A counter expires relative to the first attempt, not a shared clock boundary.
// Reserve before bcrypt so parallel requests cannot race past the limit.
export async function checkLimit(db, address, name) {
  if (!address || typeof address !== "string" || address.length > 128)
    throw new AuthError();
  const now = Date.now();
  const reserve = async (subject, cap, lock) => {
    const key = await digest(subject);
    const row = await db
      .prepare(
        `
      INSERT INTO cf_login_limits(subject,window,attempts) VALUES(?,?,1)
      ON CONFLICT(subject) DO UPDATE SET
        window=CASE WHEN window<=? THEN excluded.window WHEN attempts+1=? THEN ? ELSE window END,
        attempts=CASE WHEN window<=? THEN 1 ELSE attempts+1 END
      WHERE window<=? OR attempts<?
      RETURNING attempts,window`,
      )
      .bind(
        key,
        now + 10 * minute,
        now,
        cap,
        now + lock * minute,
        now,
        now,
        cap,
      )
      .first();
    if (!row) {
      const prior = await db
        .prepare("SELECT window FROM cf_login_limits WHERE subject=?")
        .bind(key)
        .first();
      throw blocked(prior?.window ?? now + minute);
    }
    return { key, cap, ...row };
  };
  const blocked = (until) => {
    const err = new AuthError(429);
    err.retryAfter = Math.max(1, Math.ceil((until - Date.now()) / 1000));
    err.message =
      "محاولات دخول كثيرة. أعد المحاولة بعد " +
      Math.ceil(err.retryAfter / 60) +
      " دقيقة.";
    return err;
  };
  const ip = await reserve("ip/" + address, 50, 10);
  // Requests rejected before password verification must not slowly lock the
  // entire office out because one employee keeps retrying a paused account.
  const releaseAddress = () => [
    db
      .prepare(
        "DELETE FROM cf_login_limits WHERE subject=? AND window=? AND attempts=1",
      )
      .bind(ip.key, ip.window),
    db
      .prepare(
        "UPDATE cf_login_limits SET attempts=attempts-1 WHERE subject=? AND window=? AND attempts>1",
      )
      .bind(ip.key, ip.window),
  ];
  let account;
  try {
    account = await reserve("account/" + name, 5, 15);
  } catch (error) {
    await db.batch(releaseAddress());
    throw error;
  }
  return async (valid) => {
    if (!valid) {
      if (account.attempts >= account.cap) throw blocked(account.window);
      if (ip.attempts >= ip.cap) throw blocked(ip.window);
      throw new AuthError();
    }
    // Do not clear failures from other users sharing the office network.
    await db.batch([
      db
        .prepare(
          "DELETE FROM cf_login_limits WHERE subject=? AND window=? AND attempts=?",
        )
        .bind(account.key, account.window, account.attempts),
      ...releaseAddress(),
    ]);
  };
}

// address must come from Cloudflare request metadata, never JSON or forwarded user input.
export async function login(db, input, address, rotate = false) {
  const name = String(input.username || "")
    .toLowerCase()
    .trim();
  const password = input.password;
  if (
    !/^[a-z0-9][a-z0-9_.-]{2,39}$/.test(name) ||
    typeof password !== "string" ||
    password.length > 128 ||
    !password
  )
    throw new AuthError();
  const finish = await checkLimit(db, address, name);
  const account = await db
    .prepare(
      "SELECT u.id, u.encrypted_password AS pw, d.due_at, julianday(CASE WHEN substr(d.due_at,-3)='+00' THEN d.due_at||':00' ELSE d.due_at END)<=julianday('now') AS due FROM auth__users u JOIN contract_private__handles h ON h.employee=u.id " +
        active +
        " AND h.username=?",
    )
    .bind(name)
    .first();
  const matches = bcrypt.compareSync(password, account?.pw || dummy);
  await finish(matches && !!account?.pw);
  if (rotate) {
    if (!account.due) throw new AuthError(403);
    const next = input.newPassword;
    if (
      typeof next !== "string" ||
      [...next].length < 8 ||
      encode(next).length > 72 ||
      next === password ||
      !(/[\p{L}]/u.test(next) && /\p{Nd}/u.test(next))
    )
      throw new AuthError(400);
    const updated = bcrypt.hashSync(next, 10);
    const when = new Date().toISOString();
    const activeDue =
      " AND d.due_at IS NOT NULL AND julianday(CASE WHEN substr(d.due_at,-3)='+00' THEN d.due_at||':00' ELSE d.due_at END)<=julianday('now')";
    const [result] = await db.batch([
      db
        .prepare(
          "UPDATE auth__users SET encrypted_password=?, updated_at=? WHERE id IN (SELECT u.id FROM auth__users u " +
            active +
            activeDue +
            " AND u.id=? AND u.encrypted_password=? AND d.due_at=?) RETURNING id",
        )
        .bind(updated, when, account.id, account.pw, account.due_at),
      db
        .prepare(
          `INSERT INTO app__audit_events(company_id,actor_id,action,entity_type,entity_id,occurred_at,detail)
       SELECT d.company_id,u.id,'complete_password_change','employee',u.id,?,'{}'
        FROM auth__users u JOIN contract_private__staff_password_deadlines d ON d.employee=u.id
        WHERE u.id=? AND u.encrypted_password=? AND d.due_at=?`,
        )
        .bind(when, account.id, updated, account.due_at),
      db
        .prepare(
          "UPDATE contract_private__staff_password_deadlines SET valid_after=?,due_at=NULL,change_token=NULL,lease_until=NULL WHERE employee=? AND due_at=? AND EXISTS(SELECT 1 FROM auth__users u WHERE u.id=employee AND u.encrypted_password=?)",
        )
        .bind(when, account.id, account.due_at, updated),
    ]);
    if (!result.results.length) throw new AuthError(403);
    return { changed: true };
  }
  if (account.due) return { passwordChangeRequired: true };
  const s = await makeSession();
  const inserted = await db
    .prepare(
      "INSERT INTO cf_sessions(session_id,employee,token_hash,refresh_hash,started,expires,refresh_expires) SELECT ?,u.id,?,?,?,?,? FROM auth__users u JOIN contract_private__handles h ON h.employee=u.id " +
        active +
        current +
        " AND u.id=? AND u.encrypted_password=? AND h.username=? RETURNING employee",
    )
    .bind(
      crypto.randomUUID(),
      s.accessHash,
      s.refreshHash,
      s.start,
      s.expiry,
      s.start + sessionLifetime,
      account.id,
      account.pw,
      name,
    )
    .first();
  if (!inserted) throw new AuthError();
  return s.payload;
}

async function makeSession(refresh = token()) {
  const access = token(),
    start = Date.now(),
    expiry = start + accessLifetime;
  return {
    start,
    expiry,
    accessHash: await digest(access),
    refreshHash: await digest(refresh),
    payload: {
      access_token: access,
      refresh_token: refresh,
      expires_at: Math.floor(expiry / 1000),
    },
  };
}

export async function actor(db, bearer) {
  if (!valid(bearer)) throw new AuthError();
  const row = await db
    .prepare(
      "SELECT u.id AS id, d.due_at AS dueAt, s.session_id AS session FROM cf_sessions s JOIN auth__users u ON u.id=s.employee " +
        active +
        currentSession +
        " AND s.token_hash=? AND s.expires>? AND s.refresh_expires>?",
    )
    .bind(await digest(bearer), Date.now(), Date.now())
    .first();
  if (!row) throw new AuthError();
  return row;
}

export async function refresh(db, refreshToken, rotation, remember = false) {
  if (!valid(refreshToken)) throw new AuthError();
  if (rotation !== undefined && !valid(rotation)) throw new AuthError(400);
  // A client can retain the successor before sending. Never authorize a
  // consumed token again, even if a reply is lost. Legacy clients omit rotation.
  const s = await makeSession(
    rotation
      ? await digest("bakheet-refresh-v1:" + refreshToken + ":" + rotation)
      : undefined,
  );
  // Keep started intact for password deadlines. Only an unexpired, active
  // session can slide. The same atomic rotation invalidates the previous key.
  const extendUntil = remember === true ? s.start + sessionLifetime : null;
  const updated = await db
    .prepare(
      "UPDATE cf_sessions SET token_hash=?,refresh_hash=?,refresh_expires=coalesce(?,refresh_expires),expires=min(?,coalesce(?,refresh_expires)) WHERE session_id IN (SELECT s.session_id FROM cf_sessions s JOIN auth__users u ON u.id=s.employee " +
        active +
        currentSession +
        " AND s.refresh_hash=? AND s.refresh_expires>?) RETURNING expires",
    )
    .bind(
      s.accessHash,
      s.refreshHash,
      extendUntil,
      s.expiry,
      extendUntil,
      await digest(refreshToken),
      s.start,
    )
    .first();
  if (!updated) throw new AuthError();
  s.payload.expires_at = Math.floor(updated.expires / 1000);
  return s.payload;
}
export async function logout(db, bearer) {
  if (valid(bearer))
    await db
      .prepare("DELETE FROM cf_sessions WHERE token_hash=?")
      .bind(await digest(bearer))
      .run();
  return true;
}
export async function expire(db) {
  const now = Date.now();
  return db.batch([
    db.prepare("DELETE FROM cf_sessions WHERE refresh_expires<=?").bind(now),
    db.prepare("DELETE FROM cf_login_limits WHERE window<?").bind(now),
  ]);
}
