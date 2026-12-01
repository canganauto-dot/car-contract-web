-- Separate signed scans for an attachment or an issued QR without a parent revision.
CREATE TABLE contract_private.transfer_scans (
  version_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  company_id uuid NOT NULL REFERENCES app.companies, branch_id uuid NOT NULL,
  unit_id uuid NOT NULL, revision_id uuid REFERENCES app.revisions,
  request_id uuid NOT NULL, actor_id uuid NOT NULL REFERENCES app.employees,
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  byte_size integer NOT NULL CHECK (byte_size BETWEEN 1 AND 15000000),
  object_key text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (actor_id,request_id),
  FOREIGN KEY(company_id,branch_id) REFERENCES app.branches(company_id,id)
);
CREATE INDEX transfer_scans_by_unit ON contract_private.transfer_scans(company_id,branch_id,unit_id,version_id DESC);
ALTER TABLE contract_private.transfer_scans ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON contract_private.transfer_scans FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION contract_private.latest_transfer_scan(t contract_private.transfer_register)
RETURNS SETOF contract_private.transfer_scans LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT s.* FROM contract_private.transfer_scans s
 WHERE s.company_id=t.company_id AND s.branch_id=t.branch_id AND
 ((s.unit_id=t.unit_id AND s.revision_id IS NOT DISTINCT FROM t.revision_id)
  OR (s.revision_id IS NULL AND s.unit_id=t.id))
 ORDER BY s.version_id DESC LIMIT 1
$$;
REVOKE ALL ON FUNCTION contract_private.latest_transfer_scan(contract_private.transfer_register) FROM PUBLIC,anon,authenticated,service_role;

-- Validate access before either accepting the PDF body or publishing its private storage key.
CREATE FUNCTION contract_private.write_transfer_scan(actor uuid,action text,p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE u contract_private.transfer_register; prev contract_private.transfer_scans; req uuid:=(p->>'request')::uuid;
 digest text:=p->>'hash'; size integer:=(p->>'size')::integer; path text;
BEGIN
 SELECT t.* INTO u FROM contract_private.transfer_register t WHERE t.company=p->>'company' AND t.unit_id=(p->>'id')::uuid
 AND contract_private.department(t.company_id,actor) IN ('management','contracts') AND contract_private.can_branch(t.company_id,t.branch_id,actor);
 IF NOT FOUND OR u.standalone OR actor IS NULL OR u.revision_id IS DISTINCT FROM (p->>'revision')::uuid THEN RAISE insufficient_privilege; END IF;
 IF action='ownership_scan_check' THEN RETURN 'true'::jsonb; END IF;
 IF req IS NULL OR digest IS NULL OR digest !~ '^[0-9a-f]{64}$' OR size IS NULL OR size NOT BETWEEN 1 AND 15000000 THEN RAISE invalid_parameter_value; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(u.unit_id::text,0));
 path:=u.company_id||'/'||u.branch_id||'/transfers/'||u.unit_id||'/'||digest||'.pdf';
 SELECT * INTO prev FROM contract_private.transfer_scans s WHERE s.actor_id=actor AND s.request_id=req;
 IF FOUND THEN
  IF prev.object_key<>path OR prev.byte_size<>size OR prev.revision_id IS DISTINCT FROM u.revision_id THEN RAISE invalid_parameter_value; END IF;
  RETURN jsonb_build_object('path',path,'done',true);
 END IF;
 SELECT * INTO prev FROM contract_private.latest_transfer_scan(u);
 IF prev.object_key=path AND prev.byte_size=size THEN RETURN jsonb_build_object('path',path,'done',true); END IF;
 IF action='ownership_scan_publish' THEN
  INSERT INTO contract_private.transfer_scans(company_id,branch_id,unit_id,revision_id,actor_id,request_id,sha256,byte_size,object_key)
   VALUES(u.company_id,u.branch_id,u.unit_id,u.revision_id,actor,req,digest,size,path);
  INSERT INTO app.audit_events(company_id,branch_id,actor_id,action,entity_type,entity_id,request_id)
   VALUES(u.company_id,u.branch_id,actor,'upload','ownership_signed_pdf',u.unit_id::text,req::text);
 ELSIF action<>'ownership_scan_reserve' THEN RAISE invalid_parameter_value; END IF;
 RETURN jsonb_build_object('path',path,'done',action='ownership_scan_publish');
