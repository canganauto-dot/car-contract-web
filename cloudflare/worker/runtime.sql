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

-- A failed assertion aborts the entire D1 batch. It is a single constant row,
-- never a session lock or a place to store business data.
CREATE TABLE IF NOT EXISTS cf_guard (
 id INTEGER PRIMARY KEY CHECK(id=1),
 ok INTEGER NOT NULL CONSTRAINT cf_expected_state CHECK(ok=1)
);
