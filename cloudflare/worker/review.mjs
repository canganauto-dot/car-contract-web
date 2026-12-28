import { validVariableRules } from "../../supabase/functions/contract-access/variable-schema.js";
import { employeePhone } from "./employee-contact.mjs";
import { AuthError } from "./auth.mjs";
import { stillAdmin, username } from "./accounts.mjs";
import { branchPolicy } from "./access.mjs";
import { admin } from "./staff.mjs";
import { prepareEdition } from "./editions.mjs";
import {
  imageScope,
  validBrandImages,
  validImageLayout,
} from "./image-library.mjs";
import { retirementTimes } from "./layouts.mjs";
import { atomic, expect } from "./transaction.mjs";
import { Conflict } from "./management.mjs";
import { packText } from "./print-layout.mjs";
import { timestampUTC } from "./workspace.mjs";
import { jsonObject, sha256 } from "./data.mjs";
function invalid(message) {
  const error = new AuthError(400);
  if (message) error.message = message;
  return error;
}
const deny = () => {
  throw new AuthError(403);
};
const stmt = (db, q, ...args) => db.prepare(q).bind(...args);
const text = JSON.stringify,
  uuid = () => crypto.randomUUID();
const audit = (db, c, id, action, type, key, now) =>
  stmt(
    db,
    `INSERT INTO app__audit_events(company_id,actor_id,action,entity_type,entity_id,occurred_at,detail) VALUES(?,?,?,?,?,?,'{}')`,
    c,
    id,
    action,
    type,
    key,
    now,
  );
function cleanLayout(p) {
  if (p.scope === imageScope) {
    if (p.action !== "publish") deny();
    if (!validImageLayout(p.layout))
      throw invalid("بيانات مكتبة الصور غير صالحة.");
    return;
  }
  const allowed = new Set(
    "approvedLayout pages cashTemplate exchangeTemplate externalPages transferLetter scheduleTemplate companySheets printLayouts contractTemplates variableLabels paperFields bookFieldsLayout detachedSheetHeads".split(
      " ",
    ),
  );
  if (p.scope === "contract:template-catalog") {
    if (
      p.layout?.variableRules !== undefined &&
      !validVariableRules(p.layout.variableRules)
    )
      throw invalid("راجع تعريفات المتغيرات ونطاقات التنسيق قبل الحفظ.");
    const retired = p.layout?.retiredTemplates,
      colors = p.layout?.bookColors ?? {};
    if (
      !colors ||
      typeof colors !== "object" ||
      Array.isArray(colors) ||
      Object.entries(colors).some(
        ([key, color]) =>
          !/^book:[0-9]{1,16}$/.test(key) ||
          typeof color !== "string" ||
          !/^#[a-f0-9]{6}$/i.test(color),
      )
    )
      throw invalid("لون الكتاب غير صالح.");
    if (
      p.action !== "publish" ||
      !Array.isArray(retired) ||
      !Array.isArray(p.layout.pages) ||
      p.layout.pages.length ||
      retired.some(
        (scope) =>
          typeof scope !== "string" ||
          !/^(?:contract:[A-Za-z0-9_-]{1,128}|book:\d{1,16})$/.test(scope) ||
          scope === p.scope,
      ) ||
      Object.keys(p.layout).some(
        (key) =>
          ![
            "pages",
            "retiredTemplates",
            "approvedLayout",
            "retiredAt",
            "bookColors",
            "variableRules",
          ].includes(key),
      )
    )
      throw invalid("قائمة القوالب المحذوفة غير صالحة.");
    return;
  }
  if (p.layout?.initialBranches !== undefined) {
    const branches = p.layout.initialBranches;
    if (
      p.action !== "publish" ||
      !/^book:[0-9]{1,16}$/.test(p.scope) ||
      (branches !== "all" &&
        (!Array.isArray(branches) ||
          !branches.length ||
          branches.some(
            (id) => typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id),
          )))
    )
      throw invalid("حدّد الفروع التي سيُتاح لها الكتاب.");
    allowed.add("initialBranches");
  }
  if (
    p.layout?.detachedSheetHeads &&
    (!Array.isArray(p.layout.detachedSheetHeads) ||
      p.layout.detachedSheetHeads.some(
        (s) =>
          !s ||
          typeof s.sheetCode !== "string" ||
          !Array.isArray(s.nodes) ||
          !Number.isSafeInteger(s.sheetVersion),
      ))
  )
    throw invalid("سجل رموز الصفحات غير صالح.");
  if (
    !p.layout ||
    typeof p.layout !== "object" ||
    Array.isArray(p.layout) ||
    Object.keys(p.layout).some((k) => !allowed.has(k))
  )
    throw invalid("تصميم غير صالح.");
  const groups = [
    p.layout.pages,
    ...["externalPages", "companySheets"]
      .filter((k) => p.layout[k])
      .map((k) => p.layout[k]),
    ...[
      "cashTemplate",
      "exchangeTemplate",
      "scheduleTemplate",
      "transferLetter",
    ]
      .filter((k) => p.layout[k])
      .map((k) => [p.layout[k]]),
  ];
  for (const pages of groups)
    if (
      !Array.isArray(pages) ||
      new Set(pages.map((x) => x?.id)).size !== pages.length ||
      pages.some(
        (x) =>
          !Number.isInteger(x?.id) ||
          !Array.isArray(x.nodes) ||
          x.nodes.some((n) => !n || typeof n !== "object"),
      )
    )
      throw invalid("صفحات التصميم غير صالحة.");
}

