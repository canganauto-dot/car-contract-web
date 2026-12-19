BEGIN;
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
  ASSERT (SELECT content_sha256=encode(sha256(convert_to(jsonb_build_array(contract_private.revision_data(revrow),config,NULL)::text,'UTF8')),'hex')
          FROM app.revisions revrow WHERE id=rev);
  -- An idempotent issue can return the old revision even if the caller sent a new layout.
  got:=public.contract_archive(clerk,'issue',jsonb_build_object('company','bakheet','record',doc,'version',0,'data',data,
    'config',config||'{"design":{"pages":[]}}'::jsonb));
  ASSERT got->>'revision'=rev::text AND got->'layoutShared'='false';
  ASSERT NOT EXISTS(SELECT FROM app.documents WHERE revision_id=rev);
 END LOOP;
 ASSERT NOT has_table_privilege('authenticated','contract_private.print_layouts','SELECT');
 ASSERT NOT has_function_privilege('authenticated','contract_private.print_config(app.revisions)','EXECUTE');
 ASSERT NOT has_function_privilege('authenticated','contract_private.reusable_print_digest(uuid,jsonb)','EXECUTE');
 ASSERT NOT has_function_privilege('anon','contract_private.issued_layout_matches(uuid,jsonb,uuid)','EXECUTE');
 data:='{"contractType":"cash","buyer":"تجريبي","customerPhoto":"data:image/jpeg;base64,/9j/AAAA"}';
 data:=data||jsonb_build_object('formSellerId',(SELECT employee FROM contract_private.handles WHERE username='testdealer'));
 got:=public.sales_forms(clerk,'form_save',jsonb_build_object('id',form,'company','bakheet','branch','الدورة','data',data,'version',0));
 got:=public.sales_forms(clerk,'form_publish',jsonb_build_object('id',form,'company','bakheet','branch','الدورة','data',data,'version',got->'version'));
 got:=public.sales_forms(clerk,'form_convert',jsonb_build_object('id',form,'company','bakheet','version',got->'version'));
 ASSERT (SELECT draft->>'customerPhoto' FROM contract_private.workspace_records WHERE client_key=got->>'record')=data->>'customerPhoto';
END $test$;

-- A stored layout should not even attempt an INSERT ... ON CONFLICT. Keep
-- this guard and the extra fixtures inside a disposable test transaction.
SAVEPOINT reuse_guard;
CREATE FUNCTION pg_temp.reject_layout_write() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'A reused layout was written again'; END $$;
CREATE TRIGGER reject_layout_write BEFORE INSERT ON contract_private.print_layouts
 FOR EACH ROW EXECUTE FUNCTION pg_temp.reject_layout_write();
DO $test$
DECLARE actor uuid; seller uuid; source_id uuid; label text; rec text; br text; p jsonb; fields jsonb;
 meta jsonb:='{"fixed":{"organizer":"طباعة"},"issuedOwnershipPages":[],"issuedBookPages":null}';
 got jsonb; rev app.revisions; original jsonb;
BEGIN
 SELECT employee INTO STRICT actor FROM contract_private.handles WHERE username='admin';
 SELECT employee INTO STRICT seller FROM contract_private.handles WHERE username='testdealer';
 SELECT c.current_revision_id,l.settings INTO STRICT source_id,original FROM app.contracts c
  JOIN app.revisions r ON r.id=c.current_revision_id JOIN contract_private.print_layouts l
  ON l.company_id=r.company_id AND l.digest=r.print_layout_digest WHERE c.client_key='archive-layout-a';
 FOREACH br IN ARRAY ARRAY['النجف','الدورة'] LOOP
  rec:='print-reuse-'||br;
  label:=public.contract_number(actor,jsonb_build_object('company','bakheet','record',rec,'branch',br,'mode','claim'))->>'number';
  fields:=jsonb_build_object('contractType','cash','buyer',rec,'formSellerId',seller,'total','500');
  p:=jsonb_build_object('company','bakheet','record',rec,'version',0,'confirmedPrint',true,'printRequest',gen_random_uuid(),
    'layoutFrom',source_id,'config',meta||'{"design":{"ignored":true},"extra":"ignored"}'::jsonb,
    'data',fields||jsonb_build_object('recordId',rec,'companyId','bakheet','numberBranch',br,'number',label,'contractDate','2026-12-15'),
    'issuedFormData',fields,'finance','{"mode":"cash","total":500,"deposit":0,"count":0,"payment":0,"interval":1,"earlyCount":0,"earlyPayment":0,"split":false,"rows":[]}'::jsonb);
  IF br='النجف' THEN
   -- The actor can access both branches. The layout must still match the target.
   ASSERT contract_private.reusable_print_digest(actor,p) IS NULL;
   CONTINUE;
  END IF;
  ASSERT public.contract_archive(actor,'issue',p||jsonb_build_object('layoutFrom',gen_random_uuid()))='{"needsLayout":true}'::jsonb;
  ASSERT NOT EXISTS(SELECT FROM app.contracts WHERE client_key=rec);
  got:=public.contract_archive(actor,'issue',p);
  ASSERT got->'layoutShared'='true' AND got->'formPublishedNow'='true';
  SELECT * INTO STRICT rev FROM app.revisions WHERE id=(got->>'revision')::uuid;
  ASSERT rev.company_snapshot=meta AND contract_private.print_config(rev)=original||meta;
  ASSERT rev.content_sha256=encode(sha256(convert_to(jsonb_build_array(contract_private.revision_data(rev),original||meta,p->'finance')::text,'UTF8')),'hex');
  ASSERT public.contract_archive(actor,'issue',p)->'layoutShared'='true';
  got:=public.contract_archive(actor,'issue',p-'layoutFrom');
  ASSERT got->>'revision'=rev.id::text AND got->'layoutShared'='false' AND NOT (got?'formPublishedNow');
  UPDATE app.contracts SET archive_removed_at=now() WHERE current_revision_id=source_id;
  ASSERT public.contract_archive(actor,'issue',p||jsonb_build_object('printRequest',gen_random_uuid()))='{"needsLayout":true}'::jsonb;
 END LOOP;
