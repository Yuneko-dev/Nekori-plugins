import {
  type Chapter,
  ChapterLayout,
  ChapterState,
  ContentType,
  definePlugin,
  HomepageType,
  NekoriEvents,
  type Work,
  WorkStatus,
} from '@nekori/api/plugin';
import { set } from '@nekori/cookie';
import { encodeHtmlEntities } from '@nekori/utils';
import { load as loadCheerio } from 'cheerio';
type TieuThuyetMangStory = {
  slug?: string;
  title?: string;
  coverUrl?: string;
};

type TieuThuyetMangSearchResponse = {
  stories?: TieuThuyetMangStory[];
};
function beforeRequest() {
  return set(SITE, {
    name: 'site_access_gate',
    value: '1',
    path: '/',
    httpOnly: true,
    secure: true,
  });
}

function normalizeCoverUrl(rawUrl?: string): string | undefined {
  if (!rawUrl) {
    return undefined;
  }

  try {
    const url = new URL(rawUrl, SITE);
    if (url.pathname.startsWith('/_next/image')) {
      const encodedOriginal = url.searchParams.get('url');
      if (encodedOriginal) {
        return new URL(decodeURIComponent(encodedOriginal), SITE).toString();
      }
    }
    return url.toString();
  } catch {
    return rawUrl;
  }
}

function normalizeNovelPath(rawPath: string): string {
  if (!rawPath) {
    return rawPath;
  }

  try {
    const url = new URL(rawPath, SITE);
    url.pathname = url.pathname.replace(/\/nghe\/\d+\/?$/, '');
    return url.pathname;
  } catch {
    return rawPath;
  }
}

function normalizeStatus(statusText: string): WorkStatus {
  const status = statusText.toLowerCase();

  if (status.includes('hoàn')) {
    return WorkStatus.Completed;
  }
  if (status.includes('tạm')) {
    return WorkStatus.OnHiatus;
  }
  if (status.includes('đang') || status.includes('tiến hành')) {
    return WorkStatus.Ongoing;
  }

  return WorkStatus.Unknown;
}

function normalizeEscapedJson(text: string): string {
  return text
    .replace(/\\"/g, '"')
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\r')
    .replace(/\\t/g, '\t')
    .replace(/\\\\/g, '\\');
}

function parseChaptersFromHtml(html: string, novelPath: string): Chapter[] {
  const escapedMatch = html.match(
    /\\"chapters\\":\[(.*?)\],\\"contentDescription\\"/s,
  );
  const plainMatch = html.match(/"chapters":\[(.*?)\],"contentDescription"/s);

  let rawArray = null;
  if (escapedMatch?.[1]) {
    rawArray = `[${normalizeEscapedJson(escapedMatch[1])}]`;
  } else if (plainMatch?.[1]) {
    rawArray = `[${plainMatch[1]}]`;
  }

  if (!rawArray) return [];

  let chapters: any[];
  try {
    chapters = JSON.parse(rawArray);
  } catch {
    return [];
  }

  return chapters
    .map(c => ({
      number: c.chapterNumber,
      title: `${c.isLocked ? '🔒 ' : '📖 '}Chương ${c.chapterNumber}: ${c.title}`,
      path: `${novelPath}/doc/${c.chapterNumber}`,
    }))
    .sort((a, b) => a.number - b.number);
}
const SITE = 'https://tieuthuyetmang.com';

export default definePlugin(
  {
    apiVersion: 3,
    id: 'tieuthuyetmang.com',
    name: 'Tiểu Thuyết Mạng',
    baseUrl: SITE,
    version: '1.2.0',
    assets: { icon: 'icon.png' },
    imageRequestInit: { headers: { Referer: SITE } },
    renderHomepage: () => [{ type: HomepageType.Popular }],

    async search({ ctx, query: searchTerm, page: pageNo }) {
      if (!searchTerm.trim() || pageNo > 1) {
        return { items: [], hasNextPage: false };
      }

      const api = new URL('https://be.tieuthuyetmang.com/api/search');
      api.searchParams.set('q', searchTerm);

      const response = await ctx.fetch(api.toString());
      const data = (await response.json()) as TieuThuyetMangSearchResponse;

      const novels: Work[] = [];

      (data.stories || []).forEach(item => {
        const slug = item.slug?.trim();
        const title = item.title?.trim();

        if (!slug || !title) {
          return;
        }

        novels.push({
          title: title,
          path: `/truyen/${slug}`,
          cover: normalizeCoverUrl(item.coverUrl),
        });
      });

      return { items: novels, hasNextPage: false };
    },
    async details({ ctx, path: novelPath }) {
      await beforeRequest();
      const response = await ctx.fetch(new URL(novelPath, SITE).toString());
      if (!response.ok) {
        throw new Error(
          `Failed to fetch novel page: ${response.status} ${response.statusText}`,
        );
      }
      const html = await response.text();
      const $ = loadCheerio(html);

      const title = $('h1').first().text().trim();
      const summary = $('.prose').text().trim() || '';

      const statusText =
        $('h1').next('div').find('span').first().text().trim() ||
        $('span')
          .filter((_, el) => $(el).text().toLowerCase().includes('trạng thái'))
          .first()
          .text()
          .trim();

      const genres = $('h1')
        .next('div')
        .find('span')
        .slice(1)
        .map((_, el) => $(el).text().trim())
        .get()
        .filter(Boolean);

      const author = $('a[href*="/tac-gia/"]').first().text().trim();

      const thumbnailRaw = $('h1')
        .closest('div.flex-1.min-w-0')
        .prev()
        .find('img')
        .first()
        .attr('src');

      const chapters = parseChaptersFromHtml(html, novelPath);

      return {
        path: normalizeNovelPath(novelPath),
        title: title || 'Untitled',
        cover: normalizeCoverUrl(thumbnailRaw),
        summary,
        authors: author ? [author] : [],
        genres,
        status: statusText ? normalizeStatus(statusText) : WorkStatus.Unknown,
        layout: ChapterLayout.Flat,
        chapters,
      };
    },
    async chapter({ ctx, path: chapterPath }) {
      await beforeRequest();
      const response = await ctx.fetch(new URL(chapterPath, SITE).toString());
      const html = await response.text();
      const $ = loadCheerio(html);

      const chapterContent = $('.whitespace-pre-wrap').first();

      if (!chapterContent?.text().trim()) {
        throw new Error(
          'Không thể tải nội dung chương này. Hãy thử đăng nhập WebView trước.',
        );
      }

      return {
        state: ChapterState.Ready,
        contentType: ContentType.Novel,
        html: `<div>${chapterContent
          .html()
          ?.trim()
          .split('\n')
          .map(line => `<p>${encodeHtmlEntities(line)}</p>`)
          .join('<br>')}</div>`,
      };
    },
    resolveUrl: ({ path }) => SITE + path,
  },
  events => {
    events.handle(
      NekoriEvents.HomepageAction,
      async ({ ctx, page: pageNo }) => {
        const response = await ctx.fetch(
          `https://be.tieuthuyetmang.com/api/stories?sort=hot&page=${pageNo}&per_page=20`,
        );
        const json = (await response.json()) as {
          data: TieuThuyetMangStory[];
          last_page: number;
        };
        const novels: Work[] = [];
        json.data.forEach(item => {
          if (!item.slug || !item.title) {
            return;
          }
          novels.push({
            title: item.title,
            path: `/truyen/${item.slug}`,
            cover: normalizeCoverUrl(item.coverUrl),
          });
        });
        return { items: novels, hasNextPage: pageNo < json.last_page };
      },
    );
  },
);
