import { AuthError } from "./auth.mjs";
import { Conflict } from "./management.mjs";
import { branchPolicy, canIssue } from "./access.mjs";
import { sha256, unpack, jsonObject } from "./data.mjs";
import { atomic, expect } from "./transaction.mjs";
import { timestampUTC, same } from "./workspace.mjs";
import { revisionData } from "./archive.mjs";
const invalid = () => {
  throw new AuthError(400);
};
const deny = () => {
  throw new AuthError(403);
};
const conflict = () => {
  throw new Conflict();
};
const stmt = (db, q, ...args) => db.prepare(q).bind(...args);
const getArray = async (db, value) =>
  value == null ? [] : JSON.parse(await unpack(db, value));
const text = JSON.stringify;
const digest = (s) => sha256(new TextEncoder().encode(s));
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function validateFields(list) {
  if (!Array.isArray(list) || list.length > 24) invalid();
  const keys = new Set();
  for (const v of list) {
    if (
      !v ||
      typeof v.key !== "string" ||
      !/^[A-Za-z][A-Za-z0-9_]{0,64}$/.test(v.key) ||
      keys.has(v.key) ||
      Object.keys(v).length !== 3 ||
      typeof v.value !== "string" ||
      v.value.length > 2000 ||
      typeof v.label !== "string" ||
      !v.label.trim() ||
      v.label.length > 80
    )
      invalid();
    keys.add(v.key);
  }
}
// Match the previous jsonb field-array serialization to preserve existing fingerprints.
function legacy(fields) {
  if (!fields) return "null";
  return (
    "[" +
    fields
      .map(
        (f) =>
          '{"key": ' +
          text(f.key) +
          ', "label": ' +
          text(f.label) +
          ', "value": ' +
          text(f.value) +
          "}",
      )
      .join(", ") +
    "]"
  );
}
function audit(db, g, id, action, code, detail) {
  return stmt(
    db,
    `INSERT INTO app__audit_events(company_id,branch_id,actor_id,action,entity_type,entity_id,occurred_at,detail) VALUES(?,?,?,?,'document_qr',?,?,?)`,
    g.company,
    g.branch,
    id,
    action,
    code,
    timestampUTC(),
    text(detail),
  );
}
const guard = (db, g, actor) =>
  expect(
    db,
    `EXISTS(SELECT 1 FROM app__employees e JOIN app__company_memberships m ON e.id=m.employee_id AND m.active
 JOIN app__branches b ON b.company_id=m.company_id AND b.id=? AND b.active JOIN app__companies co ON co.id=m.company_id AND co.active
 WHERE e.id=? AND e.active AND co.id=? AND (m.role='administrator' OR m.department IN ('contracts','management') AND EXISTS(SELECT 1 FROM app__branch_memberships a WHERE a.employee_id=e.id AND a.branch_id=b.id AND a.active)))`,
    g.branch,
    actor,
    g.company,
  );
