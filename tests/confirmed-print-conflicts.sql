BEGIN;
DO $test$
DECLARE a uuid; b uuid; seller uuid; rec text:='print-conflict-test'; number text; fields jsonb; p jsonb; first_issue jsonb; second_issue jsonb; third_issue jsonb; replay jsonb; request_a uuid:=gen_random_uuid(); request_b uuid:=gen_random_uuid(); saved jsonb;
BEGIN
 SELECT employee INTO STRICT a FROM contract_private.handles WHERE username='admin';
 SELECT employee INTO STRICT b FROM contract_private.handles WHERE username='newuser';
 SELECT employee INTO STRICT seller FROM contract_private.handles WHERE username='testdealer';
 number:=public.contract_number(a,jsonb_build_object('company','bakheet','record',rec,'branch','الدورة','mode','claim'))->>'number';
 fields:=jsonb_build_object('contractType','cash','buyer','Original','formSellerId',seller,'total','500','vin','TEST0000001');
 p:=jsonb_build_object('company','bakheet','record',rec,'version',0,'config','{}'::jsonb,'issuedFormData',fields,
  'data',fields||jsonb_build_object('recordId',rec,'companyId','bakheet','numberBranch','الدورة','number',number,'contractDate','2026-12-09'),
  'finance','{"mode":"cash","total":500,"deposit":0,"depositDate":"2026-12-09","count":0,"payment":0,"interval":1,"earlyCount":0,"earlyPayment":0,"split":false,"rows":[]}'::jsonb);
 first_issue:=public.contract_archive(a,'issue',p);
 -- Old linked forms may belong to a different branch after routing. Printing must leave them alone.
 UPDATE contract_private.sales_forms f SET branch_id=(SELECT id FROM app.branches WHERE company_id=f.company_id AND id<>f.branch_id LIMIT 1) WHERE f.contract_key=rec;
 ASSERT (public.contract_archive(a,'confirm_archive_print',p||jsonb_build_object('revision',first_issue->'revision')))->>'formPublicationHeld'='true';
 saved:=(p->'data')||'{"buyer":"Private working copy"}';
 PERFORM public.contract_archive(b,'draft',p||jsonb_build_object('data',saved,'version',first_issue->'version','baseRevision',first_issue->'revision'));
 p:=p||jsonb_build_object('baseRevision',first_issue->'revision','confirmedPrint',true,'version',first_issue->'version');
 PERFORM public.workspace_tools(a,'archive_edit_check',p||jsonb_build_object('revision',first_issue->'revision','forPrint',true));
 second_issue:=public.contract_archive(a,'issue',jsonb_set(p,'{data,buyer}','"First print"')||jsonb_build_object('printRequest',request_a));
 ASSERT EXISTS(SELECT FROM contract_private.workspace_records WHERE client_key=rec AND draft=saved AND draft_owner=b);
 third_issue:=public.contract_archive(b,'issue',jsonb_set(p,'{data,buyer}','"Last print"')||jsonb_build_object('printRequest',request_b));
 ASSERT EXISTS(SELECT FROM app.contracts c JOIN app.revisions r ON r.id=c.current_revision_id WHERE c.client_key=rec AND r.id=(third_issue->>'revision')::uuid AND r.custom_fields->>'buyer'='Last print' AND r.previous_revision_id=(second_issue->>'revision')::uuid);
 ASSERT EXISTS(SELECT FROM contract_private.trash WHERE record=rec AND kind='revision' AND payload->'revision'=second_issue->'revision');
 replay:=public.contract_archive(a,'issue',jsonb_set(p,'{data,buyer}','"First print"')||jsonb_build_object('printRequest',request_a));
 ASSERT replay->'revision'=second_issue->'revision' AND replay->>'superseded'='true';
 ASSERT (SELECT count(*) FROM app.revisions r JOIN app.contracts c ON c.id=r.contract_id WHERE c.client_key=rec)=3;
 BEGIN
  PERFORM public.contract_archive(seller,'issue',p||jsonb_build_object('printRequest',gen_random_uuid()));
  RAISE EXCEPTION 'Sales account could issue a correction';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 -- Another document owns the requested number. The allocated replacement survives retries.
 p:=jsonb_build_object('record',rec||'-new','company','bakheet','branch','الدورة','label',number,'mode','print_number','expected','','deal','{}'::jsonb);
 saved:=public.contract_number(b,p);
 ASSERT saved->>'number'<>number AND public.contract_number(b,p)->'number'=saved->'number';
 p:=p||jsonb_build_object('expected',saved->>'number','editRequested',true);
 replay:=public.contract_number(b,p);
 ASSERT replay->>'number'<>number AND replay->'number'<>saved->'number';
 ASSERT public.contract_number(b,p)->'number'=replay->'number';
END $test$;
ROLLBACK;
