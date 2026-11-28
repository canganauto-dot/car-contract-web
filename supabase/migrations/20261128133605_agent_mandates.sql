-- Province defaults are shared across brands. A supervisor's edits apply only to managed branches.
ALTER TABLE contract_private.agent_contacts
  ADD COLUMN agency_no text NOT NULL DEFAULT '' CHECK(length(agency_no)<=80),
  ADD COLUMN agency_date date,
  ADD COLUMN agency_from text NOT NULL DEFAULT '' CHECK(length(agency_from)<=160);
CREATE TABLE contract_private.branch_agent_mandates (
  workspace uuid REFERENCES app.companies NOT NULL,
  branch text NOT NULL,
  name text NOT NULL CHECK(length(name)<=120),
  agency_no text NOT NULL CHECK(length(agency_no)<=80),
  agency_date date,
  agency_from text NOT NULL CHECK(length(agency_from)<=160),
  PRIMARY KEY(workspace,branch)
);
ALTER TABLE contract_private.branch_agent_mandates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON contract_private.branch_agent_mandates FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION public.workspace_tools(uuid,text,jsonb) RENAME TO workspace_before_mandates;
ALTER FUNCTION public.workspace_before_mandates(uuid,text,jsonb) SET SCHEMA contract_private;
REVOKE ALL ON FUNCTION contract_private.workspace_before_mandates(uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.workspace_tools(actor uuid,action text,p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c uuid; scope uuid; admin boolean; rec jsonb; old_rows jsonb; result jsonb;
  bid uuid; province_name text; previous_province text; person text; num text; issued date; issuer text;
BEGIN
  IF action NOT IN ('agent_directory','agent_directory_save') THEN
    RETURN contract_private.workspace_before_mandates(actor,action,p);
  END IF;
  SELECT id INTO c FROM app.companies WHERE code=p->>'company' AND active;
  IF NOT contract_private.is_member(c,actor) OR contract_private.department(c,actor)='agent' THEN RAISE insufficient_privilege; END IF;
  scope:=contract_private.permission_scope(c);
  IF action='agent_directory_save' THEN
    admin:=contract_private.is_admin(c,actor);
    IF NOT EXISTS(SELECT FROM app.branches b WHERE b.company_id=c AND b.active AND contract_private.can_manage(c,b.id,actor)) THEN RAISE insufficient_privilege; END IF;
    PERFORM 1 FROM app.companies WHERE id=scope FOR UPDATE;
    old_rows:=public.workspace_tools(actor,'agent_directory',p);
    IF old_rows IS DISTINCT FROM p->'previous' THEN RAISE serialization_failure; END IF;
    IF jsonb_typeof(p->'agents') IS DISTINCT FROM 'array' OR jsonb_array_length(p->'agents')>256 THEN RAISE invalid_parameter_value; END IF;
    IF EXISTS(SELECT FROM jsonb_array_elements(p->'agents') r GROUP BY r->>'branch' HAVING count(*)>1)
       OR (admin AND EXISTS(SELECT FROM jsonb_array_elements(p->'agents') r GROUP BY btrim(r->>'province')
          HAVING count(DISTINCT (r-'branch'-'province'))>1)) THEN RAISE invalid_parameter_value; END IF;
    FOR rec IN SELECT jsonb_array_elements(p->'agents') LOOP
      SELECT b.id,coalesce(m.province,contract_private.branch_province(b.name)) INTO bid,previous_province
      FROM app.branches b LEFT JOIN contract_private.agent_provinces m ON m.workspace=scope AND m.branch=b.name
      WHERE b.company_id=c AND b.active AND b.name=rec->>'branch';
      IF bid IS NULL OR NOT contract_private.can_manage(c,bid,actor) THEN RAISE insufficient_privilege; END IF;
      IF jsonb_typeof(rec->'name') IS DISTINCT FROM 'string' OR jsonb_typeof(rec->'province') IS DISTINCT FROM 'string' THEN RAISE invalid_parameter_value; END IF;
      province_name:=btrim(rec->>'province');person:=btrim(rec->>'name');
      SELECT coalesce(btrim(rec->>'agencyNo'),r->>'agencyNo'),nullif(coalesce(rec->>'agencyDate',r->>'agencyDate'),'')::date,
        coalesce(btrim(rec->>'agencyFrom'),r->>'agencyFrom') INTO num,issued,issuer
      FROM jsonb_array_elements(old_rows) r WHERE r->>'branch'=rec->>'branch';
      IF admin THEN
        INSERT INTO contract_private.agent_provinces VALUES(scope,rec->>'branch',province_name)
        ON CONFLICT(workspace,branch) DO UPDATE SET province=EXCLUDED.province;
        INSERT INTO contract_private.agent_contacts(workspace,province,name,agency_no,agency_date,agency_from)
        VALUES(scope,province_name,person,num,issued,issuer)
        ON CONFLICT(workspace,province) DO UPDATE SET name=EXCLUDED.name,agency_no=EXCLUDED.agency_no,agency_date=EXCLUDED.agency_date,agency_from=EXCLUDED.agency_from;
        DELETE FROM contract_private.branch_agent_mandates o WHERE o.workspace=scope AND EXISTS(
          SELECT FROM app.branches b LEFT JOIN contract_private.agent_provinces m ON m.workspace=scope AND m.branch=b.name
          WHERE b.company_id=c AND b.name=o.branch AND coalesce(m.province,contract_private.branch_province(b.name))=province_name);
      ELSE
        IF province_name<>previous_province THEN RAISE insufficient_privilege; END IF;
        INSERT INTO contract_private.branch_agent_mandates VALUES(scope,rec->>'branch',person,num,issued,issuer)
        ON CONFLICT(workspace,branch) DO UPDATE SET name=EXCLUDED.name,agency_no=EXCLUDED.agency_no,agency_date=EXCLUDED.agency_date,agency_from=EXCLUDED.agency_from;
      END IF;
    END LOOP;
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('branch',b.name,'province',n.province,'name',coalesce(o.name,a.name,''),
    'agencyNo',coalesce(o.agency_no,a.agency_no,''),'agencyFrom',coalesce(o.agency_from,a.agency_from,''),
    'agencyDate',coalesce(to_char(CASE WHEN o.branch IS NULL THEN a.agency_date ELSE o.agency_date END,'YYYY-MM-DD'),''),
    'canEdit',contract_private.can_manage(c,b.id,actor)) ORDER BY b.name),'[]') INTO result
  FROM app.branches b LEFT JOIN contract_private.agent_provinces m ON m.workspace=scope AND m.branch=b.name
  CROSS JOIN LATERAL(SELECT coalesce(m.province,contract_private.branch_province(b.name)) AS province)n
  LEFT JOIN contract_private.agent_contacts a ON a.workspace=scope AND a.province=n.province
  LEFT JOIN contract_private.branch_agent_mandates o ON o.workspace=scope AND o.branch=b.name
  WHERE b.active AND b.company_id=c AND contract_private.can_branch(c,b.id,actor);
  IF action='agent_directory_save' THEN
    INSERT INTO app.audit_events(company_id,actor_id,action,entity_type,entity_id,detail)
    VALUES(c,actor,action,'companies',scope::text,jsonb_build_object('before',old_rows,'after',result));
  END IF;
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.workspace_tools(uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.workspace_tools(uuid,text,jsonb) TO service_role;
