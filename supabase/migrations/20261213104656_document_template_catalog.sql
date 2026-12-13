BEGIN;
CREATE FUNCTION public.document_template_catalog(actor uuid, brand text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE workspace app.companies%ROWTYPE; catalog jsonb;
BEGIN
 SELECT * INTO workspace FROM app.companies WHERE code=brand AND active;
 IF workspace.id IS NULL OR NOT contract_private.is_member(workspace.id,actor) THEN
  RAISE insufficient_privilege;
 END IF;
 IF workspace.shared_brand THEN
  SELECT * INTO workspace FROM app.companies WHERE code='bakheet' AND active;
 END IF;
 SELECT v.layout->'retiredTemplates' INTO catalog
 FROM app.templates t JOIN app.template_versions v ON v.template_id=t.id
 WHERE t.company_id=workspace.id AND t.template_key='contract:template-catalog'
 ORDER BY v.version DESC LIMIT 1;
 RETURN coalesce(catalog,'[]'::jsonb);
END $$;

REVOKE ALL ON FUNCTION public.document_template_catalog(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.document_template_catalog(uuid,text) TO service_role;
COMMIT;
