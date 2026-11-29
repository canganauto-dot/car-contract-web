-- The deployed single-argument move remains available to older cached clients.
ALTER FUNCTION public.sales_forms(uuid,text,jsonb) RENAME TO sales_forms_before_company_switch;
ALTER FUNCTION public.sales_forms_before_company_switch(uuid,text,jsonb) SET SCHEMA contract_private;
REVOKE ALL ON FUNCTION contract_private.sales_forms_before_company_switch(uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.sales_forms(actor uuid,action text,p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 src app.companies; dst app.companies; b app.branches; dest_branch app.branches;
 reservation contract_private.reservations; target text; label text; payload jsonb:=p->'data';
 expected bigint; did_copy boolean:=false; audit_change boolean; receipt jsonb; request_id uuid;
BEGIN
 IF action IS DISTINCT FROM 'move_contract' OR NOT (p?'changeId') THEN
  RETURN contract_private.sales_forms_before_company_switch(actor,action,p);
 END IF;
 request_id:=(p->>'changeId')::uuid;
 expected:=(p->>'version')::bigint;
 IF request_id IS NULL OR expected IS NULL OR expected<0 OR jsonb_typeof(payload) IS DISTINCT FROM 'object'
  OR payload->>'recordId' IS DISTINCT FROM p->>'record' OR coalesce(length(p->>'record'),0) NOT BETWEEN 1 AND 100 THEN
  RAISE invalid_parameter_value;
 END IF;
 SELECT * INTO src FROM app.companies WHERE code=p->>'company' AND active;
 SELECT * INTO dst FROM app.companies WHERE code=p->>'destination' AND active;
 IF src.id IS NULL OR dst.id IS NULL OR actor IS NULL OR (src.id<>dst.id AND NOT (src.shared_brand AND dst.shared_brand))
  OR NOT contract_private.can_transfer(src.id,actor) OR NOT contract_private.can_transfer(dst.id,actor) THEN
  RAISE insufficient_privilege;
 END IF;
 SELECT * INTO b FROM app.branches WHERE company_id=src.id AND name=payload->>'numberBranch' AND active;
 SELECT * INTO dest_branch FROM app.branches WHERE company_id=dst.id AND code=b.code AND name=b.name AND active;
 IF b.id IS NULL OR dest_branch.id IS NULL THEN RAISE insufficient_privilege; END IF;
 PERFORM contract_private.authorize_write(src.id,b.id,actor,false);
 PERFORM contract_private.authorize_write(dst.id,dest_branch.id,actor,false);
 target:=p->>'record';
 -- Take the numbering lock before the reservation, matching number_request.
 INSERT INTO contract_private.branch_serials(branch_name,offline) VALUES(b.name,false) ON CONFLICT DO NOTHING;
 PERFORM 1 FROM contract_private.branch_serials WHERE branch_name=b.name AND NOT offline FOR UPDATE;
 SELECT * INTO reservation FROM contract_private.reservations WHERE client_key=target FOR UPDATE;
 audit_change:=reservation.client_key IS NULL OR reservation.company_id<>dst.id;
 IF reservation.client_key IS NULL THEN
  IF expected<>0 OR coalesce(payload->>'number','')<>'' OR coalesce((payload->>'offlineNumber')::boolean,false) THEN
   RAISE SQLSTATE 'PT409' USING MESSAGE='Missing document reservation';
  END IF;
 ELSIF (reservation.company_id,reservation.branch_id) NOT IN ((src.id,b.id),(dst.id,dest_branch.id)) THEN
  RAISE insufficient_privilege;
 ELSIF reservation.issued THEN
  IF reservation.company_id<>src.id OR NOT EXISTS(SELECT FROM app.contracts c JOIN app.revisions r ON r.id=c.current_revision_id
    WHERE c.client_key=target AND c.company_id=src.id AND c.branch_id=b.id AND c.archive_removed_at IS NULL AND r.state='finalized') THEN
   RAISE insufficient_privilege;
  END IF;
  -- Stable on retry, distinct for different documents, actors and switch requests.
  target:='contract-'||md5(jsonb_build_array(actor,target,dst.id,request_id)::text)::uuid::text;
  audit_change:=NOT EXISTS(SELECT FROM contract_private.reservations WHERE client_key=target);
  expected:=0; did_copy:=true;
 ELSE
  IF reservation.assigned_by<>actor OR EXISTS(SELECT FROM contract_private.workspace_records w WHERE w.client_key=target
    AND w.draft IS NOT NULL AND w.draft_owner IS DISTINCT FROM actor) THEN RAISE insufficient_privilege; END IF;
  IF coalesce(payload->>'number','') NOT IN ('',reservation.label) THEN RAISE SQLSTATE 'PT409' USING MESSAGE='Document number changed'; END IF;
  IF src.id=dst.id THEN
   audit_change:=EXISTS(SELECT FROM contract_private.workspace_records WHERE client_key=target
    AND coalesce(draft->>'bookNoCompany','false') IS DISTINCT FROM coalesce(payload->>'bookNoCompany','false'));
  ELSE
   UPDATE contract_private.reservations SET company_id=dst.id,branch_id=dest_branch.id WHERE client_key=target AND company_id=src.id;
  END IF;
  label:=reservation.label;
 END IF;
 IF label IS NULL THEN
  label:=public.contract_number(actor,jsonb_build_object('company',dst.code,'branch',dest_branch.name,'record',target,'mode','claim'))->>'number';
  IF NOT EXISTS(SELECT FROM contract_private.reservations WHERE client_key=target AND assigned_by=actor AND NOT issued
    AND company_id=dst.id AND branch_id=dest_branch.id) THEN RAISE SQLSTATE 'PT409' USING MESSAGE='Copy already issued'; END IF;
 END IF;
 payload:=(payload-'signedFile'-'transferExcluded')||jsonb_build_object('recordId',target,'companyId',dst.code,'initialCompanyId',dst.code,
  'numberBranch',dest_branch.name,'number',label,'numberUnconfirmed',false,'numberRequest','','offlineNumber',CASE WHEN did_copy THEN false ELSE coalesce(reservation.offline,false) END,
  'verificationCodes','{}'::jsonb,'pendingQr','[]'::jsonb);
 receipt:=public.contract_archive(actor,'draft',jsonb_build_object('company',dst.code,'record',target,'data',payload,'version',expected));
 IF audit_change THEN
  INSERT INTO app.audit_events(company_id,branch_id,actor_id,action,entity_type,entity_id,request_id,detail)
   VALUES(dst.id,dest_branch.id,actor,'switch_document_company','reservations',target,request_id::text,
    jsonb_build_object('previousCompany',src.code,'originalRecord',p->>'record','copied',did_copy));
 END IF;
 RETURN jsonb_build_object('record',target,'company',dst.code,'branch',dest_branch.name,'number',label,'version',receipt->'version','copied',did_copy,'offlineNumber',payload->'offlineNumber');
END $$;
REVOKE ALL ON FUNCTION public.sales_forms(uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.sales_forms(uuid,text,jsonb) TO service_role;
