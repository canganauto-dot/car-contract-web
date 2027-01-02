import { checkRepeat } from "./repeat.mjs";
import { canWriteBrand, branchPolicy, canIssue } from "./access.mjs";
import { AuthError } from "./auth.mjs";
export class NumberError extends Error {
  constructor(status = 409) {
    super(
      status === 400
        ? "راجع صيغة العدد."
        : "تغيّر العدد أو حالة المستند. حدّث البيانات.",
    );
    this.status = status;
  }
}
export const yearAt = (date) =>
  Number(
    new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Baghdad",
      year: "numeric",
    }).format(date),
  );

function manual(label, offline) {
  if (
    typeof label !== "string" ||
    label.length > 54 ||
    /[\x00-\x1f\x7f/\\]/.test(label) ||
    label.endsWith("-F") !== !!offline
  )
    throw new NumberError(400);
  const n = Number(label.replace(/-F$/, "").match(/(?:^|-)([0-9]{1,9})$/)?.[1]);
  if (!n) throw new NumberError(400);
  return n;
}
function format(prefix, n, offline) {
  if (
    typeof prefix !== "string" ||
    prefix.length > 40 ||
    /[\x00-\x1f\x7f/\\]/.test(prefix) ||
    !Number.isSafeInteger(n) ||
    n < 1 ||
    n > 999999999
  )
    throw new NumberError(400);
  return (prefix ? prefix + "-" : "") + n + (offline ? "-F" : "");
}
const result = (r) => ({ number: r.label, numberYear: r.number_year });

const existing = `
 SELECT r.*, c.archive_removed_at,
        w.draft_removed_at IS NOT NULL AND c.current_revision_id IS NULL AS deleted,
        EXISTS(SELECT 1 FROM contract_private__repeat_contracts rep WHERE rep.client_key=r.client_key) AS repeated
 FROM contract_private__reservations r
 LEFT JOIN app__contracts c ON c.client_key=r.client_key
 LEFT JOIN contract_private__workspace_records w ON w.client_key=r.client_key
 WHERE r.client_key=?`;
// Labels have at most nine numeric digits. The low nine digits of a reservation
// identify the number to skip. Higher digits distinguish explicit manual repeats
// under the existing unique branch/year/ordinal constraint. Never print the slot.
export const numberRange = 1_000_000_000;
const available = `
 WITH used AS MATERIALIZED (
  SELECT ordinal % ${numberRange} AS ordinal FROM contract_private__reservations WHERE branch_name=? AND offline=? AND number_year=? AND ordinal>0
 ), start AS (
  SELECT coalesce((SELECT following FROM contract_private__branch_serials WHERE branch_name=? AND offline=? AND number_year=?),1) AS n
 ), possible AS (
  SELECT n FROM start UNION ALL SELECT ordinal+1 FROM used WHERE ordinal>=(SELECT n FROM start)
 ) SELECT min(n) AS candidate FROM possible WHERE NOT EXISTS(SELECT 1 FROM used WHERE ordinal=n)`;

