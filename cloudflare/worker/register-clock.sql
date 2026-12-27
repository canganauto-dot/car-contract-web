-- Apply once after runtime.sql and archive.sql. One row per installation.
-- Tokens are opaque and change in the same transaction as the underlying write.
-- Readers never scan the archive to find the most recent modification.
CREATE TABLE IF NOT EXISTS cf_register_clock(
 id INTEGER PRIMARY KEY CHECK(id=1),
 documents TEXT NOT NULL DEFAULT (hex(randomblob(12))),
 drafts TEXT NOT NULL DEFAULT (hex(randomblob(12))),
 forms TEXT NOT NULL DEFAULT (hex(randomblob(12))),
 form_drafts TEXT NOT NULL DEFAULT (hex(randomblob(12))),
 transfers TEXT NOT NULL DEFAULT (hex(randomblob(12))),
 banks TEXT NOT NULL DEFAULT (hex(randomblob(12))),
 agencies TEXT NOT NULL DEFAULT (hex(randomblob(12))),
 access TEXT NOT NULL DEFAULT (hex(randomblob(12)))
);
INSERT OR IGNORE INTO cf_register_clock(id) VALUES(1);

CREATE TRIGGER IF NOT EXISTS cf_list_contracts_i AFTER INSERT ON app__contracts
BEGIN UPDATE cf_register_clock SET documents=hex(randomblob(12)) WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS cf_list_contracts_u AFTER UPDATE ON app__contracts
BEGIN UPDATE cf_register_clock SET documents=hex(randomblob(12)) WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS cf_list_contracts_d AFTER DELETE ON app__contracts
BEGIN UPDATE cf_register_clock SET documents=hex(randomblob(12)) WHERE id=1; END;

CREATE TRIGGER IF NOT EXISTS cf_list_documents_i AFTER INSERT ON app__documents WHEN NEW.purpose='signed_pdf'
BEGIN UPDATE cf_register_clock SET documents=hex(randomblob(12)) WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS cf_list_documents_d AFTER DELETE ON app__documents WHEN OLD.purpose='signed_pdf'
BEGIN UPDATE cf_register_clock SET documents=hex(randomblob(12)) WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS cf_list_documents_u AFTER UPDATE ON app__documents WHEN NEW.purpose='signed_pdf' OR OLD.purpose='signed_pdf'
BEGIN UPDATE cf_register_clock SET documents=hex(randomblob(12)) WHERE id=1; END;

CREATE TRIGGER IF NOT EXISTS cf_list_workspace_records_i AFTER INSERT ON contract_private__workspace_records
BEGIN UPDATE cf_register_clock SET drafts=hex(randomblob(12)) WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS cf_list_workspace_records_u AFTER UPDATE ON contract_private__workspace_records
BEGIN UPDATE cf_register_clock SET drafts=hex(randomblob(12)) WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS cf_list_workspace_records_d AFTER DELETE ON contract_private__workspace_records
BEGIN UPDATE cf_register_clock SET drafts=hex(randomblob(12)) WHERE id=1; END;

-- Typing a private draft must not invalidate published sales, agencies or the desk.
CREATE TRIGGER IF NOT EXISTS cf_list_form_drafts_i AFTER INSERT ON contract_private__sales_forms WHEN NEW.published IS NULL
BEGIN UPDATE cf_register_clock SET form_drafts=hex(randomblob(12)) WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS cf_list_form_drafts_u AFTER UPDATE ON contract_private__sales_forms WHEN OLD.published IS NULL AND NEW.published IS NULL
BEGIN UPDATE cf_register_clock SET form_drafts=hex(randomblob(12)) WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS cf_list_form_drafts_d AFTER DELETE ON contract_private__sales_forms WHEN OLD.published IS NULL
BEGIN UPDATE cf_register_clock SET form_drafts=hex(randomblob(12)) WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS cf_list_sales_forms_i AFTER INSERT ON contract_private__sales_forms WHEN NEW.published IS NOT NULL
BEGIN UPDATE cf_register_clock SET forms=hex(randomblob(12)) WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS cf_list_sales_forms_u AFTER UPDATE ON contract_private__sales_forms WHEN OLD.published IS NOT NULL OR NEW.published IS NOT NULL
BEGIN UPDATE cf_register_clock SET forms=hex(randomblob(12)) WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS cf_list_sales_forms_d AFTER DELETE ON contract_private__sales_forms WHEN OLD.published IS NOT NULL
BEGIN UPDATE cf_register_clock SET forms=hex(randomblob(12)) WHERE id=1; END;

