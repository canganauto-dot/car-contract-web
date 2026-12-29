-- Additive only. Safe to apply again on a previously initialized D1 database.
CREATE INDEX IF NOT EXISTS cf_document_layout
  ON app__revisions(company_id,print_layout_digest) WHERE print_layout_digest IS NOT NULL;
CREATE INDEX IF NOT EXISTS cf_directory_last_save
  ON app__audit_events(entity_id,id DESC) WHERE action='agent_directory_save';
CREATE INDEX IF NOT EXISTS cf_manager_companies
  ON app__branch_memberships(employee_id,company_id) WHERE active=1 AND role='branch_manager';
CREATE INDEX IF NOT EXISTS cf_alert_page
  ON contract_private__form_alerts(recipient,id DESC);
CREATE INDEX IF NOT EXISTS cf_alert_unread
  ON contract_private__form_alerts(recipient,id DESC) WHERE seen=0;
CREATE INDEX IF NOT EXISTS cf_trash_expiry
  ON contract_private__trash(expires_at);
