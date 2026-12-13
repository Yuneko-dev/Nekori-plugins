import {
  type Chapter,
  ChapterLayout,
  type ChapterResult,
  ChapterState,
  ContentType,
  ContentWarning,
  type Context,
  definePlugin,
  HomepageType,
  InputType,
  NekoriEvents,
  type Work,
  WorkStatus,
} from '@nekori/api/plugin';
import { getUserAgent } from '@nekori/utils';
import { CheerioAPI, load as parseHTML } from 'cheerio';

// The site injects zero-width watermark characters into chapter text
// (U+200B, U+200C, U+2060, ...). Strip them so copied text stays readable.
const stripWatermark = (text: string): string =>
  // eslint-disable-next-line no-misleading-character-class -- intentional: matches watermark chars one by one
  text.replace(/[\u200B\u200C\u200D\u2060\uFEFF]/g, '');

const BLOCK_MESSAGE =
  'Nubee Truyện đang tạm chặn lượt đọc không đăng nhập từ mạng của bạn. Mở WebView của plugin, đăng nhập (miễn phí qua Google), rồi tải lại chương.';

const LOGIN_MESSAGE =
  'Chương này yêu cầu đăng nhập. Mở WebView của plugin, đăng nhập (miễn phí qua Google), rồi tải lại chương.';

// Server 403s empty / okhttp User-Agents (Cloudflare worker "Forbidden").
// Browser-like UAs (desktop or mobile) pass; use the host-configured one.
const userAgent = () => getUserAgent();
function requestHeaders(): Record<string, string> {
  return {
    'User-Agent': userAgent(),
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'vi-VN,vi;q=0.9,en;q=0.8',
    'Upgrade-Insecure-Requests': '1',
    'Sec-Fetch-Dest': 'document',
    'Sec-Fetch-Mode': 'navigate',
    'Sec-Fetch-Site': 'none',
    'Sec-Fetch-User': '?1',
    Referer: SITE + '/',
  };
}

async function fetchHtml(ctx: Context, url: string): Promise<string> {
  const res = await ctx.fetch(url, {
    headers: requestHeaders(),
  });
  if (!res.ok) {
    if (res.status === 403) throw new Error(BLOCK_MESSAGE);
    throw new Error(`HTTP ${res.status} khi tải ${url}`);
  }
  return res.text();
}

function parseNovelCards($: CheerioAPI, scopeSelector?: string): Work[] {
  const novels: Work[] = [];
  const seen = new Set<string>();
  $((scopeSelector ? scopeSelector + ' ' : '') + 'li.the-truyen')
    .not('.the-qc')
    .each((_, el) => {
      const anchor = $(el).find('a.the-truyen-lk').first();
      const href = anchor.attr('href') || '';
      // Hidden honeypot entries point at /truyen/loi-tua-nguoi-dich or
      // chuong-9999 — never collect them, fetching those URLs gets the
      // visitor IP blocked site-wide.
      if (!href.startsWith('/truyen/') || href.includes('nguoi-dich')) return;
      if ($(el).is('[hidden]') || $(el).closest('[hidden]').length) return;
      const name = anchor.find('h3').first().text().trim();
      if (!name || seen.has(href)) return;
      seen.add(href);
      const coverSrc = anchor.find('img.bia').first().attr('src');
      novels.push({
        title: name,
        path: href,
        cover: coverSrc ? new URL(coverSrc, SITE).href : undefined,
      });
    });
  return novels;
}
function checkpointContent(message: string): ChapterResult {
  return {
    state: ChapterState.Checkpoint,
    contentType: ContentType.Novel,
    html: `<p>${message}</p>`,
    message: message,
    noCache: true,
    noPrefetch: true,
  };
}
async function browse(
  ctx: Context,
  pageNo: number,
  latest: boolean,
  selectedGenres: readonly string[] = [],
) {
  if (pageNo > 1) return { items: [], hasNextPage: false };
  // Genre pages list every matching novel on one page and cannot be
  // combined with sorting on the site itself.
  if (selectedGenres.length > 0) {
    const results: Work[] = [];
    const seen = new Set<string>();
    for (const genre of selectedGenres) {
      const html = await fetchHtml(ctx, `${SITE}/the-loai/${genre}`);
      for (const novel of parseNovelCards(parseHTML(html))) {
        if (seen.has(novel.path)) continue;
        seen.add(novel.path);
        results.push(novel);
      }
    }
    return { items: results, hasNextPage: false };
  }

  const html = await fetchHtml(ctx, SITE);
  const $ = parseHTML(html);
  return {
    items: parseNovelCards($, latest ? 'section#moi' : 'section#doc-nhieu'),
    hasNextPage: false,
  };
}
const SITE = 'https://nubeetruyen.com';