const lookup = `SELECT q.*,l.fields letter FROM public__ownership_qr q LEFT JOIN contract_private__ownership_letter_content l ON l.id=q.id`;
export async function changeQR(db, id, p) {
  const q = await stmt(
    db,
    lookup + " WHERE q.id=? AND q.archive_removed_at IS NULL",
    p.id,
  ).first();
  if (!q || (p.company && p.company !== q.company)) deny();
  const g = (await branchPolicy(db, id, q.company)).get(q.branch_id);
  const book = /^book:(\d{1,16})\//.exec(q.sheet_key)?.[1] ?? "0";
  if (
    !g?.archive ||
    !(g.manager || g.department === "contracts") ||
    (q.ownership_letter && !(await canIssue(db, g, { standaloneBook: book })))
  )
    deny();
  if (q.revision !== p.revision) conflict();
  const jobs = [guard(db, g, id)];
  if (p.action === "ownership_correct") {
    if (!q.ownership_letter || !g.manager) deny();
    const details = await getArray(db, q.details),
      printed = await getArray(db, q.letter),
      before = [...details, ...printed];
    if (
      !p.values ||
      Array.isArray(p.values) ||
      typeof p.values !== "object" ||
      Object.entries(p.values).some(
        ([k, v]) =>
          typeof v !== "string" ||
          v.length > 2000 ||
          !before.some((f) => f.key === k),
      )
    )
      invalid();
    const patch = (f) =>
      Object.hasOwn(p.values, f.key) ? { ...f, value: p.values[f.key] } : f;
    jobs.push(
      stmt(
        db,
        "UPDATE public__ownership_qr SET details=?,revision=revision+1 WHERE id=? AND revision=? AND archive_removed_at IS NULL",
        text(details.map(patch)),
        q.id,
        q.revision,
      ),
      expect(db, "changes()=1"),
    );
    if (q.letter)
      jobs.push(
        stmt(
          db,
          "UPDATE contract_private__ownership_letter_content SET fields=? WHERE id=?",
          text(printed.map(patch)),
          q.id,
        ),
      );
    jobs.push(
      audit(db, g, id, p.action, q.id, {
        before,
        after: before.map(patch),
        revision: q.revision + 1,
      }),
    );
    await atomic(db, jobs);
    return { revision: q.revision + 1 };
  }
  if (typeof p.approved !== "boolean") invalid();
  let revision = q.revision;
  if (p.approved !== !!q.approved) {
    revision++;
    jobs.push(
      stmt(
        db,
        "UPDATE public__ownership_qr SET approved=?,revision=revision+1 WHERE id=? AND revision=? AND archive_removed_at IS NULL",
        +p.approved,
        q.id,
        q.revision,
      ),
      expect(db, "changes()=1"),
      audit(db, g, id, "qr_status", q.id, { approved: p.approved, revision }),
    );
    await atomic(db, jobs);
  }
  const answer = { id: q.id, revision, approved: p.approved };
  if (g.manager)
    Object.assign(answer, {
      hidden: await getArray(db, q.hidden_keys),
      fields: await getArray(db, q.details),
    });
  return answer;
}

