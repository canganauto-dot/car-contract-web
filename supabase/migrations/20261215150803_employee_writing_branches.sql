-- Writing is a subset of membership, independent of archive access and template rules.
-- Store branch IDs in the shared workspace, project them to each brand by code.
-- No rows = existing accounts without an explicit policy. Explicit sets are nonempty.
CREATE TABLE contract_private.employee_writing_branches (
 workspace uuid NOT NULL,
 employee uuid NOT NULL REFERENCES app.employees(id),
 branch_id uuid NOT NULL,
 PRIMARY KEY(workspace,employee,branch_id),
 FOREIGN KEY(workspace,branch_id) REFERENCES app.branches(company_id,id)
);
ALTER TABLE contract_private.employee_writing_branches ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON contract_private.employee_writing_branches FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION contract_private.writing_branch_ids(company uuid,person uuid) RETURNS uuid[]
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT CASE WHEN count(*)>0 THEN
    coalesce(array_agg(b.id ORDER BY b.id) FILTER(WHERE b.id IS NOT NULL),'{}'::uuid[]) END
 FROM contract_private.employee_writing_branches w
 JOIN app.branches base ON base.id=w.branch_id
 LEFT JOIN app.branches b ON b.company_id=company AND b.active AND base.active AND b.code=base.code
 WHERE w.workspace=contract_private.permission_scope(company) AND w.employee=person
$$;

