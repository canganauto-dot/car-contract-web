-- Disposable fixture. The same agent-facing operation is used by all three registers.
DO $test$
DECLARE clerk uuid; manager uuid; data jsonb; request jsonb; rev uuid; result jsonb; key text; page integer;
 title text; number text; q jsonb; embedded text:='included-ownership-page'; id uuid;
BEGIN
 SELECT employee INTO STRICT clerk FROM contract_private.handles WHERE username='newuser';
 SELECT employee INTO STRICT manager FROM contract_private.handles WHERE username='admin';
 FOREACH page IN ARRAY ARRAY[0,12001,18003,4,-1] LOOP
  title:=CASE page WHEN 0 THEN 'نقل ملكية' WHEN 12001 THEN 'نقل ملكية من زبون لآخر' WHEN 18003 THEN 'نقل ملكية تجار' WHEN 4 THEN 'تخويل قيادة' ELSE NULL END;
  key:=CASE WHEN page=-1 THEN embedded ELSE 'register-test-'||page END;
  number:=public.contract_number(clerk,jsonb_build_object('record',key,'mode','claim','company','bakheet','branch','الدورة'))->>'number';
  data:=jsonb_build_object('number',number,'numberBranch','الدورة','recordId',key,'companyId','bakheet','contractType','cash','buyer','عميل تجريبي','contractDate','2026-11-29',
    'standaloneBook',CASE WHEN page>=0 THEN page::text ELSE '' END,'bookTitle',title);
  IF page=-1 THEN
   data:=data||jsonb_build_object('formSellerId',(SELECT employee FROM contract_private.handles WHERE username='testdealer'));
  END IF;
  request:=jsonb_build_object('record',key,'company','bakheet','version',0,'data',data,'config',CASE WHEN page=-1 THEN '{"issuedOwnershipPages":[{"id":0,"name":"نقل ملكية"}]}' ELSE '{}' END::jsonb,
    'finance','{"mode":"cash","total":100,"deposit":100,"depositDate":"2026-11-29","count":0,"payment":0,"interval":1,"earlyCount":0,"earlyPayment":0,"split":false,"rows":[{"kind":"initial","label":"واصل","amount":100,"date":"2026-11-29"}]}'::jsonb);
  rev:=(public.contract_archive(clerk,'issue',request)->>'revision')::uuid;
  ASSERT (SELECT count(*) FROM contract_private.transfer_prints WHERE revision_id=rev)=CASE WHEN page=4 THEN 0 ELSE 1 END;
 END LOOP;
 result:=public.workspace_documents(clerk,'{"company":"bakheet","mode":"archive","collection":"letters","size":100}');
 ASSERT EXISTS(SELECT FROM jsonb_array_elements(result->'rows') j WHERE j->>'record'='register-test-4');
 ASSERT NOT EXISTS(SELECT FROM jsonb_array_elements(result->'rows') j WHERE j->>'record' IN ('register-test-0','register-test-12001','register-test-18003',embedded));
 result:=public.workspace_tools(clerk,'ownership_list','{"company":"bakheet","includePrinted":true,"search":"عميل تجريبي"}');
 ASSERT (SELECT count(*) FROM jsonb_array_elements(result) j WHERE j->>'record' IN ('register-test-0','register-test-12001','register-test-18003',embedded))=4;
 ASSERT EXISTS(SELECT FROM jsonb_array_elements(result) j WHERE j->>'record'=embedded AND j->>'page_id'='0' AND j->>'paper_only'='true');
 result:=public.workspace_documents(clerk,'{"company":"bakheet","mode":"archive","collection":"contracts","size":100}');
 ASSERT EXISTS(SELECT FROM jsonb_array_elements(result->'rows') j WHERE j->>'record'=embedded);
 q:=jsonb_build_object('company','bakheet','branch','الدورة','record',embedded,'sheet','contract:cash/0','fields','[{"key":"buyer","label":"المشتري","value":"عميل تجريبي"}]'::jsonb);
 id:=(public.document_qr(clerk,'issue',q)->>'id')::uuid;
 result:=public.workspace_tools(clerk,'ownership_list','{"company":"bakheet","includePrinted":true,"search":"عميل تجريبي"}');
 ASSERT (SELECT count(*) FROM jsonb_array_elements(result) j WHERE j->>'record'=embedded)=1;
 ASSERT EXISTS(SELECT FROM jsonb_array_elements(result) j WHERE j->>'id'=id::text AND j->>'sheet_key'='contract:cash/0');
 PERFORM public.workspace_tools(manager,'ownership_remove',jsonb_build_object('company','bakheet','id',id,'revision',1));
 result:=public.workspace_tools(clerk,'ownership_list','{"company":"bakheet","includePrinted":true,"search":"عميل تجريبي"}');
 ASSERT NOT EXISTS(SELECT FROM jsonb_array_elements(result) j WHERE j->>'record'=embedded);
 ASSERT NOT has_table_privilege('authenticated','contract_private.transfer_prints','select');
 -- A printed page from a different branch must not enter this employee's list.
 key:='transfer-foreign';number:=public.contract_number(manager,jsonb_build_object('company','bakheet','branch','النجف','record',key,'mode','claim'))->>'number';
 data:=data||jsonb_build_object('number',number,'numberBranch','النجف','recordId',key);
 PERFORM public.contract_archive(manager,'issue',request||jsonb_build_object('record',key,'data',data));
 ASSERT EXISTS(SELECT FROM jsonb_array_elements(public.workspace_tools(manager,'ownership_list','{"company":"bakheet","includePrinted":true,"branch":"النجف"}')) j WHERE j->>'record'=key);
 ASSERT NOT EXISTS(SELECT FROM jsonb_array_elements(public.workspace_tools(clerk,'ownership_list','{"company":"bakheet","includePrinted":true,"branch":"النجف"}')) j WHERE j->>'record'=key);
 -- Customer transfer with a stamp only on the second sheet, like older issued books.
 DECLARE agent uuid:=gen_random_uuid(); b uuid; group_row jsonb; packet jsonb; file_request jsonb; root_page jsonb; attachment jsonb;
 BEGIN
  SELECT b1.id INTO b FROM app.branches b1 JOIN app.companies co ON co.id=b1.company_id WHERE co.code='bakheet' AND b1.name='الدورة';
  INSERT INTO auth.users(id,email) VALUES(agent,'packet-agent@dummy.invalid');
  PERFORM public.contract_staff_assignment(manager,'create',jsonb_build_object('company','bakheet','target',agent,'username','packet.agent','name','وكيل اختبار','department','agent','role','employee','active',true,'branchRoles',jsonb_build_object(b,'employee')));
  key:='two-page-transfer';number:=public.contract_number(clerk,jsonb_build_object('company','bakheet','branch','الدورة','record',key,'mode','claim'))->>'number';
  q:=jsonb_build_object('company','bakheet','record',key,'branch','الدورة','sheet','book:12001/100000001','ownership',true,
                        'fields','[{"key":"buyer","label":"المشتري","value":"زبون اختبار الصفحتين"}]'::jsonb);
  id:=(public.document_qr(clerk,'issue',q)->>'id')::uuid;
  -- A QR-only transfer accepts a scoped scan before the parent book is finalized.
  file_request:=jsonb_build_object('company','bakheet','id',id,'revision',NULL,'request',gen_random_uuid(),'hash',repeat('a',64),'size',120);
  ASSERT public.workspace_tools(clerk,'ownership_scan_check',file_request)='true';
  BEGIN PERFORM public.workspace_tools(agent,'ownership_scan_check',file_request);RAISE EXCEPTION 'agent upload allowed';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
  BEGIN PERFORM public.workspace_tools(clerk,'ownership_scan_check',file_request||'{"company":"imad"}');RAISE EXCEPTION 'wrong company upload';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
  ASSERT public.workspace_tools(clerk,'ownership_scan_reserve',file_request)->'done'='false';
  ASSERT public.workspace_tools(agent,'ownership_file',file_request) IS NULL;
  PERFORM public.workspace_tools(clerk,'ownership_scan_publish',file_request);
  PERFORM public.workspace_tools(clerk,'ownership_scan_publish',file_request);
  ASSERT (SELECT count(*) FROM contract_private.transfer_scans WHERE unit_id=id)=1;
  ASSERT public.workspace_tools(agent,'ownership_file',file_request)#>>'{}' LIKE '%/transfers/%';
  file_request:=file_request||jsonb_build_object('request',gen_random_uuid(),'hash',repeat('c',64));
  PERFORM public.workspace_tools(clerk,'ownership_scan_publish',file_request);
  ASSERT public.workspace_tools(agent,'ownership_file',file_request)#>>'{}' LIKE '%'||repeat('c',64)||'.pdf';
  ASSERT (SELECT count(*) FROM contract_private.transfer_scans WHERE unit_id=id)=2;
  root_page:='{"id":12001,"name":"نقل ملكية من زبون لآخر","nodes":[{"type":"text","html":"{{externalBuyer}}"}]}';
  attachment:='{"id":100000001,"addedFor":"book:12001","name":"كتاب نقل الملكية","nodes":[{"type":"text","html":"{{vin}}"},{"binding":"documentQR"}]}';
  data:=jsonb_build_object('recordId',key,'companyId','bakheet','numberBranch','الدورة','contractDate','2026-12-01','number',number,'buyer','زبون اختبار الصفحتين','externalBuyer','الزبون القديم',
   'bookTitle','نقل ملكية من زبون لآخر','standaloneBook','12001','vin','TEST-2','internalSecret','NOT-FOR-AGENT',
   'verificationCodes',jsonb_build_object('100000001',jsonb_build_object('id',id,'signature','issued')));
  request:=jsonb_build_object('company','bakheet','record',key,'version',0,'data',data,'config',jsonb_build_object('issuedOwnershipPages',
   jsonb_build_array(root_page-'nodes',attachment-'nodes'),'design',jsonb_build_object('documentLayouts',jsonb_build_object('book:12001',jsonb_build_object('pages',jsonb_build_array(root_page,attachment))))));
  rev:=(public.contract_archive(clerk,'issue',request)->>'revision')::uuid;
  result:=public.workspace_tools(agent,'ownership_list','{"company":"bakheet","includePrinted":true,"search":"اختبار الصفحتين"}');
  ASSERT jsonb_array_length(result)=1;group_row:=result->0;
  ASSERT group_row->>'id'=id::text AND (group_row->>'approved')::boolean AND group_row->'paper_only'='false' AND group_row->'page_ids'='[12001,100000001]';
  q:=jsonb_build_object('id',group_row->'unit_id','company','bakheet','revision',rev);
  packet:=public.workspace_tools(agent,'ownership_open',q);
  ASSERT packet->'signed'='true' AND jsonb_array_length(packet->'pages')=2;
  ASSERT packet#>>'{pages,0,values,externalBuyer}'='الزبون القديم' AND packet#>>'{pages,1,qr}'=id::text AND packet#>>'{pages,0,qr}' IS NULL;
  ASSERT packet::text NOT LIKE '%NOT-FOR-AGENT%' AND NOT(packet?'config');
  ASSERT public.workspace_tools(agent,'ownership_file',q)#>>'{}' LIKE '%/transfers/%';
  file_request:=request||jsonb_build_object('revision',rev,'request',gen_random_uuid(),'hash',repeat('b',64),'size',120,'purpose','signed_pdf');
  PERFORM public.contract_archive(clerk,'reserve_file',file_request);PERFORM public.contract_archive(clerk,'publish_file',file_request);
  ASSERT public.workspace_tools(agent,'ownership_open',q)->'signed'='true';
  ASSERT public.workspace_tools(agent,'ownership_file',q)#>>'{}' NOT LIKE '%/transfers/%';
  BEGIN PERFORM public.workspace_tools(agent,'ownership_file',q||jsonb_build_object('revision',gen_random_uuid()));RAISE EXCEPTION 'stale revision download';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
  BEGIN PERFORM public.workspace_tools(agent,'ownership_open',q||'{"company":"imad"}');RAISE EXCEPTION 'wrong company';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
  SELECT unit_id INTO id FROM contract_private.transfer_units WHERE record='transfer-foreign' LIMIT 1;
  BEGIN PERFORM public.workspace_tools(agent,'ownership_open',q||jsonb_build_object('id',id));RAISE EXCEPTION 'unassigned branch';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
  ASSERT NOT has_table_privilege('authenticated','contract_private.transfer_register','SELECT');
 END;
END $test$;
