-- The locked publication, never the request payload or the original typist,
-- determines ownership. Keep the existing version check, audit and soft delete.
DO $migration$
DECLARE
  src text := pg_get_functiondef('contract_private.sales_before_inbox(uuid,text,jsonb)'::regprocedure);
  guard constant text := $old$ELSIF action='form_remove_published' AND NOT mgr THEN RAISE insufficient_privilege;$old$;
BEGIN
  IF cardinality(string_to_array(src,guard)) <> 2 THEN
    RAISE EXCEPTION 'Unexpected sales publication removal guard';
  END IF;
  EXECUTE replace(src,guard,$new$ELSIF action='form_remove_published' AND (
    mgr OR (
      contract_private.department(f.company_id,actor)='sales'
      AND contract_private.sales_owner(f)=actor
      AND contract_private.can_write_branch(f.company_id,f.branch_id,actor)
    )
  ) IS NOT TRUE THEN RAISE insufficient_privilege;$new$);
END
$migration$;
