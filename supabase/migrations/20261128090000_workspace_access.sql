-- Archive removal retains issued numbers, signed originals, and immutable revisions.
ALTER TABLE app.contracts ADD COLUMN archive_removed_at timestamptz;
ALTER POLICY archive_issued ON app.contracts USING(current_revision_id IS NOT NULL AND archive_removed_at IS NULL);
ALTER POLICY archive_issued ON app.revisions USING(state='finalized' AND EXISTS(
 SELECT FROM app.contracts c WHERE c.id=contract_id AND c.archive_removed_at IS NULL));

CREATE POLICY retained_receipts ON app.receipts AS RESTRICTIVE FOR SELECT TO authenticated USING(EXISTS(
 SELECT FROM app.contracts c WHERE c.id=contract_id AND c.archive_removed_at IS NULL));

-- One permission per employee and workspace. Shared trading names use the same row.
CREATE TABLE contract_private.transfer_permissions (
 workspace uuid REFERENCES app.companies, employee uuid REFERENCES app.employees,
 allowed boolean NOT NULL, PRIMARY KEY(workspace,employee)
);
ALTER TABLE contract_private.transfer_permissions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON contract_private.transfer_permissions FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION contract_private.permission_scope(c uuid) RETURNS uuid LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT CASE WHEN shared_brand THEN (SELECT id FROM app.companies WHERE code='bakheet' AND shared_brand) ELSE id END
 FROM app.companies WHERE id=c
