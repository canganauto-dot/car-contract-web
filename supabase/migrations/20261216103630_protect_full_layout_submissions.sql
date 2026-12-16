-- PostgREST applies the function setting before decoding the JSON request.
-- New designs still need validation and two SHA-256 checks. Leave time for
-- the Edge response within the browser's 30s deadline. Other RPCs and the
-- lock timeout retain their defaults.
ALTER FUNCTION public.contract_archive(uuid,text,jsonb) SET statement_timeout TO '20s';
NOTIFY pgrst, 'reload schema';
