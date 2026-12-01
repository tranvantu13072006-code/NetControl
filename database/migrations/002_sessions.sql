CREATE TABLE IF NOT EXISTS netcontrol_db.sessions (
  session_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  machine_id VARCHAR(32) NOT NULL,
  started_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL,
  status ENUM('active', 'ended', 'expired') NOT NULL DEFAULT 'active',
  ended_at BIGINT NULL,
  active_machine_id VARCHAR(32) GENERATED ALWAYS AS
    (CASE WHEN status = 'active' THEN machine_id ELSE NULL END) PERSISTENT,
  UNIQUE KEY one_active_session (active_machine_id),
  KEY machine_history (machine_id, session_id),
  KEY expiry_schedule (status, expires_at),
  CONSTRAINT sessions_machine FOREIGN KEY (machine_id) REFERENCES machines(machine_id),
  CONSTRAINT session_duration CHECK (expires_at > started_at),
  CONSTRAINT session_end CHECK (
    (status = 'active' AND ended_at IS NULL) OR
    (status <> 'active' AND ended_at IS NOT NULL)
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
