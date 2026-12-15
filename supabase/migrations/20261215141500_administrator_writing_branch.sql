-- Writing defaults are shared by corresponding branch code between brands.
-- An administrator has no need for individual branch memberships.
CREATE OR REPLACE FUNCTION contract_private.default_form_branch(company uuid,person uuid) RETURNS uuid
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT dest.id
 FROM app.branches dest
 LEFT JOIN contract_private.form_branch_defaults pref
   ON pref.workspace=contract_private.permission_scope(company) AND pref.employee=person
 LEFT JOIN app.branches base ON base.id=pref.branch_id AND base.active
 WHERE dest.company_id=company AND dest.active
 AND ((dest.code=base.code AND contract_private.can_branch(company,dest.id,person))
   OR (dest.code='الدورة' AND contract_private.is_admin(company,person)))
 ORDER BY (dest.code=base.code) DESC NULLS LAST LIMIT 1
$$;

-- The staff editor already calls this preference helper after updating another
-- member. Keep its manager checks and validate administrators against the saved role.
CREATE OR REPLACE FUNCTION contract_private.save_form_branch(actor uuid,company uuid,person uuid,p jsonb) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE scope uuid:=contract_private.permission_scope(company); chosen uuid; previous uuid;
BEGIN
 IF NOT contract_private.is_admin(company,actor) THEN RAISE insufficient_privilege; END IF;
 SELECT branch_id INTO previous FROM contract_private.form_branch_defaults WHERE workspace=scope AND employee=person;
 IF p->>'role'='administrator' THEN
  IF NOT EXISTS (SELECT FROM app.company_memberships WHERE company_id=company AND employee_id=person AND role='administrator')
  THEN RAISE insufficient_privilege; END IF;
  -- Older staff editors send null when changing unrelated settings.
  IF p->>'defaultFormBranch' IS NULL THEN RETURN; END IF;
 ELSIF p->>'defaultFormBranch' IS NOT NULL THEN
  IF p->>'role' IS DISTINCT FROM 'branch_manager' OR NOT coalesce((p->'branchRoles') ? (p->>'defaultFormBranch'),false)
  THEN RAISE invalid_parameter_value; END IF;
 ELSIF NOT (p?'defaultFormBranch') AND p->>'role'='branch_manager' AND EXISTS(
    SELECT FROM app.branches base JOIN app.branches b ON b.company_id=company AND b.code=base.code AND b.active
    WHERE base.id=previous AND base.active AND (p->'branchRoles') ? b.id::text)
 THEN RETURN;
 END IF;
 IF p->>'defaultFormBranch' IS NOT NULL THEN
  SELECT base.id INTO chosen FROM app.branches b JOIN app.branches base
    ON base.company_id=scope AND base.code=b.code AND base.active
    WHERE b.company_id=company AND b.id=(p->>'defaultFormBranch')::uuid AND b.active;
  IF chosen IS NULL THEN RAISE invalid_parameter_value; END IF;
 END IF;
 IF previous IS NOT DISTINCT FROM chosen THEN RETURN; END IF;
 IF chosen IS NULL THEN DELETE FROM contract_private.form_branch_defaults WHERE workspace=scope AND employee=person;
 ELSE INSERT INTO contract_private.form_branch_defaults VALUES(scope,person,chosen)
      ON CONFLICT(workspace,employee) DO UPDATE SET branch_id=EXCLUDED.branch_id;
 END IF;
 INSERT INTO app.audit_events(company_id,actor_id,action,entity_type,entity_id,detail)
 VALUES(company,actor,'default_form_branch','employees',person::text,jsonb_build_object('oldBranch',previous,'newBranch',chosen));
END $$;

-- Self-service writes only the caller's preference. Identity, role, permissions
-- and existing documents are outside this operation.
CREATE FUNCTION public.set_writing_branch(actor uuid,brand text,branch uuid,expected uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE company uuid;
BEGIN
 SELECT id INTO company FROM app.companies WHERE code=brand AND active;
 IF company IS NULL OR actor IS NULL OR NOT contract_private.is_admin(company,actor)
 THEN RAISE insufficient_privilege; END IF;
 IF branch IS NULL THEN RAISE invalid_parameter_value; END IF;
 PERFORM 1 FROM app.employees WHERE id=actor AND active FOR UPDATE;
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 IF contract_private.default_form_branch(company,actor) IS DISTINCT FROM expected
 THEN RAISE SQLSTATE 'PT409' USING MESSAGE='Request conflicts with the current state.'; END IF;
 PERFORM contract_private.save_form_branch(actor,company,actor,jsonb_build_object('role','administrator','defaultFormBranch',branch));
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION contract_private.default_form_branch(uuid,uuid),contract_private.save_form_branch(uuid,uuid,uuid,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.set_writing_branch(uuid,text,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.set_writing_branch(uuid,text,uuid,uuid) TO service_role;
