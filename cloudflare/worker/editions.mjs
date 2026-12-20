import { layouts } from "./layouts.mjs";
import { jsonObject } from "./data.mjs";
import { hashBytes, packText } from "./print-layout.mjs";
import { expect } from "./transaction.mjs";
import { Conflict } from "./management.mjs";

// Rebuild from the registered seed, never a browser-supplied design bundle.
// All statements commit together with the new head or none of them do.
export async function prepareEdition(
  db,
  actor,
  root,
  code,
  revision,
  jobs,
  change = {},
) {
  const seed = await db
    .prepare(
      "SELECT build,settings FROM contract_private__print_seeds ORDER BY registered_at DESC LIMIT 1",
    )
    .first();
  if (!seed || (change.build && change.build !== seed.build))
    throw new Conflict();
  const { config, hashes } = await jsonObject(db, seed.settings);
  if (!config?.design || !hashes) throw new Conflict();
  const heads = await layouts(db, actor, { company: code, layoutVersions: {} });
  jobs.unshift(
    expect(
      db,
      "coalesce((SELECT revision FROM contract_private__layout_heads WHERE company_id=?),'0')=?",
      root,
      heads.revision,
    ),
    expect(
      db,
      "(SELECT build FROM contract_private__print_seeds ORDER BY registered_at DESC LIMIT 1)=?",
      seed.build,
    ),
  );
  if (change.scope) heads.layouts[change.scope] = change;
  const design = config.design,
    pages = (design.documentLayouts ||= {});
  config.extraPages ||= [];
  config.letterTemplates ||= [];
  for (const [scope, record] of Object.entries(heads.layouts)) {
    let layout = record.layout;
    if (scope === "contract:template-catalog") {
      layout = {
        pages: [],
        retiredTemplates: layout.retiredTemplates || [],
        retiredAt: layout.retiredAt || {},
        bookColors: layout.bookColors || {},
        variableRules: layout.variableRules,
      };
    } else if (record.baseHash !== (hashes[scope] ?? hashes["*"])) {
      if (scope === change.scope) throw new Conflict();
      continue;
    }
    pages[scope] = layout;
    for (const page of layout.pages || []) {
      if (page.addedFor) continue;
      const { id, name } = page;
      if (id > 8 && !config.extraPages.some((p) => p.id === id))
        config.extraPages.push({ id, name });
      if (
        id >= 12000 &&
        scope === "book:" + id &&
        !config.letterTemplates.some((p) => p.id === id)
      )
        config.letterTemplates.push({ id, name, body: "" });
    }
    if (scope.startsWith("contract:template-")) {
      const item = layout.contractTemplates?.find(
        (t) => "contract:" + t.id === scope,
      );
      if (
        item &&
        !(design.contractTemplates ||= []).some((t) => t.id === item.id)
      )
        design.contractTemplates.push(item);
    }
  }
  const { results } = await db
    .prepare(
      `SELECT id,code,name,brand_profile FROM app__companies
    WHERE active AND (id=? OR (shared_brand AND (SELECT shared_brand FROM app__companies WHERE id=?)))`,
    )
    .bind(root, root)
    .all();
  if (change.brand && !results.some((x) => x.id === change.dest))
    results.push({ id: change.dest, code: change.brand.id });
  results.sort((a, b) =>
    a.code === b.code
      ? 0
      : a.code === "bakheet"
        ? -1
        : b.code === "bakheet"
          ? 1
          : a.code < b.code
            ? -1
            : 1,
  );
  const brands = [];
  for (const row of results) {
    const edited = row.id === change.dest;
    const base = config.companies?.find((c) => c.id === row.code) ?? {
      manager: "",
      background: "",
      values: {},
      imageValues: { headerLogo: "" },
    };
    brands.push({
      ...base,
      ...(edited ? change.brand : await jsonObject(db, row.brand_profile)),
      id: row.code,
      name: edited ? change.brand.name : row.name,
    });
  }
  if (!brands.length) throw new Conflict();
  const key = seed.build + ":" + revision;
  const settings = JSON.stringify({
    ...config,
    companies: brands,
    sharedRevision: key,
    issuedBranchOnLetters: true,
    sharedHostVersion: 1,
    setupComplete: true,
    offlineAgentConfigured: false,
  });
  const digest = await hashBytes(settings),
    packed = await packText(db, settings, jobs);
  for (const { id } of results) {
    jobs.push(
      db
        .prepare(
          "INSERT INTO contract_private__print_layouts(company_id,digest,settings) VALUES(?,?,?)",
        )
        .bind(id, digest, packed),
      db
        .prepare(
          "INSERT INTO contract_private__print_editions(company_id,version_key,digest) VALUES(?,?,?)",
        )
        .bind(id, key, digest),
    );
  }
}
