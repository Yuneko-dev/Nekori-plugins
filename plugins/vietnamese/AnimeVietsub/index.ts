import {
  type Chapter,
  ChapterLayout,
  ChapterState,
  ContentType,
  type Context,
  definePlugin,
  HomepageType,
  InputType,
  NekoriEvents,
  type SettingNode,
  type Values,
  type Work,
  WorkStatus,
} from '@nekori/api/plugin';
import { encodeHtmlEntities } from '@nekori/utils';
import { load as loadCheerio } from 'cheerio';

import filterFields from './filters';

const SITE = 'https://animevietsub.zone';

const settings = [
  {
    key: 'playMode',
    defaultValue: 'm3u8',
    label: 'Chế độ phát',
    type: InputType.Picker,
    options: [
      { label: 'm3u8 (giải mã)', value: 'm3u8' },
      { label: 'Embed (iframe)', value: 'embed' },
    ],
  },
  {
    key: 'enableDebug',
    defaultValue: false,
    label: 'Bật debug',
    type: InputType.Switch,
  },
] satisfies SettingNode[];

function isUrlAbsolute(url: string): boolean {
  if (url) {
    if (url.indexOf('//') === 0) return true;
    if (url.indexOf('://') === -1) return false;
    if (url.indexOf('.') === -1) return false;
    if (url.indexOf('/') === -1) return false;
    if (url.indexOf(':') > url.indexOf('/')) return false;
    if (url.indexOf('://') < url.indexOf('.')) return true;
  }
  return false;
}

function urlToPath(url: string): string {
  if (!isUrlAbsolute(url)) {
    return url;
  } else {
    const parsed = new URL(url);
    return url.slice(parsed.origin.length);
  }
}

