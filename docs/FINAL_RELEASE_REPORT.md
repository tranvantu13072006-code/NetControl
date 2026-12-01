# Báo cáo phát hành NetControl Final

Ngày 30/11/2026. Bản nộp cho Đồ án Cơ sở 4 chạy cục bộ trên Windows với dữ liệu giả lập.

## Nguồn, checkpoint và phạm vi

Nguồn có thẩm quyền là Main tại E:\dacs4\netcontrol, HEAD 44b2f20116f37f0ddfe18e9db1cabe36549faed7 cùng working tree lúc đóng gói. Có 29 tệp tracked sửa, 205 untracked và 0 staged. Checkpoint NETCONTROL_PRE_SUBMISSION_20261130 trong netcontrol-runtime\checkpoints giữ 504 tệp mã nguồn, tài liệu và bằng chứng đã đối chiếu SHA-256. Checkpoint ghi HEAD và trạng thái Git riêng. G0.1 và AUTH_REFRESH được giữ theo hồ sơ.
 
Đối chiếu báo cáo 3.1, xác minh phục hồi AUTH_REFRESH 504 tệp và chính sách publicCatalogPolicy.js. Mục chờ công khai bảng giá trong báo cáo 3.1 đã được thay bằng quyết định ngày 30/11/2026. Mã hiện tại đọc công khai ba gói 5.000, 10.000, 20.000 đ và nước suối 10.000 đ khi còn bật. Số liệu hồi quy ở phần dưới từ đợt release này.

## Cấu trúc bản nộp

- Thư mục phát hành E:\dacs4\NetControl_Final. ZIP nguồn E:\dacs4\NetControl_Final.zip. Kích thước xấp xỉ 3 MiB. Số byte chính xác và SHA-256 theo biên bản ZIP bên ngoài để tránh tự tham chiếu.
- Giữ frontend, backend, agent, shared, assets, KB, schema, migration, lockfile, bộ test, giấy phép, script Windows và năm ảnh chọn lọc. RELEASE_MANIFEST.json ghi loại và SHA-256 theo đường dẫn.
- Dùng script release và datadir riêng; bỏ các entry point migration/provision cũ dành cho Main và cấu hình tham chiếu thư mục runtime cũ. Giữ phần provision thuần dùng bởi test. Gỡ proxy dev sang backend Main. Đổi vị trí tùy chọn Groq về .local trong bản cài.
- Không cần các prototype AI/UI, bản restore, checkpoint, QA cũ hoặc bản build trước để cài. Node_modules, caches, video, log lớn, .env, khóa, dữ liệu thật và tài liệu học thuật cá nhân nằm ngoài ZIP. Các ứng dụng Node.js, MariaDB, OpenSSL và browser là phụ thuộc cài riêng; npm ci lấy gói từ lockfile.
- Kiểm tra toàn bộ tệp đóng gói theo tên, đuôi, cấu trúc và mẫu bí mật. Bộ test chứa giá trị giả lập để kiểm parser, quyền và lỗi provider. Ảnh chọn từ kịch bản DEMO, chỉ có các tài khoản và bản ghi giả lập. Bản cài sinh mật khẩu, TLS, danh tính Agent và cấu hình DPAPI theo máy.

## Database và seed

VERIFIED trên MariaDB 10.4.32. Setup khởi tạo database netcontrol_final_demo bằng schema nền và thứ tự 002–014, 26 bảng InnoDB. 012 cung cấp Agent, 013 dành cho sổ handoff và 014 dùng cho Smart Support. Kiểm riêng tên, cổng và datadir để xác nhận đích. Setup đọc marker khi mở lại và giữ dữ liệu cũ. Nếu detect instance hoặc schema không khớp, dừng ở bước kiểm tra.

