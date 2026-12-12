import {
  ChapterLayout,
  ChapterState,
  ContentType,
  ContentWarning,
  type Context,
  definePlugin,
  HomepageType,
  NekoriEvents,
  OutputTarget,
  WorkStatus,
} from '@nekori/api/plugin';
import { get as getCookies } from '@nekori/cookie';

import { authors, filters, genres, settings } from './inputs';
import {
  books,
  chapters,
  escapeHtml,
  filterBooks,
  findBook,
  pageOf,
} from './utils';

// Mẫu chạy ngoại tuyến mặc định. Xem README.md để thử ngay mà không xuất bản.
const baseUrl = 'https://books.example.invalid';
const mediaOrigin = 'https://media.example.invalid';
const illustration =
  '<img alt="Núi trong sương" src="data:image/svg+xml,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 160"><rect width="360" height="160" fill="#c5ecdf"/><circle cx="262" cy="46" r="22" fill="#ffca72"/><path d="M0 146 116 38 185 104 222 74 360 160H0" fill="#087770"/></svg>',
  ) +
  '">';

function checkpoint(message: string) {
  return {
    state: ChapterState.Checkpoint,
    message,
    noCache: true,
    noPrefetch: true,
  } as const;
}

// Nhánh tuỳ chọn: test dùng host giả. Không in hoặc lưu giá trị cookie.
async function sample(ctx: Context) {
  if (!ctx.settings.remote)
    return 'Một buổi sáng, mặt trời nhô lên sau dãy núi.';
  const cookies = await getCookies(ctx.baseUrl);
  const response = await ctx.fetch(ctx.baseUrl + '/sample.txt', {
    signal: ctx.signal,
    headers: {
      'Accept-Language': cookies.locale?.value === 'vi' ? 'vi' : 'en',
    },
  });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  return response.text();
}

