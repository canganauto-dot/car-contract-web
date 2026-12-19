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
 ASSERT EXISTS(SELECT FROM jsonb_array_elements(public.workspace_tools(clerk,'ownership_list',
  '{"company":"bakheet","includePrinted":true,"search":"عَمِيلتجـري   بي"}')) j WHERE j->>'record'=embedded);
 ASSERT EXISTS(SELECT FROM jsonb_array_elements(public.workspace_tools(clerk,'ownership_list',
  '{"company":"bakheet","includePrinted":true,"search":"نقلملكيه"}')) j WHERE j->>'record'='register-test-12001');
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
 -- A paper-only standalone book and an attached paper must not share a deletion target.
 SELECT to_jsonb(t) INTO STRICT q FROM contract_private.transfer_register t WHERE t.record='register-test-12001';
 PERFORM public.workspace_tools(clerk,'ownership_remove',q||jsonb_build_object('archiveRevision',q->'revision_id'));
 ASSERT NOT EXISTS(SELECT FROM contract_private.transfer_register WHERE record='register-test-12001');
 -- A different contract has an attachment that has never had a QR.
 embedded:='paper-only-parent';
 number:=public.contract_number(clerk,jsonb_build_object('record',embedded,'mode','claim','company','bakheet','branch','الدورة'))->>'number';
 data:=(request->'data')||jsonb_build_object('number',number,'recordId',embedded);
 PERFORM public.contract_archive(clerk,'issue',request||jsonb_build_object('record',embedded,'data',data,'version',0));
 SELECT to_jsonb(t) INTO STRICT q FROM contract_private.transfer_register t WHERE t.record=embedded;
 ASSERT q->'paper_only'='true';
 PERFORM public.workspace_tools(clerk,'ownership_remove',q||jsonb_build_object('archiveRevision',q->'revision_id'));
 ASSERT NOT EXISTS(SELECT FROM contract_private.transfer_register WHERE record=embedded);
 ASSERT EXISTS(SELECT FROM app.contracts WHERE client_key=embedded AND archive_removed_at IS NULL);
 ASSERT NOT has_table_privilege('authenticated','contract_private.removed_transfer_units','select');
 ASSERT NOT has_table_privilege('authenticated','contract_private.transfer_prints','select');
 -- A printed page from a different branch must not enter this employee's list.
 key:='transfer-foreign';number:=public.contract_number(manager,jsonb_build_object('company','bakheet','branch','النجف','record',key,'mode','claim'))->>'number';
 data:=data||jsonb_build_object('number',number,'numberBranch','النجف','recordId',key);
 BEGIN PERFORM public.contract_archive(manager,'issue',request||jsonb_build_object('record',key,'data',data));
  RAISE EXCEPTION 'Issued with a seller from another branch'; EXCEPTION WHEN SQLSTATE 'P3003' THEN NULL; END;
 BEGIN PERFORM public.contract_archive(manager,'issue',request||jsonb_build_object('record',key,'data',data-'formSellerId'));
  RAISE EXCEPTION 'Manager issued without a salesperson'; EXCEPTION WHEN SQLSTATE 'P3003' THEN NULL; END;
 INSERT INTO app.branch_memberships(company_id,branch_id,employee_id,role)
 SELECT b.company_id,b.id,(data->>'formSellerId')::uuid,'employee' FROM app.branches b JOIN app.companies c ON c.id=b.company_id WHERE c.code='bakheet' AND b.name='النجف';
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
  ASSERT NOT EXISTS(SELECT FROM jsonb_array_elements(public.workspace_tools(agent,'ownership_list','{"company":"bakheet","includePrinted":true}')) item WHERE item->>'record'=key);
  ASSERT NOT EXISTS(SELECT FROM jsonb_array_elements(public.workspace_tools(agent,'ownership_list','{"company":"bakheet"}')) item WHERE item->>'id'=id::text);
  BEGIN PERFORM public.workspace_tools(agent,'ownership_open',file_request);RAISE EXCEPTION 'preview of unconfirmed transfer';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
  ASSERT public.workspace_tools(clerk,'ownership_scan_check',file_request)='true';
  BEGIN PERFORM public.workspace_tools(agent,'ownership_scan_check',file_request);RAISE EXCEPTION 'agent upload allowed';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
  BEGIN PERFORM public.workspace_tools(clerk,'ownership_scan_check',file_request||'{"company":"imad"}');RAISE EXCEPTION 'wrong company upload';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
  ASSERT public.workspace_tools(clerk,'ownership_scan_reserve',file_request)->'done'='false';
  ASSERT public.workspace_tools(agent,'ownership_file',file_request) IS NULL;
  PERFORM public.workspace_tools(clerk,'ownership_scan_publish',file_request);
  PERFORM public.workspace_tools(clerk,'ownership_scan_publish',file_request);
  ASSERT (SELECT count(*) FROM contract_private.transfer_scans WHERE unit_id=id)=1;
  ASSERT EXISTS(SELECT FROM jsonb_array_elements(public.workspace_tools(agent,'ownership_list','{"company":"bakheet","includePrinted":true}')) item WHERE item->>'record'=key);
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
  ASSERT public.workspace_tools(agent,'ownership_open',q||jsonb_build_object('id',id))->>'id'=id::text;
  ASSERT NOT has_table_privilege('authenticated','contract_private.transfer_register','SELECT');
 END;
