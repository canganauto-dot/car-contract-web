-- A salesperson prepares private drafts; publication routes the form to its named seller.
CREATE FUNCTION contract_private.sales_owner(f contract_private.sales_forms) RETURNS uuid
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT coalesce(nullif(f.data->>'formSellerId','')::uuid,f.author)
$$;
REVOKE ALL ON FUNCTION contract_private.sales_owner(contract_private.sales_forms) FROM PUBLIC,anon,authenticated,service_role;

DO $migration$
DECLARE src text; needle text;
BEGIN
 src:=pg_get_functiondef('contract_private.sales_before_inbox(uuid,text,jsonb)'::regprocedure);
 needle:='AND ((s.author=actor AND contract_private.department(c.id,actor)<>''finance'')';
 IF strpos(src,needle)=0 THEN RAISE EXCEPTION 'form listing changed'; END IF;
 src:=replace(src,needle,'AND (contract_private.department(c.id,actor)<>''sales'' OR CASE WHEN s.published IS NULL THEN s.author ELSE contract_private.sales_owner(s) END=actor)
    AND ((s.published IS NULL AND contract_private.can_manage(c.id,b.id,actor)) OR (s.author=actor AND contract_private.department(c.id,actor)<>''finance'')');
 src:=replace(src,'s.author=actor AS mine','(CASE WHEN s.published IS NULL THEN s.author ELSE contract_private.sales_owner(s) END=actor) AS mine');
 src:=replace(src,'''mine'',actor=f.author','''mine'',actor=contract_private.sales_owner(f)');
 src:=replace(src,'IF f.removed_at IS NOT NULL THEN','IF f.published IS NOT NULL AND contract_private.department(f.company_id,actor)=''sales'' AND contract_private.sales_owner(f)<>actor THEN RAISE insufficient_privilege; END IF;
 IF (f.first_release IS NOT NULL OR nullif(f.data->>''formSellerId'','''') IS NOT NULL) AND action IN (''form_publish'',''form_save'',''form_correct'') AND
   (nullif(p#>>''{data,formSellerId}'','''')::uuid IS DISTINCT FROM nullif(f.data->>''formSellerId'','''')::uuid
    AND NOT (nullif(f.data->>''formSellerId'','''') IS NULL AND nullif(p#>>''{data,formSellerId}'','''')=f.author::text)) IS TRUE
   AND NOT contract_private.is_admin(f.company_id,actor) THEN RAISE insufficient_privilege; END IF;
 IF f.removed_at IS NOT NULL THEN');
 src:=replace(src,'AND NOT admin_ok THEN RAISE insufficient_privilege','AND NOT mgr THEN RAISE insufficient_privilege');
 EXECUTE src;
 src:=pg_get_functiondef('contract_private.sales_prior_review(uuid,text,jsonb)'::regprocedure);
 needle:='f.author<>actor OR f.removed_at';
 IF strpos(src,needle)=0 THEN RAISE EXCEPTION 'draft removal changed'; END IF;
 EXECUTE replace(src,needle,'(f.author<>actor AND NOT (action=''form_delete'' AND contract_private.can_manage(src.id,f.branch_id,actor))) OR f.removed_at');
 src:=pg_get_functiondef('contract_private.own_sales_edit(contract_private.sales_forms,uuid)'::regprocedure);
 EXECUTE replace(src,'(f.author=actor OR f.data->>''formSellerId''=actor::text)','contract_private.sales_owner(f)=actor');
 src:=pg_get_functiondef('contract_private.form_notice_audience(uuid,uuid,uuid,text,uuid,text)'::regprocedure);
 EXECUTE replace(src,'(owner_id=u OR seller=u::text)','coalesce(nullif(seller,''''),owner_id::text)=u::text');
END $migration$;

-- Admin assignment changes private draft custody or republishes a corrected published form.
CREATE FUNCTION public.assign_form_seller(actor uuid,p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE f contract_private.sales_forms; person record; change_data jsonb; result jsonb;
BEGIN
 SELECT s.* INTO f FROM contract_private.sales_forms s JOIN app.companies c ON c.id=s.company_id
 WHERE c.code=p->>'company' AND s.id=(p->>'id')::uuid AND s.removed_at IS NULL FOR UPDATE OF s;
 IF NOT FOUND OR NOT contract_private.is_admin(f.company_id,actor) THEN RAISE insufficient_privilege; END IF;
 PERFORM contract_private.authorize_write(f.company_id,f.branch_id,actor,true);
 IF f.version IS DISTINCT FROM (p->>'version')::bigint THEN RAISE SQLSTATE 'PT409'; END IF;
 SELECT * INTO person FROM contract_private.branch_sellers(f.company_id,f.branch_id) s WHERE s.id=(p->>'seller')::uuid;
 IF NOT FOUND THEN RAISE SQLSTATE 'P3003' USING MESSAGE='Choose an active salesperson in this branch'; END IF;
 IF f.data->>'formSellerId'=person.id::text AND (f.published IS NOT NULL OR f.author=person.id) THEN RETURN jsonb_build_object('version',f.version); END IF;
 change_data:=f.data||jsonb_build_object('formSellerId',person.id,'formSellerName',person.name);
 IF f.published IS NOT NULL THEN
  result:=public.sales_forms(actor,'form_correct',p||jsonb_build_object('data',change_data));
 ELSE
  UPDATE contract_private.sales_forms SET author=person.id,data=change_data,author_label=person.name,changed=clock_timestamp(),version=version+1
   WHERE id=f.id RETURNING jsonb_build_object('version',version) INTO result;
 END IF;
 INSERT INTO app.audit_events(company_id,branch_id,actor_id,action,entity_type,entity_id,detail)
 VALUES(f.company_id,f.branch_id,actor,'assign_form_seller','sales_forms',f.id::text,jsonb_build_object('previousAuthor',f.author,'from',contract_private.sales_owner(f),'to',person.id));
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.assign_form_seller(uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.assign_form_seller(uuid,jsonb) TO service_role;
