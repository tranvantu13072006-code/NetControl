# NetControl Final

NetControl quản lý phòng máy Internet theo mô hình Client–Server. Bản nộp học thuật chạy trên một laptop Windows với MariaDB riêng và thanh toán **DEMO**. Phòng ảo gồm 30 vị trí thuộc ba khu A, B và C.

- **Customer** đăng ký, đăng nhập, xem thời gian phiên, đặt món, gia hạn, báo sự cố và trao đổi với Admin.
- **Admin** theo dõi máy, quản lý phiên, chuyển máy, duyệt gia hạn và xác nhận thu tiền DEMO. Mission Control có mạng 2D, mặt bằng 2D và phòng 3D.
- **VTuu** tra cứu tiếng Việt theo quyền, dùng dữ kiện thời điểm truy vấn. Sơ đồ tiện ích dùng bố cục phòng chung. Windows Agent tùy chọn báo trạng thái thiết bị qua TLS.

React và Vite xây dựng giao diện. Node.js và Express phục vụ bản build và API. Socket.IO đồng bộ phiên và thông báo. MariaDB lưu dữ liệu nghiệp vụ. React Flow và Three.js biểu diễn topology và phòng máy.

## Bắt đầu

1. Giải nén cả thư mục. Cài Node.js 24.5 trở lên và chuẩn bị bộ MariaDB Windows có trình khởi tạo data directory theo [INSTALL.md](INSTALL.md).
2. Chạy SETUP.bat một lần. Chạy CHECK.bat accounts trong terminal để lấy mật khẩu DEMO do máy vừa sinh.
3. Mở START.bat và giữ cửa sổ chạy. CHECK.bat báo kết nối, schema và các cờ đang dùng.
4. Mở Admin ở http://127.0.0.1:5174/admin và Client ở http://127.0.0.1:5174/client/PC-01. Mission Control ở http://127.0.0.1:5174/admin/mission-control.
5. Dùng STOP.bat để dừng. Giữ thư mục .local để dùng lại dữ liệu đã tạo.

Tài khoản demo_admin dành cho Admin. demo_customer và demo_guest dành cho Customer. Mật khẩu khác nhau theo lần khởi tạo. Xem [kịch bản trình diễn](DEMO_GUIDE.md) và [báo cáo kiểm chứng](docs/FINAL_RELEASE_REPORT.md).

VTuu chạy bằng bộ quy tắc và công cụ đọc dữ liệu khi không có Groq. Hình học phòng thuộc mô hình học thuật. Nghiệm thu hai máy vật lý qua LAN và đối soát ngân hàng thật cần quy trình riêng.
