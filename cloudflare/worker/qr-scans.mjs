import { AuthError } from "./auth.mjs";
import { Conflict } from "./management.mjs";

// A removed, never-issued draft must not validate. Deleting a correction
// draft must keep the printed original valid. Old standalone codes can lack a reservation.
export const activeQR = `q.archive_removed_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM app__contracts doc WHERE doc.client_key=q.record_key
    AND (doc.archive_removed_at IS NOT NULL OR doc.voided_at IS NOT NULL))
  AND NOT EXISTS (SELECT 1 FROM contract_private__workspace_records w
    JOIN contract_private__reservations a USING(client_key)
    WHERE w.client_key=q.record_key AND a.issued=0 AND w.draft_removed_at IS NOT NULL AND w.draft IS NULL)`;

// One id per camera/image capture. Older clients don't supply an id.
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export function scanRequest(value) {
  if (value === undefined) return crypto.randomUUID();
  if (typeof value !== "string" || !uuid.test(value)) throw new AuthError(400);
  return value.toLowerCase();
}

// Always derive the reader and the displayed name on the server. A retry is
// a single conditional insert, even when two requests arrive concurrently.
export async function recordScan(db, actor, request, code) {
  const created = await db
    .prepare(
      `
    INSERT INTO app__audit_events
      (company_id,branch_id,actor_id,action,entity_type,entity_id,request_id,occurred_at,detail)
    SELECT co.id,q.branch_id,e.id,'qr_read','document_qr',q.id,?,?,
      json_object('actor',e.display_name,'approved',q.approved,'qrRevision',q.revision,
                  'revision',c.current_revision_id,'sheet',q.sheet_key)
    FROM public__ownership_qr q
    JOIN app__companies co ON co.code=q.company AND co.active=1
    JOIN app__employees e ON e.id=? AND e.active=1
    JOIN app__company_memberships m ON m.employee_id=e.id AND m.company_id=co.id AND m.active=1
    LEFT JOIN app__contracts c ON c.company_id=co.id AND c.branch_id=q.branch_id AND c.client_key=q.record_key
    WHERE q.id=? AND q.revision=? AND co.id=? AND q.branch_id IS ?
      AND c.current_revision_id IS ? AND q.app_only IS ?
      AND ${activeQR}
      AND NOT EXISTS (
        SELECT 1 FROM app__audit_events a WHERE a.action='qr_read' AND a.entity_type='document_qr'
          AND a.entity_id=q.id AND a.actor_id=e.id AND a.request_id=?
      ) RETURNING id`,
    )
    .bind(
      request,
      new Date().toISOString(),
      actor,
      code.id,
      code.revision,
      code.company_id,
      code.branch_id,
      code.current_revision_id,
      code.app_only,
      request,
    )
    .first();
  if (created) return;
  // An already recorded attempt is harmless. If the document changed during
  // verification, don't return an outdated verdict as a successful read.
  const duplicate = await db
    .prepare(
      `
    SELECT 1 FROM app__audit_events
    WHERE action='qr_read' AND entity_type='document_qr'
      AND entity_id=? AND actor_id=? AND request_id=? AND company_id=? AND branch_id IS ?
    LIMIT 1`,
    )
    .bind(code.id, actor, request, code.company_id, code.branch_id)
    .first();
  if (!duplicate) throw new Conflict();
}

// The caller already checked archive access. Match the original company,
// branch and record as well as the printed codes, never a client-supplied ID.
export function scanTarget(row, data, pages) {
  const transfer = pages !== undefined;
  if (transfer && row.paper_only) return null;
  const codes = new Set();
  if (transfer) codes.add(row.id);
  for (const [page, ref] of Object.entries(data.verificationCodes || {})) {
    if (transfer && (!row.standalone || !pages.includes(Number(page))))
      continue;
    if (ref?.id) codes.add(ref.id);
  }
  return {
    company: row.company_id,
    branch: row.branch_id,
    record: row.record,
    transfer,
    // The register has already validated the issued ID against the page,
    // revision, record and branch, including legacy unflagged transfers.
    printed: transfer ? row.id : undefined,
    codes: [...codes],
    // Older two-page letters only stored the primary id.
    pages:
      transfer && row.standalone
        ? pages.filter((page) => !data.verificationCodes?.[page]?.id)
        : [],
  };
}

