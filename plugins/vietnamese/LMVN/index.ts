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
  type Work,
} from '@nekori/api/plugin';
import { load } from 'cheerio';

async function document(ctx: Context, path: string) {
  const url = ctx.baseUrl + path;
  const response = checkResponse(await ctx.fetch(url));
  const html = await response.text();
  assertNoChallenge(html, url, response.url);
  return load(html);
}

const searchKey = (text: string) =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/\s+/g, ' ')
    .trim();

function postPath(baseUrl: string, href?: string) {
  if (!href) return undefined;
  const url = new URL(href, `${baseUrl}/`);
  if (
    `${url.origin}${url.pathname}` !== `${baseUrl}/index.php` ||
    url.searchParams.get('func') !== 'viewpost'
  )
    return undefined;
  const id = url.searchParams.get('id');
  const section = url.searchParams.get('ssid');
  if (!id || !/^[a-z\d]+$/i.test(id) || (section && !/^\d+$/.test(section)))
    return undefined;
  return `/index.php?func=viewpost&id=${id}${section ? `&ssid=${section}` : ''}`;
}

async function list(
  ctx: Context,
  page: number,
  sortby: 'postdate' | 'views',
  cat = '2',
) {
  const params = new URLSearchParams({
    func: 'main',
    cat,
    sortby,
    sorttype: 'desc',
    page: String(page),
  });
  const $ = await document(ctx, '/index.php?' + params);
  const novels = new Map<string, Work>();
  $('td.ucell a[href*="func=viewpost"]').each((_, el) => {
    const link = $(el);
    const path = postPath(ctx.baseUrl, link.attr('href'));
    const name = link.text().trim();
    const category = link
      .closest('tr')
      .find('a[href*="cat="]')
      .last()
      .attr('href');
    const categoryId =
      category && new URL(category, `${ctx.baseUrl}/`).searchParams.get('cat');
    if (
      path &&
      !path.includes('&ssid=') &&
      name &&
      !['25', '29', '30', '32'].includes(categoryId || '')
    ) {
      novels.set(path, { title: name, path });
    }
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
    id: 'lmvn.com',
    name: 'LMVN',
    assets: { icon: 'icon.png' },
    baseUrl: 'https://lmvn.com/truyen',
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
        defaultValue: '2',
        options: [
          { label: 'Truyện Dài', value: '2' },
          { label: 'Truyện Ngắn', value: '1' },
          { label: 'Lịch Sử', value: '4' },
          { label: 'Cổ Tích', value: '5' },
          { label: 'Kiếm Hiệp', value: '6' },
          { label: 'Khoa Học', value: '9' },
          { label: 'Trinh Thám, Hình Sự', value: '12' },
          { label: 'Tiểu Thuyết', value: '23' },
        ],
      },
    ],
    async search({ ctx, page, query, filters }) {
      const needle = searchKey(query);
      const category =
        typeof filters.category === 'string' ? filters.category : undefined;
      if (!needle && category) return list(ctx, page, 'views', category);
      if (!needle || page !== 1) return { items: [], hasNextPage: false };
      // Site search returns unrelated pages. Match titles in the first catalog pages instead.
      const groups = await Promise.all([
        list(ctx, 1, 'views', category),
        list(ctx, 1, 'postdate', category),
      ]);
      const matches = new Map<string, Work>();
      for (const { items } of groups)
        for (const work of items) {
          if (searchKey(work.title).includes(needle))
            matches.set(work.path, work);
        }
      return { items: [...matches.values()], hasNextPage: false };
    },
    async details({ ctx, path }) {
      const $ = await document(ctx, path);
      const title = $('title')
        .text()
        .replace(/\s+-\s+Truyen\.com\s*$/i, '')
        .trim()
        .split(' - ');
      const author = title.length > 1 ? title.pop()?.trim() : undefined;
      const name = title.join(' - ').trim();
      const content = $('#id8r63');
      if (!name || !content.length)
        throw createPluginError(PluginError.NovelNotFound);
      const chapters = new Map<string, Chapter>();
      const novelId = new URL(ctx.baseUrl + path).searchParams.get('id');
      $('.id8673 a[href*="ssid="]').each((_, el) => {
        const link = $(el);
        const chapterPath = postPath(ctx.baseUrl, link.attr('href'));
        const name = link.text().trim();
        if (
          chapterPath &&
          name &&
          new URL(ctx.baseUrl + chapterPath).searchParams.get('id') === novelId
        ) {
          chapters.set(chapterPath, { title: name, path: chapterPath });
        }
      });
      return {
        path,
        title: name,
        layout: ChapterLayout.Flat,
        authors: author ? [author] : [],
        summary:
          $('meta[name="description"]').attr('content')?.trim() || undefined,
        chapters: chapters.size
          ? [...chapters.values()]
          : [{ title: name, path }],
      };
    },
    async chapter({ ctx, path }) {
      const url = ctx.baseUrl + path;
      const $ = await document(ctx, path);
      const content = $(
        '#id8r63 > div[style*="padding"], #id8r63 > font',
      ).first();
      content.find('script, style, iframe, form, ins').remove();
      content.find('img[src]').each((_, el) => {
        const img = $(el);
        const src = new URL(img.attr('src')!, url);
        if (/^https?:$/.test(src.protocol)) img.attr('src', src.href);
      });
      const html = content.html()?.trim();
      if (!html || (!content.text().trim() && !content.find('img').length))
        throw createPluginError(PluginError.EmptyContent);
      return { state: ChapterState.Ready, html };
    },
  },
  events => {
    events.handle(
      NekoriEvents.HomepageAction,
      ({ ctx, action, filters, page }) =>
        list(
          ctx,
          page,
          action.type === HomepageType.Latest ? 'postdate' : 'views',
          String(filters.category),
        ),
    );
  },
);
