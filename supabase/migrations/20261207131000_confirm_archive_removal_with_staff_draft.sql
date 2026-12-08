-- Keep issued revisions and retain a closed correction in workspace_records.deleted_draft.
-- The existing reservation lock, revision/version checks, branch authorization and audit
-- run in the same transaction for documents and standalone ownership books.
DO $migration$
DECLARE
 archive text:=pg_get_functiondef('contract_private.archive_before_repeat(uuid,text,jsonb)'::regprocedure);
 ownership text:=pg_get_functiondef('public.workspace_tools(uuid,text,jsonb)'::regprocedure);
 guard text:=$before$  IF w.draft IS NOT NULL AND (w.draft_owner IS DISTINCT FROM actor OR p->'discardOwnDraft' IS DISTINCT FROM 'true'::jsonb) THEN
   PERFORM set_config('response.status','409',true);
   RETURN '{"code":"archive_open_draft"}'::jsonb;
  END IF;
$before$;
 audit text:=$before$'discardedOwnDraft',w.draft IS NOT NULL$before$;
 forward text:=$before$'discardOwnDraft',p->'discardOwnDraft'='true'::jsonb AND p->>'documentVersion' IS NOT NULL$before$;
BEGIN
 IF strpos(archive,guard)=0 OR strpos(archive,audit)=0 OR strpos(ownership,forward)=0 THEN
  RAISE EXCEPTION 'Unexpected archive removal function definitions';
 END IF;
 archive:=replace(archive,guard,$after$  IF p->>'closeDraftVersion' IS NOT NULL AND p->'closeDraftVersion' IS DISTINCT FROM to_jsonb(w.version) THEN
   PERFORM set_config('response.status','409',true);
   RETURN '{"code":"archive_stale"}'::jsonb;
  END IF;
  IF w.draft IS NOT NULL THEN
   IF w.draft_owner IS DISTINCT FROM actor AND contract_private.can_manage(company,c.branch_id,actor) THEN
    -- The manager consents to closing the exact draft shown by the previous request.
    IF p->'closeDraftVersion' IS DISTINCT FROM to_jsonb(w.version) THEN
     PERFORM set_config('response.status','409',true);
     RETURN jsonb_build_object('code','archive_confirm_draft','version',w.version);
    END IF;
   ELSIF w.draft_owner IS DISTINCT FROM actor OR p->'discardOwnDraft' IS DISTINCT FROM 'true'::jsonb THEN
    PERFORM set_config('response.status','409',true);
    RETURN '{"code":"archive_open_draft"}'::jsonb;
   END IF;
  END IF;
$after$);
 EXECUTE replace(archive,audit,$after$'discardedOwnDraft',w.draft IS NOT NULL AND w.draft_owner IS NOT DISTINCT FROM actor,
    'closedDraftOwner',CASE WHEN w.draft IS NOT NULL THEN w.draft_owner END,
    'closedDraftVersion',CASE WHEN w.draft IS NOT NULL THEN w.version END$after$);
 EXECUTE replace(ownership,forward,$after$'discardOwnDraft',p->'discardOwnDraft'='true'::jsonb AND p->>'documentVersion' IS NOT NULL,
   'closeDraftVersion',CASE WHEN p->>'archiveRevision' IS NOT NULL THEN p->'closeDraftVersion' END$after$);
END $migration$;
