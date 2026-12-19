-- Approval is synchronous. Keep the head, its print editions and the
-- approved layout atomic. No old print edition or archived revision is rebuilt.
CREATE FUNCTION contract_private.print_edition_settings(workspace uuid,build_id text,version_key text)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE bundled jsonb; base jsonb; design jsonb; pages jsonb; hashes jsonb; brands jsonb;
 shared boolean; layout jsonb; item record; custom jsonb; extra jsonb; letters jsonb; page jsonb;
 scopes text[]:='{}'; overrides jsonb[]:='{}';
BEGIN
 SELECT shared_brand INTO STRICT shared FROM app.companies WHERE id=workspace;
 SELECT settings INTO STRICT bundled FROM contract_private.print_seeds WHERE build=build_id;
 hashes:=bundled->'hashes';
 base:=bundled->'config';
 design:=base->'design';
 pages:=coalesce(design->'documentLayouts','{}');
 extra:=coalesce(base->'extraPages','[]');
 letters:=coalesce(base->'letterTemplates','[]');
 -- Match published_layouts(workspace, shared, '{}'). Choose the winner
 -- before checking its renderer, so an older compatible version cannot win.
 -- Visit keys in jsonb_each order to preserve extra-page and letter order.
 FOR item IN
  WITH winners AS MATERIALIZED (
   SELECT DISTINCT ON (t.template_key) t.template_key AS scope,v.id
   FROM app.templates t JOIN app.template_versions v ON v.template_id=t.id
   JOIN app.companies co ON co.id=t.company_id
   WHERE (CASE WHEN shared THEN co.shared_brand ELSE t.company_id=workspace END)
     AND t.template_key ~ '^(book|contract):'
   ORDER BY t.template_key, CASE WHEN shared THEN v.created_at END DESC,
            CASE WHEN NOT shared THEN v.version END DESC, v.id
  )
  SELECT w.scope AS key,v.layout AS body FROM winners w JOIN app.template_versions v ON v.id=w.id
   WHERE w.scope='contract:template-catalog'
      OR v.renderer_version IS NOT DISTINCT FROM coalesce(hashes->>w.scope,hashes->>'*')
   ORDER BY octet_length(w.scope),w.scope COLLATE "C"
 LOOP
  layout:=item.body;
  IF item.key='contract:template-catalog' THEN
   IF jsonb_typeof(layout->'retiredTemplates')<>'array' THEN CONTINUE; END IF;
   layout:=jsonb_build_object('pages','[]'::jsonb,'retiredTemplates',layout->'retiredTemplates',
     'retiredAt',contract_private.catalog_times(workspace),'bookColors',coalesce(layout->'bookColors','{}'));
   IF item.body?'variableRules' THEN
    layout:=layout||jsonb_build_object('variableRules',item.body->'variableRules');
   END IF;
  END IF;
  scopes:=array_append(scopes,item.key);
  overrides:=array_append(overrides,layout);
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
 -- Merge all replacements once instead of copying a growing multi-MB
 -- document after every template. Preserve any untouched built-in pages.
 IF cardinality(scopes)>0 THEN
  SELECT pages||jsonb_object_agg(t.k,t.v) INTO pages FROM unnest(scopes,overrides) AS t(k,v);
 END IF;
 SELECT jsonb_agg(coalesce((SELECT b FROM jsonb_array_elements(base->'companies') b WHERE b->>'id'=c.code LIMIT 1),
    '{"manager":"","background":"","values":{},"imageValues":{"headerLogo":""}}')
    ||c.brand_profile||jsonb_build_object('id',c.code,'name',c.name) ORDER BY (c.code='bakheet') DESC,c.code)
  INTO brands FROM app.companies c WHERE c.active AND contract_private.permission_scope(c.id)=workspace;
 IF brands IS NULL THEN RETURN NULL; END IF;
 RETURN base||jsonb_build_object('design',design||jsonb_build_object('documentLayouts',pages),
    'companies',brands,'extraPages',extra,'letterTemplates',letters,'sharedRevision',version_key,
    'issuedBranchOnLetters',true,'sharedHostVersion',1,'setupComplete',true,'offlineAgentConfigured',false);
END $$;
REVOKE ALL ON FUNCTION contract_private.print_edition_settings(uuid,text,text)
 FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION contract_private.prepare_print_edition(workspace uuid,build_id text)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE version_key text; cfg jsonb; digest bytea; company uuid;
BEGIN
 version_key:=build_id||':'||coalesce((SELECT revision::text FROM contract_private.layout_heads WHERE company_id=workspace),'0');
 cfg:=contract_private.print_edition_settings(workspace,build_id,version_key);
 IF cfg IS NULL THEN RETURN; END IF;
 digest:=sha256(convert_to(cfg::text,'UTF8'));
 FOR company IN SELECT id FROM app.companies c WHERE c.active AND contract_private.permission_scope(c.id)=workspace LOOP
  INSERT INTO contract_private.print_layouts(company_id,digest,settings) VALUES(company,digest,cfg)
   ON CONFLICT DO NOTHING;
  INSERT INTO contract_private.print_editions VALUES(company,version_key,digest);
 END LOOP;
END $$;

-- Faster TOAST compression on new writes where PostgreSQL includes LZ4.
-- Metadata only. Existing immutable layouts keep their original storage.
DO $compression$
BEGIN
 PERFORM set_config('lock_timeout','2s',true);
 ALTER TABLE contract_private.print_layouts ALTER COLUMN settings SET COMPRESSION lz4;
EXCEPTION WHEN feature_not_supported OR invalid_parameter_value OR undefined_object THEN
 RAISE NOTICE 'Using the installed PostgreSQL compression default';
END $compression$;

-- PostgREST applies these before execution. Allow time for both companies
-- without extending the database-wide limit or changing the lock timeout.
ALTER FUNCTION public.contract_portal(uuid,text,jsonb) SET statement_timeout TO '20s';
ALTER FUNCTION public.contract_review(uuid,text,jsonb) SET statement_timeout TO '20s';
NOTIFY pgrst, 'reload schema';
