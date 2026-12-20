// Compare the migrated permissions to an isolated restore of the source.
// Input is streamed by the private runner. Never print identities or form data.
import { alerts, formsList, formDetail, formPhoto } from "../worker/forms.mjs";
import { buildIndex } from "../migration/read-index.mjs";
import { members } from "../worker/staff.mjs";
import { agencies } from "../worker/agencies.mjs";
import { transfers } from "../worker/ownership.mjs";
import { verifyCode } from "../worker/qr.mjs";
import { documents, listRecords, readDocument } from "../worker/archive.mjs";
import { directory, formPreference } from "../worker/branches.mjs";
import { layouts, layoutInfo } from "../worker/layouts.mjs";
import { profile } from "../worker/session.mjs";
import { isDeepStrictEqual } from "node:util";
import { DatabaseSync } from "node:sqlite";
import { branchPolicy, canIssue } from "../worker/access.mjs";
import { unpack } from "../worker/data.mjs";
import { readFileSync } from "node:fs";
const db = new DatabaseSync(process.argv[2], {
  readOnly: true,
  allowExtension: false,
});
const d1 = {
  prepare(sql) {
    const stmt = db.prepare(sql);
    return {
      all() {
        return { results: stmt.all() };
      },
      bind(...params) {
        return {
          all() {
            return { results: stmt.all(...params) };
          },
          first() {
            return stmt.get(...params);
          },
          raw() {
            stmt.setReturnArrays(true);
            return stmt.all(...params);
          },
        };
      },
    };
  },
};
const {
  comparisons,
  profiles,
  extraSettings = [],
  directories = [],
  linkedForms = [],
  expectedPages = [],
  legacyLists = [],
  agencyLists = [],
  expectedLayouts = null,
  qr = [],
  sales = [],
  details = [],
  ownership = [],
  reads = [],
} = JSON.parse(readFileSync(0, "utf8"));
db.exec(
  "PRAGMA temp_store=MEMORY; CREATE TEMP TABLE cf_revision_index(revision_id TEXT PRIMARY KEY,fields TEXT,organizer TEXT)",
);
for (const { item } of await buildIndex(db))
  db.prepare("INSERT INTO cf_revision_index VALUES(?,?,?)").run(...item);
let total = 0,
  allow = 0;
const differences = {};
const policies = new Map();
for (const [
  actor,
  brand,
  branch,
  member,
  manager,
  writing,
  archive,
  transfer,
  templates,
] of comparisons) {
  const id = actor + "@" + brand;
  if (!policies.has(id)) policies.set(id, await branchPolicy(d1, actor, brand));
  const access = policies.get(id).get(branch);
  const check = (kind, actual, expected) => {
    total++;
    if (actual) allow++;
    if (Boolean(actual) !== Boolean(expected))
      differences[kind] = (differences[kind] || 0) + 1;
  };
  for (const [field, result] of Object.entries({
    member,
    manager,
    writing,
    archive,
    transfer,
  }))
    check(field, access?.[field], result);
  for (const { data, ok } of templates)
    check("issue", await canIssue(d1, access, data), ok);
}
let matchedSettings = 0;
for (const [id, action, params, expected] of extraSettings) {
  const p = { ...params, action };
  const actual =
    action === "agent_directory"
      ? await directory(d1, id, p)
      : ["preferred", "routing"].includes(action)
        ? await formPreference(d1, id, p, false)
        : await layoutInfo(d1, id, p);
  if (!isDeepStrictEqual(actual, expected))
    differences[action] = (differences[action] || 0) + 1;
  else matchedSettings++;
}
let staffCount = 0;
for (const [id, params, expected] of directories) {
  const actual = await members(d1, id, params);
  if (actual.length !== expected.length) differences.staffLength = 1;
  for (const [i, member] of expected.entries()) {
    const row = actual[i];
    member.companies.sort();
    row.companies.sort();
    for (const key of Object.keys(member))
      if (!isDeepStrictEqual(member[key], row[key]))
        differences["member_" + key] = (differences["member_" + key] || 0) + 1;
    staffCount++;
  }
}
let linkCount = 0;
for (const [id, params, expected] of linkedForms) {
  let actual = null;
  try {
    actual = await formDetail(d1, id, params);
  } catch (e) {
    if (e.status !== 403) throw e;
  }
  if (!isDeepStrictEqual(expected, actual))
    differences.link = (differences.link || 0) + 1;
  else linkCount++;
}
let agencyCount = 0;
for (const [id, params, expected] of agencyLists) {
  let actual = null;
  try {
    actual = await agencies(d1, id, { ...params, action: "agency_list" });
  } catch (e) {
    if (e.status !== 403) throw e;
  }
  if (!isDeepStrictEqual(actual, expected)) {
    for (const k of ["branches", "items", "batches"])
      if (!isDeepStrictEqual(actual?.[k], expected?.[k]))
        differences["agency_" + k] = (differences["agency_" + k] || 0) + 1;
  } else agencyCount++;
}
let legacyCount = 0;
for (const [id, params, expected] of legacyLists) {
  const actual = await listRecords(d1, id, params);
  if (expected.length !== actual.length)
    differences.legacyLength = (differences.legacyLength || 0) + 1;
  for (const [index, row] of expected.entries()) {
    for (const k of Object.keys(row)) {
      if (!isDeepStrictEqual(row[k], actual[index]?.[k]))
        differences["legacy_" + k] = (differences["legacy_" + k] || 0) + 1;
    }
    legacyCount++;
  }
}
let matchedSessions = 0;
for (const [id, expected] of Object.entries(profiles)) {
  const actual = await profile(d1, id);
  for (const co of [...expected.companies, ...actual.companies])
    co.companies.sort();
  if (isDeepStrictEqual(actual, expected)) {
    matchedSessions++;
    continue;
  }
  for (const key of Object.keys(expected)) {
    if (!isDeepStrictEqual(expected[key], actual[key]))
      differences[key] = (differences[key] || 0) + 1;
  }
  for (let i = 0; i < expected.companies.length; i++) {
    for (const key of Object.keys(expected.companies[i])) {
      if (
        !isDeepStrictEqual(
          expected.companies[i][key],
          actual.companies[i]?.[key],
        )
      )
        differences[key] = (differences[key] || 0) + 1;
    }
  }
}
let pages = 0,
  items = 0,
  templates = 0;
