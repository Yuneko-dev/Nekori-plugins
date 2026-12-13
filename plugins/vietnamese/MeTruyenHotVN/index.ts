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
const baseUrl = 'https://metruyenhot.fit';
const LISTS = [
  { label: 'Mới cập nhật', value: '/danh-sach/truyen-moi-cap-nhat/' },
  { label: 'Truyện hot', value: '/danh-sach/truyen-hot/' },
  { label: 'Truyện full', value: '/danh-sach/truyen-full/' },
  { label: 'Ngôn tình hay', value: '/danh-sach/ngon-tinh-hay/' },
  { label: 'Ngôn tình ngược', value: '/danh-sach/ngon-tinh-nguoc/' },
  { label: 'Đam mỹ hay', value: '/danh-sach/dam-my-hay/' },
  { label: 'Kiếm hiệp', value: '/danh-sach/kiem-hiep-hay/' },
  { label: 'Tiên hiệp', value: '/danh-sach/tien-hiep-hay/' },
  { label: 'Truyện teen', value: '/danh-sach/truyen-teen-hay/' },
];
const CHAPTERS_PER_PAGE = 100;

async function getHtml(ctx: Context, url: string): Promise<string> {
  const response = await ctx.fetch(url);
  if (!response.ok) {
    throw new Error(`MeTruyenHot returned HTTP ${response.status}`);
  }
  return response.text();
}

