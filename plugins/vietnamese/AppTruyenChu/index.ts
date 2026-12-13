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

type ChapterOption = { slugId?: unknown; label?: unknown };
let chapterAction: Promise<string> | undefined;

async function loadPage(ctx: Context, url: string) {
  const response = checkResponse(await ctx.fetch(url));
  const html = await response.text();
  assertNoChallenge(html, url, response.url);
  return { $: load(html), html };
}

function coverUrl(ctx: Context, src?: string) {
  if (!src) return undefined;
  const url = new URL(src, ctx.baseUrl);
  const image =
    url.origin === ctx.baseUrl && url.pathname === '/_next/image'
      ? new URL(url.searchParams.get('url') || src, ctx.baseUrl)
      : url;
  return /^https?:$/.test(image.protocol) ? image.href : undefined;
}

async function list(
  ctx: Context,
  page: number,
  filters: Values,
  options: { keyword?: string; latest?: boolean },
) {
  const params = new URLSearchParams({ page: String(page) });
  if (options.keyword) params.set('keyword', options.keyword);
  else params.set('sort', options.latest ? '1' : '5');
  if (filters.genre) params.set('cate', String(filters.genre));
  if (filters.status) params.set('status', String(filters.status));
  const { $ } = await loadPage(ctx, `${ctx.baseUrl}/truyen?${params}`);
  const novels = new Map<string, Work>();
  // Streamed Next.js cards may arrive in a hidden segment outside <main>.
  $('main a[href^="/truyen/"], div[hidden][id^="S:"] a[href^="/truyen/"]').each(
    (_, el) => {
      const link = $(el);
      const { pathname: path } = new URL(link.attr('href')!, ctx.baseUrl);
      const name = link.find('h3').text().trim();
      if (/^\/truyen\/[^/]+$/.test(path) && name && !novels.has(path)) {
        novels.set(path, {
          path,
          title: name,
          cover: coverUrl(ctx, link.find('img').attr('src')),
        });
      }
    },
  );
  const hasNextPage = $('a[rel="next"], a[href*="page="]')
    .toArray()
    .some(
      el =>
        el.attribs.rel === 'next' ||
        Number(el.attribs.href.match(/[?&]page=(\d+)/)?.[1]) > page,
    );
  return { items: [...novels.values()], hasNextPage };
}
async function findChapterAction(ctx: Context, $: ReturnType<typeof load>) {
  // Next.js assigns a new action ID when the site redeploys.
  const chunks = new Set(
    $('script[src^="/_next/static/chunks/"]')
      .map((_, el) => $(el).attr('src'))
      .get(),
  );
  const actions = await Promise.all(
    [...chunks].map(async path => {
      try {
        const response = await ctx.fetch(ctx.baseUrl + path);
        if (!response.ok) return undefined;
        return (await response.text()).match(
          /createServerReference\)\(\s*["']([a-f0-9]{40}(?:[a-f0-9]{2})?)["'][^;]{0,180}["']fetchChaptersOfBook["']/,
        )?.[1];
      } catch {
        return undefined;
      }
    }),
  );
  const action = actions.find(Boolean);
  if (!action) throw createPluginError(PluginError.InvalidResponse);
  return action;
}

async function chapters(
  ctx: Context,
  url: string,
  path: string,
  bookId: string,
  $: ReturnType<typeof load>,
) {
  try {
    const action = await (chapterAction ??= findChapterAction(ctx, $));
    const response = checkResponse(
      await ctx.fetch(url, {
        method: 'POST',
        headers: {
          Accept: 'text/x-component',
          'Content-Type': 'text/plain;charset=UTF-8',
          'Next-Action': action,
        },
        body: JSON.stringify([bookId]),
      }),
    );
    const row = (await response.text())
      .split('\n')
      .find(line => line.startsWith('1:'));
    let options: unknown;
    try {
      options = JSON.parse(row?.slice(2) || 'null');
    } catch {
      throw createPluginError(PluginError.InvalidResponse);
    }
    if (!Array.isArray(options))
      throw createPluginError(PluginError.InvalidResponse);
    const chapters = new Map<string, Chapter>();
    for (const option of options as (ChapterOption | null)[]) {
      if (
        typeof option?.slugId !== 'string' ||
        typeof option.label !== 'string'
      )
        continue;
      const name = option.label.trim();
      if (
        !name ||
        !/^[^/\\?#]+$/.test(option.slugId) ||
        /^\.{1,2}$/.test(option.slugId)
      )
        continue;
      const chapterPath = `${path}/${option.slugId}`;
      chapters.set(chapterPath, { title: name, path: chapterPath });
    }
    return [...chapters.values()];
  } catch (error) {
    chapterAction = undefined;
    throw error;
  }
}
export default definePlugin(
  {
    apiVersion: 3,
    id: 'apptruyenchu.app',
    name: 'App Truyện Chữ',
    assets: { icon: 'icon.png' },
    baseUrl: 'https://apptruyenchu.app',
    version: '1.2.0',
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
          { label: 'Ngôn tình', value: 'ngon-tinh' },
          { label: 'Huyền huyễn', value: 'huyen-huyen' },
          { label: 'Đô thị', value: 'do-thi' },
          { label: 'Xuyên không', value: 'xuyen-khong' },
          { label: 'Cổ đại', value: 'co-dai' },
          { label: 'Hệ thống', value: 'he-thong' },
          { label: 'Tiên hiệp', value: 'tien-hiep' },
          { label: 'Hiện đại', value: 'hien-dai' },
          { label: 'Đam mỹ', value: 'dam-my' },
          { label: 'Sủng', value: 'sung' },
        ],
      },
      {
        key: 'status',
        label: 'Trạng thái',
        type: InputType.Picker,
        defaultValue: '',
        options: [
          { label: 'Tất cả', value: '' },
          { label: 'Đang ra', value: 'UPDATING' },
          { label: 'Hoàn thành', value: 'COMPLETED' },
        ],
      },
    ],
    search({ ctx, page, query, filters }) {
      const keyword = query.trim();
      if (!keyword && !Object.keys(filters).length)
        return { items: [], hasNextPage: false };
      return list(ctx, page, filters, { keyword });
    },
    async details({ ctx, path }) {
      const url = ctx.baseUrl + path;
      const { $, html } = await loadPage(ctx, url);
      const title = $('main h1').first();
      const name = title.text().trim();
      const bookId = html.match(
        /\\?"bookId\\?"\s*:\s*\\?"([a-f0-9]{24})\\?"/,
      )?.[1];
      if (!name || !bookId)
        throw createPluginError(PluginError.InvalidResponse);
      const author = title.next('p').text().trim();
      const statusText = title.siblings('p').last().text().trim().toLowerCase();
      const genres = new Set(
        $('main a[href^="/truyen?cate="]')
          .map((_, el) => $(el).text().trim())
          .get(),
      );
      return {
        title: name,
        layout: ChapterLayout.Flat,
        path,
        cover: coverUrl(ctx, $('meta[property="og:image"]').attr('content')),
        authors: author ? [author] : [],
        summary:
          $('main section p.whitespace-pre-line').first().text().trim() ||
          undefined,
        genres: [...genres].filter(Boolean),
        status: /hoàn thành|hoàn tất/.test(statusText)
          ? WorkStatus.Completed
          : statusText.includes('đang ra')
            ? WorkStatus.Ongoing
            : WorkStatus.Unknown,
        chapters: await chapters(ctx, url, path, bookId, $),
      };
    },
    async chapter({ ctx, path }) {
      const { $ } = await loadPage(ctx, ctx.baseUrl + path);
      const content = $('main article div.reader-text').first();
      content.find('script, style, iframe, button, form').remove();
      const html = content.html()?.trim();
      if (!html || !content.text().trim()) {
        const article = $('main article').text();
        throw createPluginError(
          /chương.*(kho[áả]|đăng nhập)|mở kho[áả]/i.test(article)
            ? PluginError.AuthRequired
            : PluginError.EmptyContent,
        );
      }
      return {
        state: ChapterState.Ready,
        html: `<div style="white-space:pre-wrap">${html}</div>`,
      };
    },
  },
  events => {
    events.handle(
      NekoriEvents.HomepageAction,
      ({ ctx, page, action, filters }) =>
        list(ctx, page, filters, {
          latest: action.type === HomepageType.Latest,
        }),
    );
  },
);
