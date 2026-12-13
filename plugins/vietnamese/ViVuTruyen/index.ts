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
  ContentWarning,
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

type ChapterPaging = { basePath?: string; totalPages: number };

let lastPaging: { path: string; paging: ChapterPaging } | undefined;
async function readText(
  ctx: Context,
  path: string,
  referer?: string,
  listing = false,
) {
  const url = new URL(path, ctx.baseUrl).href;
  const response = checkResponse(
    await ctx.fetch(
      url,
      referer
        ? {
            headers: {
              'X-Requested-With': 'XMLHttpRequest',
              Referer: referer,
            },
          }
        : undefined,
    ),
    { search: listing },
  );
  if (response.status === 404) return '';
  const html = await response.text();
  assertNoChallenge(html, url, response.url);
  return html;
}

async function read(
  ctx: Context,
  path: string,
  referer?: string,
  listing = false,
) {
  return load(await readText(ctx, path, referer, listing));
}

function cards(
  ctx: Context,
  $: ReturnType<typeof load>,
  selector = '.list-truyen-item-wrap',
): Work[] {
  const novels = new Map<string, Work>();
  $(selector).each((_, el) => {
    const item = $(el);
    const link = item.find('h3 a, h4 a').first();
    const href = link.attr('href');
    const name = link.text().trim();
    if (!href || !name) return;
    const url = new URL(href, ctx.baseUrl);
    if (url.origin !== ctx.baseUrl || !/^\/truyen\/[^/]+$/.test(url.pathname))
      return;
    const img = item.find('img').first();
    const src = img.attr('data-src') || img.attr('src');
    novels.set(url.pathname, {
      path: url.pathname,
      title: name,
      cover: src ? new URL(src, ctx.baseUrl).href : undefined,
    });
  });
  return [...novels.values()];
}

async function list(ctx: Context, path: string, page: number) {
  const $ = await read(ctx, path, undefined, true);
  const items = cards(ctx, $);
  const hasNextPage = $('a[rel="next"], .pagination a[href]')
    .toArray()
    .some(el => {
      if (el.attribs.rel === 'next') return true;
      const href = el.attribs.href;
      const next =
        href?.match(/[?&]page=(\d+)/)?.[1] ?? href?.match(/\/(\d+)\/?$/)?.[1];
      return Number(next) > page;
    });
  return { items, hasNextPage };
}

async function latest(ctx: Context, pageNo: number) {
  if (pageNo <= 1) {
    return cards(
      ctx,
      await read(ctx, '/', undefined, true),
      '#contentstory .itemupdate',
    );
  }
  const body = await readText(
    ctx,
    `/loadmore/${pageNo}`,
    ctx.baseUrl + '/',
    true,
  );
  if (!body) return [];
  let fragment: unknown;
  try {
    fragment = (JSON.parse(body) as { data?: unknown } | null)?.data;
  } catch {
    throw createPluginError(PluginError.InvalidResponse);
  }
  if (typeof fragment !== 'string')
    throw createPluginError(PluginError.InvalidResponse);
  return cards(ctx, load(fragment), '.itemupdate');
}

function chapterPaging(ctx: Context, $: ReturnType<typeof load>, path: string) {
  const paging: ChapterPaging = { totalPages: 1 };
  $('a[href]').each((_, el) => {
    const href = $(el).attr('href')!;
    if (!href.includes(`${path}/`)) return;
    const url = new URL(href, ctx.baseUrl);
    if (url.origin !== ctx.baseUrl || !url.pathname.startsWith(`${path}/`))
      return;
    const match = url.pathname.slice(path.length).match(/^\/(\d+)\/(\d+)\/?$/);
    if (!match || !Number.isSafeInteger(Number(match[2]))) return;
    paging.basePath = `${path}/${match[1]}`;
    paging.totalPages = Math.max(paging.totalPages, Number(match[2]));
  });
  lastPaging = { path, paging };
  return paging;
}

function readChapters(
  ctx: Context,
  $: ReturnType<typeof load>,
  path: string,
): Chapter[] {
  const chapters = new Map<string, Chapter>();
  $('.chap-item a[href]').each((_, el) => {
    const link = $(el);
    const url = new URL(link.attr('href')!, ctx.baseUrl);
    const name = link.text().trim();
    if (
      name &&
      url.origin === ctx.baseUrl &&
      url.pathname.startsWith(`${path}/`)
    )
      chapters.set(url.pathname, { title: name, path: url.pathname });
  });
  return [...chapters.values()].reverse();
}

