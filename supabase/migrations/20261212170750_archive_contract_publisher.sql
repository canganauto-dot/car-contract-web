-- Project the account name from the finalized revision after applying archive access and pagination.
DO $migration$
DECLARE
 definition text:=pg_get_functiondef('public.workspace_documents(uuid,jsonb)'::regprocedure);
 marker text:=$sql$'changed',q.changed,'version',q.version,'revision',q.revision,'seller',q.seller,$sql$;
BEGIN
 IF strpos(definition,marker)=0 THEN RAISE EXCEPTION 'Unexpected archive row projection'; END IF;
 EXECUTE replace(definition,marker,marker||$sql$
    'publisher',CASE WHEN mode='archive' AND p->>'collection' IS DISTINCT FROM 'letters' THEN (
      SELECT employee.display_name FROM app.revisions revision
      JOIN app.employees employee ON employee.id=revision.finalized_by
      WHERE revision.id=q.revision
    ) END,$sql$);
END $migration$;
