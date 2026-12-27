import {
  type Chapter,
  ChapterLayout,
  type ChapterResult,
  ChapterState,
  ContentType,
  type Context,
  definePlugin,
  delay,
  type Details,
  HomepageType,
  InputType,
  NekoriEvents,
  type Values,
  type Work,
  WorkStatus,
} from '@nekori/api/plugin';
import { load as loadCheerio } from 'cheerio';

import { decodeLibraryFont, decodeReaderFont, hasPuaChars } from './fonts';

const SITE = 'https://fanqienovel.com';
const SEARCH_API =
  'https://novel.snssdk.com/api/novel/channel/homepage/search/search/v1/';
const LEGACY_PROXY_URL = 'https://gofq.52dns.cc';
const DEFAULT_PROXY_URL =
  'https://wanhoo.duckdns.org:10443/fanqie/api/content?item_id={itemId}&book_id={bookId}';
const DEFAULT_PROXY_TIMEOUT_SECONDS = 12;
const DEFAULT_READER_RETRY_COUNT = 2;
const MAX_READER_RETRY_COUNT = 5;
const DEFAULT_PROXY_RETRY_COUNT = 1;
const MAX_PROXY_RETRY_COUNT = 3;
const READER_RETRY_DELAY_MS = 700;
const EXPECTED_READER_FONT = 'dc027189e0ba4cd';
const LIBRARY_PAGE_SIZE = 18;
const BOOK_INFO_CONCURRENCY = 4;
const SEARCH_PAGE_SIZE = 10;
const READABLE_GENRES = new Set(['0', '6', '7', '8', '204']);
const CHAPTER_SOURCE_DIRECT = 'fanqienovel.com';
const CHAPTER_SOURCE_PROXY = 'proxy';
const PROXY_WATERMARK_RE =
  /禁止传播直链|书源防失联|本书源属于|提供免费阅读服务|偷接口|谨防上当受骗|发现有倒狗/;

const CATEGORY_OPTIONS = [
  { label: '全部分类 (All Categories)', value: '' },
  { label: '传统玄幻 (Traditional Xuanhuan)', value: '258' },
  { label: '玄幻脑洞 (Xuanhuan Brainhole)', value: '257' },
  { label: '东方仙侠 (Eastern Xianxia)', value: '1140' },
  { label: '西方奇幻 (Western Fantasy)', value: '1141' },
  { label: '都市日常 (Urban Daily)', value: '261' },
  { label: '都市脑洞 (Urban Brainhole)', value: '262' },
  { label: '都市高武 (Urban High-Martial)', value: '1014' },
  { label: '都市修真 (Urban Cultivation)', value: '124' },
  { label: '都市种田 (Urban Farming)', value: '263' },
  { label: '战神赘婿 (God of War / Son-in-Law)', value: '27' },
  { label: '历史古代 (Historical)', value: '273' },
  { label: '历史脑洞 (Historical Brainhole)', value: '272' },
  { label: '抗战谍战 (War & Espionage)', value: '504' },
  { label: '科幻末世 (Sci-Fi & Apocalypse)', value: '8' },
  { label: '悬疑灵异 (Mystery & Supernatural)', value: '751' },
  { label: '悬疑脑洞 (Mystery Brainhole)', value: '539' },
  { label: '游戏体育 (Gaming & Sports)', value: '746' },
  { label: '动漫衍生 (Anime Derivative)', value: '718' },
  { label: '男频衍生 (Male Derivative)', value: '1016' },
  { label: '古风世情 (Ancient Romance & Life)', value: '1139' },
  { label: '古言脑洞 (Ancient Romance Brainhole)', value: '253' },
  { label: '宫斗宅斗 (Palace & Manor Intrigue)', value: '246' },
  { label: '玄幻言情 (Fantasy Romance)', value: '248' },
  { label: '现言脑洞 (Modern Romance Brainhole)', value: '267' },
  { label: '豪门总裁 (CEO & Wealthy Family)', value: '748' },
  { label: '青春甜宠 (Youth Sweet Romance)', value: '749' },
  { label: '职场婚恋 (Workplace & Marriage)', value: '750' },
  { label: '星光璀璨 (Showbiz)', value: '745' },
  { label: '民国言情 (Republican Era Romance)', value: '1017' },
  { label: '女频悬疑 (Female Mystery)', value: '747' },
  { label: '女频衍生 (Female Derivative)', value: '1015' },
  { label: '年代 (Period Drama)', value: '79' },
  { label: '种田 (Farming)', value: '23' },
  { label: '快穿 (Quick Transmigration)', value: '24' },
  { label: '双男主 (BL)', value: '275' },
  { label: '双女主 (GL)', value: '704' },
] as const;

type UnknownRecord = Record<string, unknown>;
type WorkPage = { items: Work[]; hasNextPage: boolean };

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeAttr(text: string): string {
  return escapeHtml(text).replace(/"/g, '&quot;');
}

/**
 * Extracts the balanced JSON literal assigned to `window.__INITIAL_STATE__=`.
 */
function extractInitialState(html: string): UnknownRecord | undefined {
  const marker = /window\.__INITIAL_STATE__\s*=\s*/.exec(html);
  if (!marker) return undefined;

  const start = marker.index + marker[0].length;
  if (html[start] !== '{') return undefined;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < html.length; i += 1) {
    const ch = html[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        try {
          const parsed: unknown = JSON.parse(html.slice(start, i + 1));
          return isRecord(parsed) ? parsed : undefined;
        } catch {
          return undefined;
        }
      }
    }
  }

  return undefined;
}

