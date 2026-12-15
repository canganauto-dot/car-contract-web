-- A QR can be reserved while the print dialog is still open. It is not proof
-- that the paper was issued. Keep older independent codes and signed scans
-- available without treating an unconfirmed reservation as an archive entry.
CREATE FUNCTION contract_private.archive_transfer_visible(record_key text, revision uuid, signed_scan bigint)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT revision IS NOT NULL OR signed_scan IS NOT NULL OR NOT EXISTS (
   SELECT FROM contract_private.reservations a WHERE a.client_key=record_key
 )
$$;
REVOKE ALL ON FUNCTION contract_private.archive_transfer_visible(text,uuid,bigint)
 FROM PUBLIC,anon,authenticated,service_role;

-- Filter before pagination, and apply the same rule to direct opens. File
-- retrieval already requires a committed scan or a finalized revision.
DO $migration$
DECLARE src text; marker text;
BEGIN
 src:=pg_get_functiondef('contract_private.ownership_archive(uuid,text,jsonb)'::regprocedure);
 marker:='WHERE contract_private.permission_scope(t.company_id)=contract_private.permission_scope(requested_company)';
 IF cardinality(string_to_array(src,marker))<>2 THEN RAISE EXCEPTION 'Missing transfer list scope'; END IF;
 src:=replace(src,marker,marker||$sql$
    AND contract_private.archive_transfer_visible(t.record,t.revision_id,attachment.version_id)$sql$);
 marker:=$sql$IF action<>'ownership_open' THEN RAISE invalid_parameter_value; END IF;$sql$;
 IF cardinality(string_to_array(src,marker))<>2 THEN RAISE EXCEPTION 'Missing transfer preview'; END IF;
 EXECUTE replace(src,marker,marker||$sql$
 IF NOT contract_private.archive_transfer_visible(u.record,u.revision_id,scan.version_id)
 THEN RAISE insufficient_privilege; END IF;$sql$);

 -- Older clients request the QR-only listing. A superseded code must not
 -- create an additional listing for an already archived transfer.
 src:=pg_get_functiondef('contract_private.workspace_archive_tools(uuid,text,jsonb)'::regprocedure);
 marker:='AND o.archive_removed_at IS NULL AND o.ownership_letter AND contract_private.permission_scope(co.id)=root_id';
 IF cardinality(string_to_array(src,marker))<>2 THEN RAISE EXCEPTION 'Missing legacy transfer list'; END IF;
 EXECUTE replace(src,marker,marker||$sql$
    AND (NOT EXISTS (SELECT FROM contract_private.reservations a WHERE a.client_key=o.record_key)
      OR EXISTS (SELECT FROM contract_private.transfer_register t
        LEFT JOIN LATERAL contract_private.latest_transfer_scan(t) attachment ON true
        WHERE t.id=o.id AND t.company_id=co.id AND t.branch_id=b.id
          AND contract_private.archive_transfer_visible(t.record,t.revision_id,attachment.version_id)))$sql$);
END $migration$;
