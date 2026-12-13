import {
  type Chapter,
  ChapterLayout,
  ChapterState,
  ContentWarning,
  type Context,
  definePlugin,
  HomepageType,
  NekoriEvents,
  type Work,
  WorkStatus,
} from '@nekori/api/plugin';
import { type CheerioAPI, load } from 'cheerio';

async function document(ctx: Context, path: string) {
  const response = await ctx.fetch(ctx.baseUrl + path);
  return load(response.ok ? await response.text() : '');
}

async function list(ctx: Context, page: number, query?: string) {
  const items: Work[] = [];
  if (page > 1 || query === '') return { items, hasNextPage: false };
  const $ = await document(
    ctx,
    query ? '/?s=' + encodeURIComponent(query) : '/',
  );
  const seen = new Set<string>();
  $(query ? 'a[href*="/truyen/"]' : 'a.ktc-rank-name[href]').each((_, el) => {
    const title = $(el).text().trim();
    const url = new URL(el.attribs.href, ctx.baseUrl);
    const path = url.pathname;
    if (
      !title ||
      url.origin !== ctx.baseUrl ||
      !/^\/truyen\/[^/]+\/$/.test(path) ||
      seen.has(path)
    )
      return;
    seen.add(path);
    const image = $(el).closest('li, article').find('img').first();
    const cover = image.attr('data-src') || image.attr('src');
    items.push({
      title,
      path,
      cover: cover ? new URL(cover, ctx.baseUrl).href : undefined,
    });
  });
  return { items, hasNextPage: false };
}

function chapters($: CheerioAPI, baseUrl: string) {
  const chapters: Chapter[] = [];
  $('a[href*="/chuong-"]').each((_, el) => {
    const url = new URL(el.attribs.href, baseUrl);
    const title = $(el).text().trim();
    if (!title || url.origin !== baseUrl) return;
    const path = url.pathname + url.search + url.hash;
    const number = Number(path.match(/chuong-(\d+)-[^/]+/)?.[1]);
    chapters.push({
      title,
      path,
      number: Number.isFinite(number) ? number : undefined,
    });
  });
  return chapters;
}

export default definePlugin(
  {
    apiVersion: 3,
    id: 'khotruyenchu',
    name: 'Khotruyenchu',
    assets: { icon: 'icon.png' },
    version: '1.1.0',
    baseUrl: 'https://khotruyenchu.fun',
    contentWarning: ContentWarning.Safe,
    renderHomepage: () => [{ type: HomepageType.Popular }],
    search: ({ ctx, page, query }) => list(ctx, page, query.trim()),
    async details({ ctx, path }) {
      const $ = await document(ctx, path);
      if (
        !$('body').children().length &&
        !$('meta[property="og:title"]').length
      )
        throw new Error('Không thể tải trang sách khotruyenchu.fun');
      const title =
        $('h1').first().text().trim() ||
        $('meta[property="og:title"]').attr('content') ||
        '';
      let totalPages = 1;
      $('a.page-numbers').each((_, el) => {
        const page = Number($(el).text().trim());
        if (Number.isSafeInteger(page)) totalPages = Math.max(totalPages, page);
      });
      const html = $.html();
      const author = html.match(/"author"\s*:\s*"([^"]+)"/)?.[1];
      const genre = html.match(/"genre"\s*:\s*"([^"]+)"/)?.[1];
      return {
        path,
        title: title.replace(/\s*-\s*.*$/, '').trim() || 'Không có tiêu đề',
        cover: $('meta[property="og:image"]').attr('content'),
        summary: $('meta[name="description"]').attr('content'),
        authors: author ? [author] : [],
        genres:
          genre
            ?.split(',')
            .map(value => value.trim())
            .filter(Boolean) || [],
        status: WorkStatus.Unknown,
        layout: ChapterLayout.Paged,
        totalPages,
        chapters: chapters($, ctx.baseUrl),
      };
    },
    async getChapterPage({ ctx, path, page }) {
      const url =
        page === 1 ? path : path.replace(/\/$/, '') + '/page/' + page + '/';
      return { chapters: chapters(await document(ctx, url), ctx.baseUrl) };
    },
    async chapter({ ctx, path }) {
      const $ = await document(ctx, path);
      const title = $('h1').first().text().trim();
      const content = $('.entry-content').html() || '';
      if (!content && !title) {
        return {
          state: ChapterState.Checkpoint,
          message: 'Không có nội dung chương, cần xác thực qua WebView',
          html: '<div>Không tìm thấy nội dung chương. Có thể trang bị chặn. Vui lòng mở trong WebView để xác thực và tải lại.</div>',
          noCache: true,
          noPrefetch: true,
        };
      }
      return {
        state: ChapterState.Ready,
        html:
          (title ? '<h1>' + $('<span>').text(title).html() + '</h1>\n' : '') +
          content,
      };
    },
  },
  events => {
    events.handle(NekoriEvents.HomepageAction, ({ ctx, page }) =>
      list(ctx, page),
    );
  },
);
