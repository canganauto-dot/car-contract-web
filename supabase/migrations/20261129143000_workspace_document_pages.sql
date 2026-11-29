-- Lightweight register reads. The existing list and mutation RPCs stay available
-- to previous clients and to complete document exports.
CREATE FUNCTION public.workspace_documents(actor uuid,p jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE
 src app.companies;
 department text;
 mode text:=p->>'mode';
 page_size integer:=least(greatest(coalesce((p->>'size')::integer,25),1),100);
 branch_scope jsonb;
 scope_key text;
 selected jsonb;
BEGIN
 SELECT * INTO src FROM app.companies c WHERE c.active AND c.code=p->>'company';
 department:=contract_private.department(src.id,actor);
 IF department IS NULL OR department NOT IN ('management','contracts','sales')
    OR (department='sales' AND mode IS DISTINCT FROM 'picker') THEN
  RAISE insufficient_privilege;
 END IF;
 IF mode IS NULL OR mode NOT IN ('archive','drafts','picker','entry','links') THEN RAISE invalid_parameter_value; END IF;

 -- Recompute branch authorization on every page, including former branches
 -- staff can still read. A changed scope invalidates previously loaded pages.
 SELECT coalesce(jsonb_object_agg(b.id,jsonb_build_object(
  'company',c.code,'department',contract_private.department(c.id,actor)
 )),'{}') INTO branch_scope
 FROM app.companies c JOIN app.branches b ON b.company_id=c.id
 WHERE c.active AND (c.id=src.id OR (src.shared_brand AND c.shared_brand))
   AND contract_private.can_branch(c.id,b.id,actor)
   AND (contract_private.department(c.id,actor) IN ('management','contracts')
     OR (mode='picker' AND contract_private.department(c.id,actor)='sales')
     OR (mode='links' AND contract_private.department(c.id,actor)='agent'));
 IF mode='links' AND (jsonb_typeof(p->'records') IS DISTINCT FROM 'array'
   OR jsonb_array_length(p->'records')>25) THEN RAISE invalid_parameter_value; END IF;
 scope_key:=encode(sha256(convert_to(jsonb_build_array(actor,src.id,department,branch_scope)::text,'UTF8')),'hex');
 IF p?'scope' AND p->>'scope' IS DISTINCT FROM scope_key THEN
  RETURN jsonb_build_object('scopeChanged',true);
 END IF;

 WITH candidates AS (
  SELECT a.client_key AS record, a.branch_name AS branch, access.info->>'company' AS company,
   d.kind, d.changed, d.payload, w.version, d.revision,
   coalesce(f.author_label,fs.display_name,e.display_name) AS seller
  FROM contract_private.reservations a
  CROSS JOIN LATERAL (SELECT branch_scope->(a.branch_id::text) AS info) access
  JOIN contract_private.workspace_records w USING(client_key)
  JOIN app.employees e ON e.id=a.assigned_by
  LEFT JOIN app.contracts ct ON ct.client_key=a.client_key
  LEFT JOIN app.revisions r ON r.contract_id=ct.id AND r.state='finalized'
   AND r.id=coalesce(CASE WHEN mode='entry' THEN (p->>'revision')::uuid END,ct.current_revision_id)
  LEFT JOIN contract_private.sales_forms f ON f.contract_key=a.client_key
  LEFT JOIN app.employees fs ON fs.id=f.author
  CROSS JOIN LATERAL (
   VALUES ('draft',w.modified,w.draft,NULL::uuid),('printed',r.finalized_at,r.custom_fields,r.id)
  ) d(kind,changed,payload,revision)
  WHERE department IN ('management','contracts') AND access.info->>'department' IN ('management','contracts')
   AND ct.archive_removed_at IS NULL AND d.payload IS NOT NULL
   AND (d.kind='printed' OR w.draft_owner=actor)
   AND (
    (mode='entry' AND a.client_key=p->>'record' AND (p->>'kind' IS NULL OR d.kind=p->>'kind'))
    OR (mode='links' AND d.kind='printed' AND (p->'records')?a.client_key)
    OR (mode='archive' AND d.kind='printed' AND
        coalesce(d.payload->'standaloneBook' NOT IN ('""'::jsonb,'false'::jsonb),'false'::boolean)
             =coalesce(p->>'collection'='letters',false))
    OR (mode IN ('drafts','picker') AND d.kind='draft'))
   AND (p->>'branch' IS NULL OR a.branch_name=p->>'branch')
  UNION ALL
  SELECT s.id::text,b.name,access.info->>'company','form',s.changed,s.data,s.version,NULL::uuid,NULL
  FROM contract_private.sales_forms s JOIN app.branches b ON b.id=s.branch_id AND b.company_id=s.company_id
  CROSS JOIN LATERAL (SELECT branch_scope->(s.branch_id::text) AS info) access
  WHERE mode='picker' AND access.info IS NOT NULL AND s.author=actor
   AND s.published IS NULL AND s.removed_at IS NULL
 ), page AS (
  SELECT * FROM candidates q
  WHERE (p->>'from' IS NULL OR q.changed>=(p->>'from')::timestamptz)
    AND (p->>'until' IS NULL OR q.changed<(p->>'until')::timestamptz)
    AND (p->>'before' IS NULL OR (q.changed,q.record,q.kind) <
         ((p->>'before')::timestamptz,p->>'cursor',p->>'cursorKind'))
  ORDER BY CASE WHEN mode='entry' THEN q.kind END, q.changed DESC,q.record DESC,q.kind DESC
  LIMIT CASE WHEN mode='entry' THEN 1 ELSE page_size+1 END
 ), result AS (
  SELECT jsonb_build_object('record',q.record,'type',q.kind,'branch',q.branch,'company',q.company,
    'changed',q.changed,'version',q.version,'revision',q.revision,'seller',q.seller,
    'signed',EXISTS(SELECT FROM app.documents z WHERE z.revision_id=q.revision AND z.purpose='signed_pdf'),
    'codes',CASE WHEN mode='links' THEN jsonb_path_query_array(q.payload,'$.verificationCodes.*.id') END,
    'data',CASE WHEN mode='entry' THEN q.payload ELSE
       (SELECT coalesce(jsonb_object_agg(fields.key,q.payload->fields.key),'{}')
        FROM unnest(ARRAY['recordId','companyId','number','numberBranch','buyer','externalBuyer','externalSeller',
          'bookTitle','standaloneBook','templateId','contractType','vin','car','total','organizer',
          'cashReceived','deposit','cashPayments','extras','exchangeManual','plate','model','color']) fields(key)
        WHERE q.payload?fields.key) END) AS item,
    row_number() OVER(ORDER BY q.changed DESC,q.record DESC,q.kind DESC) AS pos
  FROM page q
 )
 SELECT jsonb_build_object('rows',coalesce(jsonb_agg(item ORDER BY pos) FILTER(WHERE pos<=page_size),'[]'),
    'more',count(*)>page_size,'scope',scope_key) INTO selected FROM result;
 RETURN selected;
END $$;
REVOKE ALL ON FUNCTION public.workspace_documents(uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.workspace_documents(uuid,jsonb) TO service_role;