CREATE TRIGGER IF NOT EXISTS cf_list_ownership_qr_i AFTER INSERT ON public__ownership_qr
BEGIN UPDATE cf_register_clock SET transfers=hex(randomblob(12)) WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS cf_list_ownership_qr_u AFTER UPDATE ON public__ownership_qr
BEGIN UPDATE cf_register_clock SET transfers=hex(randomblob(12)) WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS cf_list_ownership_qr_d AFTER DELETE ON public__ownership_qr
BEGIN UPDATE cf_register_clock SET transfers=hex(randomblob(12)) WHERE id=1; END;

CREATE TRIGGER IF NOT EXISTS cf_list_transfer_scans_i AFTER INSERT ON contract_private__transfer_scans
BEGIN UPDATE cf_register_clock SET transfers=hex(randomblob(12)) WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS cf_list_transfer_scans_d AFTER DELETE ON contract_private__transfer_scans
BEGIN UPDATE cf_register_clock SET transfers=hex(randomblob(12)) WHERE id=1; END;

CREATE TRIGGER IF NOT EXISTS cf_list_audit_events_i AFTER INSERT ON app__audit_events WHEN NEW.action='qr_read' AND NEW.entity_type='document_qr'
BEGIN UPDATE cf_register_clock SET transfers=hex(randomblob(12)) WHERE id=1; END;

CREATE TRIGGER IF NOT EXISTS cf_list_bank_updates_i AFTER INSERT ON cf_bank_updates
BEGIN UPDATE cf_register_clock SET banks=hex(randomblob(12)) WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS cf_list_bank_updates_d AFTER DELETE ON cf_bank_updates
BEGIN UPDATE cf_register_clock SET banks=hex(randomblob(12)) WHERE id=1; END;

CREATE TRIGGER IF NOT EXISTS cf_list_agency_items_i AFTER INSERT ON contract_private__agency_items
BEGIN UPDATE cf_register_clock SET agencies=hex(randomblob(12)) WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS cf_list_agency_items_u AFTER UPDATE ON contract_private__agency_items
BEGIN UPDATE cf_register_clock SET agencies=hex(randomblob(12)) WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS cf_list_agency_items_d AFTER DELETE ON contract_private__agency_items
BEGIN UPDATE cf_register_clock SET agencies=hex(randomblob(12)) WHERE id=1; END;

CREATE TRIGGER IF NOT EXISTS cf_list_agency_batches_i AFTER INSERT ON contract_private__agency_batches
BEGIN UPDATE cf_register_clock SET agencies=hex(randomblob(12)) WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS cf_list_agency_batches_u AFTER UPDATE ON contract_private__agency_batches
BEGIN UPDATE cf_register_clock SET agencies=hex(randomblob(12)) WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS cf_list_agency_batches_d AFTER DELETE ON contract_private__agency_batches
BEGIN UPDATE cf_register_clock SET agencies=hex(randomblob(12)) WHERE id=1; END;

CREATE TRIGGER IF NOT EXISTS cf_list_agency_preferences_i AFTER INSERT ON contract_private__agency_preferences
BEGIN UPDATE cf_register_clock SET agencies=hex(randomblob(12)) WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS cf_list_agency_preferences_u AFTER UPDATE ON contract_private__agency_preferences
BEGIN UPDATE cf_register_clock SET agencies=hex(randomblob(12)) WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS cf_list_agency_preferences_d AFTER DELETE ON contract_private__agency_preferences
BEGIN UPDATE cf_register_clock SET agencies=hex(randomblob(12)) WHERE id=1; END;

CREATE TRIGGER IF NOT EXISTS cf_list_branches_i AFTER INSERT ON app__branches
BEGIN UPDATE cf_register_clock SET access=hex(randomblob(12)) WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS cf_list_branches_u AFTER UPDATE ON app__branches
BEGIN UPDATE cf_register_clock SET access=hex(randomblob(12)) WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS cf_list_branches_d AFTER DELETE ON app__branches
BEGIN UPDATE cf_register_clock SET access=hex(randomblob(12)) WHERE id=1; END;

