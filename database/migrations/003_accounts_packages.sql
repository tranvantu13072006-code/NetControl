CREATE TABLE IF NOT EXISTS netcontrol_db.users (
  user_id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  username VARCHAR(32) CHARACTER SET ascii COLLATE ascii_general_ci NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  role ENUM('admin', 'customer') NOT NULL DEFAULT 'customer',
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS netcontrol_db.auth_sessions (
  token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  expires_at BIGINT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY auth_expiry (expires_at),
  CONSTRAINT auth_user FOREIGN KEY (user_id) REFERENCES users(user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS netcontrol_db.time_packages (
  package_id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL UNIQUE,
  duration_minutes INT UNSIGNED NOT NULL,
  price_vnd INT UNSIGNED NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  CONSTRAINT package_duration CHECK (duration_minutes BETWEEN 1 AND 1440)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO netcontrol_db.time_packages (name, duration_minutes, price_vnd) VALUES
  ('Gói 30 phút', 30, 5000), ('Gói 60 phút', 60, 10000), ('Gói 120 phút', 120, 20000);

ALTER TABLE netcontrol_db.sessions
  ADD COLUMN IF NOT EXISTS user_id INT UNSIGNED NULL,
  ADD COLUMN IF NOT EXISTS package_id INT UNSIGNED NULL,
  ADD COLUMN IF NOT EXISTS package_name VARCHAR(100) NULL,
  ADD COLUMN IF NOT EXISTS price_vnd INT UNSIGNED NULL,
  ADD COLUMN IF NOT EXISTS active_user_id INT UNSIGNED GENERATED ALWAYS AS
    (CASE WHEN status = 'active' THEN user_id ELSE NULL END) PERSISTENT,
  ADD UNIQUE INDEX IF NOT EXISTS one_active_user (active_user_id),
  ADD INDEX IF NOT EXISTS customer_history (user_id, session_id);

ALTER TABLE netcontrol_db.sessions ADD CONSTRAINT session_user FOREIGN KEY (user_id) REFERENCES users(user_id);
ALTER TABLE netcontrol_db.sessions ADD CONSTRAINT session_package FOREIGN KEY (package_id) REFERENCES time_packages(package_id);
ALTER TABLE netcontrol_db.sessions ADD CONSTRAINT session_account_data CHECK (
    (user_id IS NULL AND package_id IS NULL AND package_name IS NULL AND price_vnd IS NULL) OR
    (user_id IS NOT NULL AND package_id IS NOT NULL AND package_name IS NOT NULL AND price_vnd IS NOT NULL)
  );
