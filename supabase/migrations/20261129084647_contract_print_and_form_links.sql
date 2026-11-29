-- Ownership output is a department capability. Scope and branch checks still
-- run at number reservation, QR issuance, archival and file retrieval.
CREATE OR REPLACE FUNCTION contract_private.can_transfer(c uuid,u uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce(contract_private.department(c,u) IN ('contracts','management'),false)
$$;

ALTER FUNCTION public.sales_forms(uuid,text,jsonb) RENAME TO sales_forms_before_link_navigation;
ALTER FUNCTION public.sales_forms_before_link_navigation(uuid,text,jsonb) SET SCHEMA contract_private;
REVOKE ALL ON FUNCTION contract_private.sales_forms_before_link_navigation(uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.sales_forms(actor uuid,action text,p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE f contract_private.sales_forms; dest text;
BEGIN
 IF action='form_convert' THEN
  SELECT s.* INTO f FROM contract_private.sales_forms s
   JOIN app.companies c ON c.id=s.company_id AND c.active AND c.code=p->>'company'
   WHERE s.id=(p->>'id')::uuid AND s.published IS NOT NULL AND s.removed_at IS NULL AND s.rejected_at IS NULL
    AND contract_private.department(c.id,actor) IN ('management','contracts')
    AND contract_private.can_branch(c.id,s.branch_id,actor) FOR UPDATE OF s;
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
  IF f.contract_key IS NOT NULL THEN
   SELECT CASE WHEN w.draft_owner=actor AND w.draft IS NOT NULL THEN 'draft'
     WHEN rev.id IS NOT NULL THEN 'printed' WHEN w.draft IS NOT NULL THEN 'private' END INTO dest
   FROM contract_private.reservations r JOIN contract_private.workspace_records w USING(client_key)
   JOIN app.companies c ON c.id=r.company_id AND c.active
   LEFT JOIN app.contracts ct ON ct.client_key=r.client_key
   LEFT JOIN app.revisions rev ON rev.id=ct.current_revision_id AND rev.state='finalized'
   WHERE r.client_key=f.contract_key AND ct.archive_removed_at IS NULL
    AND contract_private.department(c.id,actor) IN ('management','contracts')
    AND contract_private.can_branch(c.id,r.branch_id,actor);
   IF dest IN ('draft','printed') THEN RETURN jsonb_build_object('state',dest,'record',f.contract_key); END IF;
   RETURN jsonb_build_object('state',coalesce(dest,'unavailable'));
  END IF;
 END IF;
 RETURN contract_private.sales_forms_before_link_navigation(actor,action,p);
END $$;
REVOKE ALL ON FUNCTION public.sales_forms(uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.sales_forms(uuid,text,jsonb) TO service_role;
