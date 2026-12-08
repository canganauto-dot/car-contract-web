-- Keep draft autosave available while a sale is being entered. Check the seller
-- on publication, correction and contract issuance in the same transaction.
DO $migration$
DECLARE
 definition text;
 marker text;
BEGIN
 definition := replace(pg_get_functiondef('public.contract_archive(uuid,text,jsonb)'::regprocedure),chr(13),'');
 marker := $old$(contract_private.department(co,actor)='contracts' OR
    (contract_private.department(co,actor)='management' AND nullif(p#>>'{data,formSellerId}','') IS NOT NULL))$old$;
 IF strpos(definition,marker)=0 THEN RAISE EXCEPTION 'Unexpected contract issuance seller check'; END IF;
 EXECUTE replace(definition,marker,$new$contract_private.department(co,actor) IN ('contracts','management')$new$);

 definition := pg_get_functiondef('public.sales_forms(uuid,text,jsonb)'::regprocedure);
 marker := $old$IF action IS DISTINCT FROM 'form_save' OR NOT (p?'branch') THEN$old$;
 IF strpos(definition,marker)=0 THEN RAISE EXCEPTION 'Unexpected sales-form dispatcher'; END IF;
 -- The existing write checks the actor, branch, version and editing window. Read
 -- the actual row it wrote so the check cannot use a different company's seller.
 EXECUTE replace(definition,marker,$new$IF action IN ('form_publish','form_correct') THEN
   result:=contract_private.sales_before_branch_move(actor,action,p);
   SELECT f.* INTO STRICT draft FROM contract_private.sales_forms f WHERE f.id=(p->>'id')::uuid;
   IF contract_private.department(draft.company_id,actor) IN ('contracts','management')
      AND NOT EXISTS(SELECT FROM contract_private.branch_sellers(draft.company_id,draft.branch_id) s
                     WHERE s.id::text=draft.data->>'formSellerId')
   THEN RAISE EXCEPTION USING ERRCODE='P3003',MESSAGE='Choose an active salesperson in this branch'; END IF;
   RETURN result;
 END IF;
 $new$||marker);
END $migration$;
