BEGIN;

-- The register of retired keys stays independent of approved content. Snapshots
-- still render historical issues, even after the key can no longer be restored.
CREATE FUNCTION contract_private.catalog_times(workspace uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 WITH latest AS (
   SELECT v.layout, v.template_id FROM app.templates t JOIN app.template_versions v ON t.id=v.template_id
   WHERE t.company_id=workspace AND t.template_key='contract:template-catalog'
   ORDER BY v.version DESC LIMIT 1
 )
 SELECT coalesce(jsonb_object_agg(item.key,coalesce(
   (l.layout->'retiredAt'->>item.key)::bigint,
   -- Existing catalog entries predate the server timestamp map.
   (SELECT floor(extract(epoch FROM min(v.created_at))*1000)::bigint FROM app.template_versions v
    WHERE v.template_id=l.template_id AND v.version>coalesce((
     SELECT max(u.version) FROM app.template_versions u WHERE u.template_id=l.template_id
      AND NOT coalesce((u.layout->'retiredTemplates')?item.key,false)),0))
 )), '{}')
 FROM latest l CROSS JOIN LATERAL jsonb_array_elements_text(l.layout->'retiredTemplates') AS item(key)
$$;

-- Apply document defaults inside the same transaction as the first book
-- publication. Never replace an existing branch's archive or individual rules.
CREATE FUNCTION contract_private.distribute_book(actor uuid,brand text,scope text,audience jsonb) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE company uuid; b record; profile jsonb;
BEGIN
 SELECT id INTO company FROM app.companies WHERE code=brand AND active;
 IF company IS NULL OR NOT contract_private.is_admin(company,actor)
   OR NOT contract_private.is_admin(contract_private.permission_scope(company),actor)
   OR scope IS NULL OR scope !~ '^book:[0-9]{1,16}$' THEN RAISE insufficient_privilege; END IF;
 IF audience IS DISTINCT FROM '"all"'::jsonb THEN
  IF jsonb_typeof(audience) IS DISTINCT FROM 'array' OR jsonb_array_length(audience)=0 THEN RAISE invalid_parameter_value; END IF;
  IF EXISTS(SELECT FROM jsonb_array_elements_text(audience) i(id) WHERE NOT EXISTS(
    SELECT FROM app.branches a WHERE a.company_id=company AND a.active AND a.id::text=i.id
  )) THEN RAISE invalid_parameter_value; END IF;
 END IF;
 FOR b IN SELECT a.id FROM app.branches a WHERE a.company_id=company AND a.active ORDER BY contract_private.policy_branch(a.id)
 LOOP
  profile:=public.branch_document_permissions(actor,'document_permissions_get',jsonb_build_object('company',brand,'branch',b.id));
  PERFORM public.branch_document_permissions(actor,'document_permissions_save',jsonb_build_object(
    'company',brand,'branch',b.id,'version',profile->'version',
    'rules',(profile->'rules')||jsonb_build_object(scope,audience='"all"'::jsonb OR audience?b.id::text)));
 END LOOP;
END $$;
REVOKE ALL ON FUNCTION contract_private.catalog_times(uuid),contract_private.distribute_book(uuid,text,text,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;

-- Keep the portal's existing membership checks, approvals and revision lock.
DO $migration$
DECLARE def text:=pg_get_functiondef('public.contract_portal(uuid,text,jsonb)'::regprocedure);
 marker text:='result:=contract_private.workspace_portal(actor,action,payload);';
BEGIN
 IF strpos(def,marker)=0 THEN RAISE EXCEPTION 'Workspace publishing entry point changed'; END IF;
 EXECUTE replace(def,marker,$code$
 DECLARE
  catalog_key constant text:='contract:template-catalog';
  scope text:=payload->>'scope';
  distribution jsonb:=payload#>'{layout,initialBranches}';
  previous jsonb; kept jsonb; retired jsonb; workspace uuid; current_ms bigint;
 BEGIN
  IF action='publish' AND (scope=catalog_key OR distribution IS NOT NULL) THEN
   SELECT contract_private.permission_scope(c.id) INTO workspace FROM app.companies c
    WHERE c.code=payload->>'company' AND c.active AND contract_private.is_admin(c.id,actor);
   IF workspace IS NULL OR NOT contract_private.is_admin(workspace,actor) THEN RAISE insufficient_privilege; END IF;
   PERFORM 1 FROM app.companies WHERE id=workspace FOR UPDATE;
   IF distribution IS NOT NULL THEN
    IF scope !~ '^book:[0-9]{1,16}$' OR EXISTS(SELECT FROM app.templates t
       WHERE t.company_id=workspace AND t.template_key=scope) THEN RAISE invalid_parameter_value; END IF;
    payload:=payload#-'{layout,initialBranches}';
   END IF;
   IF scope=catalog_key THEN
    current_ms:=floor(extract(epoch FROM clock_timestamp())*1000)::bigint;
    retired:=payload#>'{layout,retiredTemplates}';
    IF jsonb_typeof(retired) IS DISTINCT FROM 'array' THEN RAISE invalid_parameter_value; END IF;
    previous:=contract_private.catalog_times(workspace);
    IF EXISTS(SELECT FROM jsonb_each_text(previous) x
       WHERE NOT (retired?x.key) AND current_ms>=x.value::bigint+259200000) THEN
      RAISE SQLSTATE 'PT410' USING MESSAGE='Template recovery period expired';
    END IF;
    SELECT coalesce(jsonb_object_agg(i.key,coalesce((previous->>i.key)::bigint,current_ms)),'{}')
     INTO kept FROM jsonb_array_elements_text(retired) AS i(key);
    payload:=jsonb_set(payload,'{layout,retiredAt}',kept);
   END IF;
  END IF;
  result:=contract_private.workspace_portal(actor,action,payload);
  IF action='publish' AND distribution IS NOT NULL THEN
   PERFORM contract_private.distribute_book(actor,payload->>'company',scope,distribution);
  ELSIF action='publish' AND scope=catalog_key THEN
   result:=result||jsonb_build_object('retiredAt',kept);
  ELSIF action='layouts' AND result->'layouts'?catalog_key THEN
   SELECT contract_private.permission_scope(c.id) INTO workspace FROM app.companies c WHERE c.code=payload->>'company';
   result:=jsonb_set(result,ARRAY['layouts',catalog_key,'layout','retiredAt'],contract_private.catalog_times(workspace));
  END IF;
 END;
 $code$);
END $migration$;

-- Project only register fields. Unpack large, toasted form payloads once per
-- page row instead of re-reading the JSON value once per summary field.
DO $projection$
DECLARE def text:=pg_get_functiondef('public.workspace_documents(uuid,jsonb)'::regprocedure);
 projection text:='jsonb_object_agg(fields.key,q.payload->fields.key)';
BEGIN
 IF strpos(def,projection)=0 OR strpos(def,'FROM unnest(ARRAY[')=0 OR
    strpos(def,']) fields(key)')=0 OR strpos(def,'WHERE q.payload?fields.key) END) AS item')=0 THEN
   RAISE EXCEPTION 'Document summary projection changed';
 END IF;
 def:=replace(def,projection,'jsonb_object_agg(fields.key,fields.value)');
 def:=replace(def,'FROM unnest(ARRAY[','FROM jsonb_each(q.payload) fields WHERE fields.key=ANY(ARRAY[');
 def:=replace(def,']) fields(key)','])');
 EXECUTE replace(def,'WHERE q.payload?fields.key) END) AS item',') END) AS item');
END $projection$;
COMMIT;