Seed cơ sở có PC-01 tới PC-30, ba gói tiêu chuẩn, 13 sản phẩm từ SQL chính thức và ba tài khoản giả lập với mật khẩu scrypt riêng. Virtual room 1.1.0 và KB chính thức đi cùng mã nguồn. Seed loại gói định giá theo cụm của QA. SCENARIO.bat thử hai lần, lần đầu tạo phiên đã kết thúc và một đơn DEMO, lần sau nhận diện cùng mã nghiệp vụ. Test hồi quy dùng netcontrol_final_test độc lập.

## Kiểm chứng độc lập

- VERIFIED npm ci cài mới 141 gói với Node.js 24.15.0 và npm 11.12.1 trong bản giải nén. Build Vite và kiểm KB đạt. Một số chunk vượt 500 kB minified theo cảnh báo của Vite.
- VERIFIED hồi quy backend 307 PASS, 1 SKIP, 0 FAIL. Skip là provision tạo schema tùy chọn ngoài quyền app test. Frontend 115 PASS, 0 FAIL. Test bao phủ transaction, truy cập, session/handoff, Agent protocol, fallback và geometry.
- VERIFIED START và CHECK trên cổng 5294 với DB 3374. Test dùng DB riêng cổng 3375. Agent PC-01 thực chạy trên cùng laptop, TLS control riêng cổng 5274. Ghép cặp tự sinh, có telemetry fresh. STOP quản lý tiến trình do launcher mở.
- VERIFIED Edge kiểm đăng ký, login, logout và đủ bốn giá công khai. Admin mở được bảng vận hành. Customer có timer thay đổi và hạn khớp snapshot server. Giỏ, đặt món, xác nhận DEMO qua checkbox, giao đơn, gia hạn đúng 30 phút, báo lag, nhắn Admin, lịch sử và thông báo hoạt động trong ca đại diện.
- VERIFIED chuyển PC-01 sang PC-02 với cùng mã phiên, giá và deadline. Tại Mission Control, mạng React Flow, 30 vị trí 2D và canvas Three.js đều tải.
- VERIFIED VTuu local với Groq tắt. Mascot cập nhật theo pointer, composer gửi câu hỏi, menu mở đủ món, đếm máy trống, đọc phiên đúng chủ. “Nhà vệ sinh ở đâu?” trả đúng vị trí theo phòng ảo và hiện thẻ bản đồ. Kiểm thêm đường đi từ PC-01, vạch tuyến, mở 3D, focus, về toàn phòng, đóng và đổi điểm đến. Customer giả Admin bị từ chối báo cáo doanh thu. Ảnh trong evidence.

## Giới hạn và bàn giao

- NOT TESTED ở đợt release này: Groq live, hai PC vật lý qua LAN/TLS, reboot với Task Scheduler và thanh toán ngân hàng thật. Giữ luồng tùy chọn Groq và Agent cùng mã nguồn và hướng dẫn.
- PARTIAL về phạm vi rộng: phép kiểm thử trình duyệt đại diện dùng Edge headless/SwiftShader. Các phép đo tải dài, zoom thật và hiệu năng trên GPU hoặc laptop khác chưa được nghiệm thu thêm. Quản lý tài khoản và danh mục giữ đúng phạm vi giao diện và quyền hiện có. Quy tắc phụ thu, bù giờ và hoàn tiền do Admin xử lý thủ công.
- Các lần ghi dùng datadir do release sở hữu. Main được đối chiếu lại bằng checkpoint và Git working tree. Launcher có định danh riêng theo đường dẫn thư mục.
- Cài bằng SETUP.bat. Mở START.bat. Dùng CHECK.bat accounts để đọc mật khẩu DEMO tại máy và CHECK.bat để kiểm readiness. Mở /admin, /client/PC-01 hoặc /admin/mission-control trên cổng mặc định 5174. STOP.bat dừng các dịch vụ của bản cài. Cấu hình riêng và lỗi thường gặp trong INSTALL.md.
- GO cho nộp ZIP nguồn và trình diễn học thuật trên cấu hình đã kiểm. NO-GO cho vận hành production dựa riêng vào kết quả này. Bản Word nộp riêng theo yêu cầu của trường. 