function extractNovelId(path: string): string | undefined {
  const clean = path.trim();
  if (/^\d+$/.test(clean)) return clean;
  return clean.match(/\/page\/(\d+)/)?.[1];
}

function extractChapterId(path: string): string | undefined {
  const clean = path.trim();
  if (/^\d+$/.test(clean)) return clean;
  return clean.match(/\/reader\/(\d+)/)?.[1];
}

function normalizeImageUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  let url = raw.trim();
  if (!url) return undefined;

  if (url.startsWith('//')) {
    url = `https:${url}`;
  } else if (/^http:\/\//i.test(url)) {
    url = url.replace(/^http:\/\//i, 'https://');
  } else if (url.startsWith('/')) {
    url = `${SITE}${url}`;
  }

  // `p*-tt.bytecdn.cn` search thumbnails return 403 outside the app; `p6-novel.byteimg.com` serves the same path cleanly.
  url = url.replace(
    /^https:\/\/p\d+-tt\.bytecdn\.cn\//i,
    'https://p6-novel.byteimg.com/',
  );

  return /^https?:\/\//i.test(url) ? url : undefined;
}

function normalizeCover(raw: unknown): string | undefined {
  return normalizeImageUrl(raw) || undefined;
}

function resolveChapterImageSrc(rawSrc: string): string | undefined {
  const trimmed = rawSrc.trim();
  if (!trimmed) return undefined;

  const jsonBlocks = trimmed.match(/\{[^{}]+\}/g);
  if (jsonBlocks) {
    for (const block of jsonBlocks) {
      if (block.includes('image_domain')) continue;
      try {
        const parsed: unknown = JSON.parse(block);
        if (
          isRecord(parsed) &&
          typeof parsed.web_uri === 'string' &&
          parsed.web_uri.trim()
        ) {
          const uri = parsed.web_uri.trim().replace(/^\/+/, '');
          return `https://p6-novel.byteimg.com/large/${uri}`;
        }
      } catch {
        // Ignore malformed non-JSON braces and fall through to URL normalization.
      }
    }
  }

  return normalizeImageUrl(trimmed);
}

function getSettingString(ctx: Context, key: string, fallback: string): string {
  const stored = ctx.settings[key];
  return typeof stored === 'string' ? stored.trim() : fallback;
}

function proxyUrlValues(value: unknown): string[] {
  const entries =
    typeof value === 'string'
      ? value.split(/[|\r\n]+/)
      : Array.isArray(value)
        ? value.filter((entry): entry is string => typeof entry === 'string')
        : [DEFAULT_PROXY_URL];
  return entries.map(url => url.trim().replace(/\/+$/, '')).filter(Boolean);
}

function proxyTimeoutSeconds(value: unknown): number {
  const seconds =
    typeof value === 'string' && !value.trim() ? NaN : Number(value);
  if (!Number.isFinite(seconds)) return DEFAULT_PROXY_TIMEOUT_SECONDS;
  return Math.min(60, Math.max(2, Math.round(seconds)));
}

let preferredProxy = '';

function getProxyUrls(ctx: Context): string[] {
  const urls = proxyUrlValues(ctx.settings.fanqieProxyUrl);
  if (!urls.length) return [];
  // Migrate the saved 1.0.2 default as well as fresh installations.
  const proxies =
    urls.length === 1 &&
    (urls[0] === LEGACY_PROXY_URL || urls[0] === DEFAULT_PROXY_URL)
      ? [DEFAULT_PROXY_URL, LEGACY_PROXY_URL]
      : [...new Set(urls)];
  const preferred = proxies.indexOf(preferredProxy);
  if (preferred > 0) proxies.unshift(...proxies.splice(preferred, 1));
  return proxies;
}

function getCookieHeader(ctx: Context): string {
  return getSettingString(ctx, 'fanqieCookie', '');
}

function buildProxyRequestUrl(
  proxyBase: string,
  itemId: string,
  bookId?: string,
): string {
  const expanded = proxyBase.replace(
    /\{\{(item_id|book_id)\}\}|\{(itemId|bookId|item_id|book_id)\}/gi,
    (_match, legacy: string | undefined, modern: string | undefined) => {
      if (/^book/i.test(legacy || modern || '')) {
        if (!bookId)
          throw new Error(
            'Book ID unavailable; refresh the novel details and retry',
          );
        return bookId;
      }
      return itemId;
    },
  );
  const url = new URL(expanded);
  if (!/^https?:$/.test(url.protocol)) throw new Error('Invalid proxy URL');
  if (expanded !== proxyBase) return url.toString();

  // Tomato's third-party client accepts a complete batch_full endpoint and
  // returns an object keyed by the requested chapter ID.
  if (url.pathname.includes('/reading/reader/batch_full')) {
    url.searchParams.set('item_ids', itemId);
    for (const [key, value] of Object.entries({
      aid: '1967',
      device_platform: 'android',
      update_version_code: '0',
      key_register_ts: '0',
      iid: '0',
      epub: '0',
    })) {
      if (!url.searchParams.has(key)) url.searchParams.set(key, value);
    }
  } else {
    if (!/\/(?:content|chapter)\/?$/.test(url.pathname) && !url.search) {
      url.pathname = `${url.pathname.replace(/\/+$/, '')}/content`;
    }
    url.searchParams.set('item_id', itemId);
  }
  return url.toString();
}

