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

type CatalogNovel = { name?: unknown; slug?: unknown; img?: unknown };

async function read(ctx: Context, path: string, listing = false) {
  const url = new URL(path, ctx.baseUrl).href;
  const response = checkResponse(await ctx.fetch(url), { search: listing });
  if (response.status === 404) return load('');
  const html = await response.text();
  assertNoChallenge(html, url, response.url);
  return load(html);
}

async function list(ctx: Context, path: string, page?: number) {
  const $ = await read(ctx, path, true);
  const novels = new Map<string, Work>();
  $('.catx-card__wrapper').each((_, el) => {
    const card = $(el);
    const title = card.find('.catx-card__title').first();
    const name = title.text().trim();
    const href =
      title.find('a[href]').first().attr('href') ??
      title.closest('a[href]').attr('href');
    if (!href || !name) return;
    const url = new URL(href, ctx.baseUrl);
    if (url.origin !== ctx.baseUrl || !/^\/[^/]+\/$/.test(url.pathname)) return;
    const img = card.find('img').first().attr('src');
    novels.set(url.pathname, {
      path: url.pathname,
      title: name,
      cover: img ? new URL(img, ctx.baseUrl).href : undefined,
    });
  });
  const hasNextPage =
    page !== undefined &&
    $('a[rel="next"], .pagination a[href], .catx-pagination a[href]')
      .toArray()
      .some(
        el =>
          el.attribs.rel === 'next' ||
          Number(el.attribs.href?.match(/\/(\d+)\/?$/)?.[1]) > page,
      );
  return { items: [...novels.values()], hasNextPage };
}

async function completedGenre(ctx: Context, pageNo: number, genre: string) {
  const url = ctx.baseUrl + '/ajax';
  const response = checkResponse(
    await ctx.fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: new URLSearchParams({
        page: String(pageNo),
        sort: 'full',
        slug: genre,
        type: 'cate_sort',
      }).toString(),
    }),
    { search: true },
  );
  if (response.status === 404) return [];
  const body = await response.text();
  assertNoChallenge(body, url, response.url);
  let data: unknown;
  try {
    data = (JSON.parse(body) as { data?: unknown } | null)?.data;
  } catch {
    throw createPluginError(PluginError.InvalidResponse);
  }
  if (!Array.isArray(data))
    throw createPluginError(PluginError.InvalidResponse);
  const novels = new Map<string, Work>();
  for (const novel of data as (CatalogNovel | null)[]) {
    const slug = novel?.slug;
    const name = typeof novel?.name === 'string' ? novel.name.trim() : '';
    if (typeof slug !== 'string' || !/^[a-z0-9-]+$/i.test(slug) || !name)
      continue;
    const path = `/${slug}/`;
    const image = novel?.img;
    novels.set(path, {
      path,
      title: name,
      cover:
        typeof image === 'string' && image.trim()
          ? new URL(image, 'https://cdn.webnovel.vn/img/nor/').href
          : undefined,
    });
  }
  return [...novels.values()];
}

function chapters(
  ctx: Context,
  $: ReturnType<typeof load>,
  path: string,
): Chapter[] {
  const chapters = new Map<string, Chapter>();
  $('#chapterList a.chapter-item__link[href]').each((_, el) => {
    const a = $(el);
    const url = new URL(a.attr('href')!, ctx.baseUrl);
    if (
      url.origin !== ctx.baseUrl ||
      !url.pathname.startsWith(`${path}chuong-`)
    )
      return;
    const index = a.find('.chapter-item__index').text().trim();
    const title = a.find('.chapter-item__title').text().trim();
    const name =
      index && title
        ? `Chương ${index}: ${title}`
        : title || (index ? `Chương ${index}` : '');
    if (name) chapters.set(url.pathname, { path: url.pathname, title: name });
  });
  return [...chapters.values()];
}

async function catalog(
  ctx: Context,
  page: number,
  filters: Values,
  isLatest = false,
) {
  const genre = typeof filters.genre === 'string' ? filters.genre : '';
  const completed = filters.status === 'full';
  if (genre && completed) {
    const items = await completedGenre(ctx, page, genre);
    // The category AJAX response has no numbered pager.
    return { items, hasNextPage: items.length > 0 };
  }
  const section =
    genre ||
    (completed
      ? 'truyen-full'
      : isLatest
        ? 'all'
        : 'truyen-duoc-xem-nhieu-nhat');
  return list(ctx, '/' + section + '/' + (page > 1 ? page + '/' : ''), page);
}

export default definePlugin(
  {
    apiVersion: 3,
    id: 'webnovel.vn',
    name: 'WebNovel.vn',
    assets: { icon: 'icon.png' },
    baseUrl: 'https://webnovel.vn',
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
          { label: 'Lịch Sử', value: 'lich-su' },
        ],
      },
      {
        key: 'status',
        label: 'Tình trạng',
        type: InputType.Picker,
        defaultValue: '',
        options: [
          { label: 'Tất cả', value: '' },
          { label: 'Đã full', value: 'full' },
        ],
      },
    ],
    async search({ ctx, page, query, filters }) {
      const tukhoa = query.trim();
      if (!tukhoa)
        return Object.keys(filters).length
          ? catalog(ctx, page, filters)
          : { items: [], hasNextPage: false };
      if (page !== 1) return { items: [], hasNextPage: false };
      return list(ctx, '/tim-kiem/?' + new URLSearchParams({ tukhoa }));
    },
    async details({ ctx, path }) {
      const $ = await read(ctx, path);
      const name = $('.book-detail__title').first().text().trim();
      if (!name) throw createPluginError(PluginError.NovelNotFound);
      const cover = $('.book-detail__cover img').first().attr('src');
      const state = $('.book-detail__status .status__text').text().trim();
      let totalPages = 1;
      $('#panel-chapters .chapters-pagination a[href]').each((_, el) => {
        const url = new URL($(el).attr('href')!, ctx.baseUrl);
        if (url.origin !== ctx.baseUrl || !url.pathname.startsWith(path))
          return;
        const match = url.pathname.slice(path.length).match(/^(\d+)\/$/);
        if (match && Number.isSafeInteger(Number(match[1])))
          totalPages = Math.max(totalPages, Number(match[1]));
      });
      return {
        path,
        title: name,
        layout: ChapterLayout.Paged,
        totalPages,
        cover: cover ? new URL(cover, ctx.baseUrl).href : undefined,
        authors: [$('.book-detail__author').first().text().trim()].filter(
          Boolean,
        ),
        genres: $('.book-detail__genres .genre')
          .map((_, el) => $(el).text().trim())
          .get()
          .filter(Boolean),
        summary:
          $('#panel-summary .book-detail__summary').first().text().trim() ||
          undefined,
        status: /đã hoàn|hoàn thành|full/i.test(state)
          ? WorkStatus.Completed
          : /đang (ra|cập nhật|dịch)/i.test(state)
            ? WorkStatus.Ongoing
            : WorkStatus.Unknown,
        chapters: chapters(ctx, $, path),
      };
    },

    async getChapterPage({ ctx, path, page }) {
      const $ = await read(ctx, page === 1 ? path : `${path}${page}/`, true);
      return { chapters: chapters(ctx, $, path) };
    },

    async chapter({ ctx, path }) {
      const $ = await read(ctx, path);
      const content = $('#chapter-c').first();
      if (content.find('.unlock__chapter').length) {
        throw createPluginError(PluginError.AuthRequired, {
          message: 'Chương này cần được mở khóa trên WebNovel.vn.',
          url: new URL(path, ctx.baseUrl).href,
        });
      }
      content.find('.bastorypush, script, style, form, iframe, ins').remove();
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
