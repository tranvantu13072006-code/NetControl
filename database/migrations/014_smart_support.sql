CREATE TABLE IF NOT EXISTS support_cases (
  customer_user_id INT UNSIGNED NOT NULL PRIMARY KEY,
  assigned_admin_id INT UNSIGNED NULL,
  state ENUM('BOT_ACTIVE','WAITING_ADMIN','ADMIN_ACTIVE','RESOLVED','CLOSED') NOT NULL DEFAULT 'BOT_ACTIVE',
  category VARCHAR(32) NULL,
  machine_id VARCHAR(32) NULL,
  session_id BIGINT UNSIGNED NULL,
  waiting_since BIGINT NULL,
  updated_at BIGINT NOT NULL,
  FOREIGN KEY (customer_user_id) REFERENCES users(user_id),
  FOREIGN KEY (assigned_admin_id) REFERENCES users(user_id),
  FOREIGN KEY (machine_id) REFERENCES machines(machine_id),
  FOREIGN KEY (session_id) REFERENCES sessions(session_id),
  KEY support_queue (state, waiting_since)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS machine_support_incidents (
  incident_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  machine_id VARCHAR(32) NOT NULL,
  session_id BIGINT UNSIGNED NOT NULL,
  reporter_id INT UNSIGNED NOT NULL,
  admin_id INT UNSIGNED NULL,
  category ENUM('LAG','INTERNET','PERIPHERAL') NOT NULL,
  description VARCHAR(280) NOT NULL,
  state ENUM('OPEN','ACKNOWLEDGED','INSPECTING','RESOLVED','DISMISSED') NOT NULL DEFAULT 'OPEN',
  reported_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  resolved_at BIGINT NULL,
  resolution VARCHAR(280) NULL,
  open_machine_id VARCHAR(32) AS (IF(state IN ('OPEN','ACKNOWLEDGED','INSPECTING'),machine_id,NULL)) PERSISTENT,
  UNIQUE KEY support_open_machine (open_machine_id),
  KEY support_reporter (reporter_id, reported_at),
  FOREIGN KEY (machine_id) REFERENCES machines(machine_id),
  FOREIGN KEY (session_id) REFERENCES sessions(session_id),
  FOREIGN KEY (reporter_id) REFERENCES users(user_id),
  FOREIGN KEY (admin_id) REFERENCES users(user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS support_transfers (
  request_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  customer_user_id INT UNSIGNED NOT NULL,
  session_id BIGINT UNSIGNED NOT NULL,
  source_id VARCHAR(32) NOT NULL,
  target_id VARCHAR(32) NOT NULL,
  state ENUM('PENDING','COMMITTED','REJECTED','FAILED') NOT NULL DEFAULT 'PENDING',
  admin_id INT UNSIGNED NULL,
  result_code VARCHAR(48) NULL,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  pending_session_id BIGINT UNSIGNED AS (IF(state='PENDING',session_id,NULL)) PERSISTENT,
  UNIQUE KEY support_pending_transfer (pending_session_id),
  KEY support_transfer_queue (state, created_at),
  KEY support_transfer_customer (customer_user_id, created_at),
  FOREIGN KEY (customer_user_id) REFERENCES users(user_id),
  FOREIGN KEY (session_id) REFERENCES sessions(session_id),
  FOREIGN KEY (source_id) REFERENCES machines(machine_id),
  FOREIGN KEY (target_id) REFERENCES machines(machine_id),
  FOREIGN KEY (admin_id) REFERENCES users(user_id),
  CHECK (source_id <> target_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS support_faq (
  faq_id VARCHAR(48) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  topic VARCHAR(50) NOT NULL,
  question VARCHAR(130) NOT NULL,
  answer VARCHAR(300) NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  version INT UNSIGNED NOT NULL DEFAULT 1,
  updated_at BIGINT NOT NULL,
  updated_by INT UNSIGNED NULL,
  FOREIGN KEY (updated_by) REFERENCES users(user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS support_events (
  event_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  actor_id INT UNSIGNED NOT NULL,
  customer_user_id INT UNSIGNED NOT NULL,
  request_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  input_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  action VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  route VARCHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  subject VARCHAR(48) CHARACTER SET ascii COLLATE ascii_bin NULL,
  response JSON NULL,
  created_at BIGINT NOT NULL,
  elapsed_ms INT UNSIGNED NOT NULL DEFAULT 0,
  UNIQUE KEY support_action_once (actor_id, request_id),
  KEY support_timeline (customer_user_id, event_id),
  KEY support_cooldown (customer_user_id, action, subject, created_at),
  FOREIGN KEY (actor_id) REFERENCES users(user_id),
  FOREIGN KEY (customer_user_id) REFERENCES users(user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO support_faq (faq_id,topic,question,answer,updated_at) VALUES
('pricing','Máy và giá','Xem giá theo cụm ở đâu?','Chọn Cấu hình máy để xem gói và giá đang áp dụng tại vị trí này.', UNIX_TIMESTAMP()*1000),
('time','Phiên','Còn bao nhiêu thời gian?','Chọn Thời gian còn lại để xem hạn phiên do máy chủ xác nhận.', UNIX_TIMESTAMP()*1000),
('extension','Phiên','Gia hạn thế nào?','Mở Gia hạn, chọn gói đang bán và gửi yêu cầu để nhân viên xác nhận.', UNIX_TIMESTAMP()*1000),
('food','Dịch vụ','Đặt đồ ăn thế nào?','Vào Dịch vụ, thêm món vào giỏ rồi kiểm tra đơn trước khi gửi.', UNIX_TIMESTAMP()*1000),
('order','Dịch vụ','Kiểm tra đơn thế nào?','Chọn Kiểm tra đơn để xem tiến độ đơn hàng của bạn.', UNIX_TIMESTAMP()*1000),
('payment','Thanh toán','Thanh toán DEMO là gì?','Thanh toán DEMO chỉ dùng để trình diễn. Vui lòng không chuyển tiền thật.', UNIX_TIMESTAMP()*1000),
('machine','Sự cố','Máy giật hoặc mất mạng thì sao?','Chọn loại sự cố tương ứng để nhân viên xem đúng máy và phiên.', UNIX_TIMESTAMP()*1000),
('transfer','Sự cố','Đổi máy thế nào?','Chọn Đổi máy để xem vị trí phù hợp. Nhân viên sẽ duyệt trước khi chuyển phiên.', UNIX_TIMESTAMP()*1000),
('support','Nhân viên','Liên hệ nhân viên thế nào?','Chọn Gặp nhân viên hoặc gửi mô tả sự cố trong hội thoại này.', UNIX_TIMESTAMP()*1000);
