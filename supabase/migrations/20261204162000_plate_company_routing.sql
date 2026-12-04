-- The two shared brands use one routing switch. Existing sessions and older clients
-- can still request the preferred company as a scalar.
ALTER TABLE app.companies ADD COLUMN plate_company_routing boolean NOT NULL DEFAULT true;

DO $migration$
DECLARE src text; marker text;
BEGIN
 src:=pg_get_functiondef('public.form_brand_preference(uuid,jsonb)'::regprocedure);
 marker:='IF NOT src.shared_brand THEN';
 IF strpos(src,marker)=0 THEN RAISE EXCEPTION 'Expected authorized preference reader'; END IF;
 EXECUTE replace(src,marker,$body$IF p?'plateRouting' THEN
  IF NOT src.shared_brand THEN
   IF p->'plateRouting'<>'null'::jsonb THEN RAISE insufficient_privilege; END IF;
   RETURN 'false'::jsonb;
  END IF;
  SELECT * INTO STRICT base FROM app.companies WHERE code='bakheet' AND active AND shared_brand;
  IF p->'plateRouting'<>'null'::jsonb THEN
   IF NOT contract_private.is_admin(base.id,actor) THEN RAISE insufficient_privilege; END IF;
   IF jsonb_typeof(p->'plateRouting')<>'boolean' THEN RAISE invalid_parameter_value; END IF;
   UPDATE app.companies SET plate_company_routing=(p->>'plateRouting')::boolean
    WHERE id=base.id AND plate_company_routing IS DISTINCT FROM (p->>'plateRouting')::boolean;
   IF FOUND THEN
    INSERT INTO app.audit_events(company_id,actor_id,action,entity_type,entity_id)
    VALUES(base.id,actor,'plate_company_routing','companies',base.id::text);
   END IF;
   RETURN p->'plateRouting';
  END IF;
  RETURN to_jsonb(base.plate_company_routing);
 END IF;
 $body$||marker);

 src:=pg_get_functiondef('public.contract_portal(uuid,text,jsonb)'::regprocedure);
 marker:=$s$'companies',rows,'formBrandPriority',$s$;
 IF strpos(src,marker)=0 THEN RAISE EXCEPTION 'Expected session preferences'; END IF;
 EXECUTE replace(src,marker,$s$'companies',rows,'plateCompanyRouting',
   CASE WHEN jsonb_array_length(rows)>0 THEN public.form_brand_preference(actor,jsonb_build_object('company',rows#>>'{0,id}','plateRouting',null)) ELSE 'false'::jsonb END,
   'formBrandPriority',$s$);
END $migration$;
