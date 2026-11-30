-- Keep the party roles with the two names in archive and draft summaries.
-- Full saved documents and finalized revisions already contain these fields.
DO $migration$
DECLARE
 definition text := pg_get_functiondef('public.workspace_documents(uuid,jsonb)'::regprocedure);
 original constant text := $fields$'buyer','externalBuyer','externalSeller',$fields$;
 expanded constant text := original || $fields$'externalBuyerCompany','externalSellerCompany',$fields$;
BEGIN
 IF strpos(definition,expanded)>0 THEN RETURN; END IF;
 IF array_length(string_to_array(definition,original),1)<>2 THEN
  RAISE EXCEPTION 'Unexpected workspace document summary projection';
 END IF;
 EXECUTE replace(definition,original,expanded);
END
$migration$;
