-- First publication sets the clock. An edit, approval or withdrawal never extends it.
CREATE FUNCTION contract_private.own_sales_edit(f contract_private.sales_forms, actor uuid)
RETURNS boolean LANGUAGE sql VOLATILE SET search_path='' AS $$
 SELECT coalesce(f.published IS NOT NULL AND f.removed_at IS NULL AND f.rejected_at IS NULL
   AND f.contract_key IS NULL AND clock_timestamp() < f.first_release + interval '2 hours'
   AND contract_private.department(f.company_id,actor)='sales'
   AND (f.author=actor OR f.data->>'formSellerId'=actor::text), false)
$$;
REVOKE ALL ON FUNCTION contract_private.own_sales_edit(contract_private.sales_forms,uuid)
 FROM PUBLIC,anon,authenticated,service_role;

DO $migration$
DECLARE src text; before_edit text; old_text text; new_text text;
BEGIN
 src:=replace(pg_get_functiondef('contract_private.sales_before_inbox(uuid,text,jsonb)'::regprocedure),chr(13),'');
 FOR old_text,new_text IN SELECT * FROM (VALUES
  ($a$'can_withdraw',contract_private.department(src.id,actor)='sales' AND (f.author=actor OR f.data->>'formSellerId'=actor::text) AND f.rejected_at IS NULL AND f.contract_key IS NULL AND clock_timestamp()<f.first_release+interval '30 minutes'$a$,
   $b$'can_withdraw',contract_private.own_sales_edit(f,actor),'can_edit_own',contract_private.own_sales_edit(f,actor),'edit_until',f.first_release+interval '2 hours'$b$),
  ($a$contract_private.department(src.id,actor)<>'sales' OR (f.author<>actor AND coalesce(f.data->>'formSellerId','')<>actor::text)
    OR f.rejected_at IS NOT NULL OR f.contract_key IS NOT NULL OR clock_timestamp()>=f.first_release+interval '30 minutes'$a$,
   $b$NOT contract_private.own_sales_edit(f,actor)$b$),
  ($a$AND clock_timestamp()>=f.first_release+interval '30 minutes'$a$,$b$AND clock_timestamp()>=f.first_release+interval '2 hours'$b$),
  ($a$ELSIF action='form_correct' AND NOT(admin_ok OR (mgr AND f.rejected_at IS NOT NULL)) THEN RAISE insufficient_privilege;$a$,
   $b$ELSIF action='form_correct' AND NOT(admin_ok OR (mgr AND f.rejected_at IS NOT NULL)) THEN
    IF NOT contract_private.own_sales_edit(f,actor) THEN
     IF (f.author=actor OR f.data->>'formSellerId'=actor::text) AND contract_private.department(src.id,actor)='sales'
        AND f.rejected_at IS NULL AND f.contract_key IS NULL AND clock_timestamp()>=f.first_release+interval '2 hours'
     THEN RAISE EXCEPTION USING ERRCODE='P3002',MESSAGE='Sales editing window expired'; END IF;
     RAISE insufficient_privilege;
    END IF;
    IF nullif(p#>>'{data,formSellerId}','') IS DISTINCT FROM nullif(f.data->>'formSellerId','') THEN RAISE insufficient_privilege; END IF;$b$),
  ($a$SET data=p->'data'||jsonb_build_object('companyId',src.code),rejected_at=NULL$a$,
   $b$SET data=p->'data'||jsonb_build_object('companyId',src.code),republished_at=clock_timestamp(),rejected_at=NULL$b$)
 ) pairs LOOP
  before_edit:=src;src:=replace(src,old_text,new_text);
  IF before_edit=src THEN RAISE EXCEPTION 'Sales workflow changed at %',left(old_text,60); END IF;
 END LOOP;
 EXECUTE src;
END $migration$;

-- Carry the recorded salesperson from an approved form into the contract editor.
DO $$ DECLARE src text; marker text:='contract_private.contract_form_payload(f.data)'; BEGIN
 src:=pg_get_functiondef('contract_private.sales_form_op(uuid,text,jsonb)'::regprocedure);
 IF strpos(src,marker)=0 THEN RAISE EXCEPTION 'Missing form conversion'; END IF;
 EXECUTE replace(src,marker,$q$(contract_private.contract_form_payload(f.data) || jsonb_strip_nulls(jsonb_build_object(
 'formSellerId',coalesce(nullif(f.data->>'formSellerId',''),CASE WHEN contract_private.department(f.company_id,f.author)='sales' THEN f.author::text END),
 'formSellerName',coalesce(f.author_label,CASE WHEN contract_private.department(f.company_id,f.author)='sales' THEN (SELECT e.display_name FROM app.employees e WHERE e.id=f.author) END))))$q$);
END $$;

-- Autosave is allowed before selection. Validate against live branch membership on publication.
CREATE FUNCTION contract_private.require_published_seller() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF NEW.published IS NOT NULL AND OLD.published IS NULL AND contract_private.department(NEW.company_id,NEW.author)='contracts'
   AND NOT EXISTS(SELECT FROM contract_private.branch_sellers(NEW.company_id,NEW.branch_id) s WHERE s.id::text=NEW.data->>'formSellerId')
 THEN RAISE EXCEPTION USING ERRCODE='P3003',MESSAGE='Choose an active salesperson in this branch'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION contract_private.require_published_seller() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER require_published_seller BEFORE UPDATE OF published ON contract_private.sales_forms
 FOR EACH ROW EXECUTE FUNCTION contract_private.require_published_seller();

-- Enforce for direct contracts as well as forms. The existing archive RPC still authorizes
-- and locks the reservation, validates the revision and commits issuance atomically.
DO $migration$ DECLARE src text; marker text:='result:=contract_private.archive_before_form_publication(actor,action,p);';
BEGIN
 src:=pg_get_functiondef('public.contract_archive(uuid,text,jsonb)'::regprocedure);
 IF strpos(src,marker)=0 OR strpos(src,'data:=form.data;')=0 THEN RAISE EXCEPTION 'Unexpected archive function'; END IF;
 src:=replace(src,marker,$body$
 IF action='issue' AND coalesce(p#>>'{data,standaloneBook}','') IN ('','false') THEN
  DECLARE co uuid; br uuid; seller record;
  BEGIN
   SELECT r.company_id,r.branch_id INTO co,br FROM contract_private.reservations r JOIN app.companies c ON c.id=r.company_id
   WHERE c.active AND c.code=p->>'company' AND r.client_key=p->>'record';
   IF contract_private.department(co,actor)='contracts' AND contract_private.can_branch(co,br,actor) THEN
    SELECT s.id,s.name INTO seller FROM contract_private.branch_sellers(co,br) s WHERE s.id::text=p#>>'{data,formSellerId}';
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P3003',MESSAGE='Choose an active salesperson in this branch'; END IF;
    p:=jsonb_set(p,'{data,formSellerName}',to_jsonb(seller.name));
    IF data IS NOT NULL THEN data:=data || jsonb_build_object('formSellerId',seller.id); END IF;
   END IF;
  END;
 END IF;
 result:=contract_private.archive_before_form_publication(actor,action,p);$body$);
 EXECUTE replace(src,'data:=form.data;', $body$data:=form.data || jsonb_strip_nulls(jsonb_build_object('formSellerId',p#>>'{data,formSellerId}'));$body$);
END $migration$;
