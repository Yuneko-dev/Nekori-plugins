# Viết plugin V3 cho Nekori

[English](docs.md) · [Cài môi trường](../README.md#development) ·
[Hướng dẫn viết plugin NekoriAPI V3](https://github.com/Yuneko-dev/NekoriAPI/blob/main/packages/api/README.md#author-a-v3-plugin) ·
[Ví dụ hoàn chỉnh chạy ngoại tuyến](quickstart.md#write-an-offline-plugin) ·
[Bài thực hành bằng tiếng Việt](../plugins/vietnamese/broken_Template/README.md)

## Chạy thử

Dùng Node.js 24, Git, Corepack và npm. Chỉ cần clone kho plugin và chạy
`npm run setup` ở thư mục gốc. Lệnh này tự tải NekoriAPI và NekoriReader từ
GitHub theo hai commit `nekoriRevisions` trong [package.json](../package.json),
build trong `.nekori/` rồi cài và kiểm tra các gói. Khi chạy `npm run dev`
hoặc `npm run build`, Git dùng lại commit có sẵn hoặc tải đúng SHA còn thiếu
và build lại gói bị lệch. Nếu cần cài lại Reader, công cụ có thể chạy `npm ci`.
Hãy lưu các thay đổi trong `.nekori/` trước khi chuyển commit. `npm run check:pins`
chỉ kiểm tra. Dùng `npm run build` để tạo danh mục V3. Nếu chỉ
cần build như CI, thay `npm run setup` bằng `npm run setup:ci` để bỏ qua bước
tải Electron.

Kiểm tra `plugins/vietnamese/` trước. Nếu đã có thư mục `Template`, bỏ qua lệnh
`node -e` bên dưới. Nếu mẫu có tiền tố `broken_`, công cụ build bỏ qua nó. Chép
thư mục một lần để chạy các ví dụ `template.id`. Sửa và thử trong `Template`,
rồi [đồng bộ về `broken_Template`](quickstart.md#sync-template-changes) trước khi commit.
Khi build danh mục phát hành trên máy, chuyển `Template` ra ngoài `plugins/`.

```sh
npm run check:pins
node -e "require('node:fs').cpSync('plugins/vietnamese/broken_Template','plugins/vietnamese/Template',{recursive:true,force:false,errorOnExist:true})"
npm run dev
```

Trong Electron, chọn **Nekori V3 · Mẫu thực hành** (`template.id`). Tìm `trời`,
mở **Bầu trời tháng tư**, đọc chương 1 và bấm **Ghi chú**.
Để tạo plugin đơn giản, chép [mã Hello](quickstart.md#write-an-offline-plugin)
vào `plugins/english/Hello/index.ts`, đặt [icon.svg](../plugins/vietnamese/broken_Template/icon.svg)
cạnh nó và chạy lại `npm run dev`. Electron nạp bản JS đã build, không nạp trực
tiếp TypeScript. Không có chế độ thử riêng trên trình duyệt.

## Phân biệt SDK, host và reader

| Nơi chạy | Vai trò |
| --- | --- |
| Mã nguồn plugin | Import `definePlugin`, enum và kiểu từ **`@nekori/api/plugin`**. Dùng `export default definePlugin(…)`. Host truyền ngữ cảnh khi gọi hàm. |
| Host | **`@nekori/api`** cung cấp `init`, các thao tác với nguồn và chuẩn hoá danh mục. [Host Electron](../src/lib/v3-host.ts) cung cấp mạng, cookie, lưu trữ, WebView và thư viện. Nekori trên Android dùng host React Native/Hermes riêng. Mã plugin không tự khởi tạo runtime hay gọi RPC, `@nekori/api/react-native` hoặc các hàm liên kết với thiết bị. |
| Tài liệu reader | [NekoriReader](https://github.com/Yuneko-dev/NekoriReader) quản lý `window.nekori`, DOM và trình phát. `webview/index.ts` chạy ở đây và không nhận `ctx` của plugin. |

Kho này chỉ build **JavaScript V3**. Khi chuyển plugin dạng lớp cũ sang SDK V3,
đổi `site` thành `baseUrl`, đưa tên tệp vào `assets`, dùng `title` và `path`
cho tác phẩm/chương. Thay `popularNovels`, `searchNovels`, `parseNovel`,
`parsePage`, `parseChapter` theo bảng dưới. Android có thể đọc nguồn LNReader/V1/V2
qua bộ chuyển đổi nội bộ của API. Trình build và Electron chỉ nhận V3. Android
chạy mã nguồn trong Hermes không có giao diện; WebView riêng hiển thị chương.

## Thư mục và định danh

- Tạo `plugins/<ngôn ngữ>/<tên thư mục>/index.ts`. Chọn thư mục ngôn ngữ đang có
  hoặc ngôn ngữ SDK hỗ trợ. SDK xác định `lang` từ khai báo và tên thư mục.
  Thêm `broken_` trước tên thư mục plugin để tắt. Với nguồn sinh tự động, sửa
  bộ sinh trong `plugins/multisrc`.
- Khai báo `apiVersion: 3`, `id` duy nhất, `name`, `version` dạng `1.0.0`,
  `baseUrl` và `hostPermissions`. Tăng phiên bản khi thay đổi mã
  hoặc tài nguyên đã phát hành. Giữ nguyên ID, tên, ngôn ngữ và từng ký tự của
  `path` để tránh mất liên kết với dữ liệu đã lưu. Android xác định nguồn theo
  tên viết thường và ngôn ngữ, nhận cập nhật khi phần số của phiên bản tăng.
- Dùng enum SDK cho `defaultContentType` và `contentWarning`. Với ảnh bìa,
  `imageRequestInit` có thể khai báo header dạng chuỗi như `Referer`. Không có
  ảnh thì bỏ trường `cover`. Bỏ `outputTarget` hoặc chọn `OutputTarget.JavaScript`.
- Giữ import tương đối trong thư mục plugin. Các package được host cung cấp.
  Khi [đọc metadata](../scripts/plugin-build-utils.js), trình build thực thi mã
  CommonJS cục bộ, chỉ trả SDK thật cho `@nekori/api/plugin`, trả đối tượng rỗng
  cho các package khác, kiểm tra `module.exports.default` và tạo bộ điều phối.
  Chỉ gọi hàm của host bên trong thao tác cần dùng.

## Thao tác và kiểu kết quả

Cột trái là tên trên host và cờ CLI `--method`. Cột phải là mã cần viết trong
`definePlugin`. Host tự truyền ngữ cảnh, định danh và thông tin phiên.

| Host | Mã plugin |
| --- | --- |
| `homepage` | `renderHomepage(ctx)` trả danh sách nút. Dùng `HomepageType.Popular`, `Latest` hoặc `Custom` có `title` và `value` ổn định. |
| `homepageAction` | Trong đối số thứ hai của `definePlugin`, đăng ký `events.handle(NekoriEvents.HomepageAction, ({ ctx, action, page }) => …)` và trả một trang tác phẩm theo nút đã chọn. |
| `search` | `search({ ctx, query, filters, page })` trả một trang tác phẩm. Hỗ trợ tìm từ khoá với `filters: {}` và lọc không có từ khoá với `query: ''`. |
| `details` | `details({ ctx, path })` trả thông tin tác phẩm, `layout` và `chapters`. |
| `getChapterPage` | Với danh sách chia trang, `getChapterPage({ ctx, path, page })` trả `{ chapters }` theo đường dẫn tác phẩm và số trang. |
| `chapter` | `chapter({ ctx, work, path })` nhận `work` là đường dẫn tác phẩm và `path` là đường dẫn chương. Trả `ChapterResult`. |
| `resolveUrl` | `resolveUrl({ ctx, path, kind })` trả chuỗi URL để mở tác phẩm (`'work'`) hoặc chương (`'chapter'`). Host nhận `{ url }`. |
| `filters`, `settings` | `getFilters(ctx)` và `getSettings({ savedSettings, signal })` trả định nghĩa các trường nhập. Host nhận `{ definitions, values }`. |
| `filterSuggestions` | Đăng ký `NekoriEvents.InputAutocomplete` bằng `events.handle`, trả mảng các lựa chọn `{ label, value }`. |

Trang đầu là **1**. Lọc trước khi chia trang, trả `{ items, hasNextPage }` và
`totalPages` nếu biết. Khi hết dữ liệu, trả `{ items: [], hasNextPage: false }`.
Mỗi tác phẩm có `path`, `title`, có thể thêm `cover` và `contentType`. Phần chi
tiết có thể thêm `summary`, `authors`, `artists`, `genres`, `alternativeNames`,
`status`, `ratingOutOfFive` và `banner`. Dùng mảng cho tên tác giả, hoạ sĩ, tên
khác và thể loại. SDK nhận trường dữ liệu không có nghĩa là ứng dụng sẽ hiển thị.

Sắp chương từ cũ đến mới. Mỗi chương có `path`, `title`; có thể thêm `number`,
`releasedAt` dạng ISO, `scanlators`, `contentType`, `cover` và `coverAspectRatio`.
Nếu không chắc ngày phát hành thì bỏ qua. Không đổi `path` đã lưu khi đổi tên
miền. Chỉ ghép URL để gửi yêu cầu hoặc mở liên kết.

| `ChapterLayout` | Danh sách chương |
| --- | --- |
| `Flat` | Trả toàn bộ chương, không chia tập. |
| `Volume` | Trả toàn bộ chương, `page` trên chương là **nhãn tập**, ví dụ `Tập 2`. |
| `Paged` | Trả trang đầu cùng `totalPages` nguyên dương. Cho phép tải thẳng trang bất kỳ. |

Ví dụ: lưu nội dung sau vào `args.json` ở gốc kho. Mảng chứa tối đa một đối
tượng đầu vào; không tự truyền `ctx`.

```json
[{"path":"/library/moon","page":2}]
```

```sh
npm run check:plugins -- --plugin template.id --method getChapterPage --args-file args.json
```

Kết quả có chương `/library/moon/2` loại `video`. Nếu chưa đặt URL video, khi
đọc chương này sẽ gặp checkpoint. Xem thêm [cách chạy CLI](../README.md#debug-a-plugin).

## Bộ lọc, cài đặt, sự kiện và lưu trữ

[Mẫu khai báo](../plugins/vietnamese/broken_Template/inputs.ts) có văn bản, mật khẩu,
nhiều chuỗi, số, thanh trượt, ngày giờ, chọn nhiều, bao gồm/loại trừ, công tắc,
danh sách chọn, chọn một, màu, nhóm và đường phân cách. Dùng `key` ổn định,
`label` dễ hiểu, `InputType` và `defaultValue` đúng kiểu. Khi gọi API, dùng giá
trị thay vì nhãn. `MultiText` là mảng chuỗi, `XCheckbox` có dạng
`{ include: string[], exclude: string[] }`. Không bọc giá trị trong `{ type, value }`
như API cũ. [Giao diện](../src/lib/filter-utils.ts) chuyển dữ liệu lọc có trường
sang `search` ngay cả khi không nhập từ khoá. Để gợi ý, đặt `autocomplete: true`
cho Text hoặc MultiText và xét `kind`, `key`, `query` trong hàm xử lý.

Đọc `ctx.settings`. Dùng `SettingPersistence.Persistent` để giữ lâu dài, `Session`
cho phiên hiện tại hoặc `UntilUpdate` đến lần cập nhật. Trong Electron, đổi nguồn
sẽ đóng phiên trước; khi SHA-256 của JS đổi, các giá trị `UntilUpdate` được đặt
lại. Android xác minh cả mã và tài nguyên đã khai báo khi kích hoạt phiên bản.
`resolveBaseUrl({ defaultUrl, settings })` chọn địa chỉ lúc nạp nguồn. Nạp
lại nguồn sau khi đổi máy chủ. CLI nhận `--config FILE` với cấu hình theo ID.

Dùng `ctx.storage.get`, `set`, `delete`, `getAllKeys` cho dữ liệu riêng của nguồn.
`ctx.storage.set('lastRead', path, Date.now() + 30_000)` đặt mốc hết hạn tuyệt
đối theo mili giây. `events.handle` trả kết quả; `events.on` theo dõi `Ready`,
`SettingChange`, `StorageChange`. Tránh ghi lại chính khoá đang theo dõi. Cookie,
kho dữ liệu, cài đặt và bộ nhớ của trang web có vòng đời riêng.

## Mạng và WebView của nguồn

Để giới hạn tần suất theo nguồn, xem [quy tắc `ctx.fetch` của NekoriAPI](https://github.com/Yuneko-dev/NekoriAPI/blob/main/packages/api/README.md#limit-requests-made-with-ctxfetch)
và [ví dụ trong Template](../plugins/vietnamese/broken_Template/index.ts).

Truyền `ctx.signal` cho `ctx.fetch` và `delay`. Kiểm tra `response.ok` trước khi
đọc kết quả. Dùng `ctx.baseUrl` đã chọn như trong [Hako](../plugins/vietnamese/LNHako/index.ts).
[Danh sách import của ESLint](../eslint/rules.js) cho phép SDK V3 và module host.
[Các module Electron cung cấp](../src/lib/v3-host.ts): `cheerio`, `dayjs`,
`Parser` của `htmlparser2`, `urlencode`, `node-html-markdown`, `@nekori/utils`
và `@nekori/cookie`; API cung cấp `@nekori/webview`. V3 không cung cấp
`@libs/*`, `@nekori/aes`, `@nekori/pluginMetadata` hay `@nekori/plugin`.
Module không xác định sẽ cảnh báo và trả về `undefined`. Đối chiếu với host đích.
Ném `Error` thông thường và gán `status` dạng số cho lỗi HTTP. Trình kiểm tra
xem 401, 403, 429 và 503 là bị chặn, đồng thời nhận diện thông báo thử thách/đăng nhập.

Khai báo địa chỉ bổ sung như `https://media.example.invalid/*` trong
`hostPermissions` cho host có kiểm tra cookie và `origin` của chương. Electron
đặt `enforceHostPermissions: false`; Android cũng đang tắt kiểm tra tuỳ chọn này.
Danh sách này không giới hạn `fetch` thông
thường hay lưu lượng Chromium. Chỉ chạy mã tin cậy. `flush()` của `@nekori/cookie`
chỉ áp dụng cho cookie. Không đưa thông tin đăng nhập vào URL, log hoặc ví dụ.

Với trang động, nếu host hỗ trợ, import `{ webview }` từ `@nekori/webview`.
[Bài mẫu](../plugins/vietnamese/broken_Template/webview-demo.ts) dùng
`webview.run({ signal: ctx.signal, timeout: 20_000 }, async page => …)`. Đăng ký
`addInitScript` trước `load` hoặc `loadHtml`, chờ `waitFor` và `evaluate`, truyền
thân hàm dưới dạng chuỗi và tham số JSON. Dùng `show`/`hide` khi cần tương tác;
chỉ dùng `page` trong callback. `@libs/webview` được dành riêng cho host.

## Chương, reader và video

Khi thành công, trả `ChapterState.Ready`, `contentType` (`Novel`, `Image`,
`Mixed` hoặc `Video` trong `ContentType`) và `html`. Mã hoá ký tự đặc biệt khi
chèn văn bản và thuộc tính từ bên ngoài. `noCache` yêu cầu không dùng lại kết quả,
`noPrefetch` yêu cầu ngừng tải trước. Hai cờ này không tự cấm tải xuống. Đặt cờ
trên kết quả thay vì chèn vào HTML. Nếu cần người dùng thao tác, trả checkpoint:

```json
{"state":"checkpoint","message":"Chọn video trong cài đặt.","noCache":true,"noPrefetch":true}
```

Có thể kèm HTML tương tác. Trình kiểm tra báo `blocked` và [xuất EPUB](../src/hooks/useEpubExport.ts)
dừng lại. Không coi trang đăng nhập là nội dung chương đã đọc được.

Phân biệt WebView của nguồn, `injectDocumentStartJavaScript` của chương và
`assets.customJS` của reader. Electron chạy mã đầu tài liệu trước script HTML ở
trang chính tương ứng. Tải lại trang sẽ chạy lại mã, nối chương vào cùng tài liệu
thì không. Preview dùng `origin` làm địa chỉ cơ sở cho tài liệu dữ liệu. Kiểm tra
origin thực, khả năng chạy mã đầu trang, cookie, huỷ thao tác và phát video trên Android.

Xem [cách xử lý sự kiện cho cả chương nối thêm](../plugins/vietnamese/broken_Template/webview/index.ts).
Trong reader, dùng `window.nekori` và kiểu từ `@nekori/reader`.
[Host reader của Electron](../src/lib/reader-client.ts) hỗ trợ tải lại, sao chép,
báo lỗi và từ chối các lệnh chưa hỗ trợ. Không đóng gói thêm reader trong plugin.

Để phát trực tiếp, đặt `contentType: ContentType.Video` và thay URL minh hoạ
bằng địa chỉ phát được, đã mã hoá ký tự đặc biệt trong thuộc tính:

```html
<meta name="nekori-video-mode" content="direct">
<meta name="nekori-video-type" content="m3u8">
<meta name="nekori-video-url" content="https://media.example.invalid/live.m3u8">
```

[Preview](../src/lib/preview-document.ts) nhận `m3u8`, `mpd`, `video-file`, `iframe`.
Có thể thêm `nekori-video-poster`, `nekori-video-thumbnails`; phần tử có
`id="nekori-video-disable-progress"` tắt lưu tiến độ. So sánh [M3U](../plugins/multi/M3UPlayer/index.ts)
với [KKPhim](../plugins/vietnamese/KKPhim/webview/index.ts) dùng chế độ `lazy`,
kiểm tra `window.nekori.player` trước khi gọi `playHls`. Phát được trong Preview
không bảo đảm thiết bị hỗ trợ codec hoặc cho phép tải về. Android không tải
chương dùng DASH, DRM hoặc iframe.

## Tài nguyên, build và cài trên Android

`assets` và từng trường bên trong đều không bắt buộc. Bỏ `assets` nếu không có
tệp. CSS và JavaScript có thể khai báo riêng mà không cần icon. Nếu khai báo icon,
vẫn phải cung cấp tệp nguồn tương ứng.

| Khoá trong `assets` | Tệp nguồn | Khoá trong `assets` của danh mục |
| --- | --- | --- |
| `icon` | Tệp cùng tên cuối đường dẫn, cạnh `index.ts` | `iconUrl` |
| `customCSS` | Chép nguyên `webview/style.css` | `customCSSUrl` |
| `customJS` | Đóng gói `webview/index.ts` hoặc `index.js` thành IIFE ES2020 | `customJSUrl` |

Tên tệp đơn được đặt ở `public/static/src/<id>/<tên tệp>`. Đường dẫn tương đối
hợp lệ có `/` được giữ nguyên tính từ `public/static/`. Không dùng URL, `..`,
dấu gạch chéo ngược hoặc chuỗi truy vấn. [Build](../scripts/build-webviews.js)
báo lỗi nếu thiếu tệp, quên khai báo CSS/JS hoặc trùng nơi xuất dù chỉ khác chữ
hoa/thường. Tài nguyên CSS tham chiếu không được sao chép tự động.

```sh
npm run type-check
npm run build:full
npm run test:build
npm run test:checks
npm run test:webview
```

`build:full` kiểm tra phiên bản phụ thuộc, build reader, tạo lại multisrc, build
JS, tài nguyên và hai bản danh mục `.dist/index.json`, `.dist/index.min.json`.
`dev` và `check:plugins` cho phép bỏ qua nguồn chưa dùng SDK V3. Chạy bản build
đầy đủ để kiểm tra tất cả nguồn. Xem [kiểm tra CI](../README.md#build-and-verify).

[Danh mục](../scripts/v3-release.js) là mảng JSON. `url` là nơi tải JS,
`assets` chứa URL các tệp, `baseUrl` là website của nguồn. Khi thử qua LAN,
đặt `USER_CONTENT_BASE` trước khi tạo danh mục. Làm theo [lệnh phục vụ riêng các tệp cần thiết](quickstart.md#test-on-android).
Thêm URL đầy đủ kết thúc bằng `/.dist/index.min.json` vào kho JS của Nekori,
làm mới và cài nguồn. Không chia sẻ cả thư mục làm việc. `.js/entries.json` chỉ
dành cho Electron; kho `nekori/v1.0.0` cũ tách biệt với đích phát hành `nekori/v3`.
