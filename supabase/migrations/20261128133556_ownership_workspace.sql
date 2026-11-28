ALTER TABLE app.company_memberships DROP CONSTRAINT company_memberships_department_check;
ALTER TABLE app.company_memberships ADD CONSTRAINT company_memberships_department_check
 CHECK(department IN ('sales','finance','contracts','agent') AND (department<>'agent' OR role='staff'));
DO $$ DECLARE src text; marker text:='dept NOT IN (''contracts'',''sales'',''finance'')'; BEGIN
 src:=pg_get_functiondef('contract_private.contract_staff_assignment(uuid,text,jsonb)'::regprocedure);
 IF strpos(src,marker)=0 THEN RAISE EXCEPTION 'Unexpected staff assignment definition'; END IF;
 EXECUTE replace(src,marker,'dept NOT IN (''contracts'',''sales'',''finance'',''agent'')');
 src:=pg_get_functiondef('contract_private.sales_form_op(uuid,text,jsonb)'::regprocedure);
 marker:='contract_private.contract_form_payload(f.data)-''formFees''';
 IF strpos(src,marker)=0 THEN RAISE EXCEPTION 'Unexpected conversion definition'; END IF;
 EXECUTE replace(src,marker,'contract_private.contract_form_payload(f.data)');
END $$;
CREATE OR REPLACE FUNCTION contract_private.read_company(c uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT contract_private.is_member(c,auth.uid()) AND contract_private.department(c,auth.uid())<>'agent'
$$;
CREATE FUNCTION contract_private.agent_membership_changed() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.active AND NEW.department='agent' THEN DELETE FROM contract_private.form_devices WHERE recipient=NEW.employee_id; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER agent_membership_changed AFTER INSERT OR UPDATE OF active,department ON app.company_memberships
 FOR EACH ROW EXECUTE FUNCTION contract_private.agent_membership_changed();
CREATE TABLE contract_private.province_agents(workspace uuid REFERENCES app.companies,branch_name text,name text NOT NULL CHECK(length(name)<=120),PRIMARY KEY(workspace,branch_name));
ALTER TABLE contract_private.province_agents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON contract_private.province_agents FROM PUBLIC,anon,authenticated,service_role;
ALTER TABLE public.ownership_qr ADD COLUMN ownership_letter boolean NOT NULL DEFAULT false, ADD COLUMN archive_removed_at timestamptz;
UPDATE public.ownership_qr SET details=jsonb_build_array(jsonb_build_object('key','buyer','label','المشتري','value',coalesce(buyer,'')),jsonb_build_object('key','vin','label','الشاصي','value',coalesce(vin,''))) WHERE details IS NULL;
UPDATE public.ownership_qr SET ownership_letter=true WHERE sheet_key IS NULL OR sheet_key ~ '/(0|12001)$';
-- Letter contents are private even when selected QR fields can be verified publicly.
CREATE TABLE contract_private.ownership_letter_content(
 id uuid PRIMARY KEY REFERENCES public.ownership_qr(id) ON DELETE CASCADE,
 fields jsonb NOT NULL CHECK(jsonb_typeof(fields)='array' AND jsonb_array_length(fields)<=24));
ALTER TABLE contract_private.ownership_letter_content ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON contract_private.ownership_letter_content FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX ownership_archive_scan ON public.ownership_qr(company,branch_id,issued_at DESC,id) WHERE ownership_letter;
CREATE OR REPLACE FUNCTION contract_private.guard_ownership_issue() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 NEW.ownership_letter:=NEW.ownership_letter OR NEW.sheet_key IS NULL OR NEW.sheet_key ~ '/(0|12001)$';
 IF NEW.issued_by IS NOT NULL AND NEW.ownership_letter AND NOT contract_private.can_transfer(
 (SELECT id FROM app.companies WHERE code=NEW.company AND active),NEW.issued_by) THEN RAISE insufficient_privilege; END IF;
 RETURN NEW;
END $$;
CREATE FUNCTION public.workspace_tools(actor uuid,action text,p jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c uuid; root_id uuid; dept text; item jsonb; result jsonb; private_fields jsonb; prior_fields jsonb; q public.ownership_qr;
BEGIN
 SELECT id INTO c FROM app.companies WHERE code=p->>'company' AND active;
 dept:=contract_private.department(c,actor);
 IF action='agent_gate' THEN
  RETURN to_jsonb(coalesce(dept='agent',false) OR EXISTS(SELECT FROM app.company_memberships m WHERE m.employee_id=actor AND m.active AND m.department='agent')
   AND NOT EXISTS(SELECT FROM app.company_memberships m WHERE m.employee_id=actor AND m.active AND m.department<>'agent'));
 END IF;
 IF dept IS NULL THEN RAISE insufficient_privilege; END IF;
 root_id:=contract_private.permission_scope(c);
 IF action='ownership_list' THEN
  IF dept NOT IN ('contracts','management','agent') THEN RAISE insufficient_privilege; END IF;
  RETURN coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.issued_at DESC,x.id) FROM (
   SELECT o.id,o.company,o.record_key AS record,b.name AS branch,o.issued_at,o.approved,o.revision,o.details||coalesce(l.fields,'[]'::jsonb) AS fields,
     contract_private.can_manage(co.id,b.id,actor) AND dept<>'agent' AS editable,
     (contract_private.can_manage(co.id,b.id,actor) OR contract_private.department(co.id,actor)='contracts') AND dept<>'agent' AS can_change
   FROM public.ownership_qr o LEFT JOIN contract_private.ownership_letter_content l ON l.id=o.id JOIN app.companies co ON co.code=o.company JOIN app.branches b ON b.id=o.branch_id AND b.company_id=co.id
   WHERE (nullif(p->>'branch','') IS NULL OR b.name=p->>'branch')
    AND (nullif(btrim(p->>'search'),'') IS NULL OR position(lower(left(btrim(p->>'search'),100)) IN lower(b.name||' '||coalesce((SELECT string_agg(f->>'value',' ') FROM jsonb_array_elements(o.details||coalesce(l.fields,'[]'::jsonb)) f),'')))>0)
    AND o.archive_removed_at IS NULL AND o.ownership_letter AND contract_private.permission_scope(co.id)=root_id AND contract_private.can_branch(co.id,b.id,actor)
    AND contract_private.department(co.id,actor) IN ('agent','contracts','management')
    AND (p->>'before' IS NULL OR o.issued_at<(p->>'before')::timestamptz OR (o.issued_at=(p->>'before')::timestamptz AND o.id>(p->>'cursor')::uuid))
   ORDER BY o.issued_at DESC,o.id LIMIT 25) x),'[]');
 ELSIF action='ownership_remove' THEN
  IF NOT contract_private.is_admin(c,actor) OR dept='agent' THEN RAISE insufficient_privilege; END IF;
  SELECT * INTO q FROM public.ownership_qr WHERE id=(p->>'id')::uuid AND company=p->>'company' AND ownership_letter AND archive_removed_at IS NULL FOR UPDATE;
  IF q.id IS NULL THEN RAISE insufficient_privilege; END IF;
  IF q.revision IS DISTINCT FROM (p->>'revision')::bigint THEN RAISE serialization_failure; END IF;
  UPDATE public.ownership_qr SET archive_removed_at=now(),approved=false,revision=revision+1 WHERE id=q.id;
  INSERT INTO app.audit_events(company_id,branch_id,actor_id,action,entity_type,entity_id,detail) VALUES(c,q.branch_id,actor,'ownership_remove','document_qr',q.id::text,jsonb_build_object('revision',q.revision+1,'was_approved',q.approved));
  RETURN 'true'::jsonb;
 ELSIF action='ownership_correct' THEN
  SELECT * INTO q FROM public.ownership_qr WHERE id=(p->>'id')::uuid AND ownership_letter AND archive_removed_at IS NULL FOR UPDATE;
  IF q.id IS NULL OR q.company<>p->>'company' OR dept='agent' OR NOT contract_private.can_manage(c,q.branch_id,actor) THEN RAISE insufficient_privilege; END IF;
  IF q.revision IS DISTINCT FROM (p->>'revision')::bigint THEN RAISE serialization_failure; END IF;
  SELECT fields INTO private_fields FROM contract_private.ownership_letter_content WHERE id=q.id;
  prior_fields:=q.details||coalesce(private_fields,'[]'::jsonb);
  IF jsonb_typeof(p->'values') IS DISTINCT FROM 'object' OR EXISTS(SELECT FROM jsonb_each(p->'values') a WHERE jsonb_typeof(a.value)<>'string' OR length(a.value#>>'{}')>2000 OR NOT EXISTS(SELECT FROM jsonb_array_elements(prior_fields) f WHERE f->>'key'=a.key)) THEN RAISE invalid_parameter_value; END IF;
  SELECT coalesce(jsonb_agg(CASE WHEN (p->'values')?(f->>'key') THEN f||jsonb_build_object('value',p->'values'->(f->>'key')) ELSE f END ORDER BY i),'[]'::jsonb) INTO result FROM jsonb_array_elements(q.details) WITH ORDINALITY t(f,i);
  IF private_fields IS NOT NULL THEN
   SELECT coalesce(jsonb_agg(CASE WHEN (p->'values')?(f->>'key') THEN f||jsonb_build_object('value',p->'values'->(f->>'key')) ELSE f END ORDER BY i),'[]'::jsonb) INTO private_fields FROM jsonb_array_elements(private_fields) WITH ORDINALITY t(f,i);
   UPDATE contract_private.ownership_letter_content SET fields=private_fields WHERE id=q.id;
  END IF;
  UPDATE public.ownership_qr SET details=result,revision=revision+1 WHERE id=q.id;
  INSERT INTO app.audit_events(company_id,branch_id,actor_id,action,entity_type,entity_id,detail) VALUES(c,q.branch_id,actor,'ownership_correct','document_qr',q.id::text,jsonb_build_object('before',prior_fields,'after',result||coalesce(private_fields,'[]'::jsonb),'revision',q.revision+1));
  RETURN jsonb_build_object('revision',q.revision+1);
 END IF;
 IF dept='agent' THEN RAISE insufficient_privilege; END IF;
 IF action='paper_fields' THEN
  RETURN coalesce((SELECT jsonb_object_agg(t.template_key,v.layout->'paperFields') FROM app.templates t
    CROSS JOIN LATERAL(SELECT layout FROM app.template_versions WHERE template_id=t.id ORDER BY version DESC LIMIT 1)v
    WHERE t.company_id=root_id AND t.template_key LIKE 'contract:%' AND v.layout?'paperFields'),'{}');
 ELSIF action='agent_directory_save' THEN
  IF NOT contract_private.is_admin(c,actor) THEN RAISE insufficient_privilege; END IF;
  IF jsonb_typeof(p->'agents') IS DISTINCT FROM 'array' OR jsonb_array_length(p->'agents')>256 THEN RAISE invalid_parameter_value; END IF;
  FOR item IN SELECT jsonb_array_elements(p->'agents') LOOP
    IF jsonb_typeof(item->'name') IS DISTINCT FROM 'string' OR NOT EXISTS(SELECT FROM app.branches WHERE company_id=c AND active AND name=item->>'branch') THEN RAISE invalid_parameter_value; END IF;
    INSERT INTO contract_private.province_agents VALUES(root_id,item->>'branch',btrim(item->>'name')) ON CONFLICT(workspace,branch_name) DO UPDATE SET name=EXCLUDED.name;
  END LOOP;
  INSERT INTO app.audit_events(company_id,actor_id,action,entity_type,entity_id) VALUES(c,actor,'agent_directory_save','companies',c::text);
 ELSIF action<>'agent_directory' THEN RAISE invalid_parameter_value;
 END IF;
 RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('branch',b.name,'name',coalesce(a.name,'')) ORDER BY b.name)
   FROM app.branches b LEFT JOIN contract_private.province_agents a ON a.workspace=root_id AND a.branch_name=b.name
   WHERE b.company_id=c AND b.active AND contract_private.can_branch(c,b.id,actor)),'[]');
END $$;
REVOKE ALL ON FUNCTION public.workspace_tools(uuid,text,jsonb),contract_private.agent_membership_changed() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.workspace_tools(uuid,text,jsonb) TO service_role;
