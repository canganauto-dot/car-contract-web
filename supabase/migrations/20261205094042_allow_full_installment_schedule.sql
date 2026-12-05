DO $migration$
DECLARE
 definition text:=pg_get_functiondef('contract_private.validate_finance(uuid)'::regprocedure);
 marker text:='WHEN i<f.phase_count THEN f.phase_amount ELSE f.installment_amount END;';
BEGIN
 IF strpos(definition,marker)=0 THEN RAISE EXCEPTION 'Unexpected finance validator'; END IF;
 EXECUTE replace(definition,marker,marker||$body$
 -- When earlier installments exhaust the balance, the last retains the entered rate.
 IF i=f.installment_count-1 AND expected<=0 THEN
  expected:=CASE WHEN f.installment_amount>0 THEN f.installment_amount ELSE f.phase_amount END;
 END IF;$body$);
END $migration$;
