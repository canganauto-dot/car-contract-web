-- A real issued UUID from the old two-field format survives later design approvals.
DO $test$
DECLARE
 staff uuid; company uuid; template uuid; code uuid; number text; payload jsonb; form jsonb; doc jsonb;
 pg jsonb:='{"id":19991,"name":"نقل ملكية تجار","sheetCode":"test-dealer","nodes":[{"binding":"documentQR","qrFields":["buyer","vin"]}]}';
 answer jsonb; keys jsonb; before jsonb; other_code uuid;
BEGIN
 SELECT employee INTO STRICT staff FROM contract_private.handles WHERE username='admin';
 SELECT c.id INTO STRICT company FROM app.companies c WHERE c.code='bakheet';
 INSERT INTO app.templates(company_id,template_key,name,kind) VALUES(company,'book:19991','اختبار تجار','letter') RETURNING id INTO template;
 INSERT INTO app.template_versions(company_id,template_id,version,layout,field_schema,renderer_version,content_sha256,created_by,created_at)
 VALUES(company,template,1,jsonb_build_object('pages',jsonb_build_array(pg)),'{}','fixture',repeat('0',64),staff,now()-interval '2 hours');
 payload:='{"company":"bakheet","branch":"الدورة","record":"dealer-verify-fixture","sheet":"book:19991/19991","ownership":true,
 "fields":[{"key":"buyer","label":"المشتري","value":""},{"key":"vin","label":"الشاصي","value":"VINTEST"}],
 "letter":[{"key":"date","label":"التاريخ","value":"30/11/2026"},{"key":"organizer","label":"المنظّم","value":"كاتب تجريبي"},{"key":"plate","label":"اللوحة","value":"PRIVATE"}]}';
 code:=(public.document_qr(staff,'issue',payload)->>'id')::uuid;
 number:=public.contract_number(staff,payload||'{"mode":"claim"}')->>'number';
 form:=jsonb_build_object('recordId',payload->>'record','companyId','bakheet','numberBranch','الدورة','number',number,
    'buyer','','vin','VINTEST','externalBuyer','تاجر تجريبي','standaloneBook','19991','contractType','cash','contractDate',current_date,
    'verificationCodes',jsonb_build_object('19991',jsonb_build_object('id',code,'signature','fixture')));
 doc:=payload||jsonb_build_object('data',form,'version',0,'config','{}'::jsonb,'finance',
    '{"mode":"cash","total":0,"deposit":0,"count":0,"payment":0,"interval":1,"earlyCount":0,"earlyPayment":0,"split":false,"rows":[]}'::jsonb);
 answer:=public.contract_archive(staff,'draft',doc);
 PERFORM public.contract_archive(staff,'issue',doc||jsonb_build_object('version',answer->'version'));
 SELECT details INTO before FROM public.ownership_qr WHERE id=code;
 pg:=jsonb_set(pg,'{nodes,0,qrFields}','["buyer","vin","date","organizer","externalBuyer"]');
 INSERT INTO app.template_versions(company_id,template_id,version,layout,field_schema,renderer_version,content_sha256,created_by,created_at)
 VALUES(company,template,2,jsonb_build_object('pages',jsonb_build_array(pg)),'{}','fixture',repeat('1',64),staff,now()+interval '1 hour');
 answer:=public.document_qr(null,'verify',jsonb_build_object('id',code));
 keys:=jsonb_path_query_array(answer,'$.fields[*].key');
 ASSERT keys='["externalBuyer","buyer","vin","date","organizer"]',keys::text;
 ASSERT answer#>>'{fields,0,label}'='التاجر' AND answer#>>'{fields,0,value}'='تاجر تجريبي' AND answer#>>'{fields,1,value}'='';
 ASSERT answer#>>'{fields,3,value}'='30/11/2026' AND answer::text NOT LIKE '%PRIVATE%';
 ASSERT (SELECT details=before FROM public.ownership_qr WHERE id=code);
 ASSERT public.document_qr(staff,'issue',payload)->>'id'=code::text;
 other_code:=(public.document_qr(staff,'issue',jsonb_set(payload,'{fields,1,value}','"OTHER-VIN"'))->>'id')::uuid;
 answer:=public.document_qr(null,'verify',jsonb_build_object('id',other_code));
 ASSERT other_code<>code AND answer#>>'{fields,0,value}'='', 'Never copy a dealer from a different printed UUID';
 PERFORM public.document_qr(staff,'visibility',jsonb_build_object('id',code,'revision',1,'hidden',jsonb_build_array('vin')));
 ASSERT NOT jsonb_path_exists(public.document_qr(null,'verify',jsonb_build_object('id',code)),'$.fields[*] ? (@.key == "vin")');
 pg:=jsonb_set(pg,'{qrFields}','["buyer","date"]');
 INSERT INTO app.template_versions(company_id,template_id,version,layout,field_schema,renderer_version,content_sha256,created_by,created_at)
 VALUES(company,template,3,jsonb_build_object('pages',jsonb_build_array(pg)),'{}','fixture',repeat('2',64),staff,now()+interval '2 hours');
 ASSERT jsonb_path_query_array(public.document_qr(null,'verify',jsonb_build_object('id',code)),'$.fields[*].key')='["externalBuyer","buyer","date"]';
 pg:=jsonb_set(pg,'{sheetCode}','"different-book"');
 INSERT INTO app.template_versions(company_id,template_id,version,layout,field_schema,renderer_version,content_sha256,created_by,created_at)
 VALUES(company,template,4,jsonb_build_object('pages',jsonb_build_array(pg)),'{}','fixture',repeat('3',64),staff,now()+interval '3 hours');
 ASSERT jsonb_path_query_array(public.document_qr(null,'verify',jsonb_build_object('id',code)),'$.fields[*].key')='["buyer"]';
 PERFORM public.document_qr(staff,'change',jsonb_build_object('id',code,'revision',2,'approved',false));
 ASSERT public.document_qr(null,'verify',jsonb_build_object('id',code))->'fields'='[]';
 ASSERT NOT has_function_privilege('anon','contract_private.dealer_qr_fields(public.ownership_qr)','EXECUTE');
 ASSERT NOT has_function_privilege('authenticated','contract_private.dealer_qr_fields(public.ownership_qr)','EXECUTE');
END $test$;
