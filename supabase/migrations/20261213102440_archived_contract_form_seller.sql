-- The linked form is the source for the seller shown in the contracts register.
-- Older and directly issued contracts retain their recorded seller as a fallback.
DO $migration$
DECLARE
 definition text:=pg_get_functiondef('public.workspace_documents(uuid,jsonb)'::regprocedure);
 marker text:=$sql$coalesce(nullif(d.payload->>'formSellerName',''),contract_private.form_salesperson(f)->>'formSellerName',$sql$;
BEGIN
 IF strpos(definition,marker)=0 THEN RAISE EXCEPTION 'Unexpected archive seller projection'; END IF;
 definition:=replace(definition,marker,$sql$coalesce(contract_private.form_salesperson(f)->>'formSellerName',nullif(d.payload->>'formSellerName',''),$sql$);
 marker:=$sql$'changed',q.changed,'version',q.version,'revision',q.revision,'seller',q.seller,$sql$;
 IF strpos(definition,marker)=0 THEN RAISE EXCEPTION 'Unexpected archive row projection'; END IF;
 EXECUTE replace(definition,marker,marker||$sql$
    'organizer',CASE WHEN mode IN ('archive','links') THEN (
      SELECT coalesce(nullif(r.company_snapshot#>>'{fixed,organizer}',''),nullif(r.organizer_snapshot,''))
      FROM app.revisions r WHERE r.id=q.revision
    ) END,$sql$);
END $migration$;
