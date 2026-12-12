import {
  ChapterLayout,
  ChapterState,
  ContentWarning,
  type Context,
  definePlugin,
  HomepageType,
  InputType,
  NekoriEvents,
  type Values,
  WorkStatus,
} from '@nekori/api/plugin';

const SITE = 'https://khotruyen.site';
const API_HOST = 'https://api.khotruyen.site';
const PAGE_SIZE = 20;

type KhoChapter = {
  slug: string;
  title: string;
  mediaType: string;
  num: number;
  publishedAt?: string | null;
  updatedAt?: string;
  bodyHtml?: string | null;
};

type KhoStory = {
  slug: string;
  title: string;
  cover?: string;
  author?: string;
  status?: string;
  taxonomies?: { group: string; name: string }[];
  chapters?: KhoChapter[];
  description?: string;
};

async function apiGet<T>(ctx: Context, path: string): Promise<T> {
  const response = await ctx.fetch(API_HOST + '/api' + path, {
    headers: { Accept: 'application/json' },
  });
  if (!response.ok)
    throw new Error('HTTP ' + response.status + ' khi tải dữ liệu KhoTruyen');
  return response.json();
}

function coverUrl(cover?: string) {
  return cover ? new URL(cover, API_HOST).href : undefined;
}

async function list(
  ctx: Context,
  page: number,
  endpoint: 'search' | 'stories',
  filters: Record<string, string>,
) {
  const params = new URLSearchParams({
    type: 'novel',
    paginated: '1',
    page: String(page),
    perPage: String(PAGE_SIZE),
    ...filters,
  });
  const { data, meta } = await apiGet<{
    data: KhoStory[];
    meta?: { totalPages: number };
  }>(ctx, '/' + endpoint + '?' + params);
  const items = (data || []).map(story => ({
    title: story.title,
    path: story.slug,
    cover: coverUrl(story.cover),
  }));
  const totalPages =
    meta && Number.isSafeInteger(meta.totalPages) && meta.totalPages >= page
      ? meta.totalPages
      : undefined;
  return {
    items,
    totalPages,
    hasNextPage:
      totalPages !== undefined ? page < totalPages : items.length === PAGE_SIZE,
  };
}

function chapterSlugs(path: string) {
  const [story, chapter] = path.split('@@');
  if (!story || !chapter) throw new Error('Đường dẫn chương không hợp lệ');
  return { story, chapter };
}

function status(state?: string) {
  if (state === 'Hoàn thành' || state === 'Hoàn tất')
    return WorkStatus.Completed;
  if (state === 'Đang phát hành') return WorkStatus.Ongoing;
  if (state === 'Sắp ra mắt') return WorkStatus.OnHiatus;
  return WorkStatus.Unknown;
}

function catalog(ctx: Context, page: number, filters: Values) {
  const params: Record<string, string> = {
    sort: String(filters.sort || 'updated_desc'),
  };
  if (filters.status === 'ongoing' || filters.status === 'completed')
    params.filter = filters.status;
  if (Array.isArray(filters.genre) && filters.genre.length)
    params.genres = filters.genre.join(',');
  return list(ctx, page, 'stories', params);
}

