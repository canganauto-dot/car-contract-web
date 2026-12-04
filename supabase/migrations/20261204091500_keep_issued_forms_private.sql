-- Issuance archives the electronic data. Publishing a sales form is a separate staff action.
CREATE OR REPLACE FUNCTION public.contract_archive(actor uuid,action text,p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 result jsonb;
 data jsonb:=p->'issuedFormData';
 co uuid; br uuid; seller record; doc app.contracts; branch_name text; form_id uuid;
BEGIN
 IF action='issue' AND coalesce(p#>>'{data,standaloneBook}','') IN ('','false') THEN
  SELECT r.company_id,r.branch_id INTO co,br FROM contract_private.reservations r
  JOIN app.companies c ON c.id=r.company_id
  WHERE c.active AND c.code=p->>'company' AND r.client_key=p->>'record';
  IF contract_private.department(co,actor)='contracts' AND contract_private.can_branch(co,br,actor) THEN
   SELECT s.id,s.name INTO seller FROM contract_private.branch_sellers(co,br) s WHERE s.id::text=p#>>'{data,formSellerId}';
   IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P3003',MESSAGE='Choose an active salesperson in this branch'; END IF;
   p:=jsonb_set(p,'{data,formSellerName}',to_jsonb(seller.name));
   IF data IS NOT NULL THEN data:=data || jsonb_build_object('formSellerId',seller.id); END IF;
  END IF;
 END IF;

 -- The existing archive operation authorizes the caller and keeps the reservation
 -- locked until both the immutable revision and the optional sales draft commit.
 result:=contract_private.archive_before_form_publication(actor,action,p);
 IF action<>'issue' OR result->>'revision' IS NULL OR data IS NULL THEN RETURN result; END IF;
 SELECT c.* INTO STRICT doc FROM app.contracts c JOIN app.revisions r ON r.contract_id=c.id
 WHERE r.id=(result->>'revision')::uuid AND c.client_key=p->>'record';
 IF doc.kind='letter' OR EXISTS(SELECT FROM contract_private.repeat_contracts WHERE client_key=doc.client_key)
    OR EXISTS(SELECT FROM contract_private.sales_forms WHERE contract_key=doc.client_key)
 THEN RETURN result; END IF;

 IF jsonb_typeof(data) IS DISTINCT FROM 'object' OR data->>'contractType' IS DISTINCT FROM doc.kind
 THEN RAISE invalid_parameter_value; END IF;
 SELECT b.name INTO STRICT branch_name FROM app.branches b WHERE b.id=doc.branch_id AND b.company_id=doc.company_id;
 form_id:=gen_random_uuid();
 PERFORM public.sales_forms(actor,'form_save',jsonb_build_object(
  'company',p->>'company','branch',branch_name,'id',form_id,'data',data,'version',0));
 UPDATE contract_private.sales_forms SET contract_key=doc.client_key WHERE id=form_id;
 RETURN result||'{"formSaved":true}';
END $$;
REVOKE ALL ON FUNCTION public.contract_archive(uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.contract_archive(uuid,text,jsonb) TO service_role;
