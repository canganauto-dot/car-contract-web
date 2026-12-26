// Mirrors the browser's searchKey for display comparisons only.
export const searchKey = (s) => String(s??"").normalize("NFKC")
  .toLowerCase()
  .replace(/[أإآٱ]/g, "ا")
  .replace(/ة/g, "ه")
  .replace(/[٠-٩۰-۹]/g, (s) => String(s.charCodeAt(0) % 16))
  .replace(/[\s,،٬ـ\u064b-\u065f\u0670\u061c\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/g,"");

// Values above the D1 single-statement size are chunked on import. Only a
// binary marker can reference a payload. Strings in customer data stay strings.
const bytesOf = (x) =>
  x instanceof ArrayBuffer
    ? new Uint8Array(x)
    : Array.isArray(x) || x instanceof Uint8Array
      ? Uint8Array.from(x)
      : null;
const hex = (b) =>
  Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
export async function sha256(bytes) {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
}

export async function unpack(db, value) {
  const marker = bytesOf(value);
  if (
    !marker ||
    marker[0] !== 255 ||
    marker[1] !== 66 ||
    marker[2] !== 75 ||
    marker[3] !== 49
  )
    return value;
  if (marker.length !== 37 || ![66, 84].includes(marker[4]))
    throw Error("Invalid payload pointer");
  const id = hex(marker.subarray(5));
  const parts = await db
    .prepare(
      "SELECT part, content FROM cf_payload WHERE digest=? ORDER BY part",
    )
    .bind(id)
    .raw();
  if (!parts.length) throw Error("Missing payload");
  const chunks = parts.map(([n, data], i) => {
    if (n !== i || !bytesOf(data)) throw Error("Incomplete payload");
    return bytesOf(data);
  });
  const stream = new Blob(chunks)
    .stream()
    .pipeThrough(new DecompressionStream("gzip"));
  const raw = await new Response(stream).arrayBuffer();
  if ((await sha256(raw)) !== id) throw Error("Invalid payload digest");
  return marker[4] === 66
    ? raw
    : new TextDecoder("utf-8", { fatal: true }).decode(raw);
}

export async function jsonObject(db, value) {
  if (value == null) return {};
  const obj = JSON.parse(await unpack(db, value));
  if (!obj || Array.isArray(obj) || typeof obj !== "object")
    throw Error("Invalid object");
  return obj;
}
