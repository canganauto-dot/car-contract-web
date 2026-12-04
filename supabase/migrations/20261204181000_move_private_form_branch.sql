-- Keep the existing photo, seller and shared-brand save path in the same transaction.
ALTER FUNCTION public.sales_forms(uuid,text,jsonb) SET SCHEMA contract_private;
ALTER FUNCTION contract_private.sales_forms(uuid,text,jsonb) RENAME TO sales_before_branch_move;
REVOKE ALL ON FUNCTION contract_private.sales_before_branch_move(uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.sales_forms(actor uuid,action text,p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE draft contract_private.sales_forms; src app.branches; dest app.branches; result jsonb;
BEGIN
 IF action IS DISTINCT FROM 'form_save' OR NOT (p?'branch') THEN
  RETURN contract_private.sales_before_branch_move(actor,action,p);
 END IF;
 SELECT * INTO draft FROM contract_private.sales_forms WHERE id=(p->>'id')::uuid FOR UPDATE;
 IF draft.id IS NULL THEN RETURN contract_private.sales_before_branch_move(actor,action,p); END IF;
 SELECT * INTO STRICT src FROM app.branches WHERE id=draft.branch_id;
 IF src.name=p->>'branch' THEN RETURN contract_private.sales_before_branch_move(actor,action,p); END IF;
 IF actor IS DISTINCT FROM draft.author OR draft.first_release IS NOT NULL OR draft.published IS NOT NULL
    OR draft.contract_key IS NOT NULL OR draft.removed_at IS NOT NULL THEN RAISE insufficient_privilege; END IF;
 PERFORM contract_private.authorize_write(src.company_id,src.id,actor,true);
 SELECT b.* INTO dest FROM app.branches b JOIN app.companies c ON c.id=b.company_id
 WHERE c.code=p->>'company' AND c.active AND b.active AND b.name=p->>'branch';
 IF dest.id IS NULL OR contract_private.permission_scope(src.company_id) IS DISTINCT FROM contract_private.permission_scope(dest.company_id)
   THEN RAISE insufficient_privilege; END IF;
 PERFORM contract_private.authorize_write(dest.company_id,dest.id,actor,true);
 IF draft.version IS DISTINCT FROM (p->>'version')::bigint THEN
  RAISE SQLSTATE 'PT409' USING MESSAGE='Request conflicts with the current state.';
 END IF;
 IF nullif(p#>>'{data,formSellerId}','') IS NOT NULL AND NOT EXISTS(
   SELECT FROM contract_private.branch_sellers(dest.company_id,dest.id) s WHERE s.id::text=p#>>'{data,formSellerId}')
 THEN RAISE EXCEPTION USING ERRCODE='P3003',MESSAGE='Choose an active salesperson in this branch'; END IF;
 UPDATE contract_private.sales_forms SET company_id=dest.company_id,branch_id=dest.id WHERE id=draft.id;
 result:=contract_private.sales_before_branch_move(actor,action,p);
 -- The normal save is idempotent on identical form data. A branch-only edit still
 -- changes the revision exactly once; a retry at the destination follows the normal path.
 IF (result->>'version')::bigint=draft.version THEN
  UPDATE contract_private.sales_forms SET changed=now(),version=version+1 WHERE id=draft.id
  RETURNING jsonb_build_object('version',version) INTO result;
 END IF;
 INSERT INTO app.audit_events(company_id,branch_id,actor_id,action,entity_type,entity_id,detail)
 VALUES(dest.company_id,dest.id,actor,'move_form_branch','sales_forms',draft.id::text,
   jsonb_build_object('from',src.id,'to',dest.id,'version',result->'version'));
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.sales_forms(uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.sales_forms(uuid,text,jsonb) TO service_role;
