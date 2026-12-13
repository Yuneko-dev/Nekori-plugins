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
import { encodeHtmlEntities } from '@nekori/utils';
import { load as parseHTML } from 'cheerio';
const baseUrl = 'https://doctruyen14.net';
const CATEGORIES = [
  { label: 'Truyện Sex Người Lớn', value: '/truyen-sex-nguoi-lon/' },
  { label: 'Truyện Ma', value: '/truyen-ma/' },
  { label: 'Truyện Teen', value: '/truyen-teen/' },
  { label: 'Truyện Tình Cảm', value: '/truyen-tinh-cam/' },
  { label: 'Truyện Cười', value: '/truyen-cuoi/' },
  { label: 'Truyện Gay', value: '/truyen-gay/' },
  { label: 'Truyện Les', value: '/truyen-les/' },
  { label: 'Nghe Audio Truyện Sex Mp3', value: '/nghe-audio-truyen-sex-mp3/' },
];

const CHAPTERS_PER_PAGE = 100;

async function getHtml(ctx: Context, url: string): Promise<string> {
  const response = await ctx.fetch(url);
  if (!response.ok) {
    throw new Error(`DocTruyen14 returned HTTP ${response.status}`);
  }
  return response.text();
}

function listing(html: string, page: number) {
  const $ = parseHTML(html);
  const novels: Work[] = [];
  const seen = new Set<string>();

  $('article.post').each((_, article) => {
    const link = $(article).find('a.entry-title').first();
    const href = link.attr('href');
    const name = link.text().trim();
    if (!href || !name) return;

    const path = toPath(href);
    if (!path || seen.has(path)) return;
    seen.add(path);

    const cover =
      $(article).find('img').first().attr('data-src') ||
      $(article).find('img').first().attr('src');
    novels.push({
      title: name,
      path,
      cover: cover ? toAbsoluteUrl(cover) : undefined,
    });
  });

  const hasNextPage = $(
    'a[rel=next], a.next, .page-numbers[href], .wp-pagenavi a[href]',
  )
    .toArray()
    .some(el => {
      const href = el.attribs.href;
      return (
        el.attribs.rel === 'next' ||
        $(el).hasClass('next') ||
        Number(
          href
            ?.match(/\/page\/(\d+)\/?|[?&]paged=(\d+)/)
            ?.slice(1)
            .find(Boolean),
        ) > page
      );
    });
  return { items: novels, hasNextPage };
}

function toAbsoluteUrl(path: string): string {
  try {
    return new URL(path, baseUrl).toString();
  } catch {
    return path;
  }
}

function toPath(url: string): string {
  try {
    const parsed = new URL(url, baseUrl);
    if (parsed.origin !== baseUrl) return '';
    return parsed.pathname;
  } catch {
    return '';
  }
}

function getChapterCount(html: string, novelPath: string): number {
  const basePath = normalizeNovelPath(novelPath);
  if (!basePath) return 1;

  const escapedPath = ('/' + basePath).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const chapterPattern = new RegExp(
    `(?:https?:\\/\\/[^"'\\s]+)?${escapedPath}\\/(\\d+)\\/?`,
    'gi',
  );
  let totalChapters = 1;
  let match: RegExpExecArray | null;

  while ((match = chapterPattern.exec(html)) !== null) {
    totalChapters = Math.max(totalChapters, Number(match[1]) || 1);
  }

  const pageCount = html.match(/Trang\s+\d+\s+(?:of|của|trên|\/)\s+(\d+)/i);
  if (totalChapters <= 1 && pageCount) {
    totalChapters = Math.max(totalChapters, Number(pageCount[1]) || 1);
  }

  return totalChapters;
}

