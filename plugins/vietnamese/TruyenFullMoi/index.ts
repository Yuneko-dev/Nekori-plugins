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

async function document(ctx: Context, path: string, listing = false) {
  const url = ctx.baseUrl + path;
  const response = checkResponse(await ctx.fetch(url), { search: listing });
  if (response.status === 404) return load('');
  const html = await response.text();
  assertNoChallenge(html, url, response.url);
  return load(html);
}

async function list(ctx: Context, path: string, page: number) {
  const $ = await document(ctx, path, true);
  const novels = new Map<string, Work>();
  $('.col-list-info .truyen-title a[href]').each((_, el) => {
    const a = $(el);
    const url = new URL(a.attr('href')!, ctx.baseUrl);
    const name = a.text().trim();
    if (
      !name ||
      url.origin !== ctx.baseUrl ||
      !/^\/[^/]+\.\d+\/$/.test(url.pathname)
    )
      return;
    const img = a.closest('.col-list-info').siblings().find('img').first();
    const src = img.attr('data-src') || img.attr('src');
    novels.set(url.pathname, {
      path: url.pathname,
      title: name,
      cover: src ? new URL(src, ctx.baseUrl).href : undefined,
    });
  });

  const hasNextPage = $('.pagination a[href], a.next[href]')
    .toArray()
    .some(el => {
      const href = el.attribs.href;
      const next = href.match(/(?:\/trang-|[?&]paged=)(\d+)/)?.[1];
      return Number(next) > page || el.attribs.rel === 'next';
    });
  return { items: [...novels.values()], hasNextPage };
}

function chapters($: ReturnType<typeof load>, baseUrl: string) {
  const chapters = new Map<string, Chapter>();
  $('.list-chapter li a[href]').each((_, el) => {
    const a = $(el);
    const url = new URL(a.attr('href')!, baseUrl);
    const name = a.text().trim();
    if (
      name &&
      url.origin === baseUrl &&
      /^\/[^/]+\/[^/]+\.html$/.test(url.pathname)
    ) {
      chapters.set(url.pathname, { path: url.pathname, title: name });
    }
  });
  return [...chapters.values()];
}

function catalog(
  ctx: Context,
  page: number,
  filters: Values,
  isLatest = false,
) {
  const section =
    filters.category || (isLatest ? 'truyen-moi-cap-nhat' : 'truyen-hot');
  return list(
    ctx,
    '/' + section + '/' + (page > 1 ? 'trang-' + page + '/' : ''),
    page,
  );
}

export default definePlugin(
  {
    apiVersion: 3,
    id: 'truyenfullmoi.net',
    name: 'Truyện Full Mới (Truyện Hay TQ)',
    assets: { icon: 'icon.png' },
    version: '1.2.0',
    baseUrl: 'https://truyenhaytq.com',
    contentWarning: ContentWarning.Mixed,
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
        options: [
          { label: 'Tất cả', value: '' },
          { label: 'Truyện Full', value: 'truyen-full' },
          { label: 'Tiên Hiệp', value: 'truyen-tien-hiep' },
          { label: 'Kiếm Hiệp', value: 'truyen-kiem-hiep' },
          { label: 'Huyền Huyễn', value: 'truyen-huyen-huyen' },
          { label: 'Đô Thị', value: 'truyen-do-thi' },
          { label: 'Ngôn Tình', value: 'truyen-ngon-tinh' },
          { label: 'Khoa Huyễn', value: 'truyen-khoa-huyen' },
          { label: 'Linh Dị', value: 'truyen-linh-di' },
          { label: 'Lịch Sử', value: 'truyen-lich-su' },
        ],
      },
    ],
    async search({ ctx, page, query, filters }) {
      const tukhoa = query.trim();
      if (!tukhoa)
        return Object.keys(filters).length
          ? catalog(ctx, page, filters)
          : { items: [], hasNextPage: false };
      return list(
        ctx,
        '/tim-kiem/?' + new URLSearchParams({ tukhoa, paged: String(page) }),
        page,
      );
    },
    async details({ ctx, path }) {
      const $ = await document(ctx, path);
      const name = $('h1, h3.title').first().text().trim();
      if (!name) throw createPluginError(PluginError.NovelNotFound);
      const cover = $('img[itemprop="image"]').first().attr('src');
      const info = $('.info').first();
      const state = info
        .find('div')
        .filter((_, el) => /^trạng thái:/i.test($(el).text().trim()))
        .last()
        .text();
      let totalPages = 1;
      $('.pagination a[href]').each((_, el) => {
        const url = new URL($(el).attr('href')!, ctx.baseUrl);
        if (url.origin !== ctx.baseUrl || !url.pathname.startsWith(path))
          return;
        const page = Number(url.pathname.match(/\/trang-(\d+)\/$/)?.[1]);
        if (Number.isSafeInteger(page)) totalPages = Math.max(totalPages, page);
      });

      const author = info.find('[itemprop="author"]').first().text().trim();
      return {
        path,
        title: name,
        authors: author ? [author] : [],
        summary: $('.desc-text').first().text().trim() || undefined,
        genres: info
          .find('[itemprop="genre"]')
          .map((_, el) => $(el).text().trim())
          .get()
          .filter(Boolean),
        cover: cover ? new URL(cover, ctx.baseUrl).href : undefined,
        status: /hoàn thành|hoàn tất|full/i.test(state)
          ? WorkStatus.Completed
          : /đang (ra|cập nhật)/i.test(state)
            ? WorkStatus.Ongoing
            : WorkStatus.Unknown,
        totalPages,
        layout: ChapterLayout.Paged,
        chapters: chapters($, ctx.baseUrl),
      };
    },
    async getChapterPage({ ctx, path, page }) {
      const $ = await document(
        ctx,
        page === 1 ? path : path + 'trang-' + page + '/',
      );
      return { chapters: chapters($, ctx.baseUrl) };
    },
    async chapter({ ctx, path }) {
      const $ = await document(ctx, path);
      const content = $('#chapter-c').first();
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
