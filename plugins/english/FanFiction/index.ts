import {
  type Chapter,
  ChapterLayout,
  ChapterState,
  ContentType,
  ContentWarning,
  type Context,
  definePlugin,
  type FilterNode,
  HomepageType,
  NekoriEvents,
  type Option,
  type Page,
  type Values,
  type Work,
  WorkStatus,
} from '@nekori/api/plugin';
import { getUserAgent } from '@nekori/utils';
import { type CheerioAPI, load as loadCheerio } from 'cheerio';

import {
  CATEGORY_PREFIX_ALIASES,
  DEFAULT_ARCHIVE_SORT,
  DEFAULT_RATING,
  DEFAULT_SEARCH_SORT,
  FANDOM_CATEGORIES,
  filters,
  KNOWN_GENRES,
} from './filters';

const BASE_URL = 'https://www.fanfiction.net';
const SOURCE_HOST = /^(?:www\.|m\.)?fanfiction\.net$/;

type SuggestionKind = 'fandom' | 'crossovers' | 'pairs';

type SuggestionPageEntry = {
  expires: number;
  options: Option[];
};

const suggestionPages = new Map<string, SuggestionPageEntry>();

function filterText(filters: Values | undefined, key: string): string {
  const value = filters?.[key];
  return typeof value === 'string' ? value.trim() : '';
}

function normalizeMatchText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9\u00c0-\uffff]+/g, ' ')
    .trim();
}

function matchScore(query: string, text: string): number {
  const needle = normalizeMatchText(query);
  const haystack = normalizeMatchText(text);
  if (!needle || !haystack) return 0;
  if (haystack === needle) return 100;
  if (haystack.startsWith(needle)) return 80;
  if (haystack.includes(needle)) return 60;
  const haystackTokens = haystack.split(' ');
  const needleTokens = needle.split(' ');
  return needleTokens.every(token => haystackTokens.includes(token)) ? 40 : 0;
}

function suggestionLabel(option: Option): string {
  return option.label.replace(/^[^:]+:\s*/, '');
}

// The filter keeps stable labels/values; the site uses different numeric codes.
const LENGTH_VALUES: Record<string, string> = {
  '1': '11',
  '2': '51',
  '3': '1',
  '4': '5',
  '5': '10',
  '6': '20',
  '7': '40',
  '8': '60',
  '9': '100',
};

const categoryIds = new Map<string, string>();

function isCategoryRoute(route: string): boolean {
  return Object.prototype.hasOwnProperty.call(FANDOM_CATEGORIES, route);
}

function selectedFandomPaths(selected: Values | undefined): string[] {
  return Array.isArray(selected?.fandoms)
    ? selected.fandoms
        .filter((value): value is string => typeof value === 'string')
        .map(value => value.trim())
        .filter(Boolean)
    : [];
}

