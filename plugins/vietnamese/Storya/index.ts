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
  type Context,
  definePlugin,
  HomepageType,
  InputType,
  NekoriEvents,
  type Values,
  type Work,
  WorkStatus,
} from '@nekori/api/plugin';
import { load } from 'cheerio';

async function document(ctx: Context, path: string, list = false) {
  const url = ctx.baseUrl + path;
  const response = checkResponse(await ctx.fetch(url), { search: list });
  if (response.status === 404) return load('');
  const html = await response.text();
  assertNoChallenge(html, url, response.url);
  return load(html);
}

function cover(ctx: Context, src?: string) {
  if (!src) return undefined;
  const url = new URL(src, ctx.baseUrl);
  const value =
    url.origin === ctx.baseUrl && url.pathname === '/_next/image'
      ? new URL(url.searchParams.get('url') || src, ctx.baseUrl)
      : url;
  return /^https?:$/.test(value.protocol) ? value.href : undefined;
}

async function list(ctx: Context, path: string, page: number) {
  const $ = await document(ctx, path, true);
  const novels = new Map<string, Work>();
  $('main a[href^="/vi/stories/"]').each((_, el) => {
    const link = $(el);
    const { pathname: path } = new URL(link.attr('href')!, ctx.baseUrl);
    if (!/^\/vi\/stories\/[^/]+$/.test(path) || novels.has(path)) return;
    const heading = link.find('h2,h3').first();
    const img = link.find('img').add(link.closest('li').find('img')).first();
    const name = (
      heading.text() ||
      (link.parent().is('h2,h3') ? link.text() : '') ||
      img.attr('alt') ||
      ''
    ).trim();
    if (name)
      novels.set(path, {
        path,
        title: name,
        cover: cover(ctx, img.attr('src')),
      });
  });
  const hasNextPage = $('a[rel="next"], a[href*="page="]')
    .toArray()
    .some(
      el =>
        el.attribs.rel === 'next' ||
        Number(el.attribs.href.match(/[?&]page=(\d+)/)?.[1]) > page,
    );
  return { items: [...novels.values()], hasNextPage };
}
function chapters(
  ctx: Context,
  $: ReturnType<typeof load>,
  path: string,
): Chapter[] {
  const chapters = new Map<string, Chapter>();
  $('#chapters li a[href^="/vi/stories/"]').each((_, el) => {
    const link = $(el);
    const chapter = new URL(link.attr('href')!, ctx.baseUrl).pathname;
    const name = link.children('span.truncate').text().trim();
    if (name && chapter.startsWith(`${path}/`)) {
      const released = Date.parse(link.find('time').attr('datetime') || '');
      chapters.set(chapter, {
        title: name,
        path: chapter,
        releasedAt: Number.isFinite(released)
          ? new Date(released).toISOString()
          : undefined,
      });
    }
  });
  return [...chapters.values()];
}

function novelPage(ctx: Context, path: string, page = 1) {
  return document(ctx, `${path}?order=asc&cpage=${page}`);
}
async function catalog(
  ctx: Context,
  page: number,
  filters: Values,
  latest = false,
) {
  const { genre, status, sort } = filters;
  if (!latest && !genre && !status && !sort) {
    const items =
      page === 1 ? (await list(ctx, '/vi/rankings?tab=week', page)).items : [];
    return { items, hasNextPage: false };
  }
  const params = new URLSearchParams({ page: String(page) });
  if (genre) params.set('genre', String(genre));
  if (status) params.set('status', String(status));
  if (sort || !latest) params.set('sort', String(sort || 'reads'));
  return list(ctx, '/vi/stories?' + params, page);
}

export default definePlugin(
  {
    apiVersion: 3,
    id: 'storya.click',
    name: 'Storya',
    assets: { icon: 'icon.png' },
    baseUrl: 'https://storya.click',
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
          { label: 'Huyền Huyễn', value: 'huyen-huyen' },
          { label: 'Kiếm Hiệp', value: 'kiem-hiep' },
          { label: 'Khoa Huyễn', value: 'khoa-huyen' },
          { label: 'Ngôn Tình', value: 'ngon-tinh' },
          { label: 'Đô Thị', value: 'do-thi' },
          { label: 'Cổ Đại', value: 'co-dai' },
          { label: 'Đam Mỹ', value: 'dam-my' },
          { label: 'Xuyên Không', value: 'xuyen-khong' },
          { label: 'Linh Dị', value: 'linh-di' },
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
          { label: 'Tạm ngưng', value: 'hiatus' },
        ],
      },
      {
        key: 'sort',
        label: 'Sắp xếp',
        type: InputType.Picker,
        defaultValue: '',
        options: [
          { label: 'Mặc định', value: '' },
          { label: 'Đọc nhiều', value: 'reads' },
          { label: 'Đánh giá cao', value: 'rating' },
          { label: 'A–Z', value: 'title' },
        ],
      },
    ],
    search({ ctx, page, query, filters }) {
      const q = query.trim();
      if (!q)
        return Object.keys(filters).length
          ? catalog(ctx, page, filters)
          : { items: [], hasNextPage: false };
      return list(
        ctx,
        '/vi/search?' + new URLSearchParams({ q, page: String(page) }),
        page,
      );
    },
    async details({ ctx, path }) {
      const $ = await novelPage(ctx, path);
      const heading = $('main h1').first();
      const name = heading.text().trim();
      if (!name) throw createPluginError(PluginError.NovelNotFound);
      const metadata = heading.siblings().text();
      const rating = Number(metadata.match(/(\d+(?:\.\d+)?)\s*\/\s*10/)?.[1]);
      const genres = $('main a[href^="/vi/genres/"]')
        .map((_, el) => $(el).text().trim())
        .get();
      let totalPages = 1;
      $('#chapters a[href*="cpage="]').each((_, el) => {
        const page = Number(
          new URL($(el).attr('href')!, ctx.baseUrl).searchParams.get('cpage'),
        );
        if (Number.isSafeInteger(page)) totalPages = Math.max(totalPages, page);
      });
      return {
        path,
        title: name,
        layout: ChapterLayout.Paged,
        cover: cover(ctx, $('meta[property="og:image"]').attr('content')),
        genres: [...new Set(genres)].filter(Boolean),
        summary:
          $('main p.whitespace-pre-line').first().text().trim() ||
          $('meta[property="og:description"]').attr('content'),
        status: /hoàn thành/i.test(metadata)
          ? WorkStatus.Completed
          : /đang (ra|tiến hành)/i.test(metadata)
            ? WorkStatus.Ongoing
            : WorkStatus.Unknown,
        ratingOutOfFive: rating > 0 && rating <= 10 ? rating / 2 : undefined,
        chapters: chapters(ctx, $, path),
        totalPages,
      };
    },
    async getChapterPage({ ctx, path, page }) {
      return {
        chapters: chapters(ctx, await novelPage(ctx, path, page), path),
      };
    },
    async chapter({ ctx, path }) {
      const $ = await document(ctx, path);
      const content = $('div.reader-content').first();
      content.find('script, style, form, iframe, ins').remove();
      const html = content.html()?.trim();
      if (!html || !content.text().trim())
        throw createPluginError(PluginError.EmptyContent);
      return { state: ChapterState.Ready, html };
    },
  },
  events => {
    events.handle(
      NekoriEvents.HomepageAction,
      ({ ctx, page, filters, action }) =>
        catalog(ctx, page, filters, action.type === HomepageType.Latest),
    );
  },
);
