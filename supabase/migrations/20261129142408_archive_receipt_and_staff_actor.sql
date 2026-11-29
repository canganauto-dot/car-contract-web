-- Preserve the actor for the staff audit trigger, including a self-rename in a fresh request.
CREATE OR REPLACE FUNCTION public.contract_staff_assignment(actor uuid,action text,p jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE company uuid; emp uuid:=(p->>'target')::uuid; previous text; label text; handle text:=lower(trim(p->>'username')); result jsonb;
BEGIN
 SELECT id INTO company FROM app.companies WHERE code=p->>'company' AND active;
 IF company IS NULL OR emp IS NULL OR actor IS NULL OR (actor=emp) IS DISTINCT FROM (action='rename_self') OR NOT contract_private.is_admin(company,actor) THEN RAISE insufficient_privilege; END IF;
 PERFORM set_config('contract.actor_id',actor::text,true);
 IF action='create' AND p->>'requestId' IS NOT NULL AND handle IS NULL THEN SELECT subject INTO handle FROM contract_private.approvals WHERE id=(p->>'requestId')::uuid AND company_id=company AND kind='access' AND state='pending'; END IF;
 IF handle IS NULL OR handle !~ '^[a-z0-9][a-z0-9_.-]{2,39}$' THEN RAISE invalid_parameter_value; END IF;
 IF length(trim(coalesce(p->>'name',''))) NOT BETWEEN 1 AND 120 THEN RAISE invalid_parameter_value; END IF;
 IF action IN ('update','rename_self') THEN
  IF action='rename_self' THEN
   PERFORM 1 FROM app.company_memberships WHERE company_id=company AND employee_id=actor AND version=(p->>'version')::bigint FOR UPDATE;
   IF NOT FOUND THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'Request conflicts with the current state.'; END IF;
  END IF;
  SELECT h.username,e.display_name INTO STRICT previous,label FROM contract_private.handles h JOIN app.employees e ON e.id=h.employee WHERE h.employee=emp FOR UPDATE;
  IF previous<>handle OR label IS DISTINCT FROM trim(p->>'name') THEN
   IF EXISTS(SELECT FROM app.company_memberships m WHERE m.employee_id=emp AND NOT contract_private.is_admin(m.company_id,actor)) THEN RAISE insufficient_privilege; END IF;
   UPDATE contract_private.handles SET username=handle WHERE employee=emp;
   UPDATE app.employees SET display_name=trim(p->>'name') WHERE id=emp;
   INSERT INTO app.audit_events(company_id,actor_id,action,entity_type,entity_id,detail)
   VALUES(company,actor,'rename_staff','employees',emp::text,jsonb_build_object('formerUsername',previous,'username',handle,'formerName',label,'name',trim(p->>'name')));
  END IF;
 END IF;
 IF action='rename_self' THEN
  UPDATE app.company_memberships SET version=version+1 WHERE employee_id=actor;
  RETURN 'true';
 END IF;
 result:=contract_private.assign_workspace_staff(actor,action,p||jsonb_build_object('username',handle));
 IF p?'canTransfer' THEN
  IF jsonb_typeof(p->'canTransfer') IS DISTINCT FROM 'boolean' THEN RAISE invalid_parameter_value; END IF;
  INSERT INTO contract_private.transfer_permissions VALUES(contract_private.permission_scope(company),emp,(p->>'canTransfer')::boolean)
  ON CONFLICT(workspace,employee) DO UPDATE SET allowed=EXCLUDED.allowed;
  INSERT INTO app.audit_events(company_id,actor_id,action,entity_type,entity_id,detail)
  VALUES(company,actor,'transfer_permission','employees',emp::text,jsonb_build_object('allowed',p->'canTransfer'));
 END IF;
 RETURN result;
END $$;

-- The archive receipt and preview report the authoritative attachment state for this revision.
CREATE OR REPLACE FUNCTION public.contract_archive(actor uuid,action text,p jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE company uuid; c app.contracts; w contract_private.workspace_records; data jsonb:=p->'data'; result jsonb; rid uuid;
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
 result:=contract_private.workspace_archive(actor,action,p);
 IF action NOT IN ('read','issue') THEN RETURN result; END IF;
 rid:=CASE WHEN action='read' THEN (p->>'revision')::uuid ELSE (result->>'revision')::uuid END;
 RETURN result||coalesce((SELECT jsonb_build_object(
   'signed',EXISTS(SELECT FROM app.documents z WHERE z.revision_id=r.id AND z.purpose='signed_pdf'),
   'issuedAt',r.finalized_at,'transferExcluded',coalesce(r.custom_fields->'transferExcluded'='true'::jsonb,false))
   FROM app.revisions r JOIN app.contracts doc ON doc.id=r.contract_id
   WHERE r.id=rid AND doc.company_id=company AND doc.client_key=p->>'record'),'{}'::jsonb);
END $$;
