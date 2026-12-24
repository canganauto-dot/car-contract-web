-- Install before enabling register snapshots. Only these metadata rows are written.
-- Random tokens avoid counter reuse after restores. The final row enables reads
-- only once all write paths have their triggers. Safe to apply again.
CREATE TABLE IF NOT EXISTS cf_register_versions (
  section TEXT PRIMARY KEY, token TEXT NOT NULL
) WITHOUT ROWID;
INSERT OR IGNORE INTO cf_register_versions(section,token) VALUES
  ('access',lower(hex(randomblob(16)))),
  ('contracts',lower(hex(randomblob(16)))),
  ('banks',lower(hex(randomblob(16)))),
  ('letters',lower(hex(randomblob(16)))),
  ('forms',lower(hex(randomblob(16)))),
  ('drafts',lower(hex(randomblob(16)))),
  ('agencies',lower(hex(randomblob(16)))),
  ('scans',lower(hex(randomblob(16)))),
  ('ownership',lower(hex(randomblob(16))));

-- Shared brands and cross-branch permissions can affect any register.
CREATE TRIGGER IF NOT EXISTS bk_register_app__companies_I AFTER INSERT ON app__companies
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('access');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_app__companies_U AFTER UPDATE ON app__companies
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('access');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_app__companies_D AFTER DELETE ON app__companies
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('access');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_app__branches_I AFTER INSERT ON app__branches
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('access');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_app__branches_U AFTER UPDATE ON app__branches
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('access');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_app__branches_D AFTER DELETE ON app__branches
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('access');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_app__company_memberships_I AFTER INSERT ON app__company_memberships
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('access');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_app__company_memberships_U AFTER UPDATE ON app__company_memberships
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('access');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_app__company_memberships_D AFTER DELETE ON app__company_memberships
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('access');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_app__branch_memberships_I AFTER INSERT ON app__branch_memberships
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('access');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_app__branch_memberships_U AFTER UPDATE ON app__branch_memberships
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('access');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_app__branch_memberships_D AFTER DELETE ON app__branch_memberships
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('access');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_app__employees_I AFTER INSERT ON app__employees
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('access');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_app__employees_U AFTER UPDATE ON app__employees
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('access');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_app__employees_D AFTER DELETE ON app__employees
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('access');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__branch_document_defaults_I AFTER INSERT ON contract_private__branch_document_defaults
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('access');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__branch_document_defaults_U AFTER UPDATE ON contract_private__branch_document_defaults
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('access');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__branch_document_defaults_D AFTER DELETE ON contract_private__branch_document_defaults
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('access');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__employee_writing_branches_I AFTER INSERT ON contract_private__employee_writing_branches
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('access');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__employee_writing_branches_U AFTER UPDATE ON contract_private__employee_writing_branches
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('access');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__employee_writing_branches_D AFTER DELETE ON contract_private__employee_writing_branches
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('access');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__staff_document_overrides_I AFTER INSERT ON contract_private__staff_document_overrides
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('access');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__staff_document_overrides_U AFTER UPDATE ON contract_private__staff_document_overrides
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('access');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__staff_document_overrides_D AFTER DELETE ON contract_private__staff_document_overrides
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('access');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__handles_I AFTER INSERT ON contract_private__handles
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('access');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__handles_U AFTER UPDATE ON contract_private__handles
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('access');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__handles_D AFTER DELETE ON contract_private__handles
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('access');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__transfer_permissions_I AFTER INSERT ON contract_private__transfer_permissions
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('access');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__transfer_permissions_U AFTER UPDATE ON contract_private__transfer_permissions
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('access');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__transfer_permissions_D AFTER DELETE ON contract_private__transfer_permissions
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('access');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__form_branch_defaults_I AFTER INSERT ON contract_private__form_branch_defaults
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('access');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__form_branch_defaults_U AFTER UPDATE ON contract_private__form_branch_defaults
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('access');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__form_branch_defaults_D AFTER DELETE ON contract_private__form_branch_defaults
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('access');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__branch_agent_mandates_I AFTER INSERT ON contract_private__branch_agent_mandates
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('access');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__branch_agent_mandates_U AFTER UPDATE ON contract_private__branch_agent_mandates
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('access');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__branch_agent_mandates_D AFTER DELETE ON contract_private__branch_agent_mandates
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('access');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__province_agents_I AFTER INSERT ON contract_private__province_agents
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('access');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__province_agents_U AFTER UPDATE ON contract_private__province_agents
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('access');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__province_agents_D AFTER DELETE ON contract_private__province_agents
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('access');
END;

