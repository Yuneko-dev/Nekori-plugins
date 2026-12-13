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

async function document(ctx: Context, path: string) {
  const response = await ctx.fetch(ctx.baseUrl + path);
  if (!response.ok) throw new Error('Truyện Full HTTP ' + response.status);
  return load(await response.text());
}

async function list(ctx: Context, path: string, page: number) {
  const $ = await document(ctx, path);
  const items: Work[] = [];
  $('.list-truyen .row').each((_, el) => {
    const link = $(el).find('h3.truyen-title > a');
    const href = link.attr('href');
    if (!href) return;
    items.push({
      title: link.text(),
      cover: $(el).find("div[data-classname='cover']").attr('data-image'),
      path: href.replace(ctx.baseUrl, ''),
    });
  });
  const hasNextPage = $('.pagination a[href]')
    .toArray()
    .some(el => {
      const href = el.attribs.href;
      const next = href.match(/(?:\/trang-|[?&]page=)(\d+)/)?.[1];
      return Number(next) > page || el.attribs.rel === 'next';
    });
  return { items, hasNextPage };
}

function chapters($: CheerioAPI, baseUrl: string) {
  const items: Chapter[] = [];
  $('ul.list-chapter > li > a[href]').each((_, el) => {
    const path = el.attribs.href.replace(baseUrl, '');
    const number = Number(path.match(/\/chuong-(\d+)\//)?.[1]);
    items.push({
      title: $(el).text().trim(),
      path,
      number: Number.isFinite(number) ? number : undefined,
    });
  });
  return items;
}

function catalog(ctx: Context, page: number, filters: Values) {
  const sort = String(filters.sort || 'truyen-hot');
  const statuses = Array.isArray(filters.status) ? filters.status : [];
  const path = ['/danh-sach', sort, ...statuses, 'trang-' + page].join('/');
  return list(ctx, path, page);
}

export default definePlugin(
  {
    apiVersion: 3,
    id: 'truyenfull',
    name: 'Truyện Full',
    assets: { icon: 'icon.png' },
    version: '1.1.0',
    baseUrl: 'https://truyenfull.live',
    renderHomepage: () => [{ type: HomepageType.Popular }],
    getFilters: () => [
      {
        key: 'status',
        type: InputType.Checkbox,
        label: 'Tình trạng',
        defaultValue: [],
        options: [{ label: 'Đã hoàn thành', value: 'hoan' }],
      },
      {
        key: 'sort',
        type: InputType.Picker,
        label: 'Sắp xếp',
        defaultValue: 'truyen-hot',
        options: [
          { label: 'Truyện mới cập nhật', value: 'truyen-moi' },
          { label: 'Truyện hot', value: 'truyen-hot' },
          { label: 'Truyện full', value: 'truyen-full' },
          { label: 'Tiên hiệp hay', value: 'tien-hiep-hay' },
          { label: 'Kiếm hiệp hay', value: 'kiem-hiep-hay' },
          { label: 'Truyện teen hay', value: 'truyen-teen-hay' },
          { label: 'Ngôn tình hay', value: 'ngon-tinh-hay' },
          { label: 'Ngôn tình ngược', value: 'ngon-tinh-nguoc' },
          { label: 'Ngôn tình sủng', value: 'ngon-tinh-sung' },
          { label: 'Ngôn tình hài', value: 'ngon-tinh-hai' },
          { label: 'Đam mỹ hay', value: 'dam-my-hay' },
          { label: 'Đam mỹ hài', value: 'dam-my-hai' },
          { label: 'Đam mỹ h văn', value: 'dam-my-h-van' },
          { label: 'Đam mỹ sắc', value: 'dam-my-sac' },
        ],
      },
    ],
    search({ ctx, page, query, filters }) {
      if (!query.trim())
        return Object.keys(filters).length
          ? catalog(ctx, page, filters)
          : { items: [], hasNextPage: false };
      const params = new URLSearchParams({ tukhoa: query, page: String(page) });
      return list(ctx, '/tim-kiem?' + params, page);
    },
    async details({ ctx, path }) {
      const $ = await document(ctx, path);
      let totalPages = 1;
      $('ul.pagination.pagination-sm > li > a[href]').each((_, el) => {
        const page = Number(el.attribs.href.match(/\/trang-(\d+)\//)?.[1]);
        if (Number.isSafeInteger(page)) totalPages = Math.max(totalPages, page);
      });
      const author = $('h3:contains("Tác giả:")')
        .parent()
        .text()
        .replace('Tác giả:', '')
        .trim();
      const state = $('h3:contains("Trạng thái")').next().text().trim();
      return {
        path,
        title: $('div.book > img').attr('alt') || 'Không có tiêu đề',
        cover: $('div.book > img').attr('src'),
        summary: $('div.desc-text').text().trim(),
        authors: author ? [author] : [],
        genres: $('h3:contains("Thể loại")')
          .siblings()
          .map((_, el) => $(el).text().trim())
          .get()
          .filter(Boolean),
        status:
          state === 'Full'
            ? WorkStatus.Completed
            : state === 'Đang ra'
              ? WorkStatus.Ongoing
              : WorkStatus.Unknown,
        chapters: chapters($, ctx.baseUrl),
        totalPages,
        layout: ChapterLayout.Paged,
      };
    },
    async getChapterPage({ ctx, path, page }) {
      const $ = await document(
        ctx,
        page === 1 ? path : path + 'trang-' + page + '/#list-chapter',
      );
      return { chapters: chapters($, ctx.baseUrl) };
    },
    async chapter({ ctx, path }) {
      const $ = await document(ctx, path);
      return {
        state: ChapterState.Ready,
        html:
          ($('.chapter-title').html() || '') + ($('#chapter-c').html() || ''),
      };
    },
  },
  events => {
    events.handle(NekoriEvents.HomepageAction, ({ ctx, page, filters }) =>
      catalog(ctx, page, filters),
    );
  },
);
