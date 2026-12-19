-- All trading names in a workspace use the same agency criteria.
-- No backfill: edits apply on the next publication, not to old print receipts.
CREATE TABLE contract_private.agency_preferences (
 workspace uuid PRIMARY KEY REFERENCES app.companies,
 minimum integer NOT NULL CHECK (minimum BETWEEN 1000 AND 999999999),
 maximum integer CHECK (maximum BETWEEN minimum AND 999999999),
 title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 100),
 wording text NOT NULL CHECK (length(btrim(wording)) BETWEEN 1 AND 1200),
 version integer NOT NULL CHECK (version>0),
 changed_by uuid NOT NULL REFERENCES app.employees
);
ALTER TABLE contract_private.agency_preferences ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON contract_private.agency_preferences FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION contract_private.agency_policy(co uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce((SELECT to_jsonb(s)-'workspace'-'changed_by' FROM contract_private.agency_preferences s WHERE s.workspace=co),
   jsonb_build_object('minimum',500000,'maximum',null,'version',0,
      'title','طلب تنظيم وكالات','wording','يرجى التفضّل بتنظيم الوكالات الخاصة بالمركبات المدرجة أدناه.'))
$$;

CREATE FUNCTION contract_private.needs_agency(d jsonb,policy jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 WITH digits AS (
  SELECT regexp_replace(translate(coalesce(d->>'formFees',''),'٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹','01234567890123456789'),'[,،٬.[:space:]]','','g') s
 ), fees AS (SELECT CASE WHEN s ~ '^[0-9]{1,24}$' THEN s::numeric ELSE 0 END n FROM digits),
 dinars AS (SELECT CASE WHEN n<1000 THEN n*1000 ELSE n END amount FROM fees)
 SELECT CASE d->>'agencyChoice' WHEN 'yes' THEN true WHEN 'no' THEN false
   ELSE amount>=coalesce((policy->>'minimum')::integer,500000)
    AND (policy->>'maximum' IS NULL OR amount<=(policy->>'maximum')::integer) END FROM dinars
$$;
CREATE OR REPLACE FUNCTION contract_private.needs_agency(d jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path='' AS $$ SELECT contract_private.needs_agency(d,'{}'::jsonb) $$;

CREATE FUNCTION contract_private.set_agency_policy(co uuid,actor uuid,p jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE prev jsonb; saved jsonb; low integer; high integer;
 title_text text:=btrim(p->>'title'); body_text text:=btrim(p->>'wording');
BEGIN
 IF contract_private.is_admin(co,actor) IS NOT TRUE THEN RAISE insufficient_privilege; END IF;
 IF coalesce(p->>'minimum','') !~ '^[1-9][0-9]{3,8}$' OR
    (p->>'maximum' IS NOT NULL AND p->>'maximum' !~ '^[1-9][0-9]{3,8}$') OR
    coalesce(length(title_text),0) NOT BETWEEN 1 AND 100 OR coalesce(length(body_text),0) NOT BETWEEN 1 AND 1200
    OR jsonb_typeof(p->'title')<>'string' OR jsonb_typeof(p->'wording')<>'string'
    OR title_text !~ '[^[:space:]]' OR body_text !~ '[^[:space:]]' THEN RAISE invalid_parameter_value; END IF;
 low:=(p->>'minimum')::integer; high:=(p->>'maximum')::integer;
 IF high<low THEN RAISE invalid_parameter_value; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('agency-settings:'||co::text,0));
 prev:=contract_private.agency_policy(co);
 IF prev->>'version' IS DISTINCT FROM p->>'version' THEN RAISE SQLSTATE 'PT409'; END IF;
 INSERT INTO contract_private.agency_preferences AS s(workspace,minimum,maximum,title,wording,version,changed_by)
 VALUES(co,low,high,title_text,body_text,1,actor)
 ON CONFLICT(workspace) DO UPDATE SET minimum=excluded.minimum,maximum=excluded.maximum,title=excluded.title,
    wording=excluded.wording,version=s.version+1,changed_by=actor
 RETURNING to_jsonb(s)-'workspace'-'changed_by' INTO saved;
 INSERT INTO app.audit_events(company_id,actor_id,action,entity_type,entity_id,detail)
 VALUES(co,actor,'agency_settings','agency_preferences',co::text,jsonb_build_object('previous',prev,'current',saved));
 RETURN saved;
END $$;
REVOKE ALL ON FUNCTION contract_private.agency_policy(uuid),contract_private.needs_agency(jsonb,jsonb),
 contract_private.set_agency_policy(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;

-- Freeze the original wording with the request. It is part of the preview
-- proof, including when an existing request is corrected within seven days.
ALTER TABLE contract_private.agency_batches ADD COLUMN request_text jsonb NOT NULL
 DEFAULT '{"title":"طلب تنظيم وكالات","wording":"يرجى التفضّل بتنظيم الوكالات الخاصة بالمركبات المدرجة أدناه."}';

DO $patch$
DECLARE item record; src text;
BEGIN
 FOR item IN SELECT * FROM (VALUES
  ('contract_private.agency_row(contract_private.agency_items)'::regprocedure,
    $old$RETURN coalesce(frozen,contract_private.agency_fields(data,brand))||a.overrides||$old$,
    $new$data:=coalesce(frozen,contract_private.agency_fields(data,brand))||a.overrides;
 IF data->>'companyName' IS NULL OR frozen->>'company' IS DISTINCT FROM data->>'company' THEN
   data:=data||jsonb_build_object('companyName',(SELECT c.name FROM app.companies c
      WHERE c.code=data->>'company' AND contract_private.permission_scope(c.id)=a.workspace));
 END IF;
 RETURN (data-'notes')||$new$),
  ('public.agency_register(uuid,text,jsonb)'::regprocedure,
    $old$'vin','plate','car','model','notes'$old$,
    $new$'vin','plate','car','model'$new$),
  ('contract_private.sync_agency()'::regprocedure,
    $old$contract_private.needs_agency(payload)$old$,
    $new$contract_private.needs_agency(payload,contract_private.agency_policy(contract_private.permission_scope(f.company_id)))$new$),
  ('public.contract_portal(uuid,text,jsonb)'::regprocedure,
    $old$'writingBranchIds',contract_private.writing_branch_ids(c.id,actor)$old$,
    $new$'writingBranchIds',contract_private.writing_branch_ids(c.id,actor),
       'agencyPolicy',CASE WHEN contract_private.is_admin(c.id,actor)
         THEN contract_private.agency_policy(contract_private.permission_scope(c.id))
         ELSE contract_private.agency_policy(contract_private.permission_scope(c.id))-'title'-'wording'-'version' END$new$),
  ('public.agency_register(uuid,text,jsonb)'::regprocedure,
    $old$IF action='agency_list' THEN$old$,
    $new$IF action='agency_settings' THEN RETURN contract_private.set_agency_policy(co,actor,p); END IF;
 IF action='agency_list' THEN$new$),
  ('public.agency_register(uuid,text,jsonb)'::regprocedure,
    $old$'rows',b.print_rows,'original',true$old$,
    $new$'rows',b.print_rows,'original',true,'requestText',b.request_text$new$),
  ('public.agency_register(uuid,text,jsonb)'::regprocedure,
    $old$'revision',coalesce(b.revision,0)+1,'rows',items$old$,
    $new$'revision',coalesce(b.revision,0)+1,'rows',items,
   'requestText',coalesce(b.request_text,contract_private.agency_policy(co)-'version'-'minimum'-'maximum')$new$),
  ('public.agency_register(uuid,text,jsonb)'::regprocedure,
    $old$issued_by,print_rows)
    VALUES(chosen,co,year_no,num,actor,items)$old$,
    $new$issued_by,print_rows,request_text)
    VALUES(chosen,co,year_no,num,actor,items,result->'requestText')$new$)
 ) AS patch(fn,needle,replacement)
 LOOP
  src:=pg_get_functiondef(item.fn);
  IF cardinality(string_to_array(src,item.needle))<>2 THEN RAISE EXCEPTION 'Unexpected agency routine: %',item.fn; END IF;
  EXECUTE replace(src,item.needle,item.replacement);
 END LOOP;
END
$patch$;