function normalizeFandomPath(
  value: string,
  allowDirectory = false,
): string | undefined {
  let path = value.trim();
  if (/^(?:https?:)?\/\//i.test(path)) {
    const absolute = path.match(
      /^(?:https?:)?\/\/(?:www\.|m\.)?fanfiction\.net(\/[^?#]*)?(?:[?#].*)?$/i,
    );
    if (!absolute) return undefined;
    path = absolute[1] || '/';
  }
  path = `/${path.replace(/^\/+/, '').split(/[?#]/)[0].replace(/\/+$/, '')}/`;
  const route = path.match(/^\/([^/]+)\//);
  if (route && isCategoryRoute(route[1].toLowerCase())) {
    path = `/${route[1].toLowerCase()}/${path.slice(route[0].length)}`;
  }
  const category = path.match(/^\/([^/]+)\/[^/]+\/$/)?.[1];
  if (
    (category !== undefined && isCategoryRoute(category)) ||
    /^\/[^/]+[-_]Crossovers\/\d+\/\d+\/$/i.test(path) ||
    /^\/j\/\d+\/\d+\/\d+\/$/.test(path) ||
    (allowDirectory && /^\/crossovers\/[^/]+\/\d+\/$/.test(path))
  )
    return path;
  return undefined;
}

function isVerificationResponse(headers: Headers, body: string): boolean {
  if (headers.get('cf-mitigated')?.trim().toLowerCase() === 'challenge') {
    return true;
  }
  const title =
    body
      .match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]
      ?.trim()
      .toLowerCase() || '';
  if (
    title &&
    (/\bcloudflare\b/.test(title) ||
      [
        'bot verification',
        'you are being redirected...',
        'un instant...',
        'one moment...',
        'just a moment...',
        'redirecting...',
        'attention required! | cloudflare',
      ].includes(title))
  ) {
    return true;
  }
  return /window\._cf_chl_opt|id=["']cf-browser-verification["']|\/cdn-cgi\/challenge-platform\/h\//i.test(
    body,
  );
}

function safeHttpUrl(raw: string | undefined, base: string): URL | undefined {
  if (!raw) return undefined;
  try {
    const url = new URL(raw, base);
    return /^https?:$/.test(url.protocol) && !url.username && !url.password
      ? url
      : undefined;
  } catch {
    return undefined;
  }
}

function isSourceUrl(url: URL): boolean {
  return (
    /^https?:$/.test(url.protocol) &&
    SOURCE_HOST.test(url.hostname) &&
    !url.username &&
    !url.password
  );
}

function coverSource(image: ReturnType<CheerioAPI>): string | undefined {
  return (
    image.attr('data-original') || image.attr('data-src') || image.attr('src')
  );
}

function remember<K, V>(
  cache: Map<K, V>,
  key: K,
  value: V,
  limit: number,
): void {
  cache.set(key, value);
  if (cache.size > limit) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
}

async function fetchHtml(ctx: Context, path: string): Promise<string> {
  const url = new URL(path, ctx.baseUrl);
  if (!isSourceUrl(url)) {
    throw new Error('FanFiction: invalid source URL.');
  }
  // FanFiction redirects Android to m.fanfiction.net, which lacks the desktop selectors.
  const userAgent = getUserAgent()
    .replace(/\([^)]*\bAndroid\b[^)]*\)/i, '(X11; Linux x86_64)')
    .replace(/ Mobile\b/i, '');
  const response = await ctx.fetch(url.href, {
    headers: { 'User-Agent': userAgent },
    signal: ctx.signal,
  });
  const body = await response.text();
  if (isVerificationResponse(response.headers, body)) {
    throw new VerificationRequired(
      'FanFiction requires Cloudflare browser verification. Open the source website in the host browser, complete verification, then retry.',
    );
  }
  if (!response.ok) {
    throw Object.assign(new Error(`FanFiction: HTTP ${response.status}.`), {
      status: response.status,
    });
  }
  if (!body.trim()) throw new Error('FanFiction returned empty content.');
  const unavailable =
    /Story Not Found|Unable to locate story|Story is unavailable for reading/i;
  if (
    unavailable.test(body) &&
    unavailable.test(loadCheerio(body)('.gui_warning, #story_error').text())
  ) {
    throw new Error(
      'FanFiction: this story is unavailable or has been removed.',
    );
  }
  return body;
}

class VerificationRequired extends Error {
  readonly status = 403;
}

async function collectResults<T>(
  pages: Promise<T>[],
  signal: AbortSignal,
): Promise<T[]> {
  // Consume all responses before the operation closes. Never cache a Promise
  // using another operation's expiring ctx.fetch or cancellation signal.
  const settled = await Promise.allSettled(pages);
  if (signal.aborted) throw signal.reason ?? new Error('Cancelled');
  const values: T[] = [];
  for (const result of settled) {
    if (result.status === 'rejected') throw result.reason;
    values.push(result.value);
  }
  return values;
}

async function fetchSuggestionPage(
  ctx: Context,
  path: string,
  kind: SuggestionKind,
  prefix: string,
): Promise<Option[]> {
  const body = await fetchHtml(ctx, path);
  const $ = loadCheerio(body);
  const options: Option[] = [];
  const seen = new Set<string>();
  $('a[href]').each((_, element) => {
    const anchor = $(element);
    const name = anchor.text().trim();
    const href = anchor.attr('href');
    if (!name || !href) return;
    // Hermes hosts may not provide the browser's URL constructor. Do not
    // silently discard every anchor when that global is unavailable.
    const value = normalizeFandomPath(href, true);
    if (!value) return;
    const isFandom =
      kind === 'fandom' &&
      value.startsWith(path) &&
      /^[^/]+\/$/.test(value.slice(path.length));
    const isDirectory =
      kind === 'crossovers' && /^\/crossovers\/[^/]+\/\d+\/$/.test(value);
    const isPair =
      kind === 'pairs' && /^\/[^/]+[-_]Crossovers\/\d+\/\d+\/$/i.test(value);
    if ((!isFandom && !isDirectory && !isPair) || seen.has(value)) return;
    seen.add(value);
    options.push({
      label:
        kind === 'pairs'
          ? /\/0\/$/.test(value)
            ? `${prefix}: All crossovers`
            : `${prefix} & ${name}`
          : `${prefix}: ${name}`,
      value,
    });
  });
  if (!options.length) {
    throw new Error(
      'Fandom suggestions not found. The site may be blocked or its layout may have changed.',
    );
  }
  return options;
}

