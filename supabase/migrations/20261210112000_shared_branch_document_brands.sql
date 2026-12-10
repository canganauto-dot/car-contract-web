-- Trading names share the branch workflow. Preserve the scope of existing
-- reservations, revisions and storage paths. The letterhead is snapshot data.
CREATE FUNCTION contract_private.same_work_branch(a uuid, b uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT EXISTS (
  SELECT FROM app.branches x JOIN app.branches y ON y.code=x.code
  JOIN app.companies c ON c.id=x.company_id AND c.active
  JOIN app.companies d ON d.id=y.company_id AND d.active
  WHERE x.id=a AND y.id=b AND (c.id=d.id OR (c.shared_brand AND d.shared_brand))
 )
$$;
CREATE FUNCTION contract_private.valid_print_brand(scope uuid, brand text) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce(brand,'')='' OR EXISTS (
  SELECT FROM app.companies c JOIN app.companies b ON b.code=brand AND b.active
  WHERE c.id=scope AND c.active AND (b.id=c.id OR (b.shared_brand AND c.shared_brand))
 )
$$;
REVOKE ALL ON FUNCTION contract_private.same_work_branch(uuid,uuid),
 contract_private.valid_print_brand(uuid,text) FROM PUBLIC,anon,authenticated,service_role;

DO $edit$
DECLARE src text; marker text; target regprocedure;
BEGIN
 src:=pg_get_functiondef('public.repeat_contract(uuid,text,jsonb)'::regprocedure);
 marker:='s.company_id=co AND s.published';
 IF strpos(src,marker)=0 THEN RAISE EXCEPTION 'Unexpected repeat source'; END IF;
 src:=replace(src,marker,$p$(s.company_id=co OR contract_private.permission_scope(s.company_id)=contract_private.permission_scope(co))
   AND contract_private.department(co,actor) IN ('management','contracts') AND s.published$p$);
 src:=replace(src,'contract_private.can_branch(co,s.branch_id,actor)','contract_private.can_branch(s.company_id,s.branch_id,actor)');
 src:=replace(src,'SELECT name INTO branch FROM app.branches',
   'co:=f.company_id; p:=p||jsonb_build_object(''company'',(SELECT code FROM app.companies WHERE id=co));
   SELECT name INTO branch FROM app.branches');
 src:=replace(src,'''revision'',c.current_revision_id,''mine''', '''revision'',c.current_revision_id,''company'',(SELECT code FROM app.companies WHERE id=r.company_id),''mine''');
 src:=replace(src,'AND r.company_id=co AND r.branch_id=f.branch_id',
   'AND contract_private.same_work_branch(r.branch_id,f.branch_id)
    AND contract_private.can_branch(r.company_id,r.branch_id,actor)
    AND contract_private.department(r.company_id,actor) IN (''management'',''contracts'')');
 src:=replace(src,'AND c.company_id=co AND c.branch_id=f.branch_id',
   'AND contract_private.same_work_branch(c.branch_id,f.branch_id)
    AND contract_private.can_branch(c.company_id,c.branch_id,actor)
    AND contract_private.department(c.company_id,actor) IN (''management'',''contracts'')');
 src:=replace(src,'''recordId'',target,''repeatFormId'',f.id,''number'',label,',
   '''recordId'',target,''repeatFormId'',f.id,
    ''printCompanyId'',coalesce(nullif(p->>''printCompanyId'',''''),nullif(src.custom_fields->>''printCompanyId'',''''),(SELECT code FROM app.companies WHERE id=src.company_id)),
    ''number'',label,');
 EXECUTE src;

 SELECT q.oid::regprocedure INTO STRICT target
 FROM pg_proc q JOIN pg_namespace n ON n.oid=q.pronamespace
 WHERE n.nspname='contract_private' AND strpos(q.prosrc,'SELECT form_id INTO form FROM contract_private.repeat_contracts WHERE client_key=p->>''record''')>0
  AND strpos(q.prosrc,'''repeat_issue''')>0;
 src:=pg_get_functiondef(target);
 marker:='ON r.company_id=s.company_id AND r.branch_id=s.branch_id WHERE s.id=form';
 IF strpos(src,marker)=0 THEN RAISE EXCEPTION 'Unexpected archive form relation'; END IF;
 src:=replace(src,marker,'ON contract_private.same_work_branch(r.branch_id,s.branch_id)
   AND contract_private.can_branch(s.company_id,s.branch_id,actor) WHERE s.id=form');
 src:=replace(src,'AND s.company_id=co.id AND s.branch_id=c.branch_id',
   'AND contract_private.same_work_branch(s.branch_id,c.branch_id)
    AND contract_private.can_branch(s.company_id,s.branch_id,actor)');
 EXECUTE src;

 src:=pg_get_functiondef('contract_private.archive_before_print_conflicts(uuid,text,jsonb)'::regprocedure);
 marker:='(f.company_id<>doc.company_id OR f.branch_id<>doc.branch_id)';
 IF strpos(src,marker)=0 THEN RAISE EXCEPTION 'Unexpected print publication scope'; END IF;
 src:=replace(src,marker,
  '(NOT contract_private.same_work_branch(f.branch_id,doc.branch_id) OR NOT contract_private.can_branch(f.company_id,f.branch_id,actor))');
 EXECUTE replace(src,'''company'',p->>''company'',''branch'',ticket.branch_name',
   '''company'',coalesce((SELECT code FROM app.companies WHERE id=f.company_id),p->>''company''),''branch'',ticket.branch_name');

 src:=pg_get_functiondef('contract_private.archive_op(uuid,text,jsonb)'::regprocedure);
 marker:='d:=d-''updatedAt''-''signedFile'';';
 IF strpos(src,marker)=0 THEN RAISE EXCEPTION 'Unexpected archive projection'; END IF;
 EXECUTE replace(src,marker,'IF NOT contract_private.valid_print_brand(co.id,d->>''printCompanyId'') THEN RAISE invalid_parameter_value; END IF;
  '||marker);

 src:=pg_get_functiondef('public.workspace_documents(uuid,jsonb)'::regprocedure);
 marker:='''recordId'',''companyId'',''number''';
 IF strpos(src,marker)=0 THEN RAISE EXCEPTION 'Unexpected archive summary'; END IF;
 EXECUTE replace(src,marker,'''recordId'',''companyId'',''printCompanyId'',''number''');

 src:=pg_get_functiondef('contract_private.sales_form_op(uuid,text,jsonb)'::regprocedure);
 marker:='SELECT * INTO f FROM contract_private.sales_forms WHERE id=(p->>''id'')::uuid FOR UPDATE;';
 IF strpos(src,marker)=0 THEN RAISE EXCEPTION 'Unexpected form write scope'; END IF;
 EXECUTE replace(src,marker,'IF action IN (''form_save'',''form_publish'',''form_correct'')
   AND NOT contract_private.valid_print_brand(c,form_data->>''printCompanyId'') THEN RAISE invalid_parameter_value; END IF;
  '||marker);

 src:=pg_get_functiondef('contract_private.sales_before_inbox(uuid,text,jsonb)'::regprocedure);
 marker:='s.data->>''contractType'' AS kind';
 IF strpos(src,marker)=0 THEN RAISE EXCEPTION 'Unexpected form summary'; END IF;
 EXECUTE replace(src,marker,'s.data->>''printCompanyId'' AS "printCompanyId",'||marker);
 src:=pg_get_functiondef('contract_private.hr_sales_forms(uuid,app.companies,text,jsonb)'::regprocedure);
 EXECUTE replace(src,'''kind'',s.data->>''contractType''','''printCompanyId'',s.data->>''printCompanyId'',''kind'',s.data->>''contractType''');

 src:=pg_get_functiondef('contract_private.editor_form(uuid,text,jsonb)'::regprocedure);
 src:=replace(src,'f.company_id=company AND f.branch_id=reservation.branch_id',
   'contract_private.same_work_branch(f.branch_id,reservation.branch_id)
    AND contract_private.can_branch(f.company_id,f.branch_id,actor)');
 src:=replace(src,'contract_private.can_manage(company,f.branch_id,actor)','contract_private.can_manage(f.company_id,f.branch_id,actor)');
 src:=replace(src,'(f.data-''companyId''-''formPhotos''-''formSellerName'')=payload',
   '(f.data-''companyId''-''formPhotos''-''formSellerName''-''printCompanyId'')=(payload-''printCompanyId'')');
 EXECUTE replace(src,'''company'',p->>''company'',''branch'',reservation.branch_name',
   '''company'',coalesce((SELECT code FROM app.companies WHERE id=f.company_id),p->>''company''),''branch'',reservation.branch_name');
END $edit$;

-- Agents can read transfers in every active branch of their authorized
-- workspace. Other readers still need their ordinary branch membership.
CREATE FUNCTION contract_private.can_view_transfer(company uuid, branch uuid, actor uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT CASE WHEN contract_private.department(company,actor)='agent' THEN
  EXISTS(SELECT FROM app.branches b WHERE b.id=branch AND b.company_id=company AND b.active)
 ELSE contract_private.can_branch(company,branch,actor) END
$$;
REVOKE ALL ON FUNCTION contract_private.can_view_transfer(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

DO $agent$
DECLARE src text; marker text; target regprocedure;
BEGIN
 src:=pg_get_functiondef('contract_private.portal(uuid,text,jsonb)'::regprocedure);
 marker:='OR payload->''branchRoles''=''{}''::jsonb';
 IF strpos(src,marker)=0 THEN RAISE EXCEPTION 'Unexpected branch assignment rule'; END IF;
 EXECUTE replace(src,marker,marker||' AND NOT (v_role=''employee'' AND coalesce(payload->>''department'','''')=''agent'')');

 src:=pg_get_functiondef('contract_private.ownership_archive(uuid,text,jsonb)'::regprocedure);
 src:=replace(src,'contract_private.can_branch(t.company_id,t.branch_id,actor)',
                  'contract_private.can_view_transfer(t.company_id,t.branch_id,actor)');
 src:=replace(src,'''fields'',f.val,','''fields'',f.val,''printCompanyId'',r.custom_fields->>''printCompanyId'',');
 src:=replace(src,'WHERE j->>''id''=u.company',
   'WHERE j->>''id''=coalesce(nullif(s.custom_fields->>''printCompanyId'',''''),u.company)');
 EXECUTE src;

 marker:='contract_private.permission_scope(co.id)=root_id AND contract_private.can_branch(co.id,b.id,actor)';
 SELECT q.oid::regprocedure INTO STRICT target FROM pg_proc q JOIN pg_namespace n ON n.oid=q.pronamespace
 WHERE n.nspname='contract_private' AND strpos(q.prosrc,marker)>0;
 src:=pg_get_functiondef(target);
 EXECUTE replace(src,marker,'contract_private.permission_scope(co.id)=root_id AND contract_private.can_view_transfer(co.id,b.id,actor)');

 src:=pg_get_functiondef('public.document_qr(uuid,text,jsonb)'::regprocedure);
 marker:='contract_private.can_branch(cid,q.branch_id,actor)';
 IF strpos(src,marker)=0 THEN RAISE EXCEPTION 'Unexpected verification access'; END IF;
 src:=replace(src,marker,'(CASE WHEN q.ownership_letter THEN contract_private.can_view_transfer(cid,q.branch_id,actor)
   ELSE contract_private.can_branch(cid,q.branch_id,actor) END)');
 marker:='IF action=''verify_staff'' AND actor IS NOT NULL';
 src:=replace(src,marker,$logo$IF answer?'brand' THEN
   SELECT r.custom_fields->>'printCompanyId' INTO v FROM app.contracts c JOIN app.revisions r ON r.id=c.current_revision_id
    WHERE c.company_id=cid AND c.branch_id=q.branch_id AND c.client_key=q.record_key AND c.archive_removed_at IS NULL;
   IF nullif(v,'') IS NOT NULL THEN
    answer:=answer||jsonb_build_object('brand',contract_private.qr_verification_brand(v));
   END IF;
  END IF;
  $logo$||marker);
 EXECUTE src;

 src:=pg_get_functiondef('public.workspace_tools(uuid,text,jsonb)'::regprocedure);
 marker:='IF action<>''ownership_remove'' THEN';
 IF strpos(src,marker)=0 THEN RAISE EXCEPTION 'Unexpected workspace action dispatch'; END IF;
 EXECUTE replace(src,marker,$branch$
 IF action='ownership_branches' THEN
  RETURN coalesce((SELECT jsonb_agg(scope.name ORDER BY scope.name) FROM (
   SELECT DISTINCT b.name
   FROM app.companies requested JOIN app.companies c ON c.active
     AND (c.id=requested.id OR c.shared_brand AND requested.shared_brand)
   JOIN app.branches b ON b.company_id=c.id
   WHERE requested.active AND requested.code=p->>'company' AND contract_private.department(requested.id,actor)='agent'
     AND contract_private.department(c.id,actor)='agent' AND contract_private.can_view_transfer(c.id,b.id,actor)
  ) scope),'[]'::jsonb);
 END IF;
 $branch$||marker);
END $agent$;