if (expectedLayouts) {
  const { actor, params, baseline } = expectedLayouts;
  const result = await layouts(d1, actor, params);
  const cached = await layouts(d1, actor, {
    ...params,
    layoutVersions: result.versions,
  });
  const full = JSON.parse(JSON.stringify(result));
  if (!isDeepStrictEqual(full, baseline)) {
    for (const k in baseline)
      if (!isDeepStrictEqual(full[k], baseline[k]))
        differences["layout_" + k] = true;
    for (const k in baseline.layouts)
      if (!isDeepStrictEqual(full.layouts[k], baseline.layouts[k]))
        differences["template_" + k] = true;
  }
  if (Object.keys(cached.layouts).length) differences.cache = true;
  templates = Object.keys(result.layouts).length;
}
for (const { actor, params, expected } of expectedPages) {
  const actual = await documents(d1, actor, params);
  pages++;
  items += actual.rows.length;
  if (
    actual.more !== expected.more ||
    actual.rows.length !== expected.rows.length
  )
    differences.page = (differences.page || 0) + 1;
  for (let i = 0; i < expected.rows.length; i++) {
    const row = expected.rows[i];
    for (const key in row) {
      if (
        key === "changed" &&
        Date.parse(row[key]) === Date.parse(actual.rows[i]?.[key]) &&
        (row[key].match(/\.(\d+)/)?.[1] ?? "") ===
          (actual.rows[i]?.[key].match(/\.(\d+)/)?.[1] ?? "")
      )
        continue;
      if (!isDeepStrictEqual(row[key], actual.rows[i]?.[key]))
        differences[key] = (differences[key] || 0) + 1;
    }
  }
}
let forms = 0,
  notifications = 0;
for (const [id, action, params, expected] of sales) {
  const actual = await (action === "alerts" ? alerts : formsList)(
    d1,
    id,
    params,
  );
  if (actual.length !== expected.length)
    differences[action] = (differences[action] || 0) + 1;
  for (let i = 0; i < expected.length; i++) {
    if (action === "alerts") notifications++;
    else forms++;
    const before = expected[i],
      after = actual[i];
    for (const key of new Set([
      ...Object.keys(before),
      ...Object.keys(after ?? {}),
    ])) {
      if (isDeepStrictEqual(before[key], after?.[key])) continue;
      if (
        [
          "changed",
          "approved",
          "published",
          "listed_on",
          "first_release",
          "created_at",
          "rejected_at",
        ].includes(key) &&
        Date.parse(before[key]) === Date.parse(after?.[key])
      )
        continue;
      differences[action + "_" + key] =
        (differences[action + "_" + key] || 0) + 1;
    }
  }
}
let formReads = 0,
  formDenials = 0,
  photoChecks = 0;
