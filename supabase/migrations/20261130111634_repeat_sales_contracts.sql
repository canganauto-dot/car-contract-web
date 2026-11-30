-- The form's original contract_key stays available to existing clients.
CREATE TABLE contract_private.repeat_contracts (
 client_key text PRIMARY KEY REFERENCES contract_private.reservations,
 form_id uuid NOT NULL REFERENCES contract_private.sales_forms,
 source_revision uuid NOT NULL REFERENCES app.revisions,
 approved_terms jsonb, approved_at timestamptz, pending_terms jsonb
);
CREATE INDEX repeat_contracts_form ON contract_private.repeat_contracts(form_id);
ALTER TABLE contract_private.repeat_contracts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON contract_private.repeat_contracts FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION contract_private.keep_repeat_branch() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF EXISTS(SELECT FROM contract_private.repeat_contracts WHERE client_key=OLD.client_key) THEN RAISE insufficient_privilege; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION contract_private.keep_repeat_branch() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER keep_repeat_branch BEFORE UPDATE OF company_id,branch_id ON contract_private.reservations
 FOR EACH ROW WHEN ((OLD.company_id,OLD.branch_id) IS DISTINCT FROM (NEW.company_id,NEW.branch_id))
 EXECUTE FUNCTION contract_private.keep_repeat_branch();

