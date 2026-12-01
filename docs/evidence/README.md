# Bằng chứng trình duyệt

Ảnh từ Edge chạy bản giải nén độc lập trên loopback 5294, dữ liệu giả lập, thanh toán DEMO và VTuu local.

- release-login.png ghi bảng giá công khai và màn xác thực Client.
- after-admin-order-confirmed.png ghi trạng thái sau khi Admin xác nhận DEMO.
- after-customer-transferred.png ghi phiên sau khi chuyển tới PC-02.
- mission-room-3d.png ghi Mission Control dùng Three.js.
- restroom-expanded-3d.png ghi đường đi trong phòng ảo từ phiên Customer tới nhà vệ sinh.

Kịch bản nghiệm thu dùng thao tác UI và một số event Socket.IO xác thực cho cấp/chuyển phiên và cập nhật giao món. Đối chiếu các phép ghi với schema DEMO sau khi kiểm port và datadir. WebGL trong kiểm thử này dùng Edge headless với SwiftShader.
