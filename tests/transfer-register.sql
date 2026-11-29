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
END $test$;