-- Treat digit scripts, case in VINs and price grouping as presentation.
CREATE FUNCTION contract_private.repeat_terms(d jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
 WITH fields AS (
  SELECT jsonb_object_agg(key,to_jsonb(btrim(translate(coalesce(d->>key,''),'٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹','01234567890123456789')))) v
  FROM unnest(ARRAY['buyer','buyerId','externalBuyer','externalBuyerId','externalBuyerCompany','vin','car','plate','model','color',
    'oldVin','oldCar','oldPlate','oldModel','oldColor','total']) key
 ), normalized AS (
  SELECT v,regexp_replace(v->>'total','[[:space:],،٬]','','g') price FROM fields
 )
 SELECT jsonb_strip_nulls(jsonb_build_object(
  'buyer',CASE WHEN d->>'contractType'='external' THEN coalesce(nullif(v->>'externalBuyer',''),v->>'buyer') ELSE v->>'buyer' END,
  'identity',CASE WHEN d->>'contractType'='external' THEN coalesce(nullif(v->>'externalBuyerId',''),v->>'buyerId') ELSE v->>'buyerId' END,
  'buyerCompany',CASE WHEN d->>'contractType'='external' THEN nullif(v->>'externalBuyerCompany','') END,
  'vehicle',CASE WHEN v->>'vin'<>'' THEN to_jsonb(upper(v->>'vin')) ELSE jsonb_build_array(v->>'car',v->>'model',v->>'color',v->>'plate') END,
  'exchangeVehicle',CASE WHEN d->>'contractType'='exchange' THEN CASE WHEN v->>'oldVin'<>'' THEN to_jsonb(upper(v->>'oldVin'))
    ELSE jsonb_build_array(v->>'oldCar',v->>'oldModel',v->>'oldColor',v->>'oldPlate') END END,
  'price',CASE WHEN price ~ '^([0-9]+|[0-9]{1,3}(\.[0-9]{3})+)$' THEN coalesce(nullif(ltrim(replace(price,'.',''),'0'),''),'0') ELSE price END,
  'exchangePayer',CASE WHEN d->>'contractType'='exchange' THEN coalesce(nullif(d->>'exchangePayer',''),'1') END
 )) FROM normalized
$$;

CREATE FUNCTION public.repeat_contract(actor uuid,action text,p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE f contract_private.sales_forms; link contract_private.repeat_contracts; src app.revisions;
 co uuid; branch text; rec text:=p->>'record'; target text; label text; payload jsonb; terms jsonb; manager boolean; clerk boolean;
BEGIN
 SELECT id INTO co FROM app.companies WHERE code=p->>'company' AND active;
 SELECT s.* INTO f FROM contract_private.sales_forms s
 WHERE s.id=(p->>'id')::uuid AND s.company_id=co AND s.published IS NOT NULL AND s.approved IS NOT NULL
  AND s.rejected_at IS NULL AND s.removed_at IS NULL AND contract_private.can_branch(co,s.branch_id,actor) FOR UPDATE;
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 SELECT name INTO branch FROM app.branches WHERE id=f.branch_id AND active;
 manager:=contract_private.can_manage(co,f.branch_id,actor);
 clerk:=contract_private.can_transfer(co,actor);
 IF branch IS NULL OR NOT (clerk OR manager) THEN RAISE insufficient_privilege; END IF;
 IF action='repeat_list' THEN
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('record',r.client_key,'number',r.label,
   'revision',c.current_revision_id,'mine',w.draft_owner=actor AND w.draft IS NOT NULL,
   'pending',CASE WHEN manager AND w.draft IS NOT NULL THEN l.pending_terms END) ORDER BY r.ordinal)
   FROM contract_private.reservations r JOIN contract_private.workspace_records w USING(client_key)
   LEFT JOIN contract_private.repeat_contracts l USING(client_key) LEFT JOIN app.contracts c USING(client_key)
   WHERE (r.client_key=f.contract_key OR l.form_id=f.id) AND r.company_id=co AND r.branch_id=f.branch_id
    AND c.archive_removed_at IS NULL AND ((clerk AND (c.current_revision_id IS NOT NULL OR (w.draft IS NOT NULL AND w.draft_owner=actor)))
     OR (manager AND w.draft IS NOT NULL AND l.pending_terms IS NOT NULL))),'[]');
 END IF;
 PERFORM contract_private.authorize_write(co,f.branch_id,actor,action='repeat_approve');
 IF action='repeat_create' AND clerk THEN
  SELECT rev.* INTO src FROM app.contracts c JOIN app.revisions rev ON rev.id=c.current_revision_id
   LEFT JOIN contract_private.repeat_contracts l ON l.client_key=c.client_key
   WHERE (c.client_key=f.contract_key OR l.form_id=f.id) AND c.client_key=rec AND c.company_id=co AND c.branch_id=f.branch_id
    AND c.archive_removed_at IS NULL AND c.kind<>'letter' AND rev.state='finalized' AND rev.id=(p->>'revision')::uuid FOR SHARE OF c;
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
  IF (p->>'request')::uuid IS NULL THEN RAISE invalid_parameter_value; END IF;
  target:='contract-'||md5(jsonb_build_array(actor,f.id,src.id,(p->>'request')::uuid)::text)::uuid::text;
  IF EXISTS(SELECT FROM contract_private.repeat_contracts WHERE client_key=target) THEN RETURN to_jsonb(target); END IF;
  label:=public.contract_number(actor,jsonb_build_object('company',p->>'company','branch',branch,'record',target,'mode','claim'))->>'number';
  terms:=contract_private.repeat_terms(src.custom_fields);
  SELECT * INTO link FROM contract_private.repeat_contracts WHERE client_key=rec;
  INSERT INTO contract_private.repeat_contracts(client_key,form_id,source_revision,approved_terms,approved_at)
   VALUES(target,f.id,src.id,CASE WHEN (terms=contract_private.repeat_terms(f.data)
     AND coalesce(nullif(terms->>'buyer',''),terms->>'buyerCompany') IS NOT NULL AND terms->>'price' ~ '^[0-9]+$'
     AND terms->'vehicle'<>'["","","",""]'::jsonb
     AND coalesce(terms->'exchangeVehicle'<>'["","","",""]'::jsonb,true))
     OR (link.approved_at=f.approved AND terms=link.approved_terms) THEN terms END,f.approved);
  payload:=(src.custom_fields - ARRAY['signedFile','customerPhoto','verificationCodes','pendingQr','transferExcluded','updatedAt','numberRequest',
    'manualContractDate','manualContractTime','numberUnconfirmed','offlineNumber']) ||
    jsonb_build_object('recordId',target,'repeatFormId',f.id,'number',label,'numberBranch',branch,'companyId',p->>'company','initialCompanyId',p->>'company');
  PERFORM public.contract_archive(actor,'draft',jsonb_build_object('record',target,'company',p->>'company','version',0,'data',payload));
  INSERT INTO app.audit_events(company_id,branch_id,actor_id,action,entity_type,entity_id,detail)
   VALUES(co,f.branch_id,actor,action,'reservations',target,jsonb_build_object('form',f.id,'sourceRevision',src.id));
  RETURN to_jsonb(target);
 END IF;
 SELECT l.* INTO link FROM contract_private.repeat_contracts l JOIN contract_private.reservations r USING(client_key)
  LEFT JOIN app.contracts c USING(client_key) WHERE l.form_id=f.id AND l.client_key=rec AND r.company_id=co AND r.branch_id=f.branch_id
  AND c.archive_removed_at IS NULL FOR UPDATE OF l;
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 IF action='repeat_approve' AND manager THEN
  IF link.pending_terms IS NULL OR link.pending_terms IS DISTINCT FROM p->'terms' OR NOT EXISTS(
   SELECT FROM contract_private.workspace_records WHERE client_key=rec AND draft IS NOT NULL) THEN RAISE SQLSTATE 'PT409'; END IF;
  UPDATE contract_private.repeat_contracts SET approved_terms=pending_terms,approved_at=f.approved,pending_terms=NULL WHERE client_key=rec;
  INSERT INTO app.audit_events(company_id,branch_id,actor_id,action,entity_type,entity_id,detail)
   VALUES(co,f.branch_id,actor,action,'reservations',rec,jsonb_build_object('form',f.id,'terms',link.pending_terms));
  RETURN 'true';
 END IF;
 IF action NOT IN ('repeat_check','repeat_issue') OR NOT clerk OR jsonb_typeof(p->'data') IS DISTINCT FROM 'object'
  OR NOT EXISTS(SELECT FROM contract_private.workspace_records w JOIN contract_private.reservations r USING(client_key)
   WHERE w.client_key=rec AND (w.draft_owner=actor OR (w.draft IS NULL AND (r.assigned_by=actor OR manager)))) THEN RAISE insufficient_privilege; END IF;
 terms:=contract_private.repeat_terms(p->'data');
 IF link.approved_terms=terms AND link.approved_at=f.approved THEN RETURN 'true'; END IF;
 IF action='repeat_issue' THEN RAISE SQLSTATE 'P4031' USING MESSAGE='Repeat contract needs approval'; END IF;
 UPDATE contract_private.repeat_contracts SET pending_terms=terms WHERE client_key=rec AND pending_terms IS DISTINCT FROM terms;
 RETURN 'false';
