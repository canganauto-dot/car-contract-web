-- The signed print remains immutable. Resolve the public field list at scan time
-- for primary dealer-transfer books, using only values tied to this printed UUID.
CREATE FUNCTION contract_private.dealer_qr_fields(q public.ownership_qr)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE
 scope_key text:=split_part(q.sheet_key,'/',1);
 page_id text:=split_part(q.sheet_key,'/',2);
 workspace uuid;
 previous_page jsonb;
 current_page jsonb;
 names jsonb;
 node jsonb;
 chosen jsonb;
 printed jsonb;
 saved jsonb;
 result jsonb;
BEGIN
 IF NOT q.approved OR q.archive_removed_at IS NOT NULL OR NOT q.ownership_letter OR q.branch_id IS NULL
    OR q.sheet_key IS NULL OR page_id !~ '^[0-9]{1,9}$' OR q.sheet_key <> 'book:'||page_id||'/'||page_id
    OR q.record_key IS NULL OR q.record_key LIKE 'qr-letter-%' THEN RETURN NULL; END IF;
 SELECT contract_private.permission_scope(c.id) INTO workspace FROM app.companies c WHERE c.code=q.company;
 -- Read the latest approved revision and the one in force when the sheet was issued.
 -- A fork or a different book reusing a slot must never reinterpret an old code.
 WITH versions AS MATERIALIZED (
   SELECT v.id,v.created_at FROM app.templates t JOIN app.template_versions v ON v.template_id=t.id
   JOIN app.companies c ON c.id=t.company_id
   WHERE t.template_key=scope_key AND contract_private.permission_scope(c.id)=workspace
 ), heads AS (
   SELECT (SELECT id FROM versions ORDER BY created_at DESC,id LIMIT 1) current_id,
          (SELECT id FROM versions WHERE created_at<=q.issued_at ORDER BY created_at DESC,id LIMIT 1) previous_id
 )
 SELECT jsonb_path_query_first(now_v.layout,'$.pages[*] ? (@.id == $id)',jsonb_build_object('id',page_id::integer)),
        jsonb_path_query_first(old_v.layout,'$.pages[*] ? (@.id == $id)',jsonb_build_object('id',page_id::integer)),
        now_v.layout->'variableLabels'
 INTO current_page,previous_page,names FROM heads JOIN app.template_versions now_v ON now_v.id=heads.current_id
 JOIN app.template_versions old_v ON old_v.id=heads.previous_id;
 IF current_page IS NULL OR previous_page IS NULL
    OR coalesce(current_page->>'sheetCode','sheet-'||page_id)<>coalesce(previous_page->>'sheetCode','sheet-'||page_id)
    OR regexp_replace(coalesce(current_page->>'name',''),'[ـً-ٟ]','','g') !~ 'نقل\s+(ال)?ملكية.*(تجار|تاجر)'
    OR regexp_replace(coalesce(previous_page->>'name',''),'[ـً-ٟ]','','g') !~ 'نقل\s+(ال)?ملكية.*(تجار|تاجر)'
 THEN RETURN NULL; END IF;
 SELECT n INTO node FROM jsonb_array_elements(current_page->'nodes') n
 WHERE n->>'binding'='documentQR' ORDER BY (jsonb_typeof(n->'qrFields')='array') DESC NULLS LAST LIMIT 1;
 IF node IS NULL OR current_page->'qrRemoved'='true'::jsonb THEN RETURN NULL; END IF;
 chosen:=coalesce(current_page->'qrFields',node->'qrFields');
 IF jsonb_typeof(chosen) IS DISTINCT FROM 'array' THEN RETURN NULL; END IF;
 IF jsonb_array_length(chosen)>24 THEN RETURN '[]'::jsonb; END IF;
 -- Public corrections take precedence. Private print-only fields require the
 -- explicit approved selection and are never returned as an unfiltered object.
 SELECT coalesce(q.details,'[]')||l.fields INTO printed
 FROM contract_private.ownership_letter_content l WHERE l.id=q.id;
 IF printed IS NULL THEN RETURN NULL; END IF;
 SELECT r.custom_fields INTO saved FROM app.contracts c
 JOIN app.companies co ON co.id=c.company_id AND co.code=q.company
 JOIN app.revisions r ON r.contract_id=c.id AND r.company_id=c.company_id AND r.branch_id=c.branch_id
 WHERE c.client_key=q.record_key AND c.branch_id=q.branch_id AND r.state='finalized'
   AND r.custom_fields#>>ARRAY['verificationCodes',page_id,'id']=q.id::text
 ORDER BY r.revision_no LIMIT 1;
 WITH selected AS (
   SELECT key,min(pos) pos FROM jsonb_array_elements_text('["externalBuyer","buyer"]'::jsonb||chosen)
     WITH ORDINALITY s(key,pos) WHERE key~'^[A-Za-z][A-Za-z0-9_]{0,64}$' GROUP BY key
 ), rows AS (
   SELECT s.key,s.pos,CASE s.key WHEN 'externalBuyer' THEN 'التاجر' WHEN 'buyer' THEN 'المشتري'
          ELSE coalesce(nullif(f.item->>'label',''),nullif(left(names->>s.key,80),''),s.key) END label,
          coalesce(f.item->>'value',CASE WHEN s.key='externalBuyer' AND jsonb_typeof(saved->s.key)='string'
             THEN saved->>s.key WHEN jsonb_typeof(saved->'bookValues'->s.key) IN ('string','number','boolean')
             THEN saved->'bookValues'->>s.key END,'') value
   FROM selected s LEFT JOIN LATERAL (
      SELECT item FROM jsonb_array_elements(printed) WITH ORDINALITY v(item,i) WHERE item->>'key'=s.key ORDER BY i LIMIT 1
   ) f ON true
 )
 SELECT CASE WHEN count(*)<=24 THEN jsonb_agg(jsonb_build_object('key',key,'label',label,'value',left(value,2000)) ORDER BY pos)
             ELSE '[]'::jsonb END INTO result FROM rows;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION contract_private.dealer_qr_fields(public.ownership_qr) FROM PUBLIC,anon,authenticated,service_role;

-- Keep the original approval gate, per-code hidden keys, fingerprint and issue/retry paths.
DO $migration$
DECLARE
 src text:=pg_get_functiondef('contract_private.workspace_document_qr(uuid,text,jsonb)'::regprocedure);
 marker text:='IF action=''verify'' THEN SELECT coalesce(jsonb_agg(f ORDER BY i),''[]'') INTO fields';
BEGIN
 IF strpos(src,marker)=0 THEN RAISE EXCEPTION 'Unexpected verification function definition'; END IF;
 EXECUTE replace(src,marker,
   'IF action=''verify'' AND r.approved AND r.archive_removed_at IS NULL THEN fields:=coalesce(contract_private.dealer_qr_fields(r),fields); END IF; '||marker);
END $migration$;