$$;
CREATE FUNCTION contract_private.can_transfer(c uuid,u uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce(contract_private.is_admin(c,u) OR (contract_private.department(c,u)='contracts' AND coalesce(
  (SELECT allowed FROM contract_private.transfer_permissions WHERE workspace=contract_private.permission_scope(c) AND employee=u),true)),false)
$$;
ALTER FUNCTION public.contract_staff_assignment(uuid,text,jsonb) RENAME TO assign_workspace_staff;
ALTER FUNCTION public.assign_workspace_staff(uuid,text,jsonb) SET SCHEMA contract_private;
CREATE FUNCTION public.contract_staff_assignment(actor uuid,action text,p jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE company uuid; emp uuid:=(p->>'target')::uuid; previous text; label text; handle text:=lower(trim(p->>'username')); result jsonb;
BEGIN
 SELECT id INTO company FROM app.companies WHERE code=p->>'company' AND active;
 IF company IS NULL OR emp IS NULL OR actor IS NULL OR (actor=emp) IS DISTINCT FROM (action='rename_self') OR NOT contract_private.is_admin(company,actor) THEN RAISE insufficient_privilege; END IF;
 IF action='create' AND p->>'requestId' IS NOT NULL AND handle IS NULL THEN SELECT subject INTO handle FROM contract_private.approvals WHERE id=(p->>'requestId')::uuid AND company_id=company AND kind='access' AND state='pending'; END IF;
 IF handle IS NULL OR handle !~ '^[a-z0-9][a-z0-9_.-]{2,39}$' THEN RAISE invalid_parameter_value; END IF;
 IF length(trim(coalesce(p->>'name',''))) NOT BETWEEN 1 AND 120 THEN RAISE invalid_parameter_value; END IF;
 IF action IN ('update','rename_self') THEN
  IF action='rename_self' THEN
   PERFORM 1 FROM app.company_memberships WHERE company_id=company AND employee_id=actor AND version=(p->>'version')::bigint FOR UPDATE;
   IF NOT FOUND THEN RAISE serialization_failure; END IF;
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
ALTER FUNCTION public.contract_portal(uuid,text,jsonb) RENAME TO workspace_portal;
ALTER FUNCTION public.workspace_portal(uuid,text,jsonb) SET SCHEMA contract_private;
CREATE FUNCTION public.contract_portal(actor uuid,action text,payload jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb; rows jsonb; company uuid;
BEGIN
 result:=contract_private.workspace_portal(actor,action,payload);
 IF action='members' THEN
  SELECT id INTO company FROM app.companies WHERE code=payload->>'company';
  RETURN coalesce((SELECT jsonb_agg(r||jsonb_build_object('canTransfer',contract_private.can_transfer(company,(r->>'id')::uuid)) ORDER BY pos)
   FROM jsonb_array_elements(result) WITH ORDINALITY t(r,pos)),'[]');
 ELSIF action='session' THEN
  SELECT coalesce(jsonb_agg(r||jsonb_build_object('canTransfer',contract_private.can_transfer(c.id,actor)) ORDER BY pos),'[]') INTO rows
   FROM jsonb_array_elements(result->'companies') WITH ORDINALITY t(r,pos) JOIN app.companies c ON c.code=r->>'id';
  RETURN result||jsonb_build_object('companies',rows);
 END IF;
 RETURN result;
END $$;
CREATE OR REPLACE FUNCTION contract_private.contract_archive(actor uuid,action text,p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c uuid; rr contract_private.reservations; owner_id uuid; ans jsonb;
BEGIN
 SELECT id INTO c FROM app.companies WHERE code=p->>'company' AND active;
 IF coalesce(contract_private.department(c,actor),'') NOT IN ('management','contracts') THEN RAISE insufficient_privilege; END IF;
 IF action='list' THEN
  RETURN coalesce((SELECT jsonb_agg(q.item ORDER BY q.client_key) FROM (
   SELECT a.client_key,jsonb_build_object('record',a.client_key,'version',w.version,'draft',CASE WHEN w.draft_owner=actor THEN w.draft END,
   'changed',CASE WHEN w.draft_owner=actor THEN w.modified ELSE i.finalized_at END,'printed',i.custom_fields,'revision',i.id,'issuedAt',i.finalized_at,
   'signed',EXISTS(SELECT 1 FROM app.documents z WHERE z.revision_id=i.id AND z.purpose='signed_pdf')) item
   FROM contract_private.reservations a JOIN contract_private.workspace_records w USING(client_key)
   LEFT JOIN app.contracts ct ON ct.client_key=a.client_key LEFT JOIN app.revisions i ON i.id=ct.current_revision_id AND i.state='finalized'
   WHERE a.company_id=c AND contract_private.can_branch(c,a.branch_id,actor) AND ct.archive_removed_at IS NULL AND a.client_key>coalesce(p->>'after','')
   AND ((w.draft IS NOT NULL AND w.draft_owner=actor) OR i.id IS NOT NULL) ORDER BY a.client_key LIMIT 16) q),'[]');
 END IF;
 IF action IN ('draft','issue','remove') THEN
  SELECT * INTO rr FROM contract_private.reservations WHERE client_key=p->>'record' AND company_id=c FOR UPDATE;
  IF rr.client_key IS NULL OR (NOT rr.issued AND rr.assigned_by<>actor) THEN RAISE insufficient_privilege; END IF;
  SELECT draft_owner INTO owner_id FROM contract_private.workspace_records WHERE client_key=rr.client_key AND draft IS NOT NULL;
  IF owner_id IS NOT NULL AND owner_id<>actor THEN RAISE insufficient_privilege; END IF;
 END IF;
 ans:=contract_private.archive_op(actor,action,p);
 IF action IN ('draft','issue','remove') THEN
  UPDATE contract_private.workspace_records SET draft_owner=CASE WHEN draft IS NOT NULL THEN actor END WHERE client_key=rr.client_key;
 END IF;
 RETURN ans;
END $$;
ALTER FUNCTION public.contract_archive(uuid,text,jsonb) RENAME TO workspace_archive;
ALTER FUNCTION public.workspace_archive(uuid,text,jsonb) SET SCHEMA contract_private;
CREATE FUNCTION public.contract_archive(actor uuid,action text,p jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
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
  IF c.current_revision_id IS DISTINCT FROM (p->>'revision')::uuid OR w.version IS DISTINCT FROM (p->>'version')::bigint OR w.draft IS NOT NULL THEN RAISE serialization_failure; END IF;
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
ALTER FUNCTION public.document_qr(uuid,text,jsonb) RENAME TO workspace_document_qr;
ALTER FUNCTION public.workspace_document_qr(uuid,text,jsonb) SET SCHEMA contract_private;
CREATE FUNCTION public.document_qr(actor uuid,action text,p jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF action='issue' AND p->>'sheet' ~ '/0$' AND NOT contract_private.can_transfer((SELECT id FROM app.companies WHERE code=p->>'company' AND active),actor) THEN RAISE insufficient_privilege; END IF;
 RETURN contract_private.workspace_document_qr(actor,action,p);
END $$;
REVOKE ALL ON FUNCTION contract_private.assign_workspace_staff(uuid,text,jsonb),contract_private.workspace_portal(uuid,text,jsonb),contract_private.workspace_archive(uuid,text,jsonb),contract_private.workspace_document_qr(uuid,text,jsonb),contract_private.permission_scope(uuid),contract_private.can_transfer(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.contract_archive(uuid,text,jsonb),public.contract_portal(uuid,text,jsonb),public.contract_staff_assignment(uuid,text,jsonb),public.document_qr(uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.contract_archive(uuid,text,jsonb),public.contract_portal(uuid,text,jsonb),public.contract_staff_assignment(uuid,text,jsonb),public.document_qr(uuid,text,jsonb) TO service_role;

-- Older mobile clients still call the original ownership QR endpoint.
CREATE FUNCTION contract_private.guard_ownership_issue() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.issued_by IS NOT NULL AND (NEW.sheet_key IS NULL OR NEW.sheet_key ~ '/0$') AND NOT contract_private.can_transfer(
  (SELECT id FROM app.companies WHERE code=NEW.company AND active),NEW.issued_by) THEN RAISE insufficient_privilege; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION contract_private.guard_ownership_issue() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER ownership_issue_permission BEFORE INSERT ON public.ownership_qr FOR EACH ROW EXECUTE FUNCTION contract_private.guard_ownership_issue();
