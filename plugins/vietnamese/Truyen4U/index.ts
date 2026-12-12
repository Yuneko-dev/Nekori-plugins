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
  const stories = $('.storylist .story');
  const novels = new Map<string, Work>();
  stories.each((_, el) => {
    const story = $(el);
    const link = story.find('h2 a').first();
    const href = link.attr('href') || story.find('a.thumbnail').attr('href');
    const name = link.text().trim();
    if (!href || !name) return;
    const url = new URL(href, ctx.baseUrl);
    if (url.origin !== ctx.baseUrl || !/^\/[^/]+-\d+\/$/.test(url.pathname))
      return;
    const img = story.find('a.thumbnail img').first();
    const src = img.attr('data-src') || img.attr('src');
    novels.set(url.pathname, {
      title: name,
      path: url.pathname,
      cover: src ? new URL(src, ctx.baseUrl).href : undefined,
    });
  });

  const hasNextPage = $('a[rel=next],a[href*="page="]')
    .toArray()
    .some(el => {
      return (
        el.attribs.rel === 'next' ||
        Number(el.attribs.href?.match(/[?&]page=(\d+)/)?.[1]) > page
      );
    });
  return { items: [...novels.values()], hasNextPage };
}

function catalog(
  ctx: Context,
  page: number,
  filters: Values,
  isLatest = false,
) {
  const path = '/the-loai/' + filters.genre + '/';
  const params = new URLSearchParams();
  if (isLatest) params.set('filter', 'new');
  if (page > 1) params.set('page', String(page));
  const query = params.toString();
  return list(ctx, query ? path + '?' + query : path, page);
}

export default definePlugin(
  {
    apiVersion: 3,
    id: 'truyen4u.com',
    name: 'Truyen4U',
    assets: { icon: 'icon.png' },
    baseUrl: 'https://truyen4u.com',
    version: '1.2.0',
    contentWarning: ContentWarning.Mixed,
    imageRequestInit: { headers: { Referer: 'https://truyen4u.com/' } },
    renderHomepage: () => [
      { type: HomepageType.Popular },
      { type: HomepageType.Latest },
    ],
    getFilters: () => [
      {
        key: 'genre',
        label: 'Thể loại',
        type: InputType.Picker,
        defaultValue: 'ngon-tinh',
        options: [
          { label: 'Phiêu Lưu', value: 'phieu-luu' },
          { label: 'Hành Động', value: 'hanh-dong' },
          { label: 'Viễn Tưởng', value: 'vien-tuong' },
          { label: 'Bí Ẩn', value: 'bi-an' },
          { label: 'Hài Hước', value: 'hai-huoc' },
          { label: 'Cổ Điển', value: 'co-dien' },
          { label: 'Lịch Sử', value: 'lich-su' },
          { label: 'Tiểu Thuyết', value: 'tieu-thuyet' },
          { label: 'Truyện Ngắn', value: 'truyen-ngan' },
          { label: 'Ngôn Tình', value: 'ngon-tinh' },
          { label: 'Kinh Dị', value: 'kinh-di' },
          { label: 'Siêu Nhiên', value: 'sieu-nhien' },
        ],
      },
    ],
    search({ ctx, page, query, filters }) {
      const needle = query.trim();
      if (!needle)
        return Object.keys(filters).length
          ? catalog(ctx, page, filters)
          : { items: [], hasNextPage: false };
      return list(
        ctx,
        '/tim-kiem/' + encodeURIComponent(needle) + '?page=' + page,
        page,
      );
    },
    async details({ ctx, path }) {
      const $ = await document(ctx, path);
      const name = $('h1.title').first().text().trim();
      if (!name) throw createPluginError(PluginError.NovelNotFound);
      const cover = $('.center.thumb img, img[itemprop="image"]')
        .first()
        .attr('src');
      const state = $('p.story_completed').text().trim();
      const chapters = new Map<string, Chapter>();
      // The last chapter list is the full table of contents, not the recent preview.
      $('.chapters')
        .last()
        .find('li a[href]')
        .each((_, el) => {
          const a = $(el);
          const url = new URL(a.attr('href')!, ctx.baseUrl);
          const name = a.text().trim();
          if (
            url.origin === ctx.baseUrl &&
            url.pathname.startsWith(path) &&
            url.pathname !== path &&
            name
          ) {
            chapters.set(url.pathname, { path: url.pathname, title: name });
          }
        });
      const author = $('p.author a').first().text().trim();
      return {
        path,
        title: name,
        layout: ChapterLayout.Flat,
        cover: cover ? new URL(cover, ctx.baseUrl).href : undefined,
        authors: author ? [author] : [],
        genres: $('p.story_categories a')
          .map((_, el) => $(el).text().trim())
          .get()
          .filter(Boolean),
        summary: $('.description').first().text().trim() || undefined,
        status: /hoàn thành|hoàn tất/i.test(state)
          ? WorkStatus.Completed
          : /đang cập nhật|đang ra/i.test(state)
            ? WorkStatus.Ongoing
            : WorkStatus.Unknown,
        chapters: [...chapters.values()],
      };
    },
    async chapter({ ctx, path }) {
      const $ = await document(ctx, path);
      const content = $('.chapter-content, .chapter-body').first();
      content.find('script, style, form, iframe, ins, .chapter-end').remove();
      const html = content.html()?.trim();
      if (!html || (!content.text().trim() && !content.find('img').length))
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
