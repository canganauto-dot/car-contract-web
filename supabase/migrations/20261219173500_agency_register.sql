-- Each agency belongs to its branch. A single annual sequence and a
-- single request can cover several authorized branches. Numbering is independent
-- of contracts, books and the two commercial names in a shared workspace.
CREATE TABLE contract_private.agency_batches (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 branch_ids uuid[] NOT NULL CHECK(cardinality(branch_ids)>0),
 workspace uuid NOT NULL REFERENCES app.companies,
 issue_year int NOT NULL, seq int NOT NULL CHECK(seq>0),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 revision integer NOT NULL DEFAULT 1,
 issued_by uuid NOT NULL REFERENCES app.employees,
 print_rows jsonb NOT NULL CHECK(jsonb_array_length(print_rows)>0),
 UNIQUE(workspace,issue_year,seq), UNIQUE(workspace,id)
);
CREATE TABLE contract_private.agency_items (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 workspace uuid NOT NULL, branch_id uuid NOT NULL,
 FOREIGN KEY(workspace,branch_id) REFERENCES app.branches(company_id,id),
 form_id uuid UNIQUE REFERENCES contract_private.sales_forms,
 receipt uuid REFERENCES app.revisions,
 overrides jsonb NOT NULL DEFAULT '{}',
 received boolean NOT NULL DEFAULT false, completed boolean NOT NULL DEFAULT false,
 memo text NOT NULL DEFAULT '' CHECK(length(memo)<=1000),
 active boolean NOT NULL DEFAULT true,
 version integer NOT NULL DEFAULT 1,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 batch_id uuid, FOREIGN KEY(workspace,batch_id) REFERENCES contract_private.agency_batches(workspace,id),
 CHECK(NOT completed OR (received AND batch_id IS NOT NULL))
);
CREATE INDEX agency_pending ON contract_private.agency_items(branch_id,created_at) WHERE active;
CREATE INDEX agency_by_batch ON contract_private.agency_items(batch_id);
CREATE TABLE contract_private.agency_confirmations (
 request_id uuid PRIMARY KEY, actor_id uuid NOT NULL REFERENCES app.employees,
 token text NOT NULL, batch_id uuid NOT NULL REFERENCES contract_private.agency_batches,
 revision int NOT NULL, confirmed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE contract_private.agency_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE contract_private.agency_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE contract_private.agency_confirmations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON contract_private.agency_batches,contract_private.agency_items,contract_private.agency_confirmations
 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION contract_private.needs_agency(d jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 WITH digits AS (
  SELECT regexp_replace(translate(coalesce(d->>'formFees',''),'٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹','01234567890123456789'),'[,،٬.[:space:]]','','g') s
 ), fees AS (SELECT CASE WHEN s ~ '^[0-9]{1,24}$' THEN s::numeric ELSE 0 END n FROM digits)
 SELECT CASE d->>'agencyChoice' WHEN 'yes' THEN true WHEN 'no' THEN false
   ELSE CASE WHEN n>=1000 AND mod(n,1000)=0 THEN n/1000 ELSE n END>=500 END FROM fees
$$;

-- Only submitted forms enter the register. A repeat print of the same sale
-- cannot create another item, reset staff notes or change a confirmed batch.
CREATE FUNCTION contract_private.sync_agency() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE f contract_private.sales_forms; payload jsonb; r uuid; eligible boolean;
BEGIN
 IF TG_TABLE_NAME='sales_forms' THEN
  f:=NEW;
  IF OLD.published IS NULL AND NEW.published IS NULL THEN RETURN NEW; END IF;
  payload:=f.data;
 ELSE
  r:=(NEW.result->>'revision')::uuid;
  SELECT s.* INTO f
   FROM app.revisions v JOIN app.contracts c ON c.id=v.contract_id
   LEFT JOIN contract_private.repeat_contracts t ON t.client_key=c.client_key
   JOIN contract_private.sales_forms s ON s.id=coalesce(t.form_id,(SELECT frm.id FROM contract_private.sales_forms frm WHERE frm.contract_key=c.client_key))
   WHERE v.id=r AND contract_private.permission_scope(s.company_id)=contract_private.permission_scope(v.company_id) AND c.kind<>'letter' AND s.published IS NOT NULL AND s.removed_at IS NULL
    AND contract_private.same_work_branch(s.branch_id,v.branch_id);
  IF NOT FOUND THEN RETURN NEW; END IF;
  SELECT contract_private.revision_data(v) INTO STRICT payload FROM app.revisions v WHERE v.id=r;
  IF NOT (payload ?| ARRAY['formFees','agencyChoice']) THEN RETURN NEW; END IF;
 END IF;
 eligible:=f.published IS NOT NULL AND f.removed_at IS NULL AND f.rejected_at IS NULL AND contract_private.needs_agency(payload);
 IF eligible THEN
  INSERT INTO contract_private.agency_items(workspace,branch_id,form_id,receipt)
  VALUES(contract_private.permission_scope(f.company_id),contract_private.policy_branch(f.branch_id),f.id,r)
  ON CONFLICT(form_id) DO UPDATE SET active=true,receipt=excluded.receipt,branch_id=excluded.branch_id,workspace=excluded.workspace,
   version=agency_items.version+1
  WHERE agency_items.batch_id IS NULL;
 ELSE
  UPDATE contract_private.agency_items SET active=false,version=version+1 WHERE form_id=f.id AND active AND batch_id IS NULL;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER agency_on_publication AFTER UPDATE OF published,data,removed_at,rejected_at ON contract_private.sales_forms
 FOR EACH ROW WHEN (NEW.data IS DISTINCT FROM OLD.data OR NEW.published IS DISTINCT FROM OLD.published OR
 NEW.removed_at IS DISTINCT FROM OLD.removed_at OR NEW.rejected_at IS DISTINCT FROM OLD.rejected_at)
 EXECUTE FUNCTION contract_private.sync_agency();
CREATE TRIGGER agency_on_issue AFTER INSERT ON contract_private.print_confirmations
 FOR EACH ROW EXECUTE FUNCTION contract_private.sync_agency();

-- This projection is intentionally small. Identity documents, photos,
-- financial amounts and personal addresses must never enter the register.
CREATE FUNCTION contract_private.agency_fields(d jsonb,brand text) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT jsonb_build_object(
  'name',CASE WHEN d->>'contractType'='external' THEN
    CASE WHEN nullif(d->>'externalBuyerCompany','') IS NOT NULL THEN d->>'externalSeller'
      ELSE coalesce(nullif(d->>'externalBuyer',''),d->>'externalSeller') END ELSE d->>'buyer' END,
  'company',coalesce(nullif(d->>'printCompanyId',''),nullif(d->>'companyId',''),brand),
  'car',d->>'car','model',d->>'model','plate',d->>'plate','vin',d->>'vin','notes',d->>'notes')
$$;
CREATE FUNCTION contract_private.agency_row(a contract_private.agency_items) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE data jsonb; brand text; frozen jsonb;
BEGIN
 IF a.batch_id IS NOT NULL THEN
  SELECT j INTO frozen FROM contract_private.agency_batches b CROSS JOIN LATERAL jsonb_array_elements(b.print_rows) j
   WHERE b.id=a.batch_id AND j->>'id'=a.id::text;
 END IF;
 IF frozen IS NULL AND a.form_id IS NOT NULL THEN
  SELECT coalesce(contract_private.revision_data(r),s.data),c.code INTO STRICT data,brand
  FROM contract_private.sales_forms s JOIN app.companies c ON c.id=s.company_id
  LEFT JOIN app.revisions r ON r.id=a.receipt WHERE s.id=a.form_id;
 END IF;
 RETURN coalesce(frozen,contract_private.agency_fields(data,brand))||a.overrides||
  jsonb_build_object('branch',(SELECT name FROM app.branches WHERE id=a.branch_id),'id',a.id,'batch',a.batch_id,'received',a.received,'completed',a.completed,
     'memo',a.memo,'version',a.version,'created',a.created_at);
END $$;
REVOKE ALL ON FUNCTION contract_private.needs_agency(jsonb),contract_private.sync_agency(),
 contract_private.agency_fields(jsonb,text),contract_private.agency_row(contract_private.agency_items)
 FROM PUBLIC,anon,authenticated,service_role;

-- Hold a number only once the user clicks print. A cancelled preview or a
-- failed print never creates a batch. A short lease prevents two browsers
-- from printing the same number at once.
CREATE TABLE contract_private.agency_leases (
 workspace uuid NOT NULL, issue_year int NOT NULL, seq int NOT NULL,
 request_id uuid UNIQUE NOT NULL, token text NOT NULL, actor_id uuid NOT NULL,
 expires_at timestamptz NOT NULL, PRIMARY KEY(workspace,issue_year,seq)
);
ALTER TABLE contract_private.agency_leases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON contract_private.agency_leases FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.agency_register(actor uuid,action text,p jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 co uuid; branch uuid; a contract_private.agency_items; b contract_private.agency_batches;
 row_data jsonb; changes jsonb; result jsonb; ids uuid[]; items jsonb;
 year_no int; num int; issued_day date; proof text; request_key uuid; orig contract_private.agency_confirmations;
 readable uuid[]; writable uuid[]; chosen uuid[]; affected uuid[];
 locked boolean; replace_id uuid;
BEGIN
 SELECT contract_private.permission_scope(id) INTO co FROM app.companies
 WHERE code=coalesce(p->>'workspace',p->>'company') AND active;
 IF actor IS NULL OR co IS NULL OR NOT EXISTS(SELECT FROM app.companies WHERE id=co AND active)
    OR coalesce(contract_private.department(co,actor),'') NOT IN ('contracts','management')
 THEN RAISE insufficient_privilege; END IF;
 -- "All" is the intersection of the active workspace and this employee's grants.
 SELECT array_agg(x.id),coalesce(array_agg(x.id) FILTER(WHERE contract_private.can_write_branch(co,x.id,actor)),'{}')
 INTO readable,writable FROM app.branches x WHERE x.company_id=co AND x.active
   AND contract_private.has_document_archive(co,x.id,actor);
 IF readable IS NULL THEN RAISE insufficient_privilege; END IF;
 IF nullif(p->>'branch','') IS NOT NULL THEN
  branch:=(SELECT x.id FROM app.branches x WHERE x.id=ANY(readable) AND x.name=p->>'branch');
  IF branch IS NULL THEN RAISE insufficient_privilege; END IF;
 END IF;
 IF action='agency_list' THEN
  RETURN jsonb_build_object('branches',(SELECT jsonb_agg(jsonb_build_object('name',x.name,'write',x.id=ANY(writable)) ORDER BY x.name)
    FROM app.branches x WHERE x.id=ANY(readable)),
   'items',coalesce((SELECT jsonb_agg(contract_private.agency_row(i) ORDER BY i.created_at DESC,i.id)
    FROM contract_private.agency_items i WHERE i.branch_id=ANY(readable) AND (branch IS NULL OR i.branch_id=branch) AND i.active),'[]'),
   'batches',coalesce((SELECT jsonb_agg(jsonb_build_object('id',h.id,'number',h.seq,'year',h.issue_year,
    'date',(h.created_at AT TIME ZONE 'Asia/Baghdad')::date,'revision',h.revision,'printable',h.branch_ids <@ readable,
    'editable',h.branch_ids <@ writable AND h.created_at+interval '168 hours'>clock_timestamp())
    ORDER BY h.created_at DESC) FROM contract_private.agency_batches h
    WHERE h.workspace=co AND h.branch_ids && readable AND (branch IS NULL OR branch=ANY(h.branch_ids))),'[]'));
 END IF;
 IF action='agency_save' THEN
  IF branch IS NULL OR NOT branch=ANY(writable) THEN RAISE insufficient_privilege; END IF;
  PERFORM contract_private.authorize_write(co,branch,actor,false);
  IF p->>'id' IS NOT NULL THEN
   SELECT * INTO a FROM contract_private.agency_items i WHERE i.id=(p->>'id')::uuid AND i.branch_id=branch AND active FOR UPDATE;
   IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
   IF a.version IS DISTINCT FROM (p->>'version')::int THEN RAISE SQLSTATE 'PT409'; END IF;
   row_data:=contract_private.agency_row(a);
  ELSE
   row_data:='{}'; a.overrides:='{}'; a.completed:=false; a.received:=false; a.memo:='';
  END IF;
  IF a.batch_id IS NOT NULL THEN
   SELECT * INTO STRICT b FROM contract_private.agency_batches h WHERE h.id=a.batch_id;
   locked:=NOT b.branch_ids <@ writable OR b.created_at+interval '168 hours'<=clock_timestamp();
  END IF;
  SELECT coalesce(jsonb_object_agg(k,btrim(v)),'{}') INTO changes FROM jsonb_each_text(p) e(k,v)
   WHERE k IN ('name','company','vin','plate','car','model','notes') AND btrim(v) IS DISTINCT FROM coalesce(row_data->>k,'');
  IF locked AND (changes<>'{}' OR p?'received' AND (p->>'received')::boolean IS DISTINCT FROM a.received
    OR p?'memo' AND p->>'memo' IS DISTINCT FROM a.memo)
  THEN RAISE SQLSTATE 'P3010'; END IF;
  a.completed:=coalesce((p->>'completed')::boolean,a.completed);
  IF NOT coalesce(locked,false) THEN
   a.received:=coalesce((p->>'received')::boolean,a.received);
   a.memo:=coalesce(p->>'memo',a.memo);
   a.overrides:=a.overrides||changes;
   row_data:=row_data||changes;
   IF nullif(btrim(row_data->>'name'),'') IS NULL OR
    coalesce(nullif(btrim(row_data->>'vin'),''),nullif(btrim(row_data->>'plate'),'')) IS NULL
    OR NOT EXISTS(SELECT FROM app.companies c WHERE c.active AND c.code=row_data->>'company' AND contract_private.permission_scope(c.id)=co)
    OR EXISTS(SELECT FROM jsonb_each_text(changes) x WHERE length(x.value)>CASE WHEN x.key='notes' THEN 2000 ELSE 180 END)
   THEN RAISE invalid_parameter_value; END IF;
  END IF;
  IF a.completed AND (a.batch_id IS NULL OR NOT a.received) THEN RAISE invalid_parameter_value; END IF;
  IF a.id IS NULL THEN
   INSERT INTO contract_private.agency_items(workspace,branch_id,overrides,received,memo)
    VALUES(co,branch,a.overrides,a.received,a.memo) RETURNING * INTO a;
  ELSE
   UPDATE contract_private.agency_items i SET received=a.received,memo=a.memo,completed=a.completed,
    overrides=a.overrides,version=i.version+1 WHERE id=a.id RETURNING * INTO a;
  END IF;
  INSERT INTO app.audit_events(company_id,branch_id,actor_id,action,entity_type,entity_id,detail)
   VALUES(co,branch,actor,'agency_save','agency',a.id::text,jsonb_build_object('received',a.received,'completed',a.completed,'version',a.version));
  RETURN contract_private.agency_row(a);
 END IF;
 IF action NOT IN ('agency_preview','agency_prepare','agency_confirm','agency_cancel') THEN RAISE invalid_parameter_value; END IF;
 replace_id:=(p->>'batch')::uuid;
 IF action='agency_preview' AND replace_id IS NOT NULL AND p->>'original'='true' THEN
  SELECT * INTO b FROM contract_private.agency_batches h WHERE h.workspace=co AND h.id=replace_id AND h.branch_ids <@ readable;
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
  RETURN jsonb_build_object('batch',b.id,'year',b.issue_year,'number',b.seq,'date',(b.created_at AT TIME ZONE 'Asia/Baghdad')::date,
   'rows',b.print_rows,'original',true,'revision',b.revision);
 END IF;
 IF cardinality(writable)=0 THEN RAISE insufficient_privilege; END IF;
 request_key:=(p->>'request')::uuid;
 IF action<>'agency_preview' AND request_key IS NULL THEN RAISE invalid_parameter_value; END IF;
 IF action='agency_cancel' THEN
  DELETE FROM contract_private.agency_leases WHERE workspace=co AND request_id=request_key AND actor_id=actor;
  RETURN 'true';
 END IF;
 IF action<>'agency_preview' THEN
  PERFORM pg_advisory_xact_lock(hashtextextended('agency/'||co::text,0));
  SELECT * INTO orig FROM contract_private.agency_confirmations x WHERE x.request_id=request_key;
  IF FOUND THEN
   IF action<>'agency_confirm' OR orig.actor_id<>actor OR orig.token IS DISTINCT FROM p->>'token'
     OR NOT EXISTS(SELECT FROM contract_private.agency_batches WHERE id=orig.batch_id AND workspace=co AND branch_ids <@ writable)
   THEN RAISE insufficient_privilege; END IF;
   RETURN jsonb_build_object('batch',orig.batch_id,'revision',orig.revision);
  END IF;
 END IF;
 issued_day:=(clock_timestamp() AT TIME ZONE 'Asia/Baghdad')::date;
 year_no:=extract(year FROM issued_day)::int;
 IF replace_id IS NULL THEN
  SELECT coalesce(max(h.seq),0)+1 INTO num FROM contract_private.agency_batches h WHERE h.workspace=co AND h.issue_year=year_no;
 ELSE
  SELECT * INTO b FROM contract_private.agency_batches h WHERE h.id=replace_id AND h.workspace=co AND h.branch_ids <@ writable FOR UPDATE;
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
  IF b.created_at+interval '168 hours'<=clock_timestamp() THEN RAISE SQLSTATE 'P3010'; END IF;
  year_no:=b.issue_year; num:=b.seq; issued_day:=(b.created_at AT TIME ZONE 'Asia/Baghdad')::date;
 END IF;
 -- The whole replacement, including any omitted rows, must be authorized.
 SELECT array_agg(DISTINCT k::uuid) INTO ids FROM jsonb_array_elements_text(p->'ids') x(k);
 IF ids IS NULL THEN RAISE SQLSTATE 'P3011'; END IF;
 PERFORM 1 FROM contract_private.agency_items i WHERE i.workspace=co AND i.branch_id=ANY(writable) AND i.active
   AND (i.id=ANY(ids) OR i.batch_id=replace_id) ORDER BY i.id FOR UPDATE;
 IF (SELECT count(*) FROM contract_private.agency_items i WHERE i.id=ANY(ids) AND i.branch_id=ANY(writable) AND i.workspace=co)<>cardinality(ids)
 THEN RAISE insufficient_privilege; END IF;
 SELECT jsonb_agg(contract_private.agency_row(i)-'batch'-'completed'-'created' ORDER BY x.name,i.created_at,i.id),
   array_agg(DISTINCT i.branch_id)
 INTO items,chosen FROM contract_private.agency_items i JOIN app.branches x ON x.id=i.branch_id
 WHERE i.workspace=co AND i.branch_id=ANY(writable) AND i.active AND i.received
   AND (i.batch_id IS NULL OR i.batch_id=replace_id) AND i.id=ANY(ids);
 IF items IS NULL THEN RAISE SQLSTATE 'P3011'; END IF;
 IF jsonb_array_length(items)<>cardinality(ids) OR EXISTS(
  SELECT FROM contract_private.agency_items i WHERE i.batch_id=replace_id AND i.completed AND NOT i.id=ANY(ids))
 THEN RAISE SQLSTATE 'PT409'; END IF;
 SELECT array_agg(DISTINCT x ORDER BY x) INTO affected FROM unnest(chosen||b.branch_ids) x;
 FOREACH branch IN ARRAY affected LOOP
  PERFORM contract_private.authorize_write(co,branch,actor,false);
  IF NOT contract_private.has_document_archive(co,branch,actor) OR NOT contract_private.can_write_branch(co,branch,actor)
   THEN RAISE insufficient_privilege; END IF;
 END LOOP;
 result:=jsonb_build_object('batch',replace_id,'year',year_no,'number',num,'date',issued_day,
   'revision',coalesce(b.revision,0)+1,'rows',items);
 proof:=encode(sha256(convert_to(result::text,'UTF8')),'hex');
 IF action='agency_preview' THEN RETURN result||jsonb_build_object('token',proof); END IF;
 IF proof IS DISTINCT FROM p->>'token' THEN RAISE SQLSTATE 'P3012'; END IF;
 DELETE FROM contract_private.agency_leases WHERE workspace=co AND expires_at<=clock_timestamp();
 IF action='agency_prepare' THEN
  IF EXISTS(SELECT FROM contract_private.agency_leases l WHERE l.workspace=co AND l.issue_year=year_no AND l.seq=num AND
    (l.request_id<>request_key OR l.actor_id<>actor OR l.token<>proof)) THEN RAISE SQLSTATE 'P3013'; END IF;
  INSERT INTO contract_private.agency_leases VALUES(co,year_no,num,request_key,proof,actor,clock_timestamp()+interval '15 minutes')
   ON CONFLICT(workspace,issue_year,seq) DO NOTHING;
  RETURN result;
 END IF;
 DELETE FROM contract_private.agency_leases l WHERE l.workspace=co AND l.issue_year=year_no AND l.seq=num
   AND l.actor_id=actor AND l.request_id=request_key AND l.token=proof;
 IF NOT FOUND THEN RAISE SQLSTATE 'P3012'; END IF;
 IF replace_id IS NULL THEN
  INSERT INTO contract_private.agency_batches(branch_ids,workspace,issue_year,seq,issued_by,print_rows)
    VALUES(chosen,co,year_no,num,actor,items) RETURNING * INTO b;
 ELSE
  UPDATE contract_private.agency_batches h SET branch_ids=chosen,print_rows=items,revision=h.revision+1,updated_at=clock_timestamp(),issued_by=actor
    WHERE h.id=replace_id RETURNING * INTO b;
  UPDATE contract_private.agency_items i SET batch_id=NULL,version=i.version+1 WHERE i.batch_id=b.id AND NOT i.id=ANY(ids);
 END IF;
 UPDATE contract_private.agency_items i SET batch_id=b.id,version=i.version+1 WHERE i.id=ANY(ids) AND i.branch_id=ANY(chosen) AND i.workspace=co;
 INSERT INTO contract_private.agency_confirmations VALUES(request_key,actor,proof,b.id,b.revision,clock_timestamp());
 -- A branch audit shows only that branch's items, including an empty list on removal.
 INSERT INTO app.audit_events(company_id,branch_id,actor_id,action,entity_type,entity_id,detail)
 SELECT co,x,actor,'agency_confirm','agency_batch',b.id::text,(result-'rows')||jsonb_build_object('items',
    ARRAY(SELECT i.id FROM contract_private.agency_items i WHERE i.batch_id=b.id AND i.branch_id=x))
 FROM unnest(affected) x;
 RETURN jsonb_build_object('batch',b.id,'revision',b.revision);
END $$;
REVOKE ALL ON FUNCTION public.agency_register(uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.agency_register(uuid,text,jsonb) TO service_role;
NOTIFY pgrst,'reload schema';
