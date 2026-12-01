# Trình diễn NetControl

Mở START.bat, dùng CHECK.bat accounts để đọc thông tin đăng nhập. Tách cửa sổ Admin và Customer để quan sát sự kiện. Trên máy lần đầu, các phiên còn trống. Chỉ thực hiện trong instance DEMO.

1. Mở Client PC-01. Xem giá 30 phút 5.000 đ, 1 giờ 10.000 đ, 2 giờ 20.000 đ và nước suối 10.000 đ. Mở thẻ Đăng ký, nhập một tài khoản giả lập mới hoặc quay lại và dùng demo_customer.
2. Đăng nhập Admin bằng demo_admin. Khi Client PC-01 có Customer kết nối, mở Phiên & chuyển máy, chọn Customer và gói 30 phút. Xác nhận cấp phiên.
3. Theo dõi timer giảm ở Client. Tải lại trang với cùng thông tin xác thực để đối chiếu thời gian còn lại.
4. Tại Dịch vụ, thêm nước suối, xem giỏ rồi đặt món. Tại Admin, mở đơn, chọn xác nhận **DEMO**, nhận đơn rồi cập nhật đã giao.
5. Tại Client, tạo yêu cầu Gia hạn 30 phút. Kiểm tra thời hạn trước duyệt, rồi xác nhận ở Admin và đối chiếu thời gian cộng.
6. Tại Hỗ trợ, bấm báo sự cố và trao đổi với nhân viên. Tại Admin, xử lý sự cố. Đăng nhập cùng Customer ở Client PC-02, sau đó chuyển phiên sang PC-02 từ Admin. Đối chiếu ID phiên và hạn. Xem sự kiện ở thông báo và lịch sử.
7. Mở Mission Control. Chuyển Mạng 2D, Phòng máy 2D và Phòng máy 3D. Chọn máy, xoay camera. Nếu đã bật Agent, xem tín hiệu thiết bị PC-01.
8. Mở VTuu. Quan sát phản hồi mascot khi di chuyển chuột. Thử “Menu có gì?”, “Còn bao nhiêu máy trống?” và “Phiên của tôi còn mấy phút?”.
9. Trong Client đang có phiên, hỏi “Nhà vệ sinh ở đâu?”. Chọn xem bản đồ 3D và đối chiếu đường đi từ máy của mình tới tiện ích trong phòng ảo. Khi chưa có phiên, thẻ có thể chỉ đánh dấu đích.
10. Hỏi doanh thu dưới vai trò Customer rồi thử cùng ý định ở Admin. Customer chỉ đọc dữ liệu phù hợp với quyền. Admin tra số liệu DEMO đã ghi. Chốt phiên thử sau khi hoàn thành.

Các bước 2–6 là kịch bản nghiệp vụ tùy chọn. Chúng tạo dữ liệu thử bằng đúng các thao tác của sản phẩm. Sau cài đặt, seed gốc chỉ có máy, gói, món, tài khoản giả lập và FAQ.

Muốn có lịch sử mẫu ngay, dừng START rồi chạy SCENARIO.bat. Kịch bản thêm một phiên đã kết thúc, một đơn nước đã giao và một sự kiện thu tiền mặt DEMO cho demo_guest. Chạy lại giữ nguyên bản ghi và báo SCENARIO_ALREADY_LOADED.
