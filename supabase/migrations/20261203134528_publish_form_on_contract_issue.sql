ALTER FUNCTION public.contract_archive(uuid,text,jsonb) RENAME TO archive_before_form_publication;
ALTER FUNCTION public.archive_before_form_publication(uuid,text,jsonb) SET SCHEMA contract_private;
REVOKE ALL ON FUNCTION contract_private.archive_before_form_publication(uuid,text,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.contract_archive(actor uuid,action text,p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb; args jsonb; doc app.contracts; form contract_private.sales_forms;
        data jsonb:=p->'issuedFormData'; form_id uuid; branch_name text; form_version jsonb;
BEGIN
 -- The issue operation holds the reservation lock until this transaction finishes.
 result:=contract_private.archive_before_form_publication(actor,action,p);
 IF action<>'issue' OR result->>'revision' IS NULL OR data IS NULL THEN RETURN result; END IF;

 SELECT c.* INTO STRICT doc FROM app.contracts c JOIN app.revisions r ON r.contract_id=c.id
 WHERE r.id=(result->>'revision')::uuid AND c.client_key=p->>'record';
 IF doc.kind='letter' THEN RETURN result; END IF;

 -- Repeat contracts share the already published original form.
 IF EXISTS(SELECT FROM contract_private.repeat_contracts WHERE client_key=doc.client_key) THEN RETURN result; END IF;
 SELECT * INTO form FROM contract_private.sales_forms WHERE contract_key=doc.client_key;
 IF form.first_release IS NOT NULL OR form.published IS NOT NULL OR form.removed_at IS NOT NULL THEN RETURN result; END IF;

 IF form.id IS NOT NULL THEN
  SELECT * INTO STRICT form FROM contract_private.sales_forms WHERE id=form.id FOR UPDATE;
  IF form.first_release IS NOT NULL OR form.published IS NOT NULL OR form.removed_at IS NOT NULL THEN RETURN result; END IF;
  IF form.company_id<>doc.company_id OR form.branch_id<>doc.branch_id THEN RAISE insufficient_privilege; END IF;
  form_id:=form.id;
  form_version:=to_jsonb(form.version);
  data:=form.data;
 ELSE
  IF jsonb_typeof(data) IS DISTINCT FROM 'object' OR data->>'contractType' IS DISTINCT FROM doc.kind THEN RAISE invalid_parameter_value; END IF;
  form_id:=gen_random_uuid();
 END IF;
 SELECT b.name INTO STRICT branch_name FROM app.branches b WHERE b.id=doc.branch_id AND b.company_id=doc.company_id;
 args:=jsonb_build_object('company',p->>'company','branch',branch_name,'id',form_id,'data',data);
 IF form.id IS NULL THEN
  form_version:=public.sales_forms(actor,'form_save',args||'{"version":0}')->'version';
  UPDATE contract_private.sales_forms SET contract_key=doc.client_key WHERE id=form_id;
 END IF;
 PERFORM public.sales_forms(actor,'form_publish',args||jsonb_build_object('version',form_version));
 RETURN result||'{"formPublished":true}';
END $$;

REVOKE ALL ON FUNCTION public.contract_archive(uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.contract_archive(uuid,text,jsonb) TO service_role;
