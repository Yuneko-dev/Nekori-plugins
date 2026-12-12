import {
  type Chapter,
  ChapterLayout,
  ContentType,
  type Exclusions,
  type Values,
  type Work,
} from '@nekori/api/plugin';

// Dữ liệu mẫu cố định để có thể thử mọi thao tác mà không cần trang web.
export const books = [
  {
    path: '/library/sky',
    title: 'Bầu trời tháng tư',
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
    layout: ChapterLayout.Volume,
    genres: ['Phiêu lưu', 'Đời thường'],
    rating: 4,
    date: '2026-03-01T00:00:00.000Z',
    types: [ContentType.Image, ContentType.Mixed],
  },
  {
    path: '/library/moon',
    title: 'Nhật ký mặt trăng',
    author: 'An',
    layout: ChapterLayout.Paged,
    genres: ['Phiêu lưu'],
    rating: 3,
    date: '2026-08-02T00:00:00.000Z',
    types: [ContentType.Novel, ContentType.Video, ContentType.Novel],
  },
];

export function findBook(path: string) {
  const book = books.find(item => item.path === path);
  if (!book) throw new Error('Không tìm thấy tác phẩm mẫu');
  return book;
}

export function chapters(book: (typeof books)[number]): Chapter[] {
  return book.types.map((contentType, i) => ({
    path: book.path + '/' + (i + 1),
    number: i + 1,
    title: 'Chương ' + (i + 1) + ' · ' + contentType,
    releasedAt: book.date,
    scanlators: ['Nhóm mẫu'],
    contentType,
    ...(book.layout === ChapterLayout.Volume ? { page: 'Tập ' + (i + 1) } : {}),
  }));
}

// Tác phẩm đã lọc phải được phân trang SAU khi lọc, không lọc riêng từng trang.
export function pageOf(rows: readonly Work[], page: number) {
  const size = 2;
  const start = (page - 1) * size;
  return {
    items: rows
      .slice(start, start + size)
      .map(({ path, title }) => ({ path, title })),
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

export function escapeHtml(text: string) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
