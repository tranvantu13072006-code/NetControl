ALTER TABLE netcontrol_db.products ADD COLUMN IF NOT EXISTS image_path VARCHAR(255) NULL;
ALTER TABLE netcontrol_db.products ADD COLUMN IF NOT EXISTS description VARCHAR(240) NULL;
ALTER TABLE netcontrol_db.products ADD COLUMN IF NOT EXISTS display_order INT UNSIGNED NOT NULL DEFAULT 100;
ALTER TABLE netcontrol_db.products ADD INDEX IF NOT EXISTS product_display (display_order, product_id);

ALTER TABLE netcontrol_db.orders ADD COLUMN IF NOT EXISTS payment_method ENUM('cash','bank_transfer') NULL;
ALTER TABLE netcontrol_db.orders ADD COLUMN IF NOT EXISTS payment_status ENUM('unpaid','pending_confirmation','paid') NOT NULL DEFAULT 'unpaid';
ALTER TABLE netcontrol_db.orders ADD COLUMN IF NOT EXISTS paid_at BIGINT NULL;
ALTER TABLE netcontrol_db.orders ADD COLUMN IF NOT EXISTS payment_confirmed_by INT UNSIGNED NULL;
ALTER TABLE netcontrol_db.orders ADD COLUMN IF NOT EXISTS transfer_reported_at BIGINT NULL;
ALTER TABLE netcontrol_db.orders ADD COLUMN IF NOT EXISTS payment_reference VARCHAR(30) CHARACTER SET ascii COLLATE ascii_bin NULL;
ALTER TABLE netcontrol_db.orders ADD COLUMN IF NOT EXISTS payment_mode ENUM('demo','live','error') NULL;
ALTER TABLE netcontrol_db.orders ADD COLUMN IF NOT EXISTS bank_bin CHAR(6) NULL;
ALTER TABLE netcontrol_db.orders ADD COLUMN IF NOT EXISTS bank_name VARCHAR(150) NULL;
ALTER TABLE netcontrol_db.orders ADD COLUMN IF NOT EXISTS account_number VARCHAR(19) NULL;
ALTER TABLE netcontrol_db.orders ADD COLUMN IF NOT EXISTS account_name VARCHAR(50) NULL;
ALTER TABLE netcontrol_db.orders ADD INDEX IF NOT EXISTS order_created_history (created_at,order_id);
ALTER TABLE netcontrol_db.orders ADD UNIQUE INDEX IF NOT EXISTS order_payment_reference (payment_reference);
ALTER TABLE netcontrol_db.orders ADD CONSTRAINT order_payment_admin FOREIGN KEY (payment_confirmed_by) REFERENCES netcontrol_db.users(user_id);
ALTER TABLE netcontrol_db.orders ADD CONSTRAINT order_payment_ledger CHECK (
 (payment_status='paid' AND paid_at IS NOT NULL AND payment_confirmed_by IS NOT NULL AND payment_method IS NOT NULL)
 OR (payment_status<>'paid' AND paid_at IS NULL AND payment_confirmed_by IS NULL));
ALTER TABLE netcontrol_db.orders ADD CONSTRAINT order_payment_reporting CHECK (
 (payment_status<>'pending_confirmation' OR (payment_method='bank_transfer' AND transfer_reported_at IS NOT NULL))
 AND (payment_method IS NOT NULL OR (payment_status='unpaid' AND transfer_reported_at IS NULL))
 AND (payment_method IS NULL OR payment_method<>'cash' OR (payment_status<>'pending_confirmation' AND transfer_reported_at IS NULL)));
ALTER TABLE netcontrol_db.orders ADD CONSTRAINT order_payment_recipient CHECK (
 (payment_mode='live' AND payment_method='bank_transfer' AND bank_bin IS NOT NULL AND bank_name IS NOT NULL AND account_number IS NOT NULL AND account_name IS NOT NULL AND payment_reference IS NOT NULL)
 OR ((payment_mode IS NULL OR payment_mode<>'live') AND bank_bin IS NULL AND bank_name IS NULL AND account_number IS NULL AND account_name IS NULL));

CREATE TABLE IF NOT EXISTS netcontrol_db.order_payment_events (
 payment_event_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
 order_id BIGINT UNSIGNED NOT NULL,
 actor_user_id INT UNSIGNED NOT NULL,
 event_type ENUM('transfer_reported','payment_confirmed') NOT NULL,
 payment_method ENUM('cash','bank_transfer') NOT NULL,
 amount_vnd INT UNSIGNED NOT NULL,
 occurred_at BIGINT NOT NULL,
 UNIQUE KEY order_payment_once (order_id,event_type),
 CONSTRAINT payment_event_order FOREIGN KEY (order_id) REFERENCES orders(order_id),
 CONSTRAINT payment_event_actor FOREIGN KEY (actor_user_id) REFERENCES users(user_id),
 CONSTRAINT payment_event_amount CHECK (amount_vnd BETWEEN 1 AND 2000000000)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO netcontrol_db.products (name,price_vnd,category,image_path,description,display_order) VALUES
 ('Xúc xích',15000,'food','/menu/sausage.svg','Xúc xích nóng, tiện dùng tại máy.',30),
 ('Bánh bao',18000,'food','/menu/bun.svg','Bánh bao mềm cho bữa ăn nhanh.',40),
 ('Snack',12000,'food','/menu/snack.svg','Một phần snack giòn.',50),
 ('Cơm cuộn',25000,'food','/menu/rice.svg','Phần cơm cuộn gọn nhẹ.',60),
 ('Coca-Cola',12000,'drink','/menu/red-can.svg','Nước ngọt có gas dạng lon.',90),
 ('Pepsi',12000,'drink','/menu/blue-can.svg','Nước ngọt có gas dạng lon.',100),
 ('Sting',15000,'drink','/menu/red-bottle.svg','Nước tăng lực đóng chai.',110),
 ('Cà phê lon',18000,'drink','/menu/coffee.svg','Cà phê tiện dùng dạng lon.',120),
 ('Nước tăng lực',15000,'drink','/menu/energy.svg','Một lon nước tăng lực.',130);

UPDATE netcontrol_db.products SET image_path='/menu/noodles.svg',description=COALESCE(description,'Mì ly nóng, phục vụ tại máy.'),display_order=10 WHERE name='Mì ly' AND image_path IS NULL;
UPDATE netcontrol_db.products SET image_path='/menu/bread.svg',description=COALESCE(description,'Bánh mì cho bữa ăn nhanh.'),display_order=20 WHERE name='Bánh mì' AND image_path IS NULL;
UPDATE netcontrol_db.products SET image_path='/menu/water.svg',description=COALESCE(description,'Nước uống đóng chai.'),display_order=70 WHERE name='Nước suối' AND image_path IS NULL;
UPDATE netcontrol_db.products SET image_path='/menu/tea.svg',description=COALESCE(description,'Trà đóng chai tiện dùng.'),display_order=80 WHERE name='Trà đóng chai' AND image_path IS NULL;
