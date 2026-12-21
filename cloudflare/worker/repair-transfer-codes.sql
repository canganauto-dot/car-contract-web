-- Early Cloudflare releases classified built-in transfer scans as ordinary
-- codes. Use the exact printed id, not the last code generated for that car.
-- A contract may keep its QR map in the frozen form's revision index.
-- Safe to repeat. Do not create, approve, unlock or reissue any code here.
UPDATE public__ownership_qr SET ownership_letter=1, revision=revision+1
WHERE ownership_letter=0 AND archive_removed_at IS NULL AND id IN (
  SELECT q.id
  FROM public__ownership_qr q
  JOIN cf_current_prints p ON p.company=q.company AND p.branch_id=q.branch_id AND p.record=q.record_key
  JOIN contract_private__transfer_prints t ON t.revision_id=p.revision_id AND t.page_id IN (0,12001)
  LEFT JOIN cf_revision_index ix ON ix.revision_id=p.revision_id
  WHERE q.ownership_letter=0 AND q.archive_removed_at IS NULL AND p.archive_removed_at IS NULL
    AND NOT EXISTS(SELECT 1 FROM contract_private__removed_transfer_units h WHERE h.unit_id=t.entry_id)
    AND q.id=coalesce(
      json_extract(p.codes,'$."'||t.page_id||'".id'),
      json_extract(ix.fields,'$.verificationCodes."'||t.page_id||'".id'))
    AND q.sheet_key=(CASE WHEN p.kind='letter' THEN 'book:'||p.book
      ELSE 'contract:'||coalesce(nullif(json_extract(ix.fields,'$.templateId'),''),p.kind) END)||'/'||t.page_id
);
