-- Revisions keep form values and print-time metadata. A shared immutable rendering
-- configuration is stored only once per company, even across branches and staff.
CREATE TABLE contract_private.print_layouts (
  company_id uuid NOT NULL REFERENCES app.companies(id),
  digest bytea NOT NULL CHECK (octet_length(digest)=32),
  settings jsonb NOT NULL,
  PRIMARY KEY (company_id,digest)
);
ALTER TABLE contract_private.print_layouts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON contract_private.print_layouts FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER immutable_layout BEFORE UPDATE OR DELETE ON contract_private.print_layouts
  FOR EACH ROW EXECUTE FUNCTION contract_private.immutable_row();
ALTER TABLE app.revisions ADD COLUMN print_layout_digest bytea,
  ADD FOREIGN KEY (company_id,print_layout_digest) REFERENCES contract_private.print_layouts(company_id,digest);
CREATE INDEX revisions_print_layout ON app.revisions(company_id,print_layout_digest) WHERE print_layout_digest IS NOT NULL;

CREATE FUNCTION contract_private.share_print_layout() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE settings jsonb; meta jsonb;
BEGIN
 IF jsonb_typeof(NEW.company_snapshot->'design')='object' THEN
  SELECT coalesce(jsonb_object_agg(key,value),'{}') INTO meta FROM jsonb_each(NEW.company_snapshot)
    WHERE key IN ('fixed','issuedOwnershipPages','issuedBookPages');
  settings:=NEW.company_snapshot-ARRAY['fixed','issuedOwnershipPages','issuedBookPages'];
  NEW.print_layout_digest:=sha256(convert_to(settings::text,'UTF8'));
  INSERT INTO contract_private.print_layouts VALUES(NEW.company_id,NEW.print_layout_digest,settings)
    ON CONFLICT(company_id,digest) DO NOTHING;
  NEW.company_snapshot:=meta;
 ELSIF NEW.previous_revision_id IS NOT NULL THEN
  SELECT r.print_layout_digest INTO NEW.print_layout_digest FROM app.revisions r
   WHERE r.id=NEW.previous_revision_id AND r.company_id=NEW.company_id
     AND r.contract_id=NEW.contract_id AND r.company_snapshot=NEW.company_snapshot;
 ELSE NEW.print_layout_digest:=NULL;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER share_print_layout BEFORE INSERT OR UPDATE OF company_snapshot ON app.revisions
 FOR EACH ROW EXECUTE FUNCTION contract_private.share_print_layout();

CREATE FUNCTION contract_private.print_config(r app.revisions) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce((SELECT l.settings FROM contract_private.print_layouts l
  WHERE l.company_id=r.company_id AND l.digest=r.print_layout_digest),'{}'::jsonb)||r.company_snapshot
$$;
REVOKE ALL ON FUNCTION contract_private.share_print_layout(),contract_private.print_config(app.revisions)
 FROM PUBLIC,anon,authenticated,service_role;

-- Keep the existing authorization and revision checks in their original operations.
-- The expected markers also make this migration fail atomically on an unexpected schema.
DO $migration$
DECLARE change record; definition text;
BEGIN
 FOR change IN SELECT * FROM (VALUES
  ('contract_private.archive_op(uuid,text,jsonb)', '''config'',rev.company_snapshot', '''config'',contract_private.print_config(rev)'),
  ('contract_private.ownership_archive(uuid,text,jsonb)', 'fields:=contract_private.transfer_display_fields(s.custom_fields,u.qr_fields);',
   's.company_snapshot:=contract_private.print_config(s); fields:=contract_private.transfer_display_fields(s.custom_fields,u.qr_fields);'),
  ('contract_private.sales_form_op(uuid,text,jsonb)', '-''signedFile''-''customerPhoto''-''offlineNumber''', '-''signedFile''-''offlineNumber''')
 ) AS edits(signature,previous,replacement) LOOP
  definition:=pg_get_functiondef(change.signature::regprocedure);
  IF strpos(definition,change.previous)=0 THEN RAISE EXCEPTION 'Unexpected function definition for %',change.signature; END IF;
  EXECUTE replace(definition,change.previous,change.replacement);
 END LOOP;
END $migration$;

-- A browser that already sent this template may name the last revision instead of
-- transferring the full design again. Resolve it only within the target branch.
CREATE FUNCTION contract_private.reusable_print_settings(actor uuid,p jsonb) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT l.settings FROM app.companies co JOIN contract_private.reservations target ON target.company_id=co.id
 JOIN app.revisions r ON r.company_id=target.company_id AND r.branch_id=target.branch_id
 JOIN app.contracts c ON c.id=r.contract_id AND c.archive_removed_at IS NULL
 JOIN contract_private.print_layouts l ON l.company_id=r.company_id AND l.digest=r.print_layout_digest
 WHERE co.active AND co.code=p->>'company' AND target.client_key=p->>'record'
   AND r.id=(p->>'layoutFrom')::uuid AND r.state='finalized'
   AND contract_private.can_branch(co.id,target.branch_id,actor)
$$;
REVOKE ALL ON FUNCTION contract_private.reusable_print_settings(uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
DO $migration$
DECLARE def text:=pg_get_functiondef('public.contract_archive(uuid,text,jsonb)'::regprocedure);
 marker text:='result:=contract_private.archive_before_repeat(actor,action,p);';
BEGIN
 IF strpos(def,marker)=0 THEN RAISE EXCEPTION 'Unexpected archive entry point'; END IF;
 EXECUTE replace(def,marker,$body$
 IF action='issue' AND p?'layoutFrom' THEN
  result:=contract_private.reusable_print_settings(actor,p);
  IF result IS NULL THEN RETURN '{"needsLayout":true}'::jsonb; END IF;
  p:=jsonb_set(p,'{config}',result||(SELECT coalesce(jsonb_object_agg(key,value),'{}') FROM jsonb_each(p->'config')
    WHERE key IN ('fixed','issuedOwnershipPages','issuedBookPages')));
 END IF;
 result:=contract_private.archive_before_repeat(actor,action,p);
 IF action='issue' THEN
  result:=result||jsonb_build_object('layoutShared',EXISTS(SELECT FROM app.revisions r
    JOIN contract_private.print_layouts l ON l.company_id=r.company_id AND l.digest=r.print_layout_digest
    WHERE r.id=(result->>'revision')::uuid AND l.settings=((p->'config')-ARRAY['fixed','issuedOwnershipPages','issuedBookPages'])));
 END IF;$body$);
END $migration$;
