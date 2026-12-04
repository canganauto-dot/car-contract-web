-- One setting belongs to the shared workspace. Saving a company's name or logo cannot overwrite it.
ALTER TABLE app.companies ADD COLUMN form_priority_id uuid REFERENCES app.companies(id) ON DELETE SET NULL;
UPDATE app.companies SET form_priority_id=(SELECT id FROM app.companies WHERE code='imad' AND active AND shared_brand)
 WHERE code='bakheet' AND shared_brand;

CREATE FUNCTION public.form_brand_preference(actor uuid,p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE src app.companies; base app.companies; target app.companies; preferred text;
BEGIN
 SELECT * INTO src FROM app.companies WHERE code=p->>'company' AND active;
 IF src.id IS NULL OR NOT contract_private.is_member(src.id,actor) THEN RAISE insufficient_privilege; END IF;
 IF NOT src.shared_brand THEN
  IF p?'preferred' THEN RAISE insufficient_privilege; END IF;
  RETURN to_jsonb(src.code);
 END IF;
 SELECT * INTO STRICT base FROM app.companies WHERE code='bakheet' AND active AND shared_brand;
 IF p?'preferred' THEN
  IF NOT contract_private.is_admin(base.id,actor) THEN RAISE insufficient_privilege; END IF;
  SELECT * INTO target FROM app.companies WHERE code=p->>'preferred' AND active AND shared_brand;
  IF target.id IS NULL OR NOT contract_private.is_admin(target.id,actor) THEN RAISE insufficient_privilege; END IF;
  UPDATE app.companies SET form_priority_id=target.id WHERE id=base.id AND form_priority_id IS DISTINCT FROM target.id;
  IF FOUND THEN
   INSERT INTO app.audit_events(company_id,actor_id,action,entity_type,entity_id) VALUES(base.id,actor,'form_brand_priority','companies',target.id::text);
  END IF;
  RETURN to_jsonb(target.code);
 END IF;
 SELECT c.code INTO preferred FROM app.companies c WHERE c.active AND c.shared_brand AND contract_private.is_member(c.id,actor)
 ORDER BY (c.id IS NOT DISTINCT FROM base.form_priority_id) DESC,(c.code='imad') DESC,c.code LIMIT 1;
 RETURN to_jsonb(preferred);
END $$;
REVOKE ALL ON FUNCTION public.form_brand_preference(uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.form_brand_preference(uuid,jsonb) TO service_role;

-- Employee attribution stays independent from the reservation owner and the employee opening the form.
CREATE FUNCTION contract_private.form_salesperson(f contract_private.sales_forms) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce((SELECT jsonb_build_object('formSellerId',e.id,'formSellerName',coalesce(nullif(f.author_label,''),e.display_name))
  FROM app.employees e WHERE e.id=coalesce(nullif(f.data->>'formSellerId','')::uuid,
   CASE WHEN EXISTS(SELECT FROM app.company_memberships m WHERE m.company_id=f.company_id AND m.employee_id=f.author AND m.department='sales')
    THEN f.author END)), '{}'::jsonb)
$$;
REVOKE ALL ON FUNCTION contract_private.form_salesperson(contract_private.sales_forms) FROM PUBLIC,anon,authenticated,service_role;

DO $migration$
DECLARE src text; marker text; replacement text;
BEGIN
 src:=pg_get_functiondef('public.contract_portal(uuid,text,jsonb)'::regprocedure);
 marker:=$m$RETURN result||jsonb_build_object('companies',rows);$m$;
 IF strpos(src,marker)=0 THEN RAISE EXCEPTION 'Missing authorized session projection'; END IF;
 EXECUTE replace(src,marker,$m$RETURN result||jsonb_build_object('companies',rows,'formBrandPriority',
   CASE WHEN jsonb_array_length(rows)>0 THEN public.form_brand_preference(actor,jsonb_build_object('company',rows#>>'{0,id}')) END);$m$);

 src:=pg_get_functiondef('public.sales_forms(uuid,text,jsonb)'::regprocedure);
 marker:=$m$IF action NOT IN ('form_save','form_correct','form_publish') THEN$m$;
 IF strpos(src,marker)=0 THEN RAISE EXCEPTION 'Missing authorized sales form reader'; END IF;
 EXECUTE replace(src,marker,$m$IF action='form_read' THEN
   result:=contract_private.sales_before_photos(actor,action,p);
   RETURN result||jsonb_build_object('seller_name',(SELECT contract_private.form_salesperson(f)->>'formSellerName'
     FROM contract_private.sales_forms f WHERE f.id=(p->>'id')::uuid));
 END IF;
 $m$||marker);

 -- Keep the register's salesperson separate from the form author used for notifications.
 src:=pg_get_functiondef('contract_private.sales_before_inbox(uuid,text,jsonb)'::regprocedure);
 marker:='coalesce(s.author_label,e.display_name) AS author_name';
 IF strpos(src,marker)=0 THEN RAISE EXCEPTION 'Missing form register projection'; END IF;
 src:=replace(src,marker,marker||$s$,coalesce(contract_private.form_salesperson(s)->>'formSellerName','') AS seller_name$s$);
 marker:=$s$'author_name',coalesce(CASE WHEN action='form_publish' THEN cur.author_label ELSE f.author_label END$s$;
 IF strpos(src,marker)=0 THEN RAISE EXCEPTION 'Missing form history snapshot'; END IF;
 EXECUTE replace(src,marker,$s$'seller_name',contract_private.form_salesperson(CASE WHEN action='form_publish' THEN cur ELSE f END)->>'formSellerName',$s$||marker);

 src:=replace(pg_get_functiondef('contract_private.sales_form_op(uuid,text,jsonb)'::regprocedure),chr(13),'');
 marker:=$m$jsonb_strip_nulls(jsonb_build_object(
 'formSellerId',coalesce(nullif(f.data->>'formSellerId',''),CASE WHEN contract_private.department(f.company_id,f.author)='sales' THEN f.author::text END),
 'formSellerName',coalesce(f.author_label,CASE WHEN contract_private.department(f.company_id,f.author)='sales' THEN (SELECT e.display_name FROM app.employees e WHERE e.id=f.author) END)))$m$;
 IF strpos(src,marker)=0 THEN RAISE EXCEPTION 'Missing contract seller conversion'; END IF;
 EXECUTE replace(src,marker,'contract_private.form_salesperson(f)');

 -- Management may leave the seller empty. An explicitly chosen employee is stamped just as for a contracts clerk.
 src:=pg_get_functiondef('public.contract_archive(uuid,text,jsonb)'::regprocedure);
 marker:=$m$IF contract_private.department(co,actor)='contracts' AND contract_private.can_branch(co,br,actor) THEN$m$;
 IF strpos(src,marker)=0 THEN RAISE EXCEPTION 'Missing signer validation'; END IF;
 EXECUTE replace(src,marker,$m$IF (contract_private.department(co,actor)='contracts' OR
    (contract_private.department(co,actor)='management' AND nullif(p#>>'{data,formSellerId}','') IS NOT NULL))
   AND contract_private.can_branch(co,br,actor) THEN$m$);

 src:=pg_get_functiondef('public.workspace_documents(uuid,jsonb)'::regprocedure);
 marker:='coalesce(f.author_label,fs.display_name,e.display_name) AS seller';
 IF strpos(src,marker)=0 THEN RAISE EXCEPTION 'Missing document seller projection'; END IF;
 replacement:=$m$coalesce(nullif(d.payload->>'formSellerName',''),contract_private.form_salesperson(f)->>'formSellerName',
   CASE WHEN coalesce(d.payload->>'standaloneBook','') NOT IN ('','false') THEN e.display_name END) AS seller$m$;
 src:=replace(src,marker,replacement);
 marker:='LEFT JOIN contract_private.sales_forms f ON f.contract_key=a.client_key';
 IF strpos(src,marker)=0 THEN RAISE EXCEPTION 'Missing source form join'; END IF;
 src:=replace(src,marker,'LEFT JOIN contract_private.repeat_contracts rep ON rep.client_key=a.client_key
   LEFT JOIN contract_private.sales_forms f ON f.contract_key=a.client_key OR f.id=rep.form_id');
 src:=replace(src,'LEFT JOIN app.employees fs ON fs.id=f.author','');
 marker:='d.kind, d.changed, d.payload, w.version';
 IF strpos(src,marker)=0 THEN RAISE EXCEPTION 'Missing document data projection'; END IF;
 src:=replace(src,marker,$m$d.kind, d.changed,
  CASE WHEN mode='entry' AND coalesce(d.payload->>'formSellerId','')='' AND f.id IS NOT NULL
    THEN d.payload || contract_private.form_salesperson(f) ELSE d.payload END AS payload, w.version$m$);
 EXECUTE src;
 src:=pg_get_functiondef('contract_private.workspace_archive(uuid,text,jsonb)'::regprocedure);
 marker:='coalesce(f.author_label,s.display_name,e.display_name)';
 IF strpos(src,marker)=0 THEN RAISE EXCEPTION 'Missing legacy archive seller projection'; END IF;
 EXECUTE replace(src,marker,$m$coalesce(nullif(j.item#>>'{printed,formSellerName}',''),nullif(j.item#>>'{draft,formSellerName}',''),
   contract_private.form_salesperson(f)->>'formSellerName',CASE WHEN coalesce(j.item#>>'{printed,standaloneBook}',j.item#>>'{draft,standaloneBook}','') NOT IN ('','false') THEN e.display_name END)$m$);
END $migration$;
