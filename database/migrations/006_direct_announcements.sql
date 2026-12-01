CREATE TABLE IF NOT EXISTS netcontrol_db.direct_messages (
  message_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_low INT UNSIGNED NOT NULL,
  user_high INT UNSIGNED NOT NULL,
  sender_user_id INT UNSIGNED NOT NULL,
  request_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  content VARCHAR(2000) NOT NULL,
  sent_at BIGINT NOT NULL,
  UNIQUE KEY direct_sender_request (sender_user_id, request_id),
  KEY direct_pair_history (user_low, user_high, message_id),
  KEY direct_high_history (user_high, message_id),
  CONSTRAINT direct_low FOREIGN KEY (user_low) REFERENCES users(user_id),
  CONSTRAINT direct_high FOREIGN KEY (user_high) REFERENCES users(user_id),
  CONSTRAINT direct_sender FOREIGN KEY (sender_user_id) REFERENCES users(user_id),
  CONSTRAINT direct_pair CHECK (user_low < user_high AND sender_user_id IN (user_low, user_high)),
  CONSTRAINT direct_content CHECK (CHAR_LENGTH(TRIM(content)) BETWEEN 1 AND 2000)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS netcontrol_db.announcements (
  announcement_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  admin_user_id INT UNSIGNED NOT NULL,
  request_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  scope ENUM('selected','broadcast') NOT NULL,
  content VARCHAR(2000) NOT NULL,
  sent_at BIGINT NOT NULL,
  target_machine_ids LONGTEXT NOT NULL CHECK (JSON_VALID(target_machine_ids)),
  emitted_machine_ids LONGTEXT NULL CHECK (emitted_machine_ids IS NULL OR JSON_VALID(emitted_machine_ids)),
  dispatched_at BIGINT NULL,
  UNIQUE KEY announcement_admin_request (admin_user_id, request_id),
  CONSTRAINT announcement_admin FOREIGN KEY (admin_user_id) REFERENCES users(user_id),
  CONSTRAINT announcement_content CHECK (CHAR_LENGTH(TRIM(content)) BETWEEN 1 AND 2000)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
