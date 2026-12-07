-- Corrections and removals use the same branch scope as the issued document.
CREATE FUNCTION contract_private.authorize_archive_editor(company uuid,branch uuid,actor uuid)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 PERFORM contract_private.authorize_write(company,branch,actor,false);
 IF coalesce(contract_private.department(company,actor),'') NOT IN ('management','contracts')
    OR NOT (contract_private.can_manage(company,branch,actor) OR contract_private.department(company,actor)='contracts')
 THEN RAISE insufficient_privilege; END IF;
END $$;
REVOKE ALL ON FUNCTION contract_private.authorize_archive_editor(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION contract_private.archive_before_repeat(actor uuid, action text, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
 IF action IN ('draft','issue') AND p ? 'baseRevision' THEN
  PERFORM contract_private.authorize_archive_editor(company,c.branch_id,actor);
  IF c.current_revision_id IS NULL OR c.current_revision_id IS DISTINCT FROM (p->>'baseRevision')::uuid THEN
   RAISE SQLSTATE 'PT409' USING MESSAGE='The archive revision has changed';
  END IF;
 END IF;
 IF action='remove_issued' THEN
  IF c.current_revision_id IS NULL THEN RAISE insufficient_privilege; END IF;
  PERFORM contract_private.authorize_archive_editor(company,c.branch_id,actor);
  SELECT * INTO STRICT w FROM contract_private.workspace_records WHERE client_key=c.client_key FOR UPDATE;
  IF c.current_revision_id IS DISTINCT FROM (p->>'revision')::uuid OR w.version IS DISTINCT FROM (p->>'version')::bigint THEN
   PERFORM set_config('response.status','409',true);
   RETURN '{"code":"archive_stale"}'::jsonb;
  END IF;
  IF w.draft IS NOT NULL AND (w.draft_owner IS DISTINCT FROM actor OR p->'discardOwnDraft' IS DISTINCT FROM 'true'::jsonb) THEN
   PERFORM set_config('response.status','409',true);
   RETURN '{"code":"archive_open_draft"}'::jsonb;
  END IF;
  UPDATE app.contracts SET archive_removed_at=now() WHERE id=c.id;
  UPDATE contract_private.workspace_records SET version=version+1,
   deleted_draft=coalesce(draft,deleted_draft),deleted_by=CASE WHEN draft IS NOT NULL THEN actor ELSE deleted_by END,
   draft=NULL,draft_owner=NULL WHERE client_key=c.client_key;
  INSERT INTO app.audit_events(company_id,branch_id,actor_id,action,entity_type,entity_id,detail)
  VALUES(company,c.branch_id,actor,action,'contracts',c.id::text,jsonb_build_object('revision',c.current_revision_id,'discardedOwnDraft',w.draft IS NOT NULL));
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
END $function$;

-- A printed attachment without a QR has no QR row to revoke. Keep a tombstone
-- for that issued unit so removing it never removes its parent contract.
CREATE TABLE contract_private.removed_transfer_units (
 unit_id uuid PRIMARY KEY REFERENCES contract_private.transfer_prints(entry_id),
 removed_by uuid NOT NULL REFERENCES app.employees(id), removed_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE contract_private.removed_transfer_units ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON contract_private.removed_transfer_units FROM PUBLIC,anon,authenticated,service_role;
DO $view$
DECLARE definition text:=rtrim(pg_get_viewdef('contract_private.transfer_register'::regclass), E'; \n\r\t');
BEGIN
 EXECUTE 'CREATE OR REPLACE VIEW contract_private.transfer_register AS SELECT t.* FROM ('||definition||
  ') t WHERE NOT EXISTS (SELECT FROM contract_private.removed_transfer_units h WHERE h.unit_id=t.unit_id)';
END $view$;

CREATE OR REPLACE FUNCTION public.workspace_tools(actor uuid,action text,p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE unit contract_private.transfer_register; mark public.ownership_qr; version bigint; key uuid:=(CASE WHEN action='ownership_remove' THEN p->>'id' END)::uuid;
 doc app.contracts;
BEGIN
 IF action='archive_edit_check' THEN
  SELECT c.* INTO doc FROM app.contracts c JOIN app.companies co ON co.id=c.company_id
   WHERE co.code=p->>'company' AND c.client_key=p->>'record' AND c.archive_removed_at IS NULL;
  IF NOT FOUND OR doc.current_revision_id IS NULL THEN RAISE insufficient_privilege; END IF;
  PERFORM contract_private.authorize_archive_editor(doc.company_id,doc.branch_id,actor);
  IF doc.current_revision_id IS DISTINCT FROM (p->>'revision')::uuid THEN
   RAISE SQLSTATE 'PT409' USING MESSAGE='The archive revision has changed';
  END IF;
  IF EXISTS(SELECT FROM contract_private.workspace_records w WHERE w.client_key=doc.client_key
   AND w.draft IS NOT NULL AND w.draft_owner IS DISTINCT FROM actor) THEN
   RAISE SQLSTATE 'P4032' USING MESSAGE='Another employee is editing this archive';
  END IF;
  RETURN 'true'::jsonb;
 END IF;
 IF action<>'ownership_remove' THEN RETURN contract_private.workspace_before_transfer_removal(actor,action,p); END IF;
 SELECT * INTO unit FROM contract_private.transfer_register t WHERE t.id=key AND t.company=p->>'company';
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 PERFORM contract_private.authorize_archive_editor(unit.company_id,unit.branch_id,actor);
 PERFORM 1 FROM contract_private.reservations WHERE client_key=unit.record AND company_id=unit.company_id FOR UPDATE;
 SELECT * INTO unit FROM contract_private.transfer_register t WHERE t.id=key AND t.company=p->>'company';
 IF NOT FOUND OR (p->>'archiveRevision' IS NOT NULL AND unit.revision_id IS DISTINCT FROM (p->>'archiveRevision')::uuid)
 THEN RAISE SQLSTATE 'PT409' USING MESSAGE='Transfer changed'; END IF;
 IF NOT unit.paper_only THEN
  SELECT * INTO STRICT mark FROM public.ownership_qr WHERE id=unit.id FOR UPDATE;
  IF mark.archive_removed_at IS NOT NULL OR mark.revision IS DISTINCT FROM (p->>'revision')::bigint
  THEN RAISE SQLSTATE 'PT409' USING MESSAGE='Transfer changed'; END IF;
 ELSIF unit.revision_id IS DISTINCT FROM (p->>'archiveRevision')::uuid THEN
  RAISE SQLSTATE 'PT409' USING MESSAGE='Printed transfer changed';
 END IF;
 IF unit.standalone AND unit.revision_id IS NOT NULL THEN
  SELECT w.version INTO STRICT version FROM contract_private.workspace_records w WHERE w.client_key=unit.record FOR UPDATE;
  RETURN public.contract_archive(actor,'remove_issued',jsonb_build_object('company',unit.company,'record',unit.record,
   'revision',unit.revision_id,'version',coalesce((p->>'documentVersion')::bigint,version),
   'discardOwnDraft',p->'discardOwnDraft'='true'::jsonb AND p->>'documentVersion' IS NOT NULL));
 END IF;
 IF unit.revision_id IS NOT NULL THEN
  INSERT INTO contract_private.removed_transfer_units(unit_id,removed_by) VALUES(unit.unit_id,actor);
 END IF;
 IF NOT unit.paper_only THEN
  UPDATE public.ownership_qr q SET archive_removed_at=now(),approved=false,revision=revision+1
   WHERE q.archive_removed_at IS NULL AND (q.id=mark.id OR (q.ownership_letter AND q.company=mark.company
    AND q.branch_id=mark.branch_id AND q.record_key=mark.record_key AND q.sheet_key=mark.sheet_key));
 END IF;
 INSERT INTO app.audit_events(company_id,branch_id,actor_id,action,entity_type,entity_id,detail)
 VALUES(unit.company_id,unit.branch_id,actor,action,CASE WHEN unit.paper_only THEN 'transfer_print' ELSE 'document_qr' END,
  key::text,jsonb_build_object('archiveRevision',unit.revision_id,'revision',mark.revision+1,'was_approved',mark.approved));
 RETURN 'true'::jsonb;
END $$;
