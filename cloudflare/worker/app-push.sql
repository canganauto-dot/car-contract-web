-- Legacy endpoints are indistinguishable until the installed app renews.
-- Keep the existing subscriptions intact and remove the marker on sign-out.
CREATE TABLE IF NOT EXISTS cf_app_push (
  endpoint TEXT PRIMARY KEY NOT NULL REFERENCES contract_private__form_devices(endpoint) ON DELETE CASCADE
);
