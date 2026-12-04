-- The published-form gate already checks the acting salesperson, branch, release deadline,
-- conversion and review state. The form trigger resolves the new name from active branch sellers.
DO $migration$
DECLARE
 definition text:=pg_get_functiondef('contract_private.sales_before_inbox(uuid,text,jsonb)'::regprocedure);
 before_change text:=$s$IF nullif(p#>>'{data,formSellerId}','') IS DISTINCT FROM nullif(f.data->>'formSellerId','') THEN RAISE insufficient_privilege; END IF;$s$;
 after_change text:=$s$IF nullif(f.data->>'formSellerId','') IS NOT NULL AND nullif(p#>>'{data,formSellerId}','') IS NULL THEN
      RAISE EXCEPTION USING ERRCODE='P3003', MESSAGE='Choose an active salesperson in this branch';
    END IF;$s$;
BEGIN
 IF strpos(definition,before_change)=0 THEN RAISE EXCEPTION 'Expected published salesperson edit guard was not found'; END IF;
 EXECUTE replace(definition,before_change,after_change);
END $migration$;