async function fetchHTML(
  ctx: Context,
  url: string,
  isRetry = false,
): Promise<string> {
  const req = await ctx.fetch(url);
  const text = await req.text();
  // console.log('fetchHTML', url, req.status, isRetry, text);
  if (
    req.status === 403 &&
    text.includes('<title></title>') &&
    text.includes('<div></div>') &&
    /window\.location\.href\s*=\s*(["'`])(.*?)\1\s*;?/.test(text) &&
    !isRetry
  ) {
    console.warn('Redirected, trying to fetch HTML again', url);
    // Retry once
    return fetchHTML(ctx, url, true);
  }
  return text;
}

function checkCommonBlocked($: ReturnType<typeof loadCheerio>): void {
  if ($('.verification-status, #challenge-error-text').length > 0) {
    throw new Error(
      'Đã bị chặn bởi Cloudflare JS Challenge. Mở trang web trong WebView để xác minh.',
    );
  }
  if ($('.verification-section, .captcha-placeholder').length > 0) {
    throw new Error(
      'Đã bị chặn bởi Cloudflare Turnstile. Mở trang web trong WebView để xác minh.',
    );
  }
  if ($('.map-title, .map-notice-caution, #verify-form').length > 0) {
    throw new Error(
      'Bạn đang sử dụng VPN hoặc Proxy. Mở trang web trong WebView, trả lời câu hỏi xác minh rồi thử lại.',
    );
  }
}

function parseListHtml(html: string): Work[] {
  const novels: Work[] = [];
  const $ = loadCheerio(html);
  checkCommonBlocked($);
  const seen = new Set<string>();

  $('.TPostMv').each((_, el) => {
    const $el = $(el);
    const $a = $el.find('article a').first();
    const href = $a.attr('href') || '';
    if (!href || !/\/phim\//.test(href)) return;
    const path = urlToPath(href);
    if (seen.has(path)) return;
    seen.add(path);
    const name =
      $el.find('h2.Title').first().text().trim() ||
      $el.find('.TPMvCn .Title').first().text().trim() ||
      $a.attr('title') ||
      '';
    const cover =
      $el.find('img').first().attr('src') ||
      $el.find('img').first().attr('data-src') ||
      undefined;
    if (name) {
      novels.push({ title: name, path, cover });
    }
  });

  if (novels.length === 0) {
    $('.e-item, .row-display').each((_, el) => {
      const $el = $(el);
      const $a = $el.find('a.thumb, h3.title-item a, a').first();
      const href = $a.attr('href') || '';
      if (!href || !/\/phim\//.test(href)) return;
      const path = urlToPath(href);
      if (seen.has(path)) return;
      seen.add(path);
      const name =
        $el.find('h3.title-item').text().trim() || $a.attr('title') || '';
      const cover = $el.find('img').first().attr('src') || undefined;
      if (name) {
        novels.push({ title: name, path, cover });
      }
    });
  }

  return novels;
}

async function browse(
  ctx: Context,
  pageNo: number,
  filters: Values,
  latest = false,
): Promise<Work[]> {
  // Build filters into URL parameters
  const category = filters.category || 'all';
  const genreList =
    Array.isArray(filters.genre) && filters.genre.length
      ? filters.genre.join('-')
      : 'all';
  const season = filters.season || 'all';
  const year = filters.year || 'all';
  const studio = 'all'; // Not implemented in filters
  const age = encodeURIComponent(String(filters.ageRating || 'all'));
  const country = filters.country || 'all';
  const page = pageNo > 1 ? `trang-${pageNo}.html` : '';
  const url = new URL(
    `${SITE}/danh-sach/${category}/${genreList}/${season}/${year}/${studio}/${age}/${country}/${page}/`,
  );
  url.searchParams.set(
    'sort',
    latest ? 'latest' : String(filters.sort || 'view'),
  );
  // Build URL
  // https://animevietsub.zone/danh-sach/category/genre_list/season/year/studio/age/country/?sort={value}
  const html = await fetchHTML(ctx, url.toString());
  return parseListHtml(html);
}

async function keyword(
  ctx: Context,
  searchTerm: string,
  pageNo: number,
): Promise<Work[]> {
  const term = encodeURIComponent(searchTerm.trim());
  const url =
    pageNo <= 1
      ? `${SITE}/tim-kiem/${term}/F`
      : `${SITE}/tim-kiem/${term}/trang-${pageNo}.html`;
  const html = await fetchHTML(ctx, url);
  return parseListHtml(html);
}

function parseEpisodeList(html: string): Chapter[] {
  const $ = loadCheerio(html);
  checkCommonBlocked($);
  const chapters: Chapter[] = [];

  const seen = new Set<string>();
  $('#list-server .server').each((_, el) => {
    const $group = $(el);
    const name = $group.find('.server-name').first().text().trim();
    $group.find('ul.list-episode li.episode a.btn-episode').each((idx, el) => {
      const $a = $(el);
      const href = $a.attr('href') || '';
      if (!href) return;
      const path = urlToPath(href);
      if (seen.has(path)) return;
      seen.add(path);
      const epLabel = $a.attr('title')?.trim() || `Tập ${$a.text().trim()}`;
      const num = parseFloat($a.text().replace(/[^0-9.]/g, ''));
      chapters.push({
        title: epLabel,
        path,
        number: Number.isFinite(num) ? num : idx + 1,
        page: `AVS: ${name}`,
      });
    });
  });

  return chapters;
}

// ── Helper: build the HTML container for customJS ──
function buildPlayerHtml(
  ctx: Context,
  opts: {
    m3u8?: string;
    sources?: { file: string; type: string; label: string }[];
    iframe?: string;
    hash?: string;
    id?: string;
    referer?: string;
    site?: string;
    embedOnly?: boolean;
    bannerUrl?: string;
  },
): string {
  const esc = (s: string) => encodeHtmlEntities(s);

  const base: string[] = [
    `<meta name="nekori-debug-mode" content="${Boolean(ctx.settings.enableDebug)}">`,
  ];

  if (opts.embedOnly && opts.iframe) {
    return [
      ...base,
      '<meta name="nekori-video-mode" content="direct">',
      '<meta name="nekori-video-type" content="iframe">',
      `<meta name="nekori-video-url" content="${esc(opts.iframe)}">`,
    ].join('\n');
  }

  const attrs: string[] = ['id="avs-player-container"'];
  if (opts.bannerUrl) attrs.push(`data-banner="${esc(opts.bannerUrl)}"`);
  if (opts.m3u8) attrs.push(`data-m3u8="${esc(opts.m3u8)}"`);
  if (opts.sources)
    attrs.push(`data-sources="${esc(JSON.stringify(opts.sources))}"`);
  if (opts.iframe) attrs.push(`data-iframe="${esc(opts.iframe)}"`);
  if (opts.hash) attrs.push(`data-hash="${esc(opts.hash)}"`);
  if (opts.id) attrs.push(`data-id="${esc(opts.id)}"`);
  if (opts.referer) attrs.push(`data-referer="${esc(opts.referer)}"`);
  if (opts.site) attrs.push(`data-site="${esc(opts.site)}"`);
  attrs.push(`data-mode="${opts.embedOnly ? 'embed' : ctx.settings.playMode}"`);

  return [
    ...base,
    '<meta name="nekori-video-mode" content="lazy">',
    `<div ${attrs.join(' ')} style="display:none;"></div>`,
  ].join('\n');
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
    id: 'animevietsub',
    name: 'AnimeVietsub',
    baseUrl: SITE,
    version: '1.4.1',
    assets: { icon: 'icon.png', customJS: 'player.js' },
    defaultContentType: ContentType.Video,
    imageRequestInit: {
      headers: {
        Referer: SITE + '/',
      },
    },
    renderHomepage: () => [
      { type: HomepageType.Popular },
      { type: HomepageType.Latest },
    ],
    getFilters: () => filterFields,
    getSettings: () => settings,
    async search({ ctx, query, page, filters }) {
      if (!query.trim()) return filteredList(ctx, page, filters);
      const items = await keyword(ctx, query, page);
      return { items, hasNextPage: items.length > 0 };
    },
    async details({ ctx, path: novelPath }) {
      const url = SITE + novelPath;
      const html = await fetchHTML(ctx, url);
      if (!html) throw new Error('API error: ' + url);
      const $ = loadCheerio(html);
      checkCommonBlocked($);
      const novel = {
        path: novelPath,
        title:
          $('header.Container h1.Title').first().text().trim() ||
          $('h1.Title').first().text().trim() ||
          $('meta[property="og:title"]').attr('content') ||
          '',
        cover:
          $('.attachment-img-mov-md').attr('src') ||
          $('meta[property="og:image"]').attr('content') || // ele 1: banner, ele 2: cover
          $('.Image img').attr('src') ||
          undefined,
        summary:
          $('.Description').text().trim() ||
          $('meta[property="og:description"]').attr('content') ||
          '',
      };

      const genres: string[] = [];
      $('.InfoList a[href*="/the-loai/"]').each((_, el) => {
        const t = $(el).text().trim();
        if (t) genres.push(t);
      });
      const authors: string[] = [];
      let status: WorkStatus = WorkStatus.Unknown;
      let chapters: Chapter[] = [];

      $('.InfoList li').each((_, li) => {
        const label = $(li).find('strong').text().trim();
        if (/Đạo diễn/i.test(label)) {
          const author = $(li)
            .text()
            .replace(/Đạo diễn:?/i, '')
            .trim();
          if (author) authors.push(author);
        }
        if (/Trạng thái/i.test(label)) {
          const st = $(li)
            .text()
            .replace(/Trạng thái:?/i, '')
            .trim()
            .toLowerCase();
          if (/full|hoàn|complete|trọn bộ/.test(st))
            status = WorkStatus.Completed;
          else if (/đang|tập/.test(st)) status = WorkStatus.Ongoing;
          else status = WorkStatus.Unknown;
        }
      });

      // Chapter list: detail page only shows latest 3 in "Tập mới".
      // To get the full episode list (server "AnimeVsub") we visit the
      // latest episode page and parse the list-server section.
      const latestEpHref = $('.InfoList li.latest_eps a').first().attr('href');
      if (latestEpHref) {
        const epPageUrl = latestEpHref.startsWith('http')
          ? latestEpHref
          : SITE + latestEpHref;
        const epHtml = await fetchHTML(ctx, epPageUrl);
        chapters = parseEpisodeList(epHtml);
      }

      return {
        ...novel,
        authors,
        genres,
        status,
        chapters,
        layout: chapters.length ? ChapterLayout.Volume : ChapterLayout.Flat,
      };
    },
    async chapter({ ctx, path: chapterPath }) {
      const url = SITE + chapterPath;
      const html = await fetchHTML(ctx, url);
      if (!html) throw new Error('API error: ' + url);
      const $ = loadCheerio(html);
      // Get banner
      const img = $('img.TPostBg').first().attr('src')?.trim();
      // ── 1. Try extracting window.PLAYER_DATA from inline scripts ──
      const pdMatch = html.match(
        /window\.PLAYER_DATA\s*=\s*(\{[\s\S]*?\})\s*;?\s*<\/script>/,
      );
      if (pdMatch) {
        try {
          const rawJson = pdMatch[1].replace(/\\\//g, '/');
          const pd = JSON.parse(rawJson);

          // Case A: iframe player at stream.googleapiscdn.com
          // The player page is behind Cloudflare managed challenge, so
          // fetchText cannot reach it. Embed the iframe directly and let
          // the WebView handle the Cloudflare challenge + JWPlayer boot.
          if (
            pd.playTech === 'iframe' &&
            typeof pd.link === 'string' &&
            pd.link.includes('googleapiscdn.com')
          ) {
            if (ctx.settings.playMode === 'embed') {
              return {
                state: ChapterState.Ready,
                contentType: ContentType.Video,
                noCache: true,
                noPrefetch: true,
                html: buildPlayerHtml(ctx, {
                  iframe: pd.link,
                  embedOnly: true,
                  bannerUrl: img,
                }),
              };
            }
            return {
              state: ChapterState.Ready,
              contentType: ContentType.Video,
              noCache: true,
              noPrefetch: true,
              html: buildPlayerHtml(ctx, { iframe: pd.link, bannerUrl: img }),
            };
          }

          // Case B: api / all with sources array
          if (
            (pd.playTech === 'api' || pd.playTech === 'all') &&
            Array.isArray(pd.link)
          ) {
            const sources = pd.link.map(
              (s: { file?: string; type?: string; label?: string }) => ({
                file: (s.file || '').replace(/^&http/, 'http'),
                type: s.type || '',
                label: s.label || '',
              }),
            );
            return {
              state: ChapterState.Ready,
              contentType: ContentType.Video,
              noCache: true,
              noPrefetch: true,
              html: buildPlayerHtml(ctx, { sources, bannerUrl: img }),
            };
          }

          // Case C: api / all with single string link
          if (
            (pd.playTech === 'api' || pd.playTech === 'all') &&
            typeof pd.link === 'string'
          ) {
            const link = pd.link.replace(/^&http/, 'http');
            if (/\.m3u8(\?|$)/i.test(link)) {
              return {
                state: ChapterState.Ready,
                contentType: ContentType.Video,
                noCache: true,
                noPrefetch: true,
                html: buildPlayerHtml(ctx, {
                  m3u8: link,
                  referer: url,
                  bannerUrl: img,
                }),
              };
            }
            if (/\.(mp4|webm)(\?|$)/i.test(link)) {
              return {
                state: ChapterState.Ready,
                contentType: ContentType.Video,
                noCache: true,
                noPrefetch: true,
                html: buildPlayerHtml(ctx, {
                  sources: [{ file: link, type: 'mp4', label: '' }],
                  bannerUrl: img,
                }),
              };
            }
          }

          // Case D: iframe to non-googleapiscdn player
          if (pd.playTech === 'iframe' && typeof pd.link === 'string') {
            return {
              state: ChapterState.Ready,
              contentType: ContentType.Video,
              noCache: true,
              noPrefetch: true,
              html: buildPlayerHtml(ctx, {
                iframe: pd.link,
                embedOnly: true,
                bannerUrl: img,
              }),
            };
          }
        } catch (_) {
          //
        }
      }

      // ── 2. Fallback: extract data-hash/data-id for AJAX via customJS ──
      // The customJS handles the AJAX response: if the server returns an
      // iframe URL (e.g. googleapiscdn), it uses hidden-iframe token
      // extraction → direct m3u8 playback. Always allow this path.
      checkCommonBlocked($);
      const cleanPath = chapterPath.split('?')[0].split('#')[0];
      let $link = $(
        `a.btn-episode.episode-link[href$="${cleanPath}"], a.btn-episode.episode-link[href*="${cleanPath}"]`,
      ).first();
      if ($link.length === 0) {
        $link = $('#list-server .server-group')
          .filter((_, el) =>
            /AnimeVsub/i.test($(el).find('.server-name').text()),
          )
          .find('a.btn-episode.active')
          .first();
      }
      if ($link.length === 0) {
        $link = $('a.btn-episode.episode-link.active').first();
      }

      const dataHash = $link.attr('data-hash') || '';
      const dataId = $link.attr('data-id') || '';

      if (dataHash) {
        return {
          state: ChapterState.Ready,
          contentType: ContentType.Video,
          noCache: true,
          noPrefetch: true,
          html: buildPlayerHtml(ctx, {
            hash: dataHash,
            id: dataId,
            referer: url,
            site: SITE,
            bannerUrl: img,
          }),
        };
      }

      // ── 3. Last resort: embed the episode page in an iframe ──
      if (ctx.settings.playMode === 'embed') {
        return {
          state: ChapterState.Ready,
          contentType: ContentType.Video,
          noCache: true,
          noPrefetch: true,
          html: buildPlayerHtml(ctx, {
            iframe: url,
            embedOnly: true,
            bannerUrl: img,
          }),
        };
      }
      return {
        state: ChapterState.Checkpoint,
        message: 'Không tìm thấy nguồn video cho tập phim này.',
        contentType: ContentType.Video,
        noCache: true,
        noPrefetch: true,
        html: '<p style="color:#ff4444;font-size:14px;font-family:sans-serif;text-align:center;padding:16px;">Không tìm thấy nguồn video cho tập phim này.</p>',
      };
    },
    resolveUrl({ path }) {
      return SITE + path;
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
