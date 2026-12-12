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
const categories = [
  { label: 'Truyện ma', value: '/tim-truyen-ma' },
  { label: 'Kiếm hiệp', value: '/truyen-kiem-hiep' },
  { label: 'Truyện cười', value: '/tim-truyen-cuoi' },
];

const searchKey = (text: string) =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/\s+/g, ' ')
    .trim();

async function list(ctx: Context, category: string, page: number) {
  const $ = await document(ctx, category + '?page=' + page, true);
  const novels = new Map<string, Work>();
  $('a[href] > img.story-image').each((_, el) => {
    const img = $(el);
    const url = new URL(img.parent().attr('href')!, ctx.baseUrl);
    const name = (
      img.closest('.d-flex').find('h2').first().text() ||
      img.attr('alt') ||
      ''
    ).trim();
    if (
      !name ||
      url.origin !== ctx.baseUrl ||
      !/^\/truyen\/[^/]+$/.test(url.pathname)
    )
      return;
    const src = img.attr('src');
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

export default definePlugin(
  {
    apiVersion: 3,
    id: 'truyenc.com',
    name: 'Truyện C',
    assets: { icon: 'icon.png' },
    baseUrl: 'https://truyenc.com',
    version: '1.1.0',
    contentWarning: ContentWarning.Mixed,
    imageRequestInit: { headers: { Referer: 'https://truyenc.com/' } },
    renderHomepage: () => [{ type: HomepageType.Popular }],
    getFilters: () => [
      {
        key: 'category',
        label: 'Thể loại',
        type: InputType.Picker,
        defaultValue: categories[0].value,
        options: categories,
      },
    ],
    async search({ ctx, page, query, filters }) {
      const needle = searchKey(query);
      const selected = categories.find(
        entry => entry.value === filters.category,
      );
      if (!needle && selected) return list(ctx, selected.value, page);
      if (!needle || page !== 1) return { items: [], hasNextPage: false };
      // The source has no search API. Search just the first page of the selected catalogs.
      const groups = await Promise.all(
        (selected ? [selected] : categories).map(category =>
          list(ctx, category.value, 1),
        ),
      );
      const results = new Map<string, Work>();
      for (const { items } of groups)
        for (const work of items) {
          if (searchKey(work.title).includes(needle))
            results.set(work.path, work);
        }
      return { items: [...results.values()], hasNextPage: false };
    },
    async details({ ctx, path }) {
      const $ = await document(ctx, path);
      const name = $('.page-title h1').first().text().trim();
      if (!name) throw createPluginError(PluginError.NovelNotFound);
      const cover = $('img.story-image').first().attr('src');
      const state = $('p.h6').first().text();
      const chapters = new Map<string, Chapter>();
      $('.story-chap-item').each((_, el) => {
        const item = $(el);
        const href =
          item.attr('href') || item.find('a[href]').first().attr('href');
        const name = item.find('.story-chap-name').text().trim();
        if (!href || !name) return;
        const url = new URL(href, ctx.baseUrl);
        if (
          url.origin === ctx.baseUrl &&
          /^\/truyen\/[^/]+\/[^/]+$/.test(url.pathname)
        ) {
          chapters.set(url.pathname, { title: name, path: url.pathname });
        }
      });
      if (!chapters.size && $('.story-content').text().trim())
        chapters.set(path, { path, title: name });
      const author = $('h3.h6 b').first().text().trim();
      return {
        path,
        title: name,
        layout: ChapterLayout.Flat,
        cover: cover ? new URL(cover, ctx.baseUrl).href : undefined,
        authors: author ? [author] : [],
        summary:
          $('.card-full-left p')
            .map((_, el) => $(el).text().trim())
            .get()
            .filter(Boolean)
            .join('\n') || undefined,
        status: /hoàn thành|hoàn tất/i.test(state)
          ? WorkStatus.Completed
          : /đang (ra|cập nhật)/i.test(state)
            ? WorkStatus.Ongoing
            : WorkStatus.Unknown,
        chapters: [...chapters.values()],
      };
    },
    async chapter({ ctx, path }) {
      const $ = await document(ctx, path);
      const content = $('.story-content').first();
      content.find('script, style, iframe, ins, form').remove();
      const html = content.html()?.trim();
      if (!html || !content.text().trim())
        throw createPluginError(PluginError.EmptyContent);
      return { state: ChapterState.Ready, html };
    },
  },
  events => {
    events.handle(NekoriEvents.HomepageAction, ({ ctx, filters, page }) => {
      const category =
        categories.find(entry => entry.value === filters.category) ??
        categories[0];
      return list(ctx, category.value, page);
    });
  },
);