END $$;
REVOKE ALL ON FUNCTION contract_private.write_transfer_scan(uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION contract_private.ownership_archive(actor uuid,action text,p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE requested_company uuid; u contract_private.transfer_register; s app.revisions; doc app.documents; scan contract_private.transfer_scans; result jsonb; model jsonb; scope text; layout jsonb;
 pages jsonb:='[]'; pg integer; fields jsonb; vals jsonb; captured jsonb; code uuid; brand jsonb; ids integer[]; page_keys text[];
BEGIN
 SELECT id INTO requested_company FROM app.companies co WHERE co.code=p->>'company' AND co.active;
 IF actor IS NULL OR coalesce(contract_private.department(requested_company,actor),'') NOT IN ('agent','contracts','management') THEN RAISE insufficient_privilege; END IF;
 IF action='ownership_list' THEN
  SELECT coalesce(jsonb_agg(x.item ORDER BY x.issued_at DESC,x.id),'[]') INTO result FROM (
   SELECT t.issued_at,t.id,(to_jsonb(t)-'qr_fields'-'company_id'-'branch_id')||jsonb_build_object('fields',f.val,
    'can_change',NOT t.paper_only AND (contract_private.can_manage(t.company_id,t.branch_id,actor) OR contract_private.department(t.company_id,actor)='contracts')
    AND contract_private.department(t.company_id,actor)<>'agent','editable',false,'signed',(file.id IS NOT NULL OR attachment.version_id IS NOT NULL),'separate_signed',(file.id IS NULL AND attachment.version_id IS NOT NULL)) item
   FROM contract_private.transfer_register t LEFT JOIN app.revisions r ON r.id=t.revision_id
   LEFT JOIN LATERAL (SELECT d.id FROM app.documents d WHERE t.standalone AND d.revision_id=t.revision_id AND d.purpose='signed_pdf' ORDER BY version DESC LIMIT 1) file ON true
   LEFT JOIN LATERAL contract_private.latest_transfer_scan(t) attachment ON true
   CROSS JOIN LATERAL (SELECT contract_private.transfer_display_fields(r.custom_fields,t.qr_fields) AS val) f
   WHERE contract_private.permission_scope(t.company_id)=contract_private.permission_scope(requested_company)
    AND contract_private.department(t.company_id,actor) IN ('agent','contracts','management') AND contract_private.can_branch(t.company_id,t.branch_id,actor)
    AND (nullif(p->>'branch','') IS NULL OR t.branch=p->>'branch')
    AND (nullif(btrim(p->>'search'),'') IS NULL OR strpos(lower(concat_ws(' ',t.branch,t.title,(SELECT string_agg(el->>'value',' ') FROM jsonb_array_elements(f.val) el))),lower(btrim(p->>'search')))>0)
    AND (p->>'before' IS NULL OR t.issued_at<(p->>'before')::timestamptz OR (t.issued_at=(p->>'before')::timestamptz AND t.id>(p->>'cursor')::uuid))
    ORDER BY t.issued_at DESC,t.id LIMIT 25) x;
  RETURN result;
 END IF;
 SELECT t.* INTO u FROM contract_private.transfer_register t WHERE t.company=p->>'company' AND t.unit_id=(p->>'id')::uuid
  AND contract_private.can_branch(t.company_id,t.branch_id,actor);
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 SELECT * INTO s FROM app.revisions WHERE id=u.revision_id;
 IF u.standalone THEN SELECT * INTO doc FROM app.documents WHERE revision_id=s.id AND purpose='signed_pdf' ORDER BY version DESC LIMIT 1; END IF;
 IF doc.id IS NULL THEN SELECT * INTO scan FROM contract_private.latest_transfer_scan(u); END IF;
 IF action='ownership_file' THEN
  IF s.id IS DISTINCT FROM (p->>'revision')::uuid THEN RAISE insufficient_privilege; END IF;
  IF doc.id IS NULL THEN
   IF scan.version_id IS NULL THEN RETURN NULL; END IF;
   INSERT INTO app.audit_events(company_id,branch_id,actor_id,action,entity_type,entity_id) VALUES(u.company_id,u.branch_id,actor,'download','ownership_signed_pdf',u.unit_id::text);
   RETURN to_jsonb(scan.object_key);
  END IF;
  INSERT INTO app.audit_events(company_id,branch_id,actor_id,action,entity_type,entity_id) VALUES(u.company_id,u.branch_id,actor,'download','documents',doc.id::text);
  RETURN to_jsonb(doc.object_key);
 END IF;
 IF action<>'ownership_open' THEN RAISE invalid_parameter_value; END IF;
 fields:=contract_private.transfer_display_fields(s.custom_fields,u.qr_fields);
 scope:=CASE WHEN s.id IS NULL THEN coalesce(nullif(split_part(u.sheet_key,'/',1),''),'book:0') WHEN u.standalone THEN 'book:'||u.page_id ELSE 'contract:'||coalesce(nullif(s.custom_fields->>'templateId',''),s.custom_fields->>'contractType','cash') END;
 layout:=coalesce(s.company_snapshot#>ARRAY['design','documentLayouts',scope],s.company_snapshot->'design','{}');
 ids:=u.page_ids;
 -- New issues also record the selected attachments and their display order.
 IF u.standalone AND jsonb_typeof(s.company_snapshot->'issuedBookPages')='array' THEN
  SELECT array_agg(j.id ORDER BY j.pos) INTO ids FROM (
   SELECT (el->>'id')::integer AS id,min(i) AS pos FROM jsonb_array_elements(s.company_snapshot->'issuedBookPages') WITH ORDINALITY a(el,i)
   WHERE el->>'id'~'^[0-9]{1,9}$' GROUP BY (el->>'id')::integer) j;
  ids:=coalesce(ids,u.page_ids);
 END IF;
 SELECT j INTO brand FROM jsonb_array_elements(s.company_snapshot->'companies') j WHERE j->>'id'=u.company;
 FOREACH pg IN ARRAY ids LOOP
  SELECT j INTO model FROM jsonb_array_elements(coalesce(layout->'pages','[]')) j WHERE j->>'id'=pg::text LIMIT 1;
  IF model IS NULL THEN SELECT j INTO model FROM jsonb_array_elements(s.company_snapshot#>'{design,pages}') j WHERE j->>'id'=pg::text LIMIT 1; END IF;
  IF pg=0 THEN model:=coalesce(layout->'transferLetter',model); END IF;
  IF model IS NULL AND pg=0 THEN model:=s.company_snapshot#>'{design,transferLetter}'; END IF;
  IF NOT pg=ANY(u.page_ids) AND (NOT u.standalone OR model->>'addedFor' IS DISTINCT FROM scope) THEN CONTINUE; END IF;
  SELECT j->'values' INTO captured FROM jsonb_array_elements(coalesce(s.company_snapshot->'issuedBookPages',s.company_snapshot->'issuedOwnershipPages','[]')) j WHERE j->>'id'=pg::text LIMIT 1;
  SELECT array_agg(DISTINCT m[1]) INTO page_keys FROM regexp_matches(coalesce(model->'nodes','[]')::text,'\{\{([A-Za-z][A-Za-z0-9_]{0,64})\}\}','g') m;
  SELECT coalesce(jsonb_object_agg(k,v),'{}') INTO vals FROM jsonb_each(
   coalesce(s.custom_fields,'{}')||coalesce(s.custom_fields->'bookValues','{}')||coalesce(captured,'{}')) f(k,v)
   WHERE k=ANY(page_keys) AND jsonb_typeof(v) IN ('string','number','boolean');
  SELECT o.id INTO code FROM public.ownership_qr o WHERE o.company=u.company AND o.branch_id=u.branch_id AND o.record_key=u.record
   AND (o.id::text=s.custom_fields#>>ARRAY['verificationCodes',pg::text,'id'] OR o.id=u.id AND split_part(o.sheet_key,'/',2)=pg::text OR o.id=u.id AND o.sheet_key IS NULL AND pg=0)
   ORDER BY (o.id::text=s.custom_fields#>>ARRAY['verificationCodes',pg::text,'id']) DESC NULLS LAST LIMIT 1;
  pages:=pages||jsonb_build_array(jsonb_build_object('id',pg,'model',model,'values',vals,'qr',code));
 END LOOP;
 RETURN jsonb_build_object('id',u.unit_id,'revision',s.id,'title',u.title,'date',s.contract_date,'company',u.company,'branch',u.branch,'number',s.custom_fields->>'number',
 'signed',(doc.id IS NOT NULL OR scan.version_id IS NOT NULL),'standalone',u.standalone,'scope',scope,'fields',fields,'pages',pages,'brand',jsonb_build_object('id',brand->'id','name',brand->'name',
 'fullName',brand->'fullName','background',brand->'background','manager',brand->'manager','address',brand->'address','phone',brand->'phone','imageValues',brand->'imageValues'));
END $$;

CREATE OR REPLACE FUNCTION public.workspace_tools(actor uuid,action text,p jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF action IN ('ownership_scan_check','ownership_scan_reserve','ownership_scan_publish') THEN RETURN contract_private.write_transfer_scan(actor,action,p); END IF;
 IF action IN ('ownership_open','ownership_file') OR (action='ownership_list' AND p->>'includePrinted'='true') THEN
  RETURN contract_private.ownership_archive(actor,action,p);
 END IF;
 RETURN contract_private.workspace_before_transfer_books(actor,action,p);
END $$;
REVOKE ALL ON FUNCTION public.workspace_tools(uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.workspace_tools(uuid,text,jsonb) TO service_role;
