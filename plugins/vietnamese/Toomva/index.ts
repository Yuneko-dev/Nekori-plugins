import {
  assertNoChallenge,
  checkResponse,
  createPluginError,
  PluginError,
} from '@libs/pluginError';
import {
  ChapterLayout,
  ChapterState,
  ContentType,
  type Context,
  definePlugin,
  type FilterNode,
  HomepageType,
  InputType,
  NekoriEvents,
  type Values,
  type Work,
} from '@nekori/api/plugin';
import { encodeHtmlEntities } from '@nekori/utils';
import { type CheerioAPI, load } from 'cheerio';

const SITE = 'https://toomva.com';
const LESSON_PATH = /^\/video\/[\w.%-]+=\d+$/;
const CATEGORIES = [
  { label: 'Video Học tiếng Anh', value: '/Video-Hoc-Tieng-Anh/c=45' },
  { label: 'Luyện nghe tiếng Anh', value: '/Luyen-nghe-tieng-Anh/c=46' },
  { label: 'Tiếng Anh giao tiếp', value: '/Tieng-Anh-giao-tiep/c=31' },
  { label: 'Học phát âm tiếng Anh', value: '/Hoc-phat-am-tieng-Anh/c=48' },
];

function publicUrl(raw?: string): URL | undefined {
  if (!raw?.trim()) return;
  try {
    const url = new URL(raw, SITE);
    if (url.protocol === 'https:' && !url.username && !url.password) return url;
  } catch {
    return;
  }
}