async function getSuggestionPage(
  ctx: Context,
  path: string,
  kind: SuggestionKind,
  prefix: string,
): Promise<Option[]> {
  const key = `${ctx.baseUrl}:${kind}:${prefix}:${path}`;
  const cached = suggestionPages.get(key);
  if (cached && cached.expires > Date.now()) return cached.options;

  const options = await fetchSuggestionPage(ctx, path, kind, prefix);
  const entry: SuggestionPageEntry = {
    expires: Date.now() + 30 * 60 * 1000,
    options,
  };
  remember(suggestionPages, key, entry, 32);
  return options;
}

async function getFilterSuggestions(
  ctx: Context,
  filterKey: string,
  query: string,
): Promise<Option[]> {
  if (filterKey !== 'fandoms') return [];

  const raw = query.trim();
  const directPath = normalizeFandomPath(raw);
  if (directPath) return [{ label: raw, value: directPath }];
  if (!raw) return [];

  const prefixMatch = raw.match(/^([a-z]+):\s*/i);
  const prefixRoute = prefixMatch
    ? CATEGORY_PREFIX_ALIASES[prefixMatch[1].toLowerCase()]
    : undefined;
  const expression = (
    prefixRoute && prefixMatch ? raw.slice(prefixMatch[0].length) : raw
  ).toLowerCase();
  const isCrossover = /[&+]|\s+x\s+|\bcrossovers?\b/i.test(expression);
  const cleaned = expression.replace(/\bcrossovers?\b\s*:?/g, ' ').trim();
  if (!cleaned) return [];
  const matches = (option: Option) => {
    const text = `${option.label} ${option.value}`;
    return matchScore(expression, text) > 0;
  };
  // A category prefix avoids loading all nine indexes when one is sufficient.
  const categories = prefixRoute
    ? [[prefixRoute, FANDOM_CATEGORIES[prefixRoute]] as const]
    : Object.entries(FANDOM_CATEGORIES);
  const catalog = (
    await collectResults(
      categories.map(([route, label]) =>
        getSuggestionPage(
          ctx,
          `${isCrossover ? '/crossovers' : ''}/${route}/`,
          isCrossover ? 'crossovers' : 'fandom',
          label,
        ),
      ),
      ctx.signal,
    )
  ).flat();
  if (!isCrossover) return catalog.filter(matches).slice(0, 20);

  // Match each side independently so pair suggestions do not depend on order.
  const pairSeparator = /[&+]|\s+x\s+/i;
  const sides = [
    ...new Set(
      (pairSeparator.test(cleaned)
        ? cleaned.split(pairSeparator)
        : cleaned.split(/\s+/)
      )
        .map(normalizeMatchText)
        .filter(Boolean),
    ),
  ];
  if (!sides.length) return [];

  // Crossover indexes link to fandom directories; each directory contains
  // the actual pair/archive URLs, including FanFiction's numeric IDs.
  const seeds: Option[] = [];
  const seenSeeds = new Set<string>();
  for (const side of sides) {
    const candidates = catalog
      .map(option => ({
        option,
        score: matchScore(side, suggestionLabel(option)),
      }))
      .filter(({ score }) => score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 2);
    for (const { option } of candidates) {
      if (seenSeeds.has(option.value)) continue;
      seenSeeds.add(option.value);
      seeds.push(option);
    }
  }
  if (!seeds.length) return [];
  const pairs = (
    await collectResults(
      seeds
        .slice(0, 6)
        .map(option =>
          getSuggestionPage(ctx, option.value, 'pairs', option.label),
        ),
      ctx.signal,
    )
  ).flat();
  const seen = new Set<string>();
  return pairs
    .filter(option => {
      // The same pair can be linked in reverse order by the two directories.
      const ids = option.value.match(/\/(\d+)\/(\d+)\/$/);
      const key = ids ? ids.slice(1).sort().join(':') : option.value;
      const text = `${option.label} ${option.value}`;
      if (seen.has(key) || !sides.every(side => matchScore(side, text) > 0))
        return false;
      seen.add(key);
      return true;
    })
    .slice(0, 20);
}

