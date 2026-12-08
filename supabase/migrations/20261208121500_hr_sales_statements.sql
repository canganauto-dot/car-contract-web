-- HR reads published sales forms throughout its companies, independently of office assignments.
ALTER TABLE app.company_memberships DROP CONSTRAINT company_memberships_department_check;
ALTER TABLE app.company_memberships ADD CONSTRAINT company_memberships_department_check
 CHECK (department IN ('contracts','sales','finance','agent','hr') AND
        (department NOT IN ('agent','hr') OR role='staff'));

DO $staff$
DECLARE src text; old text := 'IF dept NOT IN (''contracts'',''sales'',''finance'',''agent'')';
BEGIN
 src:=pg_get_functiondef('contract_private.contract_staff_assignment(uuid,text,jsonb)'::regprocedure);
 IF strpos(src,old)=0 THEN RAISE EXCEPTION 'Unexpected staff department validation'; END IF;
 EXECUTE replace(src,old,$check$IF dept='hr' AND
      (role_name IS DISTINCT FROM 'employee' OR EXISTS (
         SELECT FROM jsonb_each_text(p->'branchRoles') x WHERE x.value IS DISTINCT FROM 'employee'))
   THEN RAISE invalid_parameter_value; END IF;
   IF dept NOT IN ('contracts','sales','finance','agent','hr')$check$);
END $staff$;

CREATE INDEX sales_forms_published_month ON contract_private.sales_forms(company_id,published,changed DESC,id)
 WHERE published IS NOT NULL AND removed_at IS NULL;