// Re-read ownership on conflict. SQLite's unique key arbitrates simultaneous reservations.
export async function reserve(db, actor, p) {
  if (
    typeof p.record !== "string" ||
    !p.record ||
    p.record.length > 100 ||
    !["draft", "claim", "edit", "verify", "print_number"].includes(p.mode)
  )
    throw new NumberError(400);
  const offline = p.offline === true ? 1 : 0;
  const mode = p.mode;
  if (offline && mode === "draft") throw new NumberError(400);
  const wanted = p.label ?? "";
  const expected = p.expected ?? "";
  const manualEdit = !!wanted && (mode === "edit" ||
    (mode === "print_number" && p.editRequested === true));
  let automatic = !wanted;
  for (let attempt = 0; attempt < 6; attempt++) {
    const scope = [...(await branchPolicy(db, actor, p.company)).values()].find(
      (b) => b.name === p.branch,
    );
    if (
      !scope?.writing ||
      !scope.contracts ||
      (!scope.admin && scope.allowed != null && !p.document) ||
      !canWriteBrand(scope, p.document) ||
      (p.document && !(await canIssue(db, scope, p.document)))
    )
      throw new AuthError(403);
    const row = await db.prepare(existing).bind(p.record).first();
    if (row) {
      if (
        row.company_id !== scope.company ||
        row.branch_id !== scope.branch ||
        row.offline !== offline ||
        (!row.issued && row.assigned_by !== actor)
      )
        throw new AuthError(403);
      if (row.archive_removed_at || row.deleted) throw new NumberError();
      if (
        row.issued &&
        (mode === "print_number" || mode === "verify") &&
        !(scope.archive && (scope.manager || scope.department === "contracts"))
      )
        throw new AuthError(403);
      // A repeat sale must pass a separate approval transaction before printing.
      if (
        row.repeated &&
        ["print_number", "verify"].includes(mode) &&
        (!p.deal || typeof p.deal !== "object")
      )
        throw new NumberError();
      if (row.repeated && ["print_number", "verify"].includes(mode))
        await checkRepeat(
          db,
          { ...scope, brand: p.company },
          actor,
          { client_key: p.record },
          p.deal,
        );
      if (mode === "draft" || (row.label && (mode === "claim" || wanted === row.label)) ||
          (mode === "verify" && wanted === row.label)) return result(row);
      if (
        mode === "print_number" &&
        row.label && (!p.editRequested || row.issued || row.label !== expected)
      )
        return result(row);
      if (mode === "verify" || row.issued || row.label !== expected)
        throw new NumberError();
    } else if (mode === "verify") throw new NumberError();
    if (mode === "draft") {
      await draftTicket(db, actor, scope, p.record).run();
      // Resolve the winner through the same ownership checks on a retry.
      continue;
    }
    const year = row?.label ? row.number_year : yearAt(new Date());
    let ordinal = automatic
      ? (
          await db
            .prepare(available)
            .bind(scope.name, offline, year, scope.name, offline, year)
            .first()
        ).candidate
      : manual(wanted, offline);
    if (manualEdit && attempt > 0) {
      // Retry only after a collision. The unique index arbitrates racing edits,
      // even when several staff choose the same number at the same time.
      const { last } = await db.prepare(
        `SELECT max(ordinal) AS last FROM contract_private__reservations
         WHERE branch_name=? AND offline=? AND number_year=? AND ordinal>0 AND ordinal % ${numberRange}=?`,
      ).bind(scope.name,offline,year,ordinal).first();
      if (last != null) ordinal = last + numberRange;
      if (!Number.isSafeInteger(ordinal)) throw new NumberError();
    }
    const label = automatic ? format(p.prefix ?? "", ordinal, offline) : wanted;
    const update = row
      ? db
          .prepare(
            "UPDATE OR IGNORE contract_private__reservations SET ordinal=?,label=?,number_year=? WHERE client_key=? AND company_id=? AND branch_id=? AND assigned_by=? AND number_year=? AND offline=? AND issued=0 AND label=? RETURNING label,number_year",
          )
          .bind(
            ordinal,
            label,
            year,
            p.record,
            scope.company,
            scope.branch,
            actor,
            row.number_year,
            offline,
            row.label,
          )
      : db
          .prepare(
            "INSERT OR IGNORE INTO contract_private__reservations(client_key,company_id,branch_id,assigned_by,branch_name,ordinal,offline,label,issued,number_year) VALUES(?,?,?,?,?,?,?,?,0,?) RETURNING label,number_year",
          )
          .bind(
            p.record,
            scope.company,
            scope.branch,
            actor,
            scope.name,
            ordinal,
            offline,
            label,
            year,
          );
    const batch = [update];
    if (automatic)
      batch.push(
        db
          .prepare(
            "INSERT INTO contract_private__branch_serials(branch_name,offline,number_year,following) SELECT ?,?,?,? WHERE changes()=1 ON CONFLICT(branch_name,offline,number_year) DO UPDATE SET following=max(following,excluded.following)",
          )
          .bind(scope.name, offline, year, ordinal + 1),
      );
    const [written] = await db.batch(batch);
    if (written.results[0]) return result(written.results[0]);
    if (manualEdit) continue;
    if (mode === "print_number") automatic = true;
    else if (!automatic) throw new NumberError();
  }
  throw new NumberError();
}

// Drafts use the same ownership record as issued documents. Negative slots
// are internal and never take a place in the branch's printed sequence.
function draftTicket(db,id,scope,record,year=yearAt(new Date()),ignore=true) {
  if (!scope?.contracts || !scope.writing) throw new AuthError(403);
  return db.prepare(
    `INSERT ${ignore ? "OR IGNORE " : ""}INTO contract_private__reservations
      (client_key,company_id,branch_id,assigned_by,branch_name,ordinal,offline,label,issued,number_year)
      SELECT ?,?,?,?,?,coalesce(min(ordinal),0)-1,0,'',0,?
      FROM contract_private__reservations WHERE branch_name=? AND offline=0 AND number_year=? AND ordinal<0`,
  ).bind(record,scope.company,scope.branch,id,scope.name,year,scope.name,year);
}
export function planDraft(db, id, scope, record) {
  const year=yearAt(new Date());
  return {
    number:"",
    numberYear: year,
    statements: [draftTicket(db,id,scope,record,year,false)],
  };
}