function lessonPath(raw?: string): string | undefined {
  const url = publicUrl(raw);
  if (url?.origin !== SITE || !LESSON_PATH.test(url.pathname)) return;
  try {
    if (!/[\\/?#%\s]/.test(decodeURIComponent(url.pathname.slice(7))))
      return url.pathname;
  } catch {
    return;
  }
}

function hostedUrl(raw?: string) {
  const url = publicUrl(raw);
  return url && [SITE, 'https://cloud1.toomva.net'].includes(url.origin)
    ? url.href
    : undefined;
}

function categoryFrom(raw?: string) {
  const url = publicUrl(raw);
  if (url?.origin === SITE)
    return CATEGORIES.find(category => category.value === url.pathname);
}

function listLessons(
  $: CheerioAPI,
  options: { category?: string; sortByViews?: boolean } = {},
): Work[] {
  const entries = new Map<string, { item: Work; views: number }>();
  $('.grid-search-video').each((_, element) => {
    const card = $(element);
    const link = card.find('a[title][href*="/video/"]').first();
    const name = link.attr('title')?.trim();
    const path = lessonPath(link.attr('href'));
    const cover = hostedUrl(
      card.find('.search-video-img img').first().attr('src'),
    );
    const categoryLink = card
      .find('.search-view-time a[href]')
      .first()
      .attr('href');
    const category = categoryLink
      ? categoryFrom(categoryLink)?.value
      : options.category;
    if (!path || !name || !cover || !category || entries.has(path)) return;
    if (options.category && category !== options.category) return;
    const count = card
      .find('.search-view-time')
      .text()
      .match(/([\d.,]+)\s*lượt xem/i);
    entries.set(path, {
      item: { title: name, path, cover },
      views: count ? Number(count[1].replace(/\D/g, '')) : 0,
    });
  });
  const results = [...entries.values()];
  if (options.sortByViews) results.sort((a, b) => b.views - a.views);
  return results.map(result => result.item);
}

const filterFields = [
  {
    key: 'category',
    type: InputType.Picker,
    label: 'Chủ đề học',
    defaultValue: CATEGORIES[0].value,
    options: CATEGORIES,
  },
] satisfies FilterNode[];

async function readPage(ctx: Context, path: string) {
  const url = SITE + path;
  const response = checkResponse(await ctx.fetch(url));
  const html = await response.text();
  assertNoChallenge(html, url, response.url);
  if (response.url && new URL(response.url).origin !== SITE)
    throw createPluginError(PluginError.InvalidResponse);
  return load(html);
}

async function browse(
  ctx: Context,
  page: number,
  filters: Values,
  latest = false,
): Promise<Work[]> {
  if (!Number.isSafeInteger(page) || page < 1) return [];
  const category =
    CATEGORIES.find(value => value.value === filters.category) ?? CATEGORIES[0];
  const suffix = page === 1 ? '' : `?page=${page}`;
  return listLessons(await readPage(ctx, category.value + suffix), {
    category: category.value,
    sortByViews: !latest,
  });
}

async function keyword(
  ctx: Context,
  searchTerm: string,
  page: number,
  filters: Values,
): Promise<Work[]> {
  const s = searchTerm.trim();
  if (!s || page !== 1) return [];
  const query = new URLSearchParams({ s, search_learn: '1' });
  return listLessons(await readPage(ctx, '/search/video?' + query), {
    category:
      typeof filters.category === 'string' ? filters.category : undefined,
  });
}

async function readLesson(ctx: Context, path: string) {
  if (lessonPath(path) !== path) throw createPluginError(PluginError.NotFound);
  const $ = await readPage(ctx, path);
  const name = $('h1').first().text().trim();
  const category = categoryFrom(
    $('.vide-cate-single a[href]').first().attr('href'),
  );
  const canonical = $('meta[property="og:url"]').attr('content');
  if (!name || canonical !== SITE + path || !category)
    throw createPluginError(PluginError.NotFound);
  const video = $('.mediaplayer video.videoplayer').first();
  const sources = video
    .find('source[src]')
    .map((_, element) => $(element).attr('src'))
    .get();
  if (!sources.some(src => hostedUrl(src))) {
    throw createPluginError(PluginError.NotFound, {
      message: 'Không có trình phát Toomva công khai cho bài học này.',
    });
  }
  return {
    title: name,
    cover: hostedUrl($('meta[property="og:image"]').attr('content')),
    summary: $('meta[property="og:description"]').attr('content'),
    genres: [category.label],
  };
}

async function filteredList(
  ctx: Context,
  page: number,
  filters: Values,
  latest = false,
) {
  const items = await browse(ctx, page, filters, latest);
  return { items, hasNextPage: items.length > 0 };
}

export default definePlugin(
  {
    apiVersion: 3,
    id: 'toomva.com',
    name: 'Toomva',
    baseUrl: SITE,
    version: '1.1.0',
    assets: { icon: 'icon.png' },
    defaultContentType: ContentType.Video,
    renderHomepage: () => [
      { type: HomepageType.Popular },
      { type: HomepageType.Latest },
    ],
    getFilters: () => filterFields,
    async search({ ctx, query, page, filters }) {
      if (!query.trim()) return filteredList(ctx, page, filters);
      const items = await keyword(ctx, query, page, filters);
      return { items, hasNextPage: false };
    },
    async details({ ctx, path }) {
      const lesson = await readLesson(ctx, path);
      return {
        layout: ChapterLayout.Flat,
        ...lesson,
        path,
        chapters: [{ path, title: lesson.title, number: 1 }],
      };
    },
    async chapter({ ctx, path }) {
      await readLesson(ctx, path);
      const url = encodeHtmlEntities(SITE + path);
      return {
        state: ChapterState.Ready,
        contentType: ContentType.Video,
        noCache: true,
        noPrefetch: true,
        html: [
          '<meta name="nekori-video-mode" content="direct">',
          '<meta name="nekori-video-type" content="iframe">',
          `<meta name="nekori-video-url" content="${url}">`,
        ].join('\n'),
      };
    },
  },
  events => {
    events.handle(
      NekoriEvents.HomepageAction,
      ({ ctx, page, filters, action }) =>
        filteredList(ctx, page, filters, action.type === HomepageType.Latest),
    );
  },
);
