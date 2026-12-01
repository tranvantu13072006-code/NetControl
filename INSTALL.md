# Cài đặt NetControl Final trên Windows

## Phần mềm

Dùng Node.js từ 24.5 có npm, MariaDB Windows từ 10.4 có mysqld.exe hoặc mariadbd.exe và mysql_install_db.exe hoặc mariadb-install-db.exe cùng thư mục bin. Bộ cài độc lập tạo một MariaDB loopback cục bộ; chỉ cần các tệp thực thi và thư viện của MariaDB. Bộ mở TLS Agent còn cần OpenSSL. Edge hoặc Chrome dùng để mở giao diện.

## Thiết lập và khởi chạy

Giải nén vào thư mục có quyền ghi. Mở Command Prompt trong thư mục chứa SETUP.bat. Nếu MariaDB đã có trên PATH hoặc ở thư mục mặc định của XAMPP thì chạy trực tiếp. Với đường dẫn riêng, sao chép .env.example thành .env và đặt NETCONTROL_MARIADB_BIN tới tệp thực thi. Dấu ngoặc kép phù hợp với đường dẫn có khoảng trắng. Cổng có thể sửa qua .env.

- SETUP.bat kiểm tra công cụ, tải các dependency đã pin bằng npm ci, tạo MariaDB tại .local/demo/dbdata, lấy schema nền và áp dụng tuần tự 002–014, sinh tài khoản DEMO, kiểm bảng và build. Cần kết nối registry npm qua HTTPS hoặc cache npm đã được nạp sẵn. Nếu retry, trình cài xác minh marker cũ để tái sử dụng đúng instance.
- START.bat dùng bản build đã tạo, khởi động MariaDB riêng và server HTTP. Cổng HTTP mặc định 5174, DB 3374. Chạy CHECK.bat khi thấy READY.
- STOP.bat liên hệ launcher của chính thư mục và đợi nó dừng dịch vụ. Nếu gặp PORT_IN_USE, đặt một cổng trống ở .env rồi mở lại. Launcher bảo toàn tiến trình đang chiếm cổng.
- TEST.bat dùng schema netcontrol_final_test riêng, mặc định cổng 3375 và data directory .local/test/dbdata. Dừng START trước khi chạy TEST. Test provision schema mới cần quyền DDL cao hơn quyền của bộ kiểm thử nên được bỏ qua có chủ ý.

Database mục tiêu được xác nhận bằng tên schema, cổng và datadir. Schema ứng dụng dùng netcontrol_final_demo. Hai database dùng quyền giới hạn từng schema. Nếu data directory hiện hữu thiếu marker xác minh, giữ lại để kiểm tra và giải nén bản cài vào thư mục mới. Các tệp .env và .local chứa cấu hình hoặc dữ liệu của máy cài. Chỉ chia sẻ ZIP nguồn.

## VTuu và Groq

Cấu hình ban đầu dùng đường local sẵn có. Tùy chọn dùng Groq bằng configure-netcontrol-groq.cmd, tự nhập khóa mới trong giao diện Windows, xác nhận dự án Free, rồi đặt NETCONTROL_RELEASE_GROQ=1 và mở lại START. Cấu hình được mã hóa DPAPI theo người dùng hiện tại, lưu dưới .local/assistant-groq. Ba model và fallback theo quota dùng chung thiết kế hiện có. Chỉ sử dụng câu hỏi đã lọc và slot cho phép. Ưu tiên câu hỏi giả lập cho demo cloud. Chuyển NETCONTROL_RELEASE_GROQ về 0 để dùng local.

## Agent cục bộ

Đặt NETCONTROL_RELEASE_AGENT=1 và, nếu cần, NETCONTROL_OPENSSL_BIN tới OpenSSL. Sau khi dừng bản đang chạy, mở START với cùng tài khoản Windows. Launcher sinh CA và TLS riêng ở .local/demo/tls, ghép Agent PC-01 rồi mở kết nối HTTPS loopback mặc định 5274. Dùng Mission Control và chọn PC-01 để đọc telemetry. Khóa Agent nằm ở .local/demo/agent và được bảo vệ bằng DPAPI. Giữ cổng HTTPS và danh tính nhất quán sau khi ghép.

agent/windows.mjs và agent/windows-task.ps1 giữ luồng Agent thủ công và Task Scheduler. Pilot qua LAN cần chứng chỉ đúng tên máy, CA được quản trị viên duyệt và đăng ký thiết bị riêng. Bản nộp mặc định chỉ mở loopback. Không dùng chứng chỉ hoặc thông tin ghép đã tạo để chia sẻ ra ngoài.

## Lỗi thường gặp

- RUN_SETUP_FIRST hoặc thiếu dependency. Chạy SETUP.bat và kiểm npm ci.
- MARIADB_INITIALIZER_REQUIRED. Dùng bộ MariaDB đầy đủ dành cho Windows.
- EADDRINUSE hoặc PORT_IN_USE. Đổi cổng riêng của bản nộp hoặc kiểm bản cài đang giữ cổng.
- DEMO_QA_DATABASE_UNVERIFIED. Giữ data directory để kiểm tra, tạo bản cài ở thư mục mới.
- DEMO_TLS_GENERATION_FAILED. Kiểm tra OpenSSL và quyền ghi vào .local/demo.
- Không có mã QR chuyển tiền thật trong chế độ DEMO. Xác nhận trên giao diện Admin.
