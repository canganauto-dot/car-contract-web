-- A confirmed print can archive its snapshot even when the form was routed elsewhere.
-- The existing document and revision checks still run before deciding form publication.
DO $migration$
DECLARE src text:=pg_get_functiondef('public.contract_archive(uuid,text,jsonb)'::regprocedure);
 old_guard text:='IF f.id IS NOT NULL AND (f.company_id<>doc.company_id OR f.branch_id<>doc.branch_id) THEN RAISE insufficient_privilege; END IF;';
BEGIN
 IF strpos(src,old_guard)=0 THEN RAISE EXCEPTION 'Unexpected form scope guard'; END IF;
 EXECUTE replace(src,old_guard,replace(old_guard,'RAISE insufficient_privilege','RETURN result||''{"formPublicationHeld":true}'''));
END $migration$;

-- One receipt per print dialog. A retry after a later print cannot supersede it again.
CREATE TABLE contract_private.print_confirmations (
 request_id uuid PRIMARY KEY, actor uuid NOT NULL REFERENCES app.employees,
 record text NOT NULL REFERENCES contract_private.reservations(client_key) ON DELETE CASCADE,
 data_hash bytea NOT NULL, result jsonb NOT NULL
);
ALTER TABLE contract_private.print_confirmations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON contract_private.print_confirmations FROM PUBLIC,anon,authenticated,service_role;

