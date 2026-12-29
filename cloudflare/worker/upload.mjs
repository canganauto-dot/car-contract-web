import { PDFDocument } from "pdf-lib";
import { actor, AuthError } from "./auth.mjs";
import { canIssue, branchPolicy } from "./access.mjs";
import { revisionData } from "./archive.mjs";
import { timestampUTC } from "./workspace.mjs";
import { Conflict } from "./management.mjs";
import { sha256 } from "./data.mjs";

const document = `SELECT r.id AS revision_id,r.company_id,r.branch_id,r.custom_fields,r.issued_form_id,
  d.object_key,d.sha256,d.byte_size
 FROM app__contracts c JOIN app__revisions r ON r.id=c.current_revision_id AND r.contract_id=c.id
    AND r.company_id=c.company_id AND r.branch_id=c.branch_id AND r.state='finalized'
 LEFT JOIN app__documents d ON d.company_id=r.company_id AND d.branch_id=r.branch_id AND d.purpose='signed_pdf'
   AND d.revision_id=CASE WHEN NOT EXISTS(
      SELECT 1 FROM app__documents x WHERE x.revision_id=r.id AND x.purpose='signed_pdf')
     THEN coalesce((SELECT source_id FROM contract_private__restored_revisions WHERE revision_id=r.id),r.id)
     ELSE r.id END
 WHERE c.client_key=? AND r.id=? AND c.archive_removed_at IS NULL AND c.voided_at IS NULL
 ORDER BY d.version DESC LIMIT 1`;
const scan = `SELECT t.unit_id,t.revision_id,t.company_id,t.branch_id,s.object_key,s.sha256,s.byte_size
 FROM cf_transfer_files t LEFT JOIN contract_private__transfer_scans s ON s.version_id=t.scan_id
   AND s.company_id=t.company_id AND s.branch_id=t.branch_id
 WHERE t.company=? AND t.unit_id=? AND t.revision_id IS ? AND t.standalone=0`;

async function target(db, bearer, p, charge) {
  const user = await actor(db, bearer);
  await charge?.(user.id);
  const row = await (
    p.transfer
      ? db.prepare(scan).bind(p.company, p.transfer, p.revision || null)
      : db.prepare(document).bind(p.record, p.revision)
  ).first();
  const scope = (await branchPolicy(db, user.id, p.company)).get(
    row?.branch_id,
  );
  if (!scope?.contracts || !scope.archive || scope.company !== row.company_id)
    throw new AuthError(403);
  const data = p.transfer
    ? { standaloneBook: "0" }
    : await revisionData(db, row);
  if (!(await canIssue(db, scope, data))) throw new AuthError(403);
  return {
    ...row,
    user: user.id,
    target: JSON.stringify([
      row.company_id,
      row.branch_id,
      row.revision_id,
      row.unit_id ?? null,
      ...(p.append === "1" ? ["append"] : []),
    ]),
  };
}

async function completed(db, row, request, digest) {
  const prior = await db
    .prepare(
      "SELECT digest,target FROM cf_upload_receipts WHERE actor=? AND request=?",
    )
    .bind(row.user, request)
    .first();
  if (prior && (prior.digest !== digest || prior.target !== row.target))
    throw new Conflict();
  return !!prior;
}

// The browser sends only new pages. Resolve the base from the authorized
// revision and leave it untouched if the read, merge or final claim fails.
async function appendBase(db, row) {
  if (row.object_key || row.unit_id) return row;
  // Some standalone letters had a scan under the transfer unit before the
  // archive started storing them under the document revision.
  const legacy = await db.prepare(`SELECT s.object_key,s.byte_size,s.sha256
    FROM cf_transfer_files t JOIN contract_private__transfer_scans s
      ON s.version_id=t.scan_id AND s.company_id=t.company_id AND s.branch_id=t.branch_id
    WHERE t.standalone=1 AND t.document_id IS NULL AND t.revision_id=?
      AND t.company_id=? AND t.branch_id=? LIMIT 1`)
    .bind(row.revision_id,row.company_id,row.branch_id).first();
  if (!legacy) throw new Conflict();
  return legacy;
}

