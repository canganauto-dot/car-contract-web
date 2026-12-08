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
 data:=data||jsonb_build_object('formSellerId',(SELECT employee FROM contract_private.handles WHERE username='testdealer'));
 got:=public.sales_forms(clerk,'form_save',jsonb_build_object('id',form,'company','bakheet','branch','الدورة','data',data,'version',0));
 got:=public.sales_forms(clerk,'form_publish',jsonb_build_object('id',form,'company','bakheet','branch','الدورة','data',data,'version',got->'version'));
 got:=public.sales_forms(clerk,'form_convert',jsonb_build_object('id',form,'company','bakheet','version',got->'version'));
 ASSERT (SELECT draft->>'customerPhoto' FROM contract_private.workspace_records WHERE client_key=got->>'record')=data->>'customerPhoto';
END $test$;

DO $test$
DECLARE clerk uuid; rec text; num text; p jsonb; fields jsonb; issue jsonb; form contract_private.sales_forms; branch uuid;
BEGIN
 SELECT employee INTO STRICT clerk FROM contract_private.handles WHERE username='admin';
 SELECT b.id INTO STRICT branch FROM app.branches b JOIN app.companies c ON c.id=b.company_id WHERE c.code='bakheet' AND b.name='الدورة';
 fields:='{"contractType":"cash","buyer":"Form publication fixture","total":"500"}';
 fields:=fields||jsonb_build_object('formSellerId',(SELECT employee FROM contract_private.handles WHERE username='testdealer'));
 FOREACH rec IN ARRAY ARRAY['direct-auto-form','existing-draft-form','existing-published-form','failed-auto-form'] LOOP
  num:=public.contract_number(clerk,jsonb_build_object('company','bakheet','record',rec,'branch','الدورة','mode','claim'))->>'number';
  p:=jsonb_build_object('company','bakheet','record',rec,'version',0,'config','{}'::jsonb,'issuedFormData',fields,
   'data',fields||jsonb_build_object('recordId',rec,'companyId','bakheet','numberBranch','الدورة','number',num,'contractDate','2026-12-02'),
   'finance','{"mode":"cash","total":500,"deposit":0,"depositDate":"2026-12-02","count":0,"payment":0,"interval":1,"earlyCount":0,"earlyPayment":0,"split":false,"rows":[]}'::jsonb);
  form:=NULL;
  IF rec LIKE 'existing%' THEN
   DECLARE form_id uuid:=gen_random_uuid(); args jsonb;
   BEGIN
    args:=jsonb_build_object('id',form_id,'company','bakheet','branch','الدورة','data',fields||'{"buyer":"Existing form"}','version',0);
    issue:=public.sales_forms(clerk,'form_save',args);
    IF rec='existing-published-form' THEN
     issue:=public.sales_forms(clerk,'form_publish',args||jsonb_build_object('version',issue->'version'));
     issue:=public.sales_forms(clerk,'form_approve',args||jsonb_build_object('version',issue->'version','approval_note','Reviewed'));
    END IF;
    UPDATE contract_private.sales_forms SET contract_key=rec WHERE id=form_id RETURNING * INTO form;
   END;
  END IF;
  IF rec='failed-auto-form' THEN
   BEGIN
    PERFORM public.contract_archive(clerk,'issue',p||'{"issuedFormData":{"contractType":"exchange"}}');
    RAISE EXCEPTION 'issue accepted mismatched form type';
   EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
   ASSERT NOT EXISTS(SELECT FROM contract_private.sales_forms WHERE contract_key=rec);
   ASSERT NOT EXISTS(SELECT FROM app.contracts WHERE client_key=rec);
   CONTINUE;
  END IF;
  issue:=public.contract_archive(clerk,'issue',p);
  IF rec='existing-published-form' THEN
   ASSERT coalesce(issue->>'formPublished','false')='false';
   ASSERT EXISTS(SELECT FROM contract_private.sales_forms s WHERE s.id=form.id AND s.version=form.version AND s.data=form.data AND s.published=form.published AND s.approved=form.approved AND s.approver=form.approver);
  ELSE
   ASSERT NOT (issue?'formPublished');
   ASSERT (issue?'formSaved')=(form.id IS NULL);
   ASSERT EXISTS(SELECT FROM contract_private.sales_forms s WHERE s.contract_key=rec AND (form.id IS NULL OR (s.id=form.id AND s.data=form.data AND s.version=form.version))
    AND s.published IS NULL AND s.first_release IS NULL AND s.approved IS NULL
    AND s.data->>'companyId'='bakheet' AND NOT(s.data?'recordId'));
   ASSERT NOT EXISTS(SELECT FROM contract_private.form_alerts n JOIN contract_private.sales_forms s ON s.id=n.form_id
    WHERE s.contract_key=rec AND n.kind='published');
   ASSERT NOT (public.contract_archive(clerk,'issue',p||jsonb_build_object('version',issue->'version'))?'formSaved');
   ASSERT (SELECT count(*) FROM contract_private.sales_forms s WHERE s.contract_key=rec)=1;
   SELECT * INTO STRICT form FROM contract_private.sales_forms WHERE contract_key=rec;
   PERFORM public.sales_forms(clerk,'form_publish',jsonb_build_object('company','bakheet','id',form.id,'version',form.version,'data',form.data));
   ASSERT EXISTS(SELECT FROM contract_private.sales_forms WHERE id=form.id AND published IS NOT NULL);
  END IF;
 END LOOP;
END $test$;
DO $test$
DECLARE actor uuid; record_key text:='full-installment-fixture'; number text; result jsonb;
BEGIN
 SELECT employee INTO STRICT actor FROM contract_private.handles WHERE username='admin';
 number:=public.contract_number(actor,jsonb_build_object('company','bakheet','branch','الدورة','record',record_key,'mode','claim'))->>'number';
 result:=public.contract_archive(actor,'issue',jsonb_build_object('company','bakheet','record',record_key,'version',0,'config','{}'::jsonb,
  'data',jsonb_build_object('recordId',record_key,'companyId','bakheet','numberBranch','الدورة','number',number,
    'formSellerId',(SELECT employee FROM contract_private.handles WHERE username='testdealer'),
    'contractType','installment','buyer','Installment fixture','contractDate','2026-12-05','firstDate','2027-01-05'),
  'finance','{"mode":"installment","total":1000,"deposit":0,"count":3,"payment":600,"interval":1,"earlyCount":0,"earlyPayment":0,"split":false,
   "rows":[{"kind":"installment","label":"1","amount":600,"date":"2027-01-05"},{"kind":"installment","label":"2","amount":600,"date":"2027-02-05"},
   {"kind":"final","label":"3","amount":600,"date":"2027-03-05"}]}'::jsonb));
 ASSERT result->>'revision' IS NOT NULL;
 ASSERT (SELECT array_agg(amount::numeric ORDER BY ordinal) FROM app.payment_schedule WHERE revision_id=(result->>'revision')::uuid)=ARRAY[600,600,600]::numeric[];
END $test$;
