-- Trash holds recovery metadata for 72 hours. Issued revisions remain immutable.
CREATE TABLE contract_private.trash (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 company_id uuid NOT NULL REFERENCES app.companies, branch_id uuid NOT NULL REFERENCES app.branches,
 kind text NOT NULL CHECK(kind IN ('document','revision','draft','form','transfer')),
 record text NOT NULL, caption text NOT NULL, payload jsonb NOT NULL,
 removed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL DEFAULT (clock_timestamp()+interval '72 hours')
);
CREATE INDEX trash_branch_recent ON contract_private.trash(company_id,branch_id,removed_at DESC,id);
CREATE INDEX trash_expiry ON contract_private.trash(expires_at);
ALTER TABLE contract_private.trash ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON contract_private.trash FROM PUBLIC,anon,authenticated,service_role;
ALTER TABLE contract_private.workspace_records ADD COLUMN draft_removed_at timestamptz;

CREATE FUNCTION contract_private.trash_caption(d jsonb) RETURNS text LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT concat_ws(' · ',coalesce(nullif(d->>'buyer',''),nullif(d->>'externalBuyer',''),nullif(d->>'externalSeller',''),nullif(d->>'bookTitle',''),'مستند'),nullif(d->>'number',''))
$$;
CREATE FUNCTION contract_private.capture_trash() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
DECLARE c uuid; b uuid; k text; title text; info jsonb; rec text; snap jsonb; mark jsonb;
BEGIN
 IF TG_TABLE_NAME='sales_forms' THEN
  IF NEW.contract_key IS NOT NULL AND NEW.first_release IS NULL AND EXISTS(
    SELECT FROM app.contracts doc WHERE doc.client_key=NEW.contract_key AND doc.archive_removed_at=NEW.removed_at
  ) THEN RETURN NEW; END IF;
  c:=NEW.company_id;b:=NEW.branch_id;k:='form';rec:=NEW.id::text;title:=contract_private.trash_caption(OLD.data);
  info:=jsonb_build_object('removed',NEW.removed_at);
 ELSIF TG_TABLE_NAME='workspace_records' THEN
  SELECT r.company_id,r.branch_id INTO STRICT c,b FROM contract_private.reservations r WHERE r.client_key=NEW.client_key;
  k:='draft';rec:=NEW.client_key;title:=contract_private.trash_caption(OLD.draft);
  info:=jsonb_build_object('owner',OLD.draft_owner,'draft',OLD.draft,'version',NEW.version);
  NEW.draft_removed_at:=clock_timestamp();
 ELSE
  c:=NEW.company_id;b:=NEW.branch_id;rec:=NEW.client_key;
  SELECT r.custom_fields INTO STRICT snap FROM app.revisions r WHERE r.id=OLD.current_revision_id;
  title:=contract_private.trash_caption(snap);
  IF NEW.archive_removed_at IS NOT NULL THEN
   k:='document';
   SELECT coalesce(jsonb_agg(jsonb_build_object('id',q.id,'approved',q.approved,'revision',q.revision)), '[]') INTO mark
    FROM public.ownership_qr q JOIN app.companies co ON co.code=q.company WHERE co.id=c AND q.branch_id=b AND q.record_key=rec AND q.archive_removed_at IS NULL;
   info:=jsonb_build_object('removed',NEW.archive_removed_at,'revision',OLD.current_revision_id,'codes',mark);
   info:=info||jsonb_build_object('forms',coalesce((SELECT jsonb_agg(f.id) FROM contract_private.sales_forms f
     WHERE f.contract_key=rec AND f.company_id=c AND f.branch_id=b AND f.first_release IS NULL AND f.published IS NULL AND f.removed_at IS NULL),'[]'));
  ELSE
   k:='revision';
   SELECT coalesce(jsonb_agg(jsonb_build_object('id',q.id,'details',q.details,'letter',l.fields,'sheet',q.sheet_key,'fingerprint',q.fingerprint)), '[]') INTO mark
    FROM public.ownership_qr q JOIN app.companies co ON co.code=q.company LEFT JOIN contract_private.ownership_letter_content l ON l.id=q.id
    WHERE co.id=c AND q.branch_id=b AND q.record_key=rec AND q.archive_removed_at IS NULL AND
     EXISTS(SELECT FROM jsonb_each(CASE WHEN jsonb_typeof(snap->'verificationCodes')='object' THEN snap->'verificationCodes' ELSE '{}' END) e WHERE e.value->>'id'=q.id::text);
   info:=jsonb_build_object('revision',OLD.current_revision_id,'codes',mark);
  END IF;
 END IF;
 INSERT INTO contract_private.trash(company_id,branch_id,kind,record,caption,payload) VALUES(c,b,k,rec,title,info);
 RETURN NEW;
