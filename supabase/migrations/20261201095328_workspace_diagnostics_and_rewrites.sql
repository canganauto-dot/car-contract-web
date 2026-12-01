-- An issued record may be corrected by the contracts desk in its own branch.
-- Keep the existing version check, draft-owner lock, repeat approval and audit chain.
DO $migration$
DECLARE old_guard text := 'IF (ct.current_revision_id IS NOT NULL OR actor<>rr.assigned_by) AND NOT contract_private.can_manage(co.id,rr.branch_id,actor) THEN';
 new_guard text := $guard$IF (ct.current_revision_id IS NOT NULL OR actor<>rr.assigned_by)
 AND NOT contract_private.can_manage(co.id,rr.branch_id,actor)
 AND NOT (ct.current_revision_id IS NOT NULL AND ct.archive_removed_at IS NULL
   AND contract_private.department(co.id,actor)='contracts'
   AND (w.draft IS NULL OR w.draft_owner=actor)
   AND (action IN ('draft','issue') OR action='remove' AND w.draft_owner=actor)) THEN$guard$;
 src text := pg_get_functiondef('contract_private.archive_op(uuid,text,jsonb)'::regprocedure);
BEGIN
 IF strpos(src,old_guard)=0 THEN RAISE EXCEPTION 'Unexpected archive authorization version'; END IF;
 EXECUTE replace(src,old_guard,new_guard);
END $migration$;

CREATE TABLE contract_private.workspace_errors (
 company_id uuid NOT NULL REFERENCES app.companies,
 branch_id uuid NOT NULL,
 reporter uuid NOT NULL REFERENCES app.employees,
 minute bigint NOT NULL,
 stage text NOT NULL,
 category text NOT NULL,
 received timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(company_id,reporter,minute,stage,category),
 FOREIGN KEY(company_id,branch_id) REFERENCES app.branches(company_id,id)
);
ALTER TABLE contract_private.workspace_errors ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON contract_private.workspace_errors FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX workspace_errors_recent ON contract_private.workspace_errors(received DESC);

CREATE FUNCTION public.workspace_diagnostics(actor uuid,action text,p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c uuid; b uuid; t bigint:=floor(extract(epoch FROM now())/60);
BEGIN
 SELECT id INTO c FROM app.companies WHERE code=p->>'company' AND active;
 IF actor IS NULL OR NOT contract_private.is_member(c,actor) THEN RAISE insufficient_privilege; END IF;
 IF action='diagnostic_list' THEN
  IF NOT contract_private.is_admin(c,actor) AND NOT EXISTS(SELECT FROM app.branches br WHERE br.company_id=c AND contract_private.can_manage(c,br.id,actor)) THEN RAISE insufficient_privilege; END IF;
  RETURN coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.at DESC) FROM
   (SELECT to_timestamp(e.minute*60) AS at,br.name AS branch,e.stage,e.category FROM contract_private.workspace_errors e
    JOIN app.branches br ON br.id=e.branch_id WHERE e.company_id=c AND contract_private.can_manage(c,e.branch_id,actor)
    AND e.received>now()-interval '30 days' ORDER BY e.minute DESC,e.received DESC LIMIT 150) q),'[]');
 END IF;
 IF action IS DISTINCT FROM 'diagnostic_report' OR jsonb_typeof(p->'events') IS DISTINCT FROM 'array' THEN RAISE invalid_parameter_value; END IF;
 IF jsonb_array_length(p->'events')>40 THEN RAISE invalid_parameter_value; END IF;
 SELECT id INTO b FROM app.branches WHERE company_id=c AND active AND contract_private.can_branch(c,id,actor)
 ORDER BY (id::text=coalesce(p->>'branch','')) DESC,id LIMIT 1;
 IF b IS NULL THEN RAISE insufficient_privilege; END IF;
 DELETE FROM contract_private.workspace_errors WHERE received<now()-interval '30 days';
 INSERT INTO contract_private.workspace_errors(company_id,branch_id,reporter,minute,stage,category)
 SELECT c,b,actor,x.minute,CASE WHEN x.stage IN ('startup','font','renderer','runtime','login','refresh','session','document_page','draft','issue','read','download','upload','layouts','forms_list','form_publish','form_save','number','qr_issue','list','print') THEN x.stage ELSE 'request' END,x.category
 FROM jsonb_to_recordset(p->'events') x(minute bigint,stage text,category text)
 WHERE x.minute BETWEEN t-43200 AND t+5 AND x.category IN ('offline','timeout','network','session','denied','server','response','font','renderer','storage','other','conflict','request')
 ON CONFLICT DO NOTHING;
 RETURN 'true';
END $$;
REVOKE ALL ON FUNCTION public.workspace_diagnostics(uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.workspace_diagnostics(uuid,text,jsonb) TO service_role;
