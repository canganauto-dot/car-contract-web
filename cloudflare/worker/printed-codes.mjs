// Match the original print before preparing a replacement or taking an undo
// snapshot. Only older pages lacking an explicit reference use a sheet lookup.
export async function printedCodes(db, brand, branch, record, old, data) {
  const selected = Object.fromEntries(
    Object.entries(data.verificationCodes ?? {})
      .filter(([, v]) => v?.id)
      .map(([page, v]) => [page, v.id]),
  );
  const scope =
    old.kind === "letter"
      ? "book:" + data.standaloneBook
      : "contract:" + (data.templateId || data.contractType || old.kind);
  const { results } = await db
    .prepare(
      `
    WITH active AS (
      SELECT id,sheet_key,issued_at FROM public__ownership_qr
      WHERE company=? AND branch_id=? AND record_key=? AND archive_removed_at IS NULL
    ), selected AS (SELECT key AS page,value AS code FROM json_each(?)),
    transfer AS (
      SELECT CAST(t.page_id AS TEXT) AS page FROM contract_private__transfer_prints t
      WHERE t.revision_id=? AND NOT EXISTS (
        SELECT 1 FROM contract_private__removed_transfer_units h WHERE h.unit_id=t.entry_id)
    ), refs AS (
      SELECT page,code FROM selected
      UNION ALL
      SELECT page,(SELECT id FROM active
        WHERE sheet_key=?||'/'||page OR (page='0' AND sheet_key IS NULL)
        ORDER BY issued_at DESC,id LIMIT 1)
      FROM transfer WHERE page NOT IN (SELECT page FROM selected)
    )
    SELECT q.id,q.details,l.fields letter,q.sheet_key sheet,q.fingerprint,
      q.ownership_letter,q.revision,q.app_only,q.approved,refs.page,
      refs.page IN (SELECT page FROM transfer) AS transfer
    FROM refs JOIN active ON active.id=refs.code
    JOIN public__ownership_qr q ON q.id=active.id
    LEFT JOIN contract_private__ownership_letter_content l ON l.id=q.id
    ORDER BY CAST(refs.page AS INTEGER)`,
    )
    .bind(
      brand,
      branch,
      record,
      JSON.stringify(selected),
      old.current_revision_id,
      scope,
    )
    .all();
  return { scope, codes: results };
}
