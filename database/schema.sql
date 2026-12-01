-- Chỉ tạo tài nguyên NetControl; chạy lại không xóa hay thay đổi dữ liệu cũ.
CREATE DATABASE IF NOT EXISTS netcontrol_db
  CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

USE netcontrol_db;

CREATE TABLE IF NOT EXISTS machines (
  machine_id VARCHAR(32) NOT NULL PRIMARY KEY,
  display_name VARCHAR(100) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO machines (machine_id, display_name) VALUES
  ('PC-01', 'Máy trạm 01'),
  ('PC-02', 'Máy trạm 02'),
  ('PC-03', 'Máy trạm 03');
