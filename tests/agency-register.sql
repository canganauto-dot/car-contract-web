BEGIN;
DO $test$
DECLARE
 admin uuid; clerk uuid; seller uuid; other uuid; sale uuid:=gen_random_uuid(); f jsonb;
 base jsonb:='{"workspace":"bakheet","branch":"الدورة"}'; data jsonb; t jsonb; new_item jsonb;
 x jsonb; draft jsonb; batch uuid; req jsonb; item_id uuid; count_before bigint; year_no int; first_num int;
BEGIN
 SELECT employee INTO STRICT admin FROM contract_private.handles WHERE username='admin';
 SELECT employee INTO STRICT clerk FROM contract_private.handles WHERE username='newuser';
 SELECT employee INTO STRICT seller FROM contract_private.handles WHERE username='sales';
 ASSERT NOT has_function_privilege('authenticated','public.agency_register(uuid,text,jsonb)','EXECUTE');
 ASSERT NOT has_table_privilege('service_role','contract_private.agency_items','SELECT');
 ASSERT contract_private.agency_fields('{"companyId":"imad"}','bakheet')->>'company'='imad';
 ASSERT contract_private.agency_fields('{"companyId":"imad","printCompanyId":"bakheet"}','imad')->>'company'='bakheet';
 ASSERT contract_private.needs_agency('{"formFees":"500"}');
 ASSERT contract_private.needs_agency('{"formFees":"٥٢٥٬٠٠٠"}');
 ASSERT contract_private.needs_agency('{"formFees":"3,000,000"}');
 ASSERT NOT contract_private.needs_agency('{"formFees":"300000"}');
 ASSERT NOT contract_private.needs_agency('{"formFees":"525","agencyChoice":"no"}');
 ASSERT contract_private.needs_agency('{"formFees":"300","agencyChoice":"yes"}');
 FOR other IN SELECT employee FROM contract_private.handles WHERE username IN ('sales','finance','agent','hr','testdealer') LOOP
  BEGIN
   PERFORM public.agency_register(other,'agency_list',base);
   RAISE EXCEPTION 'Other department read agencies';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 END LOOP;
 BEGIN PERFORM public.agency_register(clerk,'agency_list',base||'{"branch":"البياع"}');
  RAISE EXCEPTION 'Cross-branch read'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 SELECT count(*) INTO count_before FROM contract_private.reservations;
 data:=jsonb_build_object('buyer','Example','car','Car','vin','123456789T1234567','plate','AA123','contractType','cash',
    'formSellerId',seller,'formFees','525000','customerPhoto','private','notes','A','total','500');
 f:=base||jsonb_build_object('company','bakheet','data',data,'id',sale,'version',0);
 t:=public.sales_forms(seller,'form_save',f);
 ASSERT NOT EXISTS(SELECT FROM contract_private.agency_items WHERE form_id=sale);
 PERFORM public.sales_forms(seller,'form_publish',f||jsonb_build_object('version',t->'version'));
 SELECT i INTO STRICT x FROM jsonb_array_elements(public.agency_register(clerk,'agency_list',base)->'items') i
  WHERE i->>'vin'=data->>'vin';
 ASSERT x->>'name'='Example' AND NOT (x ?| ARRAY['customerPhoto','total']) AND x->>'received'='false';
 item_id:=(x->>'id')::uuid;
 x:=public.agency_register(clerk,'agency_save',base||jsonb_build_object('id',item_id,'version',x->'version','received',true,'memo','Checked'));
 new_item:=public.agency_register(admin,'agency_save',base||'{"name":"Manual","vin":"TEST-B","received":false,"company":"imad"}');
 ASSERT new_item->>'company'='imad';
 draft:=public.agency_register(admin,'agency_preview',base||jsonb_build_object('ids',jsonb_build_array(item_id)));
 req:=base||jsonb_build_object('ids',jsonb_build_array(item_id),'request',gen_random_uuid(),'token',draft->>'token');
 x:=public.agency_register(clerk,'agency_save',base||jsonb_build_object('id',item_id,'version',x->'version','notes','Updated'));
 BEGIN PERFORM public.agency_register(admin,'agency_prepare',req);
  RAISE EXCEPTION 'Stale preview accepted'; EXCEPTION WHEN SQLSTATE 'P3012' THEN NULL; END;
 draft:=public.agency_register(admin,'agency_preview',base||jsonb_build_object('ids',jsonb_build_array(item_id)));
 year_no:=(draft->>'year')::int; first_num:=(draft->>'number')::int;
 ASSERT draft#>>'{rows,0,memo}'='Checked' AND jsonb_array_length(draft->'rows')=1;
 req:=base||jsonb_build_object('ids',jsonb_build_array(item_id),'request',gen_random_uuid(),'token',draft->>'token');
 PERFORM public.agency_register(admin,'agency_prepare',req);
 BEGIN PERFORM public.agency_register(clerk,'agency_prepare',req||jsonb_build_object('request',gen_random_uuid()));
  RAISE EXCEPTION 'Concurrent print accepted'; EXCEPTION WHEN SQLSTATE 'P3013' THEN NULL; END;
 PERFORM public.agency_register(admin,'agency_cancel',req);
 ASSERT (public.agency_register(admin,'agency_preview',base||jsonb_build_object('ids',jsonb_build_array(item_id)))->>'number')::int=first_num;
 BEGIN PERFORM public.agency_register(admin,'agency_confirm',req);
  RAISE EXCEPTION 'Unprepared print accepted'; EXCEPTION WHEN SQLSTATE 'P3012' THEN NULL; END;
 PERFORM public.agency_register(admin,'agency_prepare',req);
 t:=public.agency_register(admin,'agency_confirm',req);
 ASSERT public.agency_register(admin,'agency_confirm',req)=t;
 batch:=(t->>'batch')::uuid;
 new_item:=public.agency_register(clerk,'agency_save',base||jsonb_build_object('id',new_item->'id','version',new_item->'version','received',true));
 draft:=public.agency_register(clerk,'agency_preview',base||jsonb_build_object('batch',batch,'ids',jsonb_build_array(item_id,new_item->'id')));
 ASSERT (draft->>'number')::int=first_num AND jsonb_array_length(draft->'rows')=2;
 req:=base||jsonb_build_object('batch',batch,'ids',jsonb_build_array(item_id,new_item->'id'),'request',gen_random_uuid(),'token',draft->>'token');
 PERFORM public.agency_register(clerk,'agency_prepare',req);
 ASSERT public.agency_register(clerk,'agency_confirm',req)->>'revision'='2';
 UPDATE contract_private.agency_batches SET created_at=now()-interval '8 days' WHERE agency_batches.id=batch;
 BEGIN PERFORM public.agency_register(admin,'agency_preview',req);
  RAISE EXCEPTION 'Edited after deadline'; EXCEPTION WHEN SQLSTATE 'P3010' THEN NULL; END;
 SELECT i INTO STRICT x FROM jsonb_array_elements(public.agency_register(clerk,'agency_list',base)->'items') i WHERE i->>'id'=item_id::text;
 req:=base||jsonb_build_object('id',item_id,'version',x->'version');
 BEGIN PERFORM public.agency_register(admin,'agency_save',req||'{"name":"Changed"}');
  RAISE EXCEPTION 'Old request changed'; EXCEPTION WHEN SQLSTATE 'P3010' THEN NULL; END;
 ASSERT public.agency_register(clerk,'agency_save',req||'{"completed":true}')->>'completed'='true';
 ASSERT public.agency_register(clerk,'agency_preview',base||jsonb_build_object('batch',batch,'original',true))->'rows'=draft->'rows';
 -- Move the test issue into a previous numbering year, including its date.
 UPDATE contract_private.agency_batches SET issue_year=year_no-1,created_at=now()-interval '1 year' WHERE id=batch;
 new_item:=public.agency_register(admin,'agency_save',base||'{"name":"Next","vin":"TEST-C","received":true,"company":"bakheet"}');
 draft:=public.agency_register(admin,'agency_preview',base||jsonb_build_object('ids',jsonb_build_array(new_item->'id')));
 ASSERT (draft->>'number')::int=1 AND (draft->>'year')::int=year_no;
 ASSERT (SELECT count(*) FROM contract_private.reservations)=count_before;
END $test$;
ROLLBACK;