function extractProxyPayload(
  payload: unknown,
  itemId: string,
  depth = 0,
): {
  content?: string;
  authorSpeak?: string;
} {
  if (!isRecord(payload) || depth > 4) return {};
  if (payload.code !== undefined && ![0, 200].includes(Number(payload.code)))
    return {};
  const id = payload.item_id ?? payload.itemId ?? payload.chapter_id;
  if (id !== undefined && String(id) !== itemId) return {};
  if (payload.isChapterLock === true || payload.isChapterLock === 1) return {};

  const content =
    typeof payload.content === 'string' && payload.content.trim()
      ? payload.content
      : typeof payload.text === 'string' && payload.text.trim()
        ? payload.text
        : undefined;
  if (content) {
    const authorSpeak =
      typeof payload.author_speak === 'string' && payload.author_speak.trim()
        ? payload.author_speak.trim()
        : undefined;
    return { content, authorSpeak };
  }

  // Only descend through known envelopes/the exact item, never another chapter.
  const containers = [
    payload[itemId],
    ...(Array.isArray(payload.data) ? payload.data : [payload.data]),
  ];
  for (const container of containers) {
    const found = extractProxyPayload(container, itemId, depth + 1);
    if (found.content) return found;
  }
  return {};
}

async function fetchProxyPayload(ctx: Context, url: string): Promise<unknown> {
  const timeout = proxyTimeoutSeconds(ctx.settings.fanqieProxyTimeout) * 1000;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      (async () => {
        const response = await ctx.fetch(url, {
          headers: { Accept: 'application/json, text/plain, */*' },
          signal: ctx.signal,
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const text = await response.text();
        try {
          return JSON.parse(text) as unknown;
        } catch {
          throw new Error('Invalid JSON');
        }
      })(),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error(`Timeout after ${timeout / 1000}s`)),
          timeout,
        );
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function proxyErrorReason(error: unknown): string {
  const message = error instanceof Error ? error.message : '';
  const reason = message.match(
    /HTTP \d{3}|Timeout after [\d.]+s|Invalid JSON|Book ID unavailable; refresh the novel details and retry|Invalid proxy URL|(?:net::)?ERR_[A-Z_]+|E(?:NOTFOUND|CONNRESET|CONNREFUSED|TIMEDOUT)/,
  )?.[0];
  return reason || 'Network error (DNS/TLS/connection)';
}

function isRetryableProxyError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : '';
  if (/Book ID unavailable|Invalid proxy URL/.test(message)) return false;
  const status = Number(message.match(/^HTTP (\d{3})$/)?.[1] || 0);
  return !status || status === 429 || status >= 500;
}

async function fetchFromProxy(
  ctx: Context,
  itemId: string,
  bookId?: string,
): Promise<{
  result?: ChapterResult;
  error?: string;
}> {
  const proxies = getProxyUrls(ctx);
  if (!proxies.length) return {};
  const retryCount = getRetryCount(
    ctx.settings.fanqieProxyRetryCount,
    DEFAULT_PROXY_RETRY_COUNT,
    MAX_PROXY_RETRY_COUNT,
  );
  const errors: string[] = [];
  for (const proxy of proxies) {
    let host = 'Proxy';
    try {
      host = new URL(proxy).host;
      const url = buildProxyRequestUrl(proxy, itemId, bookId);
      let proxyError = 'Proxy request failed';
      for (let retry = 0; retry <= retryCount; retry += 1) {
        try {
          const payload = await fetchProxyPayload(ctx, url);
          const attempt = renderProxyPayload(payload, itemId);
          if (attempt.result) {
            preferredProxy = proxy;
            return {
              result: {
                ...attempt.result,
                html: withChapterSourceNote(
                  ctx,
                  attempt.result.html ?? '',
                  CHAPTER_SOURCE_PROXY,
                ),
              },
            };
          }
          proxyError = attempt.error || 'Proxy returned empty chapter content';
          break;
        } catch (error) {
          if (ctx.signal.aborted) throw error;
          proxyError = proxyErrorReason(error);
          if (retry >= retryCount || !isRetryableProxyError(error)) break;
        }
      }
      errors.push(`${host}: ${proxyError}`);
    } catch (error) {
      if (ctx.signal.aborted) throw error;
      // Do not expose URLs/query tokens or cookies from native fetch errors.
      errors.push(`${host}: ${proxyErrorReason(error)}`);
    }
  }
  return { error: errors.join('; ') };
}

