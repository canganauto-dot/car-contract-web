// cf_payload is shared by content, not owned by a layout. Only collect known
// retired design digests, and only after checking all remaining pointer fields.
const sources = {
  contract_private__print_layouts: "settings",
  contract_private__print_seeds: "settings",
  contract_private__issued_forms: "fields",
  contract_private__sales_forms: "data",
  contract_private__form_history: "snapshot",
  contract_private__form_photos: "jpeg",
  contract_private__workspace_records: "draft deleted_draft",
  contract_private__approvals: "payload",
  contract_private__trash: "payload",
  contract_private__ownership_letter_content: "fields",
  contract_private__transfer_qr_changes: "payload",
  contract_private__agency_batches: "print_rows request_text",
  app__revisions: "custom_fields company_snapshot print_options legacy_import",
  app__template_versions: "layout field_schema",
  app__companies: "brand_profile",
  public__ownership_qr: "details hidden_keys",
  cf_bank_catalog: "banks",
  app__audit_events: "detail",
};

export const discardUnusedDesigns = `DELETE FROM cf_payload
  WHERE digest IN (SELECT value FROM json_each(?))
  ${Object.entries(sources).flatMap(([table, names]) =>
    names.split(" ").map(col => `AND digest NOT IN (
      SELECT lower(hex(substr(${col},6))) FROM ${table}
      WHERE typeof(${col})='blob' AND length(${col})=37 AND substr(${col},1,4)=X'FF424B31')`)
  ).join("\n")}`;

export const pruneVersions = `DELETE FROM app__template_versions AS v
  WHERE v.version < (SELECT max(n.version) FROM app__template_versions n WHERE n.template_id=v.template_id)
  AND NOT EXISTS (SELECT 1 FROM app__revisions r WHERE r.template_version_id=v.id)
  AND NOT EXISTS (SELECT 1 FROM app__template_assets a WHERE a.template_version_id=v.id)`;

// Runs in the same guarded D1 batch as publication. No archived content,
// sales forms or signed files are rewritten when a template changes.
export async function keepCurrentEdition(db, jobs, ids, root, change, key, digest) {
  const companies = JSON.stringify(ids);
  const group = "company_id IN (SELECT value FROM json_each(?))";
  const template = "SELECT id FROM app__templates WHERE company_id=? AND template_key=?";
  const { results } = await db.prepare(`
    SELECT DISTINCT lower(hex(substr(settings,6))) AS hash
    FROM contract_private__print_layouts WHERE ${group} AND typeof(settings)='blob'
    UNION SELECT lower(hex(substr(layout,6))) FROM app__template_versions
      WHERE template_id IN (${template}) AND typeof(layout)='blob'
    UNION SELECT lower(hex(substr(brand_profile,6))) FROM app__companies
      WHERE id IN (SELECT value FROM json_each(?)) AND typeof(brand_profile)='blob'
    UNION SELECT lower(hex(substr(settings,6))) FROM contract_private__print_seeds
      WHERE typeof(settings)='blob' AND build<>(SELECT build FROM contract_private__print_seeds ORDER BY registered_at DESC LIMIT 1)
  `).bind(companies, root, change.scope ?? null, companies).all();
  jobs.push(
    db.prepare(`UPDATE app__revisions SET print_layout_digest=NULL
      WHERE ${group} AND print_layout_digest IS NOT NULL AND print_layout_digest<>?`).bind(companies, digest),
    db.prepare(`DELETE FROM contract_private__print_editions WHERE ${group} AND version_key<>?`).bind(companies, key),
    db.prepare(`DELETE FROM contract_private__print_layouts WHERE ${group} AND digest<>?`).bind(companies, digest),
    db.prepare(`DELETE FROM contract_private__print_seeds WHERE build<>?
      AND NOT EXISTS(SELECT 1 FROM contract_private__print_editions e
        WHERE substr(e.version_key,1,length(build)+1)=build||':')`).bind(key.split(":")[0]),
  );
  if (change.scope)
    jobs.push(db.prepare(`${pruneVersions} AND v.template_id IN (${template})`).bind(root, change.scope));
  const hashes = results.map(row => row.hash).filter(hash => /^[0-9a-f]{64}$/.test(hash));
  if (hashes.length)
    jobs.push(db.prepare(discardUnusedDesigns).bind(JSON.stringify(hashes)));
}
