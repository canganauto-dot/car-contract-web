import { Conflict } from "./management.mjs";
import { AuthError } from "./auth.mjs";
import { sha256 } from "./data.mjs";
import { same } from "./workspace.mjs";
import { jsonObject } from "./data.mjs";
// Once an edition is superseded its documents follow the live design.
// Resolve by company, including when loading a retired document for editing.
export const documentLayout = `coalesce(r.print_layout_digest,(
  SELECT ed.digest FROM contract_private__print_editions ed
  WHERE ed.company_id=r.company_id ORDER BY ed.rowid DESC LIMIT 1))`;
export function asBlob(value) {
  if (value == null) return null;
  if (value instanceof ArrayBuffer) return value;
  return Uint8Array.from(value).buffer;
}
const encoder = new TextEncoder();
export const hashBytes = async (v) =>
  crypto.subtle.digest("SHA-256", encoder.encode(v));
export const hex = (value) =>
  Array.from(new Uint8Array(value), (x) =>
    x.toString(16).padStart(2, "0"),
  ).join("");
export async function packText(db, source, jobs) {
  const bytes = encoder.encode(source);
  if (bytes.length < 88000) return source;
  if (bytes.length > 16000000) throw new AuthError(413);
  const digest = await sha256(bytes);
  const stream = new Blob([bytes])
    .stream()
    .pipeThrough(new CompressionStream("gzip"));
  const compressed = await new Response(stream).arrayBuffer();
  if (compressed.byteLength > 4000000) throw new AuthError(413);
  const exists = await db
    .prepare("SELECT 1 FROM cf_payload WHERE digest=? LIMIT 1")
    .bind(digest)
    .first();
  if (!exists)
    for (let i = 0, part = 0; i < compressed.byteLength; i += 35000, part++) {
      jobs.push(
        db
          .prepare(
            "INSERT OR IGNORE INTO cf_payload(digest,part,content) VALUES(?,?,?)",
          )
          .bind(digest, part, compressed.slice(i, i + 35000)),
      );
    }
  return Uint8Array.from([
    255,
    66,
    75,
    49,
    84,
    ...digest.match(/../g).map((x) => parseInt(x, 16)),
  ]).buffer;
}
const baseKeys = ["fixed", "issuedOwnershipPages", "issuedBookPages"];
const metadata = [...baseKeys, "provinceAgents", "printSides"];
export async function pinLayout(db, g, p, previous, jobs) {
  let digest = null;
  if (!p.config || typeof p.config !== "object" || Array.isArray(p.config))
    throw new AuthError(400);
  let config = { ...p.config };
  const minimum = Object.fromEntries(
    Object.entries(config).filter(([k]) => baseKeys.includes(k)),
  );
  if (p.designVersion != null) {
    if (
      p.layoutFrom != null ||
      Object.keys(config).some((k) => !metadata.includes(k))
    )
      throw new AuthError(400);
    const edition = await db
      .prepare(
        "SELECT digest FROM contract_private__print_editions WHERE company_id=? AND version_key=?",
      )
      .bind(g.company, String(p.designVersion))
      .first();
    if (!edition) return null;
    digest = asBlob(edition.digest);
  } else if (p.layoutFrom != null) {
    const source = await db
      .prepare(
        `SELECT ${documentLayout} AS print_layout_digest FROM app__contracts c JOIN app__revisions r ON r.contract_id=c.id AND r.state='finalized'
    WHERE r.id=? AND c.company_id=? AND c.branch_id=? AND c.archive_removed_at IS NULL AND c.voided_at IS NULL`,
      )
      .bind(p.layoutFrom, g.company, g.branch)
      .first();
    if (!source?.print_layout_digest || !g.archive) return null;
    digest = asBlob(source.print_layout_digest);
    config = minimum;
  } else if (config.design && typeof config.design === "object") {
    // A legacy client must not reintroduce its cached layout after publication.
    const live = await db.prepare("SELECT digest FROM contract_private__print_editions WHERE company_id=? ORDER BY rowid DESC LIMIT 1")
      .bind(g.company).first();
    if (live) return {
      digest: asBlob(live.digest),
      config: Object.fromEntries(Object.entries(config).filter(([k]) => metadata.includes(k))),
    };
    const settings = JSON.stringify(
      Object.fromEntries(
        Object.entries(config).filter(([k]) => !baseKeys.includes(k)),
      ),
    );
    digest = await hashBytes(settings);
    const existing = await db
      .prepare(
        "SELECT 1 FROM contract_private__print_layouts WHERE company_id=? AND digest=?",
      )
      .bind(g.company, digest)
      .first();
    if (!existing)
      jobs.push(
        db
          .prepare(
            "INSERT OR IGNORE INTO contract_private__print_layouts(company_id,digest,settings) VALUES(?,?,?)",
          )
          .bind(g.company, digest, await packText(db, settings, jobs)),
      );
    config = minimum;
  } else if (previous?.print_layout_digest) {
    if (same(config, await jsonObject(db, previous.company_snapshot)))
      digest = asBlob(previous.print_layout_digest);
    else if (!Object.keys(config).length) throw new Conflict();
  }
  return { digest, config };
}
