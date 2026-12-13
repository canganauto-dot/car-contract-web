DO $test$
DECLARE
 clerk uuid;
 boss uuid;
 agent uuid;
 salesperson uuid;
 form_id uuid:=gen_random_uuid();
 branch uuid;
 seq integer;
 record_id text;
 claimed jsonb;
 params jsonb;
 page jsonb;
 next_page jsonb;
 settings jsonb;
 override_args jsonb;
 access jsonb;
 rev uuid;
 printed_args jsonb;
 other_branch uuid;
 first_row jsonb;
 args jsonb:='{"company":"bakheet","mode":"picker","size":1}';
BEGIN
 SELECT employee INTO STRICT clerk FROM contract_private.handles WHERE username='newuser';
 SELECT employee INTO STRICT boss FROM contract_private.handles WHERE username='admin';
 SELECT employee INTO STRICT agent FROM contract_private.handles WHERE username='ownership.agent';
 SELECT employee INTO STRICT salesperson FROM contract_private.handles WHERE username='sales';
 SELECT b.id INTO STRICT branch FROM app.branches b JOIN app.companies c ON c.id=b.company_id
 WHERE c.code='bakheet' AND b.name='الدورة';
 ASSERT NOT has_function_privilege('anon','public.workspace_documents(uuid,jsonb)','execute');
 ASSERT NOT has_function_privilege('authenticated','public.workspace_documents(uuid,jsonb)','execute');
 ASSERT has_function_privilege('service_role','public.workspace_documents(uuid,jsonb)','execute');
 BEGIN PERFORM public.workspace_documents(agent,args);RAISE EXCEPTION 'agent read picker';
 EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM public.workspace_documents(salesperson,args||'{"mode":"archive"}');RAISE EXCEPTION 'sales read contract archive';
 EXCEPTION WHEN insufficient_privilege THEN NULL;END;

 PERFORM public.sales_forms(salesperson,'form_save',jsonb_build_object('company','bakheet','branch','الدورة',
  'id',form_id,'version',0,'data','{"contractType":"cash","buyer":"dummy salesperson draft","notes":"private form notes"}'::jsonb));
 ASSERT EXISTS(SELECT FROM jsonb_array_elements(public.workspace_documents(salesperson,args||'{"size":100}')->'rows') r
  WHERE r->>'record'=form_id::text AND r->>'type'='form' AND NOT (r->'data'?'notes'));
 ASSERT NOT EXISTS(SELECT FROM jsonb_array_elements(public.workspace_documents(boss,args||'{"size":100}')->'rows') r
  WHERE r->>'record'=form_id::text);

 FOR seq IN 1..3 LOOP
  record_id:='page-fixture-'||seq;
  claimed:=public.contract_number(clerk,jsonb_build_object('company','bakheet','branch','الدورة','mode','claim','record',record_id));
  params:=jsonb_build_object('company','bakheet','record',record_id,'version',0,'data',
   jsonb_build_object('companyId','bakheet','recordId',record_id,'numberBranch','الدورة','number',claimed->>'number',
    'buyer','اختبار '||seq,'contractType','cash','contractDate','2026-11-29','notes','full-only dummy data'));
  PERFORM public.contract_archive(clerk,'draft',params);
 END LOOP;

 page:=public.workspace_documents(clerk,args);
 first_row:=page#>'{rows,0}';
 ASSERT jsonb_array_length(page->'rows')=1 AND (page->>'more')::boolean;
 ASSERT first_row->>'record'='page-fixture-3' AND first_row->>'type'='draft';
 ASSERT NOT (first_row->'data'?'notes');
 next_page:=public.workspace_documents(clerk,args||jsonb_build_object('before',first_row->'changed',
  'cursor',first_row->'record','cursorKind',first_row->'type','scope',page->'scope'));
 ASSERT next_page#>>'{rows,0,record}'='page-fixture-2';
 ASSERT public.workspace_documents(clerk,args||'{"mode":"entry","record":"page-fixture-1","kind":"draft"}')#>>
  '{rows,0,data,notes}'='full-only dummy data';
 ASSERT jsonb_array_length(public.workspace_documents(boss,args||'{"mode":"entry","record":"page-fixture-1"}')->'rows')=0;
 ASSERT jsonb_array_length(public.workspace_documents(salesperson,args)->'rows')=0 OR NOT EXISTS(
  SELECT FROM jsonb_array_elements(public.workspace_documents(salesperson,args)->'rows') r WHERE r->>'type'<>'form');

 -- A changed branch grant invalidates an old cursor even with a valid session.
 BEGIN
  UPDATE app.branch_memberships SET active=false WHERE employee_id=clerk AND branch_id=branch;
  ASSERT public.workspace_documents(clerk,args||jsonb_build_object('scope',page->'scope'))->>'scopeChanged'='true';
  ASSERT jsonb_array_length(public.workspace_documents(clerk,args||'{"mode":"entry","record":"page-fixture-1"}')->'rows')=0;
  RAISE SQLSTATE 'P0999';
 EXCEPTION WHEN SQLSTATE 'P0999' THEN NULL;END;

 -- Issue and pin an exact revision. The old list and the single-record RPC
 -- both retain full data, while the screen-level list omits it.
 params:=params||'{"version":1,"config":{"test":true},"finance":{"mode":"cash","total":500,"deposit":100,"depositDate":"2026-11-29","count":0,"payment":0,"interval":1,"earlyCount":0,"earlyPayment":0,"split":false,"rows":[{"kind":"initial","label":"dummy","amount":100,"date":"2026-11-29"}]}}';
 params:=jsonb_set(params,'{data,formSellerId}',to_jsonb((SELECT employee FROM contract_private.handles WHERE username='testdealer')));
 claimed:=public.contract_archive(clerk,'issue',params);
 ASSERT jsonb_array_length(public.workspace_documents(clerk,args||jsonb_build_object('mode','links','records',jsonb_build_array(record_id)))->'rows')=1;
 ASSERT jsonb_array_length(public.workspace_documents(clerk,args||'{"mode":"links","records":["missing"]}')->'rows')=0;
 ASSERT public.workspace_documents(clerk,args||jsonb_build_object('mode','entry','record',record_id,
  'kind','printed','revision',claimed->'revision'))#>>'{rows,0,data,notes}'='full-only dummy data';
 ASSERT NOT EXISTS(SELECT FROM jsonb_array_elements(public.workspace_documents(clerk,args||'{"mode":"archive"}')->'rows') r WHERE r->'data'?'notes');
 ASSERT EXISTS(SELECT FROM jsonb_array_elements(public.contract_archive(clerk,'list','{"company":"bakheet","after":"page-fixture-2"}')) r
  WHERE r->>'record'=record_id AND r->'printed'->>'notes'='full-only dummy data');

 -- New settings are versioned and inherited across the two trading names.
 settings:=jsonb_build_object('company','bakheet','branch',branch,'version',0,
  'rules','{"archive":false,"contracts":false,"books":false,"contract:cash":true,"book:4":true}'::jsonb);
 ASSERT public.branch_document_permissions(boss,'document_permissions_save',settings)->>'version'='1';
 BEGIN PERFORM public.branch_document_permissions(clerk,'document_permissions_save',settings);
  RAISE EXCEPTION 'A clerk changed branch defaults'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.branch_document_permissions(boss,'document_permissions_save',settings);
  RAISE EXCEPTION 'A stale admin update changed branch defaults'; EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
 ASSERT NOT has_function_privilege('authenticated','public.branch_document_permissions(uuid,text,jsonb)','EXECUTE');
 ASSERT NOT has_function_privilege('authenticated','contract_private.can_issue_document(uuid,uuid,uuid,jsonb)','EXECUTE');
 SELECT b.id INTO STRICT other_branch FROM app.branches b JOIN app.companies c ON c.id=b.company_id
 WHERE c.code='imad' AND b.name='الدورة';
 ASSERT public.branch_document_permissions(boss,'document_permissions_get',
  jsonb_build_object('company','imad','branch',other_branch))->'rules'=settings->'rules';
 access:=public.contract_portal(clerk,'session','{}');
 ASSERT access#>>'{companies,0,documentAccess,الدورة,archive}'='false';
 rev:=(claimed->>'revision')::uuid;
 printed_args:=jsonb_build_object('company','bakheet','record',record_id,'revision',rev,'purpose','signed_pdf');
 ASSERT jsonb_array_length(public.workspace_documents(clerk,args||jsonb_build_object('mode','entry','record',record_id,'kind','printed','revision',rev))->'rows')=0;
 ASSERT NOT EXISTS(SELECT FROM jsonb_array_elements(public.contract_archive(clerk,'list','{"company":"bakheet","after":"page-fixture-2"}')) r
  WHERE r->>'record'=record_id AND r->'printed'<>'null'::jsonb);
 BEGIN PERFORM public.contract_archive(clerk,'read',printed_args); RAISE EXCEPTION 'Archive read denied by policy';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.contract_archive(clerk,'download',printed_args); RAISE EXCEPTION 'Signed PDF exposed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',clerk)::text,true);
 SET LOCAL ROLE authenticated;
 ASSERT NOT EXISTS(SELECT FROM app.revisions WHERE id=rev);
 RESET ROLE;
 PERFORM set_config('request.jwt.claims','{}',true);
 ASSERT public.contract_archive(boss,'read',printed_args)->'config'='{"test":true}';

 params:='{"company":"bakheet","branch":"الدورة","mode":"claim","record":"permission-book","document":{"standaloneBook":"3"}}';
 BEGIN PERFORM public.contract_number(clerk,params); RAISE EXCEPTION 'Disabled book took a number';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 claimed:=public.contract_number(clerk,jsonb_set(params,'{document,standaloneBook}','"4"'));
 params:=params||jsonb_build_object('version',0,'data',jsonb_build_object('companyId','bakheet',
  'recordId','permission-book','numberBranch','الدورة','number',claimed->>'number','contractType','installment',
  'standaloneBook','3','contractDate','2026-11-29','buyer','dummy'));
 BEGIN PERFORM public.contract_archive(clerk,'draft',params); RAISE EXCEPTION 'Manual request saved a disabled book';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 ASSERT public.contract_archive(clerk,'draft',jsonb_set(params,'{data,standaloneBook}','"4"'))->>'version'='1';
 BEGIN
  PERFORM public.contract_archive(clerk,'issue',params||'{"version":1,"config":{}}');
  RAISE EXCEPTION 'Manual request issued a disabled book'; EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;

 override_args:=jsonb_build_object('company','bakheet','branch',branch,'employee',clerk,'version',0,
  'rules','{"archive":true,"book:4":false,"book:3":true,"contract:cash":false}'::jsonb);
 PERFORM public.branch_document_permissions(boss,'document_permissions_save',override_args);
 ASSERT public.contract_archive(clerk,'read',printed_args)->'config'='{"test":true}';
 ASSERT public.workspace_documents(clerk,args||jsonb_build_object('mode','entry','record',record_id,'kind','printed','revision',rev))#>>'{rows,0,record}'=record_id;
 BEGIN PERFORM public.contract_number(clerk,'{"company":"bakheet","branch":"الدورة","mode":"claim","record":"permission-cash","document":{"contractType":"cash"}}');
  RAISE EXCEPTION 'Employee cash deny had no effect'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 ASSERT public.contract_archive(clerk,'draft',params||'{"version":1}')->>'version'='2';
 BEGIN PERFORM public.contract_number(clerk,'{"company":"imad","branch":"الدورة","mode":"claim","record":"permission-other-brand","document":{"standaloneBook":"4"}}');
  RAISE EXCEPTION 'Changing the trading name escaped the policy'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 ASSERT EXISTS(SELECT FROM app.audit_events WHERE action='document_permissions_save' AND actor_id=boss AND entity_id=clerk::text);
 -- Reset the rules so the rest of the legacy workflow fixtures remain independent.
 PERFORM public.branch_document_permissions(boss,'document_permissions_save',override_args||'{"rules":{},"version":1}');
 PERFORM public.branch_document_permissions(boss,'document_permissions_save',settings||'{"rules":{},"version":1}');
END $test$;
