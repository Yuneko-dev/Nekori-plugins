import {
  ChapterLayout,
  ChapterState,
  checkResponse,
  ContentType,
  ContentWarning,
  type Context,
  createPluginError,
  definePlugin,
  delay,
  HomepageType,
  NekoriEvents,
  OutputTarget,
  PluginError,
  WorkStatus,
} from '@nekori/api/plugin';
import {
  flush,
  get as getCookies,
  set as setCookie,
  setFromResponse,
} from '@nekori/cookie';

import { authors, filters, genres, settings, shelfFilters } from './inputs';
import { sdkExamples } from './sdk-examples';
import {
  books,
  chapters,
  escapeHtml,
  filterBooks,
  findBook,
  httpsUrl,
  pageOf,
} from './utils';
import { webviewDemo } from './webview-demo';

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
  const input = String(ctx.settings.sampleUrl).trim();
  const response = await ctx.fetch(
    input ? httpsUrl(input) : ctx.baseUrl + '/sample.txt',
    {
      credentials: 'omit',
      signal: ctx.signal,
      headers: {
        'Accept-Language': cookies.locale?.value === 'vi' ? 'vi' : 'en',
      },
    },
  );
  checkResponse(response, { notFoundCode: PluginError.ChapterNotFound });
  const text = await response.text();
  if (!text.trim())
    throw createPluginError(PluginError.EmptyContent, {
      message: 'URL mẫu không trả về văn bản để đọc.',
    });
  return text;
}

function cover(ctx: Context) {
  const value = String(ctx.settings.coverUrl).trim();
  return value ? httpsUrl(value) : undefined;
}

// Chỉ tác động tới cookie riêng của mẫu trên domain dành riêng, không gửi qua mạng.
async function cookieExample() {
  const name = 'nekori_template_demo';
  try {
    await setCookie(mediaOrigin, {
      name,
      value: 'v3',
      path: '/',
      secure: true,
    });
    await flush();
    const found = (await getCookies(mediaOrigin))[name]?.value === 'v3';
    return found
      ? 'Đã ghi và đọc lại cookie mẫu.'
      : 'Không đọc lại được cookie mẫu.';
  } finally {
    await setFromResponse(mediaOrigin, name + '=; Path=/; Max-Age=0; Secure');
    await flush();
  }
}

async function activity(ctx: Context, path: string) {
  const last = ctx.storage.get('lastRead', true);
  const lines = [
    ...(await sdkExamples(ctx.signal)),
    'Địa chỉ hiện tại: ' + ctx.baseUrl,
    'Core API: ' + ctx.core.version,
    'Ready: ' + String(ctx.storage.get('readyCount') ?? 0) + ' lần.',
    'Số khóa lưu trữ: ' + ctx.storage.getAllKeys().length + '.',
    'Cài đặt vừa đổi: ' + String(ctx.storage.get('lastSetting') ?? 'chưa có'),
    'StorageChange cho vị trí: ' +
      String(ctx.storage.get('lastStorage') ?? 'chưa có'),
    'Chương chữ được yêu cầu gần nhất (hết hạn sau 30 giây): ' +
      String(last?.value ?? 'không có'),
    'Chương này: ' + path,
    ctx.settings.cookies ? await cookieExample() : 'Chưa bật thử cookie mẫu.',
  ];
  return (
    '<section class="sample"><h2>Nhật ký hoạt động</h2>' +
    lines.map(line => '<p>' + escapeHtml(line) + '</p>').join('') +
    '</section>'
  );
}