END $$;
CREATE FUNCTION contract_private.close_unpublished_contract_form() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 UPDATE contract_private.sales_forms SET removed_at=NEW.archive_removed_at,changed=clock_timestamp(),version=version+1
  WHERE contract_key=NEW.client_key AND company_id=NEW.company_id AND branch_id=NEW.branch_id
   AND first_release IS NULL AND published IS NULL AND removed_at IS NULL;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION contract_private.close_unpublished_contract_form() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER close_unpublished_contract_form AFTER UPDATE OF archive_removed_at ON app.contracts FOR EACH ROW
 WHEN (OLD.archive_removed_at IS NULL AND NEW.archive_removed_at IS NOT NULL) EXECUTE FUNCTION contract_private.close_unpublished_contract_form();
CREATE TRIGGER bin_form BEFORE UPDATE OF removed_at ON contract_private.sales_forms FOR EACH ROW
 WHEN (OLD.removed_at IS NULL AND NEW.removed_at IS NOT NULL) EXECUTE FUNCTION contract_private.capture_trash();
CREATE TRIGGER bin_draft BEFORE UPDATE OF deleted_draft ON contract_private.workspace_records FOR EACH ROW
 WHEN (OLD.draft IS NOT NULL AND NEW.draft IS NULL AND NEW.deleted_draft IS NOT NULL) EXECUTE FUNCTION contract_private.capture_trash();
CREATE TRIGGER bin_document BEFORE UPDATE ON app.contracts FOR EACH ROW WHEN(OLD.current_revision_id IS NOT NULL AND
 ((OLD.archive_removed_at IS NULL AND NEW.archive_removed_at IS NOT NULL) OR NEW.current_revision_id IS DISTINCT FROM OLD.current_revision_id))
 EXECUTE FUNCTION contract_private.capture_trash();

