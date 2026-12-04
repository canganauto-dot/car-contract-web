BEGIN;
DO $test$
DECLARE boss uuid; clerk uuid; seller uuid; args jsonb; buyer_form uuid:=gen_random_uuid(); rec text; data jsonb;
BEGIN
 SELECT employee INTO STRICT boss FROM contract_private.handles WHERE username='admin';
 SELECT employee INTO STRICT clerk FROM contract_private.handles WHERE username='newuser';
 SELECT employee INTO STRICT seller FROM contract_private.handles WHERE username='sales';
 args:='{"company":"bakheet"}';
 ASSERT NOT has_function_privilege('authenticated','public.form_brand_preference(uuid,jsonb)','EXECUTE');
 ASSERT public.form_brand_preference(seller,args)='"imad"';
 BEGIN PERFORM public.form_brand_preference(clerk,args||'{"preferred":"bakheet"}'); RAISE EXCEPTION 'clerk set shared preference'; EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM public.form_brand_preference(boss,args||'{"preferred":"bakheet"}');
 ASSERT public.contract_portal(seller,'session','{}')->>'formBrandPriority'='bakheet';
 ASSERT public.form_brand_preference(clerk,'{"company":"imad"}')='"bakheet"';
 BEGIN PERFORM public.form_brand_preference(boss,args||'{"preferred":"unassigned"}'); RAISE EXCEPTION 'unassigned priority'; EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 args:=args||jsonb_build_object('branch','الدورة','id',buyer_form,'version',0,
 'data',jsonb_build_object('contractType','cash','buyer','تجربة البائع','formSellerId',seller));
 PERFORM public.sales_forms(clerk,'form_save',args);
 ASSERT public.sales_forms(clerk,'form_read',args)->>'seller_name'='موظف المبيعات';
 PERFORM public.sales_forms(clerk,'form_publish',args||'{"version":1}');
 ASSERT EXISTS(SELECT FROM jsonb_array_elements(public.sales_forms(boss,'forms_list',args)) r WHERE r->>'id'=buyer_form::text AND r->>'seller_name'='موظف المبيعات');
 rec:=public.sales_forms(clerk,'form_convert',args||'{"version":2}')->>'record';
 SELECT public.workspace_documents(clerk,jsonb_build_object('mode','entry','company','bakheet','record',rec))#>'{rows,0}' INTO data;
 ASSERT data->>'seller'='موظف المبيعات' AND data#>>'{data,formSellerId}'=seller::text AND data#>>'{data,formSellerName}'='موظف المبيعات';
 -- Older clients dropped both seller fields on save. The linked form is still authoritative.
 UPDATE contract_private.workspace_records SET draft=draft-'formSellerId'-'formSellerName' WHERE client_key=rec;
 SELECT public.workspace_documents(clerk,jsonb_build_object('mode','entry','company','bakheet','record',rec))#>'{rows,0}' INTO data;
 ASSERT data#>>'{data,formSellerId}'=seller::text AND data#>>'{data,formSellerName}'='موظف المبيعات';
 -- A form written by management without a selected salesperson must not identify its author as the seller.
 args:=args||jsonb_build_object('id',gen_random_uuid(),'data',(args->'data')-'formSellerId');
 PERFORM public.sales_forms(boss,'form_save',args);
 ASSERT public.sales_forms(boss,'form_read',args)->>'seller_name' IS NULL;
END $test$;
ROLLBACK;
