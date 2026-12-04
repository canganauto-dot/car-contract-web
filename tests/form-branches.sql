BEGIN;
DO $tests$
DECLARE admin_id uuid; manager uuid:=gen_random_uuid(); seller uuid; dora uuid; bayaa uuid; third uuid; brand_branch uuid;
 args jsonb; staff jsonb; res jsonb; f uuid:=gen_random_uuid();
BEGIN
 SELECT employee INTO STRICT admin_id FROM contract_private.handles WHERE username='admin';
 SELECT employee INTO STRICT seller FROM contract_private.handles WHERE username='sales';
 SELECT b.id INTO STRICT dora FROM app.branches b JOIN app.companies c ON b.company_id=c.id WHERE c.code='bakheet' AND b.name='الدورة';
 SELECT b.id INTO STRICT bayaa FROM app.branches b JOIN app.companies c ON b.company_id=c.id WHERE c.code='bakheet' AND b.name='البياع';
 SELECT b.id INTO STRICT third FROM app.branches b JOIN app.companies c ON b.company_id=c.id WHERE c.code='bakheet' AND b.name='الموصل';
 SELECT b.id INTO STRICT brand_branch FROM app.branches b JOIN app.companies c ON b.company_id=c.id WHERE c.code='imad' AND b.name='البياع';
 INSERT INTO auth.users(id,email) VALUES(manager,'formbranchmanager@dummy.invalid');
 staff:=jsonb_build_object('company','bakheet','target',manager,'username','branchtest','name','مدير تجريبي',
  'role','branch_manager','department','contracts','active',true,'branchRoles',jsonb_build_object(dora,'branch_manager',bayaa,'branch_manager'),'defaultFormBranch',bayaa);
 PERFORM public.contract_staff_assignment(admin_id,'create',staff);
 SELECT r INTO STRICT res FROM jsonb_array_elements(public.contract_portal(admin_id,'members','{"company":"bakheet"}')) r WHERE r->>'id'=manager::text;
 ASSERT res->>'defaultFormBranch'=bayaa::text;
 staff:=staff||jsonb_build_object('version',res->'version');
 SELECT r INTO STRICT res FROM jsonb_array_elements(public.contract_portal(manager,'session','{}')->'companies') r WHERE r->>'id'='imad';
 ASSERT res->>'defaultFormBranch'=brand_branch::text;
 ASSERT NOT has_function_privilege('authenticated','contract_private.save_form_branch(uuid,uuid,uuid,jsonb)','execute');
 ASSERT NOT has_function_privilege('authenticated','public.sales_forms(uuid,text,jsonb)','execute');
 BEGIN PERFORM public.contract_staff_assignment(admin_id,'update',staff||jsonb_build_object('defaultFormBranch',third));
   RAISE EXCEPTION 'Default outside assignments accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM public.contract_staff_assignment(manager,'update',staff);RAISE EXCEPTION 'Manager assigned own preference'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM public.contract_staff_assignment(admin_id,'update',staff||jsonb_build_object('defaultFormBranch',dora));
 SELECT r INTO STRICT res FROM jsonb_array_elements(public.contract_portal(manager,'session','{}')->'companies') r WHERE r->>'id'='bakheet';
 ASSERT res->>'defaultFormBranch'=dora::text;

 args:=jsonb_build_object('company','bakheet','branch','الدورة','id',f,'version',0,'data',jsonb_build_object('contractType','cash','buyer','تجربة الفرع'));
 res:=public.sales_forms(manager,'form_save',args); ASSERT res->>'version'='1';
 args:=args||'{"version":1,"branch":"البياع"}';
 BEGIN PERFORM public.sales_forms(admin_id,'form_save',args);RAISE EXCEPTION 'Moved another author draft';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM public.sales_forms(manager,'form_save',args||'{"branch":"الموصل"}');RAISE EXCEPTION 'Moved outside management scope';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM public.sales_forms(manager,'form_save',jsonb_set(args,'{data,formSellerId}',to_jsonb(seller)));RAISE EXCEPTION 'Saved a seller in wrong branch';EXCEPTION WHEN SQLSTATE 'P3003' THEN NULL;END;
 res:=public.sales_forms(manager,'form_save',args);ASSERT res->>'version'='2';
 res:=public.sales_forms(manager,'form_save',args);ASSERT res->>'version'='2';
 ASSERT public.sales_forms(manager,'form_read',args)->>'branch'='البياع';
 BEGIN PERFORM public.sales_forms(manager,'form_save',args||'{"branch":"الدورة"}');RAISE EXCEPTION 'Stale move';EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;END;
 res:=public.sales_forms(manager,'form_save',args||'{"version":2,"company":"imad","branch":"الدورة"}');ASSERT res->>'version'='3';
 ASSERT public.sales_forms(manager,'form_read',args||'{"company":"imad"}')->>'branch'='الدورة';
 ASSERT (SELECT count(*)=2 FROM app.audit_events WHERE action='move_form_branch' AND entity_id=f::text);
 args:=jsonb_set(args||'{"version":3,"company":"imad","branch":"الدورة"}','{data,formSellerId}',to_jsonb(seller));
 PERFORM public.sales_forms(manager,'form_publish',args);
 BEGIN PERFORM public.sales_forms(manager,'form_save',args||'{"version":4,"branch":"البياع"}');RAISE EXCEPTION 'Moved published record';EXCEPTION WHEN insufficient_privilege THEN NULL;END;

 args:=jsonb_build_object('company','bakheet','branch','الدورة','id',gen_random_uuid(),'version',0,'data',jsonb_build_object('contractType','cash','buyer','تجربة المدير العام'));
 PERFORM public.sales_forms(admin_id,'form_save',args);
 PERFORM public.sales_forms(admin_id,'form_save',args||'{"branch":"الموصل","version":1}');
 ASSERT public.sales_forms(admin_id,'form_read',args)->>'branch'='الموصل';
 args:=args||jsonb_build_object('id',gen_random_uuid());
 PERFORM public.sales_forms(seller,'form_save',args);
 BEGIN PERFORM public.sales_forms(seller,'form_save',args||'{"version":1,"branch":"البياع"}');RAISE EXCEPTION 'Employee moved a saved draft';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $tests$;
ROLLBACK;
