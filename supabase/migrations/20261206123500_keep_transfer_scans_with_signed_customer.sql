-- A scan uploaded before a transfer was first archived can be opened with its
-- original book. Retaining the QR number on a correction must not attach the
-- old customer's signature to the corrected book.
CREATE OR REPLACE FUNCTION contract_private.latest_transfer_scan(t contract_private.transfer_register)
RETURNS SETOF contract_private.transfer_scans LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT s.* FROM contract_private.transfer_scans s
 WHERE s.company_id=t.company_id AND s.branch_id=t.branch_id AND (
   (s.unit_id=t.unit_id AND s.revision_id IS NOT DISTINCT FROM t.revision_id)
   OR (s.revision_id IS NULL AND s.unit_id=t.id AND
      (t.revision_id IS NULL OR NOT EXISTS (
        SELECT FROM public.ownership_qr q WHERE q.id=t.id AND q.fingerprint LIKE 'amended:%'
      )))
 )
 ORDER BY s.version_id DESC LIMIT 1
$$;
