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
import { type CheerioAPI, load } from 'cheerio';

const categories = [
  { label: 'Tất cả', value: '' },
  { label: 'Truyện Full', value: '/danh-sach/truyen-full/' },
  { label: 'Tiên Hiệp', value: '/the-loai/tien-hiep/' },
  { label: 'Huyền Huyễn', value: '/the-loai/huyen-huyen/' },
  { label: 'Kiếm Hiệp', value: '/the-loai/kiem-hiep/' },
  { label: 'Ngôn Tình', value: '/the-loai/ngon-tinh/' },
  { label: 'Đô Thị', value: '/the-loai/do-thi/' },
  { label: 'Đam Mỹ', value: '/the-loai/dam-my/' },
  { label: 'Lịch Sử', value: '/the-loai/lich-su/' },
];

async function request(
  ctx: Context,
  path: string,
  init?: Parameters<Context['fetch']>[1],
) {
  const url = ctx.baseUrl + path;
  const response = checkResponse(await ctx.fetch(url, init));
  const text = await response.text();
  assertNoChallenge(text, url, response.url);
  return text;
}

function cards(
  $: CheerioAPI,
  baseUrl: string,
  page: number,
  selector = '.book-list .image a[href], .row-custom .image a[href]',
) {
  const novels = new Map<string, Work>();
  $(selector).each((_, el) => {
    const link = $(el);
    const url = new URL(link.attr('href')!, baseUrl);
    const img = link.find('img');
    const title = (link.attr('title') || img.attr('alt') || '').trim();
    if (url.origin !== baseUrl || !/^\/[^/]+\/$/.test(url.pathname) || !title)
      return;
    const src = img.attr('data-src') || img.attr('src');
    novels.set(url.pathname, {
      title,
      path: url.pathname,
      cover: src ? new URL(src, baseUrl).href : undefined,
    });
  });
  const links = $('.pagination a[href]').toArray();
  const hasNextPage =
    novels.size > 0 &&
    (!links.length ||
      links.some(
        el =>
          el.attribs.rel === 'next' ||
          Number(el.attribs.href.match(/[?&]page=(\d+)/)?.[1]) > page,
      ));
  return { items: [...novels.values()], hasNextPage };
}

function chapters($: CheerioAPI, baseUrl: string, path: string) {
  const chapters = new Map<string, Chapter>();
  $('.list-chap > .col-sm-6:not(.book-list) li a[href]').each((_, el) => {
    const url = new URL(el.attribs.href, baseUrl);
    const title = $(el).text().trim();
    if (url.origin === baseUrl && url.pathname.startsWith(path) && title)
      chapters.set(url.pathname, { title, path: url.pathname });
  });
  return [...chapters.values()];
}

async function catalog(
  ctx: Context,
  page: number,
  filters: Values,
  isLatest = false,
) {
  const category = categories.find(option => option.value === filters.category);
  const path =
    category?.value ||
    (isLatest ? '/danh-sach/truyen-moi-cap-nhat/' : '/danh-sach/truyen-hot/');
  return cards(
    load(await request(ctx, path + '?page=' + page)),
    ctx.baseUrl,
    page,
  );
}

export default definePlugin(
  {
    apiVersion: 3,
    id: 'metruyenhot.me',
    name: 'Mê Truyện Hot',
    assets: { icon: 'icon.png' },
    baseUrl: 'https://metruyenhot.me',
    version: '1.2.0',
    renderHomepage: () => [
      { type: HomepageType.Popular },
      { type: HomepageType.Latest },
    ],
    getFilters: () => [
      {
        key: 'category',
        label: 'Danh mục',
        type: InputType.Picker,
        defaultValue: '',
        options: categories,
      },
    ],
    async search({ ctx, page, query, filters }) {
      const q = query.trim();
      if (!q)
        return Object.keys(filters).length
          ? catalog(ctx, page, filters)
          : { items: [], hasNextPage: false };
      const text = await request(ctx, '/ajax/search-story', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: new URLSearchParams({ q, page: String(page) }).toString(),
      });
      const data = JSON.parse(text) as { html?: string };
      return typeof data.html === 'string' && data.html
        ? cards(load(data.html), ctx.baseUrl, page, 'a[href]:has(img)')
        : { items: [], hasNextPage: false };
    },
    async details({ ctx, path }) {
      const $ = load(await request(ctx, path));
      const title = $('.wrap-detail h1.title').text().trim();
      if (!title) throw createPluginError(PluginError.NovelNotFound);
      const info = $('.wrap-detail .info p');
      const values = (pattern: RegExp) =>
        info
          .filter((_, el) => pattern.test($(el).text().trim()))
          .find('.rv-sr-a')
          .map((_, el) => $(el).text().trim())
          .get()
          .filter(Boolean);
      const state = info
        .filter((_, el) => /^trạng thái:/i.test($(el).text().trim()))
        .text()
        .toLowerCase();
      const summary = $('#more').parent();
      summary.find('#dots,#myBtn,script').remove();
      const cover = $(
        'meta[property="og:image:url"], meta[property="og:image"]',
      )
        .first()
        .attr('content');
      let totalPages = 1;
      $('a[href*="?page="]').each((_, el) => {
        const url = new URL(el.attribs.href, ctx.baseUrl + path);
        const page = Number(url.searchParams.get('page'));
        if (
          url.origin === ctx.baseUrl &&
          url.pathname.replace(/\/$/, '') === path.replace(/\/$/, '') &&
          Number.isSafeInteger(page)
        )
          totalPages = Math.max(totalPages, page);
      });
      return {
        path,
        title,
        cover: cover ? new URL(cover, ctx.baseUrl).href : undefined,
        authors: values(/^tác giả:/i),
        genres: values(/^thể loại:/i),
        summary:
          summary.text().trim() ||
          $('meta[property="og:description"]').attr('content'),
        status: /hoàn thành|hoàn tất|full/.test(state)
          ? WorkStatus.Completed
          : state.includes('đang ra')
            ? WorkStatus.Ongoing
            : WorkStatus.Unknown,
        chapters: chapters($, ctx.baseUrl, path),
        layout: ChapterLayout.Paged,
        totalPages,
      };
    },
    async getChapterPage({ ctx, path, page }) {
      const $ = load(await request(ctx, path + '?page=' + page));
      return { chapters: chapters($, ctx.baseUrl, path) };
    },
    async chapter({ ctx, path }) {
      const $ = load(await request(ctx, path));
      const content = $('.chapter-c').first();
      content.find('script, style, iframe, ins, form').remove();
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
