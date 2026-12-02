DO $test$
DECLARE clerk uuid; doc text; num text; rev uuid; prior uuid; digest1 bytea; config jsonb; data jsonb; got jsonb; form uuid:=gen_random_uuid();
BEGIN
 SELECT employee INTO STRICT clerk FROM contract_private.handles WHERE username='admin';
 FOREACH doc IN ARRAY ARRAY['archive-layout-a','archive-layout-b'] LOOP
  num:=public.contract_number(clerk,jsonb_build_object('company','bakheet','record',doc,'branch','الدورة','mode','claim'))->>'number';
  config:=jsonb_build_object('design','{"pages":[{"id":4,"name":"اختبار"}]}'::jsonb,'companies','[]'::jsonb,
   'fixed',jsonb_build_object('organizer',doc),'issuedOwnershipPages','[]'::jsonb);
  data:=jsonb_build_object('recordId',doc,'companyId','bakheet','numberBranch','الدورة','number',num,'contractDate','2026-12-02','standaloneBook','4','buyer',doc);
  IF prior IS NULL THEN
   got:=public.contract_archive(clerk,'issue',jsonb_build_object('company','bakheet','record',doc,'version',0,'data',data,'config',config));
  ELSE
   got:=public.contract_archive(clerk,'issue',jsonb_build_object('company','bakheet','record',doc,'version',0,'data',data,'config',config-'design'-'companies','layoutFrom',prior));
  END IF;
  ASSERT got->'layoutShared'='true';rev:=(got->>'revision')::uuid;prior:=rev;
  ASSERT EXISTS(SELECT FROM app.revisions WHERE id=rev AND print_layout_digest IS NOT NULL AND NOT(company_snapshot?'design'));
  IF digest1 IS NULL THEN SELECT print_layout_digest INTO digest1 FROM app.revisions WHERE id=rev;
  ELSE ASSERT digest1=(SELECT print_layout_digest FROM app.revisions WHERE id=rev); END IF;
  got:=public.contract_archive(clerk,'read',jsonb_build_object('company','bakheet','record',doc,'revision',rev));
  ASSERT got->'config'=config;
  ASSERT NOT EXISTS(SELECT FROM app.documents WHERE revision_id=rev);
 END LOOP;
 ASSERT NOT has_table_privilege('authenticated','contract_private.print_layouts','SELECT');
 ASSERT NOT has_function_privilege('authenticated','contract_private.print_config(app.revisions)','EXECUTE');
 data:='{"contractType":"cash","buyer":"تجريبي","customerPhoto":"data:image/jpeg;base64,/9j/AAAA"}';
 got:=public.sales_forms(clerk,'form_save',jsonb_build_object('id',form,'company','bakheet','branch','الدورة','data',data,'version',0));
 got:=public.sales_forms(clerk,'form_publish',jsonb_build_object('id',form,'company','bakheet','branch','الدورة','data',data,'version',got->'version'));
 got:=public.sales_forms(clerk,'form_convert',jsonb_build_object('id',form,'company','bakheet','version',got->'version'));
 ASSERT (SELECT draft->>'customerPhoto' FROM contract_private.workspace_records WHERE client_key=got->>'record')=data->>'customerPhoto';
END $test$;