-- Each document updates its own collection, including both sides of a move.
CREATE TRIGGER IF NOT EXISTS bk_register_app__contracts_I AFTER INSERT ON app__contracts
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN (CASE WHEN NEW.kind<>'letter' THEN 'contracts' WHEN NEW.letter_key='184106' THEN 'banks' ELSE 'letters' END,'drafts','ownership','forms');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_app__contracts_U AFTER UPDATE ON app__contracts
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN (CASE WHEN OLD.kind<>'letter' THEN 'contracts' WHEN OLD.letter_key='184106' THEN 'banks' ELSE 'letters' END,'drafts','ownership','forms') OR section IN (CASE WHEN NEW.kind<>'letter' THEN 'contracts' WHEN NEW.letter_key='184106' THEN 'banks' ELSE 'letters' END,'drafts','ownership','forms');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_app__contracts_D AFTER DELETE ON app__contracts
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN (CASE WHEN OLD.kind<>'letter' THEN 'contracts' WHEN OLD.letter_key='184106' THEN 'banks' ELSE 'letters' END,'drafts','ownership','forms');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_app__revisions_I AFTER INSERT ON app__revisions
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN (SELECT CASE WHEN c.kind<>'letter' THEN 'contracts' WHEN c.letter_key='184106' THEN 'banks' ELSE 'letters' END FROM app__contracts c WHERE c.id=NEW.contract_id) OR section IN ('ownership','agencies');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_app__revisions_U AFTER UPDATE ON app__revisions
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN (SELECT CASE WHEN c.kind<>'letter' THEN 'contracts' WHEN c.letter_key='184106' THEN 'banks' ELSE 'letters' END FROM app__contracts c WHERE c.id=OLD.contract_id) OR section IN ('ownership','agencies') OR section IN (SELECT CASE WHEN c.kind<>'letter' THEN 'contracts' WHEN c.letter_key='184106' THEN 'banks' ELSE 'letters' END FROM app__contracts c WHERE c.id=NEW.contract_id) OR section IN ('ownership','agencies');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_app__revisions_D AFTER DELETE ON app__revisions
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN (SELECT CASE WHEN c.kind<>'letter' THEN 'contracts' WHEN c.letter_key='184106' THEN 'banks' ELSE 'letters' END FROM app__contracts c WHERE c.id=OLD.contract_id) OR section IN ('ownership','agencies');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_app__documents_I AFTER INSERT ON app__documents
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN (SELECT CASE WHEN c.kind<>'letter' THEN 'contracts' WHEN c.letter_key='184106' THEN 'banks' ELSE 'letters' END FROM app__revisions r JOIN app__contracts c ON c.id=r.contract_id WHERE r.id=NEW.revision_id) OR section='ownership';
END;
CREATE TRIGGER IF NOT EXISTS bk_register_app__documents_U AFTER UPDATE ON app__documents
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN (SELECT CASE WHEN c.kind<>'letter' THEN 'contracts' WHEN c.letter_key='184106' THEN 'banks' ELSE 'letters' END FROM app__revisions r JOIN app__contracts c ON c.id=r.contract_id WHERE r.id=OLD.revision_id) OR section='ownership' OR section IN (SELECT CASE WHEN c.kind<>'letter' THEN 'contracts' WHEN c.letter_key='184106' THEN 'banks' ELSE 'letters' END FROM app__revisions r JOIN app__contracts c ON c.id=r.contract_id WHERE r.id=NEW.revision_id) OR section='ownership';
END;
CREATE TRIGGER IF NOT EXISTS bk_register_app__documents_D AFTER DELETE ON app__documents
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN (SELECT CASE WHEN c.kind<>'letter' THEN 'contracts' WHEN c.letter_key='184106' THEN 'banks' ELSE 'letters' END FROM app__revisions r JOIN app__contracts c ON c.id=r.contract_id WHERE r.id=OLD.revision_id) OR section='ownership';
END;
CREATE TRIGGER IF NOT EXISTS bk_register_cf_revision_index_I AFTER INSERT ON cf_revision_index
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN (SELECT CASE WHEN c.kind<>'letter' THEN 'contracts' WHEN c.letter_key='184106' THEN 'banks' ELSE 'letters' END FROM app__revisions r JOIN app__contracts c ON c.id=r.contract_id WHERE r.id=NEW.revision_id) OR section='ownership';
END;
CREATE TRIGGER IF NOT EXISTS bk_register_cf_revision_index_U AFTER UPDATE ON cf_revision_index
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN (SELECT CASE WHEN c.kind<>'letter' THEN 'contracts' WHEN c.letter_key='184106' THEN 'banks' ELSE 'letters' END FROM app__revisions r JOIN app__contracts c ON c.id=r.contract_id WHERE r.id=OLD.revision_id) OR section='ownership' OR section IN (SELECT CASE WHEN c.kind<>'letter' THEN 'contracts' WHEN c.letter_key='184106' THEN 'banks' ELSE 'letters' END FROM app__revisions r JOIN app__contracts c ON c.id=r.contract_id WHERE r.id=NEW.revision_id) OR section='ownership';
END;
CREATE TRIGGER IF NOT EXISTS bk_register_cf_revision_index_D AFTER DELETE ON cf_revision_index
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN (SELECT CASE WHEN c.kind<>'letter' THEN 'contracts' WHEN c.letter_key='184106' THEN 'banks' ELSE 'letters' END FROM app__revisions r JOIN app__contracts c ON c.id=r.contract_id WHERE r.id=OLD.revision_id) OR section='ownership';
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__restored_revisions_I AFTER INSERT ON contract_private__restored_revisions
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN (SELECT CASE WHEN c.kind<>'letter' THEN 'contracts' WHEN c.letter_key='184106' THEN 'banks' ELSE 'letters' END FROM app__revisions r JOIN app__contracts c ON c.id=r.contract_id WHERE r.id=NEW.revision_id) OR section='ownership';
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__restored_revisions_U AFTER UPDATE ON contract_private__restored_revisions
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN (SELECT CASE WHEN c.kind<>'letter' THEN 'contracts' WHEN c.letter_key='184106' THEN 'banks' ELSE 'letters' END FROM app__revisions r JOIN app__contracts c ON c.id=r.contract_id WHERE r.id=OLD.revision_id) OR section='ownership' OR section IN (SELECT CASE WHEN c.kind<>'letter' THEN 'contracts' WHEN c.letter_key='184106' THEN 'banks' ELSE 'letters' END FROM app__revisions r JOIN app__contracts c ON c.id=r.contract_id WHERE r.id=NEW.revision_id) OR section='ownership';
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__restored_revisions_D AFTER DELETE ON contract_private__restored_revisions
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN (SELECT CASE WHEN c.kind<>'letter' THEN 'contracts' WHEN c.letter_key='184106' THEN 'banks' ELSE 'letters' END FROM app__revisions r JOIN app__contracts c ON c.id=r.contract_id WHERE r.id=OLD.revision_id) OR section='ownership';
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__workspace_records_I AFTER INSERT ON contract_private__workspace_records WHEN NEW.draft IS NOT NULL
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('drafts');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__workspace_records_U AFTER UPDATE ON contract_private__workspace_records WHEN OLD.draft IS NOT NULL OR NEW.draft IS NOT NULL
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('drafts');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__workspace_records_D AFTER DELETE ON contract_private__workspace_records WHEN OLD.draft IS NOT NULL
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('drafts');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__reservations_I AFTER INSERT ON contract_private__reservations
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section='drafts'
    OR (section IN ('contracts','letters','banks','ownership') AND (EXISTS(SELECT 1 FROM app__contracts c WHERE c.client_key=NEW.client_key)));
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__reservations_U AFTER UPDATE ON contract_private__reservations
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section='drafts'
    OR (section IN ('contracts','letters','banks','ownership') AND (EXISTS(SELECT 1 FROM app__contracts c WHERE c.client_key=OLD.client_key) OR EXISTS(SELECT 1 FROM app__contracts c WHERE c.client_key=NEW.client_key)));
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__reservations_D AFTER DELETE ON contract_private__reservations
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section='drafts'
    OR (section IN ('contracts','letters','banks','ownership') AND (EXISTS(SELECT 1 FROM app__contracts c WHERE c.client_key=OLD.client_key)));