async function resolveFandomPath(ctx: Context, value: string): Promise<string> {
  const input = value.trim();
  const directPath = normalizeFandomPath(input);
  if (directPath) return directPath;
  const suggestions = await getFilterSuggestions(ctx, 'fandoms', input);
  const key = input.toLowerCase();
  const names = new Set(
    [key, key.replace(/^[a-z]+:\s*/, '').trim()].filter(Boolean),
  );
  const match =
    suggestions.find(option => {
      const label = option.label.toLowerCase();
      return (
        names.has(label) || names.has(suggestionLabel(option).toLowerCase())
      );
    }) || (suggestions.length === 1 ? suggestions[0] : undefined);
  if (!match)
    throw new Error(
      'Select a fandom/crossover suggestion or enter its FanFiction path.',
    );
  return match.value;
}

function extractCoverUrl(baseUrl: string, rawUrl?: string): string | undefined {
  if (
    !rawUrl ||
    rawUrl.includes('d_60_90.jpg') ||
    rawUrl.includes('d_75_100.jpg')
  ) {
    return undefined;
  }
  const url = safeHttpUrl(rawUrl, baseUrl);
  if (!url) return undefined;
  url.pathname = url.pathname.replace(/\/(?:75|60)\/?$/, '/180/');
  return url.href;
}

function parseNovels($: CheerioAPI, baseUrl: string): Work[] {
  const novels: Work[] = [];
  const seen = new Set<string>();

  $('.z-list').each((_, el) => {
    const $el = $(el);
    const $title = $el.find('a.stitle');
    const name = $title.text().trim();
    const href = $title.attr('href');

    if (!name || !href) return;

    const url = safeHttpUrl(href, baseUrl);
    const id = url?.pathname.match(/^\/s\/(\d+)(?:\/|$)/)?.[1];
    if (!url || !id || !isSourceUrl(url) || seen.has(id)) return;
    seen.add(id);

    const cover = extractCoverUrl(
      baseUrl,
      coverSource($el.find('img').first()),
    );

    novels.push({
      title: name,
      path: href,
      ...(cover ? { cover } : {}),
    });
  });

  return novels;
}

function setParamIfSet(
  params: URLSearchParams,
  key: string,
  value: string,
): void {
  if (value && value !== '0') params.set(key, value);
}

function applyBrowseParams(
  params: URLSearchParams,
  selected: Values | undefined,
  showLatest: boolean,
): void {
  params.set(
    'srt',
    showLatest
      ? DEFAULT_ARCHIVE_SORT
      : filterText(selected, 'sort') || DEFAULT_ARCHIVE_SORT,
  );
  setParamIfSet(params, 't', filterText(selected, 'timeRange'));
  params.set('r', filterText(selected, 'rating') || DEFAULT_RATING);
  setParamIfSet(params, 'lan', filterText(selected, 'language'));
  setParamIfSet(params, 'g1', filterText(selected, 'genre'));
  setParamIfSet(params, 'g2', filterText(selected, 'genreB'));
  const length = LENGTH_VALUES[filterText(selected, 'length')];
  if (length) params.set('len', length);
  setParamIfSet(params, 's', filterText(selected, 'status'));
}

function applySearchParams(
  params: URLSearchParams,
  selected: Values | undefined,
  categoryId?: string,
): void {
  if (categoryId) params.set('categoryid', categoryId);
  const searchSort = filterText(selected, 'searchSort') || DEFAULT_SEARCH_SORT;
  if (searchSort) params.set('sort', searchSort);
  setParamIfSet(params, 'words', filterText(selected, 'searchLength'));
  params.set('censorid', filterText(selected, 'rating') || DEFAULT_RATING);
  setParamIfSet(params, 'languageid', filterText(selected, 'language'));
  setParamIfSet(params, 'genreid1', filterText(selected, 'genre'));
  setParamIfSet(params, 'genreid2', filterText(selected, 'genreB'));
  setParamIfSet(params, 'statusid', filterText(selected, 'status'));
}