export async function issueQR(db, id, p) {
  const g = [...(await branchPolicy(db, id, p.company)).values()].find(
    (v) => v.name === p.branch,
  );
  if (
    !g?.contracts ||
    !g.writing ||
    !(g.manager || g.department === "contracts")
  )
    deny();
  if (
    ![p.record, p.sheet].every(
      (s) => typeof s === "string" && s.length > 0 && s.length <= 180,
    ) ||
    (p.reserved !== undefined && !uuid.test(p.reserved))
  )
    invalid();
  validateFields(p.fields);
  if (p.letter !== undefined) validateFields(p.letter);
  const book = /^book:(\d{1,16})\//.exec(p.sheet)?.[1];
  const page = p.sheet.split("/")[1],
    ownership = p.ownership === true;
  if (book != null || page === "0" || ownership) {
    if (!(await canIssue(db, g, { standaloneBook: book ?? "0" }))) deny();
  }
  const doc = await stmt(
    db,
    `SELECT c.branch_id,c.company_id,c.kind,c.current_revision_id,c.archive_removed_at,c.voided_at,r.issued_form_id,r.custom_fields,
  w.draft_owner,a.branch_id claim,a.company_id organization FROM contract_private__reservations a LEFT JOIN app__contracts c ON c.client_key=a.client_key
  LEFT JOIN app__revisions r ON r.id=c.current_revision_id LEFT JOIN contract_private__workspace_records w ON w.client_key=a.client_key WHERE a.client_key=?`,
    p.record,
  ).first();
  if (
    doc &&
    (doc.claim !== g.branch ||
      doc.organization !== g.company ||
      doc.archive_removed_at ||
      doc.voided_at ||
      (doc.current_revision_id && !g.archive) ||
      (doc.draft_owner && doc.draft_owner !== id))
  )
    deny();
  const locked = p.appOnly === true;
  const result = (q) => ({
    id: q.id,
    revision: q.revision,
    approved: !!q.approved,
    ...(q.app_only ? { appOnly: true } : {}),
  });
  const check = expect(
    db,
    `NOT EXISTS(SELECT 1 FROM app__contracts WHERE client_key=? AND (archive_removed_at IS NOT NULL OR voided_at IS NOT NULL OR current_revision_id IS NOT ? OR company_id<>? OR branch_id<>?))`,
    p.record,
    doc?.current_revision_id ?? null,
    g.company,
    g.branch,
  );
  if (
    doc?.kind === "letter" &&
    !p.reserved &&
    p.letter &&
    book &&
    book === String(p.transferBook) &&
    /^\d{1,10}$/.test(page)
  ) {
    const vin = String(p.vehicleVin ?? "")
      .trim()
      .toUpperCase();
    if (
      vin &&
      vin ===
        String((await revisionData(db, doc)).vin ?? "")
          .trim()
          .toUpperCase()
    ) {
      const q = await stmt(
        db,
        lookup +
          ` JOIN cf_transfer_register t ON t.id=q.id WHERE t.standalone AND t.revision_id=? AND t.company_id=? AND t.branch_id=? AND t.record=? AND q.archive_removed_at IS NULL`,
        doc.current_revision_id,
        g.company,
        g.branch,
        p.record,
      ).first();
      if (q) {
        if (
          q.sheet_key === p.sheet &&
          same(await getArray(db, q.details), p.fields) &&
          same(await getArray(db, q.letter), p.letter) &&
          !!q.app_only === locked
        )
          return { ...result(q), appOnly: locked };
        const payload = {
          record: p.record,
          sheet: p.sheet,
          fields: p.fields,
          letter: p.letter,
          appOnly: locked,
          vehicleVin: vin,
          transferBook: book,
        };
        const hash = await digest(text(payload));
        const jobs = [
          guard(db, g, id),
          check,
          stmt(
            db,
            `INSERT INTO contract_private__transfer_qr_changes(id,code,base_revision,actor,payload,digest) VALUES(?,?,?,?,?,?)
       ON CONFLICT(code,base_revision,actor,digest) DO UPDATE SET digest=excluded.digest RETURNING id`,
            crypto.randomUUID(),
            q.id,
            doc.current_revision_id,
            id,
            text(payload),
            hash,
          ),
        ];
        const responses = await atomic(db, jobs);
        return {
          ...result(q),
          change: responses[2].results[0].id,
          appOnly: locked,
        };
      }
    }
  }
  const base = await digest(legacy(p.fields));
  const v2 =
    "v2:" +
    (await digest(
      "[" +
        legacy(p.fields) +
        ", " +
        legacy(p.letter) +
        ", " +
        text(p.reserved ?? null) +
        ", " +
        String(ownership) +
        "]",
    ));
  const hasPrivate = !!p.letter || !!p.reserved;
  const { results: existing } = await stmt(
    db,
    lookup +
      " WHERE q.company=? AND q.branch_id=? AND q.record_key=? AND q.sheet_key=? AND (q.fingerprint IN (?,?) OR q.id=?) ORDER BY q.issued_at DESC",
    p.company,
    g.branch,
    p.record,
    p.sheet,
    base,
    v2,
    p.reserved ?? null,
  ).all();
  const q = existing.find((q) =>
    p.reserved
      ? q.id === p.reserved
      : q.fingerprint === v2 ||
        (q.fingerprint === base && (!hasPrivate || q.letter)),
  );
  if (q) {
    if (
      q.archive_removed_at ||
      !same(await getArray(db, q.details), p.fields) ||
      (ownership && !q.ownership_letter)
    )
      conflict();
    if (
      p.reserved &&
      !q.letter &&
      q.fingerprint === base &&
      (q.ownership_letter || p.letter)
    ) {
      if (p.acceptPublicOnly !== true) conflict();
      return { ...result(q), privateUnverified: true };
    }
    if (
      p.historicalOnly ||
      (q.fingerprint !== v2 && q.fingerprint !== base) ||
      (p.letter &&
        !same(
          await getArray(db, q.letter),
          p.letter.filter((f) => !p.fields.some((v) => v.key === f.key)),
        ))
    )
      conflict();
    if (locked && !q.app_only) {
      await atomic(db, [
        guard(db, g, id),
        check,
        stmt(
          db,
          "UPDATE public__ownership_qr SET app_only=1 WHERE id=? AND revision=? AND archive_removed_at IS NULL",
          q.id,
          q.revision,
        ),
        expect(db, "changes()=1"),
      ]);
      q.app_only = 1;
    }
    return result(q);
  }
  if (p.historicalOnly) conflict();
  const key = p.reserved ?? crypto.randomUUID(),
    now = timestampUTC();
  const jobs = [
    guard(db, g, id),
    check,
    stmt(
      db,
      `INSERT INTO public__ownership_qr(id,buyer,vin,company,issued_by,issued_at,branch_id,record_key,sheet_key,details,fingerprint,approved,hidden_keys,revision,ownership_letter,app_only)
 VALUES(?,'','',?,?,?,?,?,?,?,?,1,'[]',1,?,?)`,
      key,
      p.company,
      id,
      now,
      g.branch,
      p.record,
      p.sheet,
      text(p.fields),
      hasPrivate ? v2 : base,
      +ownership,
      +locked,
    ),
  ];
  if (p.letter && ownership)
    jobs.push(
      stmt(
        db,
        "INSERT INTO contract_private__ownership_letter_content(id,fields) VALUES(?,?)",
        key,
        text(p.letter.filter((f) => !p.fields.some((v) => v.key === f.key))),
      ),
    );
  jobs.push(audit(db, g, id, "qr_issue", key, {}));
  await atomic(db, jobs);
  return result({ id: key, revision: 1, approved: 1, app_only: locked });
}

