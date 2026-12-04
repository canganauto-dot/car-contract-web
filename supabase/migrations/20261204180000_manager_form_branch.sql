-- A shared brand's corresponding branch has a different UUID but the same code.
CREATE TABLE contract_private.form_branch_defaults (
 workspace uuid NOT NULL REFERENCES app.companies(id),
 employee uuid NOT NULL REFERENCES app.employees(id),
 branch_id uuid NOT NULL,
 PRIMARY KEY(workspace,employee),
 FOREIGN KEY(workspace,branch_id) REFERENCES app.branches(company_id,id)
);
REVOKE ALL ON contract_private.form_branch_defaults FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION contract_private.default_form_branch(company uuid,person uuid) RETURNS uuid
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT dest.id FROM contract_private.form_branch_defaults pref
 JOIN app.branches base ON base.id=pref.branch_id AND base.active
 JOIN app.branches dest ON dest.company_id=company AND dest.code=base.code AND dest.active
 JOIN app.branch_memberships m ON (m.company_id,m.branch_id,m.employee_id)=(dest.company_id,dest.id,person) AND m.active
 WHERE pref.workspace=contract_private.permission_scope(company) AND pref.employee=person
$$;
REVOKE ALL ON FUNCTION contract_private.default_form_branch(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION contract_private.save_form_branch(actor uuid,company uuid,person uuid,p jsonb) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE scope uuid:=contract_private.permission_scope(company); chosen uuid; previous uuid;
BEGIN
 SELECT branch_id INTO previous FROM contract_private.form_branch_defaults WHERE workspace=scope AND employee=person;
 IF p->>'defaultFormBranch' IS NOT NULL THEN
  IF p->>'role' IS DISTINCT FROM 'branch_manager' OR NOT coalesce((p->'branchRoles') ? (p->>'defaultFormBranch'),false)
  THEN RAISE invalid_parameter_value; END IF;
  SELECT base.id INTO chosen FROM app.branches b JOIN app.branches base
    ON base.company_id=scope AND base.code=b.code AND base.active
    WHERE b.company_id=company AND b.id=(p->>'defaultFormBranch')::uuid AND b.active;
  IF chosen IS NULL THEN RAISE invalid_parameter_value; END IF;
 ELSIF NOT (p?'defaultFormBranch') AND p->>'role'='branch_manager' AND EXISTS(
    SELECT FROM app.branches base JOIN app.branches b ON b.company_id=company AND b.code=base.code AND b.active
    WHERE base.id=previous AND base.active AND (p->'branchRoles') ? b.id::text)
 THEN RETURN; -- Older clients may update other staff settings without sending this preference.
 END IF;
 IF previous IS NOT DISTINCT FROM chosen THEN RETURN; END IF;
 IF chosen IS NULL THEN DELETE FROM contract_private.form_branch_defaults WHERE workspace=scope AND employee=person;
 ELSE INSERT INTO contract_private.form_branch_defaults VALUES(scope,person,chosen)
      ON CONFLICT(workspace,employee) DO UPDATE SET branch_id=EXCLUDED.branch_id;
 END IF;
 INSERT INTO app.audit_events(company_id,actor_id,action,entity_type,entity_id,detail)
 VALUES(company,actor,'default_form_branch','employees',person::text,jsonb_build_object('oldBranch',previous,'newBranch',chosen));
END $$;
REVOKE ALL ON FUNCTION contract_private.save_form_branch(uuid,uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;

DO $migration$
DECLARE src text; marker text;
BEGIN
 src:=pg_get_functiondef('public.contract_staff_assignment(uuid,text,jsonb)'::regprocedure);
 marker:='RETURN result;';
 IF strpos(src,marker)=0 THEN RAISE EXCEPTION 'Staff assignment return missing'; END IF;
 EXECUTE replace(src,marker,'PERFORM contract_private.save_form_branch(actor,company,emp,p); '||marker);
 src:=pg_get_functiondef('public.contract_portal(uuid,text,jsonb)'::regprocedure);
 marker:=$q$'canTransfer',contract_private.can_transfer(company,(r->>'id')::uuid)$q$;
 IF strpos(src,marker)=0 THEN RAISE EXCEPTION 'Authorized staff projection missing'; END IF;
 src:=replace(src,marker,marker||$q$,'defaultFormBranch',contract_private.default_form_branch(company,(r->>'id')::uuid)$q$);
 marker:=$q$'canTransfer',contract_private.can_transfer(c.id,actor)$q$;
 IF strpos(src,marker)=0 THEN RAISE EXCEPTION 'Authorized session projection missing'; END IF;
 EXECUTE replace(src,marker,marker||$q$,'defaultFormBranch',contract_private.default_form_branch(c.id,actor)$q$);
END $migration$;
