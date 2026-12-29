import { actor, AuthError } from "./auth.mjs";
import { bankReaders, branchPolicy } from "./access.mjs";
import { sha256 } from "./data.mjs";
import BankTerms from "../../bank-terms.js";

const transferSql = `
 SELECT t.company_id, t.branch_id, t.revision_id, COALESCE(d.id,t.unit_id) AS id,
        COALESCE(d.object_key,s.object_key) AS object_key, COALESCE(d.sha256,s.sha256) AS sha256,
        COALESCE(d.byte_size,s.byte_size) AS byte_size, 'signed_pdf' AS purpose,
        CASE WHEN d.id IS NULL THEN 'ownership_signed_pdf' ELSE 'documents' END AS entity
 FROM cf_transfer_files t
 LEFT JOIN app__documents d ON d.id=t.document_id AND d.company_id=t.company_id AND d.branch_id=t.branch_id
 LEFT JOIN contract_private__transfer_scans s ON s.version_id=t.scan_id
      AND s.company_id=t.company_id AND s.branch_id=t.branch_id
 WHERE t.company=? AND t.unit_id=? AND t.revision_id IS ?
`;
const documentSql = `
 SELECT d.company_id,d.branch_id,r.id AS revision_id,d.id,d.object_key,d.sha256,d.byte_size,
   d.purpose,'documents' AS entity
 FROM app__companies co JOIN app__contracts c ON c.company_id=co.id
 JOIN app__revisions r ON r.contract_id=c.id AND r.company_id=c.company_id AND r.branch_id=c.branch_id
 JOIN app__documents d ON d.company_id=c.company_id AND d.branch_id=c.branch_id
    AND d.revision_id=CASE WHEN ?='signed_pdf' AND NOT EXISTS(
       SELECT 1 FROM app__documents x WHERE x.revision_id=r.id AND x.purpose='signed_pdf')
      THEN coalesce((SELECT source_id FROM contract_private__restored_revisions WHERE revision_id=r.id),r.id)
      ELSE r.id END
 WHERE co.code=? AND c.client_key=? AND r.id=? AND r.state='finalized'
    AND c.archive_removed_at IS NULL AND d.purpose=?
 ORDER BY d.version DESC LIMIT 1
`;

// Resolve all object paths server-side. Neither a storage key nor a caller's
// claim to a branch, department or employee id can authorize a download.
async function resolve(db, user, p) {
  const scopes = await branchPolicy(db, user.id, p.company, p.action === "ownership_file" && p.readAs === "agent");
  if (!scopes.size) throw new AuthError(403);
  const transfer = p.action === "ownership_file";
  if (transfer) {
    if (typeof p.id !== "string" || !p.id) throw new AuthError(403);
  } else if (
    p.action !== "file" ||
    !["signed_pdf", "generated_pdf"].includes(p.purpose) ||
    !p.record ||
    !p.revision
  )
    throw new AuthError(403);
  const file = (kind) =>
    db
      .prepare(documentSql)
      .bind(kind, p.company, p.record, p.revision, kind)
      .first();
  let row = transfer
    ? await db
        .prepare(transferSql)
        .bind(p.company, p.id, p.revision ?? null)
        .first()
    : await file(p.purpose);
  if (
    !transfer &&
    !row &&
    p.purpose === "signed_pdf" &&
    p.fallbackGenerated === true
  )
    row = await file("generated_pdf");
  let grant = scopes.get(row?.branch_id);
  if (!transfer && row && !grant) {
    const bank = (await bankReaders(db,scopes)).get(row.branch_id);
    if (bank?.bankOnly && await db.prepare(
      `SELECT 1 FROM app__contracts WHERE client_key=? AND company_id=? AND branch_id=?
       AND kind='letter' AND letter_key=? AND voided_at IS NULL
       AND current_revision_id=? AND archive_removed_at IS NULL`
    ).bind(p.record,row.company_id,row.branch_id,String(BankTerms.id),row.revision_id).first()) grant=bank;
  }
  if (
    !row ||
    !grant ||
    grant.company !== row.company_id ||
    !(transfer ? grant.transfer : grant.archive || grant.bankOnly)
  )
    throw new AuthError(403);
  return row;
}

export async function download(env, bearer, p, charge) {
  const db = env.DB;
  const user = await actor(db, bearer);
  await charge?.(user.id);
  const row = await resolve(db, user, p);
  if (!row.object_key) return new Response(null, { status: 404 });
  const object = await env.ARCHIVE.get(row.object_key);
  if (!object || object.size !== row.byte_size || object.size > 20_000_000)
    throw Error("Storage metadata mismatch");
  const file = await object.arrayBuffer();
  if ((await sha256(file)) !== row.sha256)
    throw Error("Storage content mismatch");
  // The role or current revision can change while the PDF is being retrieved.
  const current = await resolve(db, await actor(db, bearer), p);
  if (
    current.id !== row.id ||
    current.object_key !== row.object_key ||
    current.sha256 !== row.sha256
  )
    throw new AuthError(403);
  await db
    .prepare(
      `INSERT INTO app__audit_events(company_id,branch_id,actor_id,action,entity_type,entity_id,occurred_at,detail)
 VALUES(?,?,?,'download',?,?,?,?)`,
    )
    .bind(
      row.company_id,
      row.branch_id,
      user.id,
      row.entity,
      row.id,
      new Date().toISOString(),
      "{}",
    )
    .run();
  return new Response(file, {
    headers: {
      "Content-Type": "application/pdf",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Contract-PDF-Purpose": row.purpose,
    },
  });
}
