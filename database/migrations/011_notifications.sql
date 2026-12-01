CREATE TABLE IF NOT EXISTS netcontrol_db.notifications (
  notification_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  event_key VARCHAR(150) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  recipient_key INT UNSIGNED NOT NULL COMMENT '0 is the Admin audience, otherwise the exact Customer user ID',
  event_type VARCHAR(40) CHARACTER SET ascii NOT NULL,
  entity_id VARCHAR(40) CHARACTER SET ascii NOT NULL,
  created_at BIGINT NOT NULL,
  metadata LONGTEXT NOT NULL CHECK (JSON_VALID(metadata)),
  UNIQUE KEY notification_identity (recipient_key, event_key),
  KEY notification_inbox (recipient_key, notification_id),
  KEY notification_retention (created_at, notification_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS netcontrol_db.notification_reads (
  user_id INT UNSIGNED NOT NULL,
  notification_id BIGINT UNSIGNED NOT NULL,
  read_at BIGINT NOT NULL,
  PRIMARY KEY (user_id, notification_id),
  CONSTRAINT notification_read_user FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
  CONSTRAINT notification_read_event FOREIGN KEY (notification_id) REFERENCES notifications(notification_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
