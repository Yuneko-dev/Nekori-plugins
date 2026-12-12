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

const imageRequestInit = {
  headers: {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36',
    'Referer': 'https://quykiep.com',
    'Accept':
      'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
    'Accept-Language': 'vi,en-US;q=0.9,en;q=0.8',
    'Cache-Control': 'no-cache',
    'Pragma': 'no-cache',
  },
};

function absoluteUrl(ctx: Context, path?: string) {
  if (!path) return undefined;
  return new URL(path, ctx.baseUrl).href;
}

async function document(ctx: Context, path: string) {
  const result = await ctx.fetch(ctx.baseUrl + path);
  if (!result.ok) throw new Error('DocTruyenLN HTTP ' + result.status);
  return load(await result.text());
}

async function list(ctx: Context, path: string, page: number) {
  const $ = await document(ctx, path);
  const novels = new Map<string, Work>();
  const novelItems = $(
    'div[itemtype*="Book"], div.flex.flex-col:has(a[href*="/truyen/"])',
  );

  novelItems.each((_, ele) => {
    const data = $(ele);
    const titleEl = data
      .find('a[href*="/truyen/"]')
      .filter((_, el) => {
        const $el = $(el);
        return $el.find('h3').length > 0 || $el.attr('title') !== undefined;
      })
      .first();

    const name =
      titleEl.attr('title') ||
      titleEl.find('h3').text().trim() ||
      data.find('h3').text().trim();
    const path =
      titleEl.attr('href') ||
      data.find('a[href*="/truyen/"]').first().attr('href');

    if (!name || !path) return;
    const cover = absoluteUrl(
      ctx,
      data
        .find('noscript')
        .html()
        ?.match(/src="([^"]+)"/)?.[1],
    );

    if (name.length > 2 && !novels.has(path)) {
      novels.set(path, { title: name, path, cover });
    }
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

function parseChapters($: CheerioAPI) {
  const chapters = new Map<string, Chapter>();
  $('a[href*="/chuong-"]').each((i, el) => {
    if (i === 0) return;
    const title = $(el).text().trim();
    const path = el.attribs.href;
    if (title && path && !chapters.has(path))
      chapters.set(path, { title, path });
  });
  return [...chapters.values()];
}

function catalog(ctx: Context, page: number, filters: Values) {
  const path = '/' + String(filters.sort || 'truyen-hot-ds');
  return list(ctx, path + (page > 1 ? '?page=' + page : ''), page);
}

export default definePlugin(
  {
    apiVersion: 3,
    id: 'doctruyenln',
    name: 'DocTruyenLN',
    assets: { icon: 'icon.png' },
    baseUrl: 'https://quykiep.com',
    version: '1.1.0',
    imageRequestInit,
    renderHomepage: () => [{ type: HomepageType.Popular }],
    getFilters: () => [
      {
        key: 'sort',
        type: InputType.Picker,
        label: 'Sắp xếp',
        defaultValue: 'truyen-hot-ds',
        options: [
          { label: 'Truyện mới cập nhật', value: 'truyen-moi-ds' },
          { label: 'Truyện hot', value: 'truyen-hot-ds' },
          { label: 'Truyện full', value: 'truyen-full-ds' },
          { label: 'Truyện dịch', value: 'truyen-dich-ds' },
        ],
      },
    ],
    async search({ ctx, page, query, filters }) {
      if (!query.trim())
        return Object.keys(filters).length
          ? catalog(ctx, page, filters)
          : { items: [], hasNextPage: false };
      if (page > 1) return { items: [], hasNextPage: false };
      const searchUrl = `${ctx.baseUrl}/api/book-search`;

      const result = await ctx.fetch(searchUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Origin': ctx.baseUrl,
          'Referer': `${ctx.baseUrl}/tim-kiem`,
          'User-Agent': imageRequestInit.headers['User-Agent'],
        },
        body: JSON.stringify({ keyword: query }),
      });
      if (!result.ok) throw new Error('DocTruyenLN HTTP ' + result.status);
      const { data } = (await result.json()) as {
        data?: { name: string; slug: string; coverUrl?: string }[];
      };
      return {
        items: (data || [])
          .filter(item => item.name && item.slug)
          .map(item => ({
            title: item.name,
            path: '/truyen/' + item.slug,
            cover: item.coverUrl
              ? 'https://static.quykiep.com' +
                item.coverUrl.replace('default.jpg', '150.jpg')
              : undefined,
          })),
        hasNextPage: false,
      };
    },
    async details({ ctx, path }) {
      const $ = await document(ctx, path);
      if ($('link[rel="canonical"]').attr('href') === ctx.baseUrl + '/')
        throw new Error('404 Not Found');
      const author = $('a[href^="/tac-gia/"]').first().text().trim();
      const introSection = $('#bookIntro').length
        ? $('#bookIntro')
        : $('[itemprop="description"]');
      const summary = introSection
        .find('p, li, b')
        .map((_, el) => $(el).text().trim())
        .get()
        .filter(Boolean)
        .join('\n');

      const genres: string[] = [];
      $(
        'a[itemprop="genre"], div.flex.flex-wrap.gap-2 > a[href*="/truyen-"], div.flex.flex-wrap.gap-2 > a[href*="/tag/"]',
      ).each((_, el) => {
        const text = $(el).text().trim();
        if (text && !genres.includes(text)) genres.push(text);
      });
      const statusText = $('body').text();
      const chapterCheerio = await document(ctx, path + '/danh-sach-chuong');
      let lastPage = 1;
      chapterCheerio('a[href*="page="]').each((_, el) => {
        const page = Number(
          chapterCheerio(el)
            .attr('href')
            ?.match(/page=(\d+)/)?.[1],
        );
        if (page > lastPage) lastPage = page;
      });
      return {
        path,
        title: $('h1').text().trim() || 'Không có tiêu đề',
        cover: absoluteUrl(ctx, $('meta[property="og:image"]').attr('content')),
        authors: author ? [author] : [],
        summary,
        genres,
        status: statusText.includes('Hoàn thành')
          ? WorkStatus.Completed
          : statusText.includes('Đang ra')
            ? WorkStatus.Ongoing
            : WorkStatus.Unknown,
        layout: ChapterLayout.Paged,
        totalPages: lastPage,
        chapters: parseChapters(chapterCheerio),
      };
    },
    async getChapterPage({ ctx, path, page }) {
      const $ = await document(ctx, path + '/danh-sach-chuong?page=' + page);
      return { chapters: parseChapters($) };
    },
    async chapter({ ctx, path }) {
      const $ = await document(ctx, path);
      const contentContainer = $(
        '#chapter-content, .chapter-content, .chapter-c, div.text-justify',
      ).first();
      contentContainer
        .find('script, iframe, ins, .ads, .ads-container')
        .remove();
      return {
        state: ChapterState.Ready,
        html: contentContainer.html() || $('body').text(),
      };
    },
  },
  events => {
    events.handle(NekoriEvents.HomepageAction, ({ ctx, page, filters }) =>
      catalog(ctx, page, filters),
    );
  },
);