CREATE FUNCTION contract_private.can_write_branch(company uuid,branch uuid,person uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT contract_private.can_branch(company,branch,person)
   AND (contract_private.is_admin(company,person)
     OR coalesce(branch=ANY(contract_private.writing_branch_ids(company,person)),true))
$$;

CREATE OR REPLACE FUNCTION contract_private.default_form_branch(company uuid,person uuid) RETURNS uuid
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT dest.id
 FROM app.branches dest
 LEFT JOIN contract_private.form_branch_defaults pref
   ON pref.workspace=contract_private.permission_scope(company) AND pref.employee=person
 LEFT JOIN app.branches base ON base.id=pref.branch_id AND base.active
 WHERE dest.company_id=company AND dest.active
 AND ((dest.code=base.code AND contract_private.can_write_branch(company,dest.id,person))
   OR (dest.code='الدورة' AND contract_private.is_admin(company,person)))
 ORDER BY (dest.code=base.code) DESC NULLS LAST LIMIT 1
$$;

-- Called after staff assignment in the same transaction. Never infer new grants from
-- branchRoles when an older client changes only membership or other staff details.
CREATE OR REPLACE FUNCTION contract_private.save_form_branch(actor uuid,company uuid,person uuid,p jsonb) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE scope uuid:=contract_private.permission_scope(company); chosen uuid; previous uuid;
 old_ids uuid[]; requested uuid[]; admin boolean:=p->>'role'='administrator';
BEGIN
 IF NOT contract_private.is_admin(company,actor) THEN RAISE insufficient_privilege; END IF;
 SELECT branch_id INTO previous FROM contract_private.form_branch_defaults WHERE workspace=scope AND employee=person;
 IF admin AND NOT EXISTS (SELECT FROM app.company_memberships WHERE company_id=company AND employee_id=person AND role='administrator')
 THEN RAISE insufficient_privilege; END IF;
 IF p?'writingBranchIds' OR admin THEN
  SELECT array_agg(branch_id ORDER BY branch_id) INTO old_ids
    FROM contract_private.employee_writing_branches WHERE workspace=scope AND employee=person;
  IF p?'writingBranchIds' THEN
   IF actor=person OR admin OR p->>'role' NOT IN ('employee','branch_manager')
    OR (p->>'role'='employee' AND coalesce(p->>'department','contracts') NOT IN ('contracts','sales'))
    OR jsonb_typeof(p->'writingBranchIds') IS DISTINCT FROM 'array'
   THEN RAISE invalid_parameter_value; END IF;
   SELECT array_agg(DISTINCT base.id ORDER BY base.id) INTO requested
   FROM app.branches b JOIN app.branches base ON base.company_id=scope AND base.code=b.code AND base.active
   WHERE b.company_id=company AND b.active AND (p->'branchRoles') ? b.id::text
     AND (p->'writingBranchIds') ? b.id::text;
   IF requested IS NULL OR cardinality(requested)<>jsonb_array_length(p->'writingBranchIds')
   THEN RAISE invalid_parameter_value; END IF;
  END IF;
  IF old_ids IS DISTINCT FROM requested THEN
   DELETE FROM contract_private.employee_writing_branches WHERE workspace=scope AND employee=person;
   INSERT INTO contract_private.employee_writing_branches(workspace,employee,branch_id)
     SELECT scope,person,id FROM unnest(requested) AS t(id);
   INSERT INTO app.audit_events(company_id,actor_id,action,entity_type,entity_id,detail)
    VALUES(company,actor,'writing_branches','employees',person::text,jsonb_build_object('old',old_ids,'new',requested));
  END IF;
 END IF;
 IF admin AND p->>'defaultFormBranch' IS NULL THEN RETURN; END IF;
 IF p->>'defaultFormBranch' IS NOT NULL THEN
  SELECT base.id INTO chosen FROM app.branches b JOIN app.branches base
   ON base.company_id=scope AND base.code=b.code AND base.active
   WHERE b.company_id=company AND b.id=(p->>'defaultFormBranch')::uuid AND b.active
   AND (admin OR ((p->'branchRoles') ? b.id::text AND coalesce(b.id=ANY(contract_private.writing_branch_ids(company,person)),true)));
  IF chosen IS NULL THEN RAISE invalid_parameter_value; END IF;
 ELSIF NOT (p?'defaultFormBranch') AND EXISTS(
   SELECT FROM app.branches base JOIN app.branches b ON b.company_id=company AND b.code=base.code AND b.active
   WHERE base.id=previous AND base.active AND (p->'branchRoles') ? b.id::text
     AND coalesce(b.id=ANY(contract_private.writing_branch_ids(company,person)),true))
 THEN RETURN;
 END IF;
 IF previous IS NOT DISTINCT FROM chosen THEN RETURN; END IF;
 IF chosen IS NULL THEN DELETE FROM contract_private.form_branch_defaults WHERE workspace=scope AND employee=person;
 ELSE INSERT INTO contract_private.form_branch_defaults VALUES(scope,person,chosen)
      ON CONFLICT(workspace,employee) DO UPDATE SET branch_id=EXCLUDED.branch_id;
 END IF;
 INSERT INTO app.audit_events(company_id,actor_id,action,entity_type,entity_id,detail)
 VALUES(company,actor,'default_form_branch','employees',person::text,jsonb_build_object('oldBranch',previous,'newBranch',chosen));
END $$;

-- Use the stored source, including on updates that omit or misstate the branch.
-- New forms and branch moves also require permission at the destination.
CREATE FUNCTION contract_private.check_form_writing(actor uuid,action text,p jsonb) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE src uuid; dest uuid; company uuid;
BEGIN
 PERFORM 1 FROM app.employees WHERE id=actor AND active FOR SHARE;
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 SELECT id INTO company FROM app.companies WHERE code=p->>'company' AND active;
 IF (action='form_publish' AND p?'editorRecord') OR action='move_contract' THEN
  SELECT r.branch_id INTO src FROM contract_private.reservations r
   WHERE r.company_id=company AND r.client_key=CASE WHEN action='move_contract' THEN p->>'record' ELSE p->>'editorRecord' END;
  IF action='move_contract' AND src IS NULL THEN
   SELECT id INTO src FROM app.branches WHERE company_id=company AND name=p#>>'{data,numberBranch}' AND active;
  END IF;
 ELSE
  SELECT f.branch_id,f.company_id INTO src,company FROM contract_private.sales_forms f WHERE f.id=(p->>'id')::uuid FOR UPDATE;
 END IF;
 IF src IS NOT NULL AND NOT contract_private.can_write_branch(company,src,actor) THEN RAISE insufficient_privilege; END IF;
 IF action='form_save' AND p?'branch' THEN
  SELECT b.company_id,b.id INTO company,dest FROM app.branches b JOIN app.companies c ON c.id=b.company_id
   WHERE c.code=p->>'company' AND c.active AND b.active AND b.name=p->>'branch';
  IF dest IS NULL OR NOT contract_private.can_write_branch(company,dest,actor) THEN RAISE insufficient_privilege; END IF;
 END IF;
END $$;
REVOKE ALL ON FUNCTION contract_private.writing_branch_ids(uuid,uuid),contract_private.can_write_branch(uuid,uuid,uuid),
 contract_private.default_form_branch(uuid,uuid),contract_private.save_form_branch(uuid,uuid,uuid,jsonb),
 contract_private.check_form_writing(uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;

-- Patch the existing routines in place, retaining their ownership, ACLs, checks
-- and the existing archive-only paths (listing, approval, signed files, trash).
DO $migration$
DECLARE item record; src text;
BEGIN
 FOR item IN SELECT * FROM (VALUES
  ('public.contract_portal(uuid,text,jsonb)'::regprocedure,
   $a$'defaultFormBranch',contract_private.default_form_branch(company,(r->>'id')::uuid)$a$,
   $a$'writingBranchIds',contract_private.writing_branch_ids(company,(r->>'id')::uuid),$a$),
  ('public.contract_portal(uuid,text,jsonb)'::regprocedure,
   $a$'defaultFormBranch',contract_private.default_form_branch(c.id,actor)$a$,
   $a$'writingBranchIds',contract_private.writing_branch_ids(c.id,actor),$a$),
  ('contract_private.number_request(uuid,jsonb)'::regprocedure,
   $a$IF mode IS NULL OR mode NOT IN$a$,
   $a$IF NOT contract_private.can_write_branch(br.company_id,br.id,actor) THEN RAISE insufficient_privilege; END IF;
 $a$),
  ('contract_private.archive_op(uuid,text,jsonb)'::regprocedure,
   $a$IF NOT contract_private.can_issue_document(co.id,rr.branch_id,actor,d)$a$,
   $a$IF NOT contract_private.can_write_branch(co.id,rr.branch_id,actor) THEN RAISE insufficient_privilege; END IF;
   $a$),
  ('public.document_qr(uuid,text,jsonb)'::regprocedure,
   $a$PERFORM contract_private.authorize_write(cid,bid,actor,false);$a$,
   $a$IF NOT contract_private.can_write_branch(cid,bid,actor) THEN RAISE insufficient_privilege; END IF;
 $a$),
  ('public.sales_forms(uuid,text,jsonb)'::regprocedure,
   $a$IF p?'editorRecord' AND action IN ('form_read','form_publish') THEN$a$,
   $a$IF action IN ('form_save','form_publish','form_correct','form_convert','form_withdraw','move_contract') THEN
  PERFORM contract_private.check_form_writing(actor,action,p);
 END IF;
 $a$)
 ) AS ops(proc,marker,addition) LOOP
  src:=pg_get_functiondef(item.proc);
  IF cardinality(string_to_array(src,item.marker))<>2 THEN RAISE EXCEPTION 'Unexpected definition of %',item.proc; END IF;
  EXECUTE replace(src,item.marker,item.addition||item.marker);
 END LOOP;
END $migration$;
