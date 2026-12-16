-- Built-in pages are provisioned by the release owner. Only an approval or
-- a new release assembles a print layout. Existing print layouts, snapshots,
-- archive reads and their checksums retain the original format.
CREATE TABLE contract_private.print_seeds (
 build text PRIMARY KEY CHECK(build ~ '^[0-9a-f]{64}$'),
 settings jsonb NOT NULL CHECK(jsonb_typeof(settings#>'{config,design}')='object'),
 registered_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE contract_private.print_editions (
 company_id uuid NOT NULL REFERENCES app.companies(id),
 version_key text NOT NULL,
 digest bytea NOT NULL,
 PRIMARY KEY(company_id,version_key),
 FOREIGN KEY(company_id,digest) REFERENCES contract_private.print_layouts(company_id,digest)
);
ALTER TABLE contract_private.print_seeds ENABLE ROW LEVEL SECURITY;
ALTER TABLE contract_private.print_editions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON contract_private.print_seeds,contract_private.print_editions FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER immutable_print_seed BEFORE UPDATE OR DELETE ON contract_private.print_seeds
 FOR EACH ROW EXECUTE FUNCTION contract_private.immutable_row();
CREATE TRIGGER immutable_print_edition BEFORE UPDATE OR DELETE ON contract_private.print_editions
 FOR EACH ROW EXECUTE FUNCTION contract_private.immutable_row();

-- Match PagesTemplates.read: the seed supplies default sheets. Only the
-- approved overrides for this build can replace them. Capture linked pages,
-- catalog retirement dates and the brands as they stand at publication.
CREATE FUNCTION contract_private.prepare_print_edition(workspace uuid,build_id text)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE bundled jsonb; base jsonb; design jsonb; pages jsonb; heads jsonb; brands jsonb;
 shared boolean; version_key text; layout jsonb; item record; custom jsonb;
 cfg jsonb; digest bytea; company uuid; extra jsonb; letters jsonb; page jsonb;
BEGIN
 SELECT shared_brand INTO STRICT shared FROM app.companies WHERE id=workspace;
 SELECT settings INTO STRICT bundled FROM contract_private.print_seeds WHERE build=build_id;
 heads:=contract_private.published_layouts(workspace,shared,'{}');
 version_key:=build_id||':'||(heads->>'revision');
 base:=bundled->'config';
 design:=base->'design';
 pages:=coalesce(design->'documentLayouts','{}');
 extra:=coalesce(base->'extraPages','[]');
 letters:=coalesce(base->'letterTemplates','[]');
 FOR item IN SELECT key,value FROM jsonb_each(heads->'layouts') LOOP
  layout:=item.value->'layout';
  IF item.key='contract:template-catalog' THEN
   IF jsonb_typeof(layout->'retiredTemplates')<>'array' THEN CONTINUE; END IF;
   layout:=jsonb_build_object('pages','[]'::jsonb,'retiredTemplates',layout->'retiredTemplates',
     'retiredAt',contract_private.catalog_times(workspace),'bookColors',coalesce(layout->'bookColors','{}'));
   IF item.value->'layout'?'variableRules' THEN
    layout:=layout||jsonb_build_object('variableRules',item.value#>'{layout,variableRules}');
   END IF;
  ELSIF item.value->>'baseHash' IS DISTINCT FROM coalesce(bundled->'hashes'->>item.key,bundled#>>'{hashes,*}') THEN
   CONTINUE;
  END IF;
  pages:=pages||jsonb_build_object(item.key,layout);
  FOR page IN SELECT value FROM jsonb_array_elements(layout->'pages') LOOP
   IF page->>'addedFor' IS NOT NULL THEN CONTINUE; END IF;
   IF (page->>'id')::numeric>8 AND NOT extra @> jsonb_build_array(jsonb_build_object('id',page->'id')) THEN
    extra:=extra||jsonb_build_array(jsonb_build_object('id',page->'id','name',page->'name'));
   END IF;
   IF item.key='book:'||(page->>'id') AND (page->>'id')::numeric>=12000 AND
      NOT letters @> jsonb_build_array(jsonb_build_object('id',page->'id')) THEN
    letters:=letters||jsonb_build_array(jsonb_build_object('id',page->'id','name',page->'name','body',''));
   END IF;
  END LOOP;
  IF item.key LIKE 'contract:template-%' THEN
   SELECT value INTO custom FROM jsonb_array_elements(layout->'contractTemplates')
    WHERE 'contract:'||(value->>'id')=item.key LIMIT 1;
   IF custom IS NOT NULL AND NOT coalesce(design->'contractTemplates','[]') @> jsonb_build_array(jsonb_build_object('id',custom->'id')) THEN
    design:=design||jsonb_build_object('contractTemplates',coalesce(design->'contractTemplates','[]')||jsonb_build_array(custom));
   END IF;
  END IF;
 END LOOP;
 SELECT jsonb_agg(coalesce((SELECT b FROM jsonb_array_elements(base->'companies') b WHERE b->>'id'=c.code LIMIT 1),
    '{"manager":"","background":"","values":{},"imageValues":{"headerLogo":""}}')
    ||c.brand_profile||jsonb_build_object('id',c.code,'name',c.name) ORDER BY (c.code='bakheet') DESC,c.code)
  INTO brands FROM app.companies c WHERE c.active AND contract_private.permission_scope(c.id)=workspace;
 IF brands IS NULL THEN RETURN; END IF;
 cfg:=base||jsonb_build_object('design',design||jsonb_build_object('documentLayouts',pages),
    'companies',brands,'extraPages',extra,'letterTemplates',letters,'sharedRevision',version_key,
    'issuedBranchOnLetters',true,'sharedHostVersion',1,'setupComplete',true,'offlineAgentConfigured',false);
 digest:=sha256(convert_to(cfg::text,'UTF8'));
 FOR company IN SELECT id FROM app.companies c WHERE c.active AND contract_private.permission_scope(c.id)=workspace LOOP
  INSERT INTO contract_private.print_layouts(company_id,digest,settings) VALUES(company,digest,cfg)
   ON CONFLICT DO NOTHING;
  INSERT INTO contract_private.print_editions VALUES(company,version_key,digest);
 END LOOP;
END $$;

CREATE FUNCTION contract_private.pin_print_edition() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE root uuid; latest text;
BEGIN
 IF TG_TABLE_NAME='print_seeds' THEN
  FOR root IN SELECT DISTINCT contract_private.permission_scope(c.id) FROM app.companies c WHERE c.active LOOP
   IF root IS NOT NULL THEN PERFORM contract_private.prepare_print_edition(root,NEW.build); END IF;
  END LOOP;
 ELSE
  SELECT build INTO latest FROM contract_private.print_seeds ORDER BY registered_at DESC LIMIT 1;
  IF latest IS NOT NULL AND NEW.company_id=contract_private.permission_scope(NEW.company_id)
  THEN PERFORM contract_private.prepare_print_edition(NEW.company_id,latest); END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER pin_print_edition AFTER INSERT OR UPDATE OF revision ON contract_private.layout_heads
 FOR EACH ROW EXECUTE FUNCTION contract_private.pin_print_edition();
CREATE TRIGGER register_print_build AFTER INSERT ON contract_private.print_seeds
 FOR EACH ROW EXECUTE FUNCTION contract_private.pin_print_edition();

-- A change to the letterhead also creates a new revision, never an edit to
-- a previously issued design. Only brand_save changes these fields in the app.
CREATE FUNCTION contract_private.pin_print_brand() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE root uuid;
BEGIN
 IF NOT EXISTS(SELECT FROM contract_private.print_seeds) THEN RETURN NEW; END IF;
 root:=contract_private.permission_scope(NEW.id);
 IF root IS NOT NULL THEN
  INSERT INTO contract_private.layout_heads VALUES(root,gen_random_uuid())
   ON CONFLICT(company_id) DO UPDATE SET revision=excluded.revision;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER pin_print_brand AFTER INSERT OR UPDATE OF brand_profile,name ON app.companies
 FOR EACH ROW EXECUTE FUNCTION contract_private.pin_print_brand();

CREATE FUNCTION contract_private.approved_print_digest(actor uuid,p jsonb) RETURNS bytea
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT e.digest FROM app.companies c JOIN contract_private.print_editions e ON e.company_id=c.id
 JOIN contract_private.reservations t ON t.company_id=c.id
 WHERE c.active AND c.code=p->>'company' AND t.client_key=p->>'record'
  AND e.version_key=p->>'designVersion' AND contract_private.can_branch(c.id,t.branch_id,actor)
$$;
REVOKE ALL ON FUNCTION contract_private.prepare_print_edition(uuid,text),contract_private.pin_print_edition(),
 contract_private.pin_print_brand(),contract_private.approved_print_digest(uuid,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;

-- Resolve only the approved key in this company. A bad key aborts the issue,
-- never substitutes today's version. Reuse the established hashing and read path.
DO $migration$
DECLARE
 op text:=pg_get_functiondef('contract_private.archive_op(uuid,text,jsonb)'::regprocedure);
 before_pin text:=$s$  cfg:=p->'config';
  IF p?'layoutFrom' THEN$s$;
BEGIN
 IF strpos(op,before_pin)=0 THEN RAISE EXCEPTION 'Unexpected archive implementation'; END IF;
 EXECUTE replace(op,before_pin,$s$  cfg:=p->'config';
  IF p?'designVersion' THEN
   IF p?'layoutFrom' OR jsonb_typeof(cfg) IS DISTINCT FROM 'object' OR
     (cfg-ARRAY['fixed','issuedOwnershipPages','issuedBookPages','printSides','provinceAgents'])<>'{}'
   THEN RAISE invalid_parameter_value; END IF;
   source_digest:=contract_private.approved_print_digest(actor,p);
   IF source_digest IS NULL THEN RAISE SQLSTATE 'PT409' USING MESSAGE='Unknown approved design version'; END IF;
  ELSIF p?'layoutFrom' THEN$s$);
END $migration$;

CREATE OR REPLACE FUNCTION contract_private.issued_layout_matches(actor uuid,p jsonb,rid uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT EXISTS(SELECT FROM app.revisions r WHERE r.id=rid AND r.print_layout_digest=
  CASE WHEN p?'designVersion' THEN contract_private.approved_print_digest(actor,p)
       WHEN p?'layoutFrom' THEN contract_private.reusable_print_digest(actor,p)
       ELSE sha256(convert_to(((p->'config')-ARRAY['fixed','issuedOwnershipPages','issuedBookPages'])::text,'UTF8')) END)
$$;

DO $migration$
DECLARE src text:=pg_get_functiondef('public.contract_portal(uuid,text,jsonb)'::regprocedure);
 marker text:=$s$IF action='publish' AND distribution IS NOT NULL THEN$s$;
BEGIN
 IF strpos(src,marker)=0 THEN RAISE EXCEPTION 'Unexpected approval response'; END IF;
 EXECUTE replace(src,marker,$s$IF action IN ('publish','layouts') AND payload?'printBuild' THEN
   result:=result||jsonb_build_object('printAvailable',EXISTS(
    SELECT FROM contract_private.print_editions e JOIN app.companies c ON c.id=e.company_id
    WHERE c.code=payload->>'company' AND e.version_key=(payload->>'printBuild')||':'||(result->>'revision')));
  END IF;
  $s$||marker);
END $migration$;
