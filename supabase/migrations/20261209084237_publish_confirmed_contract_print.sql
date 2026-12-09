-- The issue-only operation still saves a private electronic form. A confirmed
-- physical print also publishes it, in the same transaction as the archive.
ALTER FUNCTION public.contract_archive(uuid,text,jsonb) RENAME TO archive_with_form_draft;
ALTER FUNCTION public.archive_with_form_draft(uuid,text,jsonb) SET SCHEMA contract_private;
REVOKE ALL ON FUNCTION contract_private.archive_with_form_draft(uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;

-- Another clerk may reprint an already archived contract. Scope their permission
-- to the one private form chosen by the authorized archive operation below.
CREATE FUNCTION contract_private.publishing_print(f contract_private.sales_forms, actor uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce(f.editor_origin AND f.first_release IS NULL AND f.removed_at IS NULL
  AND current_setting('contract.printing_form',true)=f.id::text
  AND contract_private.department(f.company_id,actor) IN ('contracts','management')
  AND contract_private.can_branch(f.company_id,f.branch_id,actor),false)
$$;
REVOKE ALL ON FUNCTION contract_private.publishing_print(contract_private.sales_forms,uuid) FROM PUBLIC,anon,authenticated,service_role;

DO $migration$
DECLARE src text; guard text; publish text;
BEGIN
 src:=pg_get_functiondef('contract_private.sales_form_op(uuid,text,jsonb)'::regprocedure);
 guard:=$s$((f.published IS NULL OR dept='sales') AND f.author<>actor)$s$;
 publish:=$s$IF action IN ('form_save','form_publish') AND f.author=actor AND dept<>'finance' AND f.published IS NULL THEN$s$;
 IF strpos(src,guard)=0 OR strpos(src,publish)=0 THEN RAISE EXCEPTION 'Unexpected sales publication policy'; END IF;
 src:=replace(src,guard,$s$((f.published IS NULL OR dept='sales') AND f.author<>actor AND NOT (action='form_publish' AND contract_private.publishing_print(f,actor)))$s$);
 EXECUTE replace(src,publish,$s$IF action IN ('form_save','form_publish') AND (f.author=actor OR (action='form_publish' AND contract_private.publishing_print(f,actor)))
    AND dept<>'finance' AND f.published IS NULL THEN$s$);
END $migration$;

CREATE FUNCTION public.contract_archive(actor uuid,action text,p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb; ticket contract_private.reservations; doc app.contracts; f contract_private.sales_forms;
 revision uuid; repeat_id uuid; payload jsonb; args jsonb; form_id uuid; prior_setting text;
BEGIN
 IF action='confirm_archive_print' THEN
  result:='{}'; revision:=(p->>'revision')::uuid;
 ELSE
  result:=contract_private.archive_with_form_draft(actor,action,p);
  IF action<>'issue' OR (p->'confirmedPrint') IS DISTINCT FROM 'true'::jsonb OR result->>'revision' IS NULL THEN RETURN result; END IF;
  revision:=(result->>'revision')::uuid;
 END IF;
 -- Serialize archive reprints, editor publication and issuance on the same key.
 SELECT r.* INTO ticket FROM contract_private.reservations r JOIN app.companies c ON c.id=r.company_id
 WHERE c.active AND c.code=p->>'company' AND r.client_key=p->>'record'
  AND contract_private.department(c.id,actor) IN ('contracts','management')
  AND contract_private.can_branch(c.id,r.branch_id,actor) FOR UPDATE OF r;
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 PERFORM contract_private.authorize_write(ticket.company_id,ticket.branch_id,actor,false);
 SELECT c.* INTO doc FROM app.contracts c WHERE c.client_key=ticket.client_key AND c.company_id=ticket.company_id
  AND c.branch_id=ticket.branch_id AND c.archive_removed_at IS NULL FOR SHARE;
 IF NOT FOUND OR revision IS NULL OR doc.current_revision_id IS DISTINCT FROM revision
 THEN RAISE SQLSTATE 'PT409' USING MESSAGE='The archived revision changed. Reopen it before confirming the print'; END IF;
 IF doc.kind='letter' THEN RETURN result; END IF;
 SELECT x.form_id INTO repeat_id FROM contract_private.repeat_contracts x WHERE x.client_key=doc.client_key;
 SELECT s.* INTO f FROM contract_private.sales_forms s WHERE s.id=coalesce(repeat_id,
  (SELECT link.id FROM contract_private.sales_forms link WHERE link.contract_key=doc.client_key)) FOR UPDATE;
 IF f.id IS NOT NULL AND (f.company_id<>doc.company_id OR f.branch_id<>doc.branch_id) THEN RAISE insufficient_privilege; END IF;
 IF f.removed_at IS NOT NULL OR f.rejected_at IS NOT NULL OR (f.first_release IS NOT NULL AND f.published IS NULL)
 THEN RETURN result||'{"formPublicationHeld":true}'; END IF;
 IF f.published IS NOT NULL THEN RETURN result||'{"formPublished":true}'; END IF;
 IF repeat_id IS NOT NULL OR (f.id IS NOT NULL AND NOT f.editor_origin) THEN RETURN result||'{"formPublicationHeld":true}'; END IF;

 -- The Edge Function projects business fields from the print snapshot. For
 -- reprints it reads the actual immutable revision, not client-submitted data.
 payload:=(p->'issuedFormData')-'formPhotos'-'formSellerName'-'companyId';
 IF jsonb_typeof(payload) IS DISTINCT FROM 'object' OR payload->>'contractType' IS DISTINCT FROM doc.kind
 THEN RAISE invalid_parameter_value; END IF;
 IF doc.kind='external' THEN payload:=payload||'{"buyer":""}';
 ELSE payload:=payload||'{"externalBuyer":"","externalSeller":""}'; END IF;
 form_id:=coalesce(f.id,gen_random_uuid());
 args:=jsonb_build_object('company',p->>'company','branch',ticket.branch_name,'id',form_id,'data',payload);
 IF f.id IS NULL THEN
  PERFORM public.sales_forms(actor,'form_save',args||'{"version":0}');
  UPDATE contract_private.sales_forms SET contract_key=doc.client_key,editor_origin=true WHERE id=form_id RETURNING * INTO STRICT f;
 END IF;
 prior_setting:=current_setting('contract.printing_form',true);
 PERFORM set_config('contract.printing_form',f.id::text,true);
 PERFORM public.sales_forms(actor,'form_publish',args||jsonb_build_object('version',f.version));
 PERFORM set_config('contract.printing_form',coalesce(prior_setting,''),true);
 RETURN result||'{"formPublished":true,"formPublishedNow":true}';
END $$;
REVOKE ALL ON FUNCTION public.contract_archive(uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.contract_archive(uuid,text,jsonb) TO service_role;
