DO $$
DECLARE admin uuid:=gen_random_uuid(); worker uuid:=gen_random_uuid(); seller_id uuid:=gen_random_uuid(); branch uuid; x jsonb; n jsonb; cached jsonb; delta jsonb;
BEGIN
 INSERT INTO auth.users(id,email) VALUES(admin,'admin@dummy.invalid'),(worker,'test@dummy.invalid');
 INSERT INTO contract_private.initial_access(singleton,digest,companies,expires_at)
 VALUES(true,encode(sha256(convert_to('fixture','UTF8')),'hex'),ARRAY['bakheet','imad'],now()+interval '1 minute');
 PERFORM public.contract_portal(NULL,'bootstrap',jsonb_build_object('target',admin,'secret','fixture'));
 x:=public.contract_portal(admin,'session','{}'); ASSERT jsonb_array_length(x->'companies')=2;
 SELECT b.id INTO branch FROM app.branches b JOIN app.companies c ON c.id=b.company_id WHERE c.code='bakheet' AND b.name='الدورة';
 PERFORM public.contract_staff_assignment(admin,'create',jsonb_build_object('company','bakheet','target',worker,'username','worker','name','اختبار','role','employee','active',true,'branchRoles',jsonb_build_object(branch,'employee')));
 x:=public.contract_portal(worker,'session','{}'); ASSERT jsonb_array_length(x->'companies')=2;
 ASSERT jsonb_array_length(x->'companies'->0->'branches')=1;
 BEGIN PERFORM public.contract_portal(worker,'members','{"company":"bakheet"}'); RAISE EXCEPTION 'employee read roster'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.contract_portal(worker,'layouts','{"company":"unrelated"}'); RAISE EXCEPTION 'company scope failed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 x:=public.contract_portal(admin,'publish',jsonb_build_object('company','bakheet','expected','0','scope','contract:cash','baseHash',repeat('1',64),'layout','{"pages":[]}'::jsonb));
 ASSERT public.contract_portal(worker,'layouts','{"company":"bakheet"}')->>'revision'=x->>'revision';
 cached:=public.contract_portal(worker,'layouts','{"company":"imad","layoutVersions":{}}');
 ASSERT cached-'versions'=public.contract_portal(worker,'layouts','{"company":"bakheet"}');
 ASSERT cached->'versions'?'contract:cash';
 ASSERT NOT has_function_privilege('service_role','contract_private.published_layouts(uuid,boolean,jsonb)','EXECUTE');
 delta:=public.contract_portal(worker,'layouts',jsonb_build_object('company','bakheet','layoutVersions',cached->'versions'));
 ASSERT delta->'layouts'='{}' AND delta->'versions'=cached->'versions';
 BEGIN
  PERFORM public.contract_portal(worker,'layouts',jsonb_build_object('company','unrelated','layoutVersions',cached->'versions'));
  RAISE EXCEPTION 'cached template scope failed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.contract_portal(worker,'publish','{"company":"bakheet"}'); RAISE EXCEPTION 'employee approved'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.contract_portal(admin,'publish','{"company":"bakheet","expected":"0"}'); RAISE EXCEPTION 'stale approval'; EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
 ASSERT public.document_template_catalog(worker,'imad')='[]'::jsonb;
 BEGIN PERFORM public.document_template_catalog(worker,'unrelated'); RAISE EXCEPTION 'catalog leaked to an unrelated company'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 x:=public.contract_portal(admin,'publish',jsonb_build_object('company','imad','expected',x->>'revision',
  'scope','contract:template-catalog','baseHash',repeat('1',64),'layout','{"pages":[],"retiredTemplates":["contract:cash"]}'::jsonb));
 ASSERT public.document_template_catalog(worker,'imad')='["contract:cash"]'::jsonb;
 delta:=public.contract_portal(worker,'layouts',jsonb_build_object('company','imad','layoutVersions',cached->'versions'));
 ASSERT delta->'layouts'?'contract:template-catalog' AND NOT delta->'layouts'?'contract:cash';
 ASSERT delta#>'{layouts,contract:template-catalog,layout,retiredAt}'?'contract:cash';
 ASSERT (cached->'layouts')||(delta->'layouts')=public.contract_portal(worker,'layouts','{"company":"bakheet"}')->'layouts';
 ASSERT public.document_template_catalog(worker,'bakheet')=public.document_template_catalog(worker,'imad');
 ASSERT NOT has_function_privilege('authenticated','public.document_template_catalog(uuid,text)','EXECUTE');
 ASSERT has_function_privilege('service_role','public.document_template_catalog(uuid,text)','EXECUTE');
 n:=public.contract_number(worker,'{"company":"bakheet","branch":"الدورة","record":"fixture-1","mode":"claim","prefix":"Q"}');
 ASSERT n->>'number'='Q-1';
 BEGIN PERFORM public.contract_number(worker,'{"company":"bakheet","branch":"النجف","record":"fixture-2","mode":"claim"}');
  RAISE EXCEPTION 'cross branch'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 ASSERT NOT has_function_privilege('authenticated','public.contract_portal(uuid,text,jsonb)','EXECUTE');
 ASSERT NOT has_function_privilege('anon','public.contract_number(uuid,jsonb)','EXECUTE');
 DECLARE req uuid; new_staff uuid:=gen_random_uuid();
 BEGIN
 PERFORM public.contract_review(NULL,'request_access','{"company":"bakheet","username":"newuser","name":"اختبار"}');
 req:=(public.contract_review(admin,'pending','{"company":"bakheet"}')->0->>'id')::uuid; ASSERT req IS NOT NULL;
 BEGIN PERFORM public.contract_review(worker,'pending','{"company":"bakheet"}');RAISE EXCEPTION 'employee read approvals';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 INSERT INTO auth.users(id,email) VALUES(new_staff,'new@dummy.invalid');
 PERFORM public.contract_staff_assignment(admin,'create',jsonb_build_object('company','bakheet','name','اختبار','requestId',req,'role','employee','active',true,'target',new_staff,'branchRoles',jsonb_build_object(branch,'employee')));
 ASSERT public.contract_portal(new_staff,'session','{}')->>'username'='newuser';
 PERFORM public.contract_review(worker,'propose',jsonb_build_object('company','bakheet','expected',x->>'revision','scope','contract:cash','baseHash',repeat('1',64),'layout','{"pages":[]}'::jsonb));
 req:=(public.contract_review(admin,'pending','{"company":"bakheet"}')->0->>'id')::uuid;
 PERFORM public.contract_review(admin,'approve_design',jsonb_build_object('company','bakheet','requestId',req));
 ASSERT public.contract_review(admin,'pending','{"company":"bakheet"}')='[]';
 END;
 DECLARE p jsonb:='{"company":"bakheet","record":"fixture-1","version":0,"data":{"recordId":"fixture-1","number":"Q-1","companyId":"bakheet","numberBranch":"الدورة","buyer":"زبون تجربة","contractType":"cash","contractDate":"2026-11-22"},"config":{"test":true},"finance":{"mode":"cash","total":500,"deposit":100,"depositDate":"2026-11-22","count":0,"payment":0,"interval":1,"earlyCount":0,"earlyPayment":0,"split":false,"rows":[{"kind":"initial","label":"واصل","amount":100,"date":"2026-11-22"}]}}'; rev uuid;
 BEGIN
 INSERT INTO auth.users(id,email) VALUES(seller_id,'seller-test@dummy.invalid');
 PERFORM public.contract_staff_assignment(admin,'create',jsonb_build_object('company','bakheet','target',seller_id,'username','testdealer','name','بائع تجريبي','department','sales','role','employee','active',true,'branchRoles',jsonb_build_object(branch,'employee')));
 BEGIN PERFORM public.contract_archive(admin,'issue',p); RAISE EXCEPTION 'administrator issued without a seller'; EXCEPTION WHEN SQLSTATE 'P3003' THEN NULL; END;
 BEGIN PERFORM public.contract_archive(worker,'issue',p); RAISE EXCEPTION 'issued without salesperson'; EXCEPTION WHEN SQLSTATE 'P3003' THEN NULL; END;
 p:=jsonb_set(p,'{data,formSellerId}',to_jsonb(seller_id));
 x:=public.contract_archive(worker,'draft',p); ASSERT x->>'version'='1';
 ASSERT jsonb_array_length(public.contract_archive(worker,'list',p))=1;
 BEGIN PERFORM public.contract_archive(worker,'issue',p); RAISE EXCEPTION 'stale issue'; EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
 p:=p||'{"version":1}'; x:=public.contract_archive(worker,'issue',p); rev:=(x->>'revision')::uuid; ASSERT rev IS NOT NULL;
 ASSERT public.contract_archive(worker,'issue',p)->>'revision'=rev::text;
 ASSERT public.contract_archive(worker,'read',p||jsonb_build_object('revision',rev))->'config'=p->'config';
 PERFORM public.contract_number(admin,'{"company":"bakheet","branch":"النجف","record":"fixture-2","mode":"claim"}');
 BEGIN PERFORM public.contract_archive(worker,'read',p||jsonb_build_object('record','fixture-2','revision',rev,'includeTimeline',true)); RAISE EXCEPTION 'cross branch archive'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 p:=p||jsonb_build_object('request',gen_random_uuid(),'revision',rev,'hash',repeat('a',64),'size',100,'purpose','signed_pdf');
 ASSERT public.contract_archive(worker,'read',p)->'signed'='false';
 x:=public.contract_archive(worker,'reserve_file',p); ASSERT x->>'path' IS NOT NULL;
 PERFORM public.contract_archive(worker,'publish_file',p); ASSERT public.contract_archive(worker,'download',p)#>>'{}'=x->>'path';
 ASSERT public.contract_archive(worker,'read',p)->'signed'='true';
 ASSERT public.contract_archive(worker,'read',p)->'timeline' IS NULL;
 x:=public.contract_archive(worker,'read',p||'{"includeTimeline":true}');
 ASSERT jsonb_array_length(x->'timeline')=2;
 ASSERT (SELECT count(*) FROM jsonb_array_elements(x->'timeline') e WHERE e->>'kind' IN ('issued','signed') AND e->>'at' IS NOT NULL AND nullif(e->>'actor','') IS NOT NULL)=2;
 BEGIN
  PERFORM public.contract_archive(worker,'read',p||'{"includeTimeline":true,"company":"imad"}');
  RAISE EXCEPTION 'cross company timeline';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 DECLARE qr jsonb; kinds text[];
 BEGIN
  qr:=public.document_qr(admin,'issue','{"company":"bakheet","branch":"الدورة","record":"fixture-1","sheet":"book:0/0",
   "fields":[{"key":"buyer","label":"المشتري","value":"مثال"},{"key":"vin","label":"الشاصي","value":"DEMO1234"}]}');
  PERFORM public.document_qr(admin,'change',qr||'{"company":"bakheet","approved":false}');
  SELECT array_agg(e->>'kind') INTO kinds FROM jsonb_array_elements(
   public.contract_archive(admin,'read',p||'{"includeTimeline":true}')->'timeline') e;
  ASSERT kinds @> ARRAY['qr_issued','qr_revoked'];
  RAISE SQLSTATE 'P0004';
 EXCEPTION WHEN SQLSTATE 'P0004' THEN NULL; END;
 n:=public.contract_number(worker,'{"company":"bakheet","branch":"الدورة","record":"letter-zero","mode":"claim","prefix":"Q"}');
 p:=jsonb_build_object('company','bakheet','record','letter-zero','version',0,'config','{}'::jsonb,'data',jsonb_build_object('recordId','letter-zero','number',n->>'number','numberBranch','الدورة','companyId','bakheet','standaloneBook','0','contractDate','2026-11-22'));
 x:=public.contract_archive(worker,'issue',p);
 ASSERT EXISTS(SELECT 1 FROM app.contracts WHERE client_key='letter-zero' AND kind='letter' AND letter_key='0');
 DECLARE staff jsonb; change jsonb; deleted jsonb; doc uuid;
 BEGIN
  SELECT value INTO staff FROM jsonb_array_elements(public.contract_portal(admin,'members','{"company":"bakheet"}')) WHERE value->>'id'=worker::text;
  change:=jsonb_build_object('company','bakheet','target',worker,'username','worker.renamed','name','موظف عقود','role','employee','active',true,'version',staff->'version','canTransfer',false,'branchRoles',jsonb_build_object(branch,'employee'));
  BEGIN PERFORM public.contract_staff_assignment(worker,'update',change);RAISE EXCEPTION 'self assignment';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
  PERFORM public.contract_staff_assignment(admin,'update',change);
  ASSERT public.contract_portal(worker,'session','{}')->>'name'='موظف عقود';
  ASSERT public.contract_portal(NULL,'identity','{"username":"worker"}') IS NULL;
  ASSERT public.contract_portal(NULL,'identity','{"username":"worker.renamed"}') IS NOT NULL;
  DECLARE me jsonb;
  BEGIN
   SELECT j INTO me FROM jsonb_array_elements(public.contract_portal(admin,'members','{"company":"bakheet"}')) j WHERE j->>'id'=admin::text;
   PERFORM set_config('contract.actor_id','',true);
   SET LOCAL ROLE service_role;
   PERFORM public.contract_staff_assignment(admin,'rename_self',jsonb_build_object('target',admin,'company','bakheet','name','مدير النظام','username','admin','version',me->'version','role','employee','active',false));
   ASSERT current_setting('contract.actor_id')=admin::text;
   RESET ROLE;
   ASSERT public.contract_portal(admin,'session','{}')#>>'{companies,0,role}'='administrator';
   ASSERT public.contract_portal(admin,'session','{}')->>'name'='مدير النظام';
  END;
  ASSERT EXISTS(SELECT FROM jsonb_array_elements(public.contract_portal(worker,'session','{}')->'companies') j WHERE j->>'id'='bakheet' AND (j->>'canTransfer')::boolean);
  n:=public.contract_number(worker,'{"company":"bakheet","branch":"الدورة","record":"letter-after-legacy-setting","mode":"claim","prefix":"Q"}');
  p:=p||jsonb_build_object('record','letter-after-legacy-setting','data',(p->'data')||jsonb_build_object('recordId','letter-after-legacy-setting','number',n->>'number'));
  PERFORM public.contract_archive(worker,'issue',p);
  ASSERT public.document_qr(worker,'issue',jsonb_build_object('company','bakheet','branch','الدورة','record','letter-after-legacy-setting','sheet','book:0/0','fields','[]'::jsonb))->>'id' IS NOT NULL;
  SELECT id INTO doc FROM app.contracts WHERE client_key='fixture-1';
  -- A different contracts employee can correct an issued letter but cannot read
  -- someone else's draft or open the diagnostics register.
  DECLARE label text; source jsonb; issue jsonb; amended jsonb; diag jsonb;
  BEGIN
   label:=public.contract_number(admin,'{"company":"bakheet","branch":"الدورة","record":"rewrite-test","mode":"claim"}')->>'number';
   source:=jsonb_build_object('company','bakheet','record','rewrite-test','version',0,'config','{}'::jsonb,
     'data',jsonb_build_object('recordId','rewrite-test','number',label,'numberBranch','الدورة','companyId','bakheet','standaloneBook','4','contractDate','2026-12-01','buyer','أ'));
   issue:=public.contract_archive(admin,'issue',source);
   source:=jsonb_set(source,'{data,buyer}','"ب"')||jsonb_build_object('version',issue->'version');
   amended:=public.contract_archive(worker,'draft',source);
   BEGIN PERFORM public.contract_archive(admin,'draft',source); RAISE EXCEPTION 'overwrote another employee draft'; EXCEPTION WHEN SQLSTATE 'P4032' THEN NULL; END;
   source:=source||jsonb_build_object('version',amended->'version');
   amended:=public.contract_archive(worker,'issue',source);
   ASSERT amended->>'revision'<>issue->>'revision';
   ASSERT public.contract_archive(worker,'read',source||jsonb_build_object('revision',amended->'revision'))#>>'{history,0,data,buyer}'='أ';
   ASSERT EXISTS(SELECT FROM jsonb_array_elements(public.contract_archive(worker,'read',
    source||jsonb_build_object('revision',amended->'revision','includeTimeline',true))->'timeline') e
    WHERE e->>'kind'='revised');
   diag:=jsonb_build_object('company','bakheet','branch',branch,'events',jsonb_build_array(jsonb_build_object('minute',floor(extract(epoch from now())/60),'stage','startup','category','network')));
   PERFORM public.workspace_diagnostics(worker,'diagnostic_report',diag);
   PERFORM public.workspace_diagnostics(worker,'diagnostic_report',diag);
   ASSERT jsonb_array_length(public.workspace_diagnostics(admin,'diagnostic_list',diag))=1;
   BEGIN PERFORM public.workspace_diagnostics(worker,'diagnostic_list',diag);RAISE EXCEPTION 'staff read diagnostics';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
   ASSERT NOT has_function_privilege('authenticated','public.workspace_diagnostics(uuid,text,jsonb)','EXECUTE');
   UPDATE app.branch_memberships SET role='branch_manager' WHERE branch_id=branch AND employee_id=worker;
   ASSERT jsonb_array_length(public.workspace_diagnostics(worker,'diagnostic_list',diag))=1;
   DECLARE other uuid;
   BEGIN
    SELECT b.id INTO STRICT other FROM app.branches b JOIN app.companies c ON c.id=b.company_id WHERE c.code='bakheet' AND b.name='النجف';
    PERFORM public.workspace_diagnostics(admin,'diagnostic_report',diag||jsonb_build_object('branch',other));
    ASSERT jsonb_array_length(public.workspace_diagnostics(worker,'diagnostic_list',diag))=1;
    ASSERT jsonb_array_length(public.workspace_diagnostics(admin,'diagnostic_list',diag))=2;
   END;
   UPDATE app.branch_memberships SET role='employee' WHERE branch_id=branch AND employee_id=worker;
  END;
  deleted:=jsonb_build_object('company','bakheet','record','fixture-1','version',2,'revision',rev,'purpose','signed_pdf');
  BEGIN PERFORM public.contract_archive(seller_id,'remove_issued',deleted);RAISE EXCEPTION 'sales employee removed archived document';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
  ASSERT public.contract_archive(admin,'remove_issued',deleted||'{"version":0}')->>'code'='archive_stale';
  ASSERT current_setting('response.status')='409';
  ASSERT public.contract_archive(admin,'remove_issued',deleted||jsonb_build_object('revision',gen_random_uuid()))->>'code'='archive_stale';
  UPDATE contract_private.workspace_records SET draft=p->'data',draft_owner=worker WHERE client_key='fixture-1';
  ASSERT public.contract_archive(admin,'remove_issued',deleted||'{"discardOwnDraft":true}')='{"code":"archive_confirm_draft","version":2}';
  ASSERT public.contract_archive(admin,'remove_issued',deleted||'{"closeDraftVersion":1}')->>'code'='archive_stale';
  ASSERT public.contract_archive(worker,'remove_issued',deleted)->>'code'='archive_open_draft';
  BEGIN PERFORM public.workspace_tools(admin,'archive_edit_check',deleted);RAISE EXCEPTION 'editor missed colleague draft';
  EXCEPTION WHEN SQLSTATE 'P4032' THEN NULL; END;
  ASSERT public.workspace_tools(worker,'archive_edit_check',deleted)='true'::jsonb;
  BEGIN PERFORM public.workspace_tools(seller_id,'archive_edit_check',deleted);RAISE EXCEPTION 'sales allowed to edit archive';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  ASSERT EXISTS(SELECT FROM contract_private.workspace_records WHERE client_key='fixture-1' AND draft IS NOT NULL);
  ASSERT NOT EXISTS(SELECT FROM app.audit_events WHERE action='remove_issued' AND entity_id=doc::text);
  UPDATE contract_private.workspace_records SET version=3 WHERE client_key='fixture-1';
  ASSERT public.contract_archive(admin,'remove_issued',deleted||'{"closeDraftVersion":2}')->>'code'='archive_stale';
  deleted:=deleted||'{"version":3}';
  PERFORM set_config('response.status','200',true);
  PERFORM set_config('contract.actor_id','',true);
  SET LOCAL ROLE service_role;
  ASSERT public.contract_archive(admin,'remove_issued',deleted||'{"closeDraftVersion":3}')->>'version'='4';
  RESET ROLE;
  ASSERT NOT EXISTS(SELECT FROM jsonb_array_elements(public.contract_archive(admin,'list',deleted)) j WHERE j->>'record'='fixture-1');
  BEGIN PERFORM public.contract_archive(worker,'download',deleted);RAISE EXCEPTION 'removed signed file visible';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
  ASSERT EXISTS(SELECT FROM app.revisions WHERE id=rev);
  ASSERT EXISTS(SELECT FROM app.audit_events WHERE action='remove_issued' AND entity_id=doc::text AND actor_id=admin
    AND detail->>'closedDraftOwner'=worker::text AND detail->>'closedDraftVersion'='3');
  ASSERT EXISTS(SELECT FROM contract_private.workspace_records WHERE client_key='fixture-1' AND draft IS NULL
    AND deleted_draft=p->'data' AND deleted_by=admin);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',worker)::text,true);
  SET LOCAL ROLE authenticated;
  ASSERT NOT EXISTS(SELECT FROM app.revisions WHERE id=rev);
  ASSERT NOT EXISTS(SELECT FROM app.documents WHERE revision_id=rev);
  RESET ROLE;
  PERFORM public.form_devices(worker,'subscribe',jsonb_build_object('endpoint','https://fcm.googleapis.com/test-dummy','auth',repeat('A',22),'p256dh',repeat('A',87)));
  BEGIN PERFORM public.contract_test_device(admin,'https://fcm.googleapis.com/test-dummy');RAISE EXCEPTION 'test sent to another account';EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
  ASSERT public.contract_test_device(worker,'https://fcm.googleapis.com/test-dummy')->>'endpoint'='https://fcm.googleapis.com/test-dummy';
  BEGIN PERFORM public.contract_test_device(worker,'https://fcm.googleapis.com/test-dummy');RAISE EXCEPTION 'missing test rate limit';EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
 END;
 -- Scheduled rotation changes no credentials and blocks prior sessions permanently after completion.
 DECLARE sid uuid:=gen_random_uuid(); fresh_sid uuid:=gen_random_uuid(); state jsonb; deadline timestamptz;
 BEGIN
  INSERT INTO auth.sessions(id,user_id,created_at) VALUES(sid,worker,now()-interval '1 day');
  BEGIN PERFORM public.schedule_staff_passwords(worker,'bakheet',ARRAY[admin]); RAISE EXCEPTION 'employee scheduled a change'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.schedule_staff_passwords(admin,'bakheet',ARRAY[worker,gen_random_uuid()]); RAISE EXCEPTION 'unknown target accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  ASSERT NOT EXISTS(SELECT FROM contract_private.staff_password_deadlines WHERE employee=worker);
  state:=public.schedule_staff_passwords(admin,'bakheet',ARRAY[worker,worker]); deadline:=(state->>'dueAt')::timestamptz;
  ASSERT state->>'count'='1' AND deadline AT TIME ZONE 'Asia/Baghdad' = (now() AT TIME ZONE 'Asia/Baghdad')::date+1;
  PERFORM public.schedule_staff_passwords(admin,'bakheet',ARRAY[worker]);
  ASSERT (SELECT count(*) FROM app.audit_events WHERE action='schedule_password_change' AND entity_id=worker::text)=1;
  ASSERT public.staff_password_state(worker,sid)->>'status'='ok';
  UPDATE contract_private.staff_password_deadlines SET due_at=now()-interval '1 hour' WHERE employee=worker;
  ASSERT public.staff_password_state(admin,NULL)->>'status'='ok';
  ASSERT public.staff_password_state(worker,sid)->>'status'='required';
  ASSERT NOT contract_private.password_session_ok(worker,sid);
  state:=public.staff_password_state(worker,sid,true);
  ASSERT state->>'receipt' IS NOT NULL;
  BEGIN PERFORM public.staff_password_state(worker,sid,true); RAISE EXCEPTION 'duplicate change'; EXCEPTION WHEN lock_not_available THEN NULL; END;
  UPDATE auth.users SET raw_app_meta_data=jsonb_build_object('staff_password_receipt',state->>'receipt') WHERE id=worker;
  ASSERT public.staff_password_state(worker,sid)->>'status'='signed_out';
  INSERT INTO auth.sessions(id,user_id,created_at) VALUES(fresh_sid,worker,clock_timestamp()+interval '1 second');
  ASSERT public.staff_password_state(worker,fresh_sid)->>'status'='ok';
  ASSERT public.staff_password_state(worker,NULL)->>'status'='signed_out';
  ASSERT NOT has_function_privilege('authenticated','public.schedule_staff_passwords(uuid,text,uuid[])','EXECUTE');
  ASSERT NOT has_function_privilege('anon','public.staff_password_state(uuid,uuid,boolean)','EXECUTE');
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',worker,'session_id',sid)::text,true);
  SET LOCAL ROLE authenticated;
  ASSERT NOT EXISTS(SELECT FROM app.employees WHERE id=worker);
  RESET ROLE;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',worker,'session_id',fresh_sid)::text,true);
  SET LOCAL ROLE authenticated;
  ASSERT EXISTS(SELECT FROM app.employees WHERE id=worker);
  RESET ROLE;
 END;
 UPDATE app.company_memberships SET active=false WHERE employee_id=worker;
 BEGIN PERFORM public.contract_archive(worker,'list',p); RAISE EXCEPTION 'inactive archive'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.contract_archive(worker,'download',p||jsonb_build_object('record','fixture-1','revision',rev,'purpose','signed_pdf')); RAISE EXCEPTION 'inactive download'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 ASSERT NOT has_function_privilege('authenticated','public.contract_archive(uuid,text,jsonb)','EXECUTE');
 END;
END $$;
