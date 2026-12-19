-- Run after hosted-roles, sales-workflow and ownership-workspace, on dummy data.
DO $test$
DECLARE employee uuid; admin_id uuid; denied uuid; r jsonb; m jsonb; output jsonb; qr jsonb; revision uuid;
 original jsonb; a text; z text; k text; other_branch text; issued_key text;
BEGIN
 SELECT h.employee INTO STRICT employee FROM contract_private.handles h WHERE username='newuser';
 SELECT h.employee INTO STRICT admin_id FROM contract_private.handles h WHERE username='admin';
 FOREACH a IN ARRAY ARRAY['bakheet','imad'] LOOP
  z:=CASE WHEN a='bakheet' THEN 'imad' ELSE 'bakheet' END;
  FOREACH k IN ARRAY ARRAY['0','4','12002'] LOOP
   issued_key:='print-test-'||a||'-'||k;
   r:=public.contract_number(employee,jsonb_build_object('company',a,'branch','الدورة','record',issued_key,'mode','claim'));
   m:=jsonb_build_object('company',a,'destination',z,'changeId',gen_random_uuid(),'record',issued_key,'version',0,'data',
    jsonb_build_object('recordId',issued_key,'number',r->>'number','numberBranch','الدورة','companyId',a,'standaloneBook',k,'contractType','cash','contractDate','2026-11-29',
     'buyer','تجربة الطباعة','verificationCodes',jsonb_build_object('0','old')));
   -- An unsaved new letter is just a reservation; switching it does not require an existing draft.
   r:=public.sales_forms(employee,'move_contract',m);
   ASSERT r->>'record'=issued_key AND r->>'company'=z AND NOT (r->>'copied')::boolean;
   ASSERT public.sales_forms(employee,'move_contract',m)=r;
   SELECT draft INTO STRICT original FROM contract_private.workspace_records WHERE client_key=issued_key;
   ASSERT original->>'companyId'=z AND original->'verificationCodes'='{}';
   ASSERT public.contract_number(employee,jsonb_build_object('company',z,'branch','الدورة','record',issued_key,'mode','verify','label',r->>'number'))->>'number'=r->>'number';
   qr:=public.document_qr(employee,'issue',jsonb_build_object('company',z,'branch','الدورة','record',issued_key,'sheet','book:'||k||'/'||k,
    'fields',jsonb_build_array(jsonb_build_object('key','buyer','label','المشتري','value','تجربة'))));
   ASSERT qr->>'id' IS NOT NULL;
   output:=jsonb_build_object('company',z,'record',issued_key,'version',r->'version','data',original,'config','{"test":true}'::jsonb);
   output:=output||jsonb_build_object('printRequest',gen_random_uuid());
   revision:=(public.contract_archive(employee,'issue',output)->>'revision')::uuid;
   ASSERT revision IS NOT NULL;
   ASSERT (public.contract_archive(employee,'issue',output)->>'revision')::uuid=revision;
   ASSERT (public.contract_archive(employee,'issue',output-'printRequest')->>'revision')::uuid=revision;
   ASSERT EXISTS(SELECT FROM contract_private.print_confirmations pc WHERE pc.request_id=(output->>'printRequest')::uuid
     AND pc.record=issued_key AND pc.actor=employee AND (pc.result->>'revision')::uuid=revision);
   BEGIN
     PERFORM public.contract_archive(employee,'issue',jsonb_set(output,'{data,buyer}','"مشتري آخر"'));
     RAISE EXCEPTION 'receipt accepted changed book';
   EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
   m:=m||jsonb_build_object('company',z,'destination',a,'changeId',gen_random_uuid(),'data',original);
   r:=public.sales_forms(employee,'move_contract',m);
   ASSERT (r->>'copied')::boolean AND r->>'record'<>issued_key AND r->>'number'<>original->>'number';
   ASSERT public.sales_forms(employee,'move_contract',m)=r;
   ASSERT (SELECT current_revision_id=revision FROM app.contracts WHERE client_key=issued_key);
   ASSERT (SELECT contract_private.revision_data(rv)=original FROM app.revisions rv WHERE id=revision);
   ASSERT (SELECT draft_owner=employee AND draft->>'companyId'=a FROM contract_private.workspace_records WHERE client_key=r->>'record');
  END LOOP;
 END LOOP;
 -- A colleague's private draft, a foreign branch, and restricted departments stay protected.
 m:=jsonb_set(m,'{record}',r->'record')||jsonb_build_object('company',a,'destination',z,'data',
  (SELECT draft FROM contract_private.workspace_records WHERE client_key=r->>'record'));
 BEGIN PERFORM public.sales_forms(admin_id,'move_contract',m); RAISE EXCEPTION 'moved another employee draft'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 FOR denied IN SELECT h.employee FROM contract_private.handles h WHERE username IN ('sales','finance','ownership.agent') LOOP
  BEGIN PERFORM public.sales_forms(denied,'move_contract',m); RAISE EXCEPTION 'department moved document'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 END LOOP;
 SELECT b.name INTO STRICT other_branch FROM app.branches b JOIN app.companies c ON c.id=b.company_id WHERE c.code=a AND b.name<>'الدورة' LIMIT 1;
 BEGIN PERFORM public.sales_forms(employee,'move_contract',jsonb_set(m,'{data,numberBranch}',to_jsonb(other_branch))); RAISE EXCEPTION 'foreign branch accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.sales_forms(employee,'move_contract',m||'{"destination":"unrelated"}'); RAISE EXCEPTION 'foreign company accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.sales_forms(employee,'move_contract',m||jsonb_build_object('version',1000,'data',(m->'data')||'{"buyer":"stale update"}'));
  RAISE EXCEPTION 'stale move accepted'; EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
 ASSERT (SELECT code=a FROM contract_private.reservations rr JOIN app.companies c ON c.id=rr.company_id WHERE rr.client_key=m->>'record');
 ASSERT (SELECT count(*)=12 FROM app.audit_events WHERE action='switch_document_company' AND actor_id=employee AND detail->>'originalRecord' LIKE 'print-test-%');
 -- Selecting a letterhead after 'without company' can keep the same underlying brand.
 m:=jsonb_build_object('company','bakheet','destination','bakheet','changeId',gen_random_uuid(),'record',issued_key,'version',0,'data',original||'{"bookNoCompany":true}');
 r:=public.sales_forms(employee,'move_contract',m);
 ASSERT (r->>'copied')::boolean AND r->>'company'='bakheet' AND public.sales_forms(employee,'move_contract',m)=r;
 ASSERT (SELECT draft->>'bookNoCompany'='true' FROM contract_private.workspace_records WHERE client_key=r->>'record');
 -- An omitted first reservation (e.g. a transient network failure) is recovered in the chosen branch.
 m:=jsonb_build_object('company',a,'destination',z,'changeId',gen_random_uuid(),'record','unnumbered-letter','version',0,'data',
  jsonb_build_object('companyId',a,'recordId','unnumbered-letter','numberBranch','الدورة','standaloneBook','4'));
 r:=public.sales_forms(admin_id,'move_contract',m);
 ASSERT r->>'record'='unnumbered-letter' AND r->>'number' IS NOT NULL AND public.sales_forms(admin_id,'move_contract',m)=r;
 UPDATE app.employees SET active=false WHERE id=employee;
 BEGIN PERFORM public.sales_forms(employee,'move_contract',m);RAISE EXCEPTION 'inactive employee moved letter';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 UPDATE app.employees SET active=true WHERE id=employee;
 ASSERT NOT has_function_privilege('authenticated','public.sales_forms(uuid,text,jsonb)','EXECUTE');
END
$test$;
