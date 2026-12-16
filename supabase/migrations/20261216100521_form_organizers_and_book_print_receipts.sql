-- Moving a private draft changes its owner (author). Retain its preparer.
-- A published assignment, on the other hand, changes only the named seller.
ALTER TABLE contract_private.sales_forms ADD COLUMN original_author uuid REFERENCES app.employees(id);
WITH first_transfer AS (
 SELECT DISTINCT ON (a.entity_id) a.entity_id,a.detail->>'previousAuthor' AS writer
 FROM app.audit_events a
 WHERE a.action='assign_form_seller' AND a.entity_type='sales_forms'
   AND a.detail->>'previousAuthor' IS NOT NULL
 ORDER BY a.entity_id,a.id
)
UPDATE contract_private.sales_forms s SET original_author=e.id
 FROM first_transfer x JOIN app.employees e ON e.id::text=x.writer
 WHERE s.id::text=x.entity_id AND e.id<>s.author;

-- The legacy author_label is a seller snapshot. Keep it for old clients,
-- but project the author separately, without changing the ownership predicate.
DO $migration$
DECLARE src text; marker text;
BEGIN
 src:=pg_get_functiondef('public.assign_form_seller(uuid,jsonb)'::regprocedure);
 marker:='SET author=person.id,data=change_data';
 IF strpos(src,marker)=0 THEN RAISE EXCEPTION 'Unexpected form assignment'; END IF;
 EXECUTE replace(src,marker,'SET original_author=coalesce(original_author,author),author=person.id,data=change_data');

 src:=pg_get_functiondef('contract_private.sales_before_inbox(uuid,text,jsonb)'::regprocedure);
 marker:='coalesce(s.author_label,e.display_name) AS author_name';
 IF strpos(src,marker)=0 THEN RAISE EXCEPTION 'Unexpected form register'; END IF;
 src:=replace(src,marker,marker||',coalesce((SELECT o.display_name FROM app.employees o WHERE o.id=s.original_author),e.display_name) AS organizer_name');
 marker:=$s$h.snapshot->>'author_name' AS author_name$s$;
 IF strpos(src,marker)=0 THEN RAISE EXCEPTION 'Unexpected form history register'; END IF;
 EXECUTE replace(src,marker,marker||$s$,h.snapshot->>'seller_name' AS seller_name,
      (SELECT e.display_name FROM app.employees e WHERE e.id=coalesce(f0.original_author,f0.author)) AS organizer_name$s$);

 src:=pg_get_functiondef('contract_private.hr_sales_forms(uuid,app.companies,text,jsonb)'::regprocedure);
 marker:=$s$'seller_name',seller.display_name,'seller_login',h.username$s$;
 IF strpos(src,marker)=0 THEN RAISE EXCEPTION 'Unexpected HR register'; END IF;
 EXECUTE replace(src,marker,marker||$s$,'organizer_name',coalesce((SELECT o.display_name FROM app.employees o WHERE o.id=s.original_author),author.display_name)$s$);
END $migration$;

-- A book must not go through contract form publication or the contract-only
-- version override. Run its regular issue path once, retaining normal version,
-- branch and template checks. A retry only reads its own committed receipt.
DO $migration$
DECLARE src text; marker text;
BEGIN
 src:=pg_get_functiondef('public.contract_archive(uuid,text,jsonb)'::regprocedure);
 marker:=$s$IF action<>'issue' OR p->'confirmedPrint'$s$;
 IF strpos(src,marker)=0 THEN RAISE EXCEPTION 'Unexpected print confirmation guard'; END IF;
 EXECUTE replace(src,marker,$s$IF action='issue' AND p->>'printRequest' IS NOT NULL
    AND coalesce(p#>>'{data,standaloneBook}','') NOT IN ('','false') THEN
  job_id:=(p->>'printRequest')::uuid;
  SELECT r.* INTO ticket FROM contract_private.reservations r JOIN app.companies c ON c.id=r.company_id
    WHERE r.client_key=p->>'record' AND c.code=p->>'company' AND c.active FOR UPDATE OF r;
  IF NOT FOUND OR actor IS NULL THEN RAISE insufficient_privilege; END IF;
  PERFORM contract_private.authorize_write(ticket.company_id,ticket.branch_id,actor,false);
  IF contract_private.can_issue_document(ticket.company_id,ticket.branch_id,actor,p->'data') IS NOT TRUE
    THEN RAISE insufficient_privilege; END IF;
  digest:=sha256(convert_to((p->'data')::text,'UTF8'));
  SELECT pc.* INTO receipt FROM contract_private.print_confirmations pc WHERE pc.request_id=job_id;
  IF FOUND THEN
   IF receipt.actor IS DISTINCT FROM actor OR receipt.record<>ticket.client_key OR receipt.data_hash IS DISTINCT FROM digest
    THEN RAISE invalid_parameter_value; END IF;
   SELECT * INTO doc FROM app.contracts c WHERE c.client_key=ticket.client_key AND c.company_id=ticket.company_id
     AND c.branch_id=ticket.branch_id AND c.kind='letter' AND c.archive_removed_at IS NULL AND c.voided_at IS NULL;
   IF NOT FOUND THEN RAISE SQLSTATE 'PT409' USING MESSAGE='Document was removed'; END IF;
   RETURN receipt.result||jsonb_build_object('superseded',doc.current_revision_id IS DISTINCT FROM (receipt.result->>'revision')::uuid);
  END IF;
  outcome:=contract_private.archive_before_print_conflicts(actor,action,p-'confirmedPrint');
  IF outcome->>'revision' IS NOT NULL THEN
   INSERT INTO contract_private.print_confirmations(request_id,actor,record,data_hash,result)
     VALUES(job_id,actor,ticket.client_key,digest,outcome);
  END IF;
  RETURN outcome;
 END IF;
 $s$||marker);
END $migration$;
