-- Compare the settings after finding the one layout pinned to the returned revision.
-- A settings predicate in the join can decompress every layout before checking its key.
DO $migration$
DECLARE
 definition text:=pg_get_functiondef('contract_private.archive_before_timeline(uuid,text,jsonb)'::regprocedure);
 previous text:=$sql$EXISTS(SELECT FROM app.revisions r
    JOIN contract_private.print_layouts l ON l.company_id=r.company_id AND l.digest=r.print_layout_digest
    WHERE r.id=(result->>'revision')::uuid AND l.settings=((p->'config')-ARRAY['fixed','issuedOwnershipPages','issuedBookPages']))$sql$;
 replacement text:=$sql$coalesce((SELECT l.settings=((p->'config')-ARRAY['fixed','issuedOwnershipPages','issuedBookPages'])
    FROM app.revisions r JOIN contract_private.print_layouts l ON l.company_id=r.company_id AND l.digest=r.print_layout_digest
    WHERE r.id=(result->>'revision')::uuid),false)$sql$;
BEGIN
 IF strpos(definition,previous)=0 THEN RAISE EXCEPTION 'Unexpected archive layout comparison'; END IF;
 EXECUTE replace(definition,previous,replacement);
END $migration$;
