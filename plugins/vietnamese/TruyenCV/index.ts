import {
  checkResponse,
  createPluginError,
  PluginError,
} from '@libs/pluginError';
import {
  ChapterLayout,
  ChapterState,
  type Context,
  definePlugin,
  HomepageType,
  InputType,
  NekoriEvents,
  type Values,
  WorkStatus,
} from '@nekori/api/plugin';
import { load } from 'cheerio';

type WPManga = {
  id: number;
  title: { rendered: string };
  slug: string;
  content: { rendered: string };
  manga_status: string;
  _embedded?: {
    'wp:featuredmedia'?: { source_url: string }[];
    'wp:term'?: { name: string; taxonomy: string }[][];
  };
};
type ChaptersResponse = {
  total_pages: number;
  items: { id: number; title: string; number: number; created_at: string }[];
};
type SearchResult = {
  title: string;
  url: string;
  post_type: string;
  thumb: string;
};

const mangaIds = new Map<string, number>();
const pageSize = 20;

async function json<T>(ctx: Context, path: string): Promise<T> {
  return checkResponse(await ctx.fetch(ctx.baseUrl + '/wp-json' + path)).json();
}

function getSlug(path: string) {
  return path.replace(/^\/truyen\//, '').replace(/\/$/, '');
}

// The source serves newest first. Reader page 1 is the oldest page, in reading order.
async function chapterPage(ctx: Context, mangaId: number, page: number) {
  const fetchPage = (n: number) =>
    json<ChaptersResponse>(
      ctx,
      '/initmanga/v1/chapters?manga_id=' + mangaId + '&paged=' + n,
    );
  const newest = await fetchPage(1);
  const totalPages = newest.total_pages || 1;
  const sourcePage = totalPages - page + 1;
  if (sourcePage < 1) return { chapters: [], totalPages };
  const data = sourcePage === 1 ? newest : await fetchPage(sourcePage);
  const chapters = [...data.items].reverse().map(ch => {
    const date = Date.parse(ch.created_at);
    return {
      title: 'Chương ' + ch.number + ': ' + ch.title,
      path: '/chapter/' + ch.id,
      releasedAt: Number.isFinite(date)
        ? new Date(date).toISOString()
        : undefined,
      number: ch.number,
    };
  });
  return { chapters, totalPages };
}

async function catalog(ctx: Context, page: number, filters: Values) {
  const sort = String(filters.sort || 'modified');
  const params = new URLSearchParams({
    per_page: String(pageSize),
    page: String(page),
    _embed: '',
    orderby: sort,
    order: sort === 'title' ? 'asc' : 'desc',
  });
  if (Array.isArray(filters.genre) && filters.genre.length)
    params.set('genre', filters.genre.join(','));
  if (filters.status) params.set('manga_status', String(filters.status));
  const response = await ctx.fetch(
    ctx.baseUrl + '/wp-json/wp/v2/manga?' + params,
  );
  const data: WPManga[] = await response.json();
  if (!Array.isArray(data)) return { items: [], hasNextPage: false };
  const items = data.map(item => ({
    title: item.title.rendered,
    path: '/truyen/' + item.slug + '/',
    cover: item._embedded?.['wp:featuredmedia']?.[0]?.source_url || undefined,
  }));
  const total = Number(response.headers.get('X-WP-TotalPages'));
  const totalPages =
    Number.isSafeInteger(total) && total >= page ? total : undefined;
  return {
    items,
    totalPages,
    hasNextPage:
      totalPages !== undefined ? page < totalPages : items.length === pageSize,
  };
}

export default definePlugin(
  {
    apiVersion: 3,
    id: 'truyencv.io',
    name: 'TruyenCV',
    assets: { icon: 'icon.png' },
    baseUrl: 'https://truyencv.io',
    version: '1.1.0',
    renderHomepage: () => [{ type: HomepageType.Popular }],
    getFilters: () => [
      {
        key: 'genre',
        type: InputType.Checkbox,
        label: 'Thể loại',
        defaultValue: [],
        options: [
          { label: 'Cổ Đại', value: '29' },
          { label: 'Cung Đấu', value: '30' },
          { label: 'Đề Cử', value: '639' },
          { label: 'Dị Giới', value: '75' },
          { label: 'Dị Năng', value: '134' },
          { label: 'Điền Văn', value: '31' },
          { label: 'Đô Thị', value: '23' },
          { label: 'Đồng Nhân', value: '792' },
          { label: 'Du Hí', value: '92' },
          { label: 'Gia Đấu', value: '32' },
          { label: 'Hài Hước', value: '197' },
          { label: 'Hậu Cung', value: '142' },
          { label: 'Hay', value: '638' },
          { label: 'HE', value: '20' },
          { label: 'Hệ Thống', value: '57' },
          { label: 'Học Đường', value: '213' },
          { label: 'Huyền Huyễn', value: '72' },
          { label: 'Khác', value: '38' },
          { label: 'Khoa Huyễn', value: '39' },
          { label: 'Không Thánh Mẫu', value: '857' },
          { label: 'Kiếm Hiệp', value: '86' },
          { label: 'Làm Ruộng', value: '173' },
          { label: 'Lịch Sử', value: '145' },
          { label: 'Linh Dị', value: '82' },
          { label: 'Ma Đạo', value: '761' },
          { label: 'Mạt Thế', value: '40' },
          { label: 'Ngôn Tình', value: '19' },
          { label: 'Ngược', value: '26' },
          { label: 'Nữ Cường', value: '33' },
          { label: 'Nữ Phụ', value: '48' },
          { label: 'Phàm Nhân', value: '858' },
          { label: 'Phản Phái', value: '155' },
          { label: 'Sắc', value: '27' },
          { label: 'Sau Màn', value: '196' },
          { label: 'Sủng', value: '36' },
          { label: 'Tiên Hiệp', value: '16' },
          { label: 'Tổng Tài', value: '123' },
          { label: 'Trinh Thám', value: '88' },
          { label: 'Trọng Sinh', value: '24' },
          { label: 'Võng Du', value: '167' },
          { label: 'Voz', value: '11' },
          { label: 'Xuyên Không', value: '34' },
          { label: 'Xuyên Nhanh', value: '90' },
        ],
      },
      {
        key: 'status',
        type: InputType.Picker,
        label: 'Tình trạng',
        defaultValue: '',
        options: [
          { label: 'Tất cả', value: '' },
          { label: 'Đang tiến hành', value: 'ongoing' },
          { label: 'Đã hoàn thành', value: 'completed' },
        ],
      },
      {
        key: 'sort',
        type: InputType.Picker,
        label: 'Sắp xếp',
        defaultValue: 'modified',
        options: [
          { label: 'Mới cập nhật', value: 'modified' },
          { label: 'Mới đăng', value: 'date' },
          { label: 'Theo tên A-Z', value: 'title' },
        ],
      },
    ],
    async search({ ctx, page, query, filters }) {
      if (!query.trim())
        return Object.keys(filters).length
          ? catalog(ctx, page, filters)
          : { items: [], hasNextPage: false };
      if (page > 1) return { items: [], hasNextPage: false };
      const results = await json<SearchResult[]>(
        ctx,
        '/initlise/v1/search?term=' + encodeURIComponent(query),
      );
      const items = results
        .filter(item => item.post_type === 'manga')
        .map(item => {
          const slug = getSlug(new URL(item.url, ctx.baseUrl).pathname);
          return {
            title: item.title.replace(/<[^>]*>/g, ''),
            path: '/truyen/' + slug + '/',
            cover: item.thumb || undefined,
          };
        });
      return { items, hasNextPage: false };
    },
    async details({ ctx, path }) {
      const slug = getSlug(path);
      const [manga] = await json<WPManga[]>(
        ctx,
        '/wp/v2/manga?slug=' + encodeURIComponent(slug) + '&_embed',
      );
      if (!manga) throw createPluginError(PluginError.NovelNotFound);
      mangaIds.set(slug, manga.id);
      const terms = manga._embedded?.['wp:term']?.flat() || [];
      const names = (taxonomy: string) =>
        terms.filter(term => term.taxonomy === taxonomy).map(term => term.name);
      const { chapters, totalPages } = await chapterPage(ctx, manga.id, 1);
      return {
        path,
        title: manga.title?.rendered || 'Không có tiêu đề',
        cover:
          manga._embedded?.['wp:featuredmedia']?.[0]?.source_url || undefined,
        summary: load(manga.content?.rendered || '')
          .text()
          .trim(),
        authors: names('author_tax'),
        genres: names('genre'),
        status:
          manga.manga_status === 'completed'
            ? WorkStatus.Completed
            : manga.manga_status === 'ongoing'
              ? WorkStatus.Ongoing
              : WorkStatus.Unknown,
        layout: ChapterLayout.Paged,
        chapters,
        totalPages,
      };
    },
    async getChapterPage({ ctx, path, page }) {
      const slug = getSlug(path);
      let id = mangaIds.get(slug);
      if (!id) {
        const [manga] = await json<{ id: number }[]>(
          ctx,
          '/wp/v2/manga?slug=' + encodeURIComponent(slug) + '&_fields=id',
        );
        if (!manga?.id) return { chapters: [] };
        id = manga.id;
        mangaIds.set(slug, id);
      }
      const { chapters } = await chapterPage(ctx, id, page);
      return { chapters };
    },
    async chapter({ ctx, path }) {
      const id = path.split('/').pop();
      const { content } = await json<{ content?: string }>(
        ctx,
        '/initmanga/v1/chapter/' + id,
      );
      if (!content?.trim()) throw createPluginError(PluginError.EmptyContent);
      return {
        state: ChapterState.Ready,
        html: content.split('\\"').join('"').split('\\/').join('/'),
      };
    },
    // Chapter IDs identify API records, not public page URLs.
    resolveUrl: ({ ctx, path, kind }) =>
      kind === 'work' ? ctx.baseUrl + path : ctx.baseUrl,
  },
  events => {
    events.handle(NekoriEvents.HomepageAction, ({ ctx, page, filters }) =>
      catalog(ctx, page, filters),
    );
  },
);