END $$;

ALTER FUNCTION public.contract_archive(uuid,text,jsonb) RENAME TO archive_before_repeat;
ALTER FUNCTION public.archive_before_repeat(uuid,text,jsonb) SET SCHEMA contract_private;
REVOKE ALL ON FUNCTION contract_private.archive_before_repeat(uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.contract_archive(actor uuid,action text,p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE form uuid; result jsonb;
BEGIN
 IF action IN ('draft','issue') THEN
  SELECT form_id INTO form FROM contract_private.repeat_contracts WHERE client_key=p->>'record';
  IF form IS NOT NULL THEN
   IF NOT EXISTS(SELECT FROM contract_private.sales_forms s JOIN contract_private.reservations r
     ON r.company_id=s.company_id AND r.branch_id=s.branch_id WHERE s.id=form AND r.client_key=p->>'record')
    OR coalesce(p#>>'{data,standaloneBook}','') NOT IN ('','false') THEN RAISE insufficient_privilege; END IF;
   p:=jsonb_set(p,'{data,repeatFormId}',to_jsonb(form));
   IF action='issue' THEN PERFORM public.repeat_contract(actor,'repeat_issue',p||jsonb_build_object('id',form)); END IF;
  ELSIF nullif(p#>>'{data,repeatFormId}','') IS NOT NULL THEN RAISE insufficient_privilege;
  END IF;
 END IF;
 result:=contract_private.archive_before_repeat(actor,action,p);
 IF action='issue' AND form IS NOT NULL THEN
  UPDATE contract_private.repeat_contracts SET pending_terms=NULL WHERE client_key=p->>'record' AND pending_terms IS NOT NULL;
 END IF;
 IF action='read' THEN
  SELECT s.id INTO form FROM app.contracts c JOIN app.companies co ON co.id=c.company_id
   LEFT JOIN contract_private.repeat_contracts l USING(client_key)
   JOIN contract_private.sales_forms s ON s.id=l.form_id OR s.contract_key=c.client_key
   WHERE c.client_key=p->>'record' AND co.code=p->>'company' AND s.company_id=co.id AND s.branch_id=c.branch_id
    AND s.approved IS NOT NULL AND s.published IS NOT NULL AND s.rejected_at IS NULL AND s.removed_at IS NULL
    AND c.current_revision_id=(p->>'revision')::uuid AND c.kind<>'letter' AND contract_private.can_transfer(co.id,actor);
  IF form IS NOT NULL THEN result:=result||jsonb_build_object('repeatFormId',form); END IF;
 END IF;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION contract_private.repeat_terms(jsonb),public.repeat_contract(uuid,text,jsonb),public.contract_archive(uuid,text,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.repeat_contract(uuid,text,jsonb),public.contract_archive(uuid,text,jsonb) TO service_role;

-- A cached client also verifies the number before printing. Fail closed if it
-- does not supply the deal it is about to print. A pending request must commit.
ALTER FUNCTION public.contract_number(uuid,jsonb) RENAME TO number_before_repeat;
ALTER FUNCTION public.number_before_repeat(uuid,jsonb) SET SCHEMA contract_private;
REVOKE ALL ON FUNCTION contract_private.number_before_repeat(uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.contract_number(actor uuid,p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE form uuid; allowed boolean:=true; result jsonb;
BEGIN
 IF p->>'mode'='verify' THEN
  SELECT form_id INTO form FROM contract_private.repeat_contracts WHERE client_key=p->>'record';
  IF form IS NOT NULL THEN
   IF jsonb_typeof(p->'deal') IS DISTINCT FROM 'object' THEN RAISE SQLSTATE 'P4031'; END IF;
   allowed:=(public.repeat_contract(actor,'repeat_check',jsonb_build_object('id',form,'company',p->>'company','record',p->>'record','data',p->'deal')))::boolean;
  END IF;
 END IF;
 result:=contract_private.number_before_repeat(actor,p);
 IF NOT allowed THEN
  PERFORM set_config('response.status','409',true);
  RETURN jsonb_build_object('code','repeat_pending');
 END IF;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.contract_number(uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.contract_number(uuid,jsonb) TO service_role;
