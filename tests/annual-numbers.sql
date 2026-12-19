-- Run only on the disposable cluster. Override the clock inside this transaction.
BEGIN;
DO $test$
DECLARE actor uuid; year_i integer; ticket jsonb; args jsonb;
 data jsonb; result jsonb; qr jsonb; ids uuid[]:='{}'; rec text; label text; other text;
BEGIN
 SELECT employee INTO STRICT actor FROM contract_private.handles WHERE username='admin';
 SELECT b.name INTO STRICT other FROM app.branches b JOIN app.companies c ON c.id=b.company_id
 WHERE c.code='bakheet' AND b.name<>'الدورة' AND b.active LIMIT 1;
 ASSERT contract_private.numbering_year()=extract(year FROM statement_timestamp() AT TIME ZONE 'Asia/Baghdad');
 ASSERT NOT has_function_privilege('authenticated','contract_private.numbering_year()','execute');
 FOR year_i IN 2080..2081 LOOP
  EXECUTE format('CREATE OR REPLACE FUNCTION contract_private.numbering_year() RETURNS integer LANGUAGE sql STABLE SET search_path='''' AS %L', 'SELECT '||year_i);
  rec:='year-test-'||year_i;
  args:=jsonb_build_object('record',rec,'mode','claim','company','bakheet','branch','الدورة','numberYear',1990);
  ticket:=public.contract_number(actor,args);
  label:=ticket->>'number';
  ASSERT label='1' AND (ticket->>'numberYear')::integer=year_i;
  ASSERT public.contract_number(actor,args||'{"mode":"verify","label":"1"}')->>'number'='1';
  ASSERT public.contract_number(actor,args||jsonb_build_object('record',rec||'-branch','branch',other))->>'number'='1';
  ASSERT public.contract_number(actor,args||jsonb_build_object('record',rec||'-offline','offline',true))->>'number'='1-F';
  BEGIN
   PERFORM public.contract_number(actor,args||jsonb_build_object('record',rec||'-taken','label','1'));
   RAISE EXCEPTION 'accepted duplicate manual number';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  -- A different brand and contract type in the same branch consume the next number.
  ASSERT public.contract_number(actor,args||jsonb_build_object('record',rec||'-draft','company','imad','document','{"contractType":"cash"}'::jsonb))->>'number'='2';
  data:=jsonb_build_object('number',label,'numberBranch','الدورة','recordId',rec,'companyId','bakheet',
    'contractType','cash','buyer',rec,'contractDate','2026-11-29','standaloneBook','0','bookTitle','نقل ملكية');
  result:=public.contract_archive(actor,'issue',jsonb_build_object('record',rec,'company','bakheet','version',0,'data',data,'config','{}'::jsonb));
  ASSERT result->>'revision' IS NOT NULL;
  qr:=jsonb_build_object('company','bakheet','branch','الدورة','record',rec,'sheet','book:0/0',
   'fields',jsonb_build_array(jsonb_build_object('key','buyer','label','المشتري','value',rec)));
  ids:=array_append(ids,(public.document_qr(actor,'issue',qr)->>'id')::uuid);
 END LOOP;
 ASSERT ids[1]<>ids[2];
 FOR i IN 1..2 LOOP
  rec:='year-test-'||(2079+i);
  ASSERT EXISTS(SELECT FROM app.contracts WHERE client_key=rec AND number_year=2079+i AND display_number='1');
  ASSERT EXISTS(SELECT FROM public.ownership_qr WHERE id=ids[i] AND record_key=rec AND details->0->>'value'=rec);
  ASSERT public.document_qr(NULL,'verify',jsonb_build_object('id',ids[i]))->'fields'->0->>'value'=rec;
  ticket:=public.contract_number(actor,args||jsonb_build_object('record',rec||'-draft','company','imad'));
  ASSERT ticket->>'number'='2' AND (ticket->>'numberYear')::integer=2079+i;
 END LOOP;
END $test$;
ROLLBACK;
