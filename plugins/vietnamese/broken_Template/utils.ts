import {
  type Chapter,
  ChapterLayout,
  ContentType,
  createPluginError,
  type Exclusions,
  PluginError,
  type Values,
  type Work,
} from '@nekori/api/plugin';

// Dữ liệu mẫu cố định để có thể thử mọi thao tác mà không cần trang web.
export const books = [
  {
    path: '/library/webview',
    title: 'Phòng thực hành WebView',
    color: '#087770',
    contentType: ContentType.Novel,
    author: 'Nekori',
    layout: ChapterLayout.Flat,
    genres: ['Công cụ'],
    rating: 5,
    date: '2026-12-13T00:00:00.000Z',
    types: [
      ContentType.Novel,
      ContentType.Novel,
      ContentType.Novel,
      ContentType.Novel,
    ],
  },
  {
    path: '/library/sky',
    title: 'Bầu trời tháng tư',
    color: '#087770',
    contentType: ContentType.Novel,
    author: 'An',
    layout: ChapterLayout.Flat,
    genres: ['Đời thường'],
    rating: 5,
    date: '2025-04-05T00:00:00.000Z',
    types: [ContentType.Novel, ContentType.Novel],
  },
  {
    path: '/library/sea',
    title: 'Từ biển tới trời',
    author: 'Bình',
    color: '#306699',
    contentType: ContentType.Mixed,
    layout: ChapterLayout.Volume,
    genres: ['Phiêu lưu', 'Đời thường'],
    rating: 4,
    date: '2026-03-01T00:00:00.000Z',
    types: [ContentType.Image, ContentType.Mixed],
  },
  {
    path: '/library/moon',
    title: 'Nhật ký mặt trăng',
    color: '#994477',
    contentType: ContentType.Mixed,
    author: 'An',
    layout: ChapterLayout.Paged,
    genres: ['Phiêu lưu'],
    rating: 3,
    date: '2026-08-02T00:00:00.000Z',
    types: [ContentType.Mixed, ContentType.Video, ContentType.Mixed],
  },
];

export function findBook(path: string) {
  const book = books.find(item => item.path === path);
  if (!book)
    throw createPluginError(PluginError.NovelNotFound, {
      message: 'Không tìm thấy tác phẩm mẫu.',
    });
  return book;
}

export function chapters(
  book: (typeof books)[number],
  cover?: string,
): Chapter[] {
  return book.types.map((contentType, i) => ({
    path: book.path + '/' + (i + 1),
    number: i + 1,
    ...(cover ? { cover, coverAspectRatio: [1, 16 / 9, 2 / 3][i % 3] } : {}),
    title:
      book.path === '/library/webview'
        ? [
            'DOM động và document-start',
            'WASM: 20 + 22 = 42',
            'Hiện, tương tác và ẩn WebView',
            'Tải trang HTTPS của bạn',
          ][i]
        : 'Chương ' + (i + 1) + ' · ' + contentType,
    // Nhãn không có ngày chính xác: giữ nguyên chữ, không suy đoán thời điểm.
    ...(book.layout === ChapterLayout.Volume && i === 1
      ? { releaseLabel: 'Bản bổ sung, chưa công bố ngày' }
      : { releasedAt: book.date }),
    scanlators: ['Nhóm mẫu'],
    contentType,
    ...(book.layout === ChapterLayout.Volume ? { page: 'Tập ' + (i + 1) } : {}),
  }));
}

// Tác phẩm đã lọc phải được phân trang SAU khi lọc, không lọc riêng từng trang.
export function pageOf(rows: readonly Work[], page: number, cover?: string) {
  const size = 2;
  const start = (page - 1) * size;
  return {
    items: rows
      .slice(start, start + size)
      .map(({ path, title, contentType }) => ({
        path,
        title,
        contentType,
        ...(cover ? { cover } : {}),
      })),
    ...(rows.length ? { totalPages: Math.ceil(rows.length / size) } : {}),
    hasNextPage: start + size < rows.length,
  };
}

export function filterBooks(query: string, filters: Values) {
  // Tìm nhanh có thể chỉ nhận {}; lọc nâng cao có thể không có từ khoá.
  const {
    author = '',
    tags = [],
    layouts = [],
    genres,
    since,
    stars = 0,
    count = 0,
  } = filters;
  const { include = [], exclude = [] } = (genres ?? {}) as Partial<Exclusions>;
  const needle = query.trim().toLowerCase();
  const rows = books.filter(
    book =>
      book.title.toLowerCase().includes(needle) &&
      (!filters.matchColor ||
        book.color.toLowerCase() ===
          String(filters.coverColor).toLowerCase()) &&
      (!filters.shelfCode ||
        (filters.shelfCode === 'V3' && book.path === '/library/moon')) &&
      (!filters.shelfYear ||
        filters.shelfYear === 'shelf' ||
        book.date.startsWith(String(filters.shelfYear))) &&
      book.author.toLowerCase().includes(String(author).trim().toLowerCase()) &&
      (!Array.isArray(layouts) ||
        !layouts.length ||
        layouts.includes(book.layout)) &&
      (!Array.isArray(tags) || tags.every(tag => book.genres.includes(tag))) &&
      include.every(tag => book.genres.includes(tag)) &&
      !exclude.some(tag => book.genres.includes(tag)) &&
      (!since || Date.parse(book.date) >= Date.parse(String(since))) &&
      book.rating >= Number(stars) &&
      book.types.length >= Number(count),
  );
  return filters.order === 'new' ? rows.reverse() : rows;
}

export function httpsUrl(input: string): string {
  const url = new URL(input);
  if (url.protocol !== 'https:' || url.username || url.password)
    throw new Error('Cần URL HTTPS không có thông tin đăng nhập');
  return url.href;
}

export function escapeHtml(text: string) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
