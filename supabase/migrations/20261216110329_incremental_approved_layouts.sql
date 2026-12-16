-- Select the winning IDs before touching any layout JSON. Shared workspaces
-- use approval time across brands, private ones use their own version order.
-- A client manifest is only a hint to omit bytes, never a selector for data.
CREATE FUNCTION contract_private.published_layouts(workspace uuid, shared boolean, known jsonb)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 WITH winners AS MATERIALIZED (
  SELECT DISTINCT ON (t.template_key) t.template_key AS scope,v.id
  FROM app.templates t JOIN app.template_versions v ON v.template_id=t.id
  JOIN app.companies co ON co.id=t.company_id
  WHERE (CASE WHEN shared THEN co.shared_brand ELSE t.company_id=workspace END)
    AND (NOT shared AND known IS NULL OR t.template_key ~ '^(book|contract):')
  ORDER BY t.template_key, CASE WHEN shared THEN v.created_at END DESC,
           CASE WHEN NOT shared THEN v.version END DESC, v.id
 )
 SELECT jsonb_build_object(
  'revision',coalesce((SELECT revision::text FROM contract_private.layout_heads WHERE company_id=workspace),'0'),
  'layouts',coalesce((SELECT jsonb_object_agg(w.scope,jsonb_build_object('layout',v.layout,'baseHash',v.renderer_version))
     FROM winners w JOIN app.template_versions v ON v.id=w.id
     WHERE known->>w.scope IS DISTINCT FROM w.id::text),'{}'::jsonb)
 ) || CASE WHEN known IS NULL THEN '{}'::jsonb ELSE
    jsonb_build_object('versions',coalesce((SELECT jsonb_object_agg(scope,id) FROM winners),'{}'::jsonb)) END
$$;
REVOKE ALL ON FUNCTION contract_private.published_layouts(uuid,boolean,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;

-- Keep company resolution, the original membership checks and catalog dates.
-- The outer shared-brand wrapper no longer needs to rebuild the same response.
DO $migration$
DECLARE
 inner_src text:=pg_get_functiondef('contract_private.portal(uuid,text,jsonb)'::regprocedure);
 outer_src text:=pg_get_functiondef('contract_private.workspace_portal(uuid,text,jsonb)'::regprocedure);
 original text:=$original$  SELECT jsonb_build_object('revision',COALESCE((SELECT revision::text FROM contract_private.layout_heads WHERE company_id=c.id),'0'),
   'layouts',COALESCE((SELECT jsonb_object_agg(t.template_key,jsonb_build_object('layout',v.layout,'baseHash',v.renderer_version))
   FROM app.templates t CROSS JOIN LATERAL (SELECT layout,renderer_version FROM app.template_versions WHERE template_id=t.id ORDER BY version DESC LIMIT 1) v
   WHERE t.company_id=c.id),'{}')) INTO result; RETURN result;$original$;
 redundant text:=$redundant$ IF action='layouts' AND current_brand THEN
  -- Preserve layouts edited under either name before consolidation. For each
  -- template use the most recently approved version, excluding issued snapshots.
  RETURN result||jsonb_build_object('layouts',coalesce((SELECT jsonb_object_agg(s.template_key,s.val) FROM (
   SELECT DISTINCT ON(t.template_key) t.template_key,jsonb_build_object('layout',v.layout,'baseHash',v.renderer_version) val
   FROM app.templates t JOIN app.template_versions v ON v.template_id=t.id JOIN app.companies c ON c.id=t.company_id
   WHERE c.shared_brand AND t.template_key ~ '^(book|contract):' ORDER BY t.template_key,v.created_at DESC,v.id) s),'{}'));
 END IF;$redundant$;
BEGIN
 IF strpos(inner_src,original)=0 OR strpos(outer_src,redundant)=0 THEN
  RAISE EXCEPTION 'Unexpected approved template query';
 END IF;
 EXECUTE replace(inner_src,original,$new$  RETURN contract_private.published_layouts(c.id,c.shared_brand,
    CASE WHEN jsonb_typeof(payload->'layoutVersions')='object' THEN payload->'layoutVersions' END);$new$);
 EXECUTE replace(outer_src,redundant,'');
END $migration$;
