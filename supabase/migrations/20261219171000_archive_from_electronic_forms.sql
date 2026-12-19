-- A print receipt is a pointer to an electronic form and a versioned layout.
-- No legacy row is migrated. Do not re-render an older receipt from today's
-- mutable sales form, which can be corrected, reassigned or removed.
--
-- The shared part of an electronic form is either live (sales_forms.data),
-- or sealed on the first subsequent edit. All receipts for the same version
-- share that source. No second copy of the common values at print time.
CREATE TABLE contract_private.form_sources (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 live_form uuid UNIQUE REFERENCES contract_private.sales_forms(id),
 sealed jsonb,
 CHECK ((live_form IS NOT NULL AND sealed IS NULL) OR
        (live_form IS NULL AND sealed IS NOT NULL AND jsonb_typeof(sealed)='object'))
);
CREATE TABLE contract_private.issued_forms (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 company_id uuid NOT NULL,
 branch_id uuid NOT NULL,
 source_id uuid REFERENCES contract_private.form_sources(id),
 omitted text[] NOT NULL DEFAULT '{}',
 fields jsonb NOT NULL CHECK(jsonb_typeof(fields)='object'),
 created_xid xid8 NOT NULL DEFAULT pg_current_xact_id(),
 UNIQUE(company_id,branch_id,id),
 FOREIGN KEY(company_id,branch_id) REFERENCES app.branches(company_id,id)
);
CREATE INDEX issued_forms_by_source ON contract_private.issued_forms(source_id) WHERE source_id IS NOT NULL;
ALTER TABLE contract_private.form_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE contract_private.issued_forms ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON contract_private.form_sources,contract_private.issued_forms FROM PUBLIC,anon,authenticated,service_role;

ALTER TABLE app.revisions ADD COLUMN issued_form_id uuid,
 ADD CONSTRAINT issued_form_scope FOREIGN KEY(company_id,branch_id,issued_form_id)
 REFERENCES contract_private.issued_forms(company_id,branch_id,id),
 ADD CONSTRAINT no_duplicate_issued_fields CHECK(issued_form_id IS NULL OR custom_fields='{}'::jsonb);
CREATE UNIQUE INDEX revision_issued_form ON app.revisions(issued_form_id) WHERE issued_form_id IS NOT NULL;

-- Copy on write, only for a version actually referenced by a print. Keep
-- deletion/restoration and branch changes independent of archive retention.
CREATE FUNCTION contract_private.seal_form_source() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_OP='UPDATE' AND OLD.company_id=NEW.company_id AND OLD.branch_id=NEW.branch_id
    AND OLD.data::text=NEW.data::text THEN RETURN NEW; END IF;
 UPDATE contract_private.form_sources SET sealed=OLD.data,live_form=NULL WHERE live_form=OLD.id;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER zz_seal_form_source BEFORE UPDATE OR DELETE
 ON contract_private.sales_forms FOR EACH ROW EXECUTE FUNCTION contract_private.seal_form_source();

-- The exact form fields consumed by the original printer. Do not expose a
-- sales-only field or accept a form ID supplied by a client.
CREATE FUNCTION contract_private.revision_data(receipt app.revisions) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE result jsonb;
BEGIN
 IF receipt.issued_form_id IS NULL THEN RETURN receipt.custom_fields; END IF;
 SELECT CASE WHEN f.source_id IS NULL THEN f.fields
             ELSE (coalesce(s.sealed,live.data)-f.omitted)||f.fields END
 INTO STRICT result FROM contract_private.issued_forms f
 LEFT JOIN contract_private.form_sources s ON s.id=f.source_id
 LEFT JOIN contract_private.sales_forms live ON live.id=s.live_form
 WHERE f.id=receipt.issued_form_id AND f.company_id=receipt.company_id AND f.branch_id=receipt.branch_id;
 IF result IS NULL THEN RAISE EXCEPTION 'Missing issued form source' USING ERRCODE='23514'; END IF;
 RETURN result;
END $$;

-- All authorizations and version checks are performed by the original archive
-- operation. It creates the form before finalizing and before automatic sales
-- publication. Link only the new form from this transaction, after publication.
CREATE FUNCTION contract_private.link_issued_form(rid uuid) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE inputs contract_private.issued_forms; sale contract_private.sales_forms;
 source uuid; keep jsonb; skip_keys text[]; doc_key text; doc_kind text;
