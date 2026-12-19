-- The server assigns the Baghdad year at reservation time, independently of
-- editable document dates. Retain the year for drafts, corrections and retries.
-- 2026 is the original unpartitioned series (even if installed after rollover).
CREATE FUNCTION contract_private.numbering_year() RETURNS integer
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT extract(year FROM statement_timestamp() AT TIME ZONE 'Asia/Baghdad')::integer
$$;
REVOKE ALL ON FUNCTION contract_private.numbering_year() FROM PUBLIC,anon,authenticated,service_role;

ALTER TABLE contract_private.reservations ADD COLUMN number_year integer NOT NULL DEFAULT 2026;
ALTER TABLE contract_private.branch_serials ADD COLUMN number_year integer NOT NULL DEFAULT 2026;
UPDATE contract_private.reservations r SET number_year=c.number_year
 FROM app.contracts c WHERE c.client_key=r.client_key AND c.number_year IS NOT NULL AND c.number_year<>r.number_year;
ALTER TABLE contract_private.reservations
 ALTER COLUMN number_year SET DEFAULT contract_private.numbering_year(),
 DROP CONSTRAINT reservations_branch_name_offline_ordinal_key,
 ADD UNIQUE(branch_name,offline,number_year,ordinal);
ALTER TABLE contract_private.branch_serials
 ALTER COLUMN number_year SET DEFAULT contract_private.numbering_year(),
 DROP CONSTRAINT branch_serials_pkey,
 ADD PRIMARY KEY(branch_name,offline,number_year);
ALTER TABLE app.contracts DROP CONSTRAINT contracts_branch_id_display_number_key,
 ADD UNIQUE(branch_id,number_year,display_number);

-- Keep the ACL and authorization checks on the allocator and finalizer intact.
-- Only change the key used for the lock, lookup, write and immutable number.
DO $migration$
DECLARE src text; op record; allocator regprocedure:='contract_private.number_request(uuid,jsonb)'::regprocedure;
 finalize regprocedure:='contract_private.finalize_revision(uuid,uuid,bigint,uuid,text,text)'::regprocedure;
 move_proc regprocedure;
BEGIN
 SELECT p.oid::regprocedure INTO STRICT move_proc FROM pg_proc p
 WHERE p.pronamespace='contract_private'::regnamespace AND p.prosrc LIKE '%FROM contract_private.branch_serials WHERE branch_name=b.name AND NOT offline FOR UPDATE%';
 FOR op IN SELECT * FROM (VALUES
 (allocator,'DECLARE br app.branches;', 'DECLARE yr integer; br app.branches;'),
 (allocator,'INSERT INTO contract_private.branch_serials(branch_name,offline) VALUES(br.name,disconnected)',
 $patch$SELECT r.number_year INTO yr FROM contract_private.reservations r WHERE r.client_key=key;
 yr:=coalesce(yr,contract_private.numbering_year());
 INSERT INTO contract_private.branch_serials(branch_name,offline,number_year) VALUES(br.name,disconnected,yr)$patch$),
 (allocator,'s.offline=disconnected FOR UPDATE;', 's.offline=disconnected AND s.number_year=yr FOR UPDATE;'),
 (allocator,'r.offline=disconnected AND r.ordinal=n','r.offline=disconnected AND r.number_year=yr AND r.ordinal=n'),
 (allocator,'s.offline=disconnected;', 's.offline=disconnected AND s.number_year=yr;'),
 (allocator,'branch_name,ordinal,offline,label)', 'branch_name,ordinal,offline,label,number_year)'),
 (allocator,'br.name,n,disconnected,label)', 'br.name,n,disconnected,label,yr)'),
 (allocator,'WHERE contract_private.reservations.branch_id=EXCLUDED.branch_id AND NOT contract_private.reservations.issued;',
 'WHERE contract_private.reservations.branch_id=EXCLUDED.branch_id AND contract_private.reservations.number_year=EXCLUDED.number_year AND NOT contract_private.reservations.issued;'),
 (allocator,$old$jsonb_build_object('number',rr.label)$old$,$new$jsonb_build_object('number',rr.label,'numberYear',rr.number_year)$new$),
 (allocator,$old$jsonb_build_object('number',label)$old$,$new$jsonb_build_object('number',label,'numberYear',yr)$new$),
 (finalize,$old$yr:=extract(year FROM clock_timestamp() AT TIME ZONE 'Asia/Baghdad')::integer;
 SELECT ordinal,label INTO STRICT seq,code$old$, 'SELECT number_year,ordinal,label INTO STRICT yr,seq,code'),
 (move_proc,'WHERE branch_name=b.name AND NOT offline FOR UPDATE;',
 'WHERE branch_name=b.name AND NOT offline AND number_year=contract_private.numbering_year() FOR UPDATE;')
 ) AS changes(proc,old_text,new_text) LOOP
  src:=replace(pg_get_functiondef(op.proc),chr(13),'');
  IF cardinality(string_to_array(src,op.old_text))<>2 THEN RAISE EXCEPTION 'Unexpected annual number definition in %: %',op.proc,op.old_text; END IF;
  EXECUTE replace(src,op.old_text,op.new_text);
 END LOOP;
END $migration$;
