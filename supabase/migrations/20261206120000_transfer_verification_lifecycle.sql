-- Printed UUIDs belong to an issued document. A pending correction is private
-- until the new immutable revision becomes current in the archive.
ALTER TABLE public.ownership_qr ADD COLUMN app_only boolean NOT NULL DEFAULT false;
CREATE TABLE contract_private.transfer_qr_changes (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 code uuid NOT NULL REFERENCES public.ownership_qr(id),
 base_revision uuid NOT NULL REFERENCES app.revisions(id),
 actor uuid NOT NULL REFERENCES app.employees(id),
 payload jsonb NOT NULL, digest text NOT NULL,
 CONSTRAINT transfer_qr_change_request UNIQUE(code,base_revision,actor,digest)
);
ALTER TABLE contract_private.transfer_qr_changes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON contract_private.transfer_qr_changes FROM PUBLIC,anon,authenticated,service_role;

ALTER FUNCTION public.document_qr(uuid,text,jsonb) SET SCHEMA contract_private;
ALTER FUNCTION contract_private.document_qr(uuid,text,jsonb) RENAME TO qr_before_lifecycle;
REVOKE ALL ON FUNCTION contract_private.qr_before_lifecycle(uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.document_qr(actor uuid,action text,p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE q public.ownership_qr; doc app.contracts; base app.revisions; cid uuid; bid uuid;
 request_id uuid; answer jsonb; fld jsonb; v text; requested_lock boolean:=p->'appOnly'='true'::jsonb;
BEGIN
 IF action IN ('verify','verify_staff') THEN
  SELECT * INTO q FROM public.ownership_qr WHERE id=(p->>'id')::uuid;
  IF q.id IS NULL OR q.archive_removed_at IS NOT NULL THEN RETURN NULL; END IF;
  SELECT id INTO cid FROM app.companies WHERE code=q.company AND active;
  IF EXISTS(SELECT FROM app.contracts c WHERE c.company_id=cid AND c.branch_id=q.branch_id AND c.client_key=q.record_key AND c.archive_removed_at IS NOT NULL) THEN RETURN NULL; END IF;
  IF q.app_only THEN
   IF action='verify' THEN RETURN '{"locked":true}'::jsonb; END IF;
   IF actor IS NULL OR NOT EXISTS(SELECT FROM app.branches b WHERE b.id=q.branch_id AND b.active) OR NOT coalesce(contract_private.can_branch(cid,q.branch_id,actor),false) THEN RETURN NULL; END IF;
  END IF;
  RETURN contract_private.qr_before_lifecycle(NULL,'verify',jsonb_build_object('id',q.id));
 END IF;
 IF action<>'issue' THEN RETURN contract_private.qr_before_lifecycle(actor,action,p); END IF;

 SELECT c.id,b.id INTO cid,bid FROM app.companies c JOIN app.branches b ON b.company_id=c.id
 WHERE c.code=p->>'company' AND c.active AND b.name=p->>'branch' AND b.active;
 SELECT * INTO doc FROM app.contracts c WHERE c.client_key=p->>'record' AND c.company_id=cid AND c.branch_id=bid;
 IF doc.archive_removed_at IS NOT NULL THEN RAISE insufficient_privilege; END IF;
 IF doc.kind='letter' AND NOT p?'reserved' AND p?'letter' AND p->>'transferBook' ~ '^[0-9]{1,10}$'
  AND split_part(p->>'sheet','/',1)='book:'||(p->>'transferBook') AND split_part(p->>'sheet','/',2)~'^[0-9]{1,10}$' THEN
  PERFORM contract_private.authorize_write(cid,bid,actor,false);
  IF NOT coalesce(contract_private.can_transfer(cid,actor),false) THEN RAISE insufficient_privilege; END IF;
  SELECT * INTO base FROM app.revisions WHERE id=doc.current_revision_id;
  v:=upper(btrim(p->>'vehicleVin'));
  IF length(v)>0 AND v=upper(btrim(base.custom_fields->>'vin')) THEN
   SELECT o.* INTO q FROM contract_private.transfer_register t JOIN public.ownership_qr o ON o.id=t.id
   WHERE t.revision_id=base.id AND t.standalone AND t.company_id=cid AND t.branch_id=bid AND t.record=doc.client_key AND o.archive_removed_at IS NULL;
  END IF;
  IF q.id IS NOT NULL THEN
   IF q.sheet_key=p->>'sheet' AND q.details=p->'fields' AND q.app_only=coalesce(requested_lock,false)
    AND EXISTS(SELECT FROM contract_private.ownership_letter_content l WHERE l.id=q.id AND l.fields=p->'letter') THEN
    RETURN jsonb_build_object('id',q.id,'revision',q.revision,'approved',q.approved,'appOnly',q.app_only);
   END IF;
   FOREACH fld IN ARRAY ARRAY[p->'fields',p->'letter'] LOOP
    IF jsonb_typeof(fld) IS DISTINCT FROM 'array' OR jsonb_array_length(fld)>24 THEN RAISE invalid_parameter_value; END IF;
    IF EXISTS(SELECT FROM jsonb_array_elements(fld) f WHERE jsonb_typeof(f) IS DISTINCT FROM 'object' OR f-'key'-'label'-'value'<>'{}'::jsonb
     OR coalesce(f->>'key','') !~ '^[A-Za-z][A-Za-z0-9_]{0,64}$' OR jsonb_typeof(f->'value') IS DISTINCT FROM 'string'
     OR length(f->>'value')>2000 OR coalesce(length(btrim(f->>'label')),0) NOT BETWEEN 1 AND 80)
     OR EXISTS(SELECT FROM jsonb_array_elements(fld) f GROUP BY f->>'key' HAVING count(*)>1) THEN RAISE invalid_parameter_value; END IF;
   END LOOP;
   INSERT INTO contract_private.transfer_qr_changes(code,base_revision,actor,payload,digest)
   VALUES(q.id,base.id,actor,p,encode(sha256(convert_to(p::text,'UTF8')),'hex'))
   ON CONFLICT ON CONSTRAINT transfer_qr_change_request DO UPDATE SET digest=EXCLUDED.digest RETURNING id INTO request_id;
   RETURN jsonb_build_object('id',q.id,'revision',q.revision,'approved',q.approved,'change',request_id,'appOnly',coalesce(requested_lock,false));
  END IF;
 END IF;
 answer:=contract_private.qr_before_lifecycle(actor,action,p);
 IF requested_lock AND NOT coalesce(answer->'privateUnverified'='true'::jsonb,false) THEN UPDATE public.ownership_qr SET app_only=true WHERE id=(answer->>'id')::uuid AND NOT app_only; END IF;
 SELECT * INTO q FROM public.ownership_qr WHERE id=(answer->>'id')::uuid;
 IF q.archive_removed_at IS NOT NULL THEN RAISE SQLSTATE 'PT409' USING MESSAGE='Archived verification was removed'; END IF;
 IF q.app_only THEN answer:=answer||'{"appOnly":true}'::jsonb; END IF;
 RETURN answer;
END $$;
REVOKE ALL ON FUNCTION public.document_qr(uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.document_qr(uuid,text,jsonb) TO service_role;

CREATE FUNCTION contract_private.apply_transfer_archive() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE item record; rev app.revisions; change contract_private.transfer_qr_changes; done uuid[]:='{}';
BEGIN
 IF NEW.archive_removed_at IS NOT NULL THEN
  UPDATE public.ownership_qr q SET archive_removed_at=NEW.archive_removed_at,approved=false,revision=revision+1
  FROM app.companies c WHERE c.id=NEW.company_id AND c.code=q.company AND q.branch_id=NEW.branch_id
   AND q.record_key=NEW.client_key AND q.archive_removed_at IS NULL;
  RETURN NEW;
 END IF;
 IF NEW.kind<>'letter' OR NEW.current_revision_id IS NOT DISTINCT FROM OLD.current_revision_id THEN RETURN NEW; END IF;
 SELECT * INTO rev FROM app.revisions WHERE id=NEW.current_revision_id;
 FOR item IN SELECT key,value FROM jsonb_each(CASE WHEN jsonb_typeof(rev.custom_fields->'verificationCodes')='object' THEN rev.custom_fields->'verificationCodes' ELSE '{}' END) v
  WHERE value?'change' AND (key=rev.custom_fields->>'standaloneBook' OR
    EXISTS(SELECT FROM jsonb_array_elements(coalesce(rev.company_snapshot->'issuedBookPages',rev.company_snapshot->'issuedOwnershipPages','[]')) pg WHERE pg->>'id'=v.key))
  ORDER BY (key=rev.custom_fields->>'standaloneBook') DESC,key LOOP
  IF (item.value->>'id')::uuid=ANY(done) OR EXISTS(SELECT FROM app.revisions r WHERE r.id=OLD.current_revision_id AND r.custom_fields#>ARRAY['verificationCodes',item.key]=item.value) THEN CONTINUE; END IF;
  SELECT * INTO change FROM contract_private.transfer_qr_changes WHERE id=(item.value->>'change')::uuid AND code=(item.value->>'id')::uuid;
  IF NOT FOUND THEN
   RAISE SQLSTATE 'PT409' USING MESSAGE='Expired transfer correction';
  END IF;
  IF change.base_revision IS DISTINCT FROM OLD.current_revision_id OR change.actor IS DISTINCT FROM rev.finalized_by
   OR change.payload->>'record' IS DISTINCT FROM NEW.client_key OR change.payload->>'transferBook' IS DISTINCT FROM rev.custom_fields->>'standaloneBook'
   OR upper(btrim(change.payload->>'vehicleVin')) IS DISTINCT FROM upper(btrim(rev.custom_fields->>'vin'))
   OR split_part(change.payload->>'sheet','/',2) IS DISTINCT FROM item.key THEN RAISE SQLSTATE 'PT409' USING MESSAGE='Stale transfer correction'; END IF;
  UPDATE public.ownership_qr q SET sheet_key=change.payload->>'sheet',details=change.payload->'fields',
   app_only=coalesce(change.payload->'appOnly'='true'::jsonb,false),revision=revision+1,
   fingerprint='amended:'||change.digest
   FROM app.companies c WHERE c.id=NEW.company_id AND c.code=q.company AND q.branch_id=NEW.branch_id AND q.record_key=NEW.client_key AND q.id=change.code AND q.archive_removed_at IS NULL;
  IF NOT FOUND THEN RAISE SQLSTATE 'PT409' USING MESSAGE='Transfer removed'; END IF;
  INSERT INTO contract_private.ownership_letter_content(id,fields) VALUES(change.code,change.payload->'letter')
  ON CONFLICT(id) DO UPDATE SET fields=EXCLUDED.fields;
  done:=array_append(done,change.code);
 END LOOP;
 -- Only codes actually printed in the previous revision can be superseded here.
 -- An old page's cached mark may still be in the form after changing book type.
 UPDATE public.ownership_qr q SET archive_removed_at=now(),approved=false,revision=q.revision+1
 FROM app.companies co,app.revisions prior
 WHERE co.id=NEW.company_id AND q.company=co.code AND q.branch_id=NEW.branch_id AND q.record_key=NEW.client_key
  AND prior.id=OLD.current_revision_id AND q.ownership_letter AND q.archive_removed_at IS NULL
  AND EXISTS(SELECT FROM jsonb_each(CASE WHEN jsonb_typeof(prior.custom_fields->'verificationCodes')='object' THEN prior.custom_fields->'verificationCodes' ELSE '{}' END) x WHERE x.value->>'id'=q.id::text)
  AND NOT EXISTS(SELECT FROM jsonb_each(CASE WHEN jsonb_typeof(rev.custom_fields->'verificationCodes')='object' THEN rev.custom_fields->'verificationCodes' ELSE '{}' END) x WHERE x.value->>'id'=q.id::text
   AND split_part(q.sheet_key,'/',1)='book:'||(rev.custom_fields->>'standaloneBook')
   AND split_part(q.sheet_key,'/',2)=x.key
   AND (x.key=rev.custom_fields->>'standaloneBook' OR NOT (rev.company_snapshot?'issuedBookPages')
    OR EXISTS(SELECT FROM jsonb_array_elements(rev.company_snapshot->'issuedBookPages') pg WHERE pg->>'id'=x.key)));
 DELETE FROM contract_private.transfer_qr_changes WHERE base_revision=OLD.current_revision_id;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION contract_private.apply_transfer_archive() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER apply_transfer_archive AFTER UPDATE OF current_revision_id,archive_removed_at ON app.contracts
 FOR EACH ROW EXECUTE FUNCTION contract_private.apply_transfer_archive();

-- The ownership-only preview also uses the mode of the issued QR, even for agents.
DO $migration$
DECLARE src text:=pg_get_functiondef('contract_private.ownership_archive(uuid,text,jsonb)'::regprocedure);
 marker text:='''qr'',code)';
BEGIN
 IF strpos(src,marker)=0 THEN RAISE EXCEPTION 'Unexpected transfer preview'; END IF;
 src:=replace(src,marker,'''qr'',code,''appOnly'',(SELECT app_only FROM public.ownership_qr WHERE id=code))');
 EXECUTE replace(src,'WHERE o.company=u.company','WHERE o.archive_removed_at IS NULL AND o.company=u.company');
END $migration$;

-- An archived approved repeat can be verified by a second contracts employee
-- before that employee's first correction draft has been saved.
DO $migration$
DECLARE src text:=pg_get_functiondef('public.repeat_contract(uuid,text,jsonb)'::regprocedure);
 marker text:='(r.assigned_by=actor OR manager)';
BEGIN
 IF strpos(src,marker)=0 THEN RAISE EXCEPTION 'Unexpected repeat verification'; END IF;
 src:=replace(src,marker,'(r.assigned_by=actor OR manager OR (r.issued AND EXISTS(SELECT FROM app.contracts c WHERE c.client_key=rec AND c.company_id=co AND c.branch_id=f.branch_id AND c.current_revision_id IS NOT NULL AND c.archive_removed_at IS NULL)))');
 marker:='IF NOT FOUND THEN RAISE insufficient_privilege; END IF;'||chr(10)||' SELECT name INTO branch';
 IF strpos(src,marker)=0 THEN RAISE EXCEPTION 'Unexpected source approval check'; END IF;
 src:=replace(src,marker,$code$IF NOT FOUND THEN
   IF action IN ('repeat_check','repeat_issue') AND contract_private.can_transfer(co,actor) AND EXISTS(
    SELECT FROM contract_private.repeat_contracts l JOIN contract_private.sales_forms s ON s.id=l.form_id
    WHERE l.client_key=rec AND s.id=(p->>'id')::uuid AND s.company_id=co AND contract_private.can_branch(co,s.branch_id,actor)
   ) THEN RAISE SQLSTATE 'P4033' USING MESSAGE='Source approval unavailable'; END IF;
   RAISE insufficient_privilege;
  END IF;
 SELECT name INTO branch$code$);
 marker:='IF action NOT IN (''repeat_check'',''repeat_issue'')';
 IF strpos(src,marker)=0 THEN RAISE EXCEPTION 'Unexpected repeat issue guard'; END IF;
 EXECUTE replace(src,marker,$code$IF action IN ('repeat_check','repeat_issue') AND EXISTS(
  SELECT FROM contract_private.workspace_records w JOIN contract_private.reservations r USING(client_key)
  WHERE w.client_key=rec AND r.issued AND w.draft IS NOT NULL AND w.draft_owner<>actor
 ) THEN RAISE SQLSTATE 'P4032' USING MESSAGE='Another employee is editing this archive'; END IF;
 IF action NOT IN ('repeat_check','repeat_issue')$code$);
END $migration$;

-- Deleting a standalone transfer from its register removes the issued document
-- and revokes all of its codes in the same transaction. An attached transfer
-- can be removed independently of the sales contract.
ALTER FUNCTION public.workspace_tools(uuid,text,jsonb) SET SCHEMA contract_private;
ALTER FUNCTION contract_private.workspace_tools(uuid,text,jsonb) RENAME TO workspace_before_transfer_removal;
REVOKE ALL ON FUNCTION contract_private.workspace_before_transfer_removal(uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.workspace_tools(actor uuid,action text,p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE unit contract_private.transfer_register; current_version bigint; answer jsonb; mark public.ownership_qr;
BEGIN
 IF action<>'ownership_remove' THEN RETURN contract_private.workspace_before_transfer_removal(actor,action,p); END IF;
 SELECT t.* INTO unit FROM contract_private.transfer_register t WHERE t.id=(p->>'id')::uuid AND t.company=p->>'company';
 IF unit.standalone AND unit.revision_id IS NOT NULL THEN
  IF NOT coalesce(contract_private.is_admin(unit.company_id,actor),false) THEN RAISE insufficient_privilege; END IF;
  PERFORM 1 FROM contract_private.reservations WHERE client_key=unit.record AND company_id=unit.company_id FOR UPDATE;
  SELECT version INTO STRICT current_version FROM contract_private.workspace_records WHERE client_key=unit.record FOR UPDATE;
  SELECT * INTO STRICT mark FROM public.ownership_qr WHERE id=unit.id FOR UPDATE;
  IF mark.archive_removed_at IS NOT NULL OR mark.revision IS DISTINCT FROM (p->>'revision')::bigint OR
     (p->>'archiveRevision' IS NOT NULL AND unit.revision_id IS DISTINCT FROM (p->>'archiveRevision')::uuid)
  THEN RAISE SQLSTATE 'PT409' USING MESSAGE='Transfer changed'; END IF;
  RETURN public.contract_archive(actor,'remove_issued',jsonb_build_object('company',unit.company,'record',unit.record,'revision',unit.revision_id,'version',current_version));
 END IF;
 answer:=contract_private.workspace_before_transfer_removal(actor,action,p);
 SELECT * INTO mark FROM public.ownership_qr WHERE id=(p->>'id')::uuid;
 UPDATE public.ownership_qr q SET archive_removed_at=mark.archive_removed_at,approved=false,revision=q.revision+1
 WHERE q.ownership_letter AND q.company=mark.company AND q.branch_id=mark.branch_id AND q.record_key=mark.record_key
  AND q.sheet_key=mark.sheet_key AND q.archive_removed_at IS NULL;
 RETURN answer;
END $$;
REVOKE ALL ON FUNCTION public.workspace_tools(uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.workspace_tools(uuid,text,jsonb) TO service_role;

-- Preserve private correction drafts. Identify an ongoing edit only to another
-- contracts employee already allowed to read that issued record in its branch.
DO $migration$
DECLARE src text:=pg_get_functiondef('contract_private.contract_archive(uuid,text,jsonb)'::regprocedure);
 marker text:='IF owner_id IS NOT NULL AND owner_id<>actor THEN RAISE insufficient_privilege; END IF;';
BEGIN
 IF strpos(src,marker)=0 THEN RAISE EXCEPTION 'Unexpected correction draft guard'; END IF;
 EXECUTE replace(src,marker,'IF owner_id IS NOT NULL AND owner_id<>actor THEN
   IF rr.issued AND action IN (''draft'',''issue'') AND contract_private.can_branch(c,rr.branch_id,actor) THEN
    RAISE SQLSTATE ''P4032'' USING MESSAGE=''Another employee is editing this archive'';
   END IF;
   RAISE insufficient_privilege;
  END IF;');
END $migration$;
