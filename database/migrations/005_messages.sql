CREATE TABLE IF NOT EXISTS netcontrol_db.messages (
  message_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  customer_user_id INT UNSIGNED NOT NULL,
  sender_user_id INT UNSIGNED NOT NULL,
  request_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  content VARCHAR(2000) NOT NULL,
  sent_at BIGINT NOT NULL,
  UNIQUE KEY sender_request (sender_user_id, request_id),
  KEY customer_history (customer_user_id, message_id),
  CONSTRAINT message_customer FOREIGN KEY (customer_user_id) REFERENCES users(user_id),
  CONSTRAINT message_sender FOREIGN KEY (sender_user_id) REFERENCES users(user_id),
  CONSTRAINT message_content CHECK (CHAR_LENGTH(TRIM(content)) BETWEEN 1 AND 2000)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
