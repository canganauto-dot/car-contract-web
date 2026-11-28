CREATE OR REPLACE FUNCTION contract_private.workspace_document_qr(actor uuid,action text,p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.ownership_qr; c uuid; b uuid; fields jsonb; stamp text; wanted boolean;
BEGIN
 IF action='issue' THEN
  SELECT co.id,br.id INTO c,b FROM app.companies co JOIN app.branches br ON br.company_id=co.id WHERE co.active AND br.active AND co.code=p->>'company' AND br.name=p->>'branch';
  IF b IS NULL OR NOT contract_private.can_branch(c,b,actor) OR NOT (contract_private.can_manage(c,b,actor) OR contract_private.department(c,actor)='contracts') THEN RAISE insufficient_privilege; END IF;
  fields:=p->'fields';
  IF jsonb_typeof(fields) IS DISTINCT FROM 'array' OR jsonb_array_length(fields)>24
   OR coalesce(length(p->>'record'),0) NOT BETWEEN 1 AND 180 OR coalesce(length(p->>'sheet'),0) NOT BETWEEN 1 AND 180 THEN RAISE invalid_parameter_value; END IF;
  IF EXISTS(SELECT FROM jsonb_array_elements(fields) x WHERE jsonb_typeof(x)<>'object' OR x-'key'-'label'-'value'<>'{}'::jsonb
   OR coalesce(x->>'key','') !~ '^[A-Za-z][A-Za-z0-9_]{0,64}$' OR jsonb_typeof(x->'label') IS DISTINCT FROM 'string'
   OR length(trim(x->>'label')) NOT BETWEEN 1 AND 80 OR jsonb_typeof(x->'value') IS DISTINCT FROM 'string' OR length(x->>'value')>2000)
   OR (SELECT count(DISTINCT x->>'key') FROM jsonb_array_elements(fields) x)<>jsonb_array_length(fields) THEN RAISE invalid_parameter_value; END IF;
  stamp:=encode(sha256(convert_to(fields::text,'UTF8')),'hex');
  IF p?'reserved' AND (p->>'reserved' IS NULL OR p->>'reserved' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$') THEN RAISE invalid_parameter_value; END IF;
  -- A legacy print can prove its public snapshot only. Never run issuance side
  -- effects for this match. Older importers cannot display the required notice.
  IF p?'reserved' THEN
   SELECT q.* INTO r FROM public.ownership_qr q
    WHERE q.id=(p->>'reserved')::uuid AND q.company=p->>'company' AND q.branch_id=b
     AND q.record_key=p->>'record' AND q.sheet_key=p->>'sheet'
     AND (q.ownership_letter OR p?'letter') AND q.fingerprint ~ '^[0-9a-f]{64}$'
     AND NOT EXISTS(SELECT FROM contract_private.ownership_letter_content l WHERE l.id=q.id)
    FOR SHARE OF q;
   IF FOUND THEN
    IF r.ownership_letter AND NOT coalesce(contract_private.can_transfer(c,actor),false) THEN RAISE insufficient_privilege; END IF;
    IF r.fingerprint<>stamp OR r.details IS DISTINCT FROM fields OR (p->'ownership'='true'::jsonb AND NOT r.ownership_letter)
     OR p->'acceptPublicOnly' IS DISTINCT FROM 'true'::jsonb THEN RAISE unique_violation; END IF;
    RETURN jsonb_build_object('id',r.id,'approved',r.approved,'revision',r.revision,'privateUnverified',true);
   END IF;
  END IF;
  IF p->'historicalOnly'='true'::jsonb THEN RAISE unique_violation; END IF;
  -- Each physical offline UUID is independent. Bind it to both the public and the
  -- private printed fields so a retry can never acknowledge different content.
  -- Preserve the existing UUID and approval status for legacy, public-digest rows.
  IF (p?'reserved' OR p?'letter') AND NOT EXISTS (
   SELECT FROM public.ownership_qr q LEFT JOIN contract_private.ownership_letter_content l ON l.id=q.id
   WHERE q.company=p->>'company' AND q.branch_id=b AND q.record_key=p->>'record' AND q.sheet_key=p->>'sheet'
    AND q.fingerprint=stamp AND (NOT p?'reserved' OR q.id=(p->>'reserved')::uuid)
    AND (NOT p?'letter' OR l.id IS NOT NULL)
    AND coalesce(l.fields,'[]'::jsonb)=coalesce(p->'letter','[]'::jsonb)
    AND (q.ownership_letter OR NOT coalesce(p->'ownership'='true'::jsonb,false))
  ) THEN
   stamp:='v2:'||encode(sha256(convert_to(jsonb_build_array(fields,p->'letter',(p->>'reserved')::uuid,coalesce(p->'ownership'='true'::jsonb,false))::text,'UTF8')),'hex');
  END IF;
  INSERT INTO public.ownership_qr(id,buyer,vin,company,issued_by,branch_id,record_key,sheet_key,details,fingerprint)
   VALUES(coalesce((p->>'reserved')::uuid,gen_random_uuid()),'','',p->>'company',actor,b,p->>'record',p->>'sheet',fields,stamp)
   ON CONFLICT DO NOTHING RETURNING * INTO r;
  IF r.id IS NULL THEN
   SELECT * INTO r FROM public.ownership_qr q WHERE q.company=p->>'company' AND q.branch_id=b AND q.record_key=p->>'record' AND q.sheet_key=p->>'sheet' AND q.fingerprint=stamp;
   IF r.id IS NULL OR (p?'reserved' AND r.id<>(p->>'reserved')::uuid) THEN RAISE unique_violation; END IF;
  ELSE
   INSERT INTO app.audit_events(company_id,branch_id,actor_id,action,entity_type,entity_id) VALUES(c,b,actor,'qr_issue','document_qr',r.id::text);
  END IF;
  RETURN jsonb_build_object('id',r.id,'approved',r.approved,'revision',r.revision);
 END IF;
 IF action IN ('review','change','visibility') THEN
  SELECT * INTO r FROM public.ownership_qr WHERE id=(p->>'id')::uuid FOR UPDATE;
  SELECT id INTO c FROM app.companies WHERE code=r.company AND active;
  IF r.id IS NULL OR NOT (contract_private.is_admin(c,actor) OR (r.branch_id IS NOT NULL AND contract_private.can_manage(c,r.branch_id,actor))) THEN RAISE insufficient_privilege; END IF;
  IF action='visibility' THEN
   IF r.revision IS DISTINCT FROM (p->>'revision')::bigint THEN RAISE serialization_failure; END IF;
   IF jsonb_typeof(p->'hidden') IS DISTINCT FROM 'array' OR jsonb_array_length(p->'hidden')>24 THEN RAISE invalid_parameter_value; END IF;
   IF EXISTS(SELECT FROM jsonb_array_elements_text(p->'hidden') h WHERE NOT EXISTS(
      SELECT FROM jsonb_array_elements(coalesce(r.details,'[{"key":"buyer"},{"key":"vin"}]'::jsonb)) f WHERE f->>'key'=h)) THEN RAISE invalid_parameter_value; END IF;
   UPDATE public.ownership_qr SET hidden_keys=ARRAY(SELECT DISTINCT jsonb_array_elements_text(p->'hidden')),revision=revision+1 WHERE id=r.id RETURNING * INTO r;
   INSERT INTO app.audit_events(company_id,branch_id,actor_id,action,entity_type,entity_id,detail)
     VALUES(c,r.branch_id,actor,'qr_visibility','document_qr',r.id::text,jsonb_build_object('hidden',r.hidden_keys,'revision',r.revision));
  END IF;
  IF action='change' THEN
   IF r.revision IS DISTINCT FROM (p->>'revision')::bigint THEN RAISE serialization_failure; END IF;
   IF jsonb_typeof(p->'approved') IS DISTINCT FROM 'boolean' THEN RAISE invalid_parameter_value; END IF;
   wanted:=(p->>'approved')::boolean;
   IF wanted<>r.approved THEN
    UPDATE public.ownership_qr SET approved=wanted,revision=revision+1 WHERE id=r.id RETURNING * INTO r;
    INSERT INTO app.audit_events(company_id,branch_id,actor_id,action,entity_type,entity_id,detail)
      VALUES(c,r.branch_id,actor,'qr_status','document_qr',r.id::text,jsonb_build_object('approved',wanted,'revision',r.revision));
   END IF;
  END IF;
 ELSIF action='verify' THEN
  SELECT * INTO r FROM public.ownership_qr WHERE id=(p->>'id')::uuid;
  IF r.id IS NULL THEN RETURN NULL; END IF;
 ELSE RAISE invalid_parameter_value; END IF;
 fields:=coalesce(r.details,jsonb_build_array(jsonb_build_object('key','buyer','label','المشتري','value',r.buyer),jsonb_build_object('key','vin','label','الشاصي','value',r.vin)));
 IF action='verify' THEN SELECT coalesce(jsonb_agg(f ORDER BY i),'[]') INTO fields FROM jsonb_array_elements(fields) WITH ORDINALITY v(f,i) WHERE NOT(f->>'key'=ANY(r.hidden_keys)); END IF;
 RETURN (CASE WHEN action='verify' THEN '{}'::jsonb ELSE jsonb_build_object('hidden',r.hidden_keys) END)||jsonb_build_object('id',r.id,'approved',r.approved,'revision',r.revision,'fields',CASE WHEN r.approved OR action<>'verify' THEN fields ELSE '[]'::jsonb END);
END $$;

-- The historical match must bypass both ownership updates and private field insertion.
CREATE OR REPLACE FUNCTION public.document_qr(actor uuid,action text,p jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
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
 IF result->'privateUnverified'='true'::jsonb THEN RETURN result; END IF;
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