async function appendPages(bucket, row, extra) {
  if (!row.object_key || !row.sha256) throw new Conflict();
  const object = await bucket.get(row.object_key);
  if (!object || object.size !== row.byte_size) throw new Conflict();
  if (object.size > 15000000) throw new AuthError(413);
  const original = await object.arrayBuffer();
  if ((await sha256(original)) !== row.sha256) throw new Conflict();
  const pdf = await PDFDocument.load(original, {
    updateMetadata: false, throwOnInvalidObject: true,
  });
  if (!pdf.getPageCount()) throw new Conflict();
  const count = pdf.getPageCount() + extra.getPageCount();
  const added = await pdf.copyPages(extra, extra.getPageIndices());
  for (const page of added) pdf.addPage(page);
  if (pdf.getPageCount() !== count) throw new Conflict();
  const bytes = await pdf.save({ updateFieldAppearances: false });
  if (bytes.byteLength > 15000000) throw new AuthError(413);
  return { bytes: bytes.buffer, pages: count };
}

// Settlement in D1 is a single transaction after private object storage. No
// deletion of an uncommitted object here: a concurrent retry can still use it.
export async function upload(env, bearer, p, bytes, charge) {
  if (env.WRITE_MODE !== "enabled") throw new AuthError(403);
  if (
    p.purpose !== "signed_pdf" ||
    (p.append !== undefined && p.append !== "1") ||
    typeof p.request !== "string" ||
    !/^([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i.test(
      p.request,
    ) ||
    (!p.transfer && (!p.record || !p.revision)) ||
    !(bytes instanceof ArrayBuffer) ||
    bytes.byteLength > 15000000 ||
    new TextDecoder().decode(bytes.slice(0, 5)) !== "%PDF-"
  )
    throw new AuthError(400);
  const db = env.DB,
    first = await target(db, bearer, p, charge);
  // Receipts match the input even after the signed document has changed.
  const inputDigest = await sha256(bytes);
  if (await completed(db, first, p.request, inputDigest)) return true;
  let pages;
  try {
    const pdf = await PDFDocument.load(bytes, {
      updateMetadata: false,
      throwOnInvalidObject: true,
    });
    pages = pdf.getPageCount();
    if (!pages) throw new Error();
    if (p.append === "1")
      ({ bytes, pages } = await appendPages(env.ARCHIVE, await appendBase(db, first), pdf));
  } catch (error) {
    if (error instanceof AuthError || error instanceof Conflict) throw error;
    if (p.append === "1") {
      const failure = new AuthError(400);
      failure.message = "تعذّر دمج الصفحات. بقيت النسخة الأصلية محفوظة. تحقّق من ملفات PDF وأعد المحاولة.";
      throw failure;
    }
    throw new AuthError(400);
  }
  const digest = p.append === "1" ? await sha256(bytes) : inputDigest;
  const same = first.sha256 === digest && first.byte_size === bytes.byteLength;
  const requestHash = await sha256(
    new TextEncoder().encode(
      JSON.stringify([first.target, first.user, p.request, digest]),
    ),
  );
  const key = same
    ? first.object_key
    : "signed/" + requestHash.slice(0, 2) + "/" + requestHash + ".pdf";
  const stored = same
    ? null
    : await env.ARCHIVE.put(key, bytes, {
        onlyIf: new Headers({ "If-None-Match": "*" }),
        sha256: digest,
        httpMetadata: { contentType: "application/pdf" },
      });
  if (!stored) {
    const existing = await env.ARCHIVE.get(key);
    if (
      !existing ||
      existing.size !== bytes.byteLength ||
      (await sha256(await existing.arrayBuffer())) !== digest
    )
      throw new Conflict();
  } else if (stored.size !== bytes.byteLength) throw new Conflict();
  const row = await target(db, bearer, p);
  if (row.user !== first.user || row.target !== first.target)
    throw new AuthError(403);
  if (await completed(db, row, p.request, inputDigest)) return true;
  if (row.object_key !== first.object_key) throw new Conflict();
  const at = timestampUTC();
  // Recheck the revision, uploader session and last version inside the batch.
  const live = p.transfer ? scan : document;
  const args = p.transfer
    ? [p.company, p.transfer, p.revision || null]
    : [p.record, p.revision];
  const claim = db
    .prepare(
      `INSERT INTO cf_upload_receipts(actor,request,target,digest,object_key,published_at)
   SELECT ?,?,?,?,?,? FROM (${live}) AS current JOIN cf_sessions ss ON ss.employee=?
   WHERE current.company_id=? AND current.branch_id=? AND current.object_key IS ?
     AND ss.token_hash=? AND ss.expires>? AND ss.refresh_expires>?
   ON CONFLICT(actor,request) DO NOTHING RETURNING request`,
    )
    .bind(
      row.user,
      p.request,
      row.target,
      inputDigest,
      key,
      at,
      ...args,
      row.user,
      row.company_id,
      row.branch_id,
      row.object_key,
      await sha256(new TextEncoder().encode(bearer)),
      Date.now(),
      Date.now(),
    );
  const tasks = [claim];
  if (!same) {
    const uid = crypto.randomUUID();
    tasks.push(
      p.transfer
        ? db
            .prepare(
              `INSERT INTO contract_private__transfer_scans
    (company_id,branch_id,unit_id,revision_id,request_id,actor_id,sha256,byte_size,object_key,created_at)
    SELECT ?,?,?,?,?,?,?,?,?,? WHERE changes()=1`,
            )
            .bind(
              row.company_id,
              row.branch_id,
              row.unit_id,
              row.revision_id,
              p.request,
              row.user,
              digest,
              bytes.byteLength,
              key,
              at,
            )
        : db
            .prepare(
              `INSERT INTO app__documents
    (id,company_id,branch_id,revision_id,purpose,version,object_key,sha256,byte_size,mime_type,page_count,created_by,created_at)
    SELECT ?,?,?,?,'signed_pdf',(SELECT coalesce(max(version),0)+1 FROM app__documents WHERE revision_id=? AND purpose='signed_pdf'),
      ?,?,?,'application/pdf',?,?,? WHERE changes()=1`,
            )
            .bind(
              uid,
              row.company_id,
              row.branch_id,
              row.revision_id,
              row.revision_id,
              key,
              digest,
              bytes.byteLength,
              pages,
              row.user,
              at,
            ),
    );
    tasks.push(
      db
        .prepare(
          `INSERT INTO app__audit_events(company_id,branch_id,actor_id,action,entity_type,entity_id,request_id,occurred_at,detail)
    SELECT ?,?,?,'upload',?,?,?,?,'{}' WHERE changes()=1`,
        )
        .bind(
          row.company_id,
          row.branch_id,
          row.user,
          p.transfer ? "ownership_signed_pdf" : "documents",
          p.transfer ? row.unit_id : uid,
          p.request,
          at,
        ),
    );
    if (row.object_key) {
      // A restored document can inherit a scan from a different revision.
      // Only retire files physically owned by this exact revision and unit.
      const previous = p.transfer
        ? "SELECT object_key FROM contract_private__transfer_scans WHERE object_key=? AND company_id=? AND branch_id=? AND revision_id IS ? AND unit_id=?"
        : "SELECT object_key FROM app__documents WHERE object_key=? AND company_id=? AND branch_id=? AND revision_id=? AND purpose='signed_pdf'";
      tasks.push(db.prepare(`INSERT OR IGNORE INTO cf_replaced_scans(object_key) ${previous} AND changes()=1`)
        .bind(row.object_key,row.company_id,row.branch_id,row.revision_id,...(p.transfer ? [row.unit_id] : [])));
    }
  }
  const [receipt] = await db.batch(tasks);
  if (!receipt.results.length && !(await completed(db, row, p.request, inputDigest)))
    throw new Conflict();
  return true;
}
