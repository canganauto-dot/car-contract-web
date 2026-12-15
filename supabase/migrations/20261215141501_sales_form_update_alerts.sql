-- Capture the employee who actually published or corrected this version.
-- An existing notification must not change its attribution after a later edit.
ALTER TABLE contract_private.form_alerts ADD COLUMN event_actor_name text;

-- Update only the event discriminator and attribution in the existing workflow.
-- Retain the same review permissions, recipient checks, deduplication and leases.
DO $migration$
DECLARE src text; marker text;
BEGIN
 src:=pg_get_functiondef('contract_private.form_notice_audience(uuid,uuid,uuid,text,uuid,text)'::regprocedure);
 IF strpos(src,$q$kind='published'$q$)=0 OR strpos(src,$q$kind IN ('published','approved')$q$)=0
 THEN RAISE EXCEPTION 'Missing sales notification audience'; END IF;
 src:=replace(src,$q$kind='published'$q$,$q$kind IN ('published','updated')$q$);
 EXECUTE replace(src,$q$kind IN ('published','approved')$q$,$q$kind IN ('published','updated','approved')$q$);

 src:=pg_get_functiondef('contract_private.sales_before_inbox(uuid,text,jsonb)'::regprocedure);
 marker:=$q$IF msg IS NOT NULL THEN INSERT INTO contract_private.form_alerts(recipient,company_id,branch_id,form_id,version,kind)$q$;
 IF strpos(src,marker)=0 THEN RAISE EXCEPTION 'Missing form notification insert'; END IF;
 src:=replace(src,marker,$q$IF msg='published' AND (action='form_correct' OR f.first_release IS NOT NULL) THEN
   msg:='updated';
  END IF;
  IF msg IS NOT NULL THEN INSERT INTO contract_private.form_alerts(recipient,company_id,branch_id,form_id,version,kind,event_actor_name)$q$);
 marker:='cur.id,cur.version,msg FROM app.company_memberships m';
 IF strpos(src,marker)=0 THEN RAISE EXCEPTION 'Missing form notification values'; END IF;
 EXECUTE replace(src,marker,$q$cur.id,cur.version,msg,
    CASE WHEN msg IN ('published','updated') THEN (SELECT display_name FROM app.employees WHERE id=actor) END
   FROM app.company_memberships m$q$);

 -- Keep attribution inside the existing can_branch check for both delivery paths.
 src:=pg_get_functiondef('contract_private.sales_forms_before_agent(uuid,text,jsonb)'::regprocedure);
 marker:=$q$'publisher',(SELECT display_name FROM app.employees WHERE id=s.author)$q$;
 IF strpos(src,marker)=0 THEN RAISE EXCEPTION 'Missing inbox attribution'; END IF;
 EXECUTE replace(src,marker,$q$'publisher',coalesce(n.event_actor_name,(SELECT display_name FROM app.employees WHERE id=s.author))$q$);
 src:=pg_get_functiondef('public.form_devices(uuid,text,jsonb)'::regprocedure);
 marker:=$q$'publisher',left(e.display_name,100)$q$;
 IF strpos(src,marker)=0 THEN RAISE EXCEPTION 'Missing push attribution'; END IF;
 EXECUTE replace(src,marker,$q$'publisher',left(coalesce(a.event_actor_name,e.display_name),100)$q$);
END $migration$;