export default definePlugin(
  {
    apiVersion: 3,
    id: 'template.id',
    name: 'Nekori V3 · Mẫu thực hành',
    version: '1.0.2',
    baseUrl,
    // Hai địa chỉ base hợp lệ đã được cấp quyền. Chỉ thêm origin ngoài hai địa chỉ đó.
    // Áp dụng cho cookie và origin chương, không phải danh sách chặn fetch thông thường.
    hostPermissions: [mediaOrigin + '/*'],
    assets: {
      icon: 'icon.svg',
      customJS: 'reader.js',
      customCSS: 'reader.css',
    },
    imageRequestInit: { headers: { Referer: baseUrl } },
    defaultContentType: ContentType.Novel,
    contentWarning: ContentWarning.Safe,
    outputTarget: OutputTarget.JavaScript,

    async getSettings() {
      return settings;
    },
    async resolveBaseUrl({ defaultUrl, settings }) {
      // Gọi một lần khi nạp thành công, không đổi địa chỉ giữa phiên.
      return settings.site === 'mirror'
        ? 'https://mirror.example.invalid'
        : defaultUrl;
    },
    async getFilters() {
      // Có thể thay danh mục cục bộ bằng dữ liệu từ ctx.fetch ở nguồn thật.
      return filters();
    },
    async renderHomepage() {
      return [
        { type: HomepageType.Popular },
        { type: HomepageType.Latest },
        {
          type: HomepageType.Custom,
          value: '2026',
          title: 'Tác phẩm năm 2026',
        },
      ];
    },
    search({ query, filters, page }) {
      return pageOf(filterBooks(query, filters), page);
    },
    details({ ctx, path }) {
      const book = findBook(path);
      const rows = chapters(book);
      const info = {
        path,
        title: book.title,
        authors: [book.author],
        artists: ['Minh'],
        alternativeNames: ['Thư viện mẫu · ' + book.title],
        genres: book.genres,
        status: WorkStatus.Completed,
        ratingOutOfFive: book.rating,
        summary: ctx.settings.tips
          ? 'Thử bộ lọc, chuyển tập và đổi màu trong Cài đặt.'
          : 'Tác phẩm mẫu.',
      };
      // page là nhãn tập; totalPages chỉ dành cho nguồn chia trang thực sự.
      if (book.layout === ChapterLayout.Paged)
        return {
          ...info,
          layout: book.layout,
          totalPages: rows.length,
          chapters: rows.slice(0, 1),
        };
      return { ...info, layout: book.layout, chapters: rows };
    },
    getChapterPage({ path, page }) {
      // Trang n phải đọc trực tiếp được, không phụ thuộc đã mở trang n-1.
      const book = findBook(path);
      const row = chapters(book)[page - 1];
      if (book.layout !== ChapterLayout.Paged || !row)
        throw new Error('Trang chương không hợp lệ');
      return { chapters: [row] };
    },
    async chapter({ ctx, path, work }) {
      const book = findBook(work);
      const row = chapters(book).find(chapter => chapter.path === path);
      if (!row) throw new Error('Chương không thuộc tác phẩm này');
      const state = ChapterState.Ready;
      const contentType = row.contentType;
      if (contentType === ContentType.Video) {
        // Không tự tải video bên ngoài. Nhập URL thử nghiệm trong Cài đặt.
        const clip = String(ctx.settings.clip).trim();
        if (!clip) return checkpoint('Hãy nhập URL MP4 mẫu trong Cài đặt.');
        const url = new URL(clip);
        if (url.protocol !== 'https:' || url.username || url.password)
          throw new Error('Cần URL HTTPS không có thông tin đăng nhập');
        return {
          state,
          contentType,
          noPrefetch: true,
          noCache: true,
          html: [
            '<meta name="nekori-video-mode" content="direct">',
            '<meta name="nekori-video-type" content="video-file">',
            '<meta name="nekori-video-url" content="' +
              escapeHtml(url.href) +
              '">',
          ].join(''),
        };
      }
      if (
        contentType === ContentType.Image ||
        contentType === ContentType.Mixed
      ) {
        const html =
          contentType === ContentType.Image
            ? illustration
            : '<p>Mặt trời lên.</p>' + illustration + '<p>Sương dần tan.</p>';
        return { state, contentType, origin: mediaOrigin, html };
      }
      // Đây chỉ là minh hoạ ô Password + checkpoint, không phải xác thực.
      const gated = book.layout === ChapterLayout.Flat && row.number === 2;
      if (gated && ctx.settings.code !== 'V3')
        return checkpoint('Nhập mã mẫu V3 trong Cài đặt.');
      const text = await sample(ctx);
      ctx.storage.set('lastRead', path, Date.now() + 60 * 60 * 1000);
      return {
        state,
        contentType,
        origin: null,
        noCache: gated || Boolean(ctx.settings.remote),
        noPrefetch: gated || Boolean(ctx.settings.remote),
        // Chỉ bật khi host hỗ trợ. Cuộn nối trong cùng tài liệu không chạy lại.
        ...(ctx.settings.early
          ? {
              injectDocumentStartJavaScript:
                'window.nekoriTemplateStarted = true;',
            }
          : {}),
        html:
          '<section class="sample"><h2 style="color:' +
          ctx.settings.accent +
          '">' +
          escapeHtml(row.title) +
          '</h2><p>' +
          escapeHtml(text) +
          '</p>' +
          '<button type="button" data-sample-toggle>Ghi chú</button>' +
          '<aside hidden>Đây là nội dung từ plugin mẫu V3.</aside></section>',
      };
    },
    resolveUrl({ ctx, path, kind }) {
      // Chỉ chuyển path thành URL khi cần mở web; không sửa ID đã lưu.
      return ctx.baseUrl + (kind === 'work' ? '/book' : '/read') + path;
    },
  },
  events => {
    // .handle trả kết quả cho host. Mỗi loại yêu cầu chỉ đăng ký một lần.
    events.handle(NekoriEvents.HomepageAction, ({ action, page }) => {
      switch (action.type) {
        case HomepageType.Popular:
          return pageOf(books, page);
        case HomepageType.Latest:
          return pageOf([...books].reverse(), page);
        case HomepageType.Custom:
          return pageOf(
            books.filter(book => book.date.slice(0, 4) === action.value),
            page,
          );
      }
    });
    events.handle(NekoriEvents.FilterAutocomplete, ({ key, query }) => {
      const choices = key === 'author' ? authors : key === 'tags' ? genres : [];
      return choices.filter(item =>
        item.label.toLowerCase().includes(query.trim().toLowerCase()),
      );
    });

    // .on quan sát sau khi nạp / lưu thành công. Không tự ghi lại cùng khoá.
    events.on(NekoriEvents.Ready, ({ ctx }) => {
      if (ctx.storage.get('core') !== ctx.core.version)
        ctx.storage.set('core', ctx.core.version);
    });
    events.on(NekoriEvents.SettingChange, ({ ctx, key }) => {
      if (key === 'site') ctx.storage.delete('lastRead');
    });
    events.on(NekoriEvents.StorageChange, ({ key, newValue }) => {
      if (key === 'lastRead')
        console.log(
          newValue.present ? 'Đã lưu vị trí mẫu.' : 'Đã xoá vị trí mẫu.',
        );
    });
  },
);
