# Nekori V3 · Mẫu thực hành

Git lưu mẫu `template.id` trong `broken_Template`. Tiền tố `broken_` loại mẫu khỏi bản build phát hành. Khi phát triển, [chép mẫu một lần](../../../docs/docs_vi.md#chạy-thử) sang `Template`. Sửa và kiểm thử trong `Template`, sau đó [đồng bộ về `broken_Template`](../../../docs/quickstart.md#sync-template-changes) trước khi commit. Git bỏ qua thư mục `Template`.

Các tác phẩm chữ, ảnh và bài thực hành WebView đi kèm chạy ngoại tuyến. Chỉ các tuỳ chọn URL mới cần tài nguyên của bạn. Xem [mã nguồn](index.ts) và [hướng dẫn tác giả V3](https://github.com/Yuneko-dev/NekoriAPI/tree/main/docs/v3).

## Bản đồ API để thực hành

| Phần               | Vị trí và thao tác                                                                                                                                     |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Khai báo           | `index.ts`: `definePlugin`, manifest V3, assets, quyền origin, ảnh request và `rateLimits` phụ thuộc cài đặt.                                          |
| Nạp nguồn          | `getSettings` đọc **overrides**, `resolveBaseUrl` chọn địa chỉ một lần; `getFilters`/`renderHomepage` dùng cài đặt đã giải quyết.                      |
| Đọc dữ liệu        | `search`, `details`, `getChapterPage`, `chapter`, `resolveUrl`; `utils.ts` giữ dữ liệu chung và phân trang sau lọc.                                    |
| Yêu cầu có kết quả | `HomepageAction`, `InputAutocomplete` dùng `events.handle`; gợi ý cho cả filter và setting.                                                            |
| Quan sát vòng đời  | `Ready`, `SettingChange`, `StorageChange` dùng `events.on`; không tự ghi lại cùng khoá đang quan sát.                                                  |
| Form               | `inputs.ts`: toàn bộ 14 `InputType`, nhóm lồng, gợi ý, giá trị mặc định và ba `SettingPersistence`.                                                    |
| Lưu trữ            | `get`, `get(..., true)`, `set` với mốc hết hạn tuyệt đối, `getAllKeys`, `delete`; vị trí đọc được xoá khi đổi địa chỉ.                                 |
| Mạng và lỗi        | `sample` dùng `ctx.fetch` + `ctx.signal`, `readSourceText` và `Error`; `utils.ts` báo lỗi tác phẩm/chương không tồn tại.                               |
| Thời gian và huỷ   | `delay(ms, signal)`, `yieldToHost(signal)` và `performance.now()` trong `sdk-examples.ts`; huỷ truyền ra host, không chuyển thành nội dung thành công. |
| WebView nguồn      | `webview-demo.ts`: phiên có thời hạn, init script, tải HTML/trang, JSON `args`, polling, evaluate, show/hide.                                          |
| Reader             | `webview/`: tài nguyên JS/CSS riêng; document-start nằm trong kết quả chapter, không phải WebView nguồn.                                               |

Các export còn lại như kiểu TypeScript, bộ kiểm tra schema/manifest, biên dịch quyền và operation scope phục vụ kiểm tra/tooling hoặc tích hợp host; plugin không cần tự dựng runtime hay gọi tất cả helper. `clearAll()` có trong storage SDK nhưng mẫu chỉ xoá đúng khoá mình sở hữu, không thêm nút xoá toàn bộ dữ liệu.

`contentType` có thứ tự fallback: kết quả chapter → hint của chương → hint tác phẩm → manifest → `Novel`. Mẫu trả giá trị tường minh cho bốn loại để dễ đối chiếu. `lang` được build suy ra từ thư mục `vietnamese`; `ContentWarning.Safe` khai báo tường minh, không coi giá trị bỏ trống là an toàn.

## Lỗi nguồn và nhường lượt chạy

Mở **Nhật ký mặt trăng → chương 3**: nhật ký thực thi `delay(20)` rồi `yieldToHost` và hiển thị thời gian bằng đồng hồ đơn điệu `performance.now()`. Đây là thời gian đo thực tế, không cam kết chính xác 20 ms. Cùng chương đó kiểm tra các `Response` HTTP 200/404/429 và HTML challenge **tạo trong bộ nhớ**, không tải trang thật; lỗi đã nhận diện được chuyển thành dòng chẩn đoán. Chỉ bài chẩn đoán bắt lỗi có chủ đích bằng `instanceof Error`; luồng đọc thật để lỗi truyền ra host.

Khi bật **Đọc chương từ URL văn bản**, `readSourceText` kiểm tra trạng thái HTTP trước khi đọc nội dung; lỗi giữ `status` và URL nếu có. Văn bản rỗng báo `Error` với thông báo cụ thể. Để thử lỗi hoàn toàn ngoại tuyến, gọi `details` với `/library/absent`, hoặc `chapter` với work `/library/sky` và path `/library/sky/absent` trong checker: mong đợi `Error` với thông báo cụ thể thay vì chương rỗng. Checkpoint mã V3 vẫn là kết quả tương tác có chính sách cấm cache/tải trước, không phải lỗi HTTP.

## Giới hạn yêu cầu mẫu

`index.ts` khai báo `rateLimits` cạnh `getSettings`. Bật **Giới hạn yêu cầu URL
mẫu** rồi nạp lại nguồn hoặc khởi động lại app. Cờ `requiresRestart: true` trong
`inputs.ts` để ứng dụng tự hiển thị lời nhắc theo ngôn ngữ giao diện.
`match` trả về số nguyên. Đường dẫn `/sample.txt` trên bất kỳ máy chủ nào
tốn 1 lượt, các đường dẫn khác trả về `0` để bỏ qua quy tắc. Mọi thao tác
dùng chung hàng đợi qua `ctx.fetch`, tối đa hai lần bắt đầu trong 1000 ms
và cách nhau ít nhất 250 ms. Mặc định tắt. Cài đặt mới có hiệu lực từ lần nạp sau.

Các số chỉ minh hoạ. Địa chỉ `.invalid` không có máy chủ thật. Để thử mạng,
nhập URL HTTPS của máy chủ bạn kiểm soát có đường dẫn `/sample.txt`, rồi bật
đọc từ mạng. Đường dẫn khác sẽ bỏ qua quy tắc này. `npm run test:template` kiểm tra bằng
dữ liệu cục bộ để xác minh yêu cầu và nội dung trả về. NekoriAPI kiểm tra giới hạn tần suất.
Không tạo bộ điều tiết riêng trong plugin hay Electron. Xem
[hợp đồng đầy đủ](../../../docs/docs_vi.md#mạng-và-webview-của-nguồn).

## Thumbnail và banner

Nhập URL ảnh HTTPS trong tuỳ chọn ảnh bìa để các chương trả `cover` và
`coverAspectRatio` lần lượt 1:1, 16:9, 2:3. Android mới có thể bật ảnh trong
cài đặt hiển thị danh sách chương; cần refresh mục lục để nhận ảnh mới.
Giống Mihon, app lấy tỷ lệ trung vị để các hàng trong danh sách có chiều rộng ảnh thống nhất.
Details cũng trả `banner` dùng cùng URL để kiểm tra contract, chưa có UI banner.
Xoá URL rồi refresh details trả `banner: null` để xoá banner trước đó; đây khác với việc bỏ trường. _Từ biển tới trời_ dùng `WorkStatus.Unknown` kèm `statusLabel: Ngoại truyện không định kỳ`. Tập 2 chỉ có `releaseLabel: Bản bổ sung, chưa công bố ngày`, không có `releasedAt`; các chương còn lại có thời điểm ISO chính xác. Không đổi nhãn chữ thành ngày giả.
URL ảnh bìa chỉ được giữ trong phiên. `coverAspectRatio` là chiều rộng chia chiều cao, không phải số pixel.

## Phòng thực hành WebView

Tác phẩm **Phòng thực hành WebView** dùng API nguồn `@nekori/webview` trong [webview-demo.ts](webview-demo.ts), độc lập với [webview/index.ts](webview/index.ts) chạy trong reader:

1. **DOM động và document-start**: `run`, inject trước khi tải, `loadHtml`, `waitFor` và `evaluate` có await. Mong đợi `siteSawEarly: true`, `early.state: loading`, `early.body: false` và nội dung tạo trễ.
2. **WASM**: compile module nhỏ từ bytes ngay trong WebView, không tải mạng; kết quả phải là `wasm: 42`.
3. **Xin mở, ẩn và mở lại cùng trang**: mở chương rồi chờ thông báo **Mở**. Android phải giữ nguyên màn hình cho tới khi bạn đồng ý; `show()` đang chờ, chưa có kết quả thành công. Bấm **Mở** (hoặc tự mở Browser → danh sách tab → nhóm tiện ích → Template → **Xem trang**). Trong trang, có thể Back rời Browser rồi tự mở lại tab để kiểm tra phiên còn sống. Bấm **Ẩn trang rồi yêu cầu mở lại**: trang bị che, chạy Promise 1,2 giây khi ẩn rồi xin mở lần hai. Đồng ý mở lại, thấy **Bước 2/2**, bấm **Hoàn tất và về Reader** rồi quay về Reader nếu host vẫn ở Browser. Kết quả thực phải có `clicks: 2`, `hiddenWork: true`, `interacted: true`; `token` thuộc cùng tài liệu, không tải lại. Toàn bộ hai lượt dùng chung thời hạn 120 giây; chờ đồng ý không gia hạn phiên.
4. **Tải trang HTTPS của bạn**: nhập URL trong cài đặt **Trang để thử WebView**; `load` chờ trang tải rồi trả title, URL cuối và độ dài DOM. Để trống sẽ chỉ hiện hướng dẫn.

5. **Tự tìm và tương tác với phiên ẩn**: mở chương rồi tự vào Browser → danh sách tab → nhóm tiện ích → Template → **Xem trang** trong 110 giây. Chương này không gọi `show()`, vì vậy không có đề nghị **Mở**. Trang giải thích nó đang chờ; bấm **Hoàn tất phiên ẩn**, về Reader xem `clicks: 1`, `hiddenWork: false`, `interacted: true`. Bài này kiểm tra khả năng chủ động xem phiên V3 còn sống; không phải lần đọc DOM nội bộ LNReader (vốn không được liệt kê).

Để thử **đóng rõ ràng**, chạy lại chương 3 hoặc 5 rồi bấm đóng tab tiện ích trong danh sách khi chương còn chờ. Mong đợi lỗi hủy (`WEBVIEW_USER_CANCELLED` ở tầng API), không có chương kết quả; tab và yêu cầu Mở biến mất. Back rời Browser không thay cho đóng tab. Để thử **hết hạn**, chạy chương 3 nhưng không đồng ý Mở; sau tối đa 120 giây tab/yêu cầu phải được dọn và chương báo lỗi. Bấm thông báo Mở cũ không được khôi phục phiên. Các lỗi/hủy được truyền ra host, không chuyển thành HTML thành công.

Các chương này đặt `noCache` và `noPrefetch`. Script là thân hàm JavaScript, nhận JSON qua `args`; không dùng `fn.toString()` trên Hermes.
`waitFor` truyền selector/prefix bằng JSON `args`, polling 50 ms và thời hạn 5 giây. Chương 4 thêm header `Accept-Language: vi`, chờ `load`; các trang HTML nội bộ chờ `domcontentloaded`. Giữ user agent mặc định; chỉ thêm `userAgent` vào `run` khi nguồn thật cần giá trị cụ thể, không giả lập trình duyệt cho bài ngoại tuyến.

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
- **Dọn dẹp:** cookie mẫu được xoá trong `finally` rồi `flush`, kể cả khi đọc cookie lỗi; mỗi `webview.run` tự đóng phiên khi xong, lỗi, huỷ hoặc hết hạn. Không lưu cookie hay giá trị mật khẩu vào nhật ký. Storage do host flush; không tạo bộ hẹn giờ tách rời để ghi sau khi thao tác kết thúc.
- **Script đầu tài liệu:** bật **Thử document-start**, mở mới một chương chữ và bấm **Ghi chú**. Trên WebView hỗ trợ sẽ thấy dòng “Đã chạy mã đầu tài liệu.” Script không chạy lại khi nối chương trong cùng tài liệu. Dùng một chương chưa lưu cache khi đối chiếu giữa tắt/bật; có thể mở chương 2 bằng mã V3.

Mẫu build **JavaScript**. Điểm tác phẩm có trong kết quả API; việc hiển thị/lưu điểm và phát video thật phụ thuộc ứng dụng hoặc thiết bị. Trước khi phát hành, chuyển bản sao `Template` ra ngoài `plugins/`, giữ nguyên `broken_Template` rồi build lại.
