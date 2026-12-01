CREATE TABLE IF NOT EXISTS netcontrol_db.session_extensions (
  extension_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  request_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
  session_id BIGINT UNSIGNED NOT NULL,
  customer_user_id INT UNSIGNED NOT NULL,
  package_id INT UNSIGNED NOT NULL,
  package_name VARCHAR(100) NOT NULL,
  duration_minutes INT UNSIGNED NOT NULL,
  amount_vnd INT UNSIGNED NOT NULL,
  transfer_reference VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
  payment_mode ENUM('demo', 'live') NOT NULL,
  bank_bin CHAR(6) CHARACTER SET ascii NULL,
  bank_name VARCHAR(150) NULL,
  account_number VARCHAR(19) CHARACTER SET ascii NULL,
  account_name VARCHAR(50) NULL,
  status ENUM('pending', 'confirmed', 'cancelled', 'expired') NOT NULL DEFAULT 'pending',
  created_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL,
  confirmed_at BIGINT NULL,
  confirmed_by INT UNSIGNED NULL,
  applied_at BIGINT NULL,
  original_session_deadline BIGINT NULL,
  new_session_deadline BIGINT NULL,
  cancellation_reason VARCHAR(200) NULL,
  KEY extension_customer_history (customer_user_id, extension_id),
  KEY extension_pending_expiry (status, expires_at),
  CONSTRAINT extension_session FOREIGN KEY (session_id) REFERENCES sessions(session_id),
  CONSTRAINT extension_customer FOREIGN KEY (customer_user_id) REFERENCES users(user_id),
  CONSTRAINT extension_package FOREIGN KEY (package_id) REFERENCES time_packages(package_id),
  CONSTRAINT extension_admin FOREIGN KEY (confirmed_by) REFERENCES users(user_id),
  CONSTRAINT extension_values CHECK (duration_minutes BETWEEN 1 AND 1440 AND amount_vnd BETWEEN 1 AND 2000000000 AND expires_at > created_at),
  CONSTRAINT extension_recipient CHECK (
    (payment_mode = 'demo' AND bank_bin IS NULL AND bank_name IS NULL AND account_number IS NULL AND account_name IS NULL) OR
    (payment_mode = 'live' AND bank_bin IS NOT NULL AND bank_name IS NOT NULL AND account_number IS NOT NULL AND account_name IS NOT NULL)
  ),
  CONSTRAINT extension_application CHECK (
    (status = 'confirmed' AND confirmed_at IS NOT NULL AND confirmed_by IS NOT NULL AND applied_at IS NOT NULL AND original_session_deadline IS NOT NULL AND new_session_deadline IS NOT NULL AND new_session_deadline = original_session_deadline + duration_minutes * 60000) OR
    (status <> 'confirmed' AND confirmed_at IS NULL AND confirmed_by IS NULL AND applied_at IS NULL AND original_session_deadline IS NULL AND new_session_deadline IS NULL)
  ),
  CONSTRAINT extension_cancellation CHECK (status <> 'cancelled' OR cancellation_reason IS NOT NULL)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
