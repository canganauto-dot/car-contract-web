-- In a purchase the counterparty can sell directly to the company. If staff
-- assign a salesperson, the usual branch membership check still applies.
CREATE FUNCTION contract_private.requires_branch_seller(payload jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT (payload->>'contractType') IS DISTINCT FROM 'external'
     OR nullif(payload->>'formSellerId','') IS NOT NULL
$$;
REVOKE ALL ON FUNCTION contract_private.requires_branch_seller(jsonb) FROM PUBLIC,anon,authenticated,service_role;

DO $migration$
DECLARE
 definition text;
 marker text;
BEGIN
 definition:=pg_get_functiondef('public.contract_archive(uuid,text,jsonb)'::regprocedure);
 marker:=$old$IF contract_private.department(co,actor) IN ('contracts','management')$old$;
 IF strpos(definition,marker)=0 THEN RAISE EXCEPTION 'Unexpected archive seller check'; END IF;
 EXECUTE replace(definition,marker,marker||$new$
   AND contract_private.requires_branch_seller(p->'data')$new$);

 definition:=pg_get_functiondef('public.sales_forms(uuid,text,jsonb)'::regprocedure);
 marker:=$old$IF contract_private.department(draft.company_id,actor) IN ('contracts','management')$old$;
 IF strpos(definition,marker)=0 THEN RAISE EXCEPTION 'Unexpected form seller check'; END IF;
 EXECUTE replace(definition,marker,marker||$new$
      AND contract_private.requires_branch_seller(draft.data)$new$);
END $migration$;

CREATE OR REPLACE FUNCTION contract_private.require_published_seller()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF NEW.published IS NOT NULL AND OLD.published IS NULL
    AND contract_private.department(NEW.company_id,NEW.author)='contracts'
    AND contract_private.requires_branch_seller(NEW.data)
    AND NOT EXISTS(SELECT FROM contract_private.branch_sellers(NEW.company_id,NEW.branch_id) s
                   WHERE s.id::text=NEW.data->>'formSellerId')
 THEN RAISE EXCEPTION USING ERRCODE='P3003',MESSAGE='Choose an active salesperson in this branch'; END IF;
 RETURN NEW;
END $$;
