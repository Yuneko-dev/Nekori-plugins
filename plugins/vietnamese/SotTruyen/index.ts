import {
  assertNoChallenge,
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
import { Buffer, encodeHtmlEntities } from '@nekori/utils';
import { load } from 'cheerio';

type Story = {
  title: string;
  slug: string;
  author?: string | null;
  description?: string | null;
  cover_image?: string | null;
  cover_image_thumb?: string | null;
  status?: string;
  genres?: { name: string }[];
  rating_avg?: string | number | null;
};

type Chapter = {
  title: string;
  slug: string;
  chapter_number: number;
  created_at?: string | null;
  is_premium?: boolean;
  content?: string | null;
};

async function api<T>(ctx: Context, path: string): Promise<T> {
  const url = ctx.baseUrl + '/api/v1' + path;
  const response = checkResponse(
    await ctx.fetch(url, { headers: { Accept: 'application/json' } }),
  );
  const text = await response.text();
  assertNoChallenge(text, url, response.url);
  return JSON.parse(text) as T;
}

async function list(
  ctx: Context,
  page: number,
  filters: Values,
  options: { q?: string; latest?: boolean },
) {
  const params = new URLSearchParams({
    page: String(page),
    per_page: '20',
  });
  if (options.q) params.set('q', options.q);
  else params.set('sort', options.latest ? 'latest' : 'popular');
  if (filters.genre) params.set('genre', String(filters.genre));
  if (filters.status) params.set('status', String(filters.status));
  const { data, last_page } = await api<{ data: Story[]; last_page?: number }>(
    ctx,
    '/stories?' + params,
  );
  const items = data
    .filter(story => story.title && /^[\w-]+$/.test(story.slug))
    .map(story => ({
      title: story.title,
      path: '/truyen/' + story.slug,
      cover: story.cover_image_thumb || undefined,
    }));
  const totalPages =
    last_page !== undefined &&
    Number.isSafeInteger(last_page) &&
    last_page >= page
      ? last_page
      : undefined;
  return {
    items,
    totalPages,
    hasNextPage:
      totalPages !== undefined ? page < totalPages : data.length >= 20,
  };
}

function storySlug(path: string) {
  const slug = path.match(/^\/truyen\/([\w-]+)$/)?.[1];
  if (!slug) throw createPluginError(PluginError.NovelNotFound);
  return slug;
}

async function chapterPage(ctx: Context, path: string, page: number) {
  const { data, last_page } = await api<{ data: Chapter[]; last_page: number }>(
    ctx,
    '/stories/' + storySlug(path) + '/chapters?page=' + page + '&per_page=50',
  );
  const chapters = data
    .filter(
      chapter =>
        chapter.title &&
        /^[\w-]+$/.test(chapter.slug) &&
        Number.isFinite(chapter.chapter_number),
    )
    .map(chapter => {
      const date = chapter.created_at ? Date.parse(chapter.created_at) : NaN;
      return {
        title: chapter.title,
        path: path + '/chuong-' + chapter.chapter_number + '#' + chapter.slug,
        number: chapter.chapter_number,
        releasedAt: Number.isFinite(date)
          ? new Date(date).toISOString()
          : undefined,
      };
    });
  return { chapters, totalPages: last_page };
}

export default definePlugin(
  {
    apiVersion: 3,
    id: 'sottruyen.com',
    name: 'Sọt Truyện',
    assets: { icon: 'icon.png' },
    baseUrl: 'https://sottruyen.com',
    version: '1.2.0',
    renderHomepage: () => [
      { type: HomepageType.Popular },
      { type: HomepageType.Latest },
    ],
    getFilters: () => [
      {
        key: 'genre',
        label: 'Thể loại',
        type: InputType.Picker,
        defaultValue: '',
        options: [
          { label: 'Tất cả', value: '' },
          { label: 'Tiên Hiệp', value: 'tien-hiep' },
          { label: 'Kiếm Hiệp', value: 'kiem-hiep' },
          { label: 'Huyền Huyễn', value: 'huyen-huyen' },
          { label: 'Ngôn Tình', value: 'ngon-tinh' },
          { label: 'Đô Thị', value: 'do-thi' },
          { label: 'Đam Mỹ', value: 'dam-my' },
          { label: 'Xuyên Không', value: 'xuyen-khong' },
          { label: 'Linh Dị', value: 'linh-di' },
          { label: 'Hài Hước', value: 'hai-huoc' },
          { label: 'Cổ Đại', value: 'co-dai' },
        ],
      },
      {
        key: 'status',
        label: 'Trạng thái',
        type: InputType.Picker,
        defaultValue: '',
        options: [
          { label: 'Tất cả', value: '' },
          { label: 'Đang ra', value: 'ongoing' },
          { label: 'Hoàn thành', value: 'completed' },
        ],
      },
    ],
    search({ ctx, page, query, filters }) {
      const q = query.trim();
      if (!q && !Object.keys(filters).length)
        return { items: [], hasNextPage: false };
      return list(ctx, page, filters, { q });
    },
    async details({ ctx, path }) {
      const [{ data }, { chapters, totalPages }] = await Promise.all([
        api<{ data: Story }>(ctx, '/stories/' + storySlug(path)),
        chapterPage(ctx, path, 1),
      ]);
      if (!data?.title || !Number.isSafeInteger(totalPages) || totalPages < 1)
        throw createPluginError(PluginError.InvalidResponse);
      const rating = Number(data.rating_avg);
      return {
        path,
        title: data.title,
        authors: data.author ? [data.author] : [],
        cover: data.cover_image || data.cover_image_thumb || undefined,
        summary: data.description
          ? load(data.description).text().trim()
          : undefined,
        genres: data.genres?.map(genre => genre.name),
        ratingOutOfFive: rating > 0 && rating <= 5 ? rating : undefined,
        status:
          data.status === 'ongoing'
            ? WorkStatus.Ongoing
            : data.status === 'completed'
              ? WorkStatus.Completed
              : WorkStatus.Unknown,
        chapters,
        layout: ChapterLayout.Paged,
        totalPages,
      };
    },
    async getChapterPage({ ctx, path, page }) {
      const { chapters } = await chapterPage(ctx, path, page);
      return { chapters };
    },
    resolveUrl: ({ ctx, path }) => ctx.baseUrl + path.split('#', 1)[0],
    async chapter({ ctx, path }) {
      const slug = path.match(/#([\w-]+)$/)?.[1];
      if (!slug) throw createPluginError(PluginError.ChapterNotFound);
      const { data } = await api<{ data: Chapter }>(ctx, '/chapters/' + slug);
      if (!data?.content)
        throw createPluginError(
          data?.is_premium
            ? PluginError.AuthRequired
            : PluginError.EmptyContent,
        );
      const text = Buffer.from(data.content, 'base64').toString('utf8').trim();
      if (!text) throw createPluginError(PluginError.EmptyContent);
      return {
        state: ChapterState.Ready,
        html:
          '<div style="white-space:pre-wrap">' +
          encodeHtmlEntities(text) +
          '</div>',
      };
    },
  },
  events => {
    events.handle(
      NekoriEvents.HomepageAction,
      ({ ctx, page, action, filters }) =>
        list(ctx, page, filters, {
          latest: action.type === HomepageType.Latest,
        }),
    );
  },
);
