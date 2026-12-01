CREATE TABLE IF NOT EXISTS netcontrol_db.session_transfers (
  transfer_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  session_id BIGINT UNSIGNED NOT NULL,
  from_machine_id VARCHAR(32) NOT NULL,
  to_machine_id VARCHAR(32) NOT NULL,
  transferred_at BIGINT NOT NULL,
  admin_user_id INT UNSIGNED NOT NULL,
  KEY session_transfer_history (session_id, transfer_id),
  CONSTRAINT transfer_session FOREIGN KEY (session_id) REFERENCES sessions(session_id),
  CONSTRAINT transfer_source FOREIGN KEY (from_machine_id) REFERENCES machines(machine_id),
  CONSTRAINT transfer_destination FOREIGN KEY (to_machine_id) REFERENCES machines(machine_id),
  CONSTRAINT transfer_admin FOREIGN KEY (admin_user_id) REFERENCES users(user_id),
  CONSTRAINT transfer_different_machine CHECK (from_machine_id <> to_machine_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
