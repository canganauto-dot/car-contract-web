// Pages advanced mode. Only /api/contract-access invokes this Worker.
// Production and rehearsal must bind to distinct private services.
const noStore = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};
const failure = (status, message) =>
  Response.json({ error: message }, { status, headers: noStore });
const bad = () => failure(400, "راجع بيانات الطلب.");
const maintenance = () =>
  failure(503, "يجري تحديث الخدمة. احتفظ بالمسودة وأعد المحاولة بعد قليل.");
const publicActions = new Set([
  "request_access",
  "qr_verify",
  "login",
  "refresh",
  "rotate_password",
  "push_key",
]);
// A tab remembers only a public session selector. The two credentials stay
// together in a host-only HttpOnly cookie. Different tabs can use different accounts.
const selector = /^cookie\.([a-f0-9]{32})$/;
const keyFormat = /^[a-f0-9]{64}$/;
const cookieName = (id) => "__Host-bakheet-" + id;
function readSession(request, id) {
  const prefix = cookieName(id) + "=";
  const entry = (request.headers.get("cookie") || "")
    .split(/;\s*/)
    .find((c) => c.startsWith(prefix));
  const [access, refresh, remember] =
    entry?.slice(prefix.length).split(".") || [];
  if (!keyFormat.test(access) || !keyFormat.test(refresh)) return null;
  return { access, refresh, remember: remember === "1" };
}
function setSession(id, value, lifetime) {
  return (
    cookieName(id) +
    "=" +
    value +
    "; Path=/; HttpOnly; Secure; SameSite=Strict" +
    (lifetime === null ? "" : "; Max-Age=" + lifetime)
  );
}
async function signIn(response, id, remember) {
  if (!response.ok) return response;
  const result = await response.json();
  if (result.passwordChangeRequired)
    return Response.json(
      { passwordChangeRequired: true },
      { headers: noStore },
    );
  const { access_token, refresh_token, expires_at, account } = result;
  if (
    !keyFormat.test(access_token) ||
    !keyFormat.test(refresh_token) ||
    !account
  )
    return maintenance();
  id ??= crypto.randomUUID().replaceAll("-", "");
  const cookie = setSession(
    id,
    [access_token, refresh_token, +remember].join("."),
    remember ? 1209600 : null,
  );
  return Response.json(
    { sessionKey: "cookie." + id, expires_at, account },
    { headers: { ...noStore, "Set-Cookie": cookie } },
  );
}
async function recover(secret, rotation) {
  const data = new TextEncoder().encode(
    "bakheet-refresh-v1:" + secret + ":" + rotation,
  );
  return Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", data)),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");
}
class VolumeLimit extends Error {}
function pause() {
  return Response.json({code:"rate_limit", retryAfter:10, error:"طلبات كثيرة. أعد المحاولة بعد ١٠ ثوانٍ."},
    {status:429,headers:{...noStore,"Retry-After":"10"}});
}
async function limited(request, limit, slot) {
  if (Number(request.headers.get("content-length")) > limit)
    throw new RangeError();
  const reader = request.body?.getReader();
  if (!reader) throw new SyntaxError();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      throw new RangeError();
    }
    // Count actual streamed bytes rather than relying on Content-Length.
    slot.bytes += value.byteLength;
    if (slot.bytes > 64000000) {
      await reader.cancel();
      throw new VolumeLimit();
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let pos = 0;
  for (const part of chunks) {
    out.set(part, pos);
    pos += part.byteLength;
  }
  return out.buffer;
}
// Cheap, bounded per-isolate burst guard, including invalid requests. The
// private service enforces the shared limits independently of this cache.
const bursts = new Map();
function bucket(address) {
  const now = Date.now();
  let slot = bursts.get(address);
  if (!slot || now >= slot.until) {
    if (bursts.size >= 4096) bursts.delete(bursts.keys().next().value);
    slot = {until: now + 10000, count: 0, bytes: 0};
    bursts.set(address, slot);
  }
  return slot;
}
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== "/api/contract-access")
      return env.ASSETS.fetch(request);
    const address = request.headers.get("CF-Connecting-IP");
    if (!address || address.length > 128) return bad();
    const slot = bucket(address);
    if (++slot.count > 360 || slot.bytes > 64000000) return pause();
    if (request.method !== "POST") return failure(405, "عملية غير متاحة.");
    const origin = request.headers.get("origin");
    if (
      url.protocol !== "https:" ||
      (origin && origin !== url.origin) ||
      request.headers.get("sec-fetch-site") === "cross-site"
    )
      return failure(403, "مصدر الطلب غير مسموح.");
    if (!env.BAKHEET || env.MAINTENANCE === "1") return maintenance();
    const type = request.headers
      .get("Content-Type")
      ?.split(";")[0]
      .trim()
      .toLowerCase();
    const ticket =
      request.headers.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1] ?? "";
    const ref = selector.exec(ticket)?.[1];
    const session = ref ? readSession(request, ref) : null;
    if (ref && !session) return failure(401, "انتهت جلسة الدخول.");
    if (ref && origin !== url.origin)
      return failure(403, "مصدر الطلب غير مسموح.");
    const bearer = session?.access ?? ticket;
    try {
      if (type === "application/pdf") {
        if (!bearer) return failure(401, "سجّل الدخول.");
        const data = Object.fromEntries(url.searchParams);
        if (
          Object.keys(data).some(
            (k) =>
              ![
                "company",
                "record",
                "revision",
                "purpose",
                "request",
                "transfer",
                "append",
              ].includes(k),
          )
        )
          return bad();
        if (!keyFormat.test(bearer)) return failure(401, "سجّل الدخول.");
        return await env.BAKHEET.signedPDF(
          data,
          bearer,
          await limited(request, 15000000, slot),
          address,
        );
      }
      if (type !== "application/json")
        return failure(415, "نوع الطلب غير مدعوم.");
      const raw = await limited(request, keyFormat.test(bearer) ? 16000000 : 16384, slot);
      const input = JSON.parse(new TextDecoder().decode(raw));
      if (
        !input ||
        typeof input.action !== "string" ||
        input.action.length > 60 ||
        Array.isArray(input)
      )
        return bad();
      if (["bootstrap", "push_retry"].includes(input.action))
        return failure(404, "عملية غير متاحة.");
      if (!bearer && !publicActions.has(input.action))
        return failure(401, "سجّل الدخول.");
      delete input.actor;
      delete input.bearer;
      const invoke = () => env.BAKHEET.requestOperation(input, bearer, address);
      if (input.action === "login" || input.action === "refresh") {
        if (origin !== url.origin) return failure(403, "مصدر الطلب غير مسموح.");
        const renew = input.action === "refresh";
        // Only the original login choice can renew a remembered browser.
        // A request flag by itself must never extend a temporary session.
        input.rememberedDevice = Boolean(renew && session?.remember);
        if (renew && session) input.refresh_token = session.refresh;
        let reply = await invoke();
        // Retry only a lost renewal, using its per-attempt proof and the same
        // successor derivation as the private service. Never restore an old token.
        if (
          renew &&
          session &&
          reply.status === 401 &&
          input.recover === true &&
          keyFormat.test(input.rotation)
        ) {
          await reply.body?.cancel();
          input.refresh_token = await recover(session.refresh, input.rotation);
          delete input.rotation;
          reply = await invoke();
        }
        return signIn(
          reply,
          renew ? ref : undefined,
          renew && session ? session.remember : input.remember === true,
        );
      }
      const reply = await invoke();
      if ((input.action === "logout" || input.action === "account_apply") && ref && reply.ok) {
        const headers = new Headers(reply.headers);
        headers.append("Set-Cookie", setSession(ref, "", 0));
        return new Response(reply.body, { status: reply.status, headers });
      }
      return reply;
    } catch (e) {
      if (e instanceof VolumeLimit) return pause();
      if (e instanceof RangeError)
        return failure(413, "حجم الطلب أكبر من المسموح.");
      if (e instanceof SyntaxError) return bad();
      return failure(503, "تعذّر الاتصال بالخدمة. أعد المحاولة.");
    }
  },
};