END $test$;

-- A neighboring variant must use the same printed UUID without exposing the
-- replacement customer's data until that revision is successfully archived.
DO $lifecycle$
DECLARE clerk uuid; chief uuid; outsider uuid; key text:='lifecycle-test-unit'; company text:='bakheet';
 branch text:='الدورة'; label text; stamp jsonb; newstamp jsonb; readq jsonb; req jsonb; data jsonb;
 issuance jsonb; issued jsonb; fixed jsonb; result jsonb; code uuid;
BEGIN
 SELECT employee INTO STRICT clerk FROM contract_private.handles WHERE username='newuser';
 SELECT employee INTO STRICT chief FROM contract_private.handles WHERE username='admin';
 SELECT employee INTO STRICT outsider FROM contract_private.handles WHERE username='poa.manager';
 label:=public.contract_number(clerk,jsonb_build_object('record',key,'company',company,'branch',branch,'mode','claim'))->>'number';
 req:=jsonb_build_object('record',key,'company',company,'branch',branch,'sheet','book:0/0','transferBook','0','vehicleVin','VIN12345','appOnly',true,
  'letter','[]'::jsonb,'fields','[{"key":"buyer","label":"المشتري","value":"الأول"},{"key":"vin","label":"الشاصي","value":"VIN12345"}]'::jsonb);
 req:=req||jsonb_build_object('letter',jsonb_build_array(
  jsonb_build_object('key','number','label','العدد','value',label),
  jsonb_build_object('key','plate','label','اللوحة','value','11 A123'),
  jsonb_build_object('key','cashTransferNote','label','الملاحظة','value','ملاحظة الطباعة'),
  jsonb_build_object('key','organizer','label','المنظّم','value','منظم تجريبي'),
  jsonb_build_object('key','other','label','بيان آخر','value','خاص')));
 stamp:=public.document_qr(clerk,'issue',req); code:=(stamp->>'id')::uuid; readq:=jsonb_build_object('id',code);
 ASSERT stamp->>'appOnly'='true';
 ASSERT public.document_qr(NULL,'verify',readq)='{"locked":true}';
 ASSERT public.document_qr(outsider,'verify_staff',readq) IS NULL;
 ASSERT public.document_qr(clerk,'verify_staff',readq)#>>'{fields,0,value}'='الأول';
 result:=public.document_qr(clerk,'verify_staff',readq);
 ASSERT jsonb_array_length(result->'staffFields')=4 AND result#>>'{staffFields,0,value}'=label;
 ASSERT result#>>'{staffFields,1,value}'='11 A123' AND result#>>'{staffFields,3,value}'='منظم تجريبي';
 UPDATE public.ownership_qr SET app_only=false,hidden_keys=ARRAY['organizer'] WHERE id=code;
 ASSERT NOT public.document_qr(NULL,'verify',readq)?'staffFields';
 ASSERT NOT public.document_qr(outsider,'verify_staff',readq)?'staffFields';
 ASSERT NOT (public.document_qr(clerk,'verify_staff',readq)->'staffFields' @> '[{"key":"organizer"}]');
 UPDATE public.ownership_qr SET approved=false WHERE id=code;
 ASSERT NOT public.document_qr(clerk,'verify_staff',readq)?'staffFields';
 UPDATE public.ownership_qr SET approved=true,app_only=true,hidden_keys='{}' WHERE id=code;
 PERFORM public.workspace_tools(clerk,'ownership_scan_publish',readq||jsonb_build_object('company',company,'request',gen_random_uuid(),'hash',repeat('f',64),'size',120));
 data:=jsonb_build_object('recordId',key,'number',label,'numberBranch',branch,'companyId',company,'contractType','cash','buyer','الأول',
  'vin','VIN12345','standaloneBook','0','bookTitle','نقل ملكية','contractDate','2026-12-06','verificationCodes',jsonb_build_object('0',stamp));
 issuance:=jsonb_build_object('company',company,'record',key,'version',0,'data',data,'config','{}'::jsonb);
 issued:=public.contract_archive(clerk,'issue',issuance);
 ASSERT EXISTS(SELECT FROM contract_private.transfer_register t CROSS JOIN LATERAL contract_private.latest_transfer_scan(t) s WHERE t.record=key);
 req:=jsonb_set(req,'{fields,0,value}','"الثاني"')||'{"sheet":"book:12001/12001","transferBook":"12001"}';
 newstamp:=public.document_qr(clerk,'issue',req);
 ASSERT newstamp->>'id'=code::text AND newstamp?'change','replacement allocated a second UUID';
 ASSERT public.document_qr(clerk,'issue',req)=newstamp,'prepared print retry allocated a different receipt';
 ASSERT public.document_qr(clerk,'verify_staff',readq)#>>'{fields,0,value}'='الأول';
 data:=data||jsonb_build_object('buyer','الثاني','standaloneBook','12001','bookTitle','نقل ملكية من زبون لآخر',
   'verificationCodes',jsonb_build_object('0',stamp,'12001',newstamp));
 BEGIN
  PERFORM public.contract_archive(clerk,'issue',issuance||jsonb_build_object('version',issued->'version','data',data,'baseRevision',gen_random_uuid()));
  RAISE EXCEPTION 'stale correction succeeded';
 EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
 fixed:=public.contract_archive(clerk,'issue',issuance||jsonb_build_object('version',issued->'version','data',data,'baseRevision',issued->'revision'));
 ASSERT fixed->>'revision'<>issued->>'revision';
 ASSERT NOT EXISTS(SELECT FROM contract_private.transfer_register t CROSS JOIN LATERAL contract_private.latest_transfer_scan(t) s WHERE t.record=key),'previous customer signature reused';
 ASSERT fixed->>'revision' IS DISTINCT FROM issued->>'revision' AND fixed?'revision';
 ASSERT public.document_qr(clerk,'verify_staff',readq)#>>'{fields,0,value}'='الثاني','scan did not switch to the issued customer';
 ASSERT public.document_qr(NULL,'verify',readq)='{"locked":true}';
 ASSERT (SELECT count(*)=1 FROM contract_private.transfer_register t WHERE t.record=key);
 ASSERT (SELECT custom_fields->>'buyer'='الأول' FROM app.revisions WHERE id=(issued->>'revision')::uuid);
 readq:=readq||jsonb_build_object('company',company,'revision',(SELECT revision FROM public.ownership_qr WHERE id=code),'archiveRevision',fixed->'revision');
 BEGIN PERFORM public.workspace_tools(outsider,'ownership_remove',readq);RAISE EXCEPTION 'other branch deleted archive';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 -- An attached correction is private; a manager must confirm this exact workspace version.
 result:=public.contract_archive(clerk,'draft',issuance||jsonb_build_object('version',fixed->'version','data',data||'{"notes":"private edit"}'));
 ASSERT public.workspace_tools(chief,'ownership_remove',readq)->>'code'='archive_confirm_draft';
 ASSERT public.workspace_tools(chief,'ownership_remove',readq||jsonb_build_object('closeDraftVersion',(result->>'version')::int-1))->>'code'='archive_stale';
 ASSERT public.workspace_tools(chief,'ownership_remove',readq||jsonb_build_object('closeDraftVersion',result->'version'))?'version';
 ASSERT public.document_qr(clerk,'verify_staff',readq) IS NULL AND public.document_qr(NULL,'verify',readq) IS NULL;
 ASSERT NOT EXISTS(SELECT FROM contract_private.transfer_register t WHERE t.record=key);
 ASSERT EXISTS(SELECT FROM app.contracts WHERE client_key=key AND archive_removed_at IS NOT NULL);
END $lifecycle$;
