-- Disposable fixtures after hosted-roles.sql and sales-workflow.sql.
BEGIN;
DO $test$
DECLARE admin_id uuid; hr uuid:=gen_random_uuid(); seller_id uuid;
 home uuid; other uuid; office uuid; distant uuid; foreign_company uuid; foreign_office uuid;
 published_id uuid:=gen_random_uuid(); remote_id uuid:=gen_random_uuid(); private_id uuid:=gen_random_uuid();
 withdrawn_id uuid:=gen_random_uuid(); wrong_company uuid:=gen_random_uuid(); photo uuid:=gen_random_uuid();
 admin_input jsonb; args jsonb; page1 jsonb; page2 jsonb; last_row jsonb; result jsonb;
 sale_time timestamptz:='2041-12-01 00:00:00+03'; invalid_id uuid; op text;
BEGIN
 SELECT employee INTO STRICT admin_id FROM contract_private.handles WHERE username='admin';
 SELECT employee INTO STRICT seller_id FROM contract_private.handles WHERE username='sales';
 SELECT id INTO STRICT home FROM app.companies WHERE code='bakheet';
 SELECT id INTO STRICT other FROM app.companies WHERE code='imad';
 SELECT id INTO STRICT office FROM app.branches WHERE company_id=home AND name='الدورة';
 SELECT id INTO STRICT distant FROM app.branches WHERE company_id=other AND name='النجف';
 INSERT INTO auth.users(id,email) VALUES(hr,'hr-report@dummy.invalid');
 admin_input:=jsonb_build_object('company','bakheet','target',hr,'username','hr.report','name','موظف الموارد',
   'role','employee','department','hr','active',true,'branchRoles',jsonb_build_object(office,'employee'));
 BEGIN
   PERFORM public.contract_staff_assignment(admin_id,'create',admin_input||jsonb_build_object('branchRoles',jsonb_build_object(office,'branch_manager')));
   RAISE EXCEPTION 'HR received a manager grant'; EXCEPTION WHEN invalid_parameter_value THEN NULL;
 END;
 PERFORM public.contract_staff_assignment(admin_id,'create',admin_input);
 ASSERT public.contract_portal(hr,'session','{}')#>>'{companies,0,department}'='hr';
 ASSERT NOT contract_private.can_branch(other,distant,hr);
 ASSERT NOT has_function_privilege('authenticated','public.sales_forms(uuid,text,jsonb)','EXECUTE');
 ASSERT NOT has_function_privilege('service_role','contract_private.hr_sales_forms(uuid,app.companies,text,jsonb)','EXECUTE');
 ASSERT NOT has_table_privilege('authenticated','contract_private.sales_forms','SELECT');

 INSERT INTO app.companies(code,name,legal_name) VALUES('hr-separate','منفصلة','شركة تجريبية') RETURNING id INTO foreign_company;
 INSERT INTO app.branches(company_id,code,name) VALUES(foreign_company,'ZZ','النجف') RETURNING id INTO foreign_office;
 INSERT INTO contract_private.sales_forms(id,company_id,branch_id,author,data,published,changed) VALUES
 (published_id,home,office,admin_id,jsonb_build_object('contractType','external','externalBuyerCompany','bakheet','externalBuyer','المدير','externalSeller','الزبون','formSellerId',seller_id,'total','3000'),sale_time,sale_time),
 (remote_id,other,distant,admin_id,jsonb_build_object('buyer','زبون آخر','formPhotos',jsonb_build_array(jsonb_build_object('kind','vin','id',photo))),sale_time,sale_time),
 (private_id,home,office,hr,'{}',NULL,sale_time),
 (withdrawn_id,other,distant,hr,'{}',NULL,sale_time),
 (wrong_company,foreign_company,foreign_office,admin_id,'{}',sale_time,sale_time);
 UPDATE contract_private.sales_forms SET first_release=sale_time WHERE id=withdrawn_id;
 INSERT INTO contract_private.form_photos(form_id,id,kind,jpeg) VALUES(remote_id,photo,'vin',decode('ffd8ffd9','hex'));
 INSERT INTO contract_private.sales_forms(id,company_id,branch_id,author,data,published,changed)
 SELECT gen_random_uuid(),other,distant,admin_id,'{}',sale_time,sale_time FROM generate_series(1,99);
 -- Endpoints are midnight Baghdad; the adjacent months and soft-deleted rows stay out.
 INSERT INTO contract_private.sales_forms(id,company_id,branch_id,author,data,published,changed,removed_at) VALUES
 (gen_random_uuid(),home,office,admin_id,'{}',sale_time-interval '1 second',sale_time,NULL),
 (gen_random_uuid(),home,office,admin_id,'{}','2042-01-01 00:00+03',sale_time,NULL),
 (gen_random_uuid(),home,office,admin_id,'{}',sale_time,sale_time,sale_time);
 args:='{"company":"bakheet","month":"2041-12","scope":"active"}';
 page1:=public.sales_forms(hr,'forms_list',args); ASSERT jsonb_array_length(page1)=100;
 last_row:=page1->99;
 page2:=public.sales_forms(hr,'forms_list',args||jsonb_build_object('before',last_row->>'changed','cursor',last_row->>'id'));
 ASSERT jsonb_array_length(page2)=1;
 ASSERT (SELECT count(DISTINCT e->>'id')=101 FROM jsonb_array_elements(page1||page2) e);
 ASSERT NOT EXISTS(SELECT FROM jsonb_array_elements(page1||page2) e WHERE e?'data');
 ASSERT EXISTS(SELECT FROM jsonb_array_elements(page1||page2) e WHERE e->>'id'=published_id::text
    AND e->>'buyer'='الزبون' AND e->>'seller_login'='sales' AND e->>'seller_name'=(SELECT display_name FROM app.employees WHERE id=seller_id));
 ASSERT EXISTS(SELECT FROM jsonb_array_elements(page1||page2) e WHERE e->>'id'=remote_id::text AND e->>'company'='imad');
 ASSERT public.sales_forms(hr,'forms_list',args||'{"scope":"history"}')='[]'::jsonb;
 ASSERT public.sales_forms(hr,'forms_list',args||'{"scope":"removed"}')='[]'::jsonb;
 result:=public.sales_forms(hr,'form_read',jsonb_build_object('company','imad','id',remote_id));
 ASSERT result#>>'{data,buyer}'='زبون آخر' AND result->>'can_edit_own'='false';
 ASSERT public.form_photo(hr,jsonb_build_object('company','imad','id',remote_id,'photo',photo))=to_jsonb('/9j/2Q=='::text);
 FOREACH invalid_id IN ARRAY ARRAY[private_id,withdrawn_id,wrong_company,remote_id] LOOP
   BEGIN PERFORM public.sales_forms(hr,'form_read',jsonb_build_object('company','bakheet','id',invalid_id));
     RAISE EXCEPTION 'Read a draft, withdrawn, or wrong-company form'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 END LOOP;
 BEGIN PERFORM public.sales_forms(hr,'forms_list',args||'{"company":"hr-separate"}');
   RAISE EXCEPTION 'Unrelated company'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 FOREACH op IN ARRAY ARRAY['form_save','form_publish','form_correct','form_delete','form_remove_published','form_history','form_approve','form_reject','form_convert','move_contract'] LOOP
   BEGIN PERFORM public.sales_forms(hr,op,jsonb_build_object('company','bakheet','id',published_id));
     RAISE EXCEPTION 'HR could run %',op; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 END LOOP;
 BEGIN PERFORM public.workspace_documents(hr,'{"company":"bakheet","mode":"archive"}');
   RAISE EXCEPTION 'HR reached contract archive'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM contract_private.authorize_write(home,office,hr);
   RAISE EXCEPTION 'HR received write access'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 -- Even a missing membership in just one shared brand removes that brand from the export.
 UPDATE app.company_memberships SET active=false WHERE company_id=other AND employee_id=hr;
 ASSERT jsonb_array_length(public.sales_forms(hr,'forms_list',args))=1;
 BEGIN PERFORM public.form_photo(hr,jsonb_build_object('company','imad','id',remote_id,'photo',photo));
   RAISE EXCEPTION 'Photo after membership revoked'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 UPDATE app.employees SET active=false WHERE id=hr;
 BEGIN PERFORM public.sales_forms(hr,'forms_list',args);
   RAISE EXCEPTION 'Inactive HR account'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $test$;
ROLLBACK;