async function rootCompany(db, code) {
  const row = await stmt(
    db,
    `SELECT c.id,base.id root,base.code brand FROM app__companies c JOIN app__companies base ON base.id=CASE WHEN c.shared_brand THEN
 (SELECT id FROM app__companies WHERE code='bakheet' AND shared_brand) ELSE c.id END WHERE c.code=? AND c.active AND base.active`,
    code,
  ).first();
  if (!row) deny();
  return row;
}
// The applicant's job is context for a reviewer, never a grant or membership.
const requestedRoles = new Set(["sales","contracts","finance","hr","agent","branch_manager","administrator","other"]);
export async function requestAccess(db, p) {
  const { root } = await rootCompany(db, p.company);
  const handle = username(p.username),
    name = String(p.name ?? "").trim();
  if (!name || name.length > 120) throw invalid();
  const payload = { name, phone:employeePhone(p.phone) };
  // Older pages can still submit a request without a job.
  if (p.requestedRole !== undefined) {
    if (!requestedRoles.has(p.requestedRole)) throw invalid("اختر دوراً وظيفياً من القائمة.");
    payload.requestedRole = p.requestedRole;
    if (p.requestedRole === "other" && p.roleNote !== undefined) {
      if (typeof p.roleNote !== "string" || p.roleNote.length > 240) throw invalid("الملاحظات لا تتجاوز ٢٤٠ حرفاً.");
      const note = p.roleNote.trim();
      if (note) payload.roleNote = note;
    }
  }
  await stmt(
    db,
    `INSERT OR IGNORE INTO contract_private__approvals(id,company_id,kind,subject,payload,created_at,state)
 SELECT ?,?,'access',?,?,?,'pending' WHERE NOT EXISTS(SELECT 1 FROM contract_private__handles WHERE username=?)
 AND (SELECT count(*) FROM contract_private__approvals WHERE company_id=? AND kind='access' AND created_at>?)<60
 AND NOT EXISTS(SELECT 1 FROM contract_private__approvals WHERE subject=? AND company_id=? AND kind='access' AND state='pending')`,
    uuid(),
    root,
    handle,
    text(payload),
    timestampUTC(),
    handle,
    root,
    timestampUTC(Date.now() - 3600000),
    handle,
    root,
  ).run();
  return true;
}
async function distribute(db, root, company, scope, audience, jobs) {
  const { results } = await stmt(
    db,
    `SELECT b.id original,r.id,d.rules,d.version FROM app__branches b JOIN app__branches r ON r.company_id=? AND r.code=b.code AND r.active
 LEFT JOIN contract_private__branch_document_defaults d ON d.branch_id=r.id WHERE b.company_id=? AND b.active`,
    root,
    company,
  ).all();
  if (
    audience !== "all" &&
    audience.some((k) => !results.find((row) => row.original === k))
  )
    throw invalid();
  for (const row of results) {
    const rules = await jsonObject(db, row.rules);
    // A blanket release must not add an exception to an allow-list branch.
    // An administrator can still explicitly select that branch for this book.
    if (audience === "all" && rules.books === false) continue;
    rules[scope] = audience === "all" || audience.includes(row.original);
    jobs.push(
      stmt(
        db,
        `INSERT INTO contract_private__branch_document_defaults(branch_id,rules,version) VALUES(?,?,1)
    ON CONFLICT(branch_id) DO UPDATE SET rules=excluded.rules,version=version+1 WHERE version=?`,
        row.id,
        text(rules),
        row.version ?? 0,
      ),
      expect(db, "changes()=1"),
    );
  }
}
function expectedRevision(db, company, expected) {
  return expect(
    db,
    "coalesce((SELECT revision FROM contract_private__layout_heads WHERE company_id=?),'0')=?",
    company,
    String(expected ?? ""),
  );
}
async function publish(db, id, org, p, jobs, now) {
  const c = org.root;
  if (
    typeof p.scope !== "string" ||
    !/^(book|contract):[A-Za-z0-9_-]{1,128}$/.test(p.scope) ||
    typeof p.baseHash !== "string" ||
    !/^[a-f0-9]{64}$/.test(p.baseHash)
  )
    throw invalid();
  cleanLayout({ ...p, action: "publish" });
  const layout = { ...p.layout, approvedLayout: true };
  const reply = { revision: uuid(), printAvailable: false };
  jobs.push(expectedRevision(db, c, p.expected));
  const t = await stmt(
    db,
    `SELECT t.id,coalesce(max(v.version),0) ver FROM app__templates t LEFT JOIN app__template_versions v ON v.template_id=t.id WHERE t.company_id=? AND t.template_key=? GROUP BY t.id`,
    c,
    p.scope,
  ).first();
  if (layout.initialBranches !== undefined) {
    if (t) throw invalid();
    await distribute(db, c, org.id, p.scope, layout.initialBranches, jobs);
    delete layout.initialBranches;
  }
  if (p.scope === "contract:template-catalog") {
    const old = await retirementTimes(db, c),
      ms = Date.now();
    // Only verified administrators can publish the catalog. Retired templates
    // remain stored, unlike trash entries that are physically purged.
    layout.retiredAt = Object.fromEntries(
      layout.retiredTemplates.map((k) => [k, old[k] ?? ms]),
    );
    reply.retiredAt = layout.retiredAt;
  }
  const template = t?.id ?? uuid();
  if (!t) {
    const [group, key] = p.scope.split(":");
    const kind =
      group === "book"
        ? "letter"
        : ["cash", "exchange", "external"].includes(key)
          ? key
          : "installment";
    jobs.push(
      stmt(
        db,
        "INSERT INTO app__templates(id,company_id,template_key,name,kind) VALUES(?,?,?,?,?)",
        template,
        c,
        p.scope,
        p.scope,
        kind,
      ),
    );
  }
  const raw = text(layout);
  jobs.push(
    stmt(
      db,
      `INSERT INTO app__template_versions(id,company_id,template_id,version,layout,field_schema,renderer_version,content_sha256,created_by,created_at)
  VALUES(?,?,?,?,?,'{}',?,?,?,?)`,
      uuid(),
      c,
      template,
      (t?.ver ?? 0) + 1,
      await packText(db, raw, jobs),
      p.baseHash,
      await sha256(new TextEncoder().encode(raw)),
      id,
      now,
    ),
    stmt(
      db,
      "INSERT INTO contract_private__layout_heads(company_id,revision) VALUES(?,?) ON CONFLICT(company_id) DO UPDATE SET revision=excluded.revision",
      c,
      reply.revision,
    ),
    audit(db, c, id, "publish", "templates", template, now),
  );
  await prepareEdition(db, id, c, org.brand, reply.revision, jobs, {
    scope: p.scope,
    layout,
    baseHash: p.baseHash,
    build: p.printBuild,
  });
  await atomic(db, jobs);
  reply.printAvailable = true;
  return reply;
}
export async function review(db, id, p) {
  const org = await rootCompany(db, p.company),
    now = timestampUTC();
  const jobs = [];
  if (p.action === "propose") {
    const policy = await branchPolicy(db, id, p.company);
    if (
      ![...policy.values()].some((g) => g.contracts) ||
      typeof p.scope !== "string" ||
      !/^((contract|book):[a-zA-Z0-9_-]{1,128})$/.test(p.scope)
    )
      deny();
    cleanLayout(p);
    const value = text({
      scope: p.scope,
      company: org.brand,
      expected: p.expected,
      layout: p.layout,
      baseHash: p.baseHash,
    });
    jobs.push(
      expect(
        db,
        "(SELECT count(*) FROM contract_private__approvals WHERE author=? AND state='pending')<12",
        id,
      ),
      stmt(
        db,
        "INSERT INTO contract_private__approvals(id,company_id,kind,subject,payload,created_at,state,author) VALUES(?,?,'design',?,?,?,'pending',?)",
        uuid(),
        org.root,
        p.scope,
        await packText(db, value, jobs),
        now,
        id,
      ),
    );
    await atomic(db, jobs);
    return true;
  }
  await admin(db, id, p.company);
  await admin(db, id, org.brand);
  jobs.push(stillAdmin(db, id, org.root), stillAdmin(db, id, org.id));
  if (p.action === "publish") return publish(db, id, org, p, jobs, now);
  const { results } = await stmt(
    db,
    `SELECT a.*,e.display_name FROM contract_private__approvals a JOIN app__companies c ON c.id=a.company_id AND c.active JOIN app__companies b ON b.id=?
 JOIN app__company_memberships m ON m.company_id=a.company_id AND m.active AND m.role='administrator' AND m.employee_id=?
 LEFT JOIN app__employees e ON e.id=a.author WHERE (c.id=b.id OR c.shared_brand AND b.shared_brand) AND a.state='pending' AND (? OR a.id=?) ORDER BY a.created_at`,
    org.root,
    id,
    +(p.action === "pending"),
    p.requestId ?? null,
  ).all();
  if (p.action === "pending")
    return Promise.all(
      results.map(async (row) => {
        const payload = await jsonObject(db, row.payload);
        return {
          id: row.id,
          subject: row.subject,
          kind: row.kind,
          name: payload.name ?? row.display_name,
          ...(row.kind==="access"?{
            phone:payload.phone||"",
            requestedRole:payload.requestedRole||"",
            roleNote:payload.requestedRole==="other"?payload.roleNote||"":""
          }:{}),
          created: row.created_at.replace(" ", "T").replace(/\+00$/, "+00:00"),
          pages: payload.layout?.pages?.length ?? 0,
        };
      }),
    );
  const a = results[0];
  if (!a) throw new Conflict();
  const body = await jsonObject(db, a.payload);
  if (p.action === "inspect" && a.kind === "design") return body.layout;
  jobs.push(
    stillAdmin(db, id, a.company_id),
    stmt(
      db,
      "UPDATE contract_private__approvals SET state=?,reviewed_at=?,reviewed_by=? WHERE id=? AND state='pending'",
      p.action === "reject" ? "rejected" : "accepted",
      now,
      id,
      a.id,
    ),
    expect(db, "changes()=1"),
    audit(db, a.company_id, id, p.action, "approvals", a.id, now),
  );
  if (p.action === "approve_design" && a.kind === "design") {
    if (body.scope === imageScope) deny();
    return publish(db, id, org, body, jobs, now);
  }
  if (p.action !== "reject") throw invalid();
  await atomic(db, jobs);
  return true;
}

