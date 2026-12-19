-- Only new finalizations are checked. Never rewrite revisions, signatures or stored forms.
-- Keep the existing validator (phase arithmetic, dates, promissory notes and books)
-- and add invariants for new contracts before calling the original validator.
ALTER FUNCTION contract_private.validate_finance(uuid) RENAME TO validate_finance_v1;
REVOKE ALL ON FUNCTION contract_private.validate_finance_v1(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Limit the trusted source ID to the nested issue call. Hosted Postgres restricts
-- custom ALTER FUNCTION SET options. set_config(...,true) is transaction-local,
-- so restore the caller's value on success. Errors roll back the setting too.
DO $restore$
DECLARE
 definition text:=pg_get_functiondef('contract_private.reissue_from_trash(uuid,app.contracts,uuid)'::regprocedure);
 marker text:='outcome:=public.contract_archive(actor,''issue'',args);';
BEGIN
 IF array_length(string_to_array(definition,marker),1) IS DISTINCT FROM 2 THEN
   RAISE EXCEPTION 'Unexpected restore implementation';
 END IF;
 EXECUTE replace(definition,marker,$body$
 DECLARE previous_source text:=current_setting('contracts.restoring_history',true);
 BEGIN
  PERFORM set_config('contracts.restoring_history',source_id::text,true);
  outcome:=public.contract_archive(actor,'issue',args);
  PERFORM set_config('contracts.restoring_history',coalesce(previous_source,''),true);
 END;$body$);
END $restore$;

CREATE FUNCTION contract_private.validate_finance(rid uuid)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
 r app.revisions;
 f app.revision_finance;
 kind text;
 expected_date date;
BEGIN
 SELECT * INTO STRICT r FROM app.revisions WHERE id=rid;
 SELECT c.kind INTO STRICT kind FROM app.contracts c WHERE c.id=r.contract_id;
 PERFORM contract_private.validate_finance_v1(rid);
 IF kind='letter' OR r.state='finalized' THEN RETURN; END IF;
 SELECT * INTO STRICT f FROM app.revision_finance WHERE revision_id=rid;

 -- Permit only an exact financial replay within the same contract. Even setting
 -- the session flag alone does not grant an exception or allow new amounts.
 IF nullif(current_setting('contracts.restoring_history',true),'') IS NOT NULL AND EXISTS (
   SELECT FROM app.revisions prior JOIN app.revision_finance old ON old.revision_id=prior.id
    WHERE prior.id::text=current_setting('contracts.restoring_history',true)
    AND prior.contract_id=r.contract_id AND prior.state='finalized'
    AND prior.custom_fields-'verificationCodes'=r.custom_fields-'verificationCodes'
    AND to_jsonb(old)-'revision_id'=to_jsonb(f)-'revision_id'
    AND (SELECT jsonb_agg(jsonb_build_array(s.kind,s.amount,s.due_date) ORDER BY s.ordinal)
         FROM app.payment_schedule s WHERE s.revision_id=prior.id)
        IS NOT DISTINCT FROM
        (SELECT jsonb_agg(jsonb_build_array(s.kind,s.amount,s.due_date) ORDER BY s.ordinal)
         FROM app.payment_schedule s WHERE s.revision_id=rid)
 ) THEN RETURN; END IF;

 IF f.total<=0 THEN
   RAISE EXCEPTION 'contract total must be positive' USING ERRCODE='23514';
 END IF;
 IF f.mode='installment' AND (SELECT coalesce(sum(s.amount),0) FROM app.payment_schedule s
                             WHERE s.revision_id=rid)<>f.total THEN
   RAISE EXCEPTION 'installments must exactly match contract total' USING ERRCODE='23514';
 END IF;
 -- An unscheduled balance may still have no due date. An actual payment row may not.
 IF EXISTS (SELECT FROM app.payment_schedule s WHERE s.revision_id=rid AND s.due_date IS NULL) THEN
   RAISE EXCEPTION 'scheduled payment needs a date' USING ERRCODE='23514';
 END IF;
 IF f.initial_amount>0 THEN
   expected_date:=coalesce(nullif(r.custom_fields->>'depositDate','')::date,r.contract_date);
   IF f.initial_date IS DISTINCT FROM expected_date THEN
     RAISE EXCEPTION 'receipt date differs from document' USING ERRCODE='23514';
   END IF;
 END IF;
 IF EXISTS (
   SELECT FROM app.revision_parties p
   WHERE p.revision_id=rid AND (
      (p.role='guarantor' AND kind IN ('cash','external'))
      OR (p.role='seller' AND kind<>'external')
      OR (p.role='buyer' AND p.full_name IS DISTINCT FROM
          (r.custom_fields->>(CASE WHEN kind='external' THEN 'externalBuyer' ELSE 'buyer' END)))
   )
 ) THEN
   RAISE EXCEPTION 'party does not belong to this contract' USING ERRCODE='23514';
 END IF;
END $$;
REVOKE ALL ON FUNCTION contract_private.validate_finance(uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Unchanged membership rules. Compute the current user's ID once per statement.
ALTER POLICY employee_self ON app.employees USING (id=(SELECT auth.uid()) AND active);
ALTER POLICY membership_read ON app.company_memberships USING (
 contract_private.read_company(company_id) AND (employee_id=(SELECT auth.uid()) OR contract_private.admin_company(company_id)));
ALTER POLICY membership_read ON app.branch_memberships USING (
 contract_private.read_company(company_id) AND (employee_id=(SELECT auth.uid()) OR contract_private.admin_company(company_id)));

-- Restrict direct API grants only when this is the platform event trigger and
-- its owner permits it. Its execution by Postgres as a trigger is unchanged.
DO $permissions$
BEGIN
 IF EXISTS(SELECT FROM pg_proc WHERE oid=to_regprocedure('public.rls_auto_enable()')
   AND prorettype='event_trigger'::regtype AND pg_has_role(proowner,'USAGE')) THEN
   REVOKE EXECUTE ON FUNCTION public.rls_auto_enable() FROM PUBLIC,anon,authenticated;
 END IF;
END $permissions$;
