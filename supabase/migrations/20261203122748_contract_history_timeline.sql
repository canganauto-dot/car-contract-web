ALTER FUNCTION public.contract_archive(uuid,text,jsonb) RENAME TO archive_before_timeline;
ALTER FUNCTION public.archive_before_timeline(uuid,text,jsonb) SET SCHEMA contract_private;
REVOKE ALL ON FUNCTION contract_private.archive_before_timeline(uuid,text,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.contract_archive(actor uuid,action text,p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb; events jsonb;
BEGIN
 -- The existing read authorizes the employee, company, contract and requested revision.
 result:=contract_private.archive_before_timeline(actor,action,p);
 IF action<>'read' OR p->'includeTimeline' IS DISTINCT FROM 'true'::jsonb THEN RETURN result; END IF;

 WITH target AS (
  SELECT c.id,c.company_id,c.branch_id,c.client_key,co.code,r.revision_no
  FROM app.revisions r JOIN app.contracts c ON c.id=r.contract_id
  JOIN app.companies co ON co.id=c.company_id
  WHERE r.id=(p->>'revision')::uuid AND c.client_key=p->>'record' AND co.code=p->>'company'
 ), revisions AS (
  SELECT r.id,r.revision_no,r.finalized_at,r.finalized_by
  FROM app.revisions r JOIN target t ON t.id=r.contract_id
  WHERE r.state='finalized' AND r.revision_no<=t.revision_no
 ), codes AS (
  SELECT q.id,q.issued_at,q.issued_by,t.company_id,t.branch_id
  FROM target t JOIN public.ownership_qr q
   ON q.company=t.code AND q.branch_id=t.branch_id AND q.record_key=t.client_key
  WHERE contract_private.can_transfer(t.company_id,actor)
 ), entries AS (
  SELECT CASE WHEN revision_no=1 THEN 'issued' ELSE 'revised' END AS kind,
   finalized_at AS at,finalized_by AS employee,revision_no AS version,id::text AS tie
  FROM revisions
  UNION ALL
  SELECT 'signed',d.created_at,d.created_by,r.revision_no,d.id::text
  FROM revisions r JOIN app.documents d ON d.revision_id=r.id AND d.purpose='signed_pdf'
  UNION ALL
  SELECT 'qr_issued',q.issued_at,q.issued_by,NULL,q.id::text FROM codes q
  UNION ALL
  SELECT CASE WHEN a.action='ownership_remove' THEN 'qr_removed'
    WHEN a.detail->>'approved'='true' THEN 'qr_approved' ELSE 'qr_revoked' END,
   a.occurred_at,a.actor_id,NULL,a.id::text
  FROM codes q JOIN app.audit_events a ON a.company_id=q.company_id AND a.branch_id=q.branch_id
   AND a.entity_id=q.id::text AND a.entity_type='document_qr'
  WHERE a.action='ownership_remove' OR (a.action='qr_status' AND a.detail ? 'approved')
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('kind',h.kind,'at',h.at,'actor',e.display_name,'version',h.version)
  ORDER BY h.at DESC,h.kind,h.tie),'[]'::jsonb)
 INTO events FROM entries h LEFT JOIN app.employees e ON e.id=h.employee;
 RETURN result||jsonb_build_object('timeline',events);
END $$;

REVOKE ALL ON FUNCTION public.contract_archive(uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.contract_archive(uuid,text,jsonb) TO service_role;