CREATE FUNCTION contract_private.hr_sales_forms(actor uuid, src app.companies, action text, p jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE detail boolean := action='form_read'; target uuid; start_day date;
 start_at timestamptz; end_at timestamptz; cursor_time timestamptz; cursor_id uuid; result jsonb;
BEGIN
 IF action IN ('alerts','alerts_seen') THEN RETURN '[]'; END IF;
 IF action IS NULL OR action NOT IN ('forms_list','form_read') THEN RAISE insufficient_privilege; END IF;
 IF detail THEN
   target:=(p->>'id')::uuid;
   IF target IS NULL THEN RAISE insufficient_privilege; END IF;
 ELSE
   IF coalesce(p->>'scope','active')<>'active' THEN RETURN '[]'; END IF;
   IF nullif(p->>'month','') IS NOT NULL THEN
     IF p->>'month' !~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])$' THEN RAISE invalid_parameter_value; END IF;
     start_day:=((p->>'month')||'-01')::date;
     start_at:=start_day::timestamp AT TIME ZONE 'Asia/Baghdad';
     end_at:=(start_day+interval '1 month') AT TIME ZONE 'Asia/Baghdad';
   END IF;
   cursor_time:=(p->>'before')::timestamptz; cursor_id:=(p->>'cursor')::uuid;
   IF (cursor_time IS NULL)<>(cursor_id IS NULL) THEN RAISE invalid_parameter_value; END IF;
 END IF;

 SELECT coalesce(jsonb_agg(q.item ORDER BY q.changed DESC,q.id),'[]'::jsonb) INTO result FROM (
   SELECT s.id,s.changed,jsonb_build_object(
     'id',s.id,'version',s.version,'company',c.code,'branch',b.name,'changed',s.changed,
     'published',s.published,'listed_on',s.published,'approved',s.approved,'approved_by',coalesce(s.approver_label,approver.display_name),
     'rejected_at',s.rejected_at,'seller_name',seller.display_name,'seller_login',h.username,
     'kind',s.data->>'contractType','vin',s.data->>'vin','car',s.data->>'car','total',s.data->>'total',
     'buyer',CASE WHEN s.data->>'contractType'='external' THEN coalesce(
       CASE WHEN nullif(s.data->>'externalBuyerCompany','') IS NULL THEN nullif(trim(s.data->>'externalBuyer'),'') END,
       CASE WHEN nullif(s.data->>'externalSellerCompany','') IS NULL THEN nullif(trim(s.data->>'externalSeller'),'') END,
       CASE WHEN coalesce(s.data->>'externalBuyerCompany','')='' AND coalesce(s.data->>'externalSellerCompany','')='' THEN s.data->>'buyer' END,'')
       ELSE coalesce(s.data->>'buyer','') END
   ) || CASE WHEN detail THEN jsonb_build_object('data',s.data,'first_release',s.first_release,
        'approval_note',s.approval_note,'rejection_note',s.rejection_note,'author_name',author.display_name,
        'can_edit_own',false,'can_withdraw',false,'mine',false)
      ELSE '{}'::jsonb END AS item
   FROM contract_private.sales_forms s
   JOIN app.companies c ON c.id=s.company_id AND c.active
   JOIN app.branches b ON b.id=s.branch_id AND b.company_id=c.id
   JOIN app.employees author ON author.id=s.author
   LEFT JOIN app.employees approver ON approver.id=s.approver
   LEFT JOIN app.employees seller ON seller.id=(contract_private.form_salesperson(s)->>'formSellerId')::uuid
   LEFT JOIN contract_private.handles h ON h.employee=seller.id
   WHERE (c.id=src.id OR (NOT detail AND src.shared_brand AND c.shared_brand))
     AND contract_private.department(c.id,actor)='hr'
     AND s.published IS NOT NULL AND s.removed_at IS NULL
     AND (NOT detail OR s.id=target)
     AND (start_at IS NULL OR (s.published>=start_at AND s.published<end_at))
     AND (cursor_time IS NULL OR s.changed<cursor_time OR (s.changed=cursor_time AND s.id>cursor_id))
   ORDER BY s.changed DESC,s.id LIMIT 100
 ) q;
 IF detail THEN
   IF jsonb_array_length(result)<>1 THEN RAISE insufficient_privilege; END IF;
   RETURN result->0;
 END IF;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION contract_private.hr_sales_forms(uuid,app.companies,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;

-- Route before any draft, history, approval or mutation operation. This also covers former form owners.
DO $route$
DECLARE src text; needle text; patch text;
BEGIN
 src:=pg_get_functiondef('public.sales_forms(uuid,text,jsonb)'::regprocedure);
 needle:='IF action IS DISTINCT FROM ''form_save'' OR NOT (p?''branch'') THEN';
 IF strpos(src,needle)=0 THEN RAISE EXCEPTION 'Unexpected sales form dispatcher'; END IF;
 patch:=$gate$DECLARE requested app.companies; dept text;
   BEGIN
     SELECT c.* INTO requested FROM app.companies c WHERE c.code=p->>'company' AND c.active;
     dept:=contract_private.department(requested.id,actor);
     IF dept IS NULL THEN RAISE insufficient_privilege; END IF;
     IF dept='hr' THEN RETURN contract_private.hr_sales_forms(actor,requested,action,p); END IF;
   END;
   $gate$;
 EXECUTE replace(src,needle,patch||needle);

 src:=pg_get_functiondef('public.form_photo(uuid,jsonb)'::regprocedure);
 needle:='NOT IN (''sales'',''management'',''contracts'',''finance'')';
 IF strpos(src,needle)=0 THEN RAISE EXCEPTION 'Unexpected form photo authorization'; END IF;
 -- form_read still has to authorize this exact publication and reference this image.
 EXECUTE replace(src,needle,'NOT IN (''sales'',''management'',''contracts'',''finance'',''hr'')');

 src:=pg_get_functiondef('contract_private.authorize_write(uuid,uuid,uuid,boolean)'::regprocedure);
 needle:='NOT contract_private.can_branch(c,b,u) OR';
 IF strpos(src,needle)=0 THEN RAISE EXCEPTION 'Unexpected write authorization'; END IF;
 EXECUTE replace(src,needle,needle||' contract_private.department(c,u)=''hr'' OR');

 src:=pg_get_functiondef('public.document_qr(uuid,text,jsonb)'::regprocedure);
 needle:='NOT coalesce(contract_private.can_branch(cid,q.branch_id,actor),false)';
 IF strpos(src,needle)=0 THEN RAISE EXCEPTION 'Unexpected private QR authorization'; END IF;
 EXECUTE replace(src,needle,needle||' OR contract_private.department(cid,actor)=''hr''');

 -- The register and form detail use the same authoritative two-hour editing check.
 src:=pg_get_functiondef('contract_private.sales_before_inbox(uuid,text,jsonb)'::regprocedure);
 needle:='s.approver=actor AS my_approval,';
 IF strpos(src,needle)=0 THEN RAISE EXCEPTION 'Unexpected sales register definition'; END IF;
 EXECUTE replace(src,needle,needle||'contract_private.own_sales_edit(s,actor) AS can_edit_own,');
END $route$;