function renderProxyPayload(
  payload: unknown,
  itemId: string,
): {
  result?: ChapterResult;
  error?: string;
} {
  const { content: rawContent, authorSpeak } = extractProxyPayload(
    payload,
    itemId,
  );
  if (!rawContent) {
    return { error: 'Proxy returned empty chapter content' };
  }

  const decoded = hasPuaChars(rawContent)
    ? decodeReaderFont(rawContent)
    : rawContent;
  if (/data-fanqie-type=["']pay_tag["']/i.test(decoded)) {
    return { error: 'Proxy returned a locked chapter preview' };
  }
  let html = renderChapterBody(decoded, true);
  if (!html) {
    return { error: 'Proxy chapter content was empty after cleaning' };
  }

  if (authorSpeak) {
    const note = formatSummary(authorSpeak);
    if (note) {
      const noteHtml = note
        .split('\n')
        .map(line => `<p>${escapeHtml(line)}</p>`)
        .join('');
      html += `<hr /><p><strong>作者有话说：</strong></p>${noteHtml}`;
    }
  }

  return {
    result: {
      state: ChapterState.Ready,
      contentType: ContentType.Novel,
      html,
    },
  };
}

function withChapterSourceNote(
  ctx: Context,
  html: string,
  source: string,
): string {
  if (ctx.settings.fanqieShowChapterSource === false) return html;
  return `<p>Chương này được tải từ nguồn ${source}</p>${html}`;
}

function getRetryCount(value: unknown, fallback: number, max: number): number {
  const numeric =
    typeof value === 'string' && !value.trim() ? NaN : Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.min(max, Math.max(0, Math.floor(numeric)));
}

async function fetchReaderPage(
  ctx: Context,
  itemId: string,
  bookId: string | undefined,
  cookie: string,
): Promise<{ html: string; error?: unknown }> {
  const chapterUrl = bookId
    ? `${SITE}/reader/${itemId}?book_id=${bookId}`
    : `${SITE}/reader/${itemId}`;
  const headers: Record<string, string> = {
    Referer: `${SITE}/`,
  };
  if (cookie) headers.Cookie = cookie;

  const retryCount = getRetryCount(
    ctx.settings.fanqieRetryCount,
    DEFAULT_READER_RETRY_COUNT,
    MAX_READER_RETRY_COUNT,
  );
  let lastHtml = '';
  let lastError: unknown;
  for (let retry = 0; retry <= retryCount; retry += 1) {
    if (retry > 0) {
      await delay(READER_RETRY_DELAY_MS * retry, ctx.signal);
    }
    try {
      const response = await ctx.fetch(chapterUrl, {
        headers,
        signal: ctx.signal,
      });
      if (!response.ok) {
        lastHtml = '';
        lastError = new Error(
          `Fanqie request failed (${chapterUrl}): HTTP ${response.status}`,
        );
        if (
          response.status < 500 &&
          response.status !== 408 &&
          response.status !== 429
        ) {
          break;
        }
        continue;
      }
      lastHtml = await response.text();
      lastError = undefined;
      if (extractInitialState(lastHtml)) break;
    } catch (error) {
      if (ctx.signal.aborted) throw error;
      lastHtml = '';
      lastError = error;
    }
  }

  return { html: lastHtml, error: lastError };
}

async function fetchTextStrict(
  ctx: Context,
  url: string,
  referer = `${SITE}/`,
  cookie?: string,
): Promise<string> {
  const headers: Record<string, string> = {
    Referer: referer,
  };
  if (cookie) {
    headers.Cookie = cookie;
  }
  const response = await ctx.fetch(url, {
    headers,
    signal: ctx.signal,
  });
  if (!response.ok) {
    throw new Error(`Fanqie request failed (${url}): HTTP ${response.status}`);
  }
  return response.text();
}

async function fetchJson(
  ctx: Context,
  url: string,
  referer = `${SITE}/`,
): Promise<UnknownRecord> {
  const body = await fetchTextStrict(ctx, url, referer);
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new Error(`Fanqie returned invalid JSON for ${url}`);
  }
  if (!isRecord(parsed)) {
    throw new Error(`Fanqie returned unexpected payload for ${url}`);
  }
  return parsed;
}

async function fetchPlainBookInfo(
  ctx: Context,
  bookId: string,
): Promise<UnknownRecord | undefined> {
  try {
    const payload = await fetchJson(
      ctx,
      `${SITE}/api/book/info?bookId=${bookId}`,
      `${SITE}/page/${bookId}`,
    );
    return isRecord(payload.data) ? payload.data : undefined;
  } catch (error) {
    if (ctx.signal.aborted) throw error;
    return undefined;
  }
}

async function browse(
  ctx: Context,
  pageNo: number,
  filters: Values,
  term: string,
  latest: boolean,
): Promise<WorkPage> {
  if (!Number.isInteger(pageNo) || pageNo < 1)
    return { items: [], hasNextPage: false };

  const keyword = term || String(filters.keyword || '').trim();
  if (keyword) {
    return searchByTitle(ctx, keyword, pageNo);
  }

  const sort = latest ? '1' : (filters.sort as string) || '0';

  const params = new URLSearchParams({
    page_count: String(LIBRARY_PAGE_SIZE),
    page_index: String(pageNo - 1),
    gender: (filters.gender as string) || '-1',
    category_id: (filters.category as string) || '-1',
    creation_status: (filters.status as string) || '-1',
    word_count: (filters.wordCount as string) || '-1',
    book_type: '-1',
    sort,
  });

  const payload = await fetchJson(
    ctx,
    `${SITE}/api/library/book_list?${params.toString()}`,
    `${SITE}/library`,
  );

  if (payload.code !== 0) {
    if (pageNo > 1) return { items: [], hasNextPage: false };
    const message =
      typeof payload.message === 'string' && payload.message
        ? payload.message
        : 'Unknown API error';
    throw new Error(`Fanqie library request failed: ${message}`);
  }

  const data = isRecord(payload.data) ? payload.data : undefined;
  const bookList = Array.isArray(data?.book_list) ? data.book_list : [];
  const novels: Work[] = [];
  const seen = new Set<string>();
  const unresolvedTitles: { index: number; bookId: string }[] = [];

  for (const item of bookList) {
    if (!isRecord(item)) continue;
    const bookId =
      typeof item.book_id === 'string' || typeof item.book_id === 'number'
        ? String(item.book_id).trim()
        : '';
    const rawName =
      typeof item.book_name === 'string' ? item.book_name.trim() : '';
    if (!/^\d+$/.test(bookId) || !rawName || seen.has(bookId)) continue;
    seen.add(bookId);

    const novel: Work = {
      title: decodeLibraryFont(rawName),
      path: `/page/${bookId}`,
      cover: normalizeCover(item.thumb_url ?? item.thumb_uri),
    };
    novels.push(novel);
    if (hasPuaChars(novel.title)) {
      unresolvedTitles.push({ index: novels.length - 1, bookId });
    }
  }

  // Keep API fallback requests bounded while preserving the library order.
  let nextTitle = 0;
  await Promise.all(
    Array.from(
      { length: Math.min(BOOK_INFO_CONCURRENCY, unresolvedTitles.length) },
      async () => {
        while (nextTitle < unresolvedTitles.length) {
          const { index, bookId } = unresolvedTitles[nextTitle++];
          const info = await fetchPlainBookInfo(ctx, bookId);
          if (typeof info?.bookName === 'string' && info.bookName.trim()) {
            novels[index] = { ...novels[index], title: info.bookName.trim() };
          }
        }
      },
    ),
  );

  return {
    items: novels,
    hasNextPage:
      typeof data?.has_more === 'boolean' ? data.has_more : novels.length > 0,
  };
}

