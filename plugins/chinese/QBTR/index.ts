import {
  type Chapter,
  ChapterLayout,
  ChapterState,
  ContentType,
  type Context,
  definePlugin,
  delay,
  HomepageType,
  InputType,
  NekoriEvents,
  type Work,
  WorkStatus,
} from '@nekori/api/plugin';
import { load } from 'cheerio';

import { decodeGbk, encodeGbkForm } from './gbk';

const BASE_URL = 'https://qbtr.cc';
type Document = ReturnType<typeof load>;

function siteUrl(ctx: Context, path: string): URL {
  const url = new URL(path, ctx.baseUrl);
  if (
    url.origin !== new URL(ctx.baseUrl).origin ||
    url.username ||
    url.password
  ) {
    throw new Error('QBTR: invalid source URL.');
  }
  return url;
}

function imageUrl(raw: string | undefined, base: string) {
  if (!raw?.trim()) return undefined;
  try {
    const url = new URL(raw, base);
    return /^https?:$/.test(url.protocol) && !url.username && !url.password
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}

async function document(
  ctx: Context,
  path: string,
  body?: string,
): Promise<{ $: Document; url: string }> {
  const url = siteUrl(ctx, path).href;
  const response = await ctx.fetch(url, {
    signal: ctx.signal,
    headers: {
      Referer: ctx.baseUrl + '/',
      ...(body !== undefined
        ? { 'Content-Type': 'application/x-www-form-urlencoded' }
        : {}),
    },
    ...(body !== undefined ? { method: 'POST', body } : {}),
  });
  if (!response.ok) {
    throw new Error(`QBTR: HTTP ${response.status}.`);
  }

  // Hermes only guarantees UTF-8 TextDecoder; GBK uses a bundled lookup table.
  const bytes = new Uint8Array(await response.arrayBuffer());
  const decoder = new TextDecoder('utf-8');
  const charset =
    response.headers
      .get('content-type')
      ?.match(/charset\s*=\s*["']?([\w-]+)/i)?.[1] ||
    decoder
      .decode(bytes.subarray(0, 2048))
      .match(/charset\s*=\s*["']?([\w-]+)/i)?.[1];
  const utf8 =
    /^utf-?8$/i.test(charset || '') ||
    (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf);
  const html = utf8 ? decoder.decode(bytes) : decodeGbk(bytes);
  if (!html.trim()) throw new Error('QBTR: empty response.');
  if (
    response.headers.get('cf-mitigated') === 'challenge' ||
    /<title[^>]*>\s*(?:Just a moment|Attention Required!)[^<]*<\/title>|window\._cf_chl_opt|id=["']challenge-form["']|\/cdn-cgi\/challenge-platform\/h\//i.test(
      html,
    )
  ) {
    throw new Error('QBTR: complete the website verification and try again.');
  }
  return { $: load(html), url: response.url || url };
}

function workRoute(ctx: Context, path: string) {
  const match = siteUrl(ctx, path).pathname.match(
    /^\/(tongren|changgui)\/(\d+)\.html$/,
  );
  if (!match) throw new Error('QBTR: invalid work path.');
  return { category: match[1], id: match[2] };
}

function parseWorks(ctx: Context, $: Document): Work[] {
  if (!$('.books').length) {
    throw new Error('QBTR: book listing was not found.');
  }
  const items: Work[] = [];
  const seen = new Set<string>();
  $('.books .bk').each((_, element) => {
    const card = $(element);
    const link = card.find('a[href]').first();
    const path = link.attr('href');
    const title = card.find('h3').first().text().trim();
    if (!path || !title) return;
    const url = new URL(path, ctx.baseUrl);
    if (
      url.origin !== new URL(ctx.baseUrl).origin ||
      !/^\/(tongren|changgui)\/\d+\.html$/.test(url.pathname) ||
      seen.has(path)
    ) {
      return;
    }
    seen.add(path);
    const image = card.find('img').first();
    const cover = imageUrl(
      image.attr('data-original') ||
        image.attr('data-src') ||
        image.attr('src'),
      ctx.baseUrl,
    );
    items.push({ path, title, ...(cover ? { cover } : {}) });
  });
  if ($('.books .bk').length && !items.length) {
    throw new Error('QBTR: book entries could not be parsed.');
  }
  return items;
}

function pageLinks(ctx: Context, $: Document) {
  return $('.page a[href]')
    .toArray()
    .map(element => siteUrl(ctx, $(element).attr('href') || ''));
}

function workPage(ctx: Context, $: Document, page: number, search = false) {
  const links = pageLinks(ctx, $);
  const hasNextPage = links.some(url => {
    const number = search
      ? Number(url.searchParams.get('page') || 0) + 1
      : Number(url.pathname.match(/\/index_(\d+)\.html$/)?.[1] || 1);
    return number > page;
  });
  const items = parseWorks(ctx, $);
  return { items, hasNextPage: items.length > 0 && hasNextPage };
}

async function browse(ctx: Context, category: string, page: number) {
  const path = `/${category}/${page === 1 ? '' : `index_${page}.html`}`;
  const { $ } = await document(ctx, path);
  const result = workPage(ctx, $, page);
  if (category !== 'hot') return result;
  return {
    ...result,
    items: result.items.map(item => ({
      ...item,
      title: item.title.replace(/\s*(?:\(全本\)|（全本）)$/, '') || item.title,
    })),
  };
}

function searchNotice($: Document) {
  if ($('title').text().trim() !== '信息提示') return undefined;
  return (
    $('body b').first().text().trim() ||
    'The website returned a search notice. Please try again later.'
  );
}

async function search(
  ctx: Context,
  query: string,
  page: number,
  category: string,
) {
  const term = query.trim();
  if (!term) {
    return browse(ctx, category === '12' ? 'changgui' : 'tongren', page);
  }

  // Repeat the POST for independent later-page access, including after reload.
  // EmpireCMS returns a searchid in the redirect and zero-based result links.
  const body = `keyboard=${encodeGbkForm(term)}&show=title&classid=${category}`;
  let first = await document(ctx, '/e/search/index.php', body);
  let notice = searchNotice(first.$);
  // Native hosts retain EmpireCMS's last-search cookie across requests/reloads.
  // A rapid page-2 POST receives HTTP 200 with a five-second cooldown notice.
  // Respect it without clearing cookies or slowing ordinary chapter requests.
  if (notice && /搜索.*间隔|间隔.*搜索/.test(notice)) {
    await delay(5500, ctx.signal);
    first = await document(ctx, '/e/search/index.php', body);
    notice = searchNotice(first.$);
  }
  if (notice) {
    if (notice.includes('没有搜索到相关的内容')) {
      return { items: [], hasNextPage: false };
    }
    throw new Error(`QBTR: ${notice}`);
  }
  const firstPage = workPage(ctx, first.$, 1, true);
  if (page === 1) return firstPage;
  if (!firstPage.hasNextPage) return { items: [], hasNextPage: false };
  const links = pageLinks(ctx, first.$);
  const searchId =
    new URL(first.url).searchParams.get('searchid') ||
    links
      .find(url => url.searchParams.has('searchid'))
      ?.searchParams.get('searchid');
  if (!searchId || !/^\d+$/.test(searchId)) {
    throw new Error('QBTR: search result ID was not found.');
  }
  const url = new URL('/e/search/result/index.php', ctx.baseUrl);
  url.searchParams.set('searchid', searchId);
  url.searchParams.set('page', String(page - 1));
  const { $ } = await document(ctx, url.href);
  return workPage(ctx, $, page, true);
}

export default definePlugin(
  {
    apiVersion: 3,
    id: 'qbtr.cc',
    name: 'QBTR · 全本同人小说',
    version: '1.0.2',
    baseUrl: BASE_URL,
    defaultContentType: ContentType.Novel,
    imageRequestInit: { headers: { Referer: BASE_URL + '/' } },
    rateLimits: [{ permits: 1, periodMs: 1200 }],
    renderHomepage: () => [
      { type: HomepageType.Popular },
      {
        type: HomepageType.Custom,
        value: 'changgui',
        title: '常规小说 (Original Novels)',
      },
    ],
    getFilters: () => [
      {
        key: 'category',
        label: '分类 (Category)',
        type: InputType.Picker,
        defaultValue: '0',
        options: [
          { label: '全部 (All — keyword search)', value: '0' },
          { label: '同人小说 (Fan Fiction)', value: '2' },
          { label: '常规小说 (Original Novels)', value: '12' },
        ],
      },
    ],
    search: ({ ctx, query, page, filters }) =>
      search(
        ctx,
        query,
        page,
        filters.category === '2' || filters.category === '12'
          ? filters.category
          : '0',
      ),
    async details({ ctx, path }) {
      const route = workRoute(ctx, path);
      const { $ } = await document(ctx, path);
      const info = $('.book_info .infos').first();
      const title = info.find('h1').first().text().trim();
      if (!title) throw new Error('QBTR: work information was not found.');
      const author = info
        .find('.date span')
        .first()
        .text()
        .replace(/^\s*作者\s*[:：]\s*/, '')
        .trim();
      const summary = info.find('p').clone();
      summary.find('br').replaceWith('\n');
      const image = $('.book_info img').first();
      const cover = imageUrl(
        image.attr('data-src') || image.attr('src'),
        ctx.baseUrl,
      );
      const chapters: Chapter[] = [];
      const seen = new Set<string>();
      $('.book_list a[href]').each((_, element) => {
        const link = $(element);
        const chapterPath = link.attr('href');
        const chapterTitle = link.text().trim();
        if (!chapterPath || !chapterTitle || seen.has(chapterPath)) return;
        const url = siteUrl(ctx, chapterPath);
        const match = url.pathname.match(
          /^\/(tongren|changgui)\/(\d+)\/(\d+)\.html$/,
        );
        if (!match || match[1] !== route.category || match[2] !== route.id)
          return;
        seen.add(chapterPath);
        chapters.push({
          path: chapterPath,
          title: chapterTitle,
          number: Number(match[3]),
        });
      });
      if (!chapters.length)
        throw new Error('QBTR: chapter list was not found.');
      chapters.sort((a, b) => (a.number ?? 0) - (b.number ?? 0));
      return {
        path,
        title,
        authors: author ? [author] : [],
        summary: summary.text().trim(),
        genres: [route.category === 'tongren' ? '同人小说' : '常规小说'],
        status: WorkStatus.Unknown,
        ...(cover ? { cover } : {}),
        layout: ChapterLayout.Flat,
        chapters,
      };
    },
    async chapter({ ctx, work, path }) {
      const route = workRoute(ctx, work);
      const url = siteUrl(ctx, path);
      const match = url.pathname.match(
        /^\/(tongren|changgui)\/(\d+)\/(\d+)\.html$/,
      );
      if (!match || match[1] !== route.category || match[2] !== route.id) {
        throw new Error('QBTR: chapter does not belong to this work.');
      }
      const { $ } = await document(ctx, path);
      const content = $('.read_chapterDetail').first();
      if (!content.length)
        throw new Error('QBTR: chapter content was not found.');
      content
        .find(
          'script, style, iframe, object, embed, form, input, button, link, meta, svg, [hidden], [style*="display:none"], [style*="display: none"]',
        )
        .remove();
      // Keep readable markup; let Cheerio serialize attributes safely.
      content.find('*').each((_, element) => {
        const node = $(element);
        const tag = element.tagName.toLowerCase();
        const src =
          tag === 'img'
            ? imageUrl(
                node.attr('data-original') ||
                  node.attr('data-src') ||
                  node.attr('src'),
                url.href,
              )
            : undefined;
        for (const attribute of Object.keys(element.attribs)) {
          node.removeAttr(attribute);
        }
        if (tag === 'img') {
          if (src) node.attr('src', src);
          else node.remove();
          return;
        }
        if (
          !/^(p|br|div|span|strong|em|b|i|h[1-6]|blockquote|ruby|rt|rp)$/.test(
            tag,
          )
        ) {
          node.replaceWith(node.contents());
        }
      });
      const html = content.html()?.trim() || '';
      if (!content.text().trim() && !content.find('img[src]').length) {
        throw new Error('QBTR: chapter content is empty.');
      }
      return {
        state: ChapterState.Ready,
        contentType: ContentType.Novel,
        origin: ctx.baseUrl,
        html,
      };
    },
    resolveUrl: ({ ctx, path }) => siteUrl(ctx, path).href,
  },
  events => {
    events.handle(NekoriEvents.HomepageAction, ({ ctx, action, page }) => {
      if (action.type === HomepageType.Popular) return browse(ctx, 'hot', page);
      if (action.type === HomepageType.Custom && action.value === 'changgui')
        return browse(ctx, 'changgui', page);
      throw new Error('QBTR: unsupported homepage action.');
    });
  },
);
