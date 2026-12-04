-- Keep JPEG bytes outside the form, contract snapshots, lists and notification payloads.
-- Image references and their bytes commit in the same version-checked form operation.
CREATE TABLE contract_private.form_photos (
 form_id uuid NOT NULL REFERENCES contract_private.sales_forms(id) ON DELETE CASCADE,
 id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('identity','vin')),
 jpeg bytea NOT NULL CHECK(octet_length(jpeg) BETWEEN 4 AND 450000 AND substring(jpeg FROM 1 FOR 3)=decode('ffd8ff','hex') AND substring(jpeg FROM octet_length(jpeg)-1)=decode('ffd9','hex')),
 PRIMARY KEY(form_id,id)
);
ALTER TABLE contract_private.form_photos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON contract_private.form_photos FROM PUBLIC,anon,authenticated,service_role;

ALTER FUNCTION public.sales_forms(uuid,text,jsonb) RENAME TO sales_before_photos;
ALTER FUNCTION public.sales_before_photos(uuid,text,jsonb) SET SCHEMA contract_private;
REVOKE ALL ON FUNCTION contract_private.sales_before_photos(uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.sales_forms(actor uuid,action text,p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE fid uuid; refs jsonb; old_refs jsonb; item jsonb; result jsonb; photo uuid; supplied text; bytes bytea;
BEGIN
 IF action NOT IN ('form_save','form_correct','form_publish') THEN
  RETURN contract_private.sales_before_photos(actor,action,p);
 END IF;
 fid:=(p->>'id')::uuid;
 SELECT data->'formPhotos' INTO old_refs FROM contract_private.sales_forms WHERE id=fid FOR UPDATE;
 refs:=coalesce(p#>'{data,formPhotos}',old_refs);
 IF refs IS NULL THEN RETURN contract_private.sales_before_photos(actor,action,p-'photoData'); END IF;
 IF jsonb_typeof(refs)<>'array' OR jsonb_array_length(refs)>24 OR
    jsonb_array_length(refs)<>(SELECT count(DISTINCT e->>'id') FROM jsonb_array_elements(refs) e)
 THEN RAISE invalid_parameter_value; END IF;
 result:=contract_private.sales_before_photos(actor,action,jsonb_set(p-'photoData','{data,formPhotos}',refs));
 FOR item IN SELECT value FROM jsonb_array_elements(refs) LOOP
  photo:=(item->>'id')::uuid;
  IF photo IS NULL OR item->>'kind' IS NULL OR item->>'kind' NOT IN ('identity','vin')
     OR item<>jsonb_build_object('id',photo,'kind',item->>'kind') THEN RAISE invalid_parameter_value; END IF;
  supplied:=p->'photoData'->>photo::text;
  IF supplied IS NOT NULL THEN
   IF length(supplied)>600000 THEN RAISE invalid_parameter_value; END IF;
   bytes:=decode(supplied,'base64');
   INSERT INTO contract_private.form_photos(form_id,id,kind,jpeg) VALUES(fid,photo,item->>'kind',bytes)
   ON CONFLICT(form_id,id) DO NOTHING;
  END IF;
  IF NOT EXISTS(SELECT FROM contract_private.form_photos i WHERE i.form_id=fid AND i.id=photo AND i.kind=item->>'kind'
     AND (supplied IS NULL OR i.jpeg=bytes)) THEN RAISE invalid_parameter_value; END IF;
 END LOOP;
 -- A never-published draft has no historical versions referring to its removed images.
 IF old_refs IS DISTINCT FROM refs AND EXISTS(SELECT FROM contract_private.sales_forms WHERE id=fid AND first_release IS NULL AND contract_key IS NULL) THEN
  DELETE FROM contract_private.form_photos i WHERE i.form_id=fid AND NOT EXISTS
    (SELECT FROM jsonb_array_elements(refs) e WHERE e->>'id'=i.id::text);
 END IF;
 RETURN result;
END $$;

CREATE FUNCTION public.form_photo(actor uuid,p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE f contract_private.sales_forms; refs jsonb; entry jsonb; actual jsonb; img uuid:=(p->>'photo')::uuid; encoded text;
BEGIN
 IF p?'record' THEN
  -- Use the contract register's branch and private-draft access checks. The authoritative
  -- source form is linked by the server, never selected by a field in the contract.
  actual:=public.workspace_documents(actor,jsonb_build_object('company',p->>'company','mode','entry','record',p->>'record'));
  entry:=actual#>'{rows,0}';
  SELECT s.* INTO f FROM contract_private.sales_forms s WHERE s.contract_key=p->>'record' OR
    s.id=(SELECT r.form_id FROM contract_private.repeat_contracts r WHERE r.client_key=p->>'record');
  IF entry IS NULL OR f.id IS NULL OR f.removed_at IS NOT NULL OR NOT contract_private.can_branch(f.company_id,f.branch_id,actor)
  THEN RAISE insufficient_privilege; END IF;
  refs:=f.data->'formPhotos';
 ELSE
  SELECT * INTO f FROM contract_private.sales_forms WHERE id=(p->>'id')::uuid;
  IF f.id IS NULL OR coalesce(contract_private.department(f.company_id,actor),'') NOT IN ('sales','management','contracts','finance')
  THEN RAISE insufficient_privilege; END IF;
  actual:=public.sales_forms(actor,'form_read',p);
  refs:=actual#>'{data,formPhotos}';
 END IF;
 IF img IS NULL THEN RETURN coalesce(refs,'[]'::jsonb); END IF;
 IF NOT EXISTS(SELECT FROM jsonb_array_elements(refs) e WHERE e->>'id'=img::text) THEN RAISE insufficient_privilege; END IF;
 SELECT replace(encode(i.jpeg,'base64'),chr(10),'') INTO STRICT encoded FROM contract_private.form_photos i WHERE i.form_id=f.id AND i.id=img;
 RETURN to_jsonb(encoded);
END $$;
REVOKE ALL ON FUNCTION public.sales_forms(uuid,text,jsonb),public.form_photo(uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.sales_forms(uuid,text,jsonb),public.form_photo(uuid,jsonb) TO service_role;
