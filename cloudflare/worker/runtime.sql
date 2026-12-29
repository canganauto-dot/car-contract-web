-- Add after the last source sync. Existing Supabase sessions never authenticate here.
CREATE TABLE IF NOT EXISTS cf_sessions (
  session_id TEXT PRIMARY KEY,
  employee TEXT NOT NULL REFERENCES app__employees(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  refresh_hash TEXT NOT NULL UNIQUE,
  started INTEGER NOT NULL,
  expires INTEGER NOT NULL,
  refresh_expires INTEGER NOT NULL CHECK(refresh_expires > started)
);
CREATE INDEX IF NOT EXISTS cf_sessions_employee ON cf_sessions(employee);
CREATE INDEX IF NOT EXISTS cf_sessions_expiry ON cf_sessions(refresh_expires);
CREATE TABLE IF NOT EXISTS cf_login_limits (
  subject TEXT PRIMARY KEY,
  window INTEGER NOT NULL,
  attempts INTEGER NOT NULL CHECK(attempts>0)
);
CREATE INDEX IF NOT EXISTS cf_limits_expiry ON cf_login_limits(window);
CREATE TRIGGER IF NOT EXISTS cf_password_reset AFTER UPDATE OF encrypted_password ON auth__users
WHEN OLD.encrypted_password IS NOT NEW.encrypted_password
BEGIN
  DELETE FROM cf_sessions WHERE employee=OLD.id;
END;
CREATE TRIGGER IF NOT EXISTS cf_employee_deactivation AFTER UPDATE OF active ON app__employees
WHEN NEW.active=0
BEGIN
  DELETE FROM cf_sessions WHERE employee=OLD.id;
END;
CREATE TRIGGER IF NOT EXISTS cf_employee_revoked AFTER UPDATE ON app__company_memberships
WHEN NEW.active=0 OR NEW.role IS NOT OLD.role OR NEW.department IS NOT OLD.department
BEGIN
  DELETE FROM cf_sessions WHERE employee=OLD.employee_id;
END;

-- An upload request belongs to one actor and binds to the complete target
-- and file digest. Retrying an older request never rolls back a newer scan.
CREATE TABLE IF NOT EXISTS cf_upload_receipts(
 actor TEXT NOT NULL REFERENCES app__employees(id),
 request TEXT NOT NULL,
 target TEXT NOT NULL,
 digest TEXT NOT NULL,
 object_key TEXT NOT NULL,
 published_at TEXT NOT NULL,
 PRIMARY KEY(actor,request)
);

-- Only a committed replacement of the very same signed item can enqueue a key.
CREATE TABLE IF NOT EXISTS cf_replaced_scans (
  object_key TEXT PRIMARY KEY,
  detached INTEGER NOT NULL DEFAULT 0 CHECK(detached IN (0,1))
);

-- A failed assertion aborts the entire D1 batch. It is a single constant row,
-- never a session lock or a place to store business data.
CREATE TABLE IF NOT EXISTS cf_guard (
 id INTEGER PRIMARY KEY CHECK(id=1),
 ok INTEGER NOT NULL CONSTRAINT cf_expected_state CHECK(ok=1)
);

-- The two trade names share a price list. Issued documents retain the original quote.
CREATE TABLE IF NOT EXISTS cf_bank_catalog (
 workspace TEXT PRIMARY KEY,
 version INTEGER NOT NULL,
 banks TEXT NOT NULL,
 modified TEXT NOT NULL,
 actor TEXT NOT NULL
);
-- Follow-up stays with the document across revisions and archive restores.
CREATE TABLE IF NOT EXISTS cf_bank_updates (
 seq INTEGER PRIMARY KEY,
 contract_id TEXT NOT NULL REFERENCES app__contracts(id) ON DELETE CASCADE,
 request TEXT NOT NULL,
 actor TEXT NOT NULL,
 author TEXT NOT NULL,
 stamp TEXT NOT NULL,
 status TEXT NOT NULL,
 note TEXT NOT NULL,
 UNIQUE(contract_id,request)
);
CREATE INDEX IF NOT EXISTS cf_bank_updates_by_doc ON cf_bank_updates(contract_id,seq DESC);

-- Personal preferences are shared across the employee's branches and brands.
CREATE TABLE IF NOT EXISTS cf_employee_profiles (
  employee TEXT PRIMARY KEY REFERENCES app__employees(id) ON DELETE CASCADE,
  phone TEXT, avatar TEXT, tone TEXT, avatar_at INTEGER,
  seen_request INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS cf_account_changes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  employee TEXT NOT NULL REFERENCES app__employees(id) ON DELETE CASCADE,
  company TEXT NOT NULL REFERENCES app__companies(id),
  kind TEXT NOT NULL CHECK(kind IN ('password','username')),
  handle TEXT, pending_hash TEXT,
  state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','accepted','rejected','superseded')),
  created INTEGER NOT NULL, reviewed INTEGER, reviewer TEXT REFERENCES app__employees(id),
  CHECK((kind='username' AND handle IS NOT NULL AND pending_hash IS NULL) OR
    (kind='password' AND handle IS NULL AND (pending_hash IS NOT NULL)=(state='pending')))
);
CREATE UNIQUE INDEX IF NOT EXISTS cf_account_pending ON cf_account_changes(employee) WHERE state='pending';
CREATE INDEX IF NOT EXISTS cf_account_history ON cf_account_changes(employee,created DESC);
CREATE INDEX IF NOT EXISTS cf_account_review ON cf_account_changes(company,id DESC) WHERE state='pending';
-- Never let an old request undo a later password reset, rename or deactivation.
CREATE TRIGGER IF NOT EXISTS cf_change_password_cancel AFTER UPDATE OF encrypted_password ON auth__users
WHEN NEW.encrypted_password IS NOT OLD.encrypted_password
BEGIN
 UPDATE cf_account_changes SET state='superseded',pending_hash=NULL WHERE employee=NEW.id AND state='pending';
END;
CREATE TRIGGER IF NOT EXISTS cf_change_handle_cancel AFTER UPDATE OF username ON contract_private__handles
WHEN NEW.username IS NOT OLD.username
BEGIN
 UPDATE cf_account_changes SET state='superseded',pending_hash=NULL WHERE employee=NEW.employee AND state='pending';
END;
CREATE TRIGGER IF NOT EXISTS cf_change_disable_cancel AFTER UPDATE OF active ON app__company_memberships
WHEN NEW.active=0
BEGIN
 UPDATE cf_account_changes SET state='superseded',pending_hash=NULL WHERE employee=NEW.employee_id AND state='pending';
END;
CREATE TRIGGER IF NOT EXISTS cf_change_inactive_cancel AFTER UPDATE OF active ON app__employees
WHEN NEW.active=0
BEGIN
 UPDATE cf_account_changes SET state='superseded',pending_hash=NULL WHERE employee=NEW.id AND state='pending';
END;

-- The original membership retains its primary department. Only supplemental
-- duties live here. Single-department accounts need no backfill.
CREATE TABLE IF NOT EXISTS cf_employee_departments(
 company_id TEXT NOT NULL,
 employee_id TEXT NOT NULL,
 department TEXT NOT NULL CHECK(department IN ('sales','finance','hr','agent')),
 PRIMARY KEY(company_id,employee_id,department),
 FOREIGN KEY(company_id,employee_id) REFERENCES app__company_memberships(company_id,employee_id) ON DELETE CASCADE
) WITHOUT ROWID;

-- A personal template selection spans the employee's writing branches and brands.
-- NULL explicitly restores branch inheritance. An empty JSON list grants nothing.
CREATE TABLE IF NOT EXISTS cf_employee_document_access(
 workspace TEXT NOT NULL REFERENCES app__companies(id) ON DELETE CASCADE,
 employee TEXT NOT NULL REFERENCES app__employees(id) ON DELETE CASCADE,
 allowed TEXT CHECK (allowed IS NULL OR (json_valid(allowed) AND json_type(allowed)='array')),
 version INTEGER NOT NULL DEFAULT 1,
 PRIMARY KEY(workspace,employee)
);

-- Pending selections share one order across branches. Issued batches retain
-- their immutable order in print_rows. The counter is never a request number.
CREATE TABLE IF NOT EXISTS cf_agency_selection(
 position INTEGER PRIMARY KEY AUTOINCREMENT,
 item_id TEXT NOT NULL UNIQUE REFERENCES contract_private__agency_items(id) ON DELETE CASCADE
);

-- A later edit of a sales form must not automatically recreate a removed agency.
CREATE TABLE IF NOT EXISTS cf_agency_form_exclusions(
 form_id TEXT PRIMARY KEY NOT NULL REFERENCES contract_private__sales_forms(id) ON DELETE CASCADE
);
