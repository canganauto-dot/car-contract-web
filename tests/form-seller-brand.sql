BEGIN;
DO $test$
DECLARE boss uuid; clerk uuid; seller uuid; args jsonb; buyer_form uuid:=gen_random_uuid(); rec text; data jsonb; v bigint;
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
 ASSERT EXISTS(SELECT FROM jsonb_array_elements(public.sales_forms(seller,'forms_list',args)) r
   WHERE r->>'id'=buyer_form::text AND r->>'seller_name'='موظف المبيعات'
   AND r->>'organizer_name'=(SELECT display_name FROM app.employees WHERE id=clerk)
   AND r->>'organizer_name' IS DISTINCT FROM r->>'seller_name');
 rec:=public.sales_forms(clerk,'form_convert',args||'{"version":2}')->>'record';
 SELECT public.workspace_documents(clerk,jsonb_build_object('mode','entry','company','bakheet','record',rec))#>'{rows,0}' INTO data;
 ASSERT data#>>'{data,plateRegionOverride}'='baghdad' AND data#>>'{data,plateCompanyMode}'='manual';
 ASSERT data->>'seller'='موظف المبيعات' AND data#>>'{data,formSellerId}'=seller::text AND data#>>'{data,formSellerName}'='موظف المبيعات';
 -- An existing form remains editable through its linked private contract.
 SELECT version INTO STRICT v FROM contract_private.sales_forms WHERE id=buyer_form;
 ASSERT public.sales_forms(clerk,'form_read',jsonb_build_object('company','bakheet','editorRecord',rec))
   @> jsonb_build_object('available',true,'published',true,'version',v);
 BEGIN
  PERFORM public.sales_forms(boss,'form_publish',jsonb_build_object('company','bakheet','editorRecord',rec,'version',v,'data',data->'data'));
  RAISE EXCEPTION 'another user corrected a private contract form';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM public.sales_forms(clerk,'form_correct',args||'{"version":2,"_linkedEditorRecord":"wrong-record"}');
  RAISE EXCEPTION 'unrelated contract authorized form correction';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM public.sales_forms(clerk,'form_publish',jsonb_build_object('company','bakheet','editorRecord',rec,'version',v,
  'data',((data->'data')-'formSellerId')||'{"notes":"ملاحظة من العقد"}'));
 ASSERT EXISTS(SELECT FROM contract_private.sales_forms f WHERE f.id=buyer_form AND f.version=v+1
  AND f.data->>'formSellerId'=seller::text AND f.data->>'notes'='ملاحظة من العقد');
 ASSERT (SELECT count(*)=1 FROM contract_private.sales_forms f WHERE f.contract_key=rec);
 ASSERT EXISTS(SELECT FROM contract_private.form_history h WHERE h.form_id=buyer_form AND h.version=v AND h.action='form_correct');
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
 -- Transferring a draft changes the editor, not the original organizer.
 args:=jsonb_build_object('company','bakheet','branch','الدورة','version',0,'id',gen_random_uuid(),
   'data',jsonb_build_object('contractType','cash','buyer','اختبار المنظّم','formSellerId',peer));
 PERFORM public.sales_forms(clerk,'form_save',args);
 PERFORM public.assign_form_seller(boss,args||jsonb_build_object('seller',author_id,'version',1));
 ASSERT EXISTS(SELECT FROM jsonb_array_elements(public.sales_forms(author_id,'forms_list',args)) r
   WHERE r->>'id'=args->>'id' AND r->>'organizer_name'=(SELECT display_name FROM app.employees WHERE id=clerk)
    AND r->>'seller_name'=(SELECT display_name FROM app.employees WHERE id=author_id));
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
 BEGIN
  PERFORM public.sales_forms(author_id,'form_remove_published',jsonb_set(args,'{data,formSellerId}',to_jsonb(author_id))||'{"version":5,"mine":true}');
  RAISE EXCEPTION 'previous seller deleted reassigned form';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 ASSERT EXISTS(SELECT FROM jsonb_array_elements(public.sales_forms(boss,'form_history',args)) h
   WHERE h->>'action'='form_correct' AND h#>>'{snapshot,seller_name}'='موظف المبيعات');
 UPDATE contract_private.sales_forms SET first_release=now()-interval '121 minutes' WHERE id=form_id;
 BEGIN PERFORM public.sales_forms(peer,'form_correct',args||'{"version":5}');
   RAISE EXCEPTION 'changed after deadline';EXCEPTION WHEN SQLSTATE 'P3002' THEN NULL;END;
 result:=public.sales_forms(clerk,'form_convert',args||'{"version":5}');
 ASSERT public.workspace_documents(clerk,jsonb_build_object('company','bakheet','mode','entry','record',result->>'record'))#>>'{rows,0,data,formSellerId}'=peer::text;
 ASSERT public.sales_forms(peer,'form_remove_published',args||'{"version":6}')->>'version'='7';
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
  ASSERT EXISTS(SELECT FROM app.revisions rv WHERE id=(issued->>'revision')::uuid AND contract_private.revision_data(rv)->>'formSellerId' IS NULL);
  issued:=public.contract_archive(actor,'issue',jsonb_set(request,'{data,formSellerId}',to_jsonb(seller))||jsonb_build_object('version',issued->'version'));
  ASSERT EXISTS(SELECT FROM app.revisions rv WHERE id=(issued->>'revision')::uuid AND contract_private.revision_data(rv)->>'formSellerName'='موظف المبيعات');
 END LOOP;
END $purchase$;
DO $editor$
DECLARE clerk uuid; boss uuid; seller uuid; args jsonb; data jsonb; result jsonb; form_id uuid; v bigint; rec text:='direct-editor-example'; serial text; approved_at timestamptz; archived jsonb;
BEGIN
 SELECT employee INTO STRICT clerk FROM contract_private.handles WHERE username='newuser';
 SELECT employee INTO STRICT boss FROM contract_private.handles WHERE username='admin';
 SELECT employee INTO STRICT seller FROM contract_private.handles WHERE username='sales';
 ASSERT NOT has_function_privilege('authenticated','contract_private.editor_form(uuid,text,jsonb)','EXECUTE');
 serial:=public.contract_number(clerk,jsonb_build_object('company','bakheet','branch','الدورة','record',rec,'mode','claim'))->>'number';
 args:=jsonb_build_object('company','bakheet','editorRecord',rec,'version',0);
 data:=jsonb_build_object('contractType','cash','buyer','زبون تجريبي','total','500','formSellerId',seller);
 ASSERT public.sales_forms(clerk,'form_read',args)='{"available":true,"published":false,"version":0}';
 ASSERT NOT EXISTS(SELECT FROM contract_private.sales_forms f WHERE f.contract_key=rec);
 BEGIN PERFORM public.sales_forms(boss,'form_read',args); RAISE EXCEPTION 'private pending contract disclosed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.sales_forms(seller,'form_publish',args||jsonb_build_object('data',data)); RAISE EXCEPTION 'sales entered contract editor publication'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.sales_forms(clerk,'form_read',args||'{"company":"imad"}'); RAISE EXCEPTION 'editor record crossed companies'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM public.contract_archive(clerk,'draft',jsonb_build_object('company','bakheet','record',rec,'version',0,'data',data||jsonb_build_object('companyId','bakheet','recordId',rec,'number',serial,'numberBranch','الدورة')));
 BEGIN PERFORM public.sales_forms(clerk,'form_publish',args||jsonb_build_object('data',data-'formSellerId')); RAISE EXCEPTION 'missing salesperson accepted'; EXCEPTION WHEN SQLSTATE 'P3003' THEN NULL; END;
 ASSERT NOT EXISTS(SELECT FROM contract_private.sales_forms f WHERE f.contract_key=rec);
 result:=public.sales_forms(clerk,'form_publish',args||jsonb_build_object('data',data));
 SELECT f.id,f.version INTO STRICT form_id,v FROM contract_private.sales_forms f WHERE f.contract_key=rec AND f.editor_origin AND f.published IS NOT NULL;
 ASSERT (result->>'version')::bigint=v AND (result->>'published')::boolean;
 ASSERT NOT EXISTS(SELECT FROM app.contracts c WHERE c.client_key=rec AND c.current_revision_id IS NOT NULL);
 PERFORM public.sales_forms(boss,'form_approve',jsonb_build_object('company','bakheet','id',form_id,'version',v,'approval_note','تم التدقيق'));
 SELECT f.approved,f.version INTO STRICT approved_at,v FROM contract_private.sales_forms f WHERE f.id=form_id;
 ASSERT approved_at IS NOT NULL;
 result:=public.sales_forms(clerk,'form_publish',args||jsonb_build_object('data',data));
 ASSERT (result->>'unchanged')::boolean AND (result->>'version')::bigint=v;
 data:=data||'{"notes":"تصحيح تجريبي"}';
 BEGIN PERFORM public.sales_forms(clerk,'form_publish',args||jsonb_build_object('data',data)); RAISE EXCEPTION 'stale correction accepted'; EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
 ASSERT (SELECT f.approved=approved_at FROM contract_private.sales_forms f WHERE f.id=form_id);
 result:=public.sales_forms(clerk,'form_publish',args||jsonb_build_object('version',v,'data',data));
 ASSERT (result->>'version')::bigint=v+1 AND (SELECT count(*)=1 FROM contract_private.sales_forms f WHERE f.contract_key=rec);
 ASSERT EXISTS(SELECT FROM contract_private.sales_forms f WHERE f.id=form_id AND f.approved IS NULL AND f.republished_at IS NOT NULL);
 ASSERT EXISTS(SELECT FROM contract_private.form_history h JOIN contract_private.sales_forms f ON f.id=h.form_id WHERE f.contract_key=rec AND h.version=v AND h.action='form_correct');
 result:=public.contract_archive(clerk,'issue',jsonb_build_object(
   'company','bakheet','record',rec,'version',(SELECT w.version FROM contract_private.workspace_records w WHERE w.client_key=rec),
   'data',data||jsonb_build_object('recordId',rec,'number',serial,'companyId','bakheet','numberBranch','الدورة','contractDate','2026-12-09'),
   'config','{"fixed":{"organizer":"منظّم الإصدار"}}'::jsonb,'issuedFormData',data,
   'finance','{"mode":"cash","total":500,"deposit":500,"depositDate":"2026-12-09","count":0,"payment":0,"interval":1,"earlyCount":0,"earlyPayment":0,"split":false,"rows":[{"kind":"initial","label":"واصل","amount":500,"date":"2026-12-09"}]}'::jsonb));
 ASSERT result->>'revision' IS NOT NULL AND (SELECT count(*)=1 FROM contract_private.sales_forms f WHERE f.contract_key=rec);
 ASSERT EXISTS(SELECT FROM contract_private.sales_forms f WHERE f.id=form_id AND f.version=v+1 AND f.published IS NOT NULL);
 DECLARE assigned uuid; display text; archived_seller text; archived_organizer text;
 BEGIN
  SELECT h.employee,e.display_name INTO STRICT assigned,display FROM contract_private.handles h
  JOIN app.employees e ON e.id=h.employee WHERE h.username='testdealer';
  UPDATE contract_private.sales_forms f SET data=f.data||jsonb_build_object('formSellerId',assigned) WHERE f.id=form_id;
  SELECT item->>'seller',item->>'organizer' INTO STRICT archived_seller,archived_organizer
  FROM jsonb_array_elements(public.workspace_documents(clerk,'{"company":"bakheet","mode":"archive","collection":"contracts","size":100}')->'rows') item
  WHERE item->>'record'=rec;
  ASSERT archived_seller=display AND archived_organizer='منظّم الإصدار';
 END;
 SELECT f.contract_key INTO STRICT rec FROM contract_private.sales_forms f WHERE f.contract_key IS NOT NULL AND NOT f.editor_origin AND f.author=clerk LIMIT 1;
 ASSERT public.sales_forms(clerk,'form_read',args||jsonb_build_object('editorRecord',rec))
   @> '{"available":true,"published":true}';
 SELECT f.contract_key INTO STRICT rec FROM contract_private.sales_forms f WHERE f.contract_key='purchase-'||clerk AND f.editor_origin;
 archived:=public.sales_forms(clerk,'form_read',args||jsonb_build_object('editorRecord',rec));
 ASSERT (archived->>'available')::boolean AND NOT (archived->>'published')::boolean;
 result:=public.sales_forms(clerk,'form_publish',args||jsonb_build_object('editorRecord',rec,'version',archived->'version','data',
   '{"contractType":"external","externalSeller":"بائع تجريبي"}'::jsonb));
 ASSERT (result->>'published')::boolean AND (SELECT count(*)=1 FROM contract_private.sales_forms f WHERE f.contract_key=rec);
END $editor$;
ROLLBACK;