async function searchByTitle(
  ctx: Context,
  searchTerm: string,
  pageNo: number,
): Promise<WorkPage> {
  const term = searchTerm.trim();
  if (!term || !Number.isInteger(pageNo) || pageNo < 1)
    return { items: [], hasNextPage: false };

  const params = new URLSearchParams({
    device_platform: 'android',
    parent_enterfrom: 'novel_channel_search.tab.',
    offset: String((pageNo - 1) * SEARCH_PAGE_SIZE),
    aid: '1967',
    q: term,
  });

  const payload = await fetchJson(ctx, `${SEARCH_API}?${params.toString()}`);
  if (payload.code !== 0) {
    const message =
      typeof payload.message === 'string' && payload.message
        ? payload.message
        : 'Unknown search error';
    throw new Error(`Fanqie search failed: ${message}`);
  }

  const data = isRecord(payload.data) ? payload.data : undefined;
  const rows = Array.isArray(data?.ret_data) ? data.ret_data : [];
  const novels: Work[] = [];
  const seen = new Set<string>();

  for (const row of rows) {
    if (!isRecord(row)) continue;
    const genre =
      row.genre !== undefined && row.genre !== null
        ? String(row.genre).trim()
        : '0';
    if (genre && !READABLE_GENRES.has(genre)) continue;

    const bookId =
      typeof row.book_id === 'string' || typeof row.book_id === 'number'
        ? String(row.book_id).trim()
        : '';
    const title = typeof row.title === 'string' ? row.title.trim() : '';
    if (!/^\d+$/.test(bookId) || !title || seen.has(bookId)) continue;
    seen.add(bookId);

    const cover =
      normalizeImageUrl(row.thumb_url) ||
      normalizeImageUrl(row.audio_thumb_uri) ||
      undefined;

    novels.push({
      title,
      path: `/page/${bookId}`,
      cover,
    });
  }

  const hasNextPage =
    typeof data?.has_more === 'boolean'
      ? data.has_more
      : rows.length >= SEARCH_PAGE_SIZE;
  return { items: novels, hasNextPage };
}

function formatGenres(
  categoryV2: unknown,
  category: unknown,
  completeCategory: unknown,
): string[] {
  const genres = new Set<string>();

  const parseCategoryArray = (items: unknown[]) => {
    for (const entry of items) {
      if (!isRecord(entry)) continue;
      const name =
        typeof entry.Name === 'string'
          ? entry.Name.trim()
          : typeof entry.name === 'string'
            ? entry.name.trim()
            : '';
      if (name) genres.add(name);
    }
  };

  if (typeof categoryV2 === 'string' && categoryV2.trim()) {
    try {
      const parsed: unknown = JSON.parse(categoryV2);
      if (Array.isArray(parsed)) parseCategoryArray(parsed);
    } catch {
      // Ignore non-JSON categoryV2 values.
    }
  } else if (Array.isArray(categoryV2)) {
    parseCategoryArray(categoryV2);
  }

  for (const raw of [category, completeCategory]) {
    if (typeof raw !== 'string') continue;
    for (const part of raw.split(/[,，、/]+/)) {
      const trimmed = part.trim();
      if (trimmed) genres.add(trimmed);
    }
  }

  return [...genres];
}

function formatSummary(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const cleaned = raw
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean)
    .join('\n');
  return cleaned || undefined;
}

