-- Run after hosted-roles and sales-workflow in the disposable database.
DO $test$
DECLARE manager uuid; seller uuid; admin_id uuid; row_id uuid; legacy_id uuid:=gen_random_uuid(); q jsonb; v jsonb; alt text;
BEGIN
 SELECT employee INTO manager FROM contract_private.handles WHERE username='newuser';
 SELECT employee INTO seller FROM contract_private.handles WHERE username='sales';
 SELECT employee INTO admin_id FROM contract_private.handles WHERE username='admin';
 q:='{"company":"bakheet","branch":"الدورة","record":"dummy-qr","sheet":"book:0/0","fields":[{"key":"buyer","label":"المشتري","value":"مثال"},{"key":"vin","label":"الشاصي","value":"DEMO1234"}]}';
 BEGIN PERFORM public.document_qr(seller,'issue',q);RAISE EXCEPTION 'sales issued QR';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 v:=public.document_qr(manager,'issue',q);row_id:=(v->>'id')::uuid;
 ASSERT public.document_qr(manager,'issue',q)=v;
 q:=q||jsonb_build_object('id',row_id,'revision',1);
 BEGIN PERFORM public.document_qr(seller,'change',q||'{"approved":false}');RAISE EXCEPTION 'sales revoked QR';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 v:=public.document_qr(manager,'visibility',q||'{"hidden":["buyer"]}');
 ASSERT jsonb_array_length(public.document_qr(NULL,'verify',q)->'fields')=1;
 BEGIN PERFORM public.document_qr(manager,'change',q||'{"approved":false}');RAISE EXCEPTION 'stale decision';EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;END;
 v:=public.document_qr(manager,'change',q||'{"approved":false,"revision":2}');
 ASSERT public.document_qr(NULL,'verify',q)->'fields'='[]' AND NOT (v->>'approved')::boolean;
 ASSERT public.document_qr(manager,'issue',q)->>'approved'='false';
 v:=public.document_qr(admin_id,'change',q||'{"approved":true,"revision":3}');
 ASSERT public.document_qr(NULL,'verify',q)#>>'{fields,0,key}'='vin';
 ASSERT EXISTS(SELECT FROM app.audit_events WHERE entity_id=row_id::text AND action='qr_status');
 SELECT b.name INTO STRICT alt FROM app.branches b JOIN app.companies c ON c.id=b.company_id WHERE c.code='bakheet' AND b.active AND b.name<>'الدورة' LIMIT 1;
 v:=public.document_qr(admin_id,'issue',q||jsonb_build_object('branch',alt));
 BEGIN PERFORM public.document_qr(manager,'review',v);RAISE EXCEPTION 'manager accessed another branch QR';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 q:=q||jsonb_build_object('record','offline-test','reserved',gen_random_uuid());
 v:=public.document_qr(admin_id,'issue',q);ASSERT v->>'id'=q->>'reserved';
 ASSERT public.document_qr(admin_id,'issue',q)=v;
 BEGIN PERFORM public.document_qr(admin_id,'issue',q||'{"record":"different"}');RAISE EXCEPTION 'rebound printed UUID';EXCEPTION WHEN unique_violation THEN NULL;END;
 -- Two printed letters may share public buyer/VIN while their private contents differ.
 q:=q||jsonb_build_object('record','offline-revision','reserved',gen_random_uuid(),
   'letter','[{"key":"color","label":"color","value":"red"}]'::jsonb);
 v:=public.document_qr(admin_id,'issue',q);
 ASSERT v->>'id'=q->>'reserved';
 BEGIN
   PERFORM public.document_qr(admin_id,'issue',jsonb_set(q,'{letter,0,value}','"blue"'));
   RAISE EXCEPTION 'changed private fields accepted for the same printed UUID';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 q:=jsonb_set(q,'{letter,0,value}','"blue"')||jsonb_build_object('reserved',gen_random_uuid());
 ASSERT public.document_qr(admin_id,'issue',q)->>'id'=q->>'reserved';
 ASSERT public.document_qr(admin_id,'issue',q)->>'id'=q->>'reserved';
 ASSERT public.document_qr(NULL,'verify',v)->'fields'=q->'fields';
 -- A previously registered, revoked offline letter survives retry and cannot be reapproved by import.
 UPDATE public.ownership_qr SET fingerprint=encode(sha256(convert_to(details::text,'UTF8')),'hex'),approved=false
 WHERE id=(q->>'reserved')::uuid;
 ASSERT public.document_qr(admin_id,'issue',q)->>'id'=q->>'reserved';
 ASSERT public.document_qr(admin_id,'issue',q)->>'approved'='false';
 -- A public-only legacy print has no evidence for newly supplied private content.
 DELETE FROM contract_private.ownership_letter_content WHERE id=(q->>'reserved')::uuid;
 BEGIN
   PERFORM public.document_qr(admin_id,'issue',q);
   RAISE EXCEPTION 'filled historical private data from an unverified import';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 q:=q||'{"acceptPublicOnly":true}';
 v:=public.document_qr(admin_id,'issue',q);
 ASSERT v->>'id'=q->>'reserved' AND v->'privateUnverified'='true'::jsonb AND v->'approved'='false'::jsonb;
 BEGIN
   PERFORM public.document_qr(admin_id,'issue',jsonb_set(q,'{fields,0,value}','"changed"'));
   RAISE EXCEPTION 'accepted different public fields';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 BEGIN
   PERFORM public.document_qr(seller,'issue',q);
   RAISE EXCEPTION 'accepted unauthorized import';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 ASSERT NOT EXISTS(SELECT FROM contract_private.ownership_letter_content WHERE id=(q->>'reserved')::uuid);
 ASSERT (public.document_qr(NULL,'verify',jsonb_build_object('id',q->>'reserved'))->>'approved')::boolean=false;
 BEGIN
   PERFORM public.document_qr(admin_id,'issue',q||jsonb_build_object('historicalOnly',true,'reserved',legacy_id));
   RAISE EXCEPTION 'recreated missing historical print';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 ASSERT NOT EXISTS(SELECT FROM public.ownership_qr WHERE id=legacy_id);
 INSERT INTO public.ownership_qr(id,buyer,vin,company) VALUES(legacy_id,'مثال','LEGACY','bakheet');
 ASSERT public.document_qr(NULL,'verify',jsonb_build_object('id',legacy_id))#>>'{fields,1,value}'='LEGACY';
 ASSERT public.document_qr(NULL,'verify',jsonb_build_object('id',legacy_id,'company','imad'))#>>'{brand,code}'='bakheet';
 DECLARE ink text:='assets/media/'||repeat('a',64)||'.png'; profile jsonb; brand jsonb;
 BEGIN
  SELECT brand_profile INTO profile FROM app.companies WHERE code='imad';
  UPDATE app.companies SET brand_profile=jsonb_build_object('private','hidden','imageValues',jsonb_build_object('headerLogo',ink,'signature','private')) WHERE code='imad';
  INSERT INTO public.ownership_qr(id,buyer,vin,company,approved) VALUES(gen_random_uuid(),'','TEST','imad',false) RETURNING id INTO row_id;
  v:=public.document_qr(NULL,'verify',jsonb_build_object('id',row_id,'company','bakheet'));
  brand:=v->'brand';ASSERT brand->>'code'='imad' AND brand->>'logo'=ink AND brand->>'name' IS NOT NULL;
  ASSERT brand-ARRAY['code','name','logo']='{}' AND v->'fields'='[]';
  ASSERT public.document_qr(NULL,'verify',jsonb_build_object('id',gen_random_uuid())) IS NULL;
  UPDATE app.companies SET brand_profile=profile WHERE code='imad';
 END;
 ASSERT NOT has_function_privilege('anon','contract_private.qr_verification_brand(text)','execute');
 ASSERT NOT has_function_privilege('authenticated','public.document_qr(uuid,text,jsonb)','execute');
END $test$;
