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
async function limited(request, limit) {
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
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== "/api/contract-access")
      return env.ASSETS.fetch(request);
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
    const bearer =
      request.headers.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1] ?? "";
    const address = request.headers.get("CF-Connecting-IP");
    if (!address) return bad();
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
              ].includes(k),
          )
        )
          return bad();
        return await env.BAKHEET.signedPDF(
          data,
          bearer,
          await limited(request, 15000000),
        );
      }
      if (type !== "application/json")
        return failure(415, "نوع الطلب غير مدعوم.");
      const raw = await limited(request, bearer ? 16000000 : 16384);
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
      return await env.BAKHEET.requestOperation(input, bearer, address);
    } catch (e) {
      if (e instanceof RangeError)
        return failure(413, "حجم الطلب أكبر من المسموح.");
      if (e instanceof SyntaxError) return bad();
      return failure(503, "تعذّر الاتصال بالخدمة. أعد المحاولة.");
    }
  },
};