function formatReleaseTime(raw: unknown): string | undefined {
  const seconds = Number(raw);
  if (!Number.isFinite(seconds) || seconds <= 0) return undefined;
  const date = new Date(seconds * 1000);
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

function extractChaptersFromVolumes(
  volumes: unknown,
  volumeNames: unknown,
  bookId: string,
): Chapter[] {
  if (!Array.isArray(volumes)) return [];

  const validVolumes = volumes.filter(
    (volume): volume is unknown[] => Array.isArray(volume) && volume.length > 0,
  );
  const hasMultipleVolumes = validVolumes.length > 1;
  const names = Array.isArray(volumeNames) ? volumeNames : [];

  const chapters: Chapter[] = [];
  const seen = new Set<string>();

  volumes.forEach((volume: unknown, volumeIndex) => {
    if (!Array.isArray(volume) || !volume.length) return;
    const fallbackVolumeName =
      typeof names[volumeIndex] === 'string' ? names[volumeIndex].trim() : '';

    for (const entry of volume) {
      if (!isRecord(entry)) continue;
      const itemId =
        typeof entry.itemId === 'string' || typeof entry.itemId === 'number'
          ? String(entry.itemId).trim()
          : '';
      const rawTitle =
        typeof entry.title === 'string' ? entry.title.trim() : '';
      if (!/^\d+$/.test(itemId) || !rawTitle || seen.has(itemId)) continue;
      seen.add(itemId);

      const isPaid =
        Number(entry.needPay) === 1 ||
        Boolean(entry.isPaidPublication) ||
        Boolean(entry.isPaidStory);

      const order = Number(entry.realChapterOrder);
      const chapterNumber =
        Number.isInteger(order) && order > 0 ? order : chapters.length + 1;
      const volumeName =
        typeof entry.volume_name === 'string' && entry.volume_name.trim()
          ? entry.volume_name.trim()
          : fallbackVolumeName;

      const chapter: Chapter = {
        page: hasMultipleVolumes && volumeName ? volumeName : undefined,
        title: isPaid ? `🔒 ${rawTitle}` : rawTitle,
        path: `/reader/${itemId}?book_id=${bookId}`,
        releasedAt: formatReleaseTime(entry.firstPassTime),
        number: chapterNumber,
      };

      chapters.push(chapter);
    }
  });

  return chapters;
}

async function details(ctx: Context, novelPath: string): Promise<Details> {
  const bookId = extractNovelId(novelPath);
  if (!bookId) {
    throw new Error(`Invalid Fanqie novel path: ${novelPath}`);
  }

  const pageUrl = `${SITE}/page/${bookId}`;
  const html = await fetchTextStrict(ctx, pageUrl, `${SITE}/`);
  const state = extractInitialState(html);
  const pageState = state && isRecord(state.page) ? state.page : undefined;

  let info = pageState;
  if (!info || !info.bookName) {
    info = await fetchPlainBookInfo(ctx, bookId);
  }

  if (!info) {
    throw new Error(`Fanqie novel page data was not found for ${bookId}`);
  }

  let chapters = extractChaptersFromVolumes(
    pageState?.chapterListWithVolume,
    pageState?.volumeNameList,
    bookId,
  );

  if (!chapters.length) {
    const dirPayload = await fetchJson(
      ctx,
      `${SITE}/api/reader/directory/detail?bookId=${bookId}`,
      pageUrl,
    ).catch(error => {
      if (ctx.signal.aborted) throw error;
      return undefined;
    });
    const dirData =
      dirPayload && isRecord(dirPayload.data) ? dirPayload.data : undefined;
    chapters = extractChaptersFromVolumes(
      dirData?.chapterListWithVolume,
      dirData?.volumeNameList,
      bookId,
    );
  }

  const name =
    (typeof info.bookName === 'string' && info.bookName.trim()) || '';
  if (!name) {
    throw new Error(`Fanqie book title was not found for ${bookId}`);
  }

  const author =
    (typeof info.authorName === 'string' && info.authorName.trim()) ||
    (typeof info.author === 'string' && info.author.trim()) ||
    undefined;

  const creationStatus =
    info.creationStatus !== undefined && info.creationStatus !== null
      ? String(info.creationStatus)
      : '';
  const status =
    creationStatus === '0'
      ? WorkStatus.Completed
      : creationStatus === '1'
        ? WorkStatus.Ongoing
        : WorkStatus.Unknown;

  return {
    layout: chapters.some(c => c.page)
      ? ChapterLayout.Volume
      : ChapterLayout.Flat,
    title: name,
    path: `/page/${bookId}`,
    cover: normalizeCover(info.thumbUri ?? info.thumbUrl),
    authors: author ? [author] : [],
    summary: formatSummary(info.abstract ?? info.description),
    genres: formatGenres(info.categoryV2, info.category, info.completeCategory),
    status,
    chapters,
  };
}

function renderChapterBody(rawHtml: string, fromProxy = false): string {
  let source = rawHtml;
  const bodyMatch = source.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  if (bodyMatch) {
    source = bodyMatch[1];
  }

  const cleaned = source
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\?xml[\s\S]*?\?>/gi, '')
    .replace(/<!DOCTYPE[^>]*>/gi, '')
    .replace(/<div[^>]*data-fanqie-type=["']pay_tag["'][\s\S]*$/i, '')
    .replace(/<[^>]*$/, '')
    .replace(/<br\s*\/?>/gi, '\n');

  const $ = loadCheerio(`<div id="fq-root">${cleaned}</div>`);
  const root = $('#fq-root');
  root.find('script, style, head').remove();
  if (fromProxy) {
    root.find('h1.chapterTitle1, h1.fyTitle').remove();
  }

  const parts: string[] = [];

  const pushLine = (rawLine: string) => {
    const text = rawLine.replace(/[\u00a0\u3000]+/g, ' ').trim();
    if (!text) return;
    if (fromProxy && PROXY_WATERMARK_RE.test(text)) return;
    parts.push(`<p>${escapeHtml(text)}</p>`);
  };

  root.find('p, h1, h2, h3, h4, h5, h6, img').each((_idx, el) => {
    const node = $(el);
    const tag = el.tagName?.toLowerCase();

    if (tag === 'img') {
      const src = resolveChapterImageSrc(
        node.attr('src') || node.attr('data-src') || '',
      );
      if (src) {
        parts.push(`<img src="${escapeAttr(src)}" />`);
      }
      return;
    }

    if (node.find('p, h1, h2, h3, h4, h5, h6').length > 0) return;

    for (const line of node.text().split('\n')) {
      pushLine(line);
    }
  });

  if (!parts.length) {
    for (const line of root.text().split('\n')) {
      pushLine(line);
    }
  }

  return parts.join('');
}

async function chapter(
  ctx: Context,
  chapterPath: string,
  work: string,
): Promise<ChapterResult> {
  const itemId = extractChapterId(chapterPath);
  if (!itemId) {
    throw new Error(`Invalid Fanqie chapter path: ${chapterPath}`);
  }

  const cookie = getCookieHeader(ctx);
  let bookId =
    chapterPath.match(/[?&]book_id=(\d+)/)?.[1] || extractNovelId(work);
  const directAttempt = await fetchReaderPage(ctx, itemId, bookId, cookie);
  const html = directAttempt.html;
  if (directAttempt.error && !html) {
    const proxyAttempt = await fetchFromProxy(ctx, itemId, bookId);
    if (proxyAttempt.result) return proxyAttempt.result;
    throw directAttempt.error;
  }

  const state = extractInitialState(html);
  const readerState =
    state && isRecord(state.reader) ? state.reader : undefined;
  const chapterData =
    readerState && isRecord(readerState.chapterData)
      ? readerState.chapterData
      : undefined;
  const stateBookId = String(chapterData?.bookId ?? '');
  if (/^\d+$/.test(stateBookId)) {
    bookId = stateBookId;
  }

  if (!state) {
    const proxyAttempt = await fetchFromProxy(ctx, itemId, bookId);
    if (proxyAttempt.result) return proxyAttempt.result;

    if (/bdturing|captcha|verify/i.test(html)) {
      return {
        state: ChapterState.Checkpoint,
        contentType: ContentType.Novel,
        html:
          '<p>番茄小说触发了人机验证，请在浏览器中完成验证后重试。</p>' +
          '<p>Fanqie triggered a verification challenge. Complete verification in the browser and retry.</p>' +
          (proxyAttempt.error
            ? `<p>Proxy error: ${escapeHtml(proxyAttempt.error)}</p>`
            : '') +
          (!bookId
            ? '<p>Đường dẫn chương chưa có book_id. Hãy tải lại truyện để cập nhật đường dẫn chương, rồi thử lại. Nếu vẫn gặp CAPTCHA, hãy xác minh Fanqie trong trình duyệt.</p>'
            : ''),
        message: 'Fanqie verification challenge required in browser',
        noCache: true,
        noPrefetch: true,
      };
    }
    throw new Error(`Fanqie chapter state was not found for ${itemId}`);
  }

  const readerFonts = [
    ...new Set(
      [...html.matchAll(/awesome-font\/c\/([a-zA-Z0-9_-]+)/g)].map(match =>
        match[1].replace(/-(?:500|700)$/, ''),
      ),
    ),
  ];
  if (readerFonts.length > 0 && !readerFonts.includes(EXPECTED_READER_FONT)) {
    const proxyAttempt = await fetchFromProxy(ctx, itemId, bookId);
    if (proxyAttempt.result) return proxyAttempt.result;
    throw new Error(
      `Fanqie rotated chapter font (${readerFonts.join(', ')}); font mapping update required`,
    );
  }

  if (!chapterData) {
    const proxyAttempt = await fetchFromProxy(ctx, itemId, bookId);
    if (proxyAttempt.result) return proxyAttempt.result;
    throw new Error(`Fanqie chapter data missing for ${itemId}`);
  }

  const rawContent =
    typeof chapterData.content === 'string' ? chapterData.content : '';
  const decodedContent = decodeReaderFont(rawContent);
  const hasPayTag = /data-fanqie-type=["']pay_tag["']/i.test(decodedContent);
  const isPaidPublication = Boolean(chapterData.isPaidPublication);
  const isLocked =
    Boolean(chapterData.isChapterLock) ||
    Number(chapterData.needPay) === 1 ||
    isPaidPublication ||
    Boolean(chapterData.isPaidStory) ||
    hasPayTag;

  if (isLocked) {
    const proxyAttempt = await fetchFromProxy(ctx, itemId, bookId);
    if (proxyAttempt.result) return proxyAttempt.result;

    const previewHtml = renderChapterBody(decodedContent);
    const proxyNote = proxyAttempt.error
      ? `<p>Proxy error: ${escapeHtml(proxyAttempt.error)}</p>` +
        '<p>Nếu kết nối bị timeout, hãy đổi máy chủ nội dung trong cài đặt Fanqie hoặc thử mạng khác/VPN. Đổi DNS không khắc phục được mọi lỗi chặn IP hay định tuyến.</p>'
      : '';
    const noticeHtml =
      '<blockquote>' +
      '<p><strong>章节已锁定 / Chapter Locked</strong></p>' +
      (isPaidPublication
        ? '<p>本书为出版或付费会员章节，请在设置中配置可用的内容代理服务器或登录番茄小说会员账号。</p>' +
          '<p>This chapter belongs to a Fanqie paid/published book. Configure a working proxy URL or sign in with a Fanqie VIP account.</p>'
        : '<p>番茄小说网页端仅开放前10章免费阅读。请在插件设置中填写可用的“Máy chủ nội dung (Proxy URL)”或登录番茄小说SVIP账号。</p>' +
          '<p>Fanqie Web previews chapters after chapter 10. Configure a proxy server in plugin settings or sign in with a Fanqie SVIP account/cookie.</p>') +
      proxyNote +
      '</blockquote>';

    return {
      state: ChapterState.Checkpoint,
      contentType: ContentType.Novel,
      html: `${previewHtml}${noticeHtml}`,
      message: proxyAttempt.error
        ? `Locked chapter proxy failed (${proxyAttempt.error})`
        : isPaidPublication
          ? 'Fanqie paid publication chapter requires VIP login or proxy'
          : 'Chapters after chapter 10 on Fanqie Web require a proxy URL or SVIP login',
      noCache: true,
      noPrefetch: true,
    };
  }

  const contentHtml = renderChapterBody(decodedContent);
  if (!contentHtml) {
    throw new Error('Fanqie chapter content was empty or unavailable');
  }

  return {
    state: ChapterState.Ready,
    contentType: ContentType.Novel,
    html: withChapterSourceNote(ctx, contentHtml, CHAPTER_SOURCE_DIRECT),
  };
}

function resolveUrl(path: string, isNovel = true): string {
  if (isNovel) {
    const bookId = extractNovelId(path);
    if (bookId) return `${SITE}/page/${bookId}`;
  } else {
    const itemId = extractChapterId(path);
    if (itemId) return `${SITE}/reader/${itemId}`;
  }
  const clean = path.trim();
  if (/^https?:\/\//i.test(clean)) return clean;
  return `${SITE}${clean.startsWith('/') ? clean : `/${clean}`}`;
}

async function listing(
  ctx: Context,
  page: number,
  filters: Values,
  query = '',
  latest = false,
) {
  return browse(ctx, page, filters, query.trim(), latest);
}
export default definePlugin(
  {
    apiVersion: 3,
    id: 'fanqienovel.com',
    name: 'Fanqie',
    version: '1.1.4',
    baseUrl: SITE,
    assets: { icon: 'icon.png' },
    imageRequestInit: {
      headers: {
        Referer: `${SITE}/`,
      },
    },
    renderHomepage: () => [
      { type: HomepageType.Popular },
      { type: HomepageType.Latest },
    ],
    getFilters() {
      return [
        {
          key: 'keyword',
          label: '关键词搜索 (Search Keyword)',
          type: InputType.Text,
          defaultValue: '',
        },
        {
          key: 'gender',
          label: '频道 (Audience)',
          type: InputType.Picker,
          defaultValue: '',
          options: [
            { label: '全部 (All)', value: '' },
            { label: '男生 (Male)', value: '1' },
            { label: '女生 (Female)', value: '0' },
          ],
        },
        {
          key: 'category',
          label: '分类 (Category)',
          type: InputType.Picker,
          defaultValue: '',
          options: CATEGORY_OPTIONS,
        },
        {
          key: 'status',
          label: '状态 (Status)',
          type: InputType.Picker,
          defaultValue: '',
          options: [
            { label: '全部 (All)', value: '' },
            { label: '连载中 (Ongoing)', value: '1' },
            { label: '已完结 (Completed)', value: '0' },
          ],
        },
        {
          key: 'wordCount',
          label: '字数 (Word Count)',
          type: InputType.Picker,
          defaultValue: '',
          options: [
            { label: '全部 (Any Length)', value: '' },
            { label: '30万以下 (Under 300K)', value: '0' },
            { label: '30–50万 (300K–500K)', value: '1' },
            { label: '50–100万 (500K–1M)', value: '2' },
            { label: '100–200万 (1M–2M)', value: '3' },
            { label: '200万以上 (Over 2M)', value: '4' },
          ],
        },
        {
          key: 'sort',
          label: '排序 (Sort By)',
          type: InputType.Picker,
          defaultValue: '0',
          options: [
            { label: '最热 (Popular)', value: '0' },
            { label: '最新 (Latest)', value: '1' },
            { label: '字数 (Word Count)', value: '2' },
          ],
        },
      ];
    },
    getSettings: ({ savedSettings }) => [
      {
        type: InputType.Group,
        label: 'Hiển thị chương',
        children: [
          {
            key: 'fanqieShowChapterSource',
            label: 'Hiển thị dòng nguồn tải chương ở đầu chương',
            type: InputType.Switch,
            defaultValue: true,
          },
        ],
      },
      {
        type: InputType.Group,
        label: 'Máy chủ proxy',
        children: [
          {
            key: 'fanqieProxyUrl',
            label:
              'URL proxy (mỗi URL một mục; hỗ trợ {itemId}, {bookId}; xóa hết để tắt)',
            type: InputType.MultiText,
            defaultValue: proxyUrlValues(savedSettings.fanqieProxyUrl),
          },
          {
            key: 'fanqieProxyTimeout',
            label: 'Thời gian chờ mỗi proxy (giây)',
            type: InputType.Number,
            defaultValue: proxyTimeoutSeconds(savedSettings.fanqieProxyTimeout),
            min: 2,
            max: 60,
            step: 1,
          },
          {
            key: 'fanqieProxyRetryCount',
            label: 'Số lần thử lại mỗi proxy',
            type: InputType.Range,
            defaultValue: getRetryCount(
              savedSettings.fanqieProxyRetryCount,
              DEFAULT_PROXY_RETRY_COUNT,
              MAX_PROXY_RETRY_COUNT,
            ),
            min: 0,
            max: MAX_PROXY_RETRY_COUNT,
            step: 1,
          },
        ],
      },
      {
        type: InputType.Group,
        label: 'Đọc trực tiếp',
        children: [
          {
            key: 'fanqieRetryCount',
            label: 'Số lần thử lại khi tải chương trực tiếp',
            type: InputType.Range,
            defaultValue: getRetryCount(
              savedSettings.fanqieRetryCount,
              DEFAULT_READER_RETRY_COUNT,
              MAX_READER_RETRY_COUNT,
            ),
            min: 0,
            max: MAX_READER_RETRY_COUNT,
            step: 1,
          },
          {
            key: 'fanqieCookie',
            label: 'Cookie đăng nhập Fanqie SVIP (tùy chọn)',
            type: InputType.Password,
            defaultValue: '',
          },
        ],
      },
    ],
    search: ({ ctx, page, filters, query }) =>
      listing(ctx, page, filters, query),
    details: ({ ctx, path }) => details(ctx, path),

    chapter: ({ ctx, path, work }) => chapter(ctx, path, work),
    resolveUrl: ({ path, kind }) => resolveUrl(path, kind === 'work'),
  },
  events => {
    events.handle(
      NekoriEvents.HomepageAction,
      ({ ctx, page, filters, action }) =>
        listing(ctx, page, filters, '', action.type === HomepageType.Latest),
    );
  },
);