export async function saveBrand(db, id, p) {
  const scope = await admin(db, id, "bakheet"),
    brand = p.brand;
  if (
    !brand ||
    typeof brand.id !== "string" ||
    !/^[A-Za-z0-9_-]{1,64}$/.test(brand.id) ||
    typeof brand.name !== "string" ||
    !brand.name.trim() ||
    brand.name.length > 120
  )
    throw invalid();
  const existing = await stmt(
    db,
    "SELECT id,active,shared_brand FROM app__companies WHERE code=?",
    brand.id,
  ).first();
  if (existing && (!existing.shared_brand || !existing.active)) deny();
  if (existing) await admin(db, id, brand.id);
  const guarded =
    Object.hasOwn(p, "expected") || Object.hasOwn(p, "printBuild");
  if (guarded && !validBrandImages(brand))
    throw invalid("صور الشركة غير صالحة.");
  const revision = uuid();
  const jobs = [stillAdmin(db, id, scope.id)];
  if (Object.hasOwn(p, "expected"))
    jobs.push(expectedRevision(db, scope.id, p.expected));
  const dest = existing?.id ?? uuid(),
    now = timestampUTC(),
    config = await packText(db, text(brand), jobs);
  if (existing)
    jobs.push(
      stillAdmin(db, id, dest),
      stmt(
        db,
        "UPDATE app__companies SET name=?,legal_name=?,brand_profile=? WHERE id=? AND shared_brand AND active",
        brand.name,
        brand.fullName ?? "",
        config,
        dest,
      ),
      expect(db, "changes()=1"),
    );
  else {
    jobs.push(
      stmt(
        db,
        `INSERT INTO app__companies(id,code,name,legal_name,active,created_at,shared_brand,brand_profile,plate_company_routing)
   VALUES(?,?,?,?,1,?,1,?,1)`,
        dest,
        brand.id,
        brand.name,
        brand.fullName ?? "",
        now,
        config,
      ),
    );
    const { results } = await stmt(
      db,
      "SELECT code,name,active FROM app__branches WHERE company_id=?",
      scope.id,
    ).all();
    for (const b of results)
      jobs.push(
        stmt(
          db,
          "INSERT INTO app__branches(id,company_id,code,name,active) VALUES(?,?,?,?,?)",
          uuid(),
          dest,
          b.code,
          b.name,
          b.active,
        ),
      );
    jobs.push(
      stmt(
        db,
        `INSERT INTO app__company_memberships(company_id,employee_id,role,active,version,department) SELECT ?,employee_id,role,active,1,department FROM app__company_memberships WHERE company_id=?`,
        dest,
        scope.id,
      ),
      stmt(db,
        "INSERT INTO cf_employee_departments(company_id,employee_id,department) SELECT ?,employee_id,department FROM cf_employee_departments WHERE company_id=?",
        dest,
        scope.id,
      ),
      stmt(
        db,
        `INSERT INTO app__branch_memberships(company_id,branch_id,employee_id,role,active) SELECT ?,d.id,m.employee_id,m.role,m.active FROM app__branch_memberships m JOIN app__branches b ON m.branch_id=b.id JOIN app__branches d ON d.company_id=? AND d.code=b.code WHERE m.company_id=?`,
        dest,
        dest,
        scope.id,
      ),
    );
  }
  jobs.push(
    stmt(
      db,
      "INSERT INTO contract_private__layout_heads(company_id,revision) VALUES(?,?) ON CONFLICT(company_id) DO UPDATE SET revision=excluded.revision",
      scope.id,
      revision,
    ),
    audit(db, dest, id, "brand_save", "companies", dest, now),
  );
  await prepareEdition(db, id, scope.id, "bakheet", revision, jobs, {
    brand,
    dest,
    build: p.printBuild,
  });
  await atomic(db, jobs);
  return guarded ? { revision, printAvailable: true } : true;
}
