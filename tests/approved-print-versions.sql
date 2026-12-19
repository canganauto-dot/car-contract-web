BEGIN;
DO $test$
DECLARE
 actor uuid; seller uuid; root uuid; build text:=repeat('a',64); first jsonb; next_head jsonb;
 old_revision uuid; old_cfg jsonb; layout jsonb; expected jsonb; meta jsonb; doc jsonb;
 label text; rec text:='test-version-pinning'; fields jsonb; issued jsonb; saved app.revisions;
BEGIN
 SELECT employee INTO STRICT actor FROM contract_private.handles WHERE username='admin';
 SELECT employee INTO STRICT seller FROM contract_private.handles WHERE username='testdealer';
 SELECT id INTO STRICT root FROM app.companies WHERE code='bakheet';
 SELECT r.id,contract_private.print_config(r) INTO STRICT old_revision,old_cfg
 FROM app.revisions r JOIN app.contracts c ON c.current_revision_id=r.id WHERE c.client_key='archive-layout-a';
 INSERT INTO contract_private.print_seeds(build,settings) VALUES(build,
   jsonb_build_object('config','{"companies":[],"printSides":"simplex","design":{"version":6,"documentLayouts":{"book:4":{"pages":[4]}}}}'::jsonb,
                      'hashes',jsonb_build_object('*',repeat('1',64))));
 layout:='{"approvedLayout":true,"pages":[{"id":1,"nodes":[],"name":"Original"}]}';
 first:=public.contract_portal(actor,'publish',jsonb_build_object('company','bakheet','printBuild',build,
   'scope','contract:cash','expected',(SELECT revision FROM contract_private.layout_heads WHERE company_id=root),
   'layout',layout,'baseHash',repeat('1',64)));
 ASSERT first->'printAvailable'='true';
 meta:='{"fixed":{"organizer":"A"},"issuedOwnershipPages":[],"printSides":"duplex","issuedBookPages":null}';
 SELECT l.settings||meta INTO STRICT expected FROM contract_private.print_editions e
 JOIN contract_private.print_layouts l USING(company_id,digest)
 WHERE e.company_id=root AND e.version_key=build||':'||(first->>'revision');
 ASSERT expected#>'{design,documentLayouts,contract:cash}'=layout;
 ASSERT expected#>'{design,documentLayouts,book:4,pages}'='[4]'::jsonb;
 fields:=jsonb_build_object('buyer','Test','contractType','cash','total','500','formSellerId',seller);
 label:=public.contract_number(actor,jsonb_build_object('company','bakheet','record',rec,'branch','الدورة','mode','print_number','deal',fields))->>'number';
 doc:=jsonb_build_object('company','bakheet','record',rec,'version',0,'confirmedPrint',true,'printRequest',gen_random_uuid(),
    'designVersion',build||':'||(first->>'revision'),'config',meta,'data',fields||jsonb_build_object('recordId',rec,'companyId','bakheet',
    'numberBranch','الدورة','number',label,'contractDate','2026-12-16'),'issuedFormData',fields,
    'finance','{"mode":"cash","total":500,"deposit":0,"count":0,"payment":0,"interval":1,"earlyCount":0,"earlyPayment":0,"split":false,"rows":[]}'::jsonb);
 BEGIN
  PERFORM public.contract_archive(actor,'issue',jsonb_set(doc,'{designVersion}',to_jsonb(gen_random_uuid())));
  RAISE EXCEPTION 'Unknown design accepted';
 EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
 BEGIN
  PERFORM public.contract_archive(actor,'issue',jsonb_set(doc,'{config,design}',layout));
  RAISE EXCEPTION 'Unexpected design upload';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 ASSERT NOT EXISTS(SELECT FROM app.contracts WHERE client_key=rec);
 issued:=public.contract_archive(actor,'issue',doc);
 ASSERT issued->'formPublishedNow'='true' AND issued->'layoutShared'='true';
 SELECT * INTO STRICT saved FROM app.revisions WHERE id=(issued->>'revision')::uuid;
 ASSERT saved.company_snapshot=meta AND contract_private.print_config(saved)=expected;
 ASSERT saved.content_sha256=encode(sha256(convert_to(jsonb_build_array(saved.custom_fields,expected,doc->'finance')::text,'UTF8')),'hex');
 next_head:=public.contract_portal(actor,'publish',jsonb_build_object('company','bakheet','scope','contract:cash',
   'layout','{"pages":[]}'::jsonb,'baseHash',repeat('2',64),'expected',first->>'revision'));
 ASSERT next_head->>'revision'<>first->>'revision';
 ASSERT public.contract_archive(actor,'read',jsonb_build_object('company','bakheet','record',rec,'revision',saved.id))->'config'=expected;
 ASSERT public.contract_archive(actor,'issue',doc)->>'revision'=saved.id::text;
 ASSERT (SELECT contract_private.print_config(r) FROM app.revisions r WHERE id=old_revision)=old_cfg;
 ASSERT NOT has_function_privilege('authenticated','contract_private.print_edition_settings(uuid,text,text)','EXECUTE');
 ASSERT NOT has_function_privilege('service_role','contract_private.print_edition_settings(uuid,text,text)','EXECUTE');
 -- Both publishes in this fixture can share the same transaction timestamp.
 -- The print winner must agree with the one returned to connected clients.
 ASSERT (SELECT (l.settings#>'{design,documentLayouts}')?'contract:cash'
     FROM contract_private.print_editions e JOIN contract_private.print_layouts l USING(company_id,digest)
     WHERE e.company_id=root AND e.version_key=build||':'||(next_head->>'revision'))
   = (contract_private.published_layouts(root,true,'{}')#>>'{layouts,contract:cash,baseHash}'=repeat('1',64));
 ASSERT NOT has_table_privilege('authenticated','contract_private.print_editions','SELECT');
 ASSERT NOT has_function_privilege('anon','contract_private.approved_print_digest(uuid,jsonb)','EXECUTE');
END $test$;
ROLLBACK;
