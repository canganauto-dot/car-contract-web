-- The deadline uses the business timezone, independently of the database region.
CREATE TABLE contract_private.staff_password_deadlines (
  employee uuid PRIMARY KEY REFERENCES app.employees(id),
  company_id uuid NOT NULL REFERENCES app.companies(id),
  due_at timestamptz,
  valid_after timestamptz,
  change_token uuid,
  lease_until timestamptz
);
ALTER TABLE contract_private.staff_password_deadlines ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON contract_private.staff_password_deadlines FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.schedule_staff_passwords(actor uuid, company text, targets uuid[]) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  c uuid; target uuid; count_targets integer:=0;
  deadline timestamptz:=((statement_timestamp() AT TIME ZONE 'Asia/Baghdad')::date+1)::timestamp AT TIME ZONE 'Asia/Baghdad';
BEGIN
  SELECT id INTO c FROM app.companies WHERE code=company AND active;
  IF c IS NULL OR NOT contract_private.is_admin(c,actor) THEN RAISE insufficient_privilege; END IF;
  IF coalesce(cardinality(targets),0) NOT BETWEEN 1 AND 500 THEN RAISE invalid_parameter_value; END IF;
  FOR target IN SELECT DISTINCT unnest(targets) ORDER BY 1 LOOP
    IF target IS NULL OR NOT contract_private.is_member(c,target) OR EXISTS (
      SELECT 1 FROM app.company_memberships m WHERE m.employee_id=target AND m.active
      AND NOT contract_private.is_admin(m.company_id,actor)
    ) THEN RAISE insufficient_privilege; END IF;
    INSERT INTO contract_private.staff_password_deadlines AS d(employee,company_id,due_at) VALUES(target,c,deadline)
    ON CONFLICT(employee) DO UPDATE SET company_id=excluded.company_id,due_at=excluded.due_at
      WHERE d.due_at IS NULL;
    IF FOUND THEN
      INSERT INTO app.audit_events(company_id,actor_id,action,entity_type,entity_id,detail)
        VALUES(c,actor,'schedule_password_change','employee',target::text,jsonb_build_object('dueAt',deadline));
    END IF;
    count_targets:=count_targets+1;
  END LOOP;
  RETURN jsonb_build_object('count',count_targets,'dueAt',deadline);
END $$;

-- A refreshed JWT retains its original Auth session ID. It cannot extend a pre-change session.
CREATE FUNCTION contract_private.password_session_ok(employee_id uuid, session_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT NOT EXISTS (
    SELECT 1 FROM contract_private.staff_password_deadlines d WHERE d.employee=employee_id AND
    (d.due_at<=statement_timestamp() OR (d.valid_after IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM auth.sessions s WHERE s.id=session_id AND s.user_id=d.employee AND s.created_at>d.valid_after
    )))
  )
$$;
CREATE FUNCTION contract_private.current_password_session_ok() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT contract_private.password_session_ok(auth.uid(),(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'session_id')::uuid)
$$;
-- Cover direct authenticated reads as well as the service-mediated application.
DO $$ DECLARE t record; BEGIN
  FOR t IN SELECT c.oid::regclass AS name FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='app' AND c.relkind='r' AND c.relrowsecurity AND has_table_privilege('authenticated',c.oid,'SELECT')
  LOOP
    EXECUTE format('CREATE POLICY staff_password_session ON %s AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT contract_private.current_password_session_ok())) WITH CHECK ((SELECT contract_private.current_password_session_ok()))',t.name);
  END LOOP;
END $$;

CREATE FUNCTION public.staff_password_state(actor uuid, sid uuid, claim_change boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d contract_private.staff_password_deadlines; marker text; token uuid;
  next_midnight timestamptz:=((statement_timestamp() AT TIME ZONE 'Asia/Baghdad')::date+1)::timestamp AT TIME ZONE 'Asia/Baghdad';
BEGIN
  SELECT * INTO d FROM contract_private.staff_password_deadlines WHERE employee=actor;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','ok','cacheUntil',next_midnight); END IF;
  IF d.due_at<=statement_timestamp() THEN
    SELECT * INTO d FROM contract_private.staff_password_deadlines WHERE employee=actor FOR UPDATE;
    IF d.change_token IS NOT NULL THEN
      SELECT raw_app_meta_data->>'staff_password_receipt' INTO marker FROM auth.users WHERE id=actor;
      IF marker=d.change_token::text THEN
        -- Auth committed the password and its private receipt together. Also reconciles a lost response.
        UPDATE contract_private.staff_password_deadlines SET valid_after=clock_timestamp(),due_at=NULL,change_token=NULL,lease_until=NULL
          WHERE employee=actor RETURNING * INTO d;
        INSERT INTO app.audit_events(company_id,actor_id,action,entity_type,entity_id)
          VALUES(d.company_id,actor,'complete_password_change','employee',actor::text);
      END IF;
    END IF;
    IF d.due_at<=statement_timestamp() THEN
      IF claim_change THEN
        IF d.lease_until>clock_timestamp() THEN RAISE EXCEPTION USING ERRCODE='55P03',MESSAGE='Password change in progress'; END IF;
        token:=gen_random_uuid();
        UPDATE contract_private.staff_password_deadlines SET change_token=token,lease_until=clock_timestamp()+interval '90 seconds' WHERE employee=actor;
      END IF;
      RETURN jsonb_strip_nulls(jsonb_build_object('status','required','receipt',token));
    END IF;
  END IF;
  IF NOT contract_private.password_session_ok(actor,sid) THEN RETURN '{"status":"signed_out"}'; END IF;
  RETURN jsonb_strip_nulls(jsonb_build_object('status','ok','dueAt',d.due_at,'cacheUntil',least(next_midnight,d.due_at)));
END $$;
REVOKE ALL ON FUNCTION public.schedule_staff_passwords(uuid,text,uuid[]),public.staff_password_state(uuid,uuid,boolean),
  contract_private.password_session_ok(uuid,uuid), contract_private.current_password_session_ok() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.schedule_staff_passwords(uuid,text,uuid[]),public.staff_password_state(uuid,uuid,boolean) TO service_role;
GRANT EXECUTE ON FUNCTION contract_private.current_password_session_ok() TO authenticated;
