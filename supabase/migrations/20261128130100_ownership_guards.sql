-- Keep legacy service operations scoped when they are invoked independently of the web endpoint.
ALTER FUNCTION public.sales_forms(uuid,text,jsonb) RENAME TO sales_forms_before_agent;
ALTER FUNCTION public.sales_forms_before_agent(uuid,text,jsonb) SET SCHEMA contract_private;
CREATE FUNCTION public.sales_forms(actor uuid,action text,p jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb; unread bigint;
BEGIN
 IF public.workspace_tools(actor,'agent_gate',p)='true'::jsonb THEN RAISE insufficient_privilege; END IF;
 result:=contract_private.sales_forms_before_agent(actor,action,p);
 IF action IN ('alerts','alerts_seen') AND p->>'beforeId' IS NULL THEN
  IF jsonb_array_length(result)=0 THEN RETURN result; END IF;
  SELECT count(*) INTO unread FROM contract_private.form_alerts n
  JOIN app.companies src ON src.active AND src.code=p->>'company'
  JOIN app.companies c ON c.id=n.company_id AND (c.id=src.id OR (src.shared_brand AND c.shared_brand))
  JOIN contract_private.sales_forms f ON f.id=n.form_id
  WHERE n.recipient=actor AND NOT n.seen
   AND contract_private.form_notice_audience(c.id,n.branch_id,actor,n.kind,f.author,f.data->>'formSellerId');
  result:=jsonb_set(result,'{0,unread_count}',to_jsonb(unread));
 END IF;
 RETURN result;
END $$;
ALTER FUNCTION public.document_qr(uuid,text,jsonb) RENAME TO document_qr_before_agent;
ALTER FUNCTION public.document_qr_before_agent(uuid,text,jsonb) SET SCHEMA contract_private;
CREATE FUNCTION public.document_qr(actor uuid,action text,p jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb; c uuid; r public.ownership_qr;
BEGIN
 IF action<>'verify' AND public.workspace_tools(actor,'agent_gate',p)='true'::jsonb THEN RAISE insufficient_privilege; END IF;
 IF action='change' THEN
  SELECT * INTO r FROM public.ownership_qr WHERE id=(p->>'id')::uuid FOR UPDATE;
  SELECT id INTO c FROM app.companies WHERE active AND code=r.company;
  IF r.id IS NULL OR r.archive_removed_at IS NOT NULL OR c IS NULL OR (p?'company' AND r.company<>p->>'company') THEN RAISE insufficient_privilege; END IF;
  IF NOT contract_private.is_admin(c,actor) AND NOT coalesce(contract_private.can_manage(c,r.branch_id,actor),false) THEN
   IF r.branch_id IS NULL OR contract_private.department(c,actor) IS DISTINCT FROM 'contracts' OR NOT coalesce(contract_private.can_branch(c,r.branch_id,actor),false) THEN RAISE insufficient_privilege; END IF;
   IF r.revision IS DISTINCT FROM (p->>'revision')::bigint THEN RAISE serialization_failure; END IF;
   IF jsonb_typeof(p->'approved') IS DISTINCT FROM 'boolean' THEN RAISE invalid_parameter_value; END IF;
   IF r.approved IS DISTINCT FROM (p->>'approved')::boolean THEN
    UPDATE public.ownership_qr SET approved=(p->>'approved')::boolean,revision=revision+1 WHERE id=r.id RETURNING * INTO r;
    INSERT INTO app.audit_events(company_id,branch_id,actor_id,action,entity_type,entity_id,detail)
     VALUES(c,r.branch_id,actor,'qr_status','document_qr',r.id::text,jsonb_build_object('approved',r.approved,'revision',r.revision));
   END IF;
   RETURN jsonb_build_object('id',r.id,'approved',r.approved,'revision',r.revision);
  END IF;
 END IF;
 IF action='issue' AND p->'ownership'='true'::jsonb THEN
  SELECT id INTO c FROM app.companies WHERE active AND code=p->>'company';
  IF NOT contract_private.can_transfer(c,actor) THEN RAISE insufficient_privilege; END IF;
 END IF;
 result:=contract_private.document_qr_before_agent(actor,action,p);
 IF action='issue' AND p->'ownership'='true'::jsonb THEN UPDATE public.ownership_qr SET ownership_letter=true WHERE id=(result->>'id')::uuid AND NOT ownership_letter; END IF;
 IF action='issue' AND p?'letter' AND EXISTS(SELECT FROM public.ownership_qr WHERE id=(result->>'id')::uuid AND ownership_letter) THEN
  IF jsonb_typeof(p->'letter') IS DISTINCT FROM 'array' OR jsonb_array_length(p->'letter')>24 THEN RAISE invalid_parameter_value; END IF;
  IF EXISTS(SELECT FROM jsonb_array_elements(p->'letter') f WHERE jsonb_typeof(f->'value') IS DISTINCT FROM 'string' OR length(f->>'value')>2000 OR coalesce(length(f->>'label'),0) NOT BETWEEN 1 AND 80 OR coalesce(f->>'key','') !~ '^[A-Za-z][A-Za-z0-9_]{0,64}$')
   OR EXISTS(SELECT FROM jsonb_array_elements(p->'letter') f GROUP BY f->>'key' HAVING count(*)>1) THEN RAISE invalid_parameter_value; END IF;
  INSERT INTO contract_private.ownership_letter_content(id,fields)
  SELECT q.id,coalesce((SELECT jsonb_agg(jsonb_build_object('key',f->>'key','label',f->>'label','value',f->>'value') ORDER BY pos) FROM jsonb_array_elements(p->'letter') WITH ORDINALITY t(f,pos)
   WHERE NOT EXISTS(SELECT FROM jsonb_array_elements(q.details) v WHERE v->>'key'=f->>'key')),'[]'::jsonb)
  FROM public.ownership_qr q WHERE q.id=(result->>'id')::uuid AND q.company=p->>'company' AND q.issued_by=actor
  ON CONFLICT(id) DO NOTHING;
 END IF;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION contract_private.sales_forms_before_agent(uuid,text,jsonb),contract_private.document_qr_before_agent(uuid,text,jsonb),public.sales_forms(uuid,text,jsonb),public.document_qr(uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.sales_forms(uuid,text,jsonb),public.document_qr(uuid,text,jsonb) TO service_role;