-- A deleted private reservation cannot be resaved by an editor left open on a different device.
DO $changes$
DECLARE src text; needle text;
BEGIN
 src:=pg_get_functiondef('contract_private.archive_before_repeat(uuid,text,jsonb)'::regprocedure);
 needle:='IF action IN (''draft'',''issue'') AND p ? ''baseRevision'' THEN';
 IF strpos(src,needle)=0 THEN RAISE EXCEPTION 'archive write guard changed'; END IF;
 EXECUTE replace(src,needle,'IF action IN (''draft'',''issue'') AND c.current_revision_id IS NULL AND EXISTS(SELECT FROM contract_private.workspace_records WHERE client_key=p->>''record'' AND draft_removed_at IS NOT NULL) THEN RAISE SQLSTATE ''PT409'' USING MESSAGE=''Draft has been removed''; END IF;
 '||needle);
 src:=pg_get_functiondef('public.workspace_documents(uuid,jsonb)'::regprocedure);
 needle:='(d.kind=''printed'' OR w.draft_owner=actor)';
 IF strpos(src,needle)=0 THEN RAISE EXCEPTION 'draft register changed'; END IF;
 src:=replace(src,needle,'(d.kind=''printed'' OR w.draft_owner=actor OR (mode=''drafts'' AND contract_private.can_manage(a.company_id,a.branch_id,actor)))');
 src:=replace(src,'''codes'',CASE WHEN mode=', '''foreignDraft'',q.kind=''draft'' AND mode=''drafts'' AND EXISTS(SELECT FROM contract_private.workspace_records wr WHERE wr.client_key=q.record AND wr.draft_owner<>actor),''codes'',CASE WHEN mode=');
 EXECUTE src;
 src:=pg_get_functiondef('public.contract_number(uuid,jsonb)'::regprocedure);
 needle:='IF p->>''mode''=''verify'' THEN';
 IF strpos(src,needle)=0 THEN RAISE EXCEPTION 'number verification changed'; END IF;
 EXECUTE replace(src,needle,'IF EXISTS(SELECT FROM contract_private.reservations res JOIN app.companies co ON co.id=res.company_id
   LEFT JOIN contract_private.workspace_records wr USING(client_key) LEFT JOIN app.contracts ct USING(client_key)
   WHERE co.code=p->>''company'' AND res.client_key=p->>''record'' AND contract_private.can_branch(co.id,res.branch_id,actor)
    AND (ct.archive_removed_at IS NOT NULL OR wr.draft_removed_at IS NOT NULL AND ct.current_revision_id IS NULL))
   THEN RAISE SQLSTATE ''PT409'' USING MESSAGE=''Document was removed''; END IF; '||needle);
END $changes$;

CREATE TABLE contract_private.restored_revisions(
 revision_id uuid PRIMARY KEY REFERENCES app.revisions(id), source_id uuid NOT NULL REFERENCES app.revisions(id)
);
ALTER TABLE contract_private.restored_revisions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON contract_private.restored_revisions FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION contract_private.signed_source(r uuid) RETURNS uuid LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT CASE WHEN EXISTS(SELECT FROM app.documents d WHERE d.revision_id=r AND d.purpose='signed_pdf') THEN r
 ELSE coalesce((SELECT source_id FROM contract_private.restored_revisions WHERE revision_id=r),r) END
$$;
REVOKE ALL ON FUNCTION contract_private.signed_source(uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION contract_private.reissue_from_trash(actor uuid,c app.contracts,source_id uuid) RETURNS jsonb
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE r app.revisions; f app.revision_finance; args jsonb; rows jsonb; v bigint; outcome jsonb;
BEGIN
 SELECT * INTO STRICT r FROM app.revisions WHERE contract_id=c.id AND id=source_id AND state='finalized';
 SELECT version INTO STRICT v FROM contract_private.workspace_records WHERE client_key=c.client_key AND draft IS NULL FOR UPDATE;
 SELECT * INTO f FROM app.revision_finance WHERE revision_id=r.id;
 SELECT coalesce(jsonb_agg(jsonb_build_object('kind',s.kind,'label',s.label,'amount',s.amount,'date',s.due_date) ORDER BY s.ordinal),'[]') INTO rows FROM app.payment_schedule s WHERE s.revision_id=r.id;
 args:=jsonb_build_object('record',c.client_key,'company',(SELECT code FROM app.companies WHERE id=c.company_id),
  'data',r.custom_fields,'config',contract_private.print_config(r),'baseRevision',c.current_revision_id,'version',v,
  'parties',(SELECT coalesce(jsonb_agg(jsonb_build_object('role',z.role,'name',z.full_name,'phone',z.phone,'identity',z.identity_number,'address',z.address)),'[]') FROM app.revision_parties z WHERE z.revision_id=r.id),
  'vehicles',(SELECT coalesce(jsonb_agg(jsonb_build_object('role',z.role,'vin',z.vin,'car',z.model_name,'color',z.color,'plate',z.plate)),'[]') FROM app.revision_vehicles z WHERE z.revision_id=r.id),
  'finance',jsonb_build_object('mode',f.mode,'total',f.total,'deposit',f.initial_amount,'depositDate',f.initial_date,'count',f.installment_count,'payment',f.installment_amount,'interval',f.interval_months,'earlyCount',f.phase_count,'earlyPayment',f.phase_amount,'split',f.cash_split,'rows',rows));
 -- A change receipt is single-use. Restore QR fields from the trusted bin snapshot below.
 IF jsonb_typeof(r.custom_fields->'verificationCodes')='object' THEN
  args:=jsonb_set(args,'{data,verificationCodes}',coalesce((SELECT jsonb_object_agg(k,value-'change') FROM jsonb_each(r.custom_fields->'verificationCodes') e(k,value)),'{}'));
 END IF;
 outcome:=public.contract_archive(actor,'issue',args);
 IF outcome->>'revision' IS NOT NULL AND (outcome->>'revision')::uuid IS DISTINCT FROM c.current_revision_id THEN
  INSERT INTO contract_private.restored_revisions VALUES((outcome->>'revision')::uuid,contract_private.signed_source(r.id));
 END IF;
 RETURN outcome;
END $$;

DO $transfer$
DECLARE src text:=pg_get_functiondef('public.workspace_tools(uuid,text,jsonb)'::regprocedure);
 needle text:='IF unit.revision_id IS NOT NULL THEN';
BEGIN
 IF strpos(src,needle)=0 THEN RAISE EXCEPTION 'transfer removal changed'; END IF;
 EXECUTE replace(src,needle,$body$
 INSERT INTO contract_private.trash(company_id,branch_id,kind,record,caption,payload)
 SELECT unit.company_id,unit.branch_id,'transfer',unit.record,coalesce(nullif(to_jsonb(unit)->>'buyer',''),'نقل ملكية'),
  jsonb_build_object('unit',unit.unit_id,'paper',unit.revision_id IS NOT NULL,'codes',coalesce((
   SELECT jsonb_agg(jsonb_build_object('id',q.id,'approved',q.approved,'revision',q.revision))
   FROM public.ownership_qr q WHERE NOT unit.paper_only AND q.archive_removed_at IS NULL AND
   (q.id=mark.id OR (q.ownership_letter AND q.company=mark.company AND q.branch_id=mark.branch_id AND q.record_key=mark.record_key AND q.sheet_key=mark.sheet_key))
  ),'[]'::jsonb));
 IF unit.revision_id IS NOT NULL THEN$body$);
END $transfer$;

CREATE FUNCTION public.workspace_trash(actor uuid,action text,p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE src app.companies; t contract_private.trash; c app.contracts; res contract_private.reservations; w contract_private.workspace_records; out jsonb;
BEGIN
 SELECT * INTO STRICT src FROM app.companies WHERE active AND code=p->>'company';
 IF actor IS NULL OR NOT contract_private.is_member(src.id,actor) THEN RAISE insufficient_privilege; END IF;
 IF action='trash_list' THEN
  IF contract_private.department(src.id,actor) NOT IN ('management','contracts') AND NOT EXISTS(
   SELECT FROM app.branches b WHERE b.company_id=src.id AND contract_private.can_manage(src.id,b.id,actor))
  THEN RAISE insufficient_privilege; END IF;
  RETURN (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.removed_at DESC,x.id DESC),'[]') FROM (
   SELECT t0.id,t0.kind,t0.caption,t0.removed_at,t0.expires_at,co.code AS company,b.name AS branch,contract_private.is_admin(co.id,actor) AS can_purge
   FROM contract_private.trash t0 JOIN app.branches b ON b.id=t0.branch_id JOIN app.companies co ON co.id=t0.company_id
   WHERE t0.expires_at>clock_timestamp() AND co.active AND (co.id=src.id OR co.shared_brand AND src.shared_brand)
    AND contract_private.can_branch(co.id,b.id,actor) AND (contract_private.can_manage(co.id,b.id,actor) OR contract_private.department(co.id,actor)='contracts')
    AND (NOT(p?'before') OR (t0.removed_at,t0.id)<((p->>'before')::timestamptz,(p->>'cursor')::uuid))
   ORDER BY t0.removed_at DESC,t0.id DESC LIMIT 100) x);
 END IF;
 IF action='trash_staff_draft' THEN
  SELECT * INTO STRICT res FROM contract_private.reservations WHERE company_id=src.id AND client_key=p->>'record' FOR UPDATE;
  PERFORM contract_private.authorize_write(src.id,res.branch_id,actor,true);
  SELECT * INTO STRICT w FROM contract_private.workspace_records WHERE client_key=res.client_key FOR UPDATE;
  IF w.draft IS NULL OR w.version IS DISTINCT FROM (p->>'version')::bigint THEN RAISE SQLSTATE 'PT409' USING MESSAGE='Draft changed'; END IF;
  UPDATE contract_private.workspace_records SET deleted_draft=draft,draft=NULL,draft_owner=NULL,deleted_by=actor,modified=clock_timestamp(),version=version+1 WHERE client_key=res.client_key;
  INSERT INTO app.audit_events(company_id,branch_id,actor_id,action,entity_type,entity_id) VALUES(src.id,res.branch_id,actor,action,'workspace_records',res.client_key);
  RETURN jsonb_build_object('version',w.version+1);
 END IF;
 IF action NOT IN ('trash_restore','trash_purge') THEN RAISE invalid_parameter_value; END IF;
 SELECT * INTO t FROM contract_private.trash WHERE id=(p->>'id')::uuid AND company_id=src.id AND expires_at>clock_timestamp();
 IF NOT FOUND THEN RAISE SQLSTATE 'PT409' USING MESSAGE='Trash item is no longer available'; END IF;
 PERFORM contract_private.authorize_write(src.id,t.branch_id,actor,false);
 IF NOT (contract_private.can_manage(src.id,t.branch_id,actor) OR contract_private.department(src.id,actor)='contracts') OR
    (action='trash_purge' AND NOT contract_private.is_admin(src.id,actor)) THEN RAISE insufficient_privilege; END IF;
 IF t.kind<>'form' THEN
  PERFORM 1 FROM contract_private.reservations WHERE company_id=src.id AND branch_id=t.branch_id AND client_key=t.record FOR UPDATE;
  SELECT * INTO c FROM app.contracts WHERE company_id=src.id AND client_key=t.record;
 ELSE
  PERFORM 1 FROM contract_private.sales_forms WHERE id=t.record::uuid AND company_id=src.id AND branch_id=t.branch_id FOR UPDATE;
 END IF;
 SELECT bin.* INTO t FROM contract_private.trash bin WHERE bin.id=t.id AND bin.expires_at>clock_timestamp() FOR UPDATE;
 IF NOT FOUND THEN RAISE SQLSTATE 'PT409' USING MESSAGE='Trash item changed'; END IF;
 IF action='trash_restore' THEN
  IF t.kind='form' THEN
   UPDATE contract_private.sales_forms SET removed_at=NULL,changed=clock_timestamp(),version=version+1
    WHERE id=t.record::uuid AND removed_at=(t.payload->>'removed')::timestamptz;
   IF NOT FOUND THEN RAISE SQLSTATE 'PT409'; END IF;
  ELSIF t.kind='document' THEN
   UPDATE app.contracts SET archive_removed_at=NULL WHERE id=c.id AND current_revision_id=(t.payload->>'revision')::uuid AND archive_removed_at=(t.payload->>'removed')::timestamptz;
   IF NOT FOUND THEN RAISE SQLSTATE 'PT409'; END IF;
   UPDATE contract_private.sales_forms SET removed_at=NULL,changed=clock_timestamp(),version=version+1
    WHERE contract_key=t.record AND company_id=src.id AND branch_id=t.branch_id AND removed_at=(t.payload->>'removed')::timestamptz AND (t.payload->'forms')?id::text;
   UPDATE contract_private.workspace_records SET version=version+1 WHERE client_key=t.record;
  ELSIF c.archive_removed_at IS NOT NULL THEN RAISE SQLSTATE 'PT409' USING MESSAGE='Restore the archived document first';
  ELSIF t.kind='draft' THEN
   UPDATE contract_private.workspace_records SET draft=t.payload->'draft',draft_owner=(t.payload->>'owner')::uuid,deleted_draft=NULL,draft_removed_at=NULL,version=version+1,modified=clock_timestamp()
    WHERE client_key=t.record AND draft IS NULL AND draft_removed_at IS NOT NULL AND deleted_draft=t.payload->'draft';
   IF NOT FOUND THEN RAISE SQLSTATE 'PT409' USING MESSAGE='Draft changed'; END IF;
  ELSIF t.kind='revision' THEN
   out:=contract_private.reissue_from_trash(actor,c,(t.payload->>'revision')::uuid);
   IF out->>'revision' IS NULL THEN RAISE SQLSTATE 'PT409' USING MESSAGE='Revision could not be restored'; END IF;
   UPDATE public.ownership_qr q SET details=item->'details',sheet_key=item->>'sheet',fingerprint=item->>'fingerprint',revision=q.revision+1
    FROM jsonb_array_elements(t.payload->'codes') item WHERE q.id=(item->>'id')::uuid AND q.company=src.code AND q.branch_id=t.branch_id AND q.record_key=t.record
    AND q.archive_removed_at IS NULL AND (q.details,q.sheet_key,q.fingerprint) IS DISTINCT FROM (item->'details',item->>'sheet',item->>'fingerprint');
   UPDATE contract_private.ownership_letter_content l SET fields=item->'letter' FROM jsonb_array_elements(t.payload->'codes') item
    WHERE l.id=(item->>'id')::uuid AND jsonb_typeof(item->'letter')='array';
  ELSIF t.kind='transfer' AND (t.payload->>'paper')::boolean THEN
   DELETE FROM contract_private.removed_transfer_units WHERE unit_id=(t.payload->>'unit')::uuid;
   IF NOT FOUND THEN RAISE SQLSTATE 'PT409'; END IF;
  END IF;
  IF t.kind IN ('document','transfer') THEN
   UPDATE public.ownership_qr q SET archive_removed_at=NULL,approved=(item->>'approved')::boolean,revision=q.revision+1
   FROM jsonb_array_elements(t.payload->'codes') item WHERE q.id=(item->>'id')::uuid AND q.company=src.code AND q.branch_id=t.branch_id AND q.record_key=t.record
    AND q.archive_removed_at IS NOT NULL AND q.revision=(item->>'revision')::bigint+1;
  END IF;
 END IF;
 DELETE FROM contract_private.trash WHERE id=t.id;
 INSERT INTO app.audit_events(company_id,branch_id,actor_id,action,entity_type,entity_id,detail) VALUES(src.id,t.branch_id,actor,action,'trash',t.id::text,jsonb_build_object('record',t.record,'kind',t.kind));
 RETURN 'true'::jsonb;
END $$;
REVOKE ALL ON FUNCTION contract_private.capture_trash(),contract_private.trash_caption(jsonb),contract_private.reissue_from_trash(uuid,app.contracts,uuid),public.workspace_trash(uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.workspace_trash(uuid,text,jsonb) TO service_role;
-- Retain only the short-lived recovery copy of a deleted private draft.
CREATE FUNCTION contract_private.release_trash_draft() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF OLD.kind='draft' THEN
  UPDATE contract_private.workspace_records SET deleted_draft=NULL WHERE client_key=OLD.record AND deleted_draft=OLD.payload->'draft'
   AND NOT EXISTS(SELECT FROM contract_private.trash x WHERE x.kind='draft' AND x.record=OLD.record AND x.payload->'draft'=OLD.payload->'draft');
 END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER release_draft_copy AFTER DELETE ON contract_private.trash FOR EACH ROW EXECUTE FUNCTION contract_private.release_trash_draft();
REVOKE ALL ON FUNCTION contract_private.release_trash_draft() FROM PUBLIC,anon,authenticated,service_role;
DO $schedule$
BEGIN
 IF EXISTS(SELECT FROM pg_available_extensions WHERE name='pg_cron') THEN
  CREATE EXTENSION IF NOT EXISTS pg_cron;
  PERFORM cron.schedule('contract-trash-expiry','*/10 * * * *','DELETE FROM contract_private.trash WHERE expires_at <= now()');
 END IF;
END $schedule$;

-- Existing tombstones can be recovered during the same 72-hour window.
INSERT INTO contract_private.trash(company_id,branch_id,kind,record,caption,payload,removed_at,expires_at)
SELECT c.company_id,c.branch_id,'document',c.client_key,contract_private.trash_caption(r.custom_fields),
 jsonb_build_object('removed',c.archive_removed_at,'revision',r.id,'forms','[]'::jsonb,
  'codes',coalesce((SELECT jsonb_agg(jsonb_build_object('id',q.id,'approved',false,'revision',q.revision-1))
    FROM public.ownership_qr q WHERE q.company=co.code AND q.branch_id=c.branch_id AND q.record_key=c.client_key AND q.archive_removed_at=c.archive_removed_at),'[]')),
 c.archive_removed_at,c.archive_removed_at+interval '72 hours'
FROM app.contracts c JOIN app.companies co ON co.id=c.company_id JOIN app.revisions r ON r.id=c.current_revision_id
WHERE c.archive_removed_at>clock_timestamp()-interval '72 hours';
INSERT INTO contract_private.trash(company_id,branch_id,kind,record,caption,payload,removed_at,expires_at)
SELECT f.company_id,f.branch_id,'form',f.id::text,contract_private.trash_caption(f.data),jsonb_build_object('removed',f.removed_at),
 f.removed_at,f.removed_at+interval '72 hours' FROM contract_private.sales_forms f WHERE f.removed_at>clock_timestamp()-interval '72 hours';
-- Older clients can have a private electronic form whose parent was previously deleted.
-- Resolve its visibility against the parent as well, including direct reads and the private picker.
DO $legacy$
DECLARE src text; needle text;
BEGIN
 src:=pg_get_functiondef('contract_private.sales_before_inbox(uuid,text,jsonb)'::regprocedure);
 src:=replace(src,'IF action=''forms_list'' THEN','IF action=''forms_list'' AND p->>''scope''=''removed'' THEN RETURN ''[]''::jsonb; END IF; IF action=''forms_list'' THEN');
 needle:='AND ((s.published IS NULL AND contract_private.can_manage';
 IF strpos(src,needle)=0 THEN RAISE EXCEPTION 'form listing changed'; END IF;
 src:=replace(src,needle,'AND NOT (s.first_release IS NULL AND s.contract_key IS NOT NULL AND EXISTS(SELECT FROM app.contracts ct WHERE ct.client_key=s.contract_key AND ct.archive_removed_at IS NOT NULL))
    '||needle);
 src:=replace(src,'IF f.removed_at IS NOT NULL THEN','IF f.first_release IS NULL AND f.contract_key IS NOT NULL AND EXISTS(SELECT FROM app.contracts ct WHERE ct.client_key=f.contract_key AND ct.archive_removed_at IS NOT NULL) THEN RAISE insufficient_privilege; END IF;
 IF f.removed_at IS NOT NULL THEN'); EXECUTE src;
 src:=pg_get_functiondef('public.workspace_documents(uuid,jsonb)'::regprocedure);
 needle:='AND s.published IS NULL AND s.removed_at IS NULL';
 IF strpos(src,needle)=0 THEN RAISE EXCEPTION 'form picker changed'; END IF;
 EXECUTE replace(src,needle,needle||' AND NOT (s.first_release IS NULL AND s.contract_key IS NOT NULL AND EXISTS(SELECT FROM app.contracts ct WHERE ct.client_key=s.contract_key AND ct.archive_removed_at IS NOT NULL))');
END $legacy$;

-- An exact restored issue can display its original signed file. New uploads always take precedence.
DO $signed$
DECLARE f regprocedure; src text; binding text;
BEGIN
 FOREACH f IN ARRAY ARRAY['contract_private.archive_op(uuid,text,jsonb)'::regprocedure,'contract_private.contract_archive(uuid,text,jsonb)'::regprocedure,
  'contract_private.archive_before_repeat(uuid,text,jsonb)'::regprocedure,'public.workspace_documents(uuid,jsonb)'::regprocedure,
  'contract_private.ownership_archive(uuid,text,jsonb)'::regprocedure] LOOP
  src:=pg_get_functiondef(f);
  FOREACH binding IN ARRAY ARRAY['r.id','i.id','q.revision','t.revision_id','s.id'] LOOP
   src:=replace(src,'revision_id='||binding||' AND z.purpose=''signed_pdf''','revision_id=contract_private.signed_source('||binding||') AND z.purpose=''signed_pdf''');
   src:=replace(src,'revision_id='||binding||' AND d.purpose=''signed_pdf''','revision_id=contract_private.signed_source('||binding||') AND d.purpose=''signed_pdf''');
   src:=replace(src,'revision_id='||binding||' AND purpose=''signed_pdf''','revision_id=contract_private.signed_source('||binding||') AND purpose=''signed_pdf''');
  END LOOP;
  IF f='contract_private.archive_op(uuid,text,jsonb)'::regprocedure THEN
   src:=replace(src,'WHERE revision_id=rev.id AND app.documents.purpose=p->>''purpose''',
    'WHERE revision_id=CASE WHEN p->>''purpose''=''signed_pdf'' THEN contract_private.signed_source(rev.id) ELSE rev.id END AND app.documents.purpose=p->>''purpose''');
  END IF;
  EXECUTE src;
 END LOOP;
END $signed$;
