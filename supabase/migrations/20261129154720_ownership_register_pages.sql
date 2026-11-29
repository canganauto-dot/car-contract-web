-- Index the ownership pages of an issued revision independently of its visible QR.
CREATE TABLE contract_private.transfer_prints (
 revision_id uuid NOT NULL REFERENCES app.revisions(id), page_id integer NOT NULL,
 title text NOT NULL, entry_id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
 PRIMARY KEY(revision_id,page_id)
);
ALTER TABLE contract_private.transfer_prints ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON contract_private.transfer_prints FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION contract_private.transfer_pages(data jsonb,manifest jsonb)
RETURNS TABLE(page_id integer,title text) LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 WITH listed AS (
  SELECT j->>'id' AS id,left(j->>'name',160) AS title FROM jsonb_array_elements(
    CASE WHEN jsonb_typeof(manifest)='array' THEN manifest ELSE '[]'::jsonb END) j
  UNION ALL
  SELECT data->>'standaloneBook',left(coalesce(nullif(data->>'bookTitle',''),'نقل ملكية'),160)
  WHERE data->>'standaloneBook' IN ('0','12001') OR data->>'bookTitle' ~ 'نقل[[:space:]]+(ال)?ملكية'
 )
 SELECT DISTINCT ON(id) id::integer,title FROM listed WHERE id ~ '^[0-9]{1,9}$' AND title IS NOT NULL ORDER BY id,title
$$;
CREATE FUNCTION contract_private.index_transfer_prints() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 INSERT INTO contract_private.transfer_prints(revision_id,page_id,title)
 SELECT r.id,t.page_id,t.title FROM app.revisions r CROSS JOIN LATERAL
  contract_private.transfer_pages(r.custom_fields,r.company_snapshot->'issuedOwnershipPages') t
 WHERE r.id=NEW.current_revision_id AND r.contract_id=NEW.id AND r.state='finalized' ON CONFLICT DO NOTHING;
 RETURN NEW;
END $$;
CREATE TRIGGER index_transfer_prints AFTER UPDATE OF current_revision_id ON app.contracts FOR EACH ROW
 WHEN (NEW.current_revision_id IS NOT NULL AND NEW.current_revision_id IS DISTINCT FROM OLD.current_revision_id)
 EXECUTE FUNCTION contract_private.index_transfer_prints();
INSERT INTO contract_private.transfer_prints(revision_id,page_id,title)
 SELECT r.id,t.page_id,t.title FROM app.contracts c JOIN app.revisions r ON r.id=c.current_revision_id
 CROSS JOIN LATERAL contract_private.transfer_pages(r.custom_fields,NULL) t WHERE c.archive_removed_at IS NULL;
REVOKE ALL ON FUNCTION contract_private.transfer_pages(jsonb,jsonb),contract_private.index_transfer_prints() FROM PUBLIC,anon,authenticated,service_role;

