import {
  type Chapter,
  ChapterLayout,
  ChapterState,
  ContentType,
  ContentWarning,
  type Context,
  definePlugin,
  type FilterNode,
  HomepageType,
  InputType,
  NekoriEvents,
  type Values,
  type Work,
  WorkStatus,
} from '@nekori/api/plugin';
import { load as parseHTML } from 'cheerio';

const SITE = 'https://4k-av.com';

const CATEGORIES = [
  { label: 'Phim lẻ', value: '/en/movie/' },
  { label: 'Phim bộ', value: '/en/tv' },
  { label: 'Hành động', value: '/en/tag/Action/' },
  { label: 'Chính kịch', value: '/en/tag/Drama/' },
  { label: 'Phiêu lưu', value: '/en/tag/Adventure/' },
  { label: 'Hài', value: '/en/tag/Comedy/' },
  { label: 'Kinh dị', value: '/en/tag/horror/' },
  { label: 'Khoa học viễn tưởng', value: '/en/tag/Sci-Fi/' },
  { label: 'Hoạt hình', value: '/en/tag/animation/' },
  { label: 'Hàn Quốc', value: '/en/tag/korean/' },
];

const filterFields = [
  {
    key: 'category',
    type: InputType.Picker,
    label: 'Danh mục',
    defaultValue: '',
    options: [{ label: 'Tất cả', value: '' }, ...CATEGORIES],
  },
] satisfies FilterNode[];

async function getHtml(ctx: Context, url: string): Promise<string> {
  const response = await ctx.fetch(url);
  if (!response.ok) throw new Error(`4KAV returned HTTP ${response.status}`);
  return response.text();
}

function absolute(path: string): string {
  try {
    return new URL(path, SITE).toString();
  } catch {
    return path;
  }
}

function sitePath(url: string): string {
  try {
    const parsed = new URL(url, SITE);
    return parsed.origin === new URL(SITE).origin
      ? `${parsed.pathname}${parsed.search}`
      : '';
  } catch {
    return '';
  }
}

function parseItems(html: string): Work[] {
  const $ = parseHTML(html);
  const items: Work[] = [];
  const seen = new Set<string>();
  $('.NTMitem').each((_, item) => {
    const link = $(item).find('.title a').first();
    const href = link.attr('href');
    const name = $(item).find('h2').first().text().trim() || link.attr('title');
    const poster = $(item).find('.poster img').first().attr('src');
    if (!href || !name || !poster) return;
    const path = sitePath(href);
    if (!path || seen.has(path)) return;
    seen.add(path);
    items.push({ title: name, path, cover: absolute(poster) });
  });
  return items;
}

async function browse(
  ctx: Context,
  pageNo: number,
  filters: Values,
  latest = false,
) {
  let path = String(filters.category || '');
  if (!path) path = latest ? '/en/' : '/en/movie/';
  const baseUrl = absolute(`${path.replace(/\/+$/, '')}/`);
  const firstPage = await getHtml(ctx, baseUrl);

  // Archives count down: the root is page N, followed by page N-1.
  // Read the selected archive each time so totals cannot leak across filters
  // or become stale when the site adds a page.
  const $ = parseHTML(firstPage);
  const totalPages = Number(
    $('.page-nav .page-number')
      .first()
      .text()
      .match(/(\d+)\s*\/\s*(\d+)/)?.[2],
  );
  const lastPage =
    Number.isSafeInteger(totalPages) && totalPages > 0 ? totalPages : 1;
  if (pageNo > lastPage) return { items: [], hasNextPage: false };
  const html =
    pageNo === 1
      ? firstPage
      : await getHtml(
          ctx,
          new URL(
            'page-' + (lastPage - pageNo + 1) + '.html',
            baseUrl,
          ).toString(),
        );
  return {
    items: parseItems(html),
    hasNextPage: pageNo < lastPage,
    totalPages: lastPage,
  };
}

async function keyword(ctx: Context, searchTerm: string, pageNo: number) {
  const query = searchTerm.trim();
  if (!query || pageNo > 1) return [];
  const url = new URL('/en/s', SITE);
  url.searchParams.set('u', query);
  return parseItems(await getHtml(ctx, url.toString()));
}

