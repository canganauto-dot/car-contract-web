BEGIN;

CREATE TABLE contract_private.branch_document_defaults (
 branch_id uuid PRIMARY KEY REFERENCES app.branches(id) ON DELETE CASCADE,
 rules jsonb NOT NULL CHECK(jsonb_typeof(rules)='object'),
 version bigint NOT NULL CHECK(version>0)
);
CREATE TABLE contract_private.staff_document_overrides (
 branch_id uuid REFERENCES app.branches(id) ON DELETE CASCADE,
 employee_id uuid REFERENCES app.employees(id) ON DELETE CASCADE,
 rules jsonb NOT NULL CHECK(jsonb_typeof(rules)='object'),
 version bigint NOT NULL CHECK(version>0),
 PRIMARY KEY(branch_id,employee_id)
);
ALTER TABLE contract_private.branch_document_defaults ENABLE ROW LEVEL SECURITY;
ALTER TABLE contract_private.staff_document_overrides ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON contract_private.branch_document_defaults,contract_private.staff_document_overrides
 FROM PUBLIC,anon,authenticated,service_role;

-- Trading names use the same policy for the same operational branch.
CREATE FUNCTION contract_private.policy_branch(branch uuid) RETURNS uuid
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT root.id FROM app.branches b JOIN app.branches root ON root.code=b.code
 AND root.company_id=contract_private.permission_scope(b.company_id) WHERE b.id=branch
$$;

