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
 ASSERT public.contract_portal(seller,'session','{}')->'plateCompanyRouting'='true'::jsonb;
 BEGIN PERFORM public.form_brand_preference(seller,args||'{"plateRouting":false}'); RAISE EXCEPTION 'seller changed plate routing'; EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM public.form_brand_preference(boss,args||'{"plateRouting":false}');
 ASSERT public.form_brand_preference(clerk,'{"company":"imad","plateRouting":null}')='false'::jsonb;
 ASSERT public.contract_portal(seller,'session','{}')->'plateCompanyRouting'='false'::jsonb;
 PERFORM public.form_brand_preference(boss,args||'{"plateRouting":true}');

 BEGIN PERFORM public.form_brand_preference(clerk,args||'{"preferred":"bakheet"}'); RAISE EXCEPTION 'clerk set shared preference'; EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM public.form_brand_preference(boss,args||'{"preferred":"bakheet"}');
 ASSERT public.contract_portal(seller,'session','{}')->>'formBrandPriority'='bakheet';
 ASSERT public.form_brand_preference(clerk,'{"company":"imad"}')='"bakheet"';
 BEGIN PERFORM public.form_brand_preference(boss,args||'{"preferred":"unassigned"}'); RAISE EXCEPTION 'unassigned priority'; EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 args:=args||jsonb_build_object('branch','الدورة','id',buyer_form,'version',0,
 'data',jsonb_build_object('contractType','cash','buyer','تجربة البائع','formSellerId',seller,
     'plate','22 B1234','model','2024','plateCompanyMode','manual','plateRegionOverride','baghdad'));
 PERFORM public.sales_forms(clerk,'form_save',args);
 ASSERT public.sales_forms(clerk,'form_read',args)->>'seller_name'='موظف المبيعات';
 PERFORM public.sales_forms(clerk,'form_publish',args||'{"version":1}');
 ASSERT EXISTS(SELECT FROM jsonb_array_elements(public.sales_forms(boss,'forms_list',args)) r WHERE r->>'id'=buyer_form::text AND r->>'seller_name'='موظف المبيعات');
 rec:=public.sales_forms(clerk,'form_convert',args||'{"version":2}')->>'record';
 SELECT public.workspace_documents(clerk,jsonb_build_object('mode','entry','company','bakheet','record',rec))#>'{rows,0}' INTO data;
 ASSERT data#>>'{data,plateRegionOverride}'='baghdad' AND data#>>'{data,plateCompanyMode}'='manual';
 ASSERT data->>'seller'='موظف المبيعات' AND data#>>'{data,formSellerId}'=seller::text AND data#>>'{data,formSellerName}'='موظف المبيعات';
 -- Older clients dropped both seller fields on save. The linked form is still authoritative.
 UPDATE contract_private.workspace_records SET draft=draft-'formSellerId'-'formSellerName' WHERE client_key=rec;
 SELECT public.workspace_documents(clerk,jsonb_build_object('mode','entry','company','bakheet','record',rec))#>'{rows,0}' INTO data;
 ASSERT data#>>'{data,formSellerId}'=seller::text AND data#>>'{data,formSellerName}'='موظف المبيعات';
 -- A form written by management without a selected salesperson must not identify its author as the seller.
 args:=args||jsonb_build_object('id',gen_random_uuid(),'data',(args->'data')-'formSellerId');
 PERFORM public.sales_forms(boss,'form_save',args);
 ASSERT public.sales_forms(boss,'form_read',args)->>'seller_name' IS NULL;
 args:=args||'{"version":1}';
 BEGIN PERFORM public.sales_forms(boss,'form_publish',args); RAISE EXCEPTION 'administrator published without a seller'; EXCEPTION WHEN SQLSTATE 'P3003' THEN NULL; END;
 ASSERT (public.sales_forms(boss,'form_read',args)->>'version')::int=1;
 args:=jsonb_set(args,'{data,formSellerId}',to_jsonb(seller));
 PERFORM public.sales_forms(boss,'form_save',args);
 PERFORM public.sales_forms(boss,'form_publish',args||'{"version":2}');
 ASSERT public.sales_forms(boss,'form_read',args)->>'seller_name'='موظف المبيعات';
