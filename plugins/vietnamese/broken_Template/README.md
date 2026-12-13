# Nekori V3 · Mẫu thực hành

`broken_Template` (`template.id`) bị loại khỏi danh mục mặc định. Làm theo [hướng dẫn chạy thử](../../../docs/docs_vi.md#chạy-thử) để chép mẫu thành `Template` trước khi build. Các tác phẩm chữ/ảnh và bài thực hành WebView đi kèm chạy ngoại tuyến. Chỉ các tuỳ chọn URL mới cần tài nguyên của bạn. Xem [mã nguồn](index.ts).

## Thumbnail và banner

Nhập URL ảnh HTTPS trong tuỳ chọn ảnh bìa để các chương trả `cover` và
`coverAspectRatio` lần lượt 1:1, 16:9, 2:3. Android mới có thể bật ảnh trong
cài đặt hiển thị danh sách chương; cần refresh mục lục để nhận ảnh mới.
Giống Mihon, app lấy tỷ lệ trung vị để các hàng trong danh sách có chiều rộng ảnh thống nhất.
Details cũng trả `banner` dùng cùng URL để kiểm tra contract, chưa có UI banner.
URL ảnh bìa chỉ được giữ trong phiên. `coverAspectRatio` là chiều rộng chia chiều cao, không phải số pixel.

## Phòng thực hành WebView

Tác phẩm **Phòng thực hành WebView** dùng API nguồn `@nekori/webview` trong [webview-demo.ts](webview-demo.ts), độc lập với [webview/index.ts](webview/index.ts) chạy trong reader:

1. **DOM động và document-start**: `run`, inject trước khi tải, `loadHtml`, `waitFor` và `evaluate` có await. Mong đợi `siteSawEarly: true`, `early.state: loading`, `early.body: false` và nội dung tạo trễ.
2. **WASM**: compile module nhỏ từ bytes ngay trong WebView, không tải mạng; kết quả phải là `wasm: 42`.
3. **Hiện, tương tác và ẩn**: WebView thật hiện ra; bấm **Tôi đã thử tương tác**. Nó ẩn đi, chạy thêm Promise và trả `interacted: true`. Đóng cửa sổ/Back thì hủy tác vụ. Thời hạn 120 giây.
4. **Tải trang HTTPS của bạn**: nhập URL trong cài đặt **Trang để thử WebView**; `load` chờ trang tải rồi trả title, URL cuối và độ dài DOM. Để trống sẽ chỉ hiện hướng dẫn.

Các chương này đặt `noCache` và `noPrefetch`. Script là thân hàm JavaScript, nhận JSON qua `args`; không dùng `fn.toString()` trên Hermes.

Khi thử API chưa commit, sửa mã trong `.nekori/api`, chạy `npm run setup:api` rồi **`npm run dev:local-api`**. Lệnh này cho phép dùng workspace API đã sửa; `npm run dev` bình thường và CI vẫn kiểm tra pin Git.

## Mở hoặc cài

- **Electron:** ở gốc `nekori-plugins`, chạy `npm run dev`, chọn **Nekori V3 · Mẫu thực hành**.
- **Nekori trên Android:** làm theo [ví dụ đưa danh mục lên mạng nội bộ](../../../docs/quickstart.md#test-on-android). Đặt `USER_CONTENT_BASE` rồi chạy `npm run build:full`. Chỉ phục vụ hai tệp danh mục, các gói JS hiện tại và tài nguyên đã khai báo. Thêm URL đầy đủ kết thúc bằng `/.dist/index.min.json` vào kho JS, làm mới và cài Template. Không dùng `localhost` của điện thoại. Không cần push.
- **Quan trọng với tuỳ chọn chỉ trong phiên:** vào **Nguồn**, mở plugin, rồi mở **Cài đặt từ màn hình nguồn đó**. Quay lại cùng nguồn để đọc. Mở Cài đặt riêng từ **Phần mở rộng** rồi thoát sẽ kết thúc phiên đó; mã và URL video không đi theo bạn sang phiên khác.

## Thử gì và mong đợi gì?

| Trong plugin        | Kết quả để đối chiếu                                                                                                                                                                                                                                                                                                                 |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Trang chủ           | **Đang nổi** có Phòng thực hành WebView và Bầu trời tháng tư ở trang đầu; **Mới nhất** đứng đầu là _Nhật ký mặt trăng_. Nút **Tác phẩm năm 2026** có ba tác phẩm năm 2026.                                                                                                                                                           |
| Tìm và lọc          | Tìm `trời` → hai tác phẩm; thêm tác giả `An` → chỉ _Bầu trời tháng tư_. Xoá từ khoá, chọn cách chia chương `volume` → chỉ _Từ biển tới trời_. Thể loại có chọn nhiều, bao gồm/loại trừ; tác giả và thẻ có gợi ý khi gõ.                                                                                                              |
| Cấu hình kệ         | Trong Cài đặt, chọn tác giả **Bình** cho kệ và bật **Hiện nút Kệ riêng**. Mở lại trang chủ: kệ chỉ có _Từ biển tới trời_. Trong Bộ lọc, **Năm của kệ** có thêm **Theo cấu hình Kệ riêng**. Các lựa chọn của kệ không ghi đè bộ lọc tìm kiếm.                                                                                         |
| Cài đặt và bộ lọc   | Mỗi màn hình có đủ 14 loại: văn bản, mật khẩu, nhiều chuỗi, số, thanh trượt, ngày giờ, chọn nhiều, bao gồm/loại trừ, công tắc, danh sách chọn, chọn một, màu, nhóm và đường phân cách. Thử gợi ý cả trong nhóm **Kệ riêng** của Cài đặt. Bật **Làm chậm…** rồi mở Bộ lọc hoặc tìm kiếm và quay lại khi đang tải để thử thao tác huỷ. |
| _Bầu trời tháng tư_ | Danh sách chương phẳng. Chương 1 có nút **Ghi chú** dùng JS/CSS của plugin. Chương 2 chặn đọc tới khi nhập mã mẫu **V3** trong Cài đặt cùng phiên. Mã chỉ minh hoạ, không phải đăng nhập.                                                                                                                                            |
| _Từ biển tới trời_  | Hai tập; tập 1 chỉ có ảnh, tập 2 là chữ – ảnh – chữ. Cả hai dùng origin được khai báo riêng; tập 1 không lưu cache, tập 2 không tải trước.                                                                                                                                                                                           |
| _Nhật ký mặt trăng_ | Danh sách chương chia ba trang. Chương 2 báo cần URL nếu chưa cấu hình video. Chọn **MP4, HLS, DASH hoặc trình phát nhúng** và nhập URL HTTPS đúng loại để thử phát. Chương 3 là **Nhật ký hoạt động**, không lưu cache và không tải trước.                                                                                          |

### Trạng thái, quyền và vòng đời

- **Nhật ký hoạt động:** sau khi đọc một chương chữ hoặc đổi cài đặt, mở lại _Nhật ký mặt trăng_ → chương 3. Kiểm tra địa chỉ nguồn, số lần `Ready`, **tên** cài đặt vừa đổi và thay đổi bộ nhớ; vị trí chương chữ mẫu hết hạn sau 30 giây. Nhật ký không hiển thị mật khẩu/cookie. Chọn địa chỉ **Dự phòng** rồi khởi động lại App để thấy `resolveBaseUrl` đổi địa chỉ, không đổi giữa phiên.
- **Lưu tuỳ chọn:** màu tiêu đề được giữ qua lần mở lại. Mã và URL video chỉ giữ trong phiên. Tuỳ chọn hướng dẫn chỉ đặt lại khi cập nhật plugin (không phải khi đóng và mở lại app). Để thử cập nhật cần hai bản của cùng `template.id` có số phiên bản tăng dần.
- **Cookie và mạng:** bật thử cookie, rồi mở chương nhật ký để ghi, đọc lại và xoá đúng cookie mẫu trên `media.example.invalid`; không cần đăng nhập hay kết nối website thật. Có thể nhập URL HTTPS **văn bản thuần** do bạn kiểm soát rồi bật đọc từ mạng; để trống thì đường dẫn `.invalid/sample.txt` không có dữ liệu thật. `hostPermissions` không giới hạn `fetch` thông thường. Electron hiện tắt kiểm tra quyền tuỳ chọn đối với cookie và origin tường minh. Không dùng URL chứa bí mật.
- **Script đầu tài liệu:** bật **Thử document-start**, mở mới một chương chữ và bấm **Ghi chú**. Trên WebView hỗ trợ sẽ thấy dòng “Đã chạy mã đầu tài liệu.” Script không chạy lại khi nối chương trong cùng tài liệu. Dùng một chương chưa lưu cache khi đối chiếu giữa tắt/bật; có thể mở chương 2 bằng mã V3.

Mẫu build **JavaScript**. Điểm tác phẩm có trong kết quả API; việc hiển thị/lưu điểm và phát video thật phụ thuộc ứng dụng hoặc thiết bị. Trước khi phát hành, chuyển bản sao `Template` ra ngoài `plugins/`, giữ nguyên `broken_Template` rồi build lại.
