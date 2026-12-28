import { AuthError } from "./auth.mjs";
import { Conflict } from "./management.mjs";
import { canWriteBrand, branchPolicy, canIssue } from "./access.mjs";
import { sha256, unpack, jsonObject } from "./data.mjs";
import { atomic, expect } from "./transaction.mjs";
import { timestampUTC, same } from "./workspace.mjs";
import { revisionData } from "./archive.mjs";
import { activeQR } from "./qr-scans.mjs";
import { printedCodes } from "./printed-codes.mjs";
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
// Older clients sent ownership explicitly only for custom transfer sheets.
// Built-in sheets were classified by the old database's insert trigger.
const builtInTransfer = (sheet) =>
  /^(?:book|contract):[^/]+\/(?:0|12001)$/.test(sheet);

export async function changeQR(db, id, p) {
  const q = await stmt(
    db,
    lookup + ` WHERE q.id=? AND ${activeQR}`,
    p.id,
  ).first();
  if (!q || (p.company && p.company !== q.company)) deny();
  const g = (await branchPolicy(db, id, q.company)).get(q.branch_id);
  const book = /^book:(\d{1,16})\//.exec(q.sheet_key)?.[1] ?? "0";
  if (
    !g?.archive ||
    !(g.manager || g.department === "contracts") ||
    ((q.ownership_letter || builtInTransfer(q.sheet_key)) &&
      !(await canIssue(db, g, { standaloneBook: book })))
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

const normalizedVin = (vin) =>
  String(vin ?? "")
    .trim()
    .toUpperCase();

// Lookup is anchored to the issued document. A corrected VIN, buyer or plate
// must never become a lookup key, and a caller cannot supply another QR id.
async function printedTransfer(db, doc, p, book, page) {
  const prior = await revisionData(db, doc);
  const previousBook =
    doc.kind === "letter" ? String(prior.standaloneBook) : null;
  const { scope, codes } = await printedCodes(
    db,
    p.company,
    doc.branch_id,
    p.record,
    doc,
    prior,
  );
  const byPage = new Map();
  for (const q of codes) {
    if (!q.transfer && !["0", "12001"].includes(q.page)) continue;
    if (
      q.sheet !== scope + "/" + q.page &&
      !(q.sheet == null && q.page === "0")
    )
      continue;
    byPage.set(q.page, q);
  }
  // Transfers attached to contracts retain their own per-page identity.
  if (!previousBook || book !== String(p.transferBook)) return byPage.get(page);

  // Some two-page transfers print their only symbol on the second page.
  // Keep exact matches within a template. On a variant switch carry the
  // leading printed symbol forward first, never assign it to both pages.
  const source = [...byPage.keys()].sort(
    (a, b) => Number(b === previousBook) - Number(a === previousBook),
  );
  const targets = p.transferPages ?? [book, page];
  if (
    !Array.isArray(targets) ||
    targets.length > 128 ||
    targets.some((k) => typeof k !== "string" || !/^\d{1,10}$/.test(k)) ||
    !targets.includes(page)
  )
    invalid();
  const slots = [...new Set(targets)].sort(
    (a, b) => Number(b === book) - Number(a === book),
  );
  const assignment = new Map();
  const assign = (dest, origin) => {
    if (!origin || !byPage.has(origin) || assignment.has(dest)) return;
    assignment.set(dest, byPage.get(origin));
    byPage.delete(origin);
  };
  if (book !== previousBook) assign(slots[0], source[0]);
  for (const slot of slots) assign(slot, slot);
  for (const slot of slots)
    assign(
      slot,
      source.find((key) => byPage.has(key)),
    );
  return assignment.get(page);
}

// Preparing the print must leave previously distributed copies untouched.
// The amendment is consumed inside the same transaction as the new revision.
async function stageTransfer(db, g, id, p, doc, q, book, check) {
  const locked = !!q.app_only || p.appOnly === true;
  const letter = p.letter.filter((f) => !p.fields.some((v) => v.key === f.key));
  const answer = {
    id: q.id,
    revision: q.revision,
    approved: !!q.approved,
    appOnly: locked,
  };
  if (
    q.ownership_letter &&
    q.sheet === p.sheet &&
    !!q.app_only === locked &&
    same(await getArray(db, q.details), p.fields) &&
    q.letter != null &&
    same(await getArray(db, q.letter), letter)
  )
    return answer;
  const vin =
    p.vehicleVin ??
    [...p.fields, ...letter].find((f) => f.key === "vin")?.value;
  const payload = {
    record: p.record,
    sheet: p.sheet,
    fields: p.fields,
    letter,
    appOnly: locked,
    transferBook: book ?? null,
    vehicleVin: normalizedVin(vin),
    qrRevision: q.revision,
  };
  const hash = await digest(text(payload));
  const responses = await atomic(db, [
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
  ]);
  return { ...answer, change: responses[2].results[0].id };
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
  if (!canWriteBrand(g, p)) deny();
  validateFields(p.fields);
  if (p.letter !== undefined) validateFields(p.letter);
  const book = /^book:(\d{1,16})\//.exec(p.sheet)?.[1];
  const page = p.sheet.split("/")[1],
    // Historic clients let the database classify the two built-in forms.
    ownership = p.ownership === true || page === "0" || page === "12001";
  if (book != null || page === "0" || ownership) {
    if (!(await canIssue(db, g, { standaloneBook: book ?? "0" }))) deny();
  }
  const doc = await stmt(
    db,
    `SELECT c.branch_id,c.company_id,c.kind,c.current_revision_id,c.archive_removed_at,c.voided_at,r.issued_form_id,r.custom_fields,
  w.draft_owner,w.draft_removed_at,a.issued,a.branch_id claim,a.company_id organization FROM contract_private__reservations a LEFT JOIN app__contracts c ON c.client_key=a.client_key
  LEFT JOIN app__revisions r ON r.id=c.current_revision_id LEFT JOIN contract_private__workspace_records w ON w.client_key=a.client_key WHERE a.client_key=?`,
    p.record,
  ).first();
  if (
    doc &&
    (doc.claim !== g.branch ||
      doc.organization !== g.company ||
      doc.archive_removed_at ||
      doc.voided_at ||
      (!doc.issued && doc.draft_removed_at) ||
      (doc.current_revision_id && !g.archive) ||
      (doc.draft_owner && doc.draft_owner !== id))
  )
    deny();
  if (p.baseRevision != null && p.baseRevision !== doc?.current_revision_id)
    conflict();
  const locked = p.appOnly === true;
  const result = (q) => ({
    id: q.id,
    revision: q.revision,
    approved: !!q.approved,
    ...(q.app_only ? { appOnly: true } : {}),
  });
  const check = expect(
    db,
    `NOT EXISTS(SELECT 1 FROM contract_private__workspace_records w JOIN contract_private__reservations a USING(client_key) WHERE w.client_key=? AND a.issued=0 AND w.draft_removed_at IS NOT NULL AND w.draft IS NULL)
     AND NOT EXISTS(SELECT 1 FROM app__contracts WHERE client_key=? AND (archive_removed_at IS NOT NULL OR voided_at IS NOT NULL OR current_revision_id IS NOT ? OR company_id<>? OR branch_id<>?))`,
    p.record,
    p.record,
    doc?.current_revision_id ?? null,
    g.company,
    g.branch,
  );
  if (
    doc?.current_revision_id &&
    !p.reserved &&
    p.letter &&
    ownership &&
    /^\d{1,10}$/.test(page) &&
    (doc.kind === "letter" ? !!book : p.sheet.startsWith("contract:"))
  ) {
    const q = await printedTransfer(db, doc, p, book, page);
    if (q) return stageTransfer(db, g, id, p, doc, q, book, check);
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
        // Retain the original wire flag in the digest for offline receipts.
        String(p.ownership === true) +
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
    // A prior Cloudflare client could store /0 or /12001 as an ordinary
    // QR. Repair an unarchived/reserved receipt only on an exact v2 match.
    const repair =
      ownership &&
      !q.ownership_letter &&
      q.fingerprint === v2 &&
      p.letter &&
      ["0", "12001"].includes(page) &&
      !doc?.current_revision_id;
    if (
      q.archive_removed_at ||
      !same(await getArray(db, q.details), p.fields) ||
      (ownership && !q.ownership_letter && !repair)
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
        !repair &&
        !same(
          await getArray(db, q.letter),
          p.letter.filter((f) => !p.fields.some((v) => v.key === f.key)),
        ))
    )
      conflict();
    if (repair) {
      await atomic(db, [
        guard(db, g, id),
        check,
        stmt(
          db,
          "UPDATE public__ownership_qr SET ownership_letter=1,app_only=max(app_only,?),revision=revision+1 WHERE id=? AND revision=? AND archive_removed_at IS NULL",
          +locked,
          q.id,
          q.revision,
        ),
        expect(db, "changes()=1"),
        stmt(
          db,
          "INSERT INTO contract_private__ownership_letter_content(id,fields) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET fields=excluded.fields",
          q.id,
          text(p.letter.filter((f) => !p.fields.some((v) => v.key === f.key))),
        ),
      ]);
      return result({
        ...q,
        revision: q.revision + 1,
        app_only: q.app_only || locked,
      });
    }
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
  const book = ["", "false"].includes(String(p.data.standaloneBook ?? ""))
    ? null
    : String(p.data.standaloneBook);
  const scope =
    book !== null
      ? "book:" + book
      : "contract:" + (p.data.templateId || p.data.contractType);
  const pages = p.config.issuedBookPages ?? p.config.issuedOwnershipPages ?? [];
  const visible = (k) => k === book || pages.some((pg) => String(pg.id) === k);
  for (const [k, entry] of Object.entries(codes).sort(
    ([a], [b]) => Number(b === book) - Number(a === book),
  )) {
    const previous = oldData?.verificationCodes?.[k];
    if (
      !entry?.change ||
      !visible(k) ||
      seen.has(entry.id) ||
      (previous?.id === entry.id && previous.change === entry.change)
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
      payload.transferBook !== book ||
      payload.sheet !== scope + "/" + k ||
      normalizedVin(payload.vehicleVin) !== normalizedVin(p.data.vin)
    )
      conflict();
    jobs.push(
      stmt(
        db,
        `UPDATE public__ownership_qr SET sheet_key=?,details=?,app_only=max(app_only,?),ownership_letter=1,
         revision=revision+1,fingerprint=? WHERE company=? AND branch_id=? AND record_key=? AND id=?
         AND archive_removed_at IS NULL AND revision=coalesce(?,revision)`,
        payload.sheet,
        text(payload.fields),
        +(payload.appOnly === true),
        "amended:" + change.digest,
        p.company,
        g.branch,
        p.record,
        entry.id,
        payload.qrRevision ?? null,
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
  if (prior && book !== null) {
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
  }
  if (prior) {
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