export async function qrOnIssue(db, g, id, p, prior, oldData, now) {
  const jobs = [],
    seen = new Set(),
    codes = p.data.verificationCodes ?? {};
  const book = String(p.data.standaloneBook);
  const pages = p.config.issuedBookPages ?? p.config.issuedOwnershipPages ?? [];
  const visible = (k) => k === book || pages.some((pg) => String(pg.id) === k);
  for (const [k, entry] of Object.entries(codes).sort(
    ([a], [b]) => Number(b === book) - Number(a === book),
  )) {
    if (
      !entry?.change ||
      !visible(k) ||
      seen.has(entry.id) ||
      same(entry, oldData?.verificationCodes?.[k])
    )
      continue;
    const change = await stmt(
      db,
      "SELECT * FROM contract_private__transfer_qr_changes WHERE id=? AND code=? AND actor=? AND base_revision=?",
      entry.change,
      entry.id,
      id,
      prior,
    ).first();
    if (!change) conflict();
    const payload = await jsonObject(db, change.payload);
    if (
      payload.record !== p.record ||
      String(payload.transferBook) !== book ||
      payload.sheet.split("/")[1] !== k ||
      payload.vehicleVin.trim().toUpperCase() !==
        String(p.data.vin).trim().toUpperCase()
    )
      conflict();
    jobs.push(
      stmt(
        db,
        `UPDATE public__ownership_qr SET sheet_key=?,details=?,app_only=?,revision=revision+1,fingerprint=? WHERE company=? AND branch_id=? AND record_key=? AND id=? AND archive_removed_at IS NULL`,
        payload.sheet,
        text(payload.fields),
        +(payload.appOnly === true),
        "amended:" + change.digest,
        p.company,
        g.branch,
        p.record,
        entry.id,
      ),
      expect(db, "changes()=1"),
      stmt(
        db,
        "INSERT INTO contract_private__ownership_letter_content(id,fields) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET fields=excluded.fields",
        entry.id,
        text(payload.letter),
      ),
    );
    seen.add(entry.id);
  }
  if (prior) {
    const retired = Object.values(oldData?.verificationCodes ?? {})
      .map((v) => v?.id)
      .filter((k) => k && !seen.has(k));
    const keeps = Object.entries(codes)
      .filter(([k, v]) => v?.id && (visible(k) || !p.config.issuedBookPages))
      .map(([k, v]) => ({ id: v.id, sheet: "book:" + book + "/" + k }));
    if (retired.length)
      jobs.push(
        stmt(
          db,
          `UPDATE public__ownership_qr SET archive_removed_at=?,approved=0,revision=revision+1 WHERE company=? AND branch_id=? AND record_key=? AND ownership_letter=1 AND archive_removed_at IS NULL AND id IN(SELECT value FROM json_each(?))
   AND NOT EXISTS(SELECT 1 FROM json_each(?) e WHERE e.value->>'$.id'=public__ownership_qr.id AND e.value->>'$.sheet'=public__ownership_qr.sheet_key)`,
          now,
          p.company,
          g.branch,
          p.record,
          text(retired),
          text(keeps),
        ),
      );
    jobs.push(
      stmt(
        db,
        "DELETE FROM contract_private__transfer_qr_changes WHERE base_revision=?",
        prior,
      ),
    );
  }
  return jobs;
}