END;
CREATE TRIGGER IF NOT EXISTS bk_register_cf_bank_updates_I AFTER INSERT ON cf_bank_updates
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('banks');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_cf_bank_updates_U AFTER UPDATE ON cf_bank_updates
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('banks');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_cf_bank_updates_D AFTER DELETE ON cf_bank_updates
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('banks');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__sales_forms_I AFTER INSERT ON contract_private__sales_forms
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('forms','drafts','agencies') OR (NEW.contract_key IS NOT NULL AND section IN ('contracts','ownership','letters','banks'));
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__sales_forms_U AFTER UPDATE ON contract_private__sales_forms
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('forms','drafts','agencies') OR (OLD.contract_key IS NOT NULL AND section IN ('contracts','ownership','letters','banks')) OR section IN ('forms','drafts','agencies') OR (NEW.contract_key IS NOT NULL AND section IN ('contracts','ownership','letters','banks'));
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__sales_forms_D AFTER DELETE ON contract_private__sales_forms
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('forms','drafts','agencies') OR (OLD.contract_key IS NOT NULL AND section IN ('contracts','ownership','letters','banks'));
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__issued_forms_I AFTER INSERT ON contract_private__issued_forms
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('contracts','ownership','forms','drafts');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__issued_forms_U AFTER UPDATE ON contract_private__issued_forms
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('contracts','ownership','forms','drafts');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__issued_forms_D AFTER DELETE ON contract_private__issued_forms
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('contracts','ownership','forms','drafts');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__form_sources_I AFTER INSERT ON contract_private__form_sources
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('contracts','ownership','forms','drafts');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__form_sources_U AFTER UPDATE ON contract_private__form_sources
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('contracts','ownership','forms','drafts');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__form_sources_D AFTER DELETE ON contract_private__form_sources
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('contracts','ownership','forms','drafts');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__repeat_contracts_I AFTER INSERT ON contract_private__repeat_contracts
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('contracts','ownership','forms','drafts');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__repeat_contracts_U AFTER UPDATE ON contract_private__repeat_contracts
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('contracts','ownership','forms','drafts');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__repeat_contracts_D AFTER DELETE ON contract_private__repeat_contracts
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('contracts','ownership','forms','drafts');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__agency_items_I AFTER INSERT ON contract_private__agency_items
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('agencies');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__agency_items_U AFTER UPDATE ON contract_private__agency_items
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('agencies');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__agency_items_D AFTER DELETE ON contract_private__agency_items
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('agencies');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__agency_batches_I AFTER INSERT ON contract_private__agency_batches
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('agencies');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__agency_batches_U AFTER UPDATE ON contract_private__agency_batches
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('agencies');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__agency_batches_D AFTER DELETE ON contract_private__agency_batches
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('agencies');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__agency_preferences_I AFTER INSERT ON contract_private__agency_preferences
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('agencies');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__agency_preferences_U AFTER UPDATE ON contract_private__agency_preferences
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('agencies');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__agency_preferences_D AFTER DELETE ON contract_private__agency_preferences
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('agencies');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_public__ownership_qr_I AFTER INSERT ON public__ownership_qr
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('ownership','scans');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_public__ownership_qr_U AFTER UPDATE ON public__ownership_qr
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('ownership','scans');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_public__ownership_qr_D AFTER DELETE ON public__ownership_qr
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('ownership','scans');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__transfer_qr_changes_I AFTER INSERT ON contract_private__transfer_qr_changes
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('ownership');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__transfer_qr_changes_U AFTER UPDATE ON contract_private__transfer_qr_changes
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('ownership');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__transfer_qr_changes_D AFTER DELETE ON contract_private__transfer_qr_changes
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('ownership');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__transfer_scans_I AFTER INSERT ON contract_private__transfer_scans
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('ownership');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__transfer_scans_U AFTER UPDATE ON contract_private__transfer_scans
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('ownership');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__transfer_scans_D AFTER DELETE ON contract_private__transfer_scans
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('ownership');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__removed_transfer_units_I AFTER INSERT ON contract_private__removed_transfer_units
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('ownership');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__removed_transfer_units_U AFTER UPDATE ON contract_private__removed_transfer_units
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('ownership');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__removed_transfer_units_D AFTER DELETE ON contract_private__removed_transfer_units
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('ownership');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__transfer_prints_I AFTER INSERT ON contract_private__transfer_prints
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('ownership','letters','contracts');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__transfer_prints_U AFTER UPDATE ON contract_private__transfer_prints
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('ownership','letters','contracts');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__transfer_prints_D AFTER DELETE ON contract_private__transfer_prints
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('ownership','letters','contracts');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_app__audit_events_I AFTER INSERT ON app__audit_events WHEN NEW.action='qr_read' AND NEW.entity_type='document_qr'
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('ownership','scans');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_app__audit_events_U AFTER UPDATE ON app__audit_events WHEN OLD.action='qr_read' AND OLD.entity_type='document_qr' OR NEW.action='qr_read' AND NEW.entity_type='document_qr'
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('ownership','scans');
END;
CREATE TRIGGER IF NOT EXISTS bk_register_app__audit_events_D AFTER DELETE ON app__audit_events WHEN OLD.action='qr_read' AND OLD.entity_type='document_qr'
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section IN ('ownership','scans');
END;

CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__ownership_letter_content_I AFTER INSERT ON contract_private__ownership_letter_content
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section='ownership';
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__ownership_letter_content_U AFTER UPDATE ON contract_private__ownership_letter_content
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section='ownership';
END;
CREATE TRIGGER IF NOT EXISTS bk_register_contract_private__ownership_letter_content_D AFTER DELETE ON contract_private__ownership_letter_content
BEGIN
  UPDATE cf_register_versions SET token=lower(hex(randomblob(16))) WHERE section='ownership';
END;
INSERT OR IGNORE INTO cf_register_versions(section,token) VALUES ('ready','1');
