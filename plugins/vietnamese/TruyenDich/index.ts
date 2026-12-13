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

const chaptersPerPage = 50;

type Book = {
  '@type': string;
  description?: string;
  author?: { name?: string };
  image?: string;
};
async function document(ctx: Context, path: string, list = false) {
  const url = ctx.baseUrl + path;
  const response = checkResponse(await ctx.fetch(url), { search: list });
  if (response.status === 404) return load('');
  const html = await response.text();
  assertNoChallenge(html, url, response.url);
  return load(html);
}

async function list(ctx: Context, path: string, page: number) {
  const $ = await document(ctx, path, true);
  const listing = $('main section h2')
    .filter((_, el) =>
      /^(?:Thư viện|Tất cả truyện)\s/i.test($(el).text().trim()),
    )
    .first()
    .closest('section');
  const novels = new Map<string, Work>();
  (listing.length ? listing : $('main'))
    .find('a[href^="/doc-truyen/"]')
    .each((_, el) => {
      const a = $(el);
      const path = new URL(a.attr('href')!, ctx.baseUrl).pathname;
      if (!/^\/doc-truyen\/[^/]+$/.test(path)) return;
      const img = a.find('img').first();
      const name = (
        a.find('h2,h3,h4').first().text() ||
        img.attr('alt') ||
        ''
      ).trim();
      if (!name || novels.has(path)) return;
      const src = img.attr('src');
      novels.set(path, {
        path,
        title: name,
        cover: src ? new URL(src, ctx.baseUrl).href : undefined,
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
function parseChapters(ctx: Context, $: ReturnType<typeof load>, path: string) {
  const section = $('main h2, div[hidden][id^="S:"] h2')
    .filter((_, el) => $(el).text().trim() === 'Danh sách chương')
    .closest('section')
    .first();
  const chapters = new Map<string, Chapter>();
  section.find('a[href]').each((_, el) => {
    const a = $(el);
    const url = new URL(a.attr('href')!, ctx.baseUrl);
    if (
      url.origin !== ctx.baseUrl ||
      !url.pathname.startsWith(`${path}/`) ||
      !/\/chuong-\d+$/.test(url.pathname)
    )
      return;
    const number = Number(
      url.pathname.slice(url.pathname.lastIndexOf('-') + 1),
    );
    const title = a
      .find('span.truncate, h3.truncate, p.truncate')
      .first()
      .text()
      .trim();
    chapters.set(url.pathname, {
      title: title ? `Chương ${number}: ${title}` : `Chương ${number}`,
      path: url.pathname,
      number,
    });
  });
  return [...chapters.values()];
}

function field($: ReturnType<typeof load>, name: string) {
  return $('main span')
    .filter((_, el) => $(el).text().trim() === name)
    .first()
    .parent()
    .next('p')
    .text()
    .trim();
}

function parseBook($: ReturnType<typeof load>) {
  for (const el of $('script[type="application/ld+json"]').get()) {
    try {
      const book = JSON.parse($(el).text()) as Book | null;
      if (book?.['@type'] === 'Book') return book;
    } catch {
      continue;
    }
  }
}
function catalog(
  ctx: Context,
  page: number,
  filters: Values,
  isLatest = false,
) {
  const path =
    filters.category ||
    (isLatest ? '/danh-sach/truyen-moi' : '/danh-sach/truyen-hot');
  return list(ctx, String(path) + (page > 1 ? '?page=' + page : ''), page);
}

export default definePlugin(
  {
    apiVersion: 3,
    id: 'truyendich.space',
    name: 'Truyện Dịch AI',
    assets: { icon: 'icon.webp' },
    baseUrl: 'https://truyendich.space',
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
        options: [
          { label: 'Tất cả', value: '' },
          { label: 'Truyện Full', value: '/danh-sach/truyen-full' },
          { label: 'Tiên Hiệp', value: '/the-loai/tien-hiep' },
          { label: 'Kiếm Hiệp', value: '/the-loai/kiem-hiep' },
          { label: 'Ngôn Tình', value: '/the-loai/ngon-tinh' },
          { label: 'Đô Thị', value: '/the-loai/do-thi' },
          { label: 'Huyền Huyễn', value: '/the-loai/huyen-huyen' },
          { label: 'Khoa Huyễn', value: '/the-loai/khoa-huyen' },
          { label: 'Linh Dị', value: '/the-loai/linh-di' },
          { label: 'Đam Mỹ', value: '/the-loai/dam-my' },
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
        '/tim-kiem?' + new URLSearchParams({ q, page: String(page) }),
        page,
      );
    },
    async details({ ctx, path }) {
      const $ = await document(ctx, path);
      const name = $('main h1').text().trim();
      if (!name) throw createPluginError(PluginError.NovelNotFound);
      const book = parseBook($);
      const author = book?.author?.name || field($, 'Tác giả');
      const cover =
        book?.image ||
        $('meta[property="og:image"]').attr('content') ||
        $('img[src^="/anh-bia/"]').first().attr('src');
      const state = field($, 'Trạng thái');
      const chapters = parseChapters(ctx, $, path);
      const count = Number(field($, 'Số chương').replace(/\D/g, ''));
      const genres = $('main a[href^="/the-loai/"]')
        .map((_, el) => $(el).text().trim())
        .get();
      return {
        path,
        title: name,
        layout: ChapterLayout.Paged,
        authors: author ? [author] : [],
        summary:
          $('main div.prose').first().text().trim() ||
          book?.description ||
          undefined,
        cover: cover ? new URL(cover, ctx.baseUrl).href : undefined,
        genres: [...new Set(genres)].filter(Boolean),
        status: /hoàn thành|hoàn tất/i.test(state)
          ? WorkStatus.Completed
          : /đang ra|đang cập nhật/i.test(state)
            ? WorkStatus.Ongoing
            : WorkStatus.Unknown,
        chapters,
        totalPages: Math.max(1, Math.ceil(count / chaptersPerPage)),
      };
    },
    async getChapterPage({ ctx, path, page }) {
      const $ = await document(
        ctx,
        page === 1 ? path : path + '/trang-' + page,
      );
      return { chapters: parseChapters(ctx, $, path) };
    },
    async chapter({ ctx, path }) {
      const $ = await document(ctx, path);
      const content = $('#original-content-tab').first();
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
