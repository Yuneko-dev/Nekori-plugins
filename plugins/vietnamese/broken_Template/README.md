# Một plugin mẫu Nekori V3

Đứng ở thư mục gốc `nekori-plugins` và chạy `node scripts/test-v3-template.mjs`.
Bài thử biên dịch và nạp mẫu trong bộ nhớ với API V3 thật, thay cookie và HTTP bằng dữ liệu giả. Không đổi tên thư mục, không sửa catalogue và không gọi trang web.

Mẫu đang tắt và không nằm trong catalogue. Để thử trong Electron, đổi tên thư mục thành `Template` rồi chạy `npm run dev` và chọn **Nekori V3 · Mẫu thực hành**. Sau `npm run build:full`, chạy `node scripts/test-v3-template.mjs --built` để kiểm tra bản JS đã build. Trước khi phát hành, đổi tên lại thành `broken_Template` và build lại.

Khi tạo nguồn riêng, thay ID, tên, địa chỉ và dữ liệu mẫu. Tăng `version` theo SemVer khi phát hành; không dùng lại ID của mẫu.

## Thử theo thứ tự

1. **Trang chủ:** so sánh Đang nổi, Mới nhất và Tác phẩm năm 2026. `renderHomepage` trả nút; `HomepageAction` nhận `type` và `value` với nút riêng. Chỉ khai báo nút nguồn thực sự có.
2. **Tìm kiếm:** thử “trời”, sau đó thêm tác giả “An”. Xoá từ khoá, chọn cách chia chương `volume` để tìm riêng bằng bộ lọc. `search` nhận cả hai; không cần giả lập nút lọc bằng thẻ trang chủ. Xem 14 loại trường trong `inputs.ts` và gợi ý `FilterAutocomplete` trong `index.ts`.
3. **Bầu trời tháng tư:** danh sách phẳng, chương chữ và nút Ghi chú từ JS/CSS trình đọc. Chương 2 trả `checkpoint` cho tới khi nhập mã **V3**. Mã mẫu chỉ minh hoạ ô ẩn ký tự, không phải xác thực.
4. **Từ biển tới trời:** hai tập, một chương ảnh và một chương xen chữ/ảnh. Origin tường minh phải là origin HTTP(S) chính xác, không kèm đường dẫn. `null` giữ mặc định của host.
5. **Nhật ký mặt trăng:** mỗi trang có một chương. Có thể gọi thẳng trang 2 qua `getChapterPage`. Chương video dùng chỉ thị `video-file` khi đã nhập URL MP4 HTTPS của bạn; không cung cấp URL thì trả thông báo thay vì tải video. Không nhập liên kết chứa bí mật.
6. **Cài đặt:** màu tiêu đề lưu lâu dài; tuỳ chọn hướng dẫn đặt lại sau khi cập nhật; mã và URL video chỉ dùng trong phiên. Đổi địa chỉ dự phòng rồi khởi động lại để xem `resolveBaseUrl` chốt địa chỉ mới. `Ready` chạy sau khi nạp thành công, còn `SettingChange` và `StorageChange` quan sát thay đổi sau khi lưu. Không ghi ngược vào khoá đang theo dõi.
7. **Tích hợp tuỳ chọn:** để tắt API mẫu khi dùng bình thường. Bài thử bật nó để minh hoạ `@nekori/cookie`, `ctx.fetch`, `ctx.signal` và cách hiển thị văn bản an toàn. Các tên miền `.invalid` chỉ dành cho mock. Cookie và origin chương cần đúng quyền; fetch thông thường không bị giới hạn bởi `hostPermissions`. Địa chỉ gốc và địa chỉ đã phân giải hợp lệ được cấp quyền mặc định.
8. **Document-start:** chỉ bật trên host có hỗ trợ. Đoạn mã đầu tài liệu khác với `webview/index.ts` và không chạy lại khi nối chương cùng tài liệu. Host không hỗ trợ sẽ từ chối payload, không giả lập bằng cách chạy JS muộn.

Mẫu chỉ build JavaScript. HBC và API WebView headless không thuộc ví dụ này. Bài thử xác minh dữ liệu trả về, không khẳng định đã phát video hay chạy trên thiết bị Android.

Kiểm tra riêng TypeScript cho mẫu:

```sh
npx tsc -p plugins/vietnamese/Template
npx tsc -p plugins/vietnamese/Template/webview
```