const matches = `
  WITH codes AS (
    SELECT t.key AS idx,q.id,t.value->>'$.company' AS company,q.branch_id AS branch
    FROM json_each(?) t JOIN public__ownership_qr q
      ON q.branch_id=t.value->>'$.branch' AND q.record_key IS t.value->>'$.record'
    JOIN app__companies co ON co.code=q.company AND co.id=t.value->>'$.company'
    WHERE q.archive_removed_at IS NULL
      AND (NOT (t.value->>'$.transfer') OR q.ownership_letter=1 OR q.id=t.value->>'$.printed')
      AND (
        q.id IN (SELECT value FROM json_each(t.value,'$.codes'))
        OR (NOT (t.value->>'$.transfer') AND json_array_length(t.value,'$.codes')=0)
        OR EXISTS (SELECT 1 FROM json_each(t.value,'$.pages') p
          WHERE (q.sheet_key IS NULL AND p.value=0)
             OR (instr(q.sheet_key,'/')>0 AND
                 instr(substr(q.sheet_key,instr(q.sheet_key,'/')+1)||'/', p.value||'/')=1))
      )
  )`;
const event = `a.action='qr_read' AND a.entity_type='document_qr'
  AND a.entity_id=q.id AND a.company_id=q.company AND a.branch_id=q.branch`;
const columns = `a.occurred_at AS at, a.detail->>'$.actor' AS actor,
  a.detail->>'$.approved' AS approved`;
const summary = (row) => ({
  actor: row.actor,
  at: row.at,
  approved: !!row.approved,
});

// One batched query for the visible page. The correlated lookup stops at
// the most recent read of each code, including secondary sheets.
export async function attachLastScans(db, items) {
  if (!items.length) return;
  const { results } = await db
    .prepare(
      matches +
        `
    SELECT q.idx,${columns} FROM codes q JOIN app__audit_events a
      ON a.id=(SELECT a.id FROM app__audit_events a WHERE ${event} ORDER BY a.id DESC LIMIT 1)
    ORDER BY a.id DESC`,
    )
    .bind(JSON.stringify(items.map((item) => item.target)))
    .all();
  for (const row of results) items[row.idx].result.last_scan ??= summary(row);
}

// The dashboard only needs existence. Reuse the archive's identity rules
// and batch bounded parameter lists in a single D1 round trip.
export async function markScanned(db, items) {
  if (!items.length) return;
  const sql = matches + `
    SELECT DISTINCT q.idx FROM codes q
    WHERE EXISTS (SELECT 1 FROM app__audit_events a WHERE ${event})`;
  const queries = [], size = 100;
  for (let i=0; i<items.length; i+=size) {
    const targets = items.slice(i,i+size).map(item=>item.target);
    queries.push(db.prepare(sql).bind(JSON.stringify(targets)));
  }
  const pages = await db.batch(queries);
  pages.forEach(({results},page)=>{
    for (const {idx} of results) items[page*size+idx].result.scanned = true;
  });
}

export async function scanHistory(db, target, before) {
  if (
    before != null &&
    (typeof before !== "string" || !/^[1-9]\d{0,18}$/.test(before))
  )
    throw new AuthError(400);
  if (!target) return { rows: [], more: false, before: null };
  const { results } = await db
    .prepare(
      matches +
        `
    SELECT CAST(a.id AS TEXT) AS cursor,${columns} FROM codes q
      JOIN app__audit_events a ON ${event}
    WHERE a.id < coalesce(CAST(? AS INTEGER),9223372036854775807)
    ORDER BY a.id DESC LIMIT 26`,
    )
    .bind(JSON.stringify([target]), before ?? null)
    .all();
  const more = results.length > 25;
  return {
    rows: results.slice(0, 25).map(summary),
    more,
    before: more ? results[24].cursor : null,
  };
}
