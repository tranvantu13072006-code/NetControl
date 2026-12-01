# NetControl — Bộ ảnh menu (13 sản phẩm)

Bộ ảnh minh họa được tạo mới bằng AI và cắt/chuẩn hóa thành **600 × 600 px WebP** cho giao diện menu NetControl.

## Cài đặt

Đặt các tệp WebP trong `frontend/public/menu1/`.

Các URL tĩnh tương ứng là `/menu1/mi-ly.webp`, `/menu1/banh-mi.webp` ... Xem `manifest.json` để đối chiếu.

## Lưu ý kỹ thuật

- Ảnh dùng để minh họa/demonstration, **không phải hình chụp sản phẩm hoặc bao bì chính thức**. Logo/chữ trên bao bì có thể không chính xác. Với món có thương hiệu hoặc tên sản phẩm cụ thể, nên thay bằng ảnh được phép sử dụng đúng SKU trước khi triển khai thương mại.
- Không tự động gán sản phẩm từ thứ tự trong cơ sở dữ liệu: Codex cần đối chiếu product ID, tên và đường dẫn ảnh đang được sử dụng.
- Không thay đổi tên món, giá, SKU, trạng thái bán, đơn hàng hoặc thanh toán khi tích hợp ảnh.
- Phù hợp `<img loading="lazy" decoding="async">`; món ăn có thể dùng `object-fit: cover`, chai/lon cân nhắc `contain`.
- Các file WebP đã được tạo sẵn, không cần thêm bước đổi định dạng.

## Danh sách

- 1. Mì ly: `mi-ly.webp`
- 2. Bánh mì: `banh-mi.webp`
- 3. Xúc xích: `xuc-xich.webp`
- 4. Bánh bao: `banh-bao.webp`
- 5. Snack: `snack.webp`
- 6. Cơm cuộn: `com-cuon.webp`
- 7. Nước suối: `nuoc-suoi.webp`
- 8. Trà đóng chai: `tra-dong-chai.webp`
- 9. Coca-Cola: `coca-cola.webp`
- 10. Pepsi: `pepsi.webp`
- 11. Sting: `sting.webp`
- 12. Cà phê lon: `ca-phe-lon.webp`
- 13. Nước tăng lực: `nuoc-tang-luc.webp`
