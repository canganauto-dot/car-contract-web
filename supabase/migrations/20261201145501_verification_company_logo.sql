-- Only the verified QR issuer selects the public brand. The rest of the company
-- profile (contact details, letterhead, signatures and other image slots) stays private.
CREATE FUNCTION contract_private.qr_verification_brand(issuer text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT jsonb_strip_nulls(jsonb_build_object('code',c.code,'name',c.name,'logo',
   CASE WHEN logo ~ '^assets/media/[0-9a-f]{64}[.](png|jpe?g|webp|gif)$'
          OR logo ~ '^data:image/(png|jpeg|webp|gif);base64,' THEN logo
        WHEN logo IS NOT NULL THEN '' END))
 FROM app.companies c
 CROSS JOIN LATERAL (SELECT c.brand_profile#>>'{imageValues,headerLogo}' AS logo) l
 WHERE c.code=issuer
$$;
REVOKE ALL ON FUNCTION contract_private.qr_verification_brand(text) FROM PUBLIC,anon,authenticated,service_role;

-- Preserve the existing disclosure rules and add issuer branding only on verification.
DO $migration$
DECLARE src text:=pg_get_functiondef('contract_private.workspace_document_qr(uuid,text,jsonb)'::regprocedure);
 marker text:='RETURN (CASE WHEN action=''verify'' THEN ''{}''::jsonb ELSE';
BEGIN
 IF strpos(src,marker)=0 THEN RAISE EXCEPTION 'Unexpected QR verification function'; END IF;
 EXECUTE replace(src,marker,'RETURN (CASE WHEN action=''verify'' THEN jsonb_strip_nulls(jsonb_build_object(''brand'',contract_private.qr_verification_brand(r.company))) ELSE');
END $migration$;