END $test$;
DO $reassign$
DECLARE author_id uuid; peer uuid; boss uuid; finance uuid; clerk uuid; form_id uuid:=gen_random_uuid(); args jsonb; result jsonb;
BEGIN
 SELECT employee INTO STRICT author_id FROM contract_private.handles WHERE username='sales';
 SELECT employee INTO STRICT peer FROM contract_private.handles WHERE username='testdealer';
 SELECT employee INTO STRICT boss FROM contract_private.handles WHERE username='admin';
 SELECT employee INTO STRICT finance FROM contract_private.handles WHERE username='finance';
 SELECT employee INTO STRICT clerk FROM contract_private.handles WHERE username='newuser';
 args:=jsonb_build_object('company','bakheet','branch','الدورة','version',0,'id',form_id,
   'data',jsonb_build_object('contractType','cash','buyer','اختبار تغيير البائع','formSellerId',author_id));
 PERFORM public.sales_forms(author_id,'form_save',jsonb_set(args,'{data,formSellerId}',to_jsonb(peer)));
 BEGIN PERFORM public.sales_forms(author_id,'form_save',args||'{"version":1}');RAISE EXCEPTION 'changed draft assignment';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM public.assign_form_seller(boss,args||jsonb_build_object('seller',author_id,'version',1));
 PERFORM public.sales_forms(author_id,'form_publish',args||'{"version":2}');
 PERFORM public.sales_forms(boss,'form_approve',args||'{"version":3,"approval_note":"تمت المراجعة"}');
 args:=args||'{"version":4}';
 BEGIN PERFORM public.sales_forms(peer,'form_correct',jsonb_set(args,'{data,formSellerId}',to_jsonb(peer)));RAISE EXCEPTION 'unrelated seller reassigned a form';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM public.sales_forms(author_id,'form_correct',jsonb_set(args,'{data,formSellerId}',to_jsonb(peer)));
   RAISE EXCEPTION 'seller reassigned after publication';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 args:=jsonb_set(args,'{data,formSellerId}',to_jsonb(peer));
 PERFORM public.assign_form_seller(boss,args||jsonb_build_object('seller',peer));
 result:=public.sales_forms(peer,'form_read',args);
 ASSERT result->>'seller_name'='بائع تجريبي' AND result->>'approved' IS NULL AND result->>'version'='5';
 ASSERT (SELECT author=author_id FROM contract_private.sales_forms WHERE id=form_id);
 ASSERT EXISTS(SELECT FROM jsonb_array_elements(public.sales_forms(peer,'forms_list',args)) x WHERE x->>'id'=form_id::text);
 ASSERT NOT EXISTS(SELECT FROM jsonb_array_elements(public.sales_forms(author_id,'forms_list',args)) x WHERE x->>'id'=form_id::text);
 BEGIN PERFORM public.sales_forms(author_id,'form_read',args);RAISE EXCEPTION 'previous seller read form';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 ASSERT EXISTS(SELECT FROM jsonb_array_elements(public.sales_forms(boss,'form_history',args)) h
   WHERE h->>'action'='form_correct' AND h#>>'{snapshot,seller_name}'='موظف المبيعات');
 UPDATE contract_private.sales_forms SET first_release=now()-interval '121 minutes' WHERE id=form_id;
 BEGIN PERFORM public.sales_forms(peer,'form_correct',args||'{"version":5}');
   RAISE EXCEPTION 'changed after deadline';EXCEPTION WHEN SQLSTATE 'P3002' THEN NULL;END;
 result:=public.sales_forms(clerk,'form_convert',args||'{"version":5}');
 ASSERT public.workspace_documents(clerk,jsonb_build_object('company','bakheet','mode','entry','record',result->>'record'))#>>'{rows,0,data,formSellerId}'=peer::text;
 -- A salesperson may prepare a new form for a colleague. The publisher loses archive access.
 args:=jsonb_set(args||jsonb_build_object('id',gen_random_uuid(),'version',0),'{data,formSellerId}',to_jsonb(peer));
 PERFORM public.sales_forms(author_id,'form_save',args);
 PERFORM public.sales_forms(author_id,'form_publish',args||'{"version":1}');
 ASSERT public.sales_forms(peer,'form_read',args)->>'mine'='true';
 BEGIN PERFORM public.sales_forms(author_id,'form_read',args);RAISE EXCEPTION 'publisher retained access';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $reassign$;

DO $purchase$
DECLARE admin_id uuid; clerk uuid; actor uuid; seller uuid; form_data jsonb; args jsonb; request jsonb; issued jsonb; rec text; serial text;
BEGIN
 SELECT employee INTO STRICT admin_id FROM contract_private.handles WHERE username='admin';
 SELECT employee INTO STRICT clerk FROM contract_private.handles WHERE username='newuser';
 SELECT employee INTO STRICT seller FROM contract_private.handles WHERE username='sales';
 ASSERT NOT has_function_privilege('authenticated','contract_private.requires_branch_seller(jsonb)','EXECUTE');
 FOREACH actor IN ARRAY ARRAY[admin_id,clerk] LOOP
  form_data:='{"contractType":"external","externalBuyer":"مشتري تجريبي","externalSeller":"بائع المركبة","total":"500"}';
  args:=jsonb_build_object('id',gen_random_uuid(),'branch','الدورة','company','bakheet','data',form_data,'version',0);
  PERFORM public.sales_forms(actor,'form_save',args);
  PERFORM public.sales_forms(actor,'form_publish',args||'{"version":1}');
  ASSERT public.sales_forms(actor,'form_read',args)->>'seller_name' IS NULL;
  PERFORM public.sales_forms(admin_id,'form_correct',jsonb_set(args,'{data,notes}','"تصحيح"')||'{"version":2}');
  rec:='purchase-'||actor;
  serial:=public.contract_number(actor,jsonb_build_object('company','bakheet','branch','الدورة','record',rec,'mode','claim'))->>'number';
  request:=jsonb_build_object('company','bakheet','record',rec,'version',0,'config','{}'::jsonb,'issuedFormData',form_data,
    'data',form_data||jsonb_build_object('numberBranch','الدورة','companyId','bakheet','recordId',rec,'number',serial,'contractDate','2026-12-08'),
    'finance','{"mode":"external","total":500,"deposit":0,"count":0,"payment":0,"interval":1,"earlyCount":0,"earlyPayment":0,"split":false,"rows":[]}'::jsonb);
  BEGIN PERFORM public.contract_archive(actor,'issue',jsonb_set(request,'{data,formSellerId}',to_jsonb(gen_random_uuid())));
   RAISE EXCEPTION 'purchase accepted invalid seller'; EXCEPTION WHEN SQLSTATE 'P3003' THEN NULL; END;
  issued:=public.contract_archive(actor,'issue',request);
  ASSERT issued->>'revision' IS NOT NULL AND (issued->>'formSaved')::boolean;
  ASSERT EXISTS(SELECT FROM app.revisions WHERE id=(issued->>'revision')::uuid AND custom_fields->>'formSellerId' IS NULL);
  issued:=public.contract_archive(actor,'issue',jsonb_set(request,'{data,formSellerId}',to_jsonb(seller))||jsonb_build_object('version',issued->'version'));
  ASSERT EXISTS(SELECT FROM app.revisions WHERE id=(issued->>'revision')::uuid AND custom_fields->>'formSellerName'='موظف المبيعات');
 END LOOP;
END $purchase$;
ROLLBACK;