ALTER FUNCTION public.contract_archive(uuid,text,jsonb) RENAME TO archive_before_print_conflicts;
ALTER FUNCTION public.archive_before_print_conflicts(uuid,text,jsonb) SET SCHEMA contract_private;
REVOKE ALL ON FUNCTION contract_private.archive_before_print_conflicts(uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.contract_archive(actor uuid,action text,p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 ticket contract_private.reservations; doc app.contracts; w contract_private.workspace_records;
 receipt contract_private.print_confirmations; job_id uuid; digest bytea; outcome jsonb; preserve_draft boolean; saved_terms jsonb;
BEGIN
 IF action<>'issue' OR p->'confirmedPrint' IS DISTINCT FROM 'true'::jsonb OR NOT p?'printRequest'
    OR coalesce(p#>>'{data,standaloneBook}','') NOT IN ('','false') THEN
  RETURN contract_private.archive_before_print_conflicts(actor,action,p);
 END IF;
 job_id:=(p->>'printRequest')::uuid;
 SELECT r.* INTO ticket FROM contract_private.reservations r JOIN app.companies co ON co.id=r.company_id
 WHERE r.client_key=p->>'record' AND co.code=p->>'company' AND co.active FOR UPDATE OF r;
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 PERFORM contract_private.authorize_write(ticket.company_id,ticket.branch_id,actor,false);
 SELECT * INTO doc FROM app.contracts WHERE client_key=ticket.client_key;
 IF doc.kind='letter' THEN RETURN contract_private.archive_before_print_conflicts(actor,action,p); END IF;
 IF doc.archive_removed_at IS NOT NULL OR doc.voided_at IS NOT NULL THEN RAISE SQLSTATE 'PT409' USING MESSAGE='Document was removed'; END IF;
 IF doc.current_revision_id IS NOT NULL THEN
  PERFORM contract_private.authorize_archive_editor(ticket.company_id,ticket.branch_id,actor);
 ELSIF ticket.assigned_by IS DISTINCT FROM actor THEN RAISE insufficient_privilege;
 END IF;
 digest:=sha256(convert_to((p->'data')::text,'UTF8'));
 SELECT pc.* INTO receipt FROM contract_private.print_confirmations pc WHERE pc.request_id=job_id;
 IF FOUND THEN
  IF receipt.actor<>actor OR receipt.record<>ticket.client_key OR receipt.data_hash IS DISTINCT FROM digest THEN RAISE invalid_parameter_value; END IF;
  RETURN (receipt.result-'formPublishedNow')||jsonb_build_object('superseded',doc.current_revision_id IS DISTINCT FROM (receipt.result->>'revision')::uuid);
 END IF;
 IF p?'baseRevision' AND NOT EXISTS(SELECT FROM app.revisions r WHERE r.contract_id=doc.id AND r.state='finalized' AND r.id=(p->>'baseRevision')::uuid)
 THEN RAISE SQLSTATE 'PT409' USING MESSAGE='The archive revision has changed'; END IF;
 IF ticket.label IS DISTINCT FROM p#>>'{data,number}' THEN RAISE SQLSTATE 'PT409' USING MESSAGE='Printed number changed; print again'; END IF;
 SELECT * INTO w FROM contract_private.workspace_records WHERE client_key=ticket.client_key FOR UPDATE;
 IF doc.current_revision_id IS NOT NULL THEN
  p:=p||jsonb_build_object('baseRevision',doc.current_revision_id);
 END IF;
 p:=p||jsonb_build_object('version',coalesce(w.version,0));
 preserve_draft:=w.draft IS NOT NULL AND w.draft_owner IS DISTINCT FROM actor;
 IF preserve_draft THEN
  IF doc.current_revision_id IS NULL THEN RAISE insufficient_privilege; END IF;
  -- The reservation lock keeps this private workspace invisible to concurrent writes.
  -- Run normal issuance (including approvals), then put its owner's workspace back.
  SELECT l.pending_terms INTO saved_terms FROM contract_private.repeat_contracts l WHERE l.client_key=ticket.client_key FOR UPDATE;
  UPDATE contract_private.workspace_records SET draft=NULL,draft_owner=NULL WHERE client_key=ticket.client_key;
 END IF;
 outcome:=contract_private.archive_before_print_conflicts(actor,action,p);
 IF preserve_draft THEN
  UPDATE contract_private.workspace_records SET draft=w.draft,draft_owner=w.draft_owner,modified=w.modified WHERE client_key=ticket.client_key;
  IF saved_terms IS NOT NULL THEN
   UPDATE contract_private.repeat_contracts SET pending_terms=saved_terms WHERE client_key=ticket.client_key;
  END IF;
 END IF;
 IF outcome->>'revision' IS NOT NULL THEN
  INSERT INTO contract_private.print_confirmations VALUES(job_id,actor,ticket.client_key,digest,outcome);
 END IF;
 RETURN outcome;
END $$;
REVOKE ALL ON FUNCTION public.contract_archive(uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.contract_archive(uuid,text,jsonb) TO service_role;

-- Loading an immutable archived version for a print never reads a colleague's draft.
DO $migration$
DECLARE f regprocedure; src text; marker text:='IF action=''archive_edit_check'' THEN';
BEGIN
 SELECT p.oid::regprocedure INTO STRICT f FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname IN ('public','contract_private') AND strpos(p.prosrc,marker)>0;
 src:=pg_get_functiondef(f);
 EXECUTE replace(src,marker,$body$IF action='archive_edit_check' AND p->'forPrint'='true'::jsonb THEN
  SELECT c.* INTO doc FROM app.contracts c JOIN app.companies co ON co.id=c.company_id
   JOIN app.revisions r ON r.contract_id=c.id AND r.state='finalized' AND r.id=(p->>'revision')::uuid
   WHERE co.active AND co.code=p->>'company' AND c.client_key=p->>'record' AND c.kind<>'letter' AND c.archive_removed_at IS NULL AND c.voided_at IS NULL;
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
  PERFORM contract_private.authorize_archive_editor(doc.company_id,doc.branch_id,actor);
  RETURN 'true'::jsonb;
 END IF;
 $body$||marker);
END $migration$;

-- Use the normal allocator, including its branch serial lock, then verify repeat approvals.
ALTER FUNCTION public.contract_number(uuid,jsonb) RENAME TO number_before_print_conflicts;
ALTER FUNCTION public.number_before_print_conflicts(uuid,jsonb) SET SCHEMA contract_private;
REVOKE ALL ON FUNCTION contract_private.number_before_print_conflicts(uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.contract_number(actor uuid,p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE chosen jsonb; wanted text:=coalesce(p->>'label',''); ticket contract_private.reservations; request jsonb; prior text;
BEGIN
 IF p->>'mode' IS DISTINCT FROM 'print_number' THEN RETURN contract_private.number_before_print_conflicts(actor,p); END IF;
 request:=p||'{"mode":"claim"}';
 BEGIN
  chosen:=contract_private.number_before_print_conflicts(actor,request);
 EXCEPTION WHEN unique_violation THEN
  chosen:=contract_private.number_before_print_conflicts(actor,request||'{"label":""}');
 END;
 SELECT * INTO STRICT ticket FROM contract_private.reservations WHERE client_key=p->>'record';
 IF NOT ticket.issued AND p->'editRequested'='true'::jsonb AND ticket.label=p->>'expected' AND wanted<>ticket.label THEN
  BEGIN
   chosen:=contract_private.number_before_print_conflicts(actor,p||'{"mode":"edit"}');
  EXCEPTION WHEN unique_violation THEN
   chosen:=contract_private.number_before_print_conflicts(actor,p||'{"mode":"edit","label":""}');
  END;
 END IF;
 prior:=current_setting('contract.print_verify',true);
 IF ticket.issued THEN
  PERFORM contract_private.authorize_archive_editor(ticket.company_id,ticket.branch_id,actor);
  PERFORM set_config('contract.print_verify',ticket.client_key,true);
 END IF;
 chosen:=contract_private.number_before_print_conflicts(actor,p||jsonb_build_object('mode','verify','label',chosen->>'number'));
 PERFORM set_config('contract.print_verify',coalesce(prior,''),true);
 RETURN chosen;
END $$;
REVOKE ALL ON FUNCTION public.contract_number(uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.contract_number(uuid,jsonb) TO service_role;

-- A print preflight may verify an already approved repeat while another draft is open.
-- The repeat function continues to validate the source form, branch, deal and approval.
DO $migration$
DECLARE src text:=pg_get_functiondef('public.repeat_contract(uuid,text,jsonb)'::regprocedure);
 guard text:='IF action IN (''repeat_check'',''repeat_issue'') AND EXISTS(';
 access text:='w.draft_owner=actor OR (w.draft IS NULL AND';
BEGIN
 IF strpos(src,guard)=0 OR strpos(src,access)=0 THEN RAISE EXCEPTION 'Unexpected repeat verification policy'; END IF;
 src:=replace(src,guard,'IF action IN (''repeat_check'',''repeat_issue'') AND NOT (action=''repeat_check'' AND current_setting(''contract.print_verify'',true) IS NOT DISTINCT FROM rec) AND EXISTS(');
 EXECUTE replace(src,access,'(action=''repeat_check'' AND r.issued AND current_setting(''contract.print_verify'',true)=rec) OR '||access);
END $migration$;