function normalizeNovelPath(path: string): string {
  const normalized = toPath(path) || path;
  return normalized
    .split(/[?#]/, 1)[0]
    .replace(/^\/+|\/+$/g, '')
    .replace(/\/\d+$/, '');
}

function chapters(
  novelPath: string,
  page: number,
  totalChapters: number,
): Chapter[] {
  const basePath = `/${normalizeNovelPath(novelPath)}/`;
  if (!Number.isSafeInteger(totalChapters))
    throw new Error('Số chương không hợp lệ');
  const start = (page - 1) * CHAPTERS_PER_PAGE + 1;
  const end = Math.min(page * CHAPTERS_PER_PAGE, totalChapters);
  const chapters: Chapter[] = [];

  if (totalChapters <= 1 && page === 1) {
    return [{ title: 'Đọc ngay', path: basePath, number: 1 }];
  }

  for (let number = start; number <= end; number++) {
    chapters.push({
      title: `Chương ${number}`,
      path: number === 1 ? basePath : `${basePath}${number}/`,
      number,
    });
  }
  return chapters;
}

async function catalog(
  ctx: Context,
  page: number,
  filters: Values,
  isLatest = false,
) {
  const category =
    CATEGORIES.find(x => x.value === filters.category)?.value ??
    CATEGORIES[0].value;
  const url = new URL(
    page > 1 ? category + 'page/' + page + '/' : category,
    ctx.baseUrl,
  );
  if (isLatest) url.searchParams.set('orderby', 'date');
  return listing(await getHtml(ctx, url.href), page);
}

export default definePlugin(
  {
    apiVersion: 3,
    id: 'doctruyen14',
    name: 'DocTruyen14',
    assets: { icon: 'icon.png' },
    baseUrl,
    version: '1.1.0',
    contentWarning: ContentWarning.Nsfw,
    renderHomepage: () => [
      { type: HomepageType.Popular },
      { type: HomepageType.Latest },
    ],
    getFilters: () => [
      {
        key: 'category',
        type: InputType.Picker,
        label: 'Thể loại',
        defaultValue: CATEGORIES[0].value,
        options: CATEGORIES,
      },
    ],
    async details({ ctx, path: novelPath }) {
      const normalizedPath = `/${normalizeNovelPath(novelPath)}/`;
      const html = await getHtml(ctx, toAbsoluteUrl(normalizedPath));
      const $ = parseHTML(html);
      const name =
        $('h1.entry-title').first().text().trim() ||
        $('meta[property="og:title"]').attr('content')?.trim() ||
        $('title').text().trim() ||
        'Không có tiêu đề';
      const description =
        $('meta[property="og:description"]').attr('content') ||
        $('meta[name="description"]').attr('content') ||
        '';
      const authorSection = $('.noi-dung-bv-danh-muc, .muc-luc').filter(
        (_, element) => /Tác\s*Giả/i.test($(element).text()),
      );
      const author = authorSection.find('a').first().text().trim();
      const genres = $('a[rel="category tag"]')
        .map((_, element) => $(element).text().trim())
        .toArray()
        .filter(Boolean);
      const image =
        $('meta[property="og:image"]').attr('content') ||
        $('article.post img').first().attr('src');
      const totalChapters = getChapterCount(html, normalizedPath);

      return {
        path: normalizedPath,
        title: name,
        cover: image ? toAbsoluteUrl(image) : undefined,
        summary: description.trim(),
        authors: author ? [author] : [],
        genres: [...new Set(genres)],
        layout: ChapterLayout.Paged,
        status: WorkStatus.Unknown,
        chapters: chapters(normalizedPath, 1, totalChapters),
        totalPages: Math.max(1, Math.ceil(totalChapters / CHAPTERS_PER_PAGE)),
      };
    },

    async getChapterPage({ ctx, path: novelPath, page }) {
      const normalizedPath = `/${normalizeNovelPath(novelPath)}/`;
      const html = await getHtml(ctx, toAbsoluteUrl(normalizedPath));
      const totalChapters = getChapterCount(html, normalizedPath);
      return {
        chapters: chapters(normalizedPath, page, totalChapters),
      };
    },

    async chapter({ ctx, path: chapterPath }) {
      const html = await getHtml(ctx, toAbsoluteUrl(chapterPath));
      const $ = parseHTML(html);
      const contentSelectors = [
        '.entry-content',
        '.post-content',
        '.single-content',
        'article.post .entry-content',
        'article .entry-content',
        '.noi-dung-bv',
      ];
      let content = '';

      for (const selector of contentSelectors) {
        const candidate = $(selector).first().html() || '';
        if (candidate.length > content.length) content = candidate;
      }

      if (content) {
        const contentDocument = parseHTML(content, {}, false);
        contentDocument(
          'script, style, iframe, form, nav, .share, .related, .comment, .navigation, .paging, .breadcrumb, .wp-pagenavi',
        ).remove();
        contentDocument('*').each((_, element) => {
          if (!('attribs' in element)) return;
          for (const [attribute, value] of Object.entries(element.attribs)) {
            if (/^on/i.test(attribute) || /^javascript:/i.test(value)) {
              contentDocument(element).removeAttr(attribute);
            }
          }
        });
        content =
          contentDocument.root().text().trim() ||
          contentDocument('img, audio,video').length
            ? contentDocument.root().html() || ''
            : '';
      }

      if (!content.trim()) {
        return {
          state: ChapterState.Checkpoint,

          html: '<p>Không tìm thấy nội dung chương. Vui lòng mở trang trong WebView và thử lại.</p>',
          message: 'Không tìm thấy nội dung chương',
          noCache: true,
          noPrefetch: true,
        };
      }

      const title = $('h1.entry-title').first().text().trim();
      return {
        state: ChapterState.Ready,

        html: (title ? `<h1>${encodeHtmlEntities(title)}</h1>` : '') + content,
      };
    },

    async search({ ctx, page, query: searchTerm, filters }) {
      const query = searchTerm.trim();
      if (!query)
        return Object.keys(filters).length
          ? catalog(ctx, page, filters)
          : { items: [], hasNextPage: false };

      const url = new URL('/', ctx.baseUrl);
      url.searchParams.set('s', query);
      if (page > 1) url.searchParams.set('paged', String(page));
      return listing(await getHtml(ctx, url.href), page);
    },

    resolveUrl: ({ path }) => toAbsoluteUrl(path),
  },
  events => {
    events.handle(
      NekoriEvents.HomepageAction,
      ({ ctx, page, filters, action }) =>
        catalog(ctx, page, filters, action.type === HomepageType.Latest),
    );
  },
);
