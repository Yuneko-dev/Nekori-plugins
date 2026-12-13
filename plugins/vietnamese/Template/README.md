# Nekori V3 · Mẫu thực hành

`Template` (`template.id`) là plugin V3 bình thường trong Electron Dev Client, không phải bộ kiểm thử riêng. Ba tác phẩm và nội dung chữ/ảnh đi kèm chạy ngoại tuyến. Chỉ các tuỳ chọn URL mới cần tài nguyên của bạn.

## Mở hoặc cài

- **Electron:** ở gốc `nekori-plugins`, chạy `npm run dev`, chọn **Nekori V3 · Mẫu thực hành**.
- **Nekori Dev trên điện thoại:** tạo catalogue bằng URL gốc mà điện thoại truy cập được. Đặt biến môi trường USER_CONTENT_BASE rồi chạy npm run build:manifest. Nếu dùng LAN, chỉ phục vụ thư mục chứa các tệp build: .dist/index.min.json, .js/plugins và public/static; không phục vụ cả checkout hoặc .env. Thêm URL đầy đủ /.dist/index.min.json vào kho JS, làm mới và cài Template. Không dùng localhost của điện thoại hay catalogue plugins.min.json của V2. Không cần push.
- **Quan trọng với tuỳ chọn chỉ trong phiên:** vào **Nguồn**, mở plugin, rồi mở **Cài đặt từ màn hình nguồn đó**. Quay lại cùng nguồn để đọc. Mở Cài đặt riêng từ **Phần mở rộng** rồi thoát sẽ kết thúc phiên đó; mã và URL video không đi theo bạn sang phiên khác.

## Thử gì và mong đợi gì?

| Trong plugin | Kết quả để đối chiếu |
| --- | --- |
| Trang chủ | **Đang nổi** có hai tác phẩm ở trang đầu; **Mới nhất** đứng đầu là *Nhật ký mặt trăng*. Nút **Tác phẩm năm 2026** chỉ có hai tác phẩm năm 2026. |
| Tìm và lọc | Tìm `trời` → hai tác phẩm; thêm tác giả `An` → chỉ *Bầu trời tháng tư*. Xoá từ khoá, chọn cách chia chương `volume` → chỉ *Từ biển tới trời*. Thể loại có chọn nhiều, bao gồm/loại trừ; tác giả và thẻ có gợi ý khi gõ. |
| Cấu hình kệ | Trong Cài đặt, chọn tác giả **Bình** cho kệ và bật **Hiện nút Kệ riêng**. Mở lại trang chủ: kệ chỉ có *Từ biển tới trời*. Trong Bộ lọc, **Năm của kệ** có thêm **Theo cấu hình Kệ riêng**. Các lựa chọn của kệ không ghi đè bộ lọc tìm kiếm. |
| Cài đặt và bộ lọc | Mỗi màn hình có đủ 14 loại: văn bản, mật khẩu, nhiều chuỗi, số, thanh trượt, ngày giờ, chọn nhiều, bao gồm/loại trừ, công tắc, danh sách chọn, chọn một, màu, nhóm và đường phân cách. Thử gợi ý cả trong nhóm **Kệ riêng** của Cài đặt. Bật **Làm chậm…** rồi mở Bộ lọc hoặc tìm kiếm và quay lại khi đang tải để thử thao tác huỷ. |
| *Bầu trời tháng tư* | Danh sách chương phẳng. Chương 1 có nút **Ghi chú** dùng JS/CSS của plugin. Chương 2 chặn đọc tới khi nhập mã mẫu **V3** trong Cài đặt cùng phiên. Mã chỉ minh hoạ, không phải đăng nhập. |
| *Từ biển tới trời* | Hai tập; tập 1 chỉ có ảnh, tập 2 là chữ – ảnh – chữ. Cả hai dùng origin được khai báo riêng; tập 1 không lưu cache, tập 2 không tải trước. |
| *Nhật ký mặt trăng* | Danh sách chương chia ba trang. Chương 2 báo cần URL nếu chưa cấu hình video. Chọn **MP4, HLS, DASH hoặc trình phát nhúng** và nhập URL HTTPS đúng loại để thử phát. Chương 3 là **Nhật ký hoạt động**, không lưu cache và không tải trước. |

### Trạng thái, quyền và vòng đời

- **Nhật ký hoạt động:** sau khi đọc một chương chữ hoặc đổi cài đặt, mở lại *Nhật ký mặt trăng* → chương 3. Kiểm tra địa chỉ nguồn, số lần `Ready`, **tên** cài đặt vừa đổi và thay đổi bộ nhớ; vị trí chương chữ mẫu hết hạn sau 30 giây. Nhật ký không hiển thị mật khẩu/cookie. Chọn địa chỉ **Dự phòng** rồi khởi động lại App để thấy `resolveBaseUrl` đổi địa chỉ, không đổi giữa phiên.
- **Lưu tuỳ chọn:** màu tiêu đề được giữ qua lần mở lại. Mã và URL video chỉ giữ trong phiên. Tuỳ chọn hướng dẫn chỉ đặt lại khi cập nhật plugin (không phải khi đóng và mở lại app). Để thử cập nhật cần hai bản của cùng `template.id` có số phiên bản tăng dần.
- **Cookie và mạng:** bật thử cookie, rồi mở chương nhật ký để ghi, đọc lại và xoá đúng cookie mẫu trên `media.example.invalid`; không cần đăng nhập hay kết nối website thật. Có thể nhập URL HTTPS **văn bản thuần** do bạn kiểm soát rồi bật đọc từ mạng; để trống thì đường dẫn `.invalid/sample.txt` không có dữ liệu thật. Nguồn không giới hạn `fetch` thông thường theo `hostPermissions`; quyền chỉ áp dụng cho cookie và origin tường minh. Tuỳ chọn URL ảnh bìa dùng chung cho danh sách, tác phẩm và chương. Không dùng URL chứa bí mật.
- **Script đầu tài liệu:** bật **Thử document-start**, mở mới một chương chữ và bấm **Ghi chú**. Trên WebView hỗ trợ sẽ thấy dòng “Đã chạy mã đầu tài liệu.” Script không chạy lại khi nối chương trong cùng tài liệu. Dùng một chương chưa lưu cache khi đối chiếu giữa tắt/bật; có thể mở chương 2 bằng mã V3.

Mẫu build **JavaScript**. HBC, WebView headless và adapter V1/V2 không phải tính năng của plugin mẫu này. Điểm tác phẩm có trong kết quả API; việc hiển thị/lưu điểm và phát video thật phụ thuộc ứng dụng hoặc thiết bị. Khi phát hành, bạn có thể tự đổi tên thư mục thành `broken_Template` để loại khỏi catalogue.
