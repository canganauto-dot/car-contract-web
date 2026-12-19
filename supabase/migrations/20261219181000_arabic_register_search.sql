-- Match the client-side display search without rewriting any names or documents.
CREATE FUNCTION contract_private.search_key(value text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SET search_path='' AS $$
 SELECT regexp_replace(translate(lower(normalize(value,NFKC)),
   'أإآٱة٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹','ااااه01234567890123456789'),
   U&'[[:space:],،٬ـ\064B-\065F\0670\061C\200B-\200F\202A-\202E\2060\2066-\2069\FEFF]','','g')
$$;
REVOKE ALL ON FUNCTION contract_private.search_key(text) FROM PUBLIC,anon,authenticated,service_role;

-- The agent directory filters before LIMIT, including older QR-only readers.
-- Preserve each query's authorization, cursor and grants. An explicit field
-- boundary prevents the end of a name matching the start of a vehicle field.
DO $migration$
DECLARE fn regprocedure; src text; predicate text; updated text;
BEGIN
 FOREACH fn IN ARRAY ARRAY[
  'contract_private.ownership_archive(uuid,text,jsonb)'::regprocedure,
  'contract_private.workspace_archive_tools(uuid,text,jsonb)'::regprocedure,
  'contract_private.printed_transfers(uuid,jsonb,jsonb)'::regprocedure
 ] LOOP
  src:=pg_get_functiondef(fn);
  SELECT line INTO STRICT predicate FROM regexp_split_to_table(src,E'\n') line
   WHERE strpos(line,$s$nullif(btrim(p->>'search'),'')$s$)>0;
  IF strpos(predicate,'lower(')=0 OR strpos(predicate,'AND (nullif(')=0 THEN
   RAISE EXCEPTION 'Check ownership search predicate for %',fn;
  END IF;
  updated:=replace(predicate,'lower(','contract_private.search_key(');
  updated:=replace(updated,$s$contract_private.search_key(left(btrim(p->>'search'),100))$s$,
                           $s$left(contract_private.search_key(p->>'search'),100)$s$);
  updated:=replace(updated,$s$' '$s$,'chr(31)');
  EXECUTE replace(src,predicate,updated);
 END LOOP;
END $migration$;