export default definePlugin(
  {
    apiVersion: 3,
    id: '4kav',
    name: '4KAV',
    baseUrl: SITE,
    version: '1.1.0',
    assets: { icon: 'icon.png' },
    defaultContentType: ContentType.Video,
    contentWarning: ContentWarning.Safe,
    renderHomepage: () => [
      { type: HomepageType.Popular },
      { type: HomepageType.Latest },
    ],
    getFilters: () => filterFields,
    async search({ ctx, query, page, filters }) {
      if (!query.trim()) return browse(ctx, page, filters);
      const items = await keyword(ctx, query, page);
      return { items, hasNextPage: false };
    },
    async details({ ctx, path: novelPath }) {
      const path = sitePath(novelPath) || novelPath;
      const html = await getHtml(ctx, absolute(path));
      const $ = parseHTML(html);
      const title =
        $('#MainContent_videodetail h1').first().text().trim() ||
        $('h1').first().text().trim() ||
        $('meta[property="og:title"]').attr('content')?.trim() ||
        'Untitled';
      const poster =
        $('#MainContent_poster img').attr('src') ||
        $('meta[property="og:image"]').attr('content');
      const description = $('.videodesc').text().replace(/\s+/g, ' ').trim();
      const genreList = $('#MainContent_tags a')
        .map((_, tag) => $(tag).text().trim())
        .toArray()
        .filter(Boolean);
      const episodeLinks: Chapter[] = [];

      $('#rtlist li').each((_, item) => {
        const link = $(item).find('a').first();
        const href = link.attr('href');
        const label =
          $(item).find('.screenshot span').text().trim() ||
          link.attr('title') ||
          '';
        if (!href || !/(?:S\d+E\d+|EP\d+|Episode\s*\d+)/i.test(label)) return;
        episodeLinks.push({
          title: label,
          path: sitePath(href) || href,
          number:
            Number(label.match(/(?:E|EP|Episode\s*)(\d+)/i)?.[1]) || undefined,
        });
      });

      return {
        layout: ChapterLayout.Flat,
        path,
        title: title,
        cover: poster,
        summary: description,
        genres: [...new Set(genreList)],
        status:
          episodeLinks.length > 1 ? WorkStatus.Ongoing : WorkStatus.Unknown,
        chapters: episodeLinks.length
          ? episodeLinks
          : [{ title: 'Phim đầy đủ', path }],
      };
    },
    async chapter({ ctx, path: chapterPath }) {
      const url = absolute(chapterPath);
      const html = await getHtml(ctx, url);
      const $ = parseHTML(html);
      const stream =
        $('#video1 source[src]').attr('src') ||
        $('video source[src]').first().attr('src') ||
        $('video[src]').attr('src') ||
        html.match(/https?:[^"'\s]+\.m3u8(?:\?[^"'\s]*)?/i)?.[0];
      const poster =
        $('#video1').attr('poster') ||
        $('meta[property="og:image"]').attr('content') ||
        '';

      if (stream) {
        const escapeAttribute = (value: string) =>
          value.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
        return {
          state: ChapterState.Ready,
          contentType: ContentType.Video,
          noCache: true,
          noPrefetch: true,
          html: [
            '<meta name="nekori-video-mode" content="direct">',
            '<meta name="nekori-video-type" content="m3u8">',
            `<meta name="nekori-video-url" content="${escapeAttribute(absolute(stream))}">`,
            poster
              ? `<meta name="nekori-video-poster" content="${escapeAttribute(poster)}">`
              : '',
          ].join('\n'),
        };
      }

      const frame = $('iframe[src]').first().attr('src');
      if (frame) {
        return {
          state: ChapterState.Ready,
          contentType: ContentType.Video,
          noCache: true,
          noPrefetch: true,
          html: [
            '<meta name="nekori-video-mode" content="direct">',
            '<meta name="nekori-video-type" content="iframe">',
            `<meta name="nekori-video-url" content="${absolute(frame).replace(/"/g, '&quot;')}">`,
          ].join('\n'),
        };
      }

      return {
        state: ChapterState.Checkpoint,
        contentType: ContentType.Video,
        html: `<p>Không tìm thấy luồng phát. Mở trang nguồn để kiểm tra: <a href="${url}">${url}</a></p>`,
        message: 'Nguồn phát chưa được nhận diện',
        noCache: true,
        noPrefetch: true,
      };
    },
    resolveUrl({ path }) {
      return absolute(path);
    },
  },
  events => {
    events.handle(
      NekoriEvents.HomepageAction,
      ({ ctx, page, filters, action }) =>
        browse(ctx, page, filters, action.type === HomepageType.Latest),
    );
  },
);
