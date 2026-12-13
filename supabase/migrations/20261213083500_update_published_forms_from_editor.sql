-- A contract clerk may update the published form for an editable contract.
-- Keep direct corrections, rejected forms and private drafts under their existing rules.
CREATE FUNCTION contract_private.can_correct_editor_form(
 actor uuid, f contract_private.sales_forms, editor_record text
) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce(f.published IS NOT NULL AND f.rejected_at IS NULL AND f.removed_at IS NULL
  AND f.contract_key=editor_record AND contract_private.can_branch(f.company_id,f.branch_id,actor)
  AND EXISTS(
   SELECT FROM contract_private.reservations r
   LEFT JOIN app.contracts c USING(client_key)
   LEFT JOIN contract_private.workspace_records w USING(client_key)
   WHERE r.client_key=editor_record
    AND contract_private.same_work_branch(f.branch_id,r.branch_id)
    AND contract_private.can_branch(r.company_id,r.branch_id,actor)
    AND contract_private.department(r.company_id,actor) IN ('contracts','management')
    AND NOT EXISTS(SELECT FROM contract_private.repeat_contracts x WHERE x.client_key=r.client_key)
    AND coalesce(c.kind,'')<>'letter' AND coalesce(w.draft->>'standaloneBook','') IN ('','false')
    AND c.archive_removed_at IS NULL
    AND (c.current_revision_id IS NOT NULL AND
          (contract_private.department(r.company_id,actor)='contracts' OR contract_private.can_manage(r.company_id,r.branch_id,actor))
         OR c.current_revision_id IS NULL AND w.draft_removed_at IS NULL AND coalesce(w.draft_owner,r.assigned_by)=actor)
  ),false)
$$;
REVOKE ALL ON FUNCTION contract_private.can_correct_editor_form(uuid,contract_private.sales_forms,text)
 FROM PUBLIC,anon,authenticated,service_role;

DO $update$
DECLARE src text; marker text;
BEGIN
 src:=pg_get_functiondef('contract_private.editor_form(uuid,text,jsonb)'::regprocedure);
 marker:='AND (f.id IS NULL OR (f.editor_origin AND';
 IF strpos(src,marker)=0 THEN RAISE EXCEPTION 'Unexpected editor publication eligibility'; END IF;
 src:=replace(src,marker,'AND (f.id IS NULL OR contract_private.can_correct_editor_form(actor,f,reservation.client_key) OR (f.editor_origin AND');
 marker:='payload:=(p->''data'')-''formPhotos''-''formSellerName'';';
 IF strpos(src,marker)=0 THEN RAISE EXCEPTION 'Unexpected editor form payload'; END IF;
 src:=replace(src,marker,marker||'
 IF doc.current_revision_id IS NOT NULL THEN
  PERFORM contract_private.authorize_archive_editor(reservation.company_id,reservation.branch_id,actor);
  IF p?''editorRevision'' AND (p->>''editorRevision'')::uuid IS DISTINCT FROM doc.current_revision_id THEN
   RAISE SQLSTATE ''PT409'' USING MESSAGE=''The archive revision has changed'';
  END IF;
 END IF;
 IF f.published IS NOT NULL THEN
  -- Changing the contract must not reassign the existing published form.
  payload:=(payload-''formSellerId'')||(CASE WHEN f.data?''formSellerId'' THEN jsonb_build_object(''formSellerId'',f.data->''formSellerId'') ELSE ''{}''::jsonb END);
 END IF;');
 -- Keep the ordinary history, notification and photo rules in the form dispatcher.
 marker:='args||jsonb_build_object(''version'',coalesce(f.version,(result->>''version'')::bigint))';
 IF strpos(src,marker)=0 THEN RAISE EXCEPTION 'Unexpected editor form dispatch'; END IF;
 EXECUTE replace(src,marker,'args||jsonb_build_object(''_linkedEditorRecord'',reservation.client_key,''version'',coalesce(f.version,(result->>''version'')::bigint))');

 src:=pg_get_functiondef('contract_private.sales_before_inbox(uuid,text,jsonb)'::regprocedure);
 marker:='ELSIF action=''form_correct'' AND NOT(admin_ok OR (mgr AND f.rejected_at IS NOT NULL)';
 IF strpos(src,marker)=0 THEN RAISE EXCEPTION 'Unexpected form correction eligibility'; END IF;
 EXECUTE replace(src,marker,marker||' OR contract_private.can_correct_editor_form(actor,f,p->>''_linkedEditorRecord'')');
END $update$;