async function resolveCategoryId(
  ctx: Context,
  fandomPath: string,
): Promise<string> {
  const key = `${ctx.baseUrl}:${fandomPath}`;
  const cached = categoryIds.get(key);
  if (cached) return cached;
  const body = await fetchHtml(ctx, fandomPath);
  const match = body.match(/\bcid1\s*[:=]\s*(\d+)/);
  if (!match) {
    throw new Error(
      `Could not find the FanFiction category ID for ${fandomPath}.`,
    );
  }
  remember(categoryIds, key, match[1], 64);
  return match[1];
}

async function resolveFandomPaths(
  ctx: Context,
  selected: Values,
): Promise<string[]> {
  const inputs = [...new Set(selectedFandomPaths(selected))];
  const paths = await collectResults(
    inputs.map(path => resolveFandomPath(ctx, path)),
    ctx.signal,
  );
  return [...new Set(paths)];
}

async function fetchWorkPage(
  ctx: Context,
  path: string,
  page: number,
): Promise<{ items: Work[]; hasNextPage: boolean }> {
  const body = await fetchHtml(ctx, path);
  const $ = loadCheerio(body);
  const items = parseNovels($, ctx.baseUrl);
  if (
    !items.length &&
    !/No (?:stor(?:y|ies)|results?|entries|matches)(?: were)? found|0 found|did not match any/i.test(
      $('#content_wrapper_inner').text() || $('body').text(),
    )
  ) {
    throw new Error(
      'FanFiction: story listing was not found or its layout changed.',
    );
  }
  const current = new URL(path, ctx.baseUrl);
  const parameter = current.pathname === '/search/' ? 'ppage' : 'p';
  const pageUrl = current.href.split(/[?#]/)[0];
  const pagePaths = [
    '',
    current.pathname,
    pageUrl,
    pageUrl.replace(/^https?:/, ''),
  ];
  const hasNextPage = $('center a[href], .pagination a[href], a[rel="next"]')
    .toArray()
    .some(element => {
      try {
        // Android's lightweight URL may not support URL.searchParams or
        // browser-style relative resolution. Read the pager's query directly.
        const href = ($(element).attr('href') || '').trim().split('#')[0];
        const queryStart = href.indexOf('?');
        if (queryStart < 0 || !pagePaths.includes(href.slice(0, queryStart)))
          return false;
        const nextPage = Number(
          new URLSearchParams(href.slice(queryStart + 1)).get(parameter),
        );
        return Number.isSafeInteger(nextPage) && nextPage > page;
      } catch {
        return false;
      }
    });
  return { items, hasNextPage };
}

async function fetchWorks(
  ctx: Context,
  paths: string[],
  page: number,
): Promise<Page<Work>> {
  const pages = await collectResults(
    paths.map(path => fetchWorkPage(ctx, path, page)),
    ctx.signal,
  );
  const works = new Map<string, Work>();
  let hasNextPage = false;
  for (const result of pages) {
    hasNextPage ||= result.hasNextPage;
    for (const work of result.items) {
      const id =
        new URL(work.path, ctx.baseUrl).pathname.match(/^\/s\/(\d+)/)?.[1] ||
        work.path;
      if (!works.has(id)) works.set(id, work);
    }
  }
  return { items: [...works.values()], hasNextPage };
}

async function browse(
  ctx: Context,
  page: number,
  selected: Values,
  latest: boolean,
) {
  const fandoms = await resolveFandomPaths(ctx, selected);
  if (!fandoms.length) fandoms.push('/book/Harry-Potter/');

  const params = new URLSearchParams();
  applyBrowseParams(params, selected, latest);
  if (page > 1) params.set('p', String(page));

  const query = params.toString();
  return fetchWorks(
    ctx,
    fandoms.map(path => (query ? `${path}?${query}` : path)),
    page,
  );
}

function storyRef(ctx: Context, path: string) {
  let url: URL;
  try {
    url = new URL(path, ctx.baseUrl);
  } catch {
    throw new Error('FanFiction: invalid story/chapter path.');
  }
  const match = url.pathname.match(/^\/s\/(\d+)(?:\/(\d+)(?:\/[^?#]*)?)?\/?$/);
  const chapter = Number(match?.[2] || 1);
  if (
    !match ||
    !isSourceUrl(url) ||
    !Number.isSafeInteger(chapter) ||
    chapter <= 0
  ) {
    throw new Error('FanFiction: invalid story/chapter path.');
  }
  return { id: match[1], url };
}

export default definePlugin(
  {
    apiVersion: 3,
    id: 'fanfiction.net',
    name: 'FanFiction',
    version: '1.0.1',
    baseUrl: BASE_URL,
    assets: { icon: 'icon.png' },
    defaultContentType: ContentType.Novel,
    contentWarning: ContentWarning.Mixed,
    hostPermissions: [
      'https://www.fanfiction.net/*',
      'https://m.fanfiction.net/*',
    ],
    imageRequestInit: { headers: { Referer: BASE_URL + '/' } },
    rateLimits: [{ permits: 3, periodMs: 1000, intervalMs: 100 }],
    renderHomepage: () => [
      { type: HomepageType.Popular },
      { type: HomepageType.Latest },
    ],
    getFilters: (): readonly FilterNode[] => filters,
    getSettings: () => [],

    async search({ ctx, query, page, filters: selected }) {
      const keyword = query.trim();
      // FanFiction requires keywords on /search/, so filter-only requests use browse.
      if (!keyword) {
        return browse(ctx, page, selected, false);
      }

      const fandoms = await resolveFandomPaths(ctx, selected);
      if (fandoms.some(path => /\/\d+\/[1-9]\d*\/$/.test(path))) {
        throw new Error(
          'FanFiction keyword search cannot restrict an exact crossover pair. Clear the keyword to browse the selected crossover.',
        );
      }
      const ids = await collectResults(
        fandoms.map(path => resolveCategoryId(ctx, path)),
        ctx.signal,
      );
      const categories = ids.length
        ? fandoms.map((path, index) => ({
            id: ids[index],
            crossover: /Crossovers\/|^\/j\//i.test(path),
          }))
        : [{ id: undefined, crossover: false }];
      const paths = categories.map(category => {
        const params = new URLSearchParams({
          keywords: keyword,
          ready: '1',
          type: 'story',
        });
        if (page > 1) params.set('ppage', String(page));
        applySearchParams(params, selected, category.id);
        if (category.crossover) {
          params.set('formatid', '1');
        }
        return `/search/?${params.toString()}`;
      });
      return fetchWorks(ctx, paths, page);
    },

    async details({ ctx, path }) {
      const ref = storyRef(ctx, path);
      const body = await fetchHtml(ctx, ref.url.href);
      const $ = loadCheerio(body);
      if (!$('#profile_top').length)
        throw new Error('FanFiction: story metadata was not found.');

      const name =
        $('#profile_top b.xcontrast_0').first().text().trim() ||
        $('#profile_top b').first().text().trim() ||
        '';
      if (!name) throw new Error('FanFiction: story title was not found.');

      const author =
        $('#profile_top a[href*="/u/"]').first().text().trim() || undefined;

      const summary =
        $('#profile_top div.xcontrast_txt').text().trim() ||
        $('#profile_top div.xcontrast_0').text().trim() ||
        $('#profile_top > div').first().text().trim() ||
        undefined;

      const cover = extractCoverUrl(
        ctx.baseUrl,
        coverSource($('#profile_top img').first()),
      );

      const infoText =
        $(
          '#profile_top span.xgray, #profile_top span.xgroups, #profile_top div.xcontrast_2, #profile_top span.xcontrast_2',
        ).text() || $('#profile_top').text();

      const status = /Status:\s*Complete(?:d)?\b/i.test(infoText)
        ? WorkStatus.Completed
        : /Status:\s*In[- ]Progress\b/i.test(infoText)
          ? WorkStatus.Ongoing
          : WorkStatus.Unknown;

      const matchedGenres: string[] = [];
      if (infoText.includes('Hurt/Comfort')) matchedGenres.push('Hurt/Comfort');
      const infoParts = infoText.split(/\s+-\s+/);
      for (const part of infoParts) {
        const subParts = part.split('/').map(s => s.trim());
        for (const sub of subParts) {
          if (KNOWN_GENRES.has(sub) && !matchedGenres.includes(sub)) {
            matchedGenres.push(sub);
          }
        }
      }

      const storyId = ref.id;
      const chapterCountText = infoText
        .match(/Chapters:\s*([\d,]+)/)?.[1]
        ?.replace(/,/g, '');
      const declaredCount =
        chapterCountText === undefined ? undefined : Number(chapterCountText);

      const chapters: Chapter[] = [];
      const $options = $('#chap_select').first().find('option');
      if ($options.length > 0) {
        const seenChapters = new Set<number>();
        $options.each((idx, el) => {
          const $opt = $(el);
          const chapterNum = $opt.attr('value') || String(idx + 1);
          if (!/^[1-9]\d*$/.test(chapterNum))
            throw new Error('FanFiction: invalid chapter number.');
          const number = Number(chapterNum);
          if (seenChapters.has(number)) return;
          seenChapters.add(number);
          const chapterTitle = $opt.text().trim();
          chapters.push({
            title: chapterTitle || `Chapter ${chapterNum}`,
            path: `/s/${storyId}/${chapterNum}/`,
            number,
          });
        });
      } else {
        if ((declaredCount ?? 1) > 1)
          throw new Error(
            'FanFiction: chapter selector is missing for a multi-chapter story.',
          );
        chapters.push({
          title: name || 'Chapter 1',
          path: `/s/${storyId}/1/`,
          number: 1,
        });
      }

      chapters.sort((a, b) => (a.number ?? 0) - (b.number ?? 0));
      if (chapters.length !== (declaredCount ?? chapters.length))
        throw new Error('FanFiction: chapter list is incomplete.');

      return {
        title: name,
        path,
        ...(cover ? { cover } : {}),
        ...(author ? { authors: [author] } : {}),
        ...(summary ? { summary } : {}),
        status,
        ...(matchedGenres.length > 0 ? { genres: matchedGenres } : {}),
        layout: ChapterLayout.Flat,
        chapters,
      };
    },

    async chapter({ ctx, work, path }) {
      const ref = storyRef(ctx, path);
      if (storyRef(ctx, work).id !== ref.id)
        throw new Error('FanFiction: chapter does not belong to this work.');
      let body: string;
      try {
        body = await fetchHtml(ctx, ref.url.href);
      } catch (error) {
        if (ctx.signal.aborted) throw error;
        if (!(error instanceof VerificationRequired)) throw error;
        return {
          state: ChapterState.Checkpoint,
          message: error.message,
          noCache: true,
          noPrefetch: true,
        };
      }
      const $ = loadCheerio(body);

      const $story = $('#storytext');
      if ($story.length === 0) {
        throw new Error('FanFiction: chapter content was not found.');
      }

      $story
        .find(
          'script, style, iframe, object, embed, form, input, button, svg, [hidden]',
        )
        .remove();
      $story.find('*').each((_, element) => {
        const node = $(element);
        const src =
          node.attr('data-src') ||
          node.attr('data-original') ||
          node.attr('src');
        const alt = node.attr('alt');
        for (const attribute of Object.keys(element.attribs))
          node.removeAttr(attribute);
        if (element.tagName === 'img') {
          const url = safeHttpUrl(src, ref.url.href);
          if (url) {
            node.attr('src', url.href);
            if (alt !== undefined) node.attr('alt', alt);
          } else node.remove();
        } else if (
          !/^(p|br|hr|div|span|b|strong|em|i|u|s|blockquote|h[1-6]|ruby|rt|rp)$/.test(
            element.tagName,
          )
        ) {
          node.replaceWith(node.contents());
        }
      });
      const html = $story.html() || '';
      if (!$story.text().trim() && !$story.find('img[src]').length)
        throw new Error('FanFiction: chapter content is empty.');

      return {
        state: ChapterState.Ready,
        contentType: ContentType.Novel,
        origin: ctx.baseUrl,
        html,
      };
    },

    resolveUrl: ({ ctx, path }) => storyRef(ctx, path).url.href,
  },
  events => {
    events.handle(
      NekoriEvents.HomepageAction,
      ({ ctx, page, filters: selected, action }) =>
        browse(ctx, page, selected, action.type === HomepageType.Latest),
    );
    events.handle(
      NekoriEvents.InputAutocomplete,
      ({ ctx, kind, key, query }) =>
        kind === 'setting' ? [] : getFilterSuggestions(ctx, key, query),
    );
  },
);