for (const [uid, p, expected, pictures] of details) {
  let actual;
  try {
    actual = await formDetail(d1, uid, p);
  } catch (e) {
    if (e.status !== 403) throw e;
    actual = null;
  }
  if (!expected) formDenials++;
  else formReads++;
  if (!actual !== !expected) differences.access = (differences.access || 0) + 1;
  if (!actual || !expected) continue;
  for (const key of new Set([
    ...Object.keys(actual),
    ...Object.keys(expected),
  ])) {
    if (isDeepStrictEqual(actual[key], expected[key])) continue;
    if (
      [
        "approved",
        "listed_on",
        "changed",
        "published",
        "edit_until",
        "republished_at",
        "first_release",
        "created_at",
        "rejected_at",
      ].includes(key) &&
      Date.parse(expected[key]) === Date.parse(actual[key])
    )
      continue;
    differences["read_" + key] = (differences["read_" + key] || 0) + 1;
  }
  for (const [photo, hash] of pictures) {
    const data = await formPhoto(d1, uid, { ...p, photo });
    const bytes = Buffer.from(data, "base64");
    const actualHash = Buffer.from(
      await crypto.subtle.digest("SHA-256", bytes),
    ).toString("hex");
    if (actualHash !== hash) differences.photo = true;
    photoChecks++;
  }
}
let ownershipCases = 0;
if (ownership.length) {
  const sql = readFileSync(
    new URL("../worker/archive.sql", import.meta.url),
    "utf8",
  );
  db.exec(
    "PRAGMA temp_store=MEMORY; CREATE TEMP TABLE app__revisions AS SELECT * FROM main.app__revisions; CREATE UNIQUE INDEX temp.ref_id ON app__revisions(id)",
  );
  db.exec(
    sql
      .replace(/CREATE INDEX[^;]+;/g, "")
      .replaceAll("CREATE TABLE", "CREATE TEMP TABLE")
      .replaceAll("CREATE VIEW", "CREATE TEMP VIEW"),
  );
  for (const row of db
    .prepare(
      "select id,custom_fields from app__revisions where typeof(custom_fields)='blob'",
    )
    .all()) {
    const fields = JSON.parse(await unpack(d1, row.custom_fields));
    db.prepare("INSERT INTO cf_large_revision_keys VALUES(?,?,?)").run(
      row.id,
      fields.standaloneBook == null ? null : String(fields.standaloneBook),
      JSON.stringify(fields.verificationCodes ?? {}),
    );
  }
  for (const [uid, p, expected] of ownership) {
    const result = JSON.parse(JSON.stringify(await transfers(d1, uid, p)));
    const actual = Array.isArray(result) ? result : [result],
      base = Array.isArray(expected) ? expected : [expected];
    if (actual.length !== base.length) differences.units = true;
    for (let i = 0; i < base.length; i++) {
      ownershipCases++;
      if (isDeepStrictEqual(actual[i], base[i])) continue;
      for (const k of Object.keys(base[i])) {
        if (
          k === "issued_at" &&
          Date.parse(actual[i]?.[k]) === Date.parse(base[i][k])
        )
          continue;
        if (!isDeepStrictEqual(actual[i]?.[k], base[i][k]))
          differences["transfer_" + k] =
            (differences["transfer_" + k] || 0) + 1;
      }
    }
  }
}
for (const [uid, p, base] of reads) {
  const { config, ...result } = await readDocument(d1, uid, p);
  function canonical(v) {
    if (Array.isArray(v)) return "[" + v.map(canonical).join(",") + "]";
    if (v && typeof v === "object")
      return (
        "{" +
        Object.keys(v)
          .sort()
          .map((k) => JSON.stringify(k) + ":" + canonical(v[k]))
          .join(",") +
        "}"
      );
    return JSON.stringify(v);
  }
  result.digest = (await import("node:crypto"))
    .createHash("sha256")
    .update(canonical(config))
    .digest("hex");
  for (const k of new Set([...Object.keys(base), ...Object.keys(result)])) {
    if (!isDeepStrictEqual(result[k], base[k]))
      differences["revision_" + k] = (differences["revision_" + k] || 0) + 1;
  }
}
let matchedCodes = 0;
for (const [id, staff, expected] of qr) {
  const actual = await verifyCode(d1, id, staff);
  if (isDeepStrictEqual(actual, expected)) {
    matchedCodes++;
    continue;
  }
  differences.codes = (differences.codes || 0) + 1;
  for (const key of new Set([
    ...Object.keys(expected ?? {}),
    ...Object.keys(actual ?? {}),
  ])) {
    if (!isDeepStrictEqual(actual?.[key], expected?.[key]))
      differences["qr_" + key] = (differences["qr_" + key] || 0) + 1;
  }
}
let layoutCount = 0;
for (const row of db
  .prepare("select layout from app__template_versions")
  .iterate()) {
  const payload = await unpack(d1, row.layout);
  if (typeof JSON.parse(payload) !== "object")
    throw Error("Template payload missing");
  layoutCount++;
}
db.close();
console.log(
  JSON.stringify({
    branches: comparisons.length,
    checks: total,
    allow,
    deny: total - allow,
    differences,
    matchedSettings,
    staffCount,
    linkCount,
    agencyCount,
    legacyCount,
    layoutCount,
    matchedSessions,
    pages,
    items,
    templates,
    archiveReads: reads.length,
    matchedCodes,
    ownershipCases,
    forms,
    notifications,
    formReads,
    formDenials,
    photoChecks,
  }),
);
if (Object.keys(differences).length) process.exitCode = 1;