CREATE FUNCTION contract_private.branch_document_rules(branch uuid, actor uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT jsonb_build_object('defaults',coalesce(d.rules,'{}'),'overrides',coalesce(e.rules,'{}'))
 FROM (SELECT contract_private.policy_branch(branch) id) root
 LEFT JOIN contract_private.branch_document_defaults d ON d.branch_id=root.id
 LEFT JOIN contract_private.staff_document_overrides e ON e.branch_id=root.id AND e.employee_id=actor
$$;

CREATE FUNCTION contract_private.document_rule(rules jsonb, specific text, base text, category text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT coalesce((rules#>>ARRAY['overrides',specific])::boolean,(rules#>>ARRAY['overrides',base])::boolean,
  (rules#>>ARRAY['overrides',category])::boolean,(rules#>>ARRAY['defaults',specific])::boolean,
  (rules#>>ARRAY['defaults',base])::boolean,(rules#>>ARRAY['defaults',category])::boolean,true)
$$;

CREATE FUNCTION contract_private.has_document_archive(company uuid,branch uuid,actor uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce(contract_private.can_branch(company,branch,actor) AND (
  contract_private.is_admin(company,actor) OR (
   contract_private.department(company,actor) IN ('contracts','management') AND
   contract_private.document_rule(contract_private.branch_document_rules(branch,actor),'archive',NULL,NULL)
  )),false)
$$;

CREATE FUNCTION contract_private.can_issue_document(company uuid,branch uuid,actor uuid,data jsonb) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE contract_type text:=data->>'contractType'; book text:=data->>'standaloneBook'; template text:=nullif(data->>'templateId','');
 specific text; base text; rules jsonb;
BEGIN
 IF NOT contract_private.can_branch(company,branch,actor) OR
  coalesce(contract_private.department(company,actor),'') NOT IN ('contracts','management') THEN RETURN false; END IF;
 IF contract_private.is_admin(company,actor) THEN RETURN true; END IF;
 rules:=contract_private.branch_document_rules(branch,actor);
 IF coalesce(book,'') NOT IN ('','false') THEN
  IF book !~ '^[0-9]{1,16}$' THEN RETURN false; END IF;
  RETURN contract_private.document_rule(rules,'book:'||book,NULL,'books');
 END IF;
 IF coalesce(contract_type,'') NOT IN ('cash','installment','exchange','external') THEN RETURN false; END IF;
 base:='contract:'||contract_type;
 -- Restrict a custom exception to the approved template and its real base type.
 IF template ~ '^template-[A-Za-z0-9_-]{1,110}$' AND EXISTS(
  SELECT FROM app.templates t JOIN LATERAL (
   SELECT v.layout FROM app.template_versions v WHERE v.template_id=t.id ORDER BY v.version DESC LIMIT 1
  ) v ON true
  CROSS JOIN LATERAL jsonb_array_elements(coalesce(v.layout->'contractTemplates','[]')) k
  WHERE t.company_id=contract_private.permission_scope(company) AND t.template_key='contract:'||template
   AND k->>'id'=template AND k->>'baseType'=contract_type
 ) THEN specific:='contract:'||template; END IF;
 RETURN contract_private.document_rule(rules,specific,base,'contracts');
END $$;

CREATE FUNCTION public.branch_document_permissions(actor uuid,action text,p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE company uuid; requested app.branches; branch uuid; target uuid:=(p->>'employee')::uuid;
 rules jsonb:=p->'rules'; current_rules jsonb; version bigint; wanted bigint:=(p->>'version')::bigint;
BEGIN
 SELECT c.id INTO company FROM app.companies c WHERE c.code=p->>'company' AND c.active;
 IF actor IS NULL OR NOT contract_private.is_admin(company,actor) THEN RAISE insufficient_privilege; END IF;
 SELECT * INTO requested FROM app.branches b WHERE b.company_id=company AND b.id=(p->>'branch')::uuid AND b.active;
 branch:=contract_private.policy_branch(requested.id);
 IF branch IS NULL OR NOT contract_private.is_admin(contract_private.permission_scope(company),actor) THEN RAISE insufficient_privilege; END IF;
 IF target IS NOT NULL AND (NOT contract_private.can_branch(company,requested.id,target) OR
  contract_private.is_admin(company,target) OR coalesce(contract_private.department(company,target),'') NOT IN ('contracts','management')) THEN
   RAISE insufficient_privilege;
 END IF;
 IF action NOT IN ('document_permissions_get','document_permissions_save') THEN RAISE invalid_parameter_value; END IF;
 IF action='document_permissions_save' THEN
  IF jsonb_typeof(rules) IS DISTINCT FROM 'object' OR pg_column_size(rules)>24000 OR wanted IS NULL OR wanted<0 THEN RAISE invalid_parameter_value; END IF;
  IF EXISTS(SELECT FROM jsonb_each(rules) j WHERE jsonb_typeof(j.value) IS DISTINCT FROM 'boolean'
   OR j.key !~ '^(archive|contracts|books|contract:(cash|installment|exchange|external|template-[A-Za-z0-9_-]{1,110})|book:[0-9]{1,16})$')
  THEN RAISE invalid_parameter_value; END IF;
  -- Serialize changes from different brand views and reject stale updates.
  PERFORM 1 FROM app.branches b WHERE b.id=branch FOR UPDATE;
 END IF;
 IF target IS NULL THEN
  SELECT d.rules,d.version INTO current_rules,version FROM contract_private.branch_document_defaults d WHERE d.branch_id=branch;
 ELSE
  SELECT e.rules,e.version INTO current_rules,version FROM contract_private.staff_document_overrides e WHERE e.branch_id=branch AND e.employee_id=target;
 END IF;
 version:=coalesce(version,0);
 IF action='document_permissions_save' THEN
  IF version<>wanted THEN RAISE SQLSTATE 'PT409' USING MESSAGE='Branch document permissions have changed'; END IF;
  version:=version+1;
  IF target IS NULL THEN
   INSERT INTO contract_private.branch_document_defaults VALUES(branch,rules,version)
    ON CONFLICT(branch_id) DO UPDATE SET rules=excluded.rules,version=excluded.version;
  ELSE
   INSERT INTO contract_private.staff_document_overrides VALUES(branch,target,rules,version)
    ON CONFLICT(branch_id,employee_id) DO UPDATE SET rules=excluded.rules,version=excluded.version;
  END IF;
  INSERT INTO app.audit_events(company_id,branch_id,actor_id,action,entity_type,entity_id,detail)
  VALUES(company,requested.id,actor,'document_permissions_save',
   CASE WHEN target IS NULL THEN 'branches' ELSE 'employees' END,coalesce(target,requested.id)::text,
   jsonb_build_object('previous',coalesce(current_rules,'{}'),'rules',rules,'version',version));
  current_rules:=rules;
 END IF;
 RETURN jsonb_build_object('rules',coalesce(current_rules,'{}'),'version',version,
  'defaults',coalesce((SELECT d.rules FROM contract_private.branch_document_defaults d WHERE d.branch_id=branch),'{}'));
END $$;

CREATE FUNCTION contract_private.document_access(company uuid, actor uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce(jsonb_object_agg(b.name,contract_private.branch_document_rules(b.id,actor)||
  jsonb_build_object('archive',contract_private.has_document_archive(company,b.id,actor))),'{}')
 FROM app.branches b WHERE b.active AND b.company_id=company AND contract_private.can_branch(company,b.id,actor)
$$;

REVOKE ALL ON FUNCTION contract_private.policy_branch(uuid),contract_private.branch_document_rules(uuid,uuid),
 contract_private.document_rule(jsonb,text,text,text),contract_private.has_document_archive(uuid,uuid,uuid),
 contract_private.can_issue_document(uuid,uuid,uuid,jsonb),contract_private.document_access(uuid,uuid)
 FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.branch_document_permissions(uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.branch_document_permissions(uuid,text,jsonb) TO service_role;

-- Use the caller identity when reading protected database tables directly.
CREATE FUNCTION contract_private.read_document_archive(company uuid,branch uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT contract_private.has_document_archive(company,branch,auth.uid())
$$;
REVOKE ALL ON FUNCTION contract_private.read_document_archive(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION contract_private.read_document_archive(uuid,uuid) TO authenticated;

DO $policies$
DECLARE target text;
BEGIN
 FOREACH target IN ARRAY ARRAY['customers','vehicles','contracts','revisions','revision_parties','revision_vehicles',
  'revision_finance','payment_schedule','revision_table_rows','promissory_notes','receipts','documents'] LOOP
  EXECUTE format('CREATE POLICY document_archive_access ON app.%I AS RESTRICTIVE FOR SELECT TO authenticated
    USING (contract_private.read_document_archive(company_id,branch_id))',target);
 END LOOP;
END $policies$;

-- Keep archive visibility independent from creating and saving a private draft.
DO $rules$
DECLARE body text; marker text; fn regprocedure;
BEGIN
 body:=pg_get_functiondef('public.contract_portal(uuid,text,jsonb)'::regprocedure);
 marker:='''canTransfer'',contract_private.can_transfer(c.id,actor)';
 IF strpos(body,marker)=0 THEN RAISE EXCEPTION 'Session access projection changed'; END IF;
 EXECUTE replace(body,marker,marker||',''documentAccess'',contract_private.document_access(c.id,actor)');

 body:=pg_get_functiondef('public.workspace_documents(uuid,jsonb)'::regprocedure);
 marker:='''department'',contract_private.department(c.id,actor)';
 IF strpos(body,marker)=0 THEN RAISE EXCEPTION 'Document register scope changed'; END IF;
 body:=replace(body,marker,marker||',''archive'',contract_private.has_document_archive(c.id,b.id,actor)');
 marker:='AND (d.kind=''printed'' OR w.draft_owner=actor OR (mode=''drafts'' AND contract_private.can_manage(a.company_id,a.branch_id,actor)))';
 IF strpos(body,marker)=0 THEN RAISE EXCEPTION 'Document register privacy rule changed'; END IF;
 EXECUTE replace(body,marker,'AND ((d.kind=''printed'' AND access.info->>''archive''=''true'') OR (d.kind=''draft'' AND (w.draft_owner=actor OR (mode=''drafts'' AND contract_private.can_manage(a.company_id,a.branch_id,actor)))))');

 body:=pg_get_functiondef('contract_private.contract_archive(uuid,text,jsonb)'::regprocedure);
 marker:='ON i.id=ct.current_revision_id AND i.state=''finalized''';
 IF strpos(body,marker)=0 THEN RAISE EXCEPTION 'Legacy archive scope changed'; END IF;
 EXECUTE replace(body,marker,marker||' AND contract_private.has_document_archive(c,a.branch_id,actor)');

 body:=pg_get_functiondef('contract_private.archive_op(uuid,text,jsonb)'::regprocedure);
 marker:='IF action IN (''read'',''download'') THEN';
 IF strpos(body,marker)=0 THEN RAISE EXCEPTION 'Archive file gate changed'; END IF;
 body:=replace(body,marker,$sql$IF action IN ('read','download','reserve_file','publish_file')
   AND NOT contract_private.has_document_archive(co.id,rr.branch_id,actor) THEN RAISE insufficient_privilege; END IF;
 IF action IN ('read','download') THEN$sql$);
 marker:='INSERT INTO contract_private.workspace_records(client_key) VALUES(rec) ON CONFLICT DO NOTHING;';
 IF strpos(body,marker)=0 THEN RAISE EXCEPTION 'Document write gate changed'; END IF;
 EXECUTE replace(body,marker,$sql$IF action IN ('draft','issue') THEN
   IF NOT contract_private.can_issue_document(co.id,rr.branch_id,actor,d)
    OR (ct.current_revision_id IS NOT NULL AND NOT contract_private.has_document_archive(co.id,rr.branch_id,actor))
   THEN RAISE insufficient_privilege; END IF;
   IF coalesce(d->>'standaloneBook','') IN ('','false') AND NOT contract_private.can_issue_document(
     co.id,rr.branch_id,actor,'{"standaloneBook":"0"}') THEN
     IF action='issue' AND (d->>'cashTransferLetter'='true' OR d->>'externalTransferLetter'='true'
        OR d->>'exchangeTransferLetter'='true' OR d->'verificationCodes'?'0'
        OR coalesce(p#>'{config,issuedOwnershipPages}','[]')<>'[]'::jsonb)
     THEN RAISE insufficient_privilege; END IF;
     d:=d||'{"transferExcluded":true}';
   END IF;
  END IF;
  $sql$||marker);

 body:=pg_get_functiondef('contract_private.authorize_archive_editor(uuid,uuid,uuid)'::regprocedure);
 marker:='PERFORM contract_private.authorize_write(company,branch,actor,false);';
 IF strpos(body,marker)=0 THEN RAISE EXCEPTION 'Archive editor authorization changed'; END IF;
 EXECUTE replace(body,marker,marker||
  ' IF NOT contract_private.has_document_archive(company,branch,actor) THEN RAISE insufficient_privilege; END IF;');

 body:=pg_get_functiondef('public.contract_number(uuid,jsonb)'::regprocedure);
 marker:='IF p->>''mode'' IS DISTINCT FROM ''print_number'' THEN';
 IF strpos(body,marker)=0 THEN RAISE EXCEPTION 'Number authorization changed'; END IF;
 EXECUTE replace(body,marker,$sql$IF p?'document' AND NOT EXISTS (
  SELECT FROM app.branches b JOIN app.companies c ON c.id=b.company_id
  WHERE c.active AND c.code=p->>'company' AND b.active AND b.name=p->>'branch'
   AND contract_private.can_issue_document(c.id,b.id,actor,p->'document')
 ) THEN RAISE insufficient_privilege; END IF;
 $sql$||marker);

 -- Archive-only accounts can read/download, while changes still follow the
 -- assigned document permission when they touch an issued record.
 body:=pg_get_functiondef('contract_private.archive_op(uuid,text,jsonb)'::regprocedure);
 marker:='IF action IN (''reserve_file'',''publish_file'') THEN';
 IF strpos(body,marker)=0 THEN RAISE EXCEPTION 'Signed file authorization changed'; END IF;
 EXECUTE replace(body,marker,marker||$sql$
   IF NOT EXISTS(SELECT FROM app.revisions r WHERE r.id=ct.current_revision_id
    AND contract_private.can_issue_document(co.id,rr.branch_id,actor,r.custom_fields))
   THEN RAISE insufficient_privilege; END IF;
 $sql$);

 body:=pg_get_functiondef('contract_private.archive_before_repeat(uuid,text,jsonb)'::regprocedure);
 marker:='IF action=''remove_issued'' THEN';
 IF strpos(body,marker)=0 THEN RAISE EXCEPTION 'Archive removal authorization changed'; END IF;
 EXECUTE replace(body,marker,marker||$sql$
   IF NOT EXISTS(SELECT FROM app.revisions r WHERE r.id=c.current_revision_id
    AND contract_private.can_issue_document(company,c.branch_id,actor,r.custom_fields))
   THEN RAISE insufficient_privilege; END IF;
 $sql$);

 body:=pg_get_functiondef('contract_private.archive_before_print_conflicts(uuid,text,jsonb)'::regprocedure);
 marker:='IF doc.kind=''letter'' THEN RETURN result; END IF;';
 IF strpos(body,marker)=0 THEN RAISE EXCEPTION 'Archive reprint authorization changed'; END IF;
 EXECUTE replace(body,marker,$sql$IF action='confirm_archive_print' AND (
   NOT contract_private.has_document_archive(ticket.company_id,ticket.branch_id,actor) OR
   NOT EXISTS(SELECT FROM app.revisions r WHERE r.id=revision
    AND contract_private.can_issue_document(ticket.company_id,ticket.branch_id,actor,r.custom_fields))
  ) THEN RAISE insufficient_privilege; END IF;
 $sql$||marker);

 marker:='SELECT CASE WHEN w.draft_owner=actor AND w.draft IS NOT NULL THEN ''draft''';
 SELECT pro.oid::regprocedure INTO STRICT fn FROM pg_proc pro JOIN pg_namespace n ON n.oid=pro.pronamespace
 WHERE n.nspname IN ('public','contract_private') AND strpos(pro.prosrc,marker)>0;
 body:=pg_get_functiondef(fn);
 body:=replace(body,'WHEN rev.id IS NOT NULL THEN ''printed''','WHEN rev.id IS NOT NULL AND
  contract_private.has_document_archive(c.id,r.branch_id,actor) THEN ''printed''');
 marker:='IF f.contract_key IS NOT NULL THEN';
 IF strpos(body,marker)=0 THEN RAISE EXCEPTION 'Linked sales contract check changed'; END IF;
 EXECUTE replace(body,marker,$sql$IF NOT contract_private.can_issue_document(f.company_id,f.branch_id,actor,f.data)
   THEN RAISE insufficient_privilege; END IF;
  $sql$||marker);

 body:=pg_get_functiondef('public.repeat_contract(uuid,text,jsonb)'::regprocedure);
 marker:='c.current_revision_id IS NOT NULL OR (w.draft IS NOT NULL AND w.draft_owner=actor)';
 IF strpos(body,marker)=0 THEN RAISE EXCEPTION 'Linked contract archive scope changed'; END IF;
 body:=replace(body,marker,'(c.current_revision_id IS NOT NULL AND contract_private.has_document_archive(r.company_id,r.branch_id,actor))
   OR (w.draft IS NOT NULL AND w.draft_owner=actor)');
 body:=replace(body,'''revision'',c.current_revision_id','''revision'',CASE WHEN
  contract_private.has_document_archive(r.company_id,r.branch_id,actor) THEN c.current_revision_id END');
 marker:='IF (p->>''request'')::uuid IS NULL THEN';
 IF strpos(body,marker)=0 THEN RAISE EXCEPTION 'Repeated contract source changed'; END IF;
 EXECUTE replace(body,marker,$sql$IF NOT contract_private.has_document_archive(src.company_id,src.branch_id,actor)
   OR NOT contract_private.can_issue_document(f.company_id,f.branch_id,actor,src.custom_fields) THEN RAISE insufficient_privilege; END IF;
  $sql$||marker);

 body:=pg_get_functiondef('contract_private.write_transfer_scan(uuid,text,jsonb)'::regprocedure);
 marker:='IF action=''ownership_scan_check'' THEN';
 IF strpos(body,marker)=0 THEN RAISE EXCEPTION 'Transfer scan policy changed'; END IF;
 EXECUTE replace(body,marker,$sql$IF NOT contract_private.has_document_archive(u.company_id,u.branch_id,actor)
  OR NOT contract_private.can_issue_document(u.company_id,u.branch_id,actor,'{"standaloneBook":"0"}')
 THEN RAISE insufficient_privilege; END IF;
 $sql$||marker);

 body:=pg_get_functiondef('public.workspace_trash(uuid,text,jsonb)'::regprocedure);
 -- Forms keep their own workflow and permission rules.
 body:=replace(body,'WHERE t0.expires_at>','WHERE (t0.kind=''form'' OR contract_private.has_document_archive(co.id,b.id,actor))
    AND t0.expires_at>');
 marker:='PERFORM contract_private.authorize_write(src.id,t.branch_id,actor,false);';
 IF strpos(body,marker)=0 THEN RAISE EXCEPTION 'Archive recycle-bin policy changed'; END IF;
 body:=replace(body,marker,marker||$sql$
  IF t.kind<>'form' AND NOT contract_private.has_document_archive(src.id,t.branch_id,actor) THEN RAISE insufficient_privilege; END IF;
 $sql$);
 marker:='IF action=''trash_restore'' THEN';
 IF strpos(body,marker)=0 THEN RAISE EXCEPTION 'Archive restore permission changed'; END IF;
 EXECUTE replace(body,marker,marker||$sql$
  IF t.kind='transfer' AND NOT contract_private.can_issue_document(src.id,t.branch_id,actor,'{"standaloneBook":"0"}')
   OR t.kind='draft' AND NOT contract_private.can_issue_document(src.id,t.branch_id,actor,t.payload->'draft')
   OR t.kind IN ('document','revision') AND NOT EXISTS(SELECT FROM app.revisions r
     WHERE r.id=c.current_revision_id AND contract_private.can_issue_document(src.id,t.branch_id,actor,r.custom_fields))
  THEN RAISE insufficient_privilege; END IF;
 $sql$);
END $rules$;

CREATE OR REPLACE FUNCTION contract_private.can_view_transfer(company uuid,branch uuid,actor uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT CASE WHEN contract_private.department(company,actor)='agent' THEN
  EXISTS(SELECT FROM app.branches b WHERE b.id=branch AND b.company_id=company AND b.active)
 ELSE contract_private.has_document_archive(company,branch,actor) END
$$;

DO $transfer$
DECLARE body text; marker text; fn regprocedure;
BEGIN
 body:=pg_get_functiondef('public.document_qr(uuid,text,jsonb)'::regprocedure);
 marker:='SELECT * INTO doc FROM app.contracts c WHERE c.client_key=p->>''record'' AND c.company_id=cid AND c.branch_id=bid;';
 IF strpos(body,marker)=0 THEN RAISE EXCEPTION 'QR issuance check changed'; END IF;
 body:=replace(body,marker,marker||$sql$
 IF bid IS NULL THEN RAISE insufficient_privilege; END IF;
 IF NOT contract_private.is_admin(cid,actor) THEN
  IF doc.current_revision_id IS NOT NULL AND NOT contract_private.has_document_archive(cid,bid,actor)
   THEN RAISE insufficient_privilege; END IF;
  IF p->>'sheet' ~ '^book:[0-9]{1,16}/' THEN
   IF NOT contract_private.can_issue_document(cid,bid,actor,jsonb_build_object('standaloneBook',split_part(split_part(p->>'sheet','/',1),':',2)))
   THEN RAISE insufficient_privilege; END IF;
  ELSIF split_part(p->>'sheet','/',2)='0' OR p->>'ownership'='true' THEN
   IF NOT contract_private.can_issue_document(cid,bid,actor,'{"standaloneBook":"0"}') THEN RAISE insufficient_privilege; END IF;
  END IF;
 END IF;
 $sql$);
 marker:='IF action<>''issue'' THEN RETURN contract_private.qr_before_lifecycle(actor,action,p); END IF;';
 IF strpos(body,marker)=0 THEN RAISE EXCEPTION 'QR archive action gate changed'; END IF;
 EXECUTE replace(body,marker,$sql$
 IF action IN ('change','review','visibility') THEN
  SELECT * INTO q FROM public.ownership_qr WHERE id=(p->>'id')::uuid;
  SELECT id INTO cid FROM app.companies WHERE code=q.company AND active;
  IF NOT contract_private.is_admin(cid,actor) THEN
   IF NOT contract_private.has_document_archive(cid,q.branch_id,actor) THEN RAISE insufficient_privilege; END IF;
   IF q.ownership_letter AND NOT contract_private.can_issue_document(cid,q.branch_id,actor,
    jsonb_build_object('standaloneBook',CASE WHEN q.sheet_key ~ '^book:[0-9]{1,16}/'
     THEN split_part(split_part(q.sheet_key,'/',1),':',2) ELSE '0' END))
   THEN RAISE insufficient_privilege; END IF;
  END IF;
 END IF;
 $sql$||marker);
 marker:='OR dept=''agent'' OR NOT contract_private.can_manage(c,q.branch_id,actor) THEN';
 SELECT pro.oid::regprocedure INTO STRICT fn FROM pg_proc pro JOIN pg_namespace n ON n.oid=pro.pronamespace
 WHERE n.nspname IN ('public','contract_private') AND strpos(pro.prosrc,marker)>0;
 body:=pg_get_functiondef(fn);
 EXECUTE replace(body,marker,$sql$OR dept='agent' OR NOT contract_private.can_manage(c,q.branch_id,actor)
   OR NOT contract_private.has_document_archive(c,q.branch_id,actor)
   OR NOT contract_private.can_issue_document(c,q.branch_id,actor,jsonb_build_object('standaloneBook',
      CASE WHEN q.sheet_key ~ '^book:[0-9]{1,16}/' THEN split_part(split_part(q.sheet_key,'/',1),':',2) ELSE '0' END)) THEN$sql$);
END $transfer$;

COMMIT;