END $test$;
ROLLBACK TO reuse_guard;
COMMIT;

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
   issue:=public.contract_archive(clerk,'issue',p||jsonb_build_object('version',issue->'version','confirmedPrint',true));
   ASSERT issue->'formPublished'='true'::jsonb AND NOT(issue?'formPublishedNow');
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
 BEGIN
  result:=public.contract_archive(actor,'issue',jsonb_build_object('company','bakheet','record',record_key,'version',0,'config','{}'::jsonb,
  'data',jsonb_build_object('recordId',record_key,'companyId','bakheet','numberBranch','الدورة','number',number,
    'formSellerId',(SELECT employee FROM contract_private.handles WHERE username='testdealer'),
    'contractType','installment','buyer','Installment fixture','contractDate','2026-12-05','firstDate','2027-01-05'),
  'finance','{"mode":"installment","total":1000,"deposit":0,"count":3,"payment":600,"interval":1,"earlyCount":0,"earlyPayment":0,"split":false,
   "rows":[{"kind":"installment","label":"1","amount":600,"date":"2027-01-05"},{"kind":"installment","label":"2","amount":600,"date":"2027-02-05"},
   {"kind":"final","label":"3","amount":600,"date":"2027-03-05"}]}'::jsonb));
  RAISE EXCEPTION 'accepted an overpaid schedule';
 EXCEPTION WHEN check_violation THEN
  ASSERT SQLERRM='installments must exactly match contract total';
 END;
 ASSERT NOT EXISTS(SELECT FROM app.contracts WHERE client_key=record_key);
 result:=public.contract_archive(actor,'issue',jsonb_build_object('company','bakheet','record',record_key,'version',0,'config','{}'::jsonb,
  'data',jsonb_build_object('recordId',record_key,'companyId','bakheet','numberBranch','الدورة','number',number,
    'formSellerId',(SELECT employee FROM contract_private.handles WHERE username='testdealer'),
    'contractType','installment','buyer','Installment fixture','contractDate','2026-12-05','firstDate','2027-01-05'),
  'finance','{"mode":"installment","total":1600,"deposit":0,"count":3,"payment":600,"interval":1,"earlyCount":0,"earlyPayment":0,"split":false,
   "rows":[{"kind":"installment","label":"1","amount":600,"date":"2027-01-05"},{"kind":"installment","label":"2","amount":600,"date":"2027-02-05"},
   {"kind":"final","label":"3","amount":400,"date":"2027-03-05"}]}'::jsonb));
 ASSERT result->>'revision' IS NOT NULL;
 ASSERT (SELECT array_agg(amount::numeric ORDER BY ordinal) FROM app.payment_schedule WHERE revision_id=(result->>'revision')::uuid)=ARRAY[600,600,400]::numeric[];
END $test$;

-- Physical print is atomic and idempotent, including a reprint by another clerk.
DO $test$
DECLARE boss uuid; clerk uuid; seller uuid; finance uuid; rec text; fields jsonb; p jsonb; issued jsonb; confirm jsonb;
        number text; f contract_private.sales_forms; first_version bigint; alerts bigint; res jsonb; revision_count bigint;
BEGIN
 SELECT employee INTO STRICT boss FROM contract_private.handles WHERE username='admin';
 SELECT employee INTO STRICT clerk FROM contract_private.handles WHERE username='newuser';
 SELECT employee INTO STRICT seller FROM contract_private.handles WHERE username='testdealer';
 SELECT employee INTO STRICT finance FROM contract_private.handles WHERE username='finance';
 FOREACH rec IN ARRAY ARRAY['confirmed-direct','confirm-private-reprint','confirm-rollback','confirm-external'] LOOP
  number:=public.contract_number(boss,jsonb_build_object('company','bakheet','record',rec,'branch','الدورة','mode','claim'))->>'number';
  fields:=jsonb_build_object('contractType','cash','buyer','مشتري تجريبي','formSellerId',seller,'total','500','vin','DUMMY000001');
  IF rec='confirm-rollback' THEN fields:=fields||'{"buyer":"","externalBuyer":"اسم مخفي"}'; END IF;
  IF rec='confirm-external' THEN fields:=(fields-'formSellerId')||'{"buyer":"","contractType":"external","externalSeller":"طرف تجريبي"}'; END IF;
  p:=jsonb_build_object('company','bakheet','record',rec,'version',0,'config','{}'::jsonb,'issuedFormData',fields,
   'data',fields||jsonb_build_object('recordId',rec,'companyId','bakheet','numberBranch','الدورة','number',number,'contractDate','2026-12-09'),
   'finance','{"mode":"cash","total":500,"deposit":0,"depositDate":"2026-12-09","count":0,"payment":0,"interval":1,"earlyCount":0,"earlyPayment":0,"split":false,"rows":[]}'::jsonb);
  IF rec='confirm-external' THEN p:=jsonb_set(p,'{finance,mode}','"external"'); END IF;
  IF rec='confirm-rollback' THEN
   BEGIN
    PERFORM public.contract_archive(boss,'issue',p||'{"confirmedPrint":true}');
    RAISE EXCEPTION 'Printed without a customer';
   EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
   ASSERT NOT EXISTS(SELECT FROM app.contracts WHERE client_key=rec);
   ASSERT NOT EXISTS(SELECT FROM contract_private.sales_forms WHERE contract_key=rec);
   CONTINUE;
  END IF;
  issued:=public.contract_archive(boss,'issue',p||jsonb_build_object('confirmedPrint',rec<>'confirm-private-reprint'));
  confirm:=jsonb_build_object('company','bakheet','record',rec,'revision',issued->'revision','issuedFormData',fields);
  SELECT * INTO STRICT f FROM contract_private.sales_forms WHERE contract_key=rec;
  IF rec='confirm-private-reprint' THEN
   ASSERT f.published IS NULL AND NOT (issued?'formPublished');
   BEGIN
    PERFORM public.sales_forms(clerk,'form_publish',jsonb_build_object('company','bakheet','id',f.id,'version',f.version,'data',fields));
    RAISE EXCEPTION 'Direct publish of another clerk''s draft was allowed';
   EXCEPTION WHEN insufficient_privilege THEN NULL; END;
   BEGIN
    PERFORM public.contract_archive(finance,'confirm_archive_print',confirm);
    RAISE EXCEPTION 'Finance could publish a private contract form by confirming a reprint';
   EXCEPTION WHEN insufficient_privilege THEN NULL; END;
   BEGIN
    PERFORM public.contract_archive(boss,'confirm_archive_print',confirm||'{"company":"imad"}');
    RAISE EXCEPTION 'Wrong company accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
   BEGIN
    PERFORM public.contract_archive(boss,'confirm_archive_print',confirm||jsonb_build_object('revision',gen_random_uuid()));
    RAISE EXCEPTION 'Wrong archive revision accepted'; EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
   issued:=public.contract_archive(clerk,'confirm_archive_print',confirm);
  END IF;
  ASSERT issued->'formPublishedNow'='true'::jsonb;
  ASSERT (SELECT count(*) FROM contract_private.sales_forms WHERE contract_key=rec)=1;
  SELECT * INTO STRICT f FROM contract_private.sales_forms WHERE contract_key=rec;
  ASSERT f.published IS NOT NULL AND f.first_release IS NOT NULL;
  ASSERT EXISTS(SELECT FROM jsonb_array_elements(public.sales_forms(finance,'forms_list','{"company":"bakheet","scope":"published"}')) row WHERE row->>'id'=f.id::text AND row->>'published' IS NOT NULL);
  ASSERT EXISTS(SELECT FROM app.audit_events WHERE action='form_publish' AND entity_id=f.id::text AND actor_id=CASE WHEN rec='confirm-private-reprint' THEN clerk ELSE boss END);
  PERFORM public.sales_forms(boss,'form_approve',jsonb_build_object('company','bakheet','id',f.id,'version',f.version,'approval_note','تدقيق تجريبي'));
  SELECT version INTO first_version FROM contract_private.sales_forms WHERE id=f.id;
  SELECT count(*) INTO alerts FROM contract_private.form_alerts WHERE form_id=f.id;
  SELECT count(*) INTO revision_count FROM app.revisions r JOIN app.contracts c ON r.contract_id=c.id WHERE c.client_key=rec;
  res:=public.contract_archive(clerk,'confirm_archive_print',confirm);
  ASSERT res->'formPublished'='true'::jsonb AND NOT(res?'formPublishedNow');
  ASSERT (SELECT count(*) FROM app.revisions r JOIN app.contracts c ON r.contract_id=c.id WHERE c.client_key=rec)=revision_count;
  ASSERT EXISTS(SELECT FROM contract_private.sales_forms WHERE id=f.id AND approved IS NOT NULL AND approver=boss AND version=first_version AND data=f.data);
  ASSERT (SELECT count(*) FROM contract_private.form_alerts WHERE form_id=f.id)=alerts;
  ASSERT (SELECT count(*) FROM app.audit_events WHERE action='form_publish' AND entity_id=f.id::text)=1;
 END LOOP;
END $test$;