CREATE TRIGGER IF NOT EXISTS cf_list_employees_u AFTER UPDATE ON app__employees WHEN OLD.display_name IS NOT NEW.display_name OR OLD.active<>NEW.active
BEGIN UPDATE cf_register_clock SET access=hex(randomblob(12)) WHERE id=1; END;

CREATE TRIGGER IF NOT EXISTS cf_list_company_memberships_i AFTER INSERT ON app__company_memberships
BEGIN UPDATE cf_register_clock SET access=hex(randomblob(12)) WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS cf_list_company_memberships_u AFTER UPDATE ON app__company_memberships
BEGIN UPDATE cf_register_clock SET access=hex(randomblob(12)) WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS cf_list_company_memberships_d AFTER DELETE ON app__company_memberships
BEGIN UPDATE cf_register_clock SET access=hex(randomblob(12)) WHERE id=1; END;

CREATE TRIGGER IF NOT EXISTS cf_list_branch_memberships_i AFTER INSERT ON app__branch_memberships
BEGIN UPDATE cf_register_clock SET access=hex(randomblob(12)) WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS cf_list_branch_memberships_u AFTER UPDATE ON app__branch_memberships
BEGIN UPDATE cf_register_clock SET access=hex(randomblob(12)) WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS cf_list_branch_memberships_d AFTER DELETE ON app__branch_memberships
BEGIN UPDATE cf_register_clock SET access=hex(randomblob(12)) WHERE id=1; END;

CREATE TRIGGER IF NOT EXISTS cf_list_branch_document_defaults_i AFTER INSERT ON contract_private__branch_document_defaults
BEGIN UPDATE cf_register_clock SET access=hex(randomblob(12)) WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS cf_list_branch_document_defaults_u AFTER UPDATE ON contract_private__branch_document_defaults
BEGIN UPDATE cf_register_clock SET access=hex(randomblob(12)) WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS cf_list_branch_document_defaults_d AFTER DELETE ON contract_private__branch_document_defaults
BEGIN UPDATE cf_register_clock SET access=hex(randomblob(12)) WHERE id=1; END;

CREATE TRIGGER IF NOT EXISTS cf_list_staff_document_overrides_i AFTER INSERT ON contract_private__staff_document_overrides
BEGIN UPDATE cf_register_clock SET access=hex(randomblob(12)) WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS cf_list_staff_document_overrides_u AFTER UPDATE ON contract_private__staff_document_overrides
BEGIN UPDATE cf_register_clock SET access=hex(randomblob(12)) WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS cf_list_staff_document_overrides_d AFTER DELETE ON contract_private__staff_document_overrides
BEGIN UPDATE cf_register_clock SET access=hex(randomblob(12)) WHERE id=1; END;

CREATE TRIGGER IF NOT EXISTS cf_list_employee_writing_branches_i AFTER INSERT ON contract_private__employee_writing_branches
BEGIN UPDATE cf_register_clock SET access=hex(randomblob(12)) WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS cf_list_employee_writing_branches_u AFTER UPDATE ON contract_private__employee_writing_branches
BEGIN UPDATE cf_register_clock SET access=hex(randomblob(12)) WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS cf_list_employee_writing_branches_d AFTER DELETE ON contract_private__employee_writing_branches
BEGIN UPDATE cf_register_clock SET access=hex(randomblob(12)) WHERE id=1; END;

CREATE TRIGGER IF NOT EXISTS cf_list_employee_document_access_i AFTER INSERT ON cf_employee_document_access
BEGIN UPDATE cf_register_clock SET access=hex(randomblob(12)) WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS cf_list_employee_document_access_u AFTER UPDATE ON cf_employee_document_access
BEGIN UPDATE cf_register_clock SET access=hex(randomblob(12)) WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS cf_list_employee_document_access_d AFTER DELETE ON cf_employee_document_access
BEGIN UPDATE cf_register_clock SET access=hex(randomblob(12)) WHERE id=1; END;