export default definePlugin(
  {
    apiVersion: 3,
    id: 'nubeetruyen',
    name: 'Nubee Truyện',
    baseUrl: SITE,
    version: '1.1.0',
    assets: { icon: 'icon.png' },
    defaultContentType: ContentType.Novel,
    contentWarning: ContentWarning.Mixed,
    imageRequestInit: { headers: { Referer: SITE + '/' } },
    renderHomepage: () => [
      { type: HomepageType.Popular },
      { type: HomepageType.Latest },
    ],

    getFilters: () => [
      {
        key: 'genre',
        type: InputType.Checkbox,
        label: 'Thể loại',
        defaultValue: [],
        options: [
          { label: 'Cổ trang', value: 'co-trang' },
          { label: 'Hiện đại', value: 'hien-dai' },
          { label: 'Tương lai', value: 'tuong-lai' },
          { label: 'Bách hợp', value: 'bach-hop' },
          { label: 'Đam mỹ', value: 'dam-my' },
          { label: 'Ngôn tình', value: 'ngon-tinh' },
          { label: 'ABO', value: 'abo' },
          { label: 'Ngọt', value: 'ngot' },
          { label: 'Ngược', value: 'nguoc' },
          { label: 'HE', value: 'he' },
          { label: 'Trọng sinh', value: 'trong-sinh' },
          { label: 'Xuyên không', value: 'xuyen-khong' },
          { label: 'Cung đấu', value: 'cung-dau' },
          { label: 'Quyền mưu', value: 'quyen-muu' },
          { label: 'Sảng văn', value: 'sang-van' },
          { label: 'Nữ cường', value: 'nu-cuong' },
          { label: 'Báo thù', value: 'bao-thu' },
          { label: 'Hài hước', value: 'hai-huoc' },
          { label: 'Giới giải trí', value: 'gioi-giai-tri' },
          { label: 'Dị năng', value: 'di-nang' },
          { label: 'Linh dị', value: 'linh-di' },
          { label: 'Kinh dị', value: 'kinh-di' },
          { label: 'Trinh thám', value: 'trinh-tham' },
        ],
      },
    ],
    async search({ ctx, query, page, filters }) {
      const genres = Array.isArray(filters.genre) ? filters.genre : [];
      if (!query.trim() || genres.length) {
        const results = await browse(ctx, page, false, genres);
        const text = query.trim().toLowerCase();
        return text
          ? {
              items: results.items.filter(w =>
                w.title.toLowerCase().includes(text),
              ),
              hasNextPage: false,
            }
          : results;
      }
      const html = await fetchHtml(
        ctx,
        SITE + '/?q=' + encodeURIComponent(query) + '&trang=' + page + '#moi',
      );
      const items = parseNovelCards(parseHTML(html));
      return { items, hasNextPage: items.length > 0 };
    },
    async details({ ctx, path: novelPath }) {
      const html = await fetchHtml(ctx, SITE + novelPath);
      const $ = parseHTML(html);
      const coverSrc = $('article .truyen-bia img').first().attr('src');
      const cover = coverSrc ? new URL(coverSrc, SITE).href : undefined;

      const genres = $('p.giay-loai a')
        .map((_, el) => $(el).text().trim())
        .get()
        .filter(Boolean);
      let status: WorkStatus;

      const infoText = $('p.giay-tin').eq(1).text();
      if (/Hoàn/.test(infoText)) {
        status = WorkStatus.Completed;
      } else if (/Đang/.test(infoText)) {
        status = WorkStatus.Ongoing;
      } else {
        status = WorkStatus.Unknown;
      }

      const summary = $('.khoi-gioi-thieu p')
        .map((_, el) => $(el).text().trim())
        .get()
        .filter(Boolean)
        .join('\n');

      const chapters: Chapter[] = [];
      let chapterNumber = 0;
      $('ol.muc-luc li').each((_, li) => {
        // Hidden entries are honeypot links (chuong-9999, loi-nguoi-dich).
        // Fetching them blocks the visitor IP — skip them entirely.
        if ($(li).is('[hidden]')) return;
        const anchor = $(li).find('a').first();
        // Trap links also carry rel="nofollow"; real chapters never do.
        if ((anchor.attr('rel') || '').includes('nofollow')) return;
        const href = anchor.attr('href');
        const name = anchor.text().trim();
        if (!href || !name || href.includes('nguoi-dich')) return;
        chapterNumber += 1;
        chapters.push({
          title: name,
          path: href,
          number: chapterNumber,
        });
      });
      return {
        layout: ChapterLayout.Flat,
        chapters,
        path: novelPath,
        title: $('h1.giay-ten').first().text().trim() || 'Không có tiêu đề',
        cover,
        genres,
        status,
        summary,
      };
    },
    async chapter({ ctx, path: chapterPath }) {
      const res = await ctx.fetch(SITE + chapterPath, {
        headers: requestHeaders(),
      });
      if (res.status === 403) return checkpointContent(BLOCK_MESSAGE);
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} khi tải ${chapterPath}`);
      }
      const html = await res.text();
      const $ = parseHTML(html);

      if ($('title').text().includes('Mạng bị chặn')) {
        return checkpointContent(BLOCK_MESSAGE);
      }

      // From chapter 4 onward the site shows a login wall
      // ("Đăng nhập để đọc tiếp") with only a short excerpt for guests.
      if ($('.doc-chu').length === 0 && $('.can-dang-nhap').length) {
        return checkpointContent(LOGIN_MESSAGE);
      }

      const parts: string[] = [];
      $('.doc-chu p[data-d]').each((_, p) => {
        const inner = stripWatermark($(p).html() || '').trim();
        if (inner) parts.push(`<p>${inner}</p>`);
      });

      if (!parts.length) {
        throw new Error('Không đọc được nội dung chương: ' + chapterPath);
      }

      return {
        state: ChapterState.Ready,
        contentType: ContentType.Novel,
        html: parts.join(''),
      };
    },
    resolveUrl: ({ path }) => SITE + path,
  },
  events => {
    events.handle(NekoriEvents.HomepageAction, ({ ctx, page, action }) =>
      browse(ctx, page, action.type === HomepageType.Latest),
    );
  },
);
