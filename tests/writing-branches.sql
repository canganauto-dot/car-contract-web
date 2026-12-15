BEGIN;
DO $tests$
DECLARE
 admin_id uuid; worker uuid:=gen_random_uuid(); company uuid; dora uuid; bayaa uuid; third uuid; other uuid;
 data jsonb; staff jsonb; res jsonb; draft jsonb; record_id text:=gen_random_uuid()::text; args jsonb; op text;
BEGIN
 SELECT employee INTO STRICT admin_id FROM contract_private.handles WHERE username='admin';
 SELECT id INTO STRICT company FROM app.companies WHERE code='bakheet';
 SELECT id INTO STRICT dora FROM app.branches WHERE company_id=company AND name='الدورة';
 SELECT id INTO STRICT bayaa FROM app.branches WHERE company_id=company AND name='البياع';
 SELECT id INTO STRICT third FROM app.branches WHERE company_id=company AND name='الموصل';
 SELECT b.id INTO STRICT other FROM app.branches b JOIN app.companies c ON c.id=b.company_id WHERE c.code='imad' AND b.name='الدورة';
 INSERT INTO auth.users(id,email) VALUES(worker,'writingtest@dummy.invalid');
 staff:=jsonb_build_object('company','bakheet','target',worker,'username','writingtest','name','اختبار الكتابة',
  'role','employee','department','contracts','active',true,'branchRoles',jsonb_build_object(dora,'employee',bayaa,'employee'));
 PERFORM public.contract_staff_assignment(admin_id,'create',staff);
 ASSERT contract_private.writing_branch_ids(company,worker) IS NULL;
 ASSERT contract_private.can_write_branch(company,bayaa,worker);
 args:=jsonb_build_object('company','bakheet','branch','البياع','mode','claim','record',record_id);
 res:=public.contract_number(worker,args);
 data:=jsonb_build_object('company','bakheet','record',record_id,'version',0,'data',
   jsonb_build_object('companyId','bakheet','recordId',record_id,'number',res->>'number','numberBranch','البياع','contractType','cash','standaloneBook','4'));
 res:=public.contract_archive(worker,'draft',data);
 data:=data||jsonb_build_object('version',res->'version');
 draft:=jsonb_build_object('company','bakheet','branch','البياع','version',0,'id',gen_random_uuid(),
   'data',jsonb_build_object('buyer','تجربة الكتابة','contractType','cash'));
 PERFORM public.sales_forms(worker,'form_save',draft);

 SELECT r INTO STRICT res FROM jsonb_array_elements(public.contract_portal(admin_id,'members','{"company":"bakheet"}')) r WHERE r->>'id'=worker::text;
 staff:=staff||jsonb_build_object('version',res->'version','writingBranchIds',jsonb_build_array(dora),'defaultFormBranch',dora);
 BEGIN PERFORM public.contract_staff_assignment(admin_id,'update',staff||jsonb_build_object('writingBranchIds',jsonb_build_array(third),'defaultFormBranch',third));
   RAISE EXCEPTION 'Accepted unassigned branch'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM public.contract_staff_assignment(admin_id,'update',staff||jsonb_build_object('defaultFormBranch',bayaa));
   RAISE EXCEPTION 'Accepted default not permitted to write'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM public.contract_staff_assignment(admin_id,'update',staff||'{"writingBranchIds":[]}');
   RAISE EXCEPTION 'Accepted empty policy'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM public.contract_staff_assignment(worker,'update',staff);
   RAISE EXCEPTION 'Employee changed own grants'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM public.contract_staff_assignment(admin_id,'update',staff);
 ASSERT NOT has_table_privilege('authenticated','contract_private.employee_writing_branches','SELECT');
 ASSERT NOT has_function_privilege('authenticated','contract_private.writing_branch_ids(uuid,uuid)','EXECUTE');
 SELECT r INTO STRICT res FROM jsonb_array_elements(public.contract_portal(worker,'session','{}')->'companies') r WHERE r->>'id'='imad';
 ASSERT res->'writingBranchIds'=jsonb_build_array(other) AND res->>'defaultFormBranch'=other::text;
 ASSERT contract_private.has_document_archive(company,bayaa,worker) AND contract_private.has_document_archive(company,dora,worker);
 ASSERT NOT contract_private.can_write_branch(company,bayaa,worker);
 ASSERT contract_private.can_write_branch(company,dora,worker);
 ASSERT NOT contract_private.can_write_branch(company,third,worker);
 BEGIN PERFORM public.contract_number(worker,args||jsonb_build_object('record',gen_random_uuid()));
   RAISE EXCEPTION 'Reserved number without permission'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.contract_number(worker,args||jsonb_build_object('record',gen_random_uuid(),'company','imad'));
   RAISE EXCEPTION 'Cross-brand bypass'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 FOREACH op IN ARRAY ARRAY['draft','issue'] LOOP
   BEGIN PERFORM public.contract_archive(worker,op,data);
    RAISE EXCEPTION 'Old reservation accepted for %',op; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 END LOOP;
 ASSERT public.sales_forms(worker,'form_read',draft)->>'branch'='البياع';
 FOREACH op IN ARRAY ARRAY['form_save','form_publish','form_convert'] LOOP
   BEGIN PERFORM public.sales_forms(worker,op,draft||'{"branch":"الدورة","version":1}');
     RAISE EXCEPTION 'Old form accepted for %',op; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 END LOOP;
 BEGIN PERFORM public.sales_forms(worker,'form_save',draft||jsonb_build_object('id',gen_random_uuid()));
   RAISE EXCEPTION 'New form accepted for denied branch'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM public.sales_forms(worker,'form_save',draft||jsonb_build_object('id',gen_random_uuid(),'branch','الدورة'));
 PERFORM public.contract_number(worker,args||jsonb_build_object('record',gen_random_uuid(),'branch','الدورة'));
 SELECT r INTO STRICT res FROM jsonb_array_elements(public.contract_portal(admin_id,'members','{"company":"bakheet"}')) r WHERE r->>'id'=worker::text;
 ASSERT res->'writingBranchIds'=jsonb_build_array(dora);
 PERFORM public.contract_staff_assignment(admin_id,'update',(staff-'writingBranchIds')||jsonb_build_object('version',res->'version'));
 ASSERT NOT contract_private.can_write_branch(company,bayaa,worker);
 SELECT r INTO STRICT res FROM jsonb_array_elements(public.contract_portal(admin_id,'members','{"company":"bakheet"}')) r WHERE r->>'id'=worker::text;
 PERFORM public.contract_staff_assignment(admin_id,'update',staff||jsonb_build_object('version',res->'version',
   'writingBranchIds',jsonb_build_array(dora,bayaa),'defaultFormBranch',bayaa));
 ASSERT contract_private.default_form_branch(company,worker)=bayaa;
 PERFORM public.contract_number(worker,args||jsonb_build_object('record',gen_random_uuid()));
 ASSERT (SELECT count(*)=2 FROM app.audit_events WHERE action='writing_branches' AND entity_id=worker::text);
 -- Sales and branch management follow the same writing policy. Management of
 -- an archive is not permission to move a form into a non-writing branch.
 FOREACH op IN ARRAY ARRAY['employee','branch_manager'] LOOP
  SELECT r INTO STRICT res FROM jsonb_array_elements(public.contract_portal(admin_id,'members','{"company":"bakheet"}')) r WHERE r->>'id'=worker::text;
  staff:=staff||jsonb_build_object('version',res->'version','role',op,'department',CASE WHEN op='employee' THEN 'sales' ELSE 'contracts' END,
    'branchRoles',jsonb_build_object(dora,op,bayaa,op));
  PERFORM public.contract_staff_assignment(admin_id,'update',staff);
  draft:=draft||jsonb_build_object('id',gen_random_uuid(),'branch','الدورة');
  PERFORM public.sales_forms(worker,'form_save',draft);
  BEGIN PERFORM public.sales_forms(worker,'form_save',draft||'{"branch":"البياع","version":1}');
    RAISE EXCEPTION 'Moved a form outside the writing subset'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.sales_forms(worker,'form_save',draft||jsonb_build_object('id',gen_random_uuid(),'branch','البياع','company','imad'));
    RAISE EXCEPTION 'Saved for a disallowed branch on the second brand'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 END LOOP;
END $tests$;
ROLLBACK;