export default definePlugin(
  {
    apiVersion: 3,
    id: 'khotruyen',
    name: 'KhoTruyen',
    assets: { icon: 'icon.png' },
    version: '1.1.0',
    baseUrl: SITE,
    imageRequestInit: { headers: { Referer: SITE + '/' } },
    contentWarning: ContentWarning.Mixed,
    renderHomepage: () => [{ type: HomepageType.Popular }],
    getFilters: () => [
      {
        key: 'sort',
        type: InputType.Picker,
        label: 'Sắp xếp',
        defaultValue: 'updated_desc',
        options: [
          { label: 'Mới cập nhật', value: 'updated_desc' },
          { label: 'Cập nhật cũ nhất', value: 'updated_asc' },
          { label: 'Đọc nhiều', value: 'views_desc' },
          { label: 'Đánh giá cao', value: 'rating_desc' },
          { label: 'Nhiều đánh giá', value: 'votes_desc' },
          { label: 'Nhiều chương', value: 'chapter_desc' },
          { label: 'Ít chương', value: 'chapter_asc' },
          { label: 'Tên A-Z', value: 'title_asc' },
          { label: 'Tên Z-A', value: 'title_desc' },
        ],
      },
      {
        key: 'status',
        type: InputType.Picker,
        label: 'Tình trạng',
        defaultValue: '',
        options: [
          { label: 'Tất cả', value: '' },
          { label: 'Đang phát hành', value: 'ongoing' },
          { label: 'Hoàn thành', value: 'completed' },
        ],
      },
      {
        key: 'genre',
        type: InputType.Checkbox,
        label: 'Thể loại',
        defaultValue: [],
        options: [
          { label: 'Ngôn Tình', value: 'ngon-tinh' },
          { label: 'Đô Thị', value: 'do-thi' },
          { label: 'Cổ Đại', value: 'co-dai' },
          { label: 'Xuyên Không', value: 'xuyen-khong' },
          { label: 'Sủng', value: 'sung' },
          { label: 'Huyền Huyễn', value: 'huyen-huyen' },
          { label: 'Trọng Sinh', value: 'trong-sinh' },
          { label: 'Nữ Cường', value: 'nu-cuong' },
          { label: 'Hài Hước', value: 'hai-huoc' },
          { label: 'Đoản Văn', value: 'doan-van' },
          { label: 'Điền Văn', value: 'dien-van' },
          { label: 'Bách Hợp', value: 'bach-hop' },
          { label: 'Linh Dị', value: 'linh-di' },
          { label: 'Đam Mỹ', value: 'dam-my' },
          { label: 'Hệ Thống', value: 'he-thong' },
          { label: 'Tiên Hiệp', value: 'tien-hiep' },
          { label: 'Ngược', value: 'nguoc' },
          { label: 'Phương Tây', value: 'phuong-tay' },
          { label: 'Drama', value: 'drama' },
          { label: 'Cung Đấu', value: 'cung-dau' },
          { label: 'Kiếm Hiệp', value: 'kiem-hiep' },
          { label: 'Romance', value: 'romance' },
          { label: 'Dị Giới', value: 'di-gioi' },
          { label: 'Trinh Thám', value: 'trinh-tham' },
          { label: 'Truyện Teen', value: 'truyen-teen' },
          { label: 'Dị Năng', value: 'di-nang' },
          { label: 'Nữ Phụ', value: 'nu-phu' },
          { label: 'Khoa Huyễn', value: 'khoa-huyen' },
          { label: 'Gia Đấu', value: 'gia-dau' },
          { label: 'Xuyên Nhanh', value: 'xuyen-nhanh' },
          { label: 'Mạt Thế', value: 'mat-the' },
          { label: 'School Life', value: 'school-life' },
          { label: 'Fantasy', value: 'fantasy' },
          { label: 'Võng Du', value: 'vong-du' },
          { label: 'Thám Hiểm', value: 'tham-hiem' },
          { label: 'Lịch Sử', value: 'lich-su' },
          { label: 'Quân Sự', value: 'quan-su' },
          { label: 'Đông Phương', value: 'dong-phuong' },
          { label: 'Supernatural', value: 'supernatural' },
          { label: 'Gender Bender', value: 'gender-bender' },
          { label: 'Slice Of Life', value: 'slice-of-life' },
          { label: 'Adventure', value: 'adventure' },
          { label: 'Quan Trường', value: 'quan-truong' },
          { label: 'Light Novel', value: 'light-novel' },
          { label: 'Mystery', value: 'mystery' },
          { label: 'Psychological', value: 'psychological' },
          { label: 'Historical', value: 'historical' },
          { label: 'Horror', value: 'horror' },
          { label: 'Chuyển Sinh', value: 'chuyen-sinh' },
          { label: 'Truyện Ngắn', value: 'truyen-ngan' },
          { label: 'Martial Arts', value: 'martial-arts' },
          { label: 'Kinh Dị', value: 'kinh-di' },
          { label: 'Xuyên Sách', value: 'xuyen-sach' },
          { label: 'Cận Đại', value: 'can-dai' },
          { label: 'Sci-fi', value: 'sci-fi' },
          { label: 'Việt Nam', value: 'viet-nam' },
          { label: 'Truyện Sáng Tác', value: 'truyen-sang-tac' },
          { label: 'Khác', value: 'khac' },
        ],
      },
    ],
    search({ ctx, page, query, filters }) {
      if (!query.trim())
        return Object.keys(filters).length
          ? catalog(ctx, page, filters)
          : { items: [], hasNextPage: false };
      return list(ctx, page, 'search', { q: query.trim() });
    },
    async details({ ctx, path }) {
      const story = await apiGet<KhoStory>(ctx, '/stories/' + path);
      if (!story?.slug) throw new Error('Không tìm thấy truyện');
      const chapters = (story.chapters || [])
        .filter(ch => ch.mediaType === 'text')
        .sort((a, b) => a.num - b.num)
        .map(ch => {
          const date = Date.parse(ch.publishedAt || ch.updatedAt || '');
          return {
            title: ch.title || 'Chương ' + ch.num,
            path: story.slug + '@@' + ch.slug,
            number: ch.num,
            releasedAt: Number.isFinite(date)
              ? new Date(date).toISOString()
              : undefined,
          };
        });
      return {
        path,
        title: story.title || 'Không có tiêu đề',
        cover: coverUrl(story.cover),
        authors:
          story.author && story.author !== 'Đang cập nhật'
            ? [story.author]
            : [],
        genres: story.taxonomies
          ?.filter(term => term.group === 'genre')
          .map(term => term.name),
        summary: story.description || '',
        status: status(story.status),
        chapters,
        layout: ChapterLayout.Flat,
      };
    },
    async chapter({ ctx, path }) {
      const { story, chapter } = chapterSlugs(path);
      const data = await apiGet<KhoStory>(
        ctx,
        '/stories/' + story + '/chapters/' + chapter,
      );
      const html = data?.chapters?.find(ch => ch.slug === chapter)?.bodyHtml;
      if (!html?.trim()) throw new Error('Không đọc được nội dung chương');
      return { state: ChapterState.Ready, html };
    },
    resolveUrl({ ctx, path, kind }) {
      if (kind === 'work') return ctx.baseUrl + '/truyen/' + path;
      const { story, chapter } = chapterSlugs(path);
      return ctx.baseUrl + '/truyen/' + story + '/chuong/' + chapter;
    },
  },
  events => {
    events.handle(NekoriEvents.HomepageAction, ({ ctx, page, filters }) =>
      catalog(ctx, page, filters),
    );
  },
);
