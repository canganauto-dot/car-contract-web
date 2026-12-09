-- A direct contract and its electronic sales form share a reservation. Forms
-- originally converted into contracts retain their own publication workflow.
ALTER TABLE contract_private.sales_forms ADD COLUMN editor_origin boolean NOT NULL DEFAULT false;
UPDATE contract_private.sales_forms f SET editor_origin=true
WHERE f.contract_key IS NOT NULL
 AND EXISTS (SELECT FROM app.contracts c WHERE c.client_key=f.contract_key AND c.current_revision_id IS NOT NULL)
 AND NOT EXISTS (SELECT FROM app.audit_events a WHERE a.action='form_convert' AND a.entity_type='sales_forms' AND a.entity_id=f.id::text);

CREATE FUNCTION contract_private.editor_form(actor uuid, op text, p jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
 reservation contract_private.reservations; workspace contract_private.workspace_records;
 doc app.contracts; f contract_private.sales_forms; args jsonb; payload jsonb; result jsonb;
 writing boolean:=op='form_publish'; available boolean; company uuid; id_to_save uuid;
BEGIN
 SELECT id INTO company FROM app.companies WHERE active AND code=p->>'company';
 IF coalesce(contract_private.department(company,actor),'') NOT IN ('contracts','management')
 THEN RAISE insufficient_privilege; END IF;
 SELECT r.* INTO reservation FROM contract_private.reservations r WHERE r.company_id=company AND r.client_key=p->>'editorRecord';
 IF NOT FOUND OR NOT contract_private.can_branch(company,reservation.branch_id,actor) THEN RAISE insufficient_privilege; END IF;
 IF writing THEN
  PERFORM contract_private.authorize_write(company,reservation.branch_id,actor,false);
  -- Issuance takes this same lock before creating the private electronic form.
  SELECT r.* INTO STRICT reservation FROM contract_private.reservations r WHERE r.company_id=company AND r.client_key=p->>'editorRecord' FOR UPDATE;
  IF NOT contract_private.can_branch(company,reservation.branch_id,actor) THEN RAISE insufficient_privilege; END IF;
 END IF;
 SELECT w.* INTO workspace FROM contract_private.workspace_records w WHERE w.client_key=reservation.client_key;
 SELECT c.* INTO doc FROM app.contracts c WHERE c.client_key=reservation.client_key;
 IF doc.archive_removed_at IS NOT NULL OR (doc.current_revision_id IS NULL AND
    (workspace.draft_removed_at IS NOT NULL OR coalesce(workspace.draft_owner,reservation.assigned_by)<>actor))
 THEN RAISE insufficient_privilege; END IF;
 IF writing THEN
  SELECT s.* INTO f FROM contract_private.sales_forms s WHERE s.contract_key=reservation.client_key FOR UPDATE;
 ELSE
  SELECT s.* INTO f FROM contract_private.sales_forms s WHERE s.contract_key=reservation.client_key;
 END IF;
 available:=coalesce(doc.kind,'')<>'letter' AND coalesce(workspace.draft->>'standaloneBook','') IN ('','false')
  AND NOT EXISTS(SELECT FROM contract_private.repeat_contracts x WHERE x.client_key=reservation.client_key)
  AND (f.id IS NULL OR (f.editor_origin AND f.company_id=company AND f.branch_id=reservation.branch_id AND f.removed_at IS NULL AND
    ((f.author=actor AND f.rejected_at IS NULL) OR (f.published IS NOT NULL AND
      (contract_private.is_admin(company,actor) OR (f.rejected_at IS NOT NULL AND contract_private.can_manage(company,f.branch_id,actor)))))));
 IF NOT available THEN
  IF writing THEN RAISE insufficient_privilege; END IF;
  RETURN '{"available":false}';
 END IF;
 IF NOT writing THEN
  RETURN jsonb_build_object('available',true,'published',f.published IS NOT NULL,'version',coalesce(f.version,0));
 END IF;
 payload:=(p->'data')-'formPhotos'-'formSellerName';
 IF jsonb_typeof(payload) IS DISTINCT FROM 'object' OR coalesce(payload->>'contractType','') NOT IN ('installment','cash','external','exchange') OR
    (doc.current_revision_id IS NULL AND (workspace.draft IS NULL OR workspace.draft->>'contractType' IS DISTINCT FROM payload->>'contractType'))
 THEN RAISE invalid_parameter_value; END IF;
 IF f.published IS NOT NULL AND f.rejected_at IS NULL AND
    (f.data-'companyId'-'formPhotos'-'formSellerName')=payload THEN
  RETURN jsonb_build_object('available',true,'published',true,'unchanged',true,'version',f.version);
 END IF;
 IF (p->>'version')::bigint IS DISTINCT FROM coalesce(f.version,0) THEN
  RAISE SQLSTATE 'PT409' USING MESSAGE='The electronic form changed; review before publishing again';
 END IF;
 id_to_save:=coalesce(f.id,gen_random_uuid());
 args:=jsonb_build_object('company',p->>'company','branch',reservation.branch_name,'id',id_to_save,'data',payload);
 IF f.id IS NULL THEN
  result:=public.sales_forms(actor,'form_save',args||'{"version":0}');
  UPDATE contract_private.sales_forms SET contract_key=reservation.client_key,editor_origin=true WHERE id=id_to_save;
 END IF;
 result:=public.sales_forms(actor,CASE WHEN f.published IS NULL THEN 'form_publish' ELSE 'form_correct' END,
         args||jsonb_build_object('version',coalesce(f.version,(result->>'version')::bigint)));
 RETURN result||'{"available":true,"published":true}';
END $$;
REVOKE ALL ON FUNCTION contract_private.editor_form(uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;

DO $migration$
DECLARE definition text; marker text;
BEGIN
 definition:=pg_get_functiondef('public.sales_forms(uuid,text,jsonb)'::regprocedure);
 marker:=$old$IF action IN ('form_publish','form_correct') THEN$old$;
 IF strpos(definition,marker)=0 THEN RAISE EXCEPTION 'Unexpected form dispatcher'; END IF;
 EXECUTE replace(definition,marker,$new$IF p?'editorRecord' AND action IN ('form_read','form_publish') THEN
  RETURN contract_private.editor_form(actor,action,p);
 END IF;
 $new$||marker);

 definition:=pg_get_functiondef('public.contract_archive(uuid,text,jsonb)'::regprocedure);
 marker:='SET contract_key=doc.client_key WHERE id=form_id';
 IF strpos(definition,marker)=0 THEN RAISE EXCEPTION 'Unexpected archived form link'; END IF;
 EXECUTE replace(definition,marker,'SET contract_key=doc.client_key,editor_origin=true WHERE id=form_id');

 definition:=pg_get_functiondef('contract_private.sales_before_inbox(uuid,text,jsonb)'::regprocedure);
 marker:=$old$ELSIF action='form_correct' AND NOT(admin_ok OR (mgr AND f.rejected_at IS NOT NULL)) THEN$old$;
 IF strpos(definition,marker)=0 THEN RAISE EXCEPTION 'Unexpected correction policy'; END IF;
 EXECUTE replace(definition,marker,$new$ELSIF action='form_correct' AND NOT(admin_ok OR (mgr AND f.rejected_at IS NOT NULL)
    OR (f.editor_origin AND f.author=actor AND f.rejected_at IS NULL AND contract_private.department(src.id,actor) IN ('contracts','management')
        AND EXISTS(SELECT FROM contract_private.reservations r LEFT JOIN app.contracts c USING(client_key)
                   LEFT JOIN contract_private.workspace_records w USING(client_key)
                   WHERE r.client_key=f.contract_key AND r.company_id=f.company_id AND r.branch_id=f.branch_id
                   AND c.archive_removed_at IS NULL AND (c.current_revision_id IS NOT NULL OR
                       (w.draft_removed_at IS NULL AND coalesce(w.draft_owner,r.assigned_by)=actor))))) THEN$new$);
END $migration$;
