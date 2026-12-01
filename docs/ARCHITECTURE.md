# Kiến trúc và nguồn dữ liệu

- frontend/src và frontend/public giữ toàn bộ UI, CSS, ảnh xác thực, asset menu, màn Admin/Client, VTuu và dựng phòng.
- backend/src xử lý Express và Socket.IO. Server xác minh token và vai trò. Phiên dùng hạn máy chủ. Chuyển phiên giữ ID, chủ, hạn và giá. Kết quả handoff có operationId để đọc lại sau mất ACK.
- database có schema nền và migration. Agent (012), handoff (013), Smart Support (014) bật theo schema tương ứng.
- shared là nguồn chung cho hợp đồng Agent, topology và bố cục phòng ảo. roomLayout.js 1.1.0 và roomRouting.js dùng chung giữa 2D, 3D và VTuu.
- backend/src/assistant kiểm schema công cụ, quyền và phạm vi. Truy vấn đọc MariaDB theo principal. Groq tùy chọn giúp lập kế hoạch từ dữ liệu đã lọc. Hệ thống giữ 46 mục KB, 11 chính sách pending chưa dùng.
- agent hỗ trợ ghép cặp, kết nối HTTPS, chữ ký Ed25519, heartbeat, thu hồi và Task Scheduler.

## Database

Schema có 26 bảng InnoDB. agents sử dụng agent_pairings, agent_devices, agent_audit và agent_incidents. Handoff dùng session_transfers và session_handoff_operations. Tài khoản và thời gian dùng users, auth_sessions, machines, time_packages, sessions, session_extensions. Danh mục và tiền món dùng products, orders, order_items, order_payment_events. Liên lạc lưu messages, direct_messages, announcements, notifications, notification_reads. Smart Support có support_cases, support_events, support_faq, support_transfers và machine_support_incidents.

Khóa máy và người dùng active giới hạn phiên đồng thời. Đơn và chi tiết lưu snapshot giá. Xác nhận sự kiện và gia hạn có khóa chống ghi lặp. MariaDB lưu dữ kiện nghiệp vụ, KB VTuu nằm trong file phiên bản của nguồn, ngữ cảnh hội thoại VTuu tạm thời theo token. Các cấu hình demo tách thanh toán bằng flag và chuyển đổi đích migration trong launcher. Các câu lệnh có qualifier ở SQL gốc phục vụ nguồn canonical. Trình setup áp dụng vào schema cố định của bản cài mới, tránh chạy tay các file SQL vào database khác.

## Căn cứ nội bộ

Mã nguồn, migrations, bộ test, manifest đóng gói và báo cáo nghiệm thu nguồn được đối chiếu trong FINAL_RELEASE_REPORT.md. Giấy phép và nguồn ảnh menu tham khảo THIRD_PARTY_NOTICES.md và frontend/public/menu1/README.md.
