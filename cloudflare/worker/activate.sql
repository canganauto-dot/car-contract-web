-- Apply after the final delta and reconciliation only. Historical alerts must
-- not enqueue new deliveries during the import.
CREATE TRIGGER IF NOT EXISTS cf_queue_form_alert AFTER INSERT ON contract_private__form_alerts
WHEN NEW.seen=0
BEGIN
 INSERT INTO contract_private__form_push_queue(endpoint,alert_id,retry_after,expires_at)
 SELECT endpoint,NEW.id,strftime('%Y-%m-%d %H:%M:%f000+00','now'),
    strftime('%Y-%m-%d %H:%M:%f000+00','now','+1 day')
 FROM contract_private__form_devices WHERE recipient=NEW.recipient;
END;
