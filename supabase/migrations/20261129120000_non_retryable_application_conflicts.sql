-- PostgREST 14 retries SQLSTATE 40001. These explicit raises represent
-- application conflicts, so return 409 while leaving engine errors alone.
DO $migration$
DECLARE
 target record;
 definition text;
 actual integer;
BEGIN
 FOR target IN SELECT * FROM (VALUES
  ('contract_private.archive_op(uuid,text,jsonb)',4),
  ('contract_private.contract_review(uuid,text,jsonb)',1),
  ('contract_private.finalize_revision(uuid,uuid,bigint,uuid,text,text)',1),
  ('contract_private.lock_draft(uuid,uuid,bigint,boolean)',1),
  ('contract_private.number_request(uuid,jsonb)',3),
  ('contract_private.portal(uuid,text,jsonb)',2),
  ('contract_private.sales_before_inbox(uuid,text,jsonb)',1),
  ('contract_private.sales_form_op(uuid,text,jsonb)',4),
  ('contract_private.sales_prior_review(uuid,text,jsonb)',2),
  ('contract_private.workspace_archive_tools(uuid,text,jsonb)',2),
  ('contract_private.workspace_before_mandates(uuid,text,jsonb)',1),
  ('contract_private.workspace_document_qr(uuid,text,jsonb)',2),
  ('contract_private.workspace_with_mandates(uuid,text,jsonb)',1),
  ('public.contract_review(uuid,text,jsonb)',1),
  ('public.contract_staff_assignment(uuid,text,jsonb)',1),
  ('public.document_qr(uuid,text,jsonb)',1),
  ('public.workspace_tools(uuid,text,jsonb)',1)
 ) AS conflicts(signature, expected)
 LOOP
  -- Use the reviewed live definitions to preserve ownership, grants and
  -- attributes and avoid duplicating the business logic in old migrations.
  definition := pg_get_functiondef(target.signature::regprocedure);
  SELECT count(*) INTO actual
    FROM regexp_matches(definition, 'RAISE serialization_failure;|ERRCODE=''40001''', 'g');
  IF actual <> target.expected THEN
   RAISE EXCEPTION 'Conflict migration expected % explicit raises in %, found %',
    target.expected, target.signature, actual;
  END IF;
  EXECUTE replace(replace(definition,
   'RAISE serialization_failure;', 'RAISE SQLSTATE ''PT409'' USING MESSAGE = ''Request conflicts with the current state.'';'),
   'ERRCODE=''40001''', 'ERRCODE=''PT409''');
 END LOOP;
END
$migration$;