async function loadChapterPage(
  ctx: Context,
  path: string,
  paging: ChapterPaging,
  page: number,
  firstPage?: ReturnType<typeof load>,
) {
  // Source lists newest chapters first; Nekori page 1 starts at the beginning.
  const sourcePage = paging.totalPages - page + 1;
  if (sourcePage === 1)
    return readChapters(ctx, firstPage ?? (await read(ctx, path)), path);
  const $ = await read(
    ctx,
    `${paging.basePath}/${sourcePage}`,
    new URL(path, ctx.baseUrl).href,
  );
  const chapters = readChapters(ctx, $, path);
  if (!chapters.length) throw createPluginError(PluginError.InvalidResponse);
  return chapters;
}

async function catalog(
  ctx: Context,
  page: number,
  filters: Values,
  isLatest = false,
) {
  const genre = typeof filters.genre === 'string' ? filters.genre : '';
  if (!genre && isLatest) {
    const items = await latest(ctx, page);
    // The load-more endpoint supplies a fragment only, with an empty page at the end.
    return { items, hasNextPage: items.length > 0 };
  }
  const path = '/the-loai/' + (genre || 'tat-ca');
  return list(
    ctx,
    page > 1 ? path + '/' + page : genre ? path : path + '/',
    page,
  );
}

export default definePlugin(
  {
    apiVersion: 3,
    id: 'vivutruyen.com',
    name: 'ViVu Truyện',
    assets: { icon: 'icon.png' },
    baseUrl: 'https://vivutruyen.com',
    version: '1.2.0',
    contentWarning: ContentWarning.Mixed,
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
          { label: 'Đô Thị', value: 'do-thi' },
          { label: 'Ngôn Tình', value: 'ngon-tinh' },
          { label: 'Khoa Huyễn', value: 'khoa-huyen' },
          { label: 'Linh Dị', value: 'linh-di' },
          { label: 'Lịch Sử', value: 'lich-su' },
          { label: 'Hệ Thống', value: 'he-thong' },
          { label: 'Light Novel', value: 'light-novel' },
        ],
      },
    ],
    async search({ ctx, page, query, filters }) {
      const k = query.trim();
      if (!k)
        return Object.keys(filters).length
          ? catalog(ctx, page, filters)
          : { items: [], hasNextPage: false };
      return list(
        ctx,
        '/search?' + new URLSearchParams({ k, page: String(page) }),
        page,
      );
    },
    async details({ ctx, path }) {
      const $ = await read(ctx, path);
      const name = $('.book-info-text h1, h1').first().text().trim();
      if (!name || !$('.book-info-text').length)
        throw createPluginError(PluginError.NovelNotFound);
      const cover = $('.book-info-pic img').first().attr('src');
      const state = $('.label-status').first().text();
      const paging = chapterPaging(ctx, $, path);
      return {
        path,
        title: name,
        layout: ChapterLayout.Paged,
        authors: [
          $('.book-info-text a[href*="/tac-gia/"]').first().text().trim(),
        ].filter(Boolean),
        cover: cover ? new URL(cover, ctx.baseUrl).href : undefined,
        genres: $('.book-info-text a.label-tag')
          .map((_, el) => $(el).text().trim())
          .get()
          .filter(Boolean),
        status: /full|hoàn thành/i.test(state)
          ? WorkStatus.Completed
          : /đang (ra|cập nhật)/i.test(state)
            ? WorkStatus.Ongoing
            : WorkStatus.Unknown,
        summary:
          $('div[itemprop="description"]').first().text().trim() || undefined,
        chapters: await loadChapterPage(ctx, path, paging, 1, $),
        totalPages: paging.totalPages,
      };
    },

    async getChapterPage({ ctx, path, page }) {
      const $ = lastPaging?.path === path ? undefined : await read(ctx, path);
      const paging = $ ? chapterPaging(ctx, $, path) : lastPaging!.paging;
      return {
        chapters:
          page <= paging.totalPages
            ? await loadChapterPage(ctx, path, paging, page, $)
            : [],
      };
    },

    async chapter({ ctx, path }) {
      const $ = await read(ctx, path);
      const content = $('.truyen').first();
      content.find('script, style, iframe, form, ins').remove();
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