function absolute(url: string): string {
  try {
    return new URL(url, baseUrl).toString();
  } catch {
    return url;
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

function listing(html: string, page: number) {
  const $ = parseHTML(html);
  const novels: Work[] = [];
  const seen = new Set<string>();
  const add = (href?: string, title?: string, image?: string) => {
    if (!href || !title?.trim()) return;
    const path = toPath(href);
    if (!path || seen.has(path)) return;
    seen.add(path);
    novels.push({
      title: title.trim(),
      path,
      cover: image ? absolute(image) : undefined,
    });
  };

  $('table.list-story-show tr').each((_, row) => {
    const link = $(row).find('.info h3 a').first();
    const image = $(row).find('img.image-book').first();
    add(
      link.attr('href'),
      link.text(),
      image.attr('data-src') || image.attr('src'),
    );
  });
  $('.book-item').each((_, item) => {
    const link = $(item).find('a.thumb, h3 a, .info > a').first();
    const title = $(item).find('.name-book, h3').first().text() || link.text();
    const image = $(item).find('img.image-book').first();
    add(link.attr('href'), title, image.attr('data-src') || image.attr('src'));
  });
  $('#rows-newest table tr').each((_, row) => {
    const link = $(row).find('.name .book-name').first();
    add(link.attr('href'), link.text());
  });
  const hasNextPage = $('a[rel=next], a[href*="page="]')
    .toArray()
    .some(
      el =>
        el.attribs.rel === 'next' ||
        Number(el.attribs.href?.match(/[?&]page=(\d+)/)?.[1]) > page,
    );
  return { items: novels, hasNextPage };
}

function chapterCount($: ReturnType<typeof parseHTML>): number {
  let total = 0;
  const latest = $(
    '.summary-content-chapter .chapter-title, .l-chapter .chapter-title',
  ).first();
  const latestNumber = latest.attr('href')?.match(/chuong-(\d+)/i)?.[1];
  if (latestNumber) total = Number(latestNumber) || 0;

  if (!total) {
    $('a[href*="chuong-"]').each((_, link) => {
      const number = $(link)
        .attr('href')
        ?.match(/chuong-(\d+)/i)?.[1];
      total = Math.max(total, Number(number) || 0);
    });
  }
  if (!total) {
    $('.author').each((_, author) => {
      const number = $(author)
        .text()
        .match(/(\d+)\s*chương/i)?.[1];
      total = Math.max(total, Number(number) || 0);
    });
  }
  return Math.max(total, 1);
}

function chapters(path: string, page: number, total: number): Chapter[] {
  const basePath = `/${path.replace(/^\/+|\/+$/g, '')}/`;
  if (!Number.isSafeInteger(total)) throw new Error('Số chương không hợp lệ');
  const start = (page - 1) * CHAPTERS_PER_PAGE + 1;
  const end = Math.min(page * CHAPTERS_PER_PAGE, total);
  const chapters: Chapter[] = [];
  for (let number = start; number <= end; number++) {
    chapters.push({
      title: `Chương ${number}`,
      path: `${basePath}chuong-${number}/`,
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
  const selected = LISTS.find(x => x.value === filters.list);
  const url = new URL(
    selected?.value ?? (isLatest ? LISTS[0] : LISTS[1]).value,
    ctx.baseUrl,
  );
  if (page > 1) url.searchParams.set('page', String(page));
  return listing(await getHtml(ctx, url.href), page);
}

export default definePlugin(
  {
    apiVersion: 3,
    id: 'metruyenhotvn',
    name: 'Mê Truyện Hot VN',
    assets: { icon: 'icon.png' },
    baseUrl,
    version: '1.1.0',
    contentWarning: ContentWarning.Safe,
    renderHomepage: () => [
      { type: HomepageType.Popular },
      { type: HomepageType.Latest },
    ],
    getFilters: () => [
      {
        key: 'list',
        type: InputType.Picker,
        label: 'Danh sách',
        defaultValue: '',
        options: [{ label: 'Theo mục đã chọn', value: '' }, ...LISTS],
      },
    ],
    async details({ ctx, path: novelPath }) {
      const path = toPath(novelPath) || novelPath;
      const html = await getHtml(ctx, absolute(path));
      const $ = parseHTML(html);
      const title =
        $('.title h1').first().text().trim() ||
        $('meta[property="og:title"]').attr('content')?.trim() ||
        'Không có tiêu đề';
      const summary = $('.content1').text().replace(/\s+/g, ' ').trim();
      const author = $('[itemprop="author"]').first().text().trim();
      const genres = $('[itemprop="genre"]')
        .map((_, element) => $(element).text().trim())
        .toArray()
        .filter(Boolean);
      const image =
        $('.wrap-detail img, .summary_image img, img.lazyload')
          .first()
          .attr('data-src') ||
        $('.wrap-detail img, .summary_image img, img.lazyload')
          .first()
          .attr('src') ||
        $('meta[property="og:image"]').attr('content');
      const rawStatus = $('.status').first().text().trim();
      const status = /hoàn thành|full/i.test(rawStatus)
        ? WorkStatus.Completed
        : /đang ra|đang cập nhật/i.test(rawStatus)
          ? WorkStatus.Ongoing
          : WorkStatus.Unknown;
      const totalChapters = chapterCount($);

      return {
        path,
        title,
        cover: image ? absolute(image) : undefined,
        authors: author ? [author] : [],
        genres: [...new Set(genres)],
        layout: ChapterLayout.Paged,
        summary,
        status,
        chapters: chapters(path, 1, totalChapters),
        totalPages: Math.max(1, Math.ceil(totalChapters / CHAPTERS_PER_PAGE)),
      };
    },

    async getChapterPage({ ctx, path: novelPath, page }) {
      const path = toPath(novelPath) || novelPath;
      const html = await getHtml(ctx, absolute(path));
      const total = chapterCount(parseHTML(html));
      return { chapters: chapters(path, page, total) };
    },

    async chapter({ ctx, path: chapterPath }) {
      const html = await getHtml(ctx, absolute(chapterPath));
      const $ = parseHTML(html);
      const chapter = $('.chapter-c').first();
      const paragraphs: string[] = [];
      chapter.children().each((_, element) => {
        if (element.tagName !== 'p' || $(element).hasClass('ms-b')) return;
        const textAttribute = Object.entries(element.attribs || {}).find(
          ([key, value]) =>
            key !== 'class' &&
            key !== 'style' &&
            !/^on/i.test(key) &&
            Boolean(value.trim()),
        )?.[1];
        const text = textAttribute
          ? encodeHtmlEntities(textAttribute)
          : $(element).html() || '';
        if (text.trim()) paragraphs.push(`<p>${text}</p>`);
      });
      const content = paragraphs.join('\n');
      if (!content) {
        return {
          state: ChapterState.Checkpoint,

          html: '<p>Không tìm thấy nội dung chương. Hãy mở trang trong WebView rồi thử lại.</p>',
          message: 'Không tìm thấy nội dung chương',
          noCache: true,
          noPrefetch: true,
        };
      }

      const title = $('.rv-chapt-title h2').first().text().trim();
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
      const url = new URL('/tim-truyen', ctx.baseUrl);
      url.searchParams.set('q', query);
      if (page > 1) url.searchParams.set('page', String(page));
      return listing(await getHtml(ctx, url.href), page);
    },

    resolveUrl: ({ path }) => absolute(path),
  },
  events => {
    events.handle(
      NekoriEvents.HomepageAction,
      ({ ctx, page, filters, action }) =>
        catalog(ctx, page, filters, action.type === HomepageType.Latest),
    );
  },
);
