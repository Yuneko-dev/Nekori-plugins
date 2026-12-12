import {
  assertNoChallenge,
  checkResponse,
  createPluginError,
  PluginError,
} from '@libs/pluginError';
import {
  type Chapter,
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

const SITE = 'https://www.shorttv.live';

const TITLE_PATH = /^\/vi\/drama\/([\w.%-]+-\d+)$/;
const EPISODE_PATH = /^\/vi\/episode\/([\w.%-]+-\d+)-([1-9]\d*)$/;
const CARDS = '.drama-card, .cards-list-card, .search-card';

function matchPath(path: string | undefined, pattern: RegExp) {
  const match = path?.match(pattern);
  if (!match) return;
  try {
    if (!/[\\/?#%\s]/.test(decodeURIComponent(match[1]))) return match;
  } catch {
    return;
  }
}

function coverUrl(value?: string) {
  return value?.startsWith('https://') ? value : undefined;
}

function freeEpisodes($: CheerioAPI, slug: string): Chapter[] {
  const episodes = new Map<number, Chapter>();
  $('a.all-episodes-list-item:not(.locked)').each((_, element) => {
    const link = $(element);
    const path = link.attr('href');
    const match = matchPath(path, EPISODE_PATH);
    if (!path || match?.[1] !== slug || link.find('.lock-icon').length) return;
    const chapterNumber = Number(match[2]);
    if (!Number.isSafeInteger(chapterNumber)) return;
    episodes.set(chapterNumber, {
      title: `Tập ${chapterNumber}`,
      path,
      number: chapterNumber,
    });
  });
  return [...episodes.values()].sort((a, b) => a.number! - b.number!);
}

const filterFields = [
  {
    key: 'genre',
    type: InputType.Picker,
    label: 'Thể loại',
    defaultValue: '',
    options: [
      { label: 'Tất cả', value: '' },
      { label: 'Hiện đại', value: 'hiện-đại-200052' },
      { label: 'Cổ đại', value: 'cổ-đại-200053' },
      { label: 'Tương lai', value: 'tương-lai-200054' },
      { label: 'Em bé dễ thương', value: 'em-bé-dễ-thương-200055' },
      { label: 'Tình yêu ngược', value: 'tình-yêu-ngược-200056' },
      { label: 'Cưới trước yêu sau', value: 'cưới-trước-yêu-sau-200057' },
      { label: 'Kết hôn thế thân', value: 'kết-hôn-thế-thân-200059' },
      { label: 'Thế thân', value: 'thế-thân-200060' },
    ],
  },
] satisfies FilterNode[];

async function readPage(ctx: Context, path: string) {
  const url = SITE + path;
  const response = checkResponse(await ctx.fetch(url));
  const body = await response.text();
  assertNoChallenge(body, url, response.url);
  if (response.url && new URL(response.url).origin !== SITE)
    throw createPluginError(PluginError.InvalidResponse);
  return load(body);
}

function items($: CheerioAPI, cards: ReturnType<CheerioAPI>) {
  const items = new Map<string, Work>();
  cards.each((_, element) => {
    const card = $(element);
    const title = card.find('a[href^="/vi/drama/"]').first();
    const path = title.attr('href');
    const name = title.text().trim();
    if (!name || !path || !matchPath(path, TITLE_PATH)) return;
    items.set(path, {
      path,
      title: name,
      cover: coverUrl(card.find('img').first().attr('src')),
    });
  });
  return [...items.values()];
}

async function browse(
  ctx: Context,
  page: number,
  filters: Values,
  latest = false,
): Promise<Work[]> {
  if (!Number.isSafeInteger(page) || page < 1) return [];
  const genre = filterFields[0].options.find(
    option => option.value === filters.genre,
  )?.value;
  if (genre) {
    const path = `/vi/genres/${encodeURIComponent(genre)}${page === 1 ? '' : `/${page}`}`;
    const $ = await readPage(ctx, path);
    if ($('link[rel="canonical"]').attr('href') !== SITE + path) return [];
    return items($, $('.dramas-section').find(CARDS));
  }
  if (page !== 1) return [];
  const $ = await readPage(ctx, '/vi');
  const heading = latest ? 'phát hành mới' : 'phổ biến nhất';
  const shelf = $('.section-header h2')
    .filter((_, element) =>
      $(element).text().trim().toLowerCase().startsWith(heading),
    )
    .first()
    .closest('.section');
  if (!shelf.length) throw createPluginError(PluginError.InvalidResponse);
  return items($, shelf.find(CARDS));
}

async function keyword(
  ctx: Context,
  searchTerm: string,
  page: number,
): Promise<Work[]> {
  const query = searchTerm.trim();
  if (page !== 1 || !query || query === '.' || query === '..') return [];
  const $ = await readPage(ctx, `/vi/search/${encodeURIComponent(query)}`);
  if (!$('main .search-container').length)
    throw createPluginError(PluginError.InvalidResponse);
  return items($, $('main .search-results-grid .search-card'));
}

async function filteredList(
  ctx: Context,
  page: number,
  filters: Values,
  latest = false,
) {
  const items = await browse(ctx, page, filters, latest);
  return { items, hasNextPage: Boolean(filters.genre) && items.length > 0 };
}

export default definePlugin(
  {
    apiVersion: 3,
    id: 'shorttv.live',
    name: 'ShortMax',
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
      const items = await keyword(ctx, query, page);
      return { items, hasNextPage: false };
    },
    async details({ ctx, path }) {
      const match = matchPath(path, TITLE_PATH);
      if (!match) throw createPluginError(PluginError.NotFound);
      const $ = await readPage(ctx, path);
      const name = $('h1').first().text().trim();
      if (!name || $('link[rel="canonical"]').attr('href') !== SITE + path)
        throw createPluginError(PluginError.InvalidResponse);
      const chapters = freeEpisodes($, match[1]);
      if (!chapters.length)
        throw createPluginError(PluginError.NotFound, {
          message: 'Không có tập miễn phí.',
        });
      const genres = new Set(
        $('a.tag[href^="/vi/genres/"]')
          .map((_, element) => $(element).text().trim())
          .get()
          .filter(Boolean),
      );
      return {
        layout: ChapterLayout.Flat,
        title: name,
        path,
        chapters,
        cover: coverUrl($('meta[property="og:image"]').attr('content')),
        summary: $('meta[property="og:description"]').attr('content'),
        genres: [...genres],
      };
    },
    async chapter({ ctx, path }) {
      const match = matchPath(path, EPISODE_PATH);
      if (!match) throw createPluginError(PluginError.NotFound);
      const $ = await readPage(ctx, path);
      if ($('link[rel="canonical"]').attr('href') !== SITE + path)
        throw createPluginError(PluginError.NotFound);
      if (!freeEpisodes($, match[1]).some(episode => episode.path === path))
        throw createPluginError(PluginError.AuthRequired, {
          message: 'Tập này không còn miễn phí.',
        });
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