-- Keep the existing authorized QR query and its keyset order. Merge only issued pages
-- without a corresponding verification record (including intentionally removed records).
CREATE FUNCTION contract_private.printed_transfers(actor uuid,p jsonb,qr_rows jsonb) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 WITH scope AS (SELECT id FROM app.companies WHERE active AND code=p->>'company'),
 pages AS (
 SELECT t.entry_id id,r.finalized_at issued_at,jsonb_build_object('id',t.entry_id,'record',c.client_key,'page_id',t.page_id,'title',t.title,
  'paper_only',true,'company',co.code,'branch',b.name,'issued_at',r.finalized_at,'can_change',false,'editable',false,
  'fields',fields.val) item
 FROM contract_private.transfer_prints t JOIN app.revisions r ON r.id=t.revision_id JOIN app.contracts c ON c.current_revision_id=r.id
 JOIN app.companies co ON co.id=c.company_id AND co.active JOIN app.branches b ON b.id=c.branch_id
 CROSS JOIN scope CROSS JOIN LATERAL (SELECT jsonb_agg(jsonb_build_object('key',f.k,'label',f.label,'value',r.custom_fields->>f.k) ORDER BY f.pos) val
 FROM (VALUES (1,'buyer','المشتري'),(2,'vin','الشاصي'),(3,'car','المركبة'),(4,'plate','اللوحة'),(5,'model','الموديل'),
  (6,'color','اللون'),(7,'number','العدد'),(8,'organizer','المنظم')) f(pos,k,label) WHERE nullif(r.custom_fields->>f.k,'') IS NOT NULL) fields
 WHERE c.archive_removed_at IS NULL AND contract_private.permission_scope(co.id)=contract_private.permission_scope(scope.id)
 AND contract_private.department(co.id,actor) IN ('contracts','management','agent') AND contract_private.can_branch(co.id,b.id,actor)
 AND (nullif(p->>'branch','') IS NULL OR b.name=p->>'branch')
 AND (nullif(btrim(p->>'search'),'') IS NULL OR strpos(lower(concat_ws(' ',b.name,t.title,r.custom_fields->>'buyer',r.custom_fields->>'vin',r.custom_fields->>'car',r.custom_fields->>'plate',r.custom_fields->>'number')),lower(btrim(p->>'search')))>0)
 AND NOT EXISTS(SELECT FROM public.ownership_qr o WHERE o.company=co.code AND o.branch_id=b.id AND o.record_key=c.client_key AND o.ownership_letter
  AND (split_part(o.sheet_key,'/',2)=t.page_id::text OR o.sheet_key IS NULL AND t.page_id=0))
 AND (p->>'before' IS NULL OR r.finalized_at<(p->>'before')::timestamptz OR (r.finalized_at=(p->>'before')::timestamptz AND t.entry_id>(p->>'cursor')::uuid))
 ORDER BY r.finalized_at DESC,t.entry_id LIMIT 25
 ), merged AS (
 SELECT (j->>'id')::uuid id,(j->>'issued_at')::timestamptz issued_at,j AS item FROM jsonb_array_elements(qr_rows) j
 UNION ALL SELECT * FROM pages ORDER BY issued_at DESC,id LIMIT 25
 ) SELECT coalesce(jsonb_agg(item ORDER BY issued_at DESC,id),'[]') FROM merged
$$;
REVOKE ALL ON FUNCTION contract_private.printed_transfers(uuid,jsonb,jsonb) FROM PUBLIC,anon,authenticated,service_role;
DO $migration$
DECLARE def text; marker text; fn regprocedure:='contract_private.workspace_archive_tools(uuid,text,jsonb)'::regprocedure;
BEGIN
 def:=pg_get_functiondef(fn);
 marker:='SELECT o.id,o.company,o.record_key AS record,';
 IF strpos(def,marker)=0 THEN RAISE EXCEPTION 'Missing ownership row definition'; END IF;
 def:=replace(def,marker,'SELECT o.id,o.sheet_key,o.company,o.record_key AS record,');
 marker:='RETURN coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.issued_at DESC,x.id)';
 IF strpos(def,marker)=0 THEN RAISE EXCEPTION 'Missing ownership list definition'; END IF;
 def:=replace(def,marker,'result:=coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.issued_at DESC,x.id)');
 marker:='ELSIF action=''ownership_remove'' THEN';
 IF strpos(def,marker)=0 THEN RAISE EXCEPTION 'Missing ownership list return'; END IF;
 def:=replace(def,marker,'IF p->>''includePrinted''=''true'' THEN RETURN contract_private.printed_transfers(actor,p,result); END IF; RETURN result; '||marker);
 EXECUTE def;
 fn:='public.workspace_documents(uuid,jsonb)'::regprocedure;def:=pg_get_functiondef(fn);
 marker:='=coalesce(p->>''collection''=''letters'',false))';
 IF strpos(def,marker)=0 THEN RAISE EXCEPTION 'Missing register collection predicate'; END IF;
 EXECUTE replace(def,marker,'=coalesce(p->>''collection''=''letters'',false) AND (p->>''collection'' IS DISTINCT FROM ''letters'' OR NOT EXISTS(
  SELECT FROM contract_private.transfer_prints t WHERE t.revision_id=r.id AND t.page_id::text=d.payload->>''standaloneBook'')))');
END $migration$;
