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
import { load as loadCheerio } from 'cheerio';

const SITE = 'https://www.wattpad.com';
const PAGE_SIZE = 20;
const VIETNAMESE_LANGUAGE_ID = 19;
const VIETNAMESE_UNIQUE_CHARACTERS = /[ăâđôơư]/i;
const VIETNAMESE_TERMS = [
  'truyện',
  'tiếng việt',
  'ngôn tình',
  'tình yêu',
  'người',
  'không',
  'được',
  'một',
  'những',
  'chàng',
  'nàng',
];

const WATTPAD_GENRES = [
  { label: 'Tất cả', value: '' },
  { label: 'Romance', value: 'romance' },
  { label: 'Fanfiction', value: 'fanfiction' },
  { label: 'LGBTQ+', value: 'lgbt' },
  { label: 'Werewolf', value: 'werewolf' },
  { label: 'New Adult', value: 'newadult' },
  { label: 'Fantasy', value: 'fantasy' },
  { label: 'Short Story', value: 'shortstory' },
  { label: 'Teen Fiction', value: 'teenfiction' },
  { label: 'Historical Fiction', value: 'historicalfiction' },
  { label: 'Paranormal', value: 'paranormal' },
  { label: 'Humor', value: 'humor' },
  { label: 'Horror', value: 'horror' },
  { label: 'Contemporary Lit', value: 'contemporarylit' },
  { label: 'Diverse Lit', value: 'diverselit' },
  { label: 'Mystery', value: 'mystery' },
  { label: 'Thriller', value: 'thriller' },
  { label: 'Science Fiction', value: 'sciencefiction' },
  { label: 'Adventure', value: 'adventure' },
  { label: 'Non-Fiction', value: 'nonfiction' },
  { label: 'Poetry', value: 'poetry' },
];

const WATTPAD_LANGUAGES = [
  { label: 'Tiếng Việt', value: '19' },
  { label: 'Tất cả ngôn ngữ', value: '' },
];

type WattpadPart = {
  id: string | number;
  title?: string;
  createDate?: string;
  draft?: boolean;
};

