-- A standalone letter has one archive identity, even when its verification stamp
-- is on an attachment. Transfers printed inside a sales contract remain separate.
-- Repair missing page-index entries using only evidence from the issued revision.
-- Historical PDFs, verification decisions and finalized snapshots stay intact.
INSERT INTO contract_private.transfer_prints(revision_id,page_id,title)
 SELECT r.id,p.page_id,p.title FROM app.revisions r JOIN app.contracts c ON c.current_revision_id=r.id
 CROSS JOIN LATERAL contract_private.transfer_pages(r.custom_fields,r.company_snapshot->'issuedOwnershipPages') p
 WHERE c.archive_removed_at IS NULL ON CONFLICT DO NOTHING;
INSERT INTO contract_private.transfer_prints(revision_id,page_id,title)
 SELECT r.id,k.key::integer,coalesce(nullif(model.page->>'name',''),'نقل ملكية')
 FROM app.revisions r JOIN app.contracts c ON c.current_revision_id=r.id JOIN app.companies co ON co.id=c.company_id
 CROSS JOIN LATERAL jsonb_each(CASE WHEN jsonb_typeof(r.custom_fields->'verificationCodes')='object' THEN r.custom_fields->'verificationCodes' ELSE '{}' END) k
 JOIN public.ownership_qr q ON q.id::text=k.value->>'id' AND q.company=co.code AND q.branch_id=c.branch_id AND q.record_key=c.client_key AND q.ownership_letter
 LEFT JOIN LATERAL (SELECT j AS page FROM jsonb_array_elements(r.company_snapshot#>ARRAY['design','documentLayouts','book:'||(r.custom_fields->>'standaloneBook'),'pages']) j
  WHERE j->>'id'=k.key LIMIT 1) model ON true
 WHERE c.archive_removed_at IS NULL AND c.kind='letter' AND k.key~'^[0-9]{1,9}$' AND split_part(q.sheet_key,'/',2)=k.key
 AND EXISTS(SELECT FROM contract_private.transfer_prints t WHERE t.revision_id=r.id AND t.page_id::text=r.custom_fields->>'standaloneBook') ON CONFLICT DO NOTHING;

CREATE VIEW contract_private.transfer_units AS
 SELECT t.entry_id AS unit_id,c.company_id,c.branch_id,c.client_key AS record,r.id AS revision_id,r.finalized_at,
 t.page_id,t.title,co.code AS company,b.name AS branch,(main.entry_id IS NOT NULL) AS standalone,
 CASE WHEN main.entry_id IS NULL THEN ARRAY[t.page_id] ELSE ARRAY(
  SELECT part.page_id FROM contract_private.transfer_prints part WHERE part.revision_id=r.id
  ORDER BY (part.page_id=t.page_id) DESC,part.page_id) END AS page_ids
 FROM app.contracts c JOIN app.revisions r ON r.id=c.current_revision_id JOIN contract_private.transfer_prints t ON t.revision_id=r.id
 JOIN app.companies co ON co.id=c.company_id AND co.active JOIN app.branches b ON b.id=c.branch_id AND b.company_id=co.id
 LEFT JOIN contract_private.transfer_prints main ON main.revision_id=r.id AND c.kind='letter' AND main.page_id::text=r.custom_fields->>'standaloneBook'
 WHERE c.archive_removed_at IS NULL AND (main.entry_id IS NULL OR main.entry_id=t.entry_id);

-- Prefer the precise QR saved on each finalized page over later scans or drafts.
CREATE VIEW contract_private.transfer_register AS
 SELECT u.unit_id,coalesce(q.id,u.unit_id) AS id,u.company_id,u.branch_id,u.company,u.branch,u.record,u.revision_id,u.page_id,u.page_ids,
 u.standalone,u.title,u.finalized_at AS issued_at,q.sheet_key,q.id IS NULL AS paper_only,q.approved,q.revision,
 coalesce(q.fields,'[]'::jsonb) AS qr_fields
 FROM contract_private.transfer_units u JOIN app.revisions r ON r.id=u.revision_id
 LEFT JOIN LATERAL (
  SELECT o.id,o.sheet_key,o.approved,o.revision,o.archive_removed_at,o.details||coalesce(l.fields,'[]') AS fields
  FROM unnest(u.page_ids) WITH ORDINALITY pg(id,i)
  JOIN public.ownership_qr o ON o.company=u.company AND o.branch_id=u.branch_id AND o.record_key=u.record AND o.ownership_letter
   AND (split_part(o.sheet_key,'/',2)=pg.id::text OR o.sheet_key IS NULL AND pg.id=0)
   AND (nullif(r.custom_fields#>>ARRAY['verificationCodes',pg.id::text,'id'],'') IS NULL OR o.id::text=r.custom_fields#>>ARRAY['verificationCodes',pg.id::text,'id'])
  LEFT JOIN contract_private.ownership_letter_content l ON l.id=o.id
  ORDER BY (r.custom_fields#>>ARRAY['verificationCodes',pg.id::text,'id']=o.id::text) DESC NULLS LAST,pg.i,o.issued_at DESC,o.id LIMIT 1
 ) q ON true WHERE q.archive_removed_at IS NULL
 UNION ALL
 SELECT o.id,o.id,co.id,b.id,o.company,b.name,o.record_key,NULL::uuid,pg.id,ARRAY[pg.id],false,NULL::text,o.issued_at,o.sheet_key,false,o.approved,o.revision,
 o.details||coalesce(l.fields,'[]')
 FROM public.ownership_qr o JOIN app.companies co ON co.code=o.company AND co.active JOIN app.branches b ON b.company_id=co.id AND b.id=o.branch_id
 LEFT JOIN contract_private.ownership_letter_content l ON l.id=o.id
 CROSS JOIN LATERAL (SELECT CASE WHEN split_part(o.sheet_key,'/',2)~'^[0-9]{1,9}$' THEN split_part(o.sheet_key,'/',2)::integer ELSE 0 END AS id) pg
 WHERE o.ownership_letter AND o.archive_removed_at IS NULL AND NOT EXISTS(
 SELECT FROM app.contracts c WHERE c.client_key=o.record_key AND c.company_id=co.id AND c.branch_id=b.id AND (c.archive_removed_at IS NOT NULL
 OR EXISTS(SELECT FROM contract_private.transfer_prints t WHERE t.revision_id=c.current_revision_id AND
 (t.page_id=pg.id OR c.kind='letter' AND t.page_id::text=(SELECT r.custom_fields->>'standaloneBook' FROM app.revisions r WHERE r.id=c.current_revision_id)))));
REVOKE ALL ON contract_private.transfer_units,contract_private.transfer_register FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION contract_private.transfer_display_fields(data jsonb,fields jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT coalesce(fields,'[]')||coalesce(jsonb_agg(jsonb_build_object('key',v.k,'label',v.caption,'value',data->>v.k) ORDER BY v.i),'[]')
 FROM (VALUES (1,'buyer','المشتري'),(2,'vin','الشاصي'),(3,'car','المركبة'),(4,'plate','اللوحة'),(5,'model','الموديل'),(6,'color','اللون'),
 (7,'number','العدد'),(8,'organizer','المنظم'),(9,'externalBuyer','الطرف الآخر')) v(i,k,caption)
 WHERE nullif(data->>v.k,'') IS NOT NULL AND NOT EXISTS(SELECT FROM jsonb_array_elements(fields) f WHERE f->>'key'=v.k)
$$;

CREATE FUNCTION contract_private.ownership_archive(actor uuid,action text,p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE requested_company uuid; u contract_private.transfer_register; s app.revisions; doc app.documents; result jsonb; model jsonb; scope text; layout jsonb;
 pages jsonb:='[]'; pg integer; fields jsonb; vals jsonb; captured jsonb; code uuid; brand jsonb; ids integer[]; page_keys text[];
BEGIN
 SELECT id INTO requested_company FROM app.companies co WHERE co.code=p->>'company' AND co.active;
 IF actor IS NULL OR coalesce(contract_private.department(requested_company,actor),'') NOT IN ('agent','contracts','management') THEN RAISE insufficient_privilege; END IF;
 IF action='ownership_list' THEN
  SELECT coalesce(jsonb_agg(x.item ORDER BY x.issued_at DESC,x.id),'[]') INTO result FROM (
   SELECT t.issued_at,t.id,(to_jsonb(t)-'qr_fields'-'company_id'-'branch_id')||jsonb_build_object('fields',f.val,
    'can_change',NOT t.paper_only AND (contract_private.can_manage(t.company_id,t.branch_id,actor) OR contract_private.department(t.company_id,actor)='contracts')
    AND contract_private.department(t.company_id,actor)<>'agent','editable',false) item
   FROM contract_private.transfer_register t LEFT JOIN app.revisions r ON r.id=t.revision_id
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
 IF action='ownership_file' THEN
  IF s.id IS DISTINCT FROM (p->>'revision')::uuid THEN RAISE insufficient_privilege; END IF;
  IF doc.id IS NULL THEN RETURN NULL; END IF;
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
 'signed',doc.id IS NOT NULL,'standalone',u.standalone,'scope',scope,'fields',fields,'pages',pages,'brand',jsonb_build_object('id',brand->'id','name',brand->'name',
 'fullName',brand->'fullName','background',brand->'background','manager',brand->'manager','address',brand->'address','phone',brand->'phone','imageValues',brand->'imageValues'));
END $$;
REVOKE ALL ON FUNCTION contract_private.transfer_display_fields(jsonb,jsonb),contract_private.ownership_archive(uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;

ALTER FUNCTION public.workspace_tools(uuid,text,jsonb) RENAME TO workspace_before_transfer_books;
ALTER FUNCTION public.workspace_before_transfer_books(uuid,text,jsonb) SET SCHEMA contract_private;
REVOKE ALL ON FUNCTION contract_private.workspace_before_transfer_books(uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.workspace_tools(actor uuid,action text,p jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF action IN ('ownership_open','ownership_file') OR (action='ownership_list' AND p->>'includePrinted'='true') THEN
  RETURN contract_private.ownership_archive(actor,action,p);
 END IF;
 RETURN contract_private.workspace_before_transfer_books(actor,action,p);
END $$;
REVOKE ALL ON FUNCTION public.workspace_tools(uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.workspace_tools(uuid,text,jsonb) TO service_role;
