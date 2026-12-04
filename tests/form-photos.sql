-- Fixtures come from hosted-roles.sql and sales-workflow.sql.
BEGIN;
DO $test$
DECLARE seller uuid; clerk uuid; finance uuid; form uuid:=gen_random_uuid(); first_id uuid:=gen_random_uuid();
 second_id uuid:=gen_random_uuid(); next_id uuid:=gen_random_uuid(); args jsonb; refs jsonb; renamed jsonb; result jsonb; record text;
BEGIN
 SELECT employee INTO STRICT seller FROM contract_private.handles WHERE username='sales';
 SELECT employee INTO STRICT clerk FROM contract_private.handles WHERE username='newuser';
 SELECT employee INTO STRICT finance FROM contract_private.handles WHERE username='finance';
 ASSERT NOT has_table_privilege('authenticated','contract_private.form_photos','SELECT');
 ASSERT NOT has_function_privilege('authenticated','public.form_photo(uuid,jsonb)','EXECUTE');
 refs:=jsonb_build_array(jsonb_build_object('id',first_id,'kind','identity'),jsonb_build_object('id',second_id,'kind','vin'));
 args:=jsonb_build_object('id',form,'branch','الدورة','company','bakheet','version',0,
  'data',jsonb_build_object('contractType','cash','buyer','تجربة المرفقات','formPhotos',refs));
 result:=public.sales_forms(seller,'form_save',args||jsonb_build_object('photoData',jsonb_build_object(first_id,'/9j/2Q==',second_id,'/9j/2Q==')));
 ASSERT result->>'version'='1';
 ASSERT public.form_photo(seller,args||jsonb_build_object('photo',second_id))=to_jsonb('/9j/2Q=='::text);
 BEGIN PERFORM public.form_photo(finance,args||jsonb_build_object('photo',first_id));RAISE EXCEPTION 'private photo readable';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 args:=jsonb_set(args||'{"version":1}','{data,buyer}','"صاحب الصور"');
 PERFORM public.sales_forms(seller,'form_save',args#-'{data,formPhotos}');
 ASSERT public.form_photo(seller,args)=refs;
 renamed:=jsonb_set(refs,'{0,id}',to_jsonb(next_id));
 args:=jsonb_set(args||'{"version":2}','{data,formPhotos}',renamed);
 BEGIN PERFORM public.sales_forms(seller,'form_save',args);RAISE EXCEPTION 'missing JPEG accepted';EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
 BEGIN PERFORM public.sales_forms(seller,'form_save',args||jsonb_build_object('photoData',jsonb_build_object(next_id,'YQ==')));RAISE EXCEPTION 'invalid JPEG accepted';EXCEPTION WHEN check_violation THEN NULL;END;
 PERFORM public.sales_forms(seller,'form_save',args||jsonb_build_object('photoData',jsonb_build_object(next_id,'/9j/2Q==')));
 ASSERT NOT EXISTS(SELECT FROM contract_private.form_photos WHERE id=first_id);
 PERFORM public.sales_forms(seller,'form_publish',args||'{"version":3}');
 ASSERT public.form_photo(finance,args)=renamed;
 BEGIN PERFORM public.form_photo(finance,args||jsonb_build_object('photo',first_id));RAISE EXCEPTION 'removed ID returned';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 result:=public.sales_forms(clerk,'form_convert',args||'{"version":4}');record:=result->>'record';
 ASSERT record IS NOT NULL;
 args:=jsonb_build_object('company','bakheet','record',record);
 ASSERT public.workspace_documents(clerk,args||'{"mode":"entry"}')#>'{rows,0,data,formPhotos}'=renamed;
 ASSERT public.form_photo(clerk,args)=renamed;
 ASSERT public.form_photo(clerk,args||jsonb_build_object('photo',next_id))=to_jsonb('/9j/2Q=='::text);
 BEGIN PERFORM public.form_photo(finance,args);RAISE EXCEPTION 'private contract allowed';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM public.form_photo(clerk,args||'{"record":"unknown-record"}');RAISE EXCEPTION 'unknown contract allowed';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $test$;
ROLLBACK;