type WattpadStory = {
  id: string | number;
  title?: string;
  cover?: string;
  description?: string;
  tags?: string[];
  completed?: boolean;
  language?: { id?: number | string; name?: string };
  user?: { name?: string };
  parts?: WattpadPart[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isWattpadStory(value: unknown): value is WattpadStory {
  if (!isRecord(value)) return false;
  const id = value.id;
  return (
    (typeof id === 'string' || typeof id === 'number') &&
    String(id).length > 0 &&
    (value.title === undefined || typeof value.title === 'string') &&
    (value.description === undefined ||
      typeof value.description === 'string') &&
    (value.tags === undefined || Array.isArray(value.tags)) &&
    (value.parts === undefined || Array.isArray(value.parts)) &&
    (value.language === undefined ||
      (isRecord(value.language) &&
        (value.language.id === undefined ||
          typeof value.language.id === 'number' ||
          typeof value.language.id === 'string') &&
        (value.language.name === undefined ||
          typeof value.language.name === 'string')))
  );
}

function isWattpadPart(value: unknown): value is WattpadPart {
  if (!isRecord(value)) return false;
  const id = value.id;
  return (
    (typeof id === 'string' || typeof id === 'number') &&
    String(id).length > 0 &&
    (value.title === undefined || typeof value.title === 'string') &&
    (value.createDate === undefined || typeof value.createDate === 'string') &&
    (value.draft === undefined || typeof value.draft === 'boolean')
  );
}

function getStories(response: unknown): WattpadStory[] {
  if (!isRecord(response) || !Array.isArray(response.stories)) return [];
  return response.stories.filter(isWattpadStory);
}

function getParts(parts: unknown): WattpadPart[] {
  if (!Array.isArray(parts)) return [];
  return parts.filter(isWattpadPart);
}

function getId(path: string): string {
  const value = path.trim();

  try {
    const url = new URL(value, SITE);
    const queryId = url.searchParams.get('id');
    if (queryId) return queryId;

    const storyId = url.pathname.match(/\/story\/(\d+)/)?.[1];
    if (storyId) return storyId;

    const pathId = url.pathname
      .split('/')
      .reverse()
      .find(segment => /^\d+(?:-|$)/.test(segment))
      ?.match(/^\d+/)?.[0];
    if (pathId) return pathId;
  } catch {
    // Fall back to the raw plugin path when it is not URL-shaped.
  }

  return value.match(/^\d+/)?.[0] ?? value;
}

function getVietnameseScore(story: WattpadStory): number {
  const declaredLanguage =
    typeof story.language?.name === 'string'
      ? story.language.name.toLowerCase()
      : '';
  let score =
    (story.language?.id != null &&
      Number(story.language.id) === VIETNAMESE_LANGUAGE_ID) ||
    declaredLanguage.includes('vietnam') ||
    declaredLanguage.includes('việt')
      ? 100
      : 0;
  const tags = Array.isArray(story.tags)
    ? story.tags.filter(tag => typeof tag === 'string')
    : [];
  const searchableText = [story.title, story.description, ...tags]
    .filter((value): value is string => typeof value === 'string')
    .join(' ')
    .toLowerCase();

  if (VIETNAMESE_UNIQUE_CHARACTERS.test(searchableText)) score += 20;
  score += VIETNAMESE_TERMS.filter(term =>
    searchableText.includes(term),
  ).length;
  return score;
}

function parseBrowseStories(html: string): WattpadStory[] {
  const $ = loadCheerio(html);
  const stories = new Map<string, WattpadStory>();

  $('a[href*="/story/"]').each((_, element) => {
    const href = $(element).attr('href');
    const storyId = href?.match(/\/story\/(\d+)/)?.[1];
    if (!storyId) return;

    const title = $(element).text().replace(/\s+/g, ' ').trim();
    const image = $(element).find('img').first();
    const cover =
      image.attr('src') ||
      image.attr('data-src') ||
      image.attr('data-original');
    const current = stories.get(storyId);

    if (!current && !title && !cover) return;
    stories.set(storyId, {
      id: storyId,
      title: title || current?.title,
      cover: cover || current?.cover,
    });
  });

  return [...stories.values()];
}

async function fetchJson(ctx: Context, path: string): Promise<unknown> {
  const response = await ctx.fetch(ctx.baseUrl + path);
  if (!response.ok)
    throw new Error('Wattpad request failed: HTTP ' + response.status);
  return response.json();
}

function mapStories(stories: WattpadStory[]) {
  return [...stories]
    .sort((a, b) => getVietnameseScore(b) - getVietnameseScore(a))
    .flatMap(story =>
      story.title
        ? [
            {
              title: story.title,
              path: String(story.id),
              cover: story.cover || undefined,
            },
          ]
        : [],
    );
}

async function list(
  ctx: Context,
  page: number,
  options: { language: string; query?: string },
) {
  const offset = (page - 1) * PAGE_SIZE;
  const params = new URLSearchParams({
    offset: String(offset),
    limit: String(PAGE_SIZE),
  });
  if (options.language) params.set('language', options.language);
  if (options.query) params.set('query', options.query);
  const endpoint = options.query ? '/v4/search/stories' : '/api/v3/stories';
  const data = await fetchJson(ctx, endpoint + '?' + params);
  const items = mapStories(getStories(data));
  if (!isRecord(data) || !Array.isArray(data.stories))
    return { items, hasNextPage: false };
  const hasNextPage =
    typeof data.total === 'number'
      ? offset + PAGE_SIZE < data.total
      : 'nextUrl' in data
        ? Boolean(data.nextUrl)
        : data.stories.length === PAGE_SIZE;
  return { items, hasNextPage };
}

async function catalog(ctx: Context, page: number, filters: Values) {
  if (!filters.genre)
    return list(ctx, page, {
      language: String(filters.language ?? VIETNAMESE_LANGUAGE_ID),
    });
  const url = new URL(
    '/stories/' + encodeURIComponent(String(filters.genre)),
    ctx.baseUrl,
  );
  if (page > 1) url.searchParams.set('page', String(page));
  const response = await ctx.fetch(url.href);
  const items = mapStories(
    parseBrowseStories(response.ok ? await response.text() : ''),
  );
  return { items, hasNextPage: items.length > 0 };
}

export default definePlugin(
  {
    apiVersion: 3,
    id: 'wattpad',
    name: 'Wattpad',
    assets: { icon: 'icon.png' },
    baseUrl: SITE,
    version: '1.1.0',
    contentWarning: ContentWarning.Mixed,
    renderHomepage: () => [{ type: HomepageType.Popular }],
    getFilters: () => [
      {
        key: 'language',
        label: 'Ngôn ngữ truyện',
        type: InputType.Picker,
        defaultValue: String(VIETNAMESE_LANGUAGE_ID),
        options: WATTPAD_LANGUAGES,
      },
      {
        key: 'genre',
        label: 'Thể loại',
        type: InputType.Picker,
        defaultValue: '',
        options: WATTPAD_GENRES,
      },
    ],
    search({ ctx, page, query, filters }) {
      const text = query.trim();
      if (!text)
        return Object.keys(filters).length
          ? catalog(ctx, page, filters)
          : { items: [], hasNextPage: false };
      return list(ctx, page, {
        query: text,
        language: String(filters.language ?? VIETNAMESE_LANGUAGE_ID),
      });
    },
    async details({ ctx, path }) {
      const id = getId(path);
      const story = await fetchJson(
        ctx,
        '/api/v3/stories/' + encodeURIComponent(id),
      );
      if (!isWattpadStory(story))
        throw new Error('Invalid Wattpad story response');
      const chapters = getParts(story.parts)
        .filter(part => !part.draft && part.title)
        .map((part, index) => {
          const date = Date.parse(part.createDate || '');
          return {
            title: part.title!,
            path: String(part.id),
            number: index + 1,
            releasedAt: Number.isFinite(date)
              ? new Date(date).toISOString()
              : undefined,
          };
        });
      return {
        title: story.title ?? id,
        path: String(story.id),
        cover: story.cover || undefined,
        authors: story.user?.name ? [story.user.name] : [],
        summary: story.description,
        genres: story.tags?.filter(tag => typeof tag === 'string'),
        status: story.completed ? WorkStatus.Completed : WorkStatus.Ongoing,
        chapters,
        layout: ChapterLayout.Flat,
      };
    },
    async chapter({ ctx, path }) {
      const response = await ctx.fetch(
        ctx.baseUrl + '/apiv2/storytext?id=' + encodeURIComponent(getId(path)),
      );
      if (!response.ok)
        throw new Error(
          'Wattpad chapter request failed: HTTP ' + response.status,
        );
      return { state: ChapterState.Ready, html: await response.text() };
    },
    resolveUrl: ({ ctx, path, kind }) =>
      ctx.baseUrl + (kind === 'work' ? '/story/' : '/') + getId(path),
  },
  events => {
    events.handle(NekoriEvents.HomepageAction, ({ ctx, page, filters }) =>
      catalog(ctx, page, filters),
    );
  },
);
