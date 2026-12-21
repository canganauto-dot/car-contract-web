-- Index the routing fields whenever a large revision is packed.
-- Only missing for inline JSON. Missing metadata must never expose an old QR.
CREATE TABLE IF NOT EXISTS cf_large_revision_keys(
 revision_id TEXT PRIMARY KEY REFERENCES app__revisions(id) ON DELETE CASCADE,
 book TEXT, verification_codes TEXT NOT NULL CHECK(json_valid(verification_codes))
);
CREATE INDEX IF NOT EXISTS cf_qr_read_recent ON app__audit_events(entity_id,company_id,branch_id,id DESC)
 WHERE action='qr_read' AND entity_type='document_qr';
CREATE INDEX IF NOT EXISTS cf_qr_read_attempt ON app__audit_events(entity_id,actor_id,request_id)
 WHERE action='qr_read' AND entity_type='document_qr';
CREATE INDEX IF NOT EXISTS cf_transfer_document ON app__documents(revision_id,purpose,version DESC);
CREATE INDEX IF NOT EXISTS cf_transfer_scan ON contract_private__transfer_scans(unit_id,revision_id,version_id DESC);
CREATE INDEX IF NOT EXISTS cf_transfer_qr ON public__ownership_qr(company,branch_id,record_key,issued_at DESC);

CREATE VIEW IF NOT EXISTS cf_current_prints AS
 SELECT c.client_key AS record, c.company_id, c.branch_id, c.kind, c.archive_removed_at,
        co.code AS company, b.name AS branch, r.id AS revision_id, r.finalized_at AS issued_at,
        CASE WHEN typeof(r.custom_fields)='blob' THEN k.book
             ELSE CAST(json_extract(r.custom_fields,'$.standaloneBook') AS TEXT) END AS book,
        CASE WHEN typeof(r.custom_fields)='blob' THEN k.verification_codes
             ELSE json_extract(r.custom_fields,'$.verificationCodes') END AS codes
 FROM app__contracts c JOIN app__revisions r ON r.id=c.current_revision_id AND r.contract_id=c.id
   AND r.company_id=c.company_id AND r.branch_id=c.branch_id AND r.state='finalized'
 JOIN app__companies co ON co.id=c.company_id AND co.active=1
 JOIN app__branches b ON b.company_id=c.company_id AND b.id=c.branch_id
 LEFT JOIN cf_large_revision_keys k ON k.revision_id=r.id
 WHERE typeof(r.custom_fields)!='blob' OR k.revision_id IS NOT NULL;

CREATE VIEW IF NOT EXISTS cf_transfer_units AS
 SELECT t.entry_id AS unit_id,c.company_id,c.branch_id,c.company,c.branch,c.record,c.revision_id,
    c.issued_at,t.page_id,t.title,c.codes, main.entry_id IS NOT NULL AS standalone,
    CASE WHEN main.entry_id IS NULL THEN json_array(t.page_id)
         ELSE (SELECT json_group_array(page_id) FROM (
                SELECT part.page_id, part.page_id=t.page_id AS primary_page FROM contract_private__transfer_prints part
                WHERE part.revision_id=c.revision_id
                ORDER BY primary_page DESC,part.page_id))
    END AS page_ids
 FROM cf_current_prints c
 JOIN contract_private__transfer_prints t ON t.revision_id=c.revision_id
 LEFT JOIN contract_private__transfer_prints main ON main.revision_id=c.revision_id
     AND c.kind='letter' AND CAST(main.page_id AS TEXT)=c.book
 WHERE c.archive_removed_at IS NULL AND (main.entry_id IS NULL OR main.entry_id=t.entry_id);