BEGIN
 SELECT f.* INTO inputs FROM app.revisions r JOIN contract_private.issued_forms f ON f.id=r.issued_form_id
 WHERE r.id=rid AND f.created_xid=pg_current_xact_id() AND f.source_id IS NULL;
 IF NOT FOUND THEN RETURN; END IF;
 SELECT c.client_key,c.kind INTO STRICT doc_key,doc_kind
 FROM app.contracts c JOIN app.revisions r ON r.contract_id=c.id WHERE r.id=rid;
 IF doc_kind='letter' THEN RETURN; END IF;
 SELECT f.* INTO sale FROM contract_private.sales_forms f
 WHERE f.id=coalesce((SELECT t.form_id FROM contract_private.repeat_contracts t WHERE t.client_key=doc_key),
                     (SELECT t.id FROM contract_private.sales_forms t WHERE t.contract_key=doc_key))
   AND contract_private.same_work_branch(f.branch_id,inputs.branch_id)
   AND contract_private.permission_scope(f.company_id)=contract_private.permission_scope(inputs.company_id)
   AND f.removed_at IS NULL
 FOR UPDATE;
 IF NOT FOUND THEN RETURN; END IF;
 -- Exact JSON text equality includes numeric scale. Preserve missing keys,
 -- JSON nulls, manual corrections, additional book fields and the print QR.
 SELECT coalesce(jsonb_object_agg(k,v),'{}'::jsonb) INTO keep
 FROM jsonb_each(inputs.fields) pair(k,v) WHERE (sale.data->k)::text IS DISTINCT FROM v::text;
 IF keep=inputs.fields THEN RETURN; END IF;
 SELECT ARRAY(SELECT k FROM jsonb_object_keys(sale.data) k WHERE NOT inputs.fields ? k) INTO skip_keys;
 IF ((sale.data-skip_keys)||keep)::text IS DISTINCT FROM inputs.fields::text THEN
  RAISE EXCEPTION 'Issued form differs from print' USING ERRCODE='23514';
 END IF;
 SELECT id INTO source FROM contract_private.form_sources WHERE live_form=sale.id;
 IF NOT FOUND THEN
  INSERT INTO contract_private.form_sources(live_form) VALUES(sale.id) RETURNING id INTO source;
 END IF;
 UPDATE contract_private.issued_forms SET source_id=source,fields=keep,omitted=skip_keys WHERE id=inputs.id;
END $$;

-- Only the lossless link in the creating transaction, and a one-time
-- transition from the referenced sales row to its exact prior value, are valid.
CREATE FUNCTION contract_private.guard_form_storage() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF TG_OP='UPDATE' AND TG_TABLE_NAME='issued_forms' THEN
  IF OLD.created_xid=pg_current_xact_id() AND OLD.source_id IS NULL AND NEW.source_id IS NOT NULL
   AND (NEW.id,NEW.company_id,NEW.branch_id,NEW.created_xid)=(OLD.id,OLD.company_id,OLD.branch_id,OLD.created_xid)
   AND EXISTS (SELECT FROM contract_private.form_sources s JOIN contract_private.sales_forms f ON f.id=s.live_form
               WHERE s.id=NEW.source_id AND ((f.data-NEW.omitted)||NEW.fields)::text=OLD.fields::text)
  THEN RETURN NEW; END IF;
 ELSIF TG_OP='UPDATE' AND TG_TABLE_NAME='form_sources' THEN
  IF OLD.live_form IS NOT NULL AND NEW.live_form IS NULL AND NEW.id=OLD.id AND
     EXISTS(SELECT FROM contract_private.sales_forms s WHERE s.id=OLD.live_form AND s.data::text=NEW.sealed::text)
  THEN RETURN NEW; END IF;
 END IF;
 RAISE EXCEPTION 'Issued form is immutable' USING ERRCODE='55000';
END $$;
CREATE TRIGGER guard_issued_forms BEFORE UPDATE OR DELETE ON contract_private.issued_forms
 FOR EACH ROW EXECUTE FUNCTION contract_private.guard_form_storage();
CREATE TRIGGER guard_form_sources BEFORE UPDATE OR DELETE ON contract_private.form_sources
 FOR EACH ROW EXECUTE FUNCTION contract_private.guard_form_storage();
REVOKE ALL ON FUNCTION contract_private.seal_form_source(),contract_private.revision_data(app.revisions),
 contract_private.link_issued_form(uuid),contract_private.guard_form_storage() FROM PUBLIC,anon,authenticated,service_role;

