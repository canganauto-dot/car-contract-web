CREATE OR REPLACE FUNCTION public.contract_archive(actor uuid,action text,p jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE company uuid; c app.contracts; w contract_private.workspace_records; data jsonb:=p->'data';
BEGIN
 IF action='list' THEN RETURN contract_private.workspace_archive(actor,action,p); END IF;
 SELECT id INTO company FROM app.companies WHERE code=p->>'company' AND active;
 IF actor IS NULL OR NOT contract_private.is_member(company,actor) THEN RAISE insufficient_privilege; END IF;
 -- All workspace writes acquire this reservation first, including correction/issue and PDF publication.
 PERFORM 1 FROM contract_private.reservations WHERE client_key=p->>'record' AND company_id=company FOR UPDATE;
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 SELECT * INTO c FROM app.contracts WHERE client_key=p->>'record' AND company_id=company;
 IF c.archive_removed_at IS NOT NULL THEN RAISE insufficient_privilege; END IF;
 IF action='remove_issued' THEN
  IF c.current_revision_id IS NULL OR NOT contract_private.is_admin(company,actor) THEN RAISE insufficient_privilege; END IF;
  SELECT * INTO STRICT w FROM contract_private.workspace_records WHERE client_key=c.client_key FOR UPDATE;
  -- These are expected business conflicts. PostgREST returns HTTP 409 without
  -- logging a database exception or inviting a retry of the same stale request.
  IF w.draft IS NOT NULL OR c.current_revision_id IS DISTINCT FROM (p->>'revision')::uuid
     OR w.version IS DISTINCT FROM (p->>'version')::bigint THEN
   PERFORM set_config('response.status','409',true);
   RETURN jsonb_build_object('code',CASE WHEN w.draft IS NOT NULL THEN 'archive_open_draft' ELSE 'archive_stale' END);
  END IF;
  -- The contracts audit trigger requires the verified actor in this transaction.
  PERFORM set_config('contract.actor_id',actor::text,true);
  UPDATE app.contracts SET archive_removed_at=now() WHERE id=c.id;
  UPDATE contract_private.workspace_records SET version=version+1 WHERE client_key=c.client_key;
  INSERT INTO app.audit_events(company_id,branch_id,actor_id,action,entity_type,entity_id,detail)
  VALUES(company,c.branch_id,actor,action,'contracts',c.id::text,jsonb_build_object('revision',c.current_revision_id));
  RETURN jsonb_build_object('version',w.version+1);
 END IF;
 IF action IN ('draft','issue') AND NOT contract_private.can_transfer(company,actor) THEN
  IF data->>'standaloneBook'='0' OR action='issue' AND (data->>'cashTransferLetter'='true' OR data->>'externalTransferLetter'='true' OR data->>'exchangeTransferLetter'='true' OR data->'verificationCodes'?'0') THEN RAISE insufficient_privilege; END IF;
  IF action='issue' THEN p:=jsonb_set(p,'{data,transferExcluded}','true'); END IF;
 END IF;
 IF action='read' THEN
  RETURN contract_private.workspace_archive(actor,action,p)||jsonb_build_object('transferExcluded',coalesce((
   SELECT custom_fields->'transferExcluded'='true'::jsonb FROM app.revisions WHERE contract_id=c.id AND id=(p->>'revision')::uuid),false));
 END IF;
 RETURN contract_private.workspace_archive(actor,action,p);
END $$;