CREATE VIEW IF NOT EXISTS cf_transfer_register AS
 WITH keys AS (
   SELECT q.id,q.branch_id,q.company,q.record_key,q.sheet_key,q.issued_at,q.archive_removed_at,q.ownership_letter,
     CASE WHEN instr(q.sheet_key,'/')>0 THEN substr(q.sheet_key,instr(q.sheet_key,'/')+1) END AS tail
   FROM public__ownership_qr q
 ), codes AS (
    SELECT *,substr(tail,1,instr(tail||'/','/')-1) AS sheet FROM keys
    WHERE ownership_letter=1 OR (tail IN ('0','12001') AND
      (sheet_key GLOB 'book:?*/*' OR sheet_key GLOB 'contract:?*/*'))
 ), pages AS (
   -- Contract attachments keep their printed IDs in the issued form index.
   -- Inline and packed letters already supply them through cf_current_prints.
   SELECT u.unit_id,u.company,u.branch_id,u.record,pg.key AS position,pg.value AS page,
     coalesce(nullif(json_extract(u.codes,'$."'||pg.value||'".id'),''),
              nullif(json_extract(ix.fields,'$.verificationCodes."'||pg.value||'".id'),'')) AS printed
   FROM cf_transfer_units u JOIN json_each(u.page_ids) pg
   LEFT JOIN cf_revision_index ix ON ix.revision_id=u.revision_id
 ), candidates AS (
   SELECT p.unit_id,q.id,q.archive_removed_at, row_number() OVER(PARTITION BY p.unit_id ORDER BY
     (p.printed IS NOT NULL) DESC,p.position,q.issued_at DESC,q.id) AS priority
   FROM pages p JOIN codes q ON q.company=p.company AND q.branch_id=p.branch_id AND q.record_key=p.record
    AND (q.sheet=CAST(p.page AS TEXT) OR (q.sheet_key IS NULL AND p.page=0))
   -- The original Cloudflare issuer omitted the flag for built-in transfers.
   -- Never infer an unflagged code from a record or a timestamp alone.
   WHERE q.id=p.printed OR (p.printed IS NULL AND q.ownership_letter=1)
 ), units AS (
   SELECT u.unit_id,coalesce(q.id,u.unit_id) AS id,u.company_id,u.branch_id,u.company,u.branch,
    u.record,u.revision_id,u.page_id,u.page_ids,u.standalone,u.title,u.issued_at,q.id IS NULL AS paper_only
   FROM cf_transfer_units u LEFT JOIN candidates q ON q.unit_id=u.unit_id AND q.priority=1
   WHERE q.archive_removed_at IS NULL
   UNION ALL
   SELECT q.id,q.id,c.id,b.id,q.company,b.name,q.record_key,NULL,q.page,json_array(q.page),0,NULL,q.issued_at,0
   FROM (SELECT codes.*, CASE WHEN length(sheet) BETWEEN 1 AND 9 AND sheet NOT GLOB '*[^0-9]*'
        THEN CAST(sheet AS INTEGER) ELSE 0 END AS page FROM codes) q
   JOIN app__companies c ON c.code=q.company AND c.active=1
   JOIN app__branches b ON b.id=q.branch_id AND b.company_id=c.id
   WHERE q.ownership_letter=1 AND q.archive_removed_at IS NULL AND NOT EXISTS (
    SELECT 1 FROM app__contracts ct LEFT JOIN cf_current_prints p ON p.revision_id=ct.current_revision_id
    WHERE ct.client_key=q.record_key AND ct.company_id=c.id AND ct.branch_id=b.id
      AND (ct.archive_removed_at IS NOT NULL OR (ct.current_revision_id IS NOT NULL AND p.revision_id IS NULL) OR
       EXISTS (SELECT 1 FROM contract_private__transfer_prints t WHERE t.revision_id=ct.current_revision_id
           AND (t.page_id=q.page OR (ct.kind='letter' AND CAST(t.page_id AS TEXT)=p.book)))))
 )
 SELECT u.*,o.sheet_key,o.approved,o.revision,o.fingerprint
 FROM units u LEFT JOIN public__ownership_qr o ON o.id=u.id AND u.paper_only=0
 WHERE NOT EXISTS (SELECT 1 FROM contract_private__removed_transfer_units h WHERE h.unit_id=u.unit_id);

CREATE VIEW IF NOT EXISTS cf_transfer_files AS
 SELECT t.*,
   (SELECT s.version_id FROM contract_private__transfer_scans s
    WHERE s.company_id=t.company_id AND s.branch_id=t.branch_id AND (
      (s.unit_id=t.unit_id AND s.revision_id IS t.revision_id)
       OR (s.revision_id IS NULL AND s.unit_id=t.id AND (t.revision_id IS NULL OR
         coalesce(t.fingerprint,'') NOT LIKE 'amended:%')))
    ORDER BY s.version_id DESC LIMIT 1) AS scan_id,
   (SELECT d.id FROM app__documents d
    WHERE t.standalone=1 AND d.purpose='signed_pdf' AND d.company_id=t.company_id AND d.branch_id=t.branch_id
    AND d.revision_id=CASE WHEN EXISTS(SELECT 1 FROM app__documents x WHERE x.revision_id=t.revision_id
       AND x.purpose='signed_pdf') THEN t.revision_id ELSE coalesce(
       (SELECT source_id FROM contract_private__restored_revisions WHERE revision_id=t.revision_id),t.revision_id) END
    ORDER BY d.version DESC LIMIT 1) AS document_id
 FROM cf_transfer_register t;
-- Only for lists. Originals and print configuration still come from the immutable revision.
CREATE TABLE IF NOT EXISTS cf_revision_index(
 revision_id TEXT PRIMARY KEY REFERENCES app__revisions(id) ON DELETE CASCADE,
 fields TEXT NOT NULL CHECK(json_valid(fields)), organizer TEXT
);
CREATE INDEX IF NOT EXISTS cf_form_link ON contract_private__sales_forms(contract_key);
CREATE INDEX IF NOT EXISTS cf_transfer_reference ON public__ownership_qr(record_key,branch_id,archive_removed_at);
CREATE INDEX IF NOT EXISTS cf_branch_issues ON app__contracts(branch_id,current_revision_id) WHERE archive_removed_at IS NULL;
