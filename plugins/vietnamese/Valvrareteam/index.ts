import {
  type Chapter,
  ChapterLayout,
  ChapterState,
  type Context,
  definePlugin,
  HomepageType,
  NekoriEvents,
  type Work,
  WorkStatus,
} from '@nekori/api/plugin';
import { CheerioAPI, load as loadCheerio } from 'cheerio';
const api = 'https://val-ssr-2kzit.ondigitalocean.app/api';
function normalizeInline(text = '') {
  return text
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
function queryNovelStatus(html: string) {
  let status: WorkStatus = WorkStatus.Unknown;
  // class="rd-status-badge-inline rd-status-ongoing"
  if (html.includes(`class="rd-status-badge-inline rd-status-completed"`)) {
    status = WorkStatus.Completed;
  } else if (
    html.includes(`class="rd-status-badge-inline rd-status-ongoing"`)
  ) {
    status = WorkStatus.Ongoing;
  } else if (html.includes(`class="rd-status-badge-inline rd-status-hiatus"`)) {
    status = WorkStatus.OnHiatus;
  }
  return status;
}

function extractAuthors($: CheerioAPI) {
  let author = '';
  let illustrator = '';

  $('.rd-info-row').each((_, row) => {
    const $row = $(row);
    const label = normalizeInline($row.find('.rd-info-label').text())
      .toLowerCase()
      .replace(':', '');
    const value = normalizeInline($row.find('.rd-info-value').text());

    if (label === 'tác giả') {
      author = value;
    }

    if (label === 'họa sĩ') {
      illustrator = value;
    }
  });

  return { author, illustrator };
}

function extractChaptersByVolume($: CheerioAPI) {
  const chapters: Chapter[] = [];

  $('.module-container').each((_, moduleElement) => {
    const $module = $(moduleElement);
    const volumeName = normalizeInline(
      $module.find('.module-title').first().text(),
    );

    const templateId = $module
      .find('.module-content-wrapper > template[id^="B:"]')
      .attr('id');

    let $source = $module;
    if (templateId) {
      const idNumber = templateId.split(':')[1];
      $source = $(`#S\\:${idNumber}`);
    }

    $source.find('.module-chapter-item').each((__, item) => {
      const $item = $(item);
      const chapterTitle = normalizeInline(
        $item.find('.chapter-title-link').first().text(),
      ).replace(/([^\s])\(/g, '$1 (');
      const date = normalizeInline(
        $item.find('.novel-detail-chapter-date').first().text(),
      );
      let chapterPath = $item.find('a.chapter-title-link').attr('href') || null;

      if (chapterPath && !chapterPath.startsWith('/')) {
        chapterPath = '/' + chapterPath;
      }

      const loginRequired = $item.find('.login-required-text').length > 0;

      if (chapterTitle && chapterPath) {
        const [dd, mm, yyyy] = date.split('/');
        const time = Date.parse(`${yyyy}-${mm}-${dd}`);
        chapters.push({
          title: loginRequired ? '🔒 ' + chapterTitle : chapterTitle,
          releasedAt: Number.isFinite(time)
            ? new Date(time).toISOString()
            : undefined,
          path: chapterPath,
          page: volumeName || undefined,
        });
      }
    });
  });

  return chapters;
}
function parseNovelId(html: string) {
  return getFrom(html, '{\\"novel\\":{\\"_id\\":\\"', '\\",');
}
function getFrom(str: string, startToken: string, endToken: string) {
  const start = str.indexOf(startToken) + startToken.length;
  if (start < startToken.length) return '';
  const lastHalf = str.substring(start);
  const end = lastHalf.indexOf(endToken);
  if (end === -1) {
    throw new Error(
      'Could not find endToken `' + endToken + '` in the given string.',
    );
  }
  return lastHalf.substring(0, end);
}

function normalizeName(name: string, id: string) {
  id = id.slice(-8);
  const map: Record<string, string> = {
    'a': 'aáàảãạăắằẳẵặâấầẩẫậ',
    'e': 'eéèẻẽẹêếềểễệ',
    'i': 'iíìỉĩị',
    'o': 'oóòỏõọôốồổỗộơớờởỡợ',
    'u': 'uúùủũụưứừửữự',
    'y': 'yýỳỷỹỵ',
    'd': 'dđ',
  };
  return (
    name
      .toLowerCase()
      .replace(/./g, char => {
        for (const key in map) {
          if (map[key]?.includes(char)) {
            return key;
          }
        }
        return char;
      })
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') +
    '-' +
    id
  );
}
async function fallbackGetNovelChapters(ctx: Context, novelId: string) {
  const url = `${api}/novels/${novelId}/complete?skipViewTracking=true`;
  const res = await ctx.fetch(url);
  const data = (await res.json()) as {
    novel: { title: string; _id: string };
    modules: {
      title: string;
      chapters: { title: string; _id: string; createdAt: string }[];
    }[];
  };
  const chapters: Chapter[] = [];
  for (const module of data.modules) {
    for (const chapter of module.chapters) {
      chapters.push({
        title: chapter.title,
        releasedAt: Number.isFinite(Date.parse(chapter.createdAt))
          ? new Date(chapter.createdAt).toISOString()
          : undefined,
        path: `/truyen/${normalizeName(data.novel.title, data.novel._id)}/chuong/${normalizeName(chapter.title, chapter._id)}`,
        page: module.title || undefined,
      });
    }
  }
  return chapters;
}
const SITE = 'https://valvrareteam.net';

export default definePlugin(
  {
    apiVersion: 3,
    id: 'valvrareteam',
    name: 'Valvrareteam',
    baseUrl: SITE,
    version: '1.1.0',
    assets: { icon: 'icon.png' },

    renderHomepage: () => [{ type: HomepageType.Popular }],

    async search({ ctx, page: pageNo, query: searchTerm }) {
      if (pageNo > 1) {
        return { items: [], hasNextPage: false };
      }
      const url = `${api}/novels/search?title=${encodeURIComponent(searchTerm)}`;
      const res = await ctx.fetch(url);
      const data = await res.json();

      const novels: Work[] = data.map(
        (novel: {
          _id: string;
          title: string;
          author: string;
          illustration: string;
          // status, totalChapters
        }) => ({
          title: novel.title,
          cover: novel.illustration || undefined,

          path: `/truyen/${normalizeName(novel.title, novel._id)}`,
        }),
      );

      return { items: novels, hasNextPage: false };
    },
    async details({ ctx, path: novelPath }) {
      const url = SITE + novelPath;
      const res = await ctx.fetch(url);
      const html = await res.text();
      const $ = loadCheerio(html);

      const title = normalizeInline(
        $('.rd-novel-title').first().clone().children().remove().end().text(),
      );
      const { author, illustrator } = extractAuthors($);
      const genres = $('.rd-genres-list .rd-genre-tag')
        .map((_, el) => normalizeInline($(el).text()))
        .get()
        .filter(Boolean);

      const descriptionParagraphs = $('.rd-description-content p')
        .map((_, p) => normalizeInline($(p).text()))
        .get()
        .filter(Boolean);
      const description =
        descriptionParagraphs.length > 0
          ? descriptionParagraphs.join('\n\n')
          : normalizeInline($('.rd-description-content').first().text());

      const thumbnail = $('.rd-cover-image').attr('src') || undefined;

      let chapters = extractChaptersByVolume($);

      const novelId = parseNovelId(html);
      if (chapters.length === 0 && novelId) {
        chapters = await fallbackGetNovelChapters(ctx, novelId);
      }

      const status = queryNovelStatus(html);
      return {
        layout: chapters.some(c => c.page)
          ? ChapterLayout.Volume
          : ChapterLayout.Flat,
        path: novelPath,
        title: title || 'Untitled',
        cover: thumbnail,
        summary: description,
        authors: author ? [author] : [],
        artists: illustrator ? [illustrator] : [],
        genres,
        chapters,
        status,
      };
    },
    async chapter({ ctx, path: chapterPath }) {
      const url = SITE + chapterPath;
      const res = await ctx.fetch(url);
      const html = await res.text();
      const $ = loadCheerio(html);
      if ($('.chapter-content').length === 0) {
        throw new Error(
          'Không thể tải nội dung chương này. Hãy thử đăng nhập WebView trước.',
        );
      }
      return {
        state: ChapterState.Ready,
        html: $('.chapter-content').first().html()?.trim() ?? '',
      };
    },
    resolveUrl: ({ path }) => SITE + path,
  },
  events => {
    events.handle(
      NekoriEvents.HomepageAction,
      async ({ ctx, page: pageNo }) => {
        const url = `${SITE}/danh-sach-truyen/trang/${pageNo}`;
        const res = await ctx.fetch(url);
        const html = await res.text();
        const $ = loadCheerio(html);

        const novels: Work[] = [];

        $('.nd-novel-card').each((i, card) => {
          const $card = $(card);
          const title = $card.find('.nd-novel-title').text().trim();
          const thumbnail = $card.find('.nd-novel-image img').attr('src');
          let path = $card.find('.nd-novel-title-link').attr('href');
          if (path && !path.startsWith('/')) {
            path = '/' + path;
          }

          if (title && path) {
            novels.push({
              title: title,
              cover: thumbnail || undefined,
              path: path,
            });
          }
        });

        return { items: novels, hasNextPage: novels.length > 0 };
      },
    );
  },
);
