CREATE TABLE IF NOT EXISTS netcontrol_db.products (
  product_id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL UNIQUE,
  price_vnd INT UNSIGNED NOT NULL,
  category ENUM('food', 'drink') NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  CONSTRAINT product_price CHECK (price_vnd BETWEEN 1 AND 10000000)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS netcontrol_db.orders (
  order_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  customer_user_id INT UNSIGNED NOT NULL,
  session_id BIGINT UNSIGNED NOT NULL,
  machine_at_order VARCHAR(32) NOT NULL,
  request_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  total_vnd INT UNSIGNED NOT NULL,
  status ENUM('pending', 'accepted', 'delivered', 'cancelled') NOT NULL DEFAULT 'pending',
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  cancellation_reason VARCHAR(200) NULL,
  handled_by INT UNSIGNED NULL,
  UNIQUE KEY order_customer_request (customer_user_id, request_id),
  KEY order_customer_history (customer_user_id, order_id),
  CONSTRAINT order_customer FOREIGN KEY (customer_user_id) REFERENCES users(user_id),
  CONSTRAINT order_session FOREIGN KEY (session_id) REFERENCES sessions(session_id),
  CONSTRAINT order_machine FOREIGN KEY (machine_at_order) REFERENCES machines(machine_id),
  CONSTRAINT order_admin FOREIGN KEY (handled_by) REFERENCES users(user_id),
  CONSTRAINT order_total CHECK (total_vnd BETWEEN 1 AND 2000000000),
  CONSTRAINT order_reason CHECK ((status = 'cancelled' AND cancellation_reason IS NOT NULL AND CHAR_LENGTH(TRIM(cancellation_reason)) BETWEEN 1 AND 200) OR (status <> 'cancelled' AND cancellation_reason IS NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS netcontrol_db.order_items (
  order_id BIGINT UNSIGNED NOT NULL,
  product_id INT UNSIGNED NOT NULL,
  quantity INT UNSIGNED NOT NULL,
  product_name VARCHAR(100) NOT NULL,
  unit_price_vnd INT UNSIGNED NOT NULL,
  line_total_vnd INT UNSIGNED NOT NULL,
  PRIMARY KEY (order_id, product_id),
  CONSTRAINT item_order FOREIGN KEY (order_id) REFERENCES orders(order_id),
  CONSTRAINT item_product FOREIGN KEY (product_id) REFERENCES products(product_id),
  CONSTRAINT item_quantity CHECK (quantity BETWEEN 1 AND 20),
  CONSTRAINT item_price CHECK (unit_price_vnd BETWEEN 1 AND 10000000),
  CONSTRAINT item_total CHECK (line_total_vnd = quantity * unit_price_vnd)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO netcontrol_db.products (name, price_vnd, category) VALUES
  ('Mì ly', 15000, 'food'), ('Bánh mì', 20000, 'food'),
  ('Nước suối', 10000, 'drink'), ('Trà đóng chai', 15000, 'drink');
