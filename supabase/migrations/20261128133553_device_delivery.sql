-- The user may test only their own previously registered device. No arbitrary URL
-- or encryption keys from a test request are used to send messages.
ALTER TABLE contract_private.form_devices ADD COLUMN tested_at timestamptz;
CREATE FUNCTION public.contract_test_device(actor uuid,destination text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb;
BEGIN
 IF actor IS NULL OR NOT EXISTS(SELECT FROM app.company_memberships m WHERE m.employee_id=actor AND contract_private.is_member(m.company_id,actor)) THEN RAISE insufficient_privilege; END IF;
 UPDATE contract_private.form_devices SET tested_at=clock_timestamp()
 WHERE endpoint=destination AND recipient=actor AND (tested_at IS NULL OR tested_at<now()-interval '30 seconds')
 RETURNING jsonb_build_object('endpoint',endpoint,'p256dh',p256dh,'auth',auth_key) INTO result;
 IF result IS NULL THEN RAISE invalid_parameter_value; END IF;
 RETURN result;
END $$;
CREATE FUNCTION public.contract_push_job_valid(candidate text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF candidate IS NULL OR candidate !~ '^[a-f0-9]{64}$' OR to_regclass('vault.decrypted_secrets') IS NULL THEN RETURN false; END IF;
 RETURN EXISTS(SELECT FROM vault.decrypted_secrets WHERE name='contract_push_retry_key' AND decrypted_secret=candidate);
END $$;
REVOKE ALL ON FUNCTION public.contract_test_device(uuid,text),public.contract_push_job_valid(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.contract_test_device(uuid,text),public.contract_push_job_valid(text) TO service_role;

-- Native PostgreSQL test and offline installations do not provide the Supabase extensions.
-- Only enqueue a network request when an outstanding and unexpired job is due.
DO $setup$
BEGIN
 IF to_regclass('vault.decrypted_secrets') IS NULL THEN RETURN; END IF;
 CREATE EXTENSION IF NOT EXISTS pg_cron;
 CREATE EXTENSION IF NOT EXISTS pg_net;
 IF NOT EXISTS(SELECT FROM vault.decrypted_secrets WHERE name='contract_push_retry_key') THEN
   PERFORM vault.create_secret(replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-',''),'contract_push_retry_key');
 END IF;
 PERFORM cron.schedule('contract-push-retry','* * * * *',$job$
   SELECT net.http_post(
    url:='https://udaylhvskqgsamgbtvbn.supabase.co/functions/v1/contract-access',
    headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||decrypted_secret),
    body:='{"action":"push_retry"}'::jsonb,timeout_milliseconds:=45000)
   FROM vault.decrypted_secrets WHERE name='contract_push_retry_key' AND EXISTS(
    SELECT FROM contract_private.form_push_queue q JOIN contract_private.form_alerts a ON a.id=q.alert_id
    WHERE q.retry_after<=now() AND q.expires_at>now() AND NOT a.seen)
 $job$);
END $setup$;
