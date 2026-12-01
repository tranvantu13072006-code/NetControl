ALTER TABLE netcontrol_db.session_extensions ADD COLUMN IF NOT EXISTS payment_method ENUM('cash','bank_transfer') NULL;
ALTER TABLE netcontrol_db.session_extensions ADD CONSTRAINT extension_recipient_method CHECK (
 (payment_method='cash' AND bank_bin IS NULL AND bank_name IS NULL AND account_number IS NULL AND account_name IS NULL)
 OR ((payment_method IS NULL OR payment_method='bank_transfer') AND (
  (payment_mode='demo' AND bank_bin IS NULL AND bank_name IS NULL AND account_number IS NULL AND account_name IS NULL)
  OR (payment_mode='live' AND bank_bin IS NOT NULL AND bank_name IS NOT NULL AND account_number IS NOT NULL AND account_name IS NOT NULL))));
ALTER TABLE netcontrol_db.session_extensions DROP CONSTRAINT IF EXISTS extension_recipient;
ALTER TABLE netcontrol_db.session_extensions ADD INDEX IF NOT EXISTS extension_created_history (created_at,extension_id);
ALTER TABLE netcontrol_db.sessions ADD INDEX IF NOT EXISTS session_started_history (started_at,session_id);