export default definePlugin(
  {
    apiVersion: 3,
    id: 'template.id',
    name: 'Nekori V3 · Mẫu thực hành',
    version: '1.2.0',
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
    defaultContentType: ContentType.Mixed,
    contentWarning: ContentWarning.Safe,
    outputTarget: OutputTarget.JavaScript,

    async getSettings({ savedSettings, signal }) {
      if (savedSettings.slow) await delay(300, signal);
      return settings(savedSettings);
    },
    rateLimits({ settings }) {
      if (!settings.samplePacing) return [];
      // Khớp cả URL thử do người dùng nhập trong phiên sau khi nạp plugin.
      return [
        {
          permits: 2,
          periodMs: 1000,
          intervalMs: 250,
          match: url => (url.pathname === '/sample.txt' ? 1 : 0),
        },
      ];
    },
    async resolveBaseUrl({ defaultUrl, settings }) {
      // Gọi một lần khi nạp thành công, không đổi địa chỉ giữa phiên.
      return settings.site === 'mirror'
        ? 'https://mirror.example.invalid'
        : defaultUrl;
    },
    async getFilters(ctx) {
      if (ctx.settings.slow) await delay(1500, ctx.signal);
      return filters(Boolean(ctx.settings.shelf));
    },
    async renderHomepage(ctx) {
      return [
        { type: HomepageType.Popular },
        { type: HomepageType.Latest },
        {
          type: HomepageType.Custom,
          value: '2026',
          title: 'Tác phẩm năm 2026',
        },
        ...(ctx.settings.shelf
          ? [
              {
                type: HomepageType.Custom as const,
                title: 'Kệ riêng',
                value: 'shelf',
              },
            ]
          : []),
      ];
    },
    async search({ ctx, query, filters, page }) {
      if (ctx.settings.slow) await delay(1500, ctx.signal);
      const matching = filterBooks(query, filters);
      const rows =
        filters.shelfYear === 'shelf'
          ? matching.filter(book =>
              filterBooks('', shelfFilters(ctx.settings)).includes(book),
            )
          : matching;
      return pageOf(rows, page, cover(ctx));
    },
    details({ ctx, path }) {
      const book = findBook(path);
      const image = cover(ctx);
      const rows = chapters(book, image);
      const info = {
        path,
        title: book.title,
        contentType: book.contentType,
        ...(image ? { cover: image } : {}),
        // null xoá banner cũ khi người dùng bỏ URL; không bỏ sót trường này.
        banner: image ?? null,
        authors: [book.author],
        artists: ['Minh'],
        alternativeNames: ['Thư viện mẫu · ' + book.title],
        genres: book.genres,
        ...(book.layout === ChapterLayout.Volume
          ? {
              status: WorkStatus.Unknown,
              statusLabel: 'Ngoại truyện không định kỳ',
            }
          : { status: WorkStatus.Completed }),
        ratingOutOfFive: book.rating,
        summary: ctx.settings.tips
          ? 'Thử bộ lọc, chuyển tập và đổi màu trong Cài đặt. Màu của tác phẩm: ' +
            book.color +
            '.'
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
    getChapterPage({ ctx, path, page }) {
      // Trang n phải đọc trực tiếp được, không phụ thuộc đã mở trang n-1.
      const book = findBook(path);
      const row = chapters(book, cover(ctx))[page - 1];
      if (book.layout !== ChapterLayout.Paged || !row)
        throw createPluginError(PluginError.NotFound, {
          message: 'Trang chương không hợp lệ.',
        });
      return { chapters: [row] };
    },
    async chapter({ ctx, path, work }) {
      const book = findBook(work);
      const row = chapters(book).find(chapter => chapter.path === path);
      if (!row)
        throw createPluginError(PluginError.ChapterNotFound, {
          message: 'Chương không thuộc tác phẩm này.',
        });
      const state = ChapterState.Ready;
      const contentType = row.contentType;
      if (book.path === '/library/webview') {
        return {
          state,
          contentType,
          noCache: true,
          noPrefetch: true,
          html: await webviewDemo(ctx, row.number ?? 1),
        };
      }
      if (contentType === ContentType.Video) {
        // Không tự tải video bên ngoài. Nhập URL thử nghiệm trong Cài đặt.
        const clip = String(ctx.settings.clip).trim();
        if (!clip)
          return checkpoint('Hãy nhập URL video HTTPS mẫu trong Cài đặt.');
        const url = httpsUrl(clip);
        return {
          state,
          contentType,
          noPrefetch: true,
          noCache: true,
          html: [
            '<meta name="nekori-video-mode" content="direct">',
            '<meta name="nekori-video-type" content="' +
              ctx.settings.videoFormat +
              '">',
            '<meta name="nekori-video-url" content="' + escapeHtml(url) + '">',
          ].join(''),
        };
      }
      if (book.layout === ChapterLayout.Paged && row.number === 3) {
        return {
          state,
          contentType,
          noCache: true,
          noPrefetch: true,
          html: await activity(ctx, path),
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
        return {
          state,
          contentType,
          origin: mediaOrigin,
          html,
          noCache: contentType === ContentType.Image,
          noPrefetch: contentType === ContentType.Mixed,
        };
      }
      // Đây chỉ là minh hoạ ô Password + checkpoint, không phải xác thực.
      const gated = book.layout === ChapterLayout.Flat && row.number === 2;
      if (gated && ctx.settings.code !== 'V3')
        return checkpoint('Nhập mã mẫu V3 trong Cài đặt.');
      const text = await sample(ctx);
      ctx.storage.set('lastRead', path, Date.now() + 30_000);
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
    events.handle(NekoriEvents.HomepageAction, ({ action, ctx, page }) => {
      const image = cover(ctx);
      switch (action.type) {
        case HomepageType.Popular:
          return pageOf(books, page, image);
        case HomepageType.Latest:
          return pageOf([...books].reverse(), page, image);
        case HomepageType.Custom:
          return pageOf(
            action.value === 'shelf'
              ? filterBooks('', shelfFilters(ctx.settings))
              : books.filter(book => book.date.slice(0, 4) === action.value),
            page,
            image,
          );
      }
    });
    events.handle(NekoriEvents.InputAutocomplete, ({ kind, key, query }) => {
      const prefix = kind === 'setting' ? 'shelf_' : '';
      const choices =
        key === prefix + 'author'
          ? authors
          : key === prefix + 'tags'
            ? genres
            : [];
      return choices.filter(item =>
        item.label.toLowerCase().includes(query.trim().toLowerCase()),
      );
    });

    // .on quan sát sau khi nạp / lưu thành công. Không tự ghi lại cùng khoá.
    events.on(NekoriEvents.Ready, ({ ctx }) => {
      ctx.storage.set(
        'readyCount',
        Number(ctx.storage.get('readyCount') ?? 0) + 1,
      );
    });
    events.on(NekoriEvents.SettingChange, ({ ctx, key, cause }) => {
      ctx.storage.set('lastSetting', key + ' (' + cause + ')');
      if (key === 'site') ctx.storage.delete('lastRead');
    });
    events.on(NekoriEvents.StorageChange, ({ ctx, key, newValue, cause }) => {
      if (key === 'lastRead')
        ctx.storage.set(
          'lastStorage',
          (newValue.present ? 'đã lưu' : 'đã xoá') + ' (' + cause + ')',
        );
    });
  },
);
