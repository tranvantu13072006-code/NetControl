CREATE TABLE IF NOT EXISTS session_handoff_operations (
  operation_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  admin_user_id INT UNSIGNED NOT NULL,
  session_id BIGINT UNSIGNED NOT NULL,
  from_machine_id VARCHAR(32) NOT NULL,
  to_machine_id VARCHAR(32) NOT NULL,
  requested_at BIGINT NOT NULL,
  completed_at BIGINT NULL,
  status ENUM('pending', 'committed', 'rejected') NOT NULL DEFAULT 'pending',
  outcome JSON NULL,
  KEY handoff_admin_history (admin_user_id, requested_at),
  KEY handoff_session_history (session_id, requested_at),
  CHECK (
    (status = 'pending' AND completed_at IS NULL AND outcome IS NULL) OR
    (status <> 'pending' AND completed_at IS NOT NULL AND outcome IS NOT NULL)
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