-- Preserve the existing functions' grants, actor checks, search paths and
-- statement timeouts. Only route the explicitly listed receipt readers through
-- the shared resolver. Letters already have one input and no sales form.
DO $migration$
DECLARE fn regprocedure; def text; patched text; marker text;
BEGIN
 FOREACH fn IN ARRAY ARRAY[
  'contract_private.apply_transfer_archive()'::regprocedure,
  'contract_private.archive_before_print_conflicts(uuid,text,jsonb)'::regprocedure,
  'contract_private.archive_before_repeat(uuid,text,jsonb)'::regprocedure,
  'contract_private.archive_op(uuid,text,jsonb)'::regprocedure,
  'contract_private.capture_trash()'::regprocedure,
  'contract_private.contract_archive(uuid,text,jsonb)'::regprocedure,
  'contract_private.dealer_qr_fields(public.ownership_qr)'::regprocedure,
  'contract_private.index_transfer_prints()'::regprocedure,
  'contract_private.ownership_archive(uuid,text,jsonb)'::regprocedure,
  'contract_private.printed_transfers(uuid,jsonb,jsonb)'::regprocedure,
  'contract_private.reissue_from_trash(uuid,app.contracts,uuid)'::regprocedure,
  'contract_private.validate_finance(uuid)'::regprocedure,
  'public.document_qr(uuid,text,jsonb)'::regprocedure,
  'public.repeat_contract(uuid,text,jsonb)'::regprocedure,
  'public.workspace_documents(uuid,jsonb)'::regprocedure,
  'public.workspace_trash(uuid,text,jsonb)'::regprocedure
 ] LOOP
  def:=pg_get_functiondef(fn);
  patched:=regexp_replace(def,'\m(r|rev|i|prior|src|base|s)\.custom_fields\M','contract_private.revision_data(\1)','g');
  IF patched=def OR strpos(patched,'.custom_fields')>0 THEN RAISE EXCEPTION 'Review receipt fields for %',fn; END IF;
  EXECUTE patched;
 END LOOP;

 def:=pg_get_functiondef('contract_private.archive_op(uuid,text,jsonb)'::regprocedure);
 marker:='INSERT INTO app.revisions(company_id,branch_id,contract_id,revision_no,previous_revision_id,correction_reason,template_version_id,';
 IF strpos(def,marker)=0 OR strpos(def,'DECLARE source_digest bytea;')=0 OR
    strpos(def,'organizer_snapshot,custom_fields,calculation_version,notes)')=0 OR
    strpos(def,',d,''contract-math-v1'',coalesce(d->>''notes'',''''))')=0
 THEN RAISE EXCEPTION 'Unexpected contract issuance'; END IF;
 def:=replace(def,'DECLARE source_digest bytea;','DECLARE input_id uuid; source_digest bytea;');
 def:=replace(def,marker,$new$IF doc_kind<>'letter' THEN
   INSERT INTO contract_private.issued_forms(company_id,branch_id,fields)
    VALUES(co.id,rr.branch_id,d) RETURNING id INTO input_id;
  END IF;
  $new$||marker);
 def:=replace(def,'organizer_snapshot,custom_fields,calculation_version,notes)',
   'organizer_snapshot,issued_form_id,custom_fields,calculation_version,notes)');
 def:=replace(def,$old$,d,'contract-math-v1',coalesce(d->>'notes',''))$old$,
   $new$,input_id,CASE WHEN input_id IS NULL THEN d ELSE '{}'::jsonb END,'contract-math-v1',coalesce(d->>'notes',''))$new$);
 -- Older generated downloads remain readable. Never accept a new generated
 -- PDF through the upload path, even from a stale client.
 marker:='IF action IN (''reserve_file'',''publish_file'') THEN';
 IF strpos(def,marker)=0 THEN RAISE EXCEPTION 'Unexpected archive upload'; END IF;
 def:=replace(def,marker,marker||' IF purpose IS DISTINCT FROM ''signed_pdf'' THEN RAISE invalid_parameter_value; END IF;');
 EXECUTE def;

 def:=pg_get_functiondef('public.contract_archive(uuid,text,jsonb)'::regprocedure);
 marker:='outcome:=contract_private.archive_before_print_conflicts(actor,action,p);';
 IF strpos(def,marker)=0 OR strpos(def,'RETURN contract_private.archive_before_print_conflicts(actor,action,p);')=0
 THEN RAISE EXCEPTION 'Unexpected confirmation paths'; END IF;
 def:=replace(def,marker,marker||$new$
 IF outcome->>'revision' IS NOT NULL THEN PERFORM contract_private.link_issued_form((outcome->>'revision')::uuid); END IF;$new$);
 def:=replace(def,'RETURN contract_private.archive_before_print_conflicts(actor,action,p);',$new$outcome:=contract_private.archive_before_print_conflicts(actor,action,p);
  IF action='issue' AND outcome->>'revision' IS NOT NULL THEN PERFORM contract_private.link_issued_form((outcome->>'revision')::uuid); END IF;
  RETURN outcome;$new$);
 EXECUTE def;
END $migration$;
