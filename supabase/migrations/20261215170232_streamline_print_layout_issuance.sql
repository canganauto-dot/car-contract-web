-- jsonb_each materializes even the multi-megabyte design. Look up only the
-- per-print fields, preserving the distinction between absent and JSON null.
CREATE FUNCTION contract_private.print_metadata(cfg jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT coalesce(jsonb_object_agg(k,cfg->k),'{}'::jsonb)
 FROM unnest(ARRAY['fixed','issuedOwnershipPages','issuedBookPages']) keys(k)
 WHERE cfg ? k
$$;

-- The composite FK guarantees a non-null digest has a company-owned layout.
CREATE FUNCTION contract_private.reusable_print_digest(actor uuid,p jsonb) RETURNS bytea
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT r.print_layout_digest
 FROM app.companies co JOIN contract_private.reservations target ON target.company_id=co.id
 JOIN app.revisions r ON r.company_id=target.company_id AND r.branch_id=target.branch_id
 JOIN app.contracts c ON c.id=r.contract_id AND c.archive_removed_at IS NULL
 WHERE co.active AND co.code=p->>'company' AND target.client_key=p->>'record'
   AND r.id=(p->>'layoutFrom')::uuid AND r.state='finalized'
   AND contract_private.can_branch(co.id,target.branch_id,actor)
$$;

-- A retry can return an older revision, even with changed print settings.
-- Only let the browser cache a reference matching the submitted layout.
CREATE FUNCTION contract_private.issued_layout_matches(actor uuid,p jsonb,rid uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT EXISTS(SELECT FROM app.revisions r WHERE r.id=rid AND r.print_layout_digest=
  CASE WHEN p?'layoutFrom' THEN contract_private.reusable_print_digest(actor,p)
  ELSE sha256(convert_to(((p->'config')-ARRAY['fixed','issuedOwnershipPages','issuedBookPages'])::text,'UTF8')) END)
$$;
REVOKE ALL ON FUNCTION contract_private.print_metadata(jsonb),contract_private.reusable_print_digest(uuid,jsonb),
 contract_private.issued_layout_matches(uuid,jsonb,uuid)
 FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION contract_private.share_print_layout() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE settings jsonb;
BEGIN
 IF jsonb_typeof(NEW.company_snapshot->'design')='object' THEN
  settings:=NEW.company_snapshot-ARRAY['fixed','issuedOwnershipPages','issuedBookPages'];
  NEW.print_layout_digest:=sha256(convert_to(settings::text,'UTF8'));
  INSERT INTO contract_private.print_layouts VALUES(NEW.company_id,NEW.print_layout_digest,settings)
    ON CONFLICT(company_id,digest) DO NOTHING;
  NEW.company_snapshot:=contract_private.print_metadata(NEW.company_snapshot);
 ELSIF TG_OP='INSERT' AND NEW.print_layout_digest IS NOT NULL THEN
  -- archive_op supplies a server-resolved digest and just the new metadata.
  RETURN NEW;
 ELSIF NEW.previous_revision_id IS NOT NULL THEN
  SELECT r.print_layout_digest INTO NEW.print_layout_digest FROM app.revisions r
   WHERE r.id=NEW.previous_revision_id AND r.company_id=NEW.company_id
     AND r.contract_id=NEW.contract_id AND r.company_snapshot=NEW.company_snapshot;
 ELSE NEW.print_layout_digest:=NULL;
 END IF;
 RETURN NEW;
END $$;

-- Readers may share the manifest lock. Asset assembly still takes FOR UPDATE
-- in guard_template_asset and remains excluded until the revision commits.
CREATE OR REPLACE FUNCTION contract_private.lock_template_manifest() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 PERFORM 1 FROM app.template_versions WHERE id=NEW.template_version_id FOR SHARE;
 RETURN NEW;
END $$;

-- Preserve the existing authorization, approvals and draft handling. Match the
-- exact deployed fragments before replacing the functions.
DO $migration$
DECLARE
 op text:=pg_get_functiondef('contract_private.archive_op(uuid,text,jsonb)'::regprocedure);
 wrapper text:=pg_get_functiondef('contract_private.archive_before_timeline(uuid,text,jsonb)'::regprocedure);
 entry_point text:=pg_get_functiondef('public.contract_archive(uuid,text,jsonb)'::regprocedure);
 replay text:=$old$RETURN (receipt.result-'formPublishedNow')||jsonb_build_object('superseded',$old$;
 change record;
BEGIN
 FOR change IN SELECT * FROM (VALUES
  ('DECLARE co app.companies;', 'DECLARE source_digest bytea; stored_digest bytea; cfg jsonb; co app.companies;'),
  ($old$  INSERT INTO app.templates(company_id,template_key,name,kind) VALUES(co.id,'issued:'||doc_kind,doc_kind,doc_kind) ON CONFLICT DO NOTHING;
  SELECT id INTO t FROM app.templates WHERE company_id=co.id AND template_key='issued:'||doc_kind FOR UPDATE;
  SELECT id INTO tv FROM app.template_versions WHERE template_id=t ORDER BY version DESC LIMIT 1;$old$,
   $new$  -- Only serialize creation of the first template version. Existing
  -- immutable versions can be referenced by concurrent independent issues.
  SELECT ver.id INTO tv FROM app.templates tmpl JOIN app.template_versions ver ON ver.template_id=tmpl.id
   WHERE tmpl.company_id=co.id AND tmpl.template_key='issued:'||doc_kind ORDER BY ver.version DESC LIMIT 1;
  IF tv IS NULL THEN
   INSERT INTO app.templates(company_id,template_key,name,kind) VALUES(co.id,'issued:'||doc_kind,doc_kind,doc_kind) ON CONFLICT DO NOTHING;
   SELECT id INTO t FROM app.templates WHERE company_id=co.id AND template_key='issued:'||doc_kind FOR UPDATE;
   SELECT id INTO tv FROM app.template_versions WHERE template_id=t ORDER BY version DESC LIMIT 1;
  END IF;$new$),
  ($old$  INSERT INTO app.revisions(company_id,branch_id,contract_id,revision_no,previous_revision_id,correction_reason,template_version_id,
   contract_date,contract_time,company_snapshot,organizer_snapshot,custom_fields,calculation_version,notes)$old$,
   $new$  cfg:=p->'config';
  IF p?'layoutFrom' THEN
   -- Never accept a digest from the caller. Recheck at the write even for
   -- internal callers that did not use the normal cache-miss preflight.
   source_digest:=contract_private.reusable_print_digest(actor,p);
   IF source_digest IS NULL THEN RAISE SQLSTATE 'PT409' USING MESSAGE='Print layout changed'; END IF;
   cfg:=contract_private.print_metadata(cfg);
  END IF;
  INSERT INTO app.revisions(company_id,branch_id,contract_id,revision_no,previous_revision_id,correction_reason,template_version_id,
   contract_date,contract_time,company_snapshot,print_layout_digest,organizer_snapshot,custom_fields,calculation_version,notes)$new$),
  ($old$p->'config',coalesce(d->>'organizer','')$old$, $new$cfg,source_digest,coalesce(d->>'organizer','')$new$),
  ('RETURNING id INTO rid;', 'RETURNING id,print_layout_digest INTO rid,stored_digest;'),
  ($old$  hash:=encode(sha256(convert_to(jsonb_build_array(d,p->'config',fin)::text,'UTF8')),'hex');$old$,
   $new$  -- Retain the exact original content hash. Only this step needs the
  -- full configuration when an existing layout was referenced.
  IF source_digest IS NOT NULL THEN
   SELECT l.settings||cfg INTO STRICT cfg FROM contract_private.print_layouts l
    WHERE l.company_id=co.id AND l.digest=source_digest;
  END IF;
  -- Same bytes as jsonb_build_array(d,cfg,fin)::text, without copying
  -- the entire JSON tree into another array. Letters have null finance.
  hash:=encode(sha256(convert_to(format('[%s, %s, %s]',d,cfg,coalesce(fin,'null'::jsonb)),'UTF8')),'hex');$new$),
  ($old$ RETURN jsonb_build_object('version',cv,'revision',rid);$old$,
   $new$ IF action='issue' THEN
  RETURN jsonb_build_object('version',cv,'revision',rid,'layoutShared',
    stored_digest IS NOT NULL AND (source_digest IS NOT NULL OR cfg?'design'));
 END IF;
 RETURN jsonb_build_object('version',cv,'revision',rid);$new$)
 ) AS edits(before_sql,after_sql) LOOP
  IF strpos(op,change.before_sql)=0 THEN RAISE EXCEPTION 'Unexpected archive operation: %',change.before_sql; END IF;
  op:=replace(op,change.before_sql,change.after_sql);
 END LOOP;

 FOR change IN SELECT * FROM (VALUES
  ($old$  result:=contract_private.reusable_print_settings(actor,p);
  IF result IS NULL THEN RETURN '{"needsLayout":true}'::jsonb; END IF;
  p:=jsonb_set(p,'{config}',result||(SELECT coalesce(jsonb_object_agg(key,value),'{}') FROM jsonb_each(p->'config')
    WHERE key IN ('fixed','issuedOwnershipPages','issuedBookPages')));$old$,
   $new$  IF contract_private.reusable_print_digest(actor,p) IS NULL THEN RETURN '{"needsLayout":true}'::jsonb; END IF;$new$),
  ($old$ IF action='issue' THEN
  result:=result||jsonb_build_object('layoutShared',coalesce((SELECT l.settings=((p->'config')-ARRAY['fixed','issuedOwnershipPages','issuedBookPages'])
    FROM app.revisions r JOIN contract_private.print_layouts l ON l.company_id=r.company_id AND l.digest=r.print_layout_digest
    WHERE r.id=(result->>'revision')::uuid),false));$old$,
   $new$ -- Only an idempotent issue can return a revision with a different layout.
 IF action='issue' AND NOT result?'layoutShared' THEN
  result:=result||jsonb_build_object('layoutShared',
    contract_private.issued_layout_matches(actor,p,(result->>'revision')::uuid));$new$)
 ) AS edits(before_sql,after_sql) LOOP
  IF strpos(wrapper,change.before_sql)=0 THEN RAISE EXCEPTION 'Unexpected archive wrapper: %',change.before_sql; END IF;
  wrapper:=replace(wrapper,change.before_sql,change.after_sql);
 END LOOP;
 IF strpos(entry_point,replay)=0 THEN RAISE EXCEPTION 'Unexpected confirmed print receipt'; END IF;
 EXECUTE replace(entry_point,replay,$new$RETURN (receipt.result-'formPublishedNow')||jsonb_build_object(
   'layoutShared',contract_private.issued_layout_matches(actor,p,(receipt.result->>'revision')::uuid),'superseded',$new$);
 EXECUTE op;
 EXECUTE wrapper;
END $migration$;
DROP FUNCTION contract_private.reusable_print_settings(uuid,jsonb);
