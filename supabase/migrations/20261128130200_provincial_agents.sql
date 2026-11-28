CREATE TABLE contract_private.agent_provinces(workspace uuid REFERENCES app.companies,branch text,province text NOT NULL CHECK(length(province) BETWEEN 1 AND 80),PRIMARY KEY(workspace,branch));
CREATE TABLE contract_private.agent_contacts(workspace uuid REFERENCES app.companies,province text,name text NOT NULL CHECK(length(name)<=120),PRIMARY KEY(workspace,province));
ALTER TABLE contract_private.agent_provinces ENABLE ROW LEVEL SECURITY;
ALTER TABLE contract_private.agent_contacts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON contract_private.agent_provinces,contract_private.agent_contacts FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION contract_private.branch_province(branch text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT CASE trim(regexp_replace(branch,'^فرع +','')) WHEN 'الدورة' THEN 'بغداد' WHEN 'الجادرية' THEN 'بغداد' WHEN 'البياع' THEN 'بغداد' WHEN 'الموصل' THEN 'نينوى' WHEN 'الحلة' THEN 'بابل' ELSE trim(regexp_replace(branch,'^فرع +','')) END
$$;
INSERT INTO contract_private.agent_provinces SELECT workspace,branch_name,branch_name FROM contract_private.province_agents WHERE name<>'';
INSERT INTO contract_private.agent_contacts SELECT workspace,branch_name,name FROM contract_private.province_agents WHERE name<>'';
ALTER FUNCTION public.workspace_tools(uuid,text,jsonb) RENAME TO workspace_archive_tools;
ALTER FUNCTION public.workspace_archive_tools(uuid,text,jsonb) SET SCHEMA contract_private;
CREATE FUNCTION public.workspace_tools(actor uuid,action text,p jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c uuid; scope uuid; row_data jsonb; old_data jsonb; result jsonb;
BEGIN
 IF action NOT IN ('agent_directory','agent_directory_save','layout_revision') THEN RETURN contract_private.workspace_archive_tools(actor,action,p); END IF;
 SELECT id INTO c FROM app.companies WHERE active AND code=p->>'company';
 IF NOT contract_private.is_member(c,actor) OR contract_private.department(c,actor)='agent' THEN RAISE insufficient_privilege; END IF;
 scope:=contract_private.permission_scope(c);
 IF action='layout_revision' THEN
  IF contract_private.department(c,actor) NOT IN ('contracts','management') THEN RAISE insufficient_privilege; END IF;
  RETURN to_jsonb(coalesce((SELECT revision::text FROM contract_private.layout_heads WHERE company_id=scope),'0'));
 END IF;
 IF action='agent_directory_save' THEN
  IF NOT contract_private.is_admin(c,actor) THEN RAISE insufficient_privilege; END IF;
  PERFORM 1 FROM app.companies WHERE id=scope FOR UPDATE;
  old_data:=public.workspace_tools(actor,'agent_directory',p);
  IF p->'previous' IS DISTINCT FROM old_data THEN RAISE serialization_failure; END IF;
  IF jsonb_typeof(p->'agents') IS DISTINCT FROM 'array' OR jsonb_array_length(p->'agents')>256 THEN RAISE invalid_parameter_value; END IF;
  IF EXISTS(SELECT FROM jsonb_array_elements(p->'agents') r GROUP BY btrim(r->>'province') HAVING count(DISTINCT btrim(r->>'name'))>1)
   OR EXISTS(SELECT FROM jsonb_array_elements(p->'agents') r GROUP BY r->>'branch' HAVING count(*)>1) THEN RAISE invalid_parameter_value; END IF;
  FOR row_data IN SELECT jsonb_array_elements(p->'agents') LOOP
   IF jsonb_typeof(row_data->'name') IS DISTINCT FROM 'string' OR jsonb_typeof(row_data->'province') IS DISTINCT FROM 'string'
    OR NOT EXISTS(SELECT FROM app.branches WHERE company_id=c AND active AND name=row_data->>'branch') THEN RAISE invalid_parameter_value; END IF;
   INSERT INTO contract_private.agent_provinces VALUES(scope,row_data->>'branch',btrim(row_data->>'province'))
    ON CONFLICT(workspace,branch) DO UPDATE SET province=EXCLUDED.province;
   INSERT INTO contract_private.agent_contacts VALUES(scope,btrim(row_data->>'province'),btrim(row_data->>'name'))
    ON CONFLICT(workspace,province) DO UPDATE SET name=EXCLUDED.name;
  END LOOP;
 END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('branch',b.name,'province',n.province,'name',coalesce(a.name,'')) ORDER BY b.name),'[]') INTO result
 FROM app.branches b LEFT JOIN contract_private.agent_provinces m ON m.workspace=scope AND m.branch=b.name
 CROSS JOIN LATERAL(SELECT coalesce(m.province,contract_private.branch_province(b.name)) AS province)n
 LEFT JOIN contract_private.agent_contacts a ON a.workspace=scope AND a.province=n.province
 WHERE b.company_id=c AND b.active AND contract_private.can_branch(c,b.id,actor);
 IF action='agent_directory_save' THEN INSERT INTO app.audit_events(company_id,actor_id,action,entity_type,entity_id,detail)
  VALUES(c,actor,'agent_directory_save','companies',scope::text,jsonb_build_object('before',old_data,'after',result)); END IF;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION contract_private.branch_province(text),contract_private.workspace_archive_tools(uuid,text,jsonb),public.workspace_tools(uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.workspace_tools(uuid,text,jsonb) TO service_role;
