-- The archive already grants these staff access to the signed letter in their
-- branch. Read its issued snapshot by QR identity; public disclosure stays separate.
DO $migration$
DECLARE
 definition text:=pg_get_functiondef('public.document_qr(uuid,text,jsonb)'::regprocedure);
 marker text:='RETURN contract_private.qr_before_lifecycle(NULL,''verify'',jsonb_build_object(''id'',q.id));';
BEGIN
 IF strpos(definition,marker)=0 THEN RAISE EXCEPTION 'Unexpected document verification definition'; END IF;
 EXECUTE replace(definition,marker,$scan$
  answer:=contract_private.qr_before_lifecycle(NULL,'verify',jsonb_build_object('id',q.id));
  IF action='verify_staff' AND actor IS NOT NULL AND q.ownership_letter
    AND answer->'approved'='true'::jsonb
    AND EXISTS(SELECT FROM app.branches b WHERE b.id=q.branch_id AND b.company_id=cid AND b.active)
    AND contract_private.can_branch(cid,q.branch_id,actor)
    AND contract_private.department(cid,actor) IN ('contracts','agent','management') THEN
   SELECT coalesce(jsonb_agg(f ORDER BY ord),'[]'::jsonb) INTO fld
   FROM contract_private.ownership_letter_content l
   CROSS JOIN LATERAL jsonb_array_elements(coalesce(q.details,'[]'::jsonb)||l.fields) WITH ORDINALITY v(f,ord)
   WHERE l.id=q.id AND f->>'key' IN ('number','buyer','car','plate','vin','cashTransferNote','organizer')
     AND NOT (f->>'key'=ANY(q.hidden_keys))
     AND NOT EXISTS(SELECT FROM jsonb_array_elements(answer->'fields') shown WHERE shown->>'key'=f->>'key');
   answer:=answer||jsonb_build_object('staffFields',fld);
  END IF;
  RETURN answer;$scan$);
END $migration$;
