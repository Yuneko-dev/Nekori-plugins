import {
  type Chapter,
  ChapterLayout,
  ChapterState,
  ContentType,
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
import { encodeHtmlEntities } from '@nekori/utils';
import { load as loadCheerio } from 'cheerio';

const SITE = 'https://animevsub.to';

const filterFields = [
  {
    key: 'tab',
    type: InputType.Picker,
    label: 'Chuyên mục',
    defaultValue: '',
    options: [
      { label: '🔥 ANIME MỚI CẬP NHẬT', value: '' },
      { label: '📺 ANIME ĐANG CHIẾU', value: '/anime-dang-chieu' },
      { label: '🎬 ANIME LẺ', value: '/anime-le' },
      { label: '📦 ANIME TRỌN BỘ', value: '/anime-tron-bo' },
    ],
  },
  {
    key: 'genre',
    type: InputType.Picker,
    label: 'Thể loại',
    defaultValue: '',
    options: [
      { label: 'Tất cả', value: '' },
      { label: 'Hành Động', value: '/action' },
      { label: 'Phiêu Lưu', value: '/adventure' },
      { label: 'Hài Hước', value: '/comedy' },
      { label: 'Kịch Tính', value: '/drama' },
      { label: 'Huyền Ảo', value: '/fantasy' },
      { label: 'Harem', value: '/harem' },
      { label: 'Lịch Sử', value: '/historical' },
      { label: 'Kinh Dị', value: '/horror' },
      { label: 'Magic', value: '/magic' },
      { label: 'Mecha', value: '/mecha' },
      { label: 'Quân Đội', value: '/military' },
      { label: 'Âm Nhạc', value: '/music' },
      { label: 'Bí Ẩn', value: '/mystery' },
      { label: 'Lãng Mạn', value: '/romance' },
      { label: 'Học Đường', value: '/school' },
      { label: 'Đời Thường', value: '/slice-of-life' },
      { label: 'Thể Thao', value: '/sport' },
      { label: 'Siêu Nhiên', value: '/supernatural' },
    ],
  },
] satisfies FilterNode[];

function normalizeUrl(url: string): string {
  if (!url) return '';
  if (url.startsWith('http')) return url;
  if (url.startsWith('//')) return 'https:' + url;
  if (url.startsWith('/')) return SITE + url;
  return SITE + '/' + url;
}

async function list(ctx: Context, url: string): Promise<Work[]> {
  const res = await ctx.fetch(url);
  if (!res.ok) return [];

  const html = await res.text();
  const $ = loadCheerio(html);

  const novels: Work[] = [];
  $('.movie-item').each((_, el) => {
    const name = $(el).find('.movie-title a').text().trim();
    const link = $(el).find('.movie-title a').attr('href');
    const imgEl = $(el).find('.movie-poster img');
    const cover =
      imgEl.attr('src') ||
      imgEl.attr('data-src') ||
      imgEl.attr('data-lazy-src');
    const ep = $(el).find('.movie-episode-last').text().trim();

    if (name && link) {
      novels.push({
        title: ep ? `[${ep}] ${name}` : name,
        path: link.replace(SITE, ''),
        cover: cover ? normalizeUrl(cover) : undefined,
      });
    }
  });

  return novels;
}

async function browse(
  ctx: Context,
  pageNo: number,
  filters: Values,
): Promise<Work[]> {
  let url = SITE;

  if (filters.genre) {
    url += filters.genre;
  } else if (filters.tab) {
    url += filters.tab;
  }

  if (pageNo > 1) {
    return [];
  }

  return list(ctx, url);
}

async function keyword(
  ctx: Context,
  searchTerm: string,
  pageNo: number,
): Promise<Work[]> {
  let url = `${SITE}/?s=${encodeURIComponent(searchTerm)}`;
  if (pageNo > 1) {
    url = `${SITE}/page/${pageNo}/?s=${encodeURIComponent(searchTerm)}`;
  }

  return list(ctx, url);
}

async function filteredList(ctx: Context, page: number, filters: Values) {
  const items = await browse(ctx, page, filters);
  return { items, hasNextPage: false };
}

export default definePlugin(
  {
    apiVersion: 3,
    id: 'yuneko.animevsub',
    name: 'AnimeVsub',
    baseUrl: SITE,
    version: '1.1.0',
    assets: { icon: 'icon.png' },
    defaultContentType: ContentType.Video,
    renderHomepage: () => [{ type: HomepageType.Popular }],
    getFilters: () => filterFields,
    async search({ ctx, query, page, filters }) {
      if (!query.trim()) return filteredList(ctx, page, filters);
      const items = await keyword(ctx, query, page);
      return { items, hasNextPage: items.length > 0 };
    },
    async details({ ctx, path: novelPath }) {
      const url = normalizeUrl(novelPath);
      const res = await ctx.fetch(url);
      const html = await res.text();
      const $ = loadCheerio(html);

      let name =
        $('h1.movie-title-detail').text().trim() ||
        $('meta[property="og:title"]').attr('content') ||
        '';
      name = name
        .replace(/^phim\s+/i, '')
        .replace(/\s*(tập\s*\d+.*|vietsub.*)$/i, '')
        .replace(/\s*HD\s*Vietsub.*$/i, '')
        .trim();

      const originalName = $('h2.movie-original-title').text().trim();
      const rawCover =
        $('.movie-box-img img.thumbnail').attr('src') ||
        $('meta[property="og:image"]').attr('content');
      const cover = rawCover ? normalizeUrl(rawCover) : undefined;

      const descEl = $('.content-detail').first();
      descEl.find('h2').remove();
      const description =
        descEl.text().trim() ||
        $('meta[property="og:description"]').attr('content') ||
        '';

      let status: WorkStatus = WorkStatus.Unknown;
      const author = originalName || 'AnimeVsub';

      $('.meta-item').each((_, el) => {
        const label = $(el).find('.meta-label').text().trim();
        const value = $(el).find('.meta-value').text().trim();

        if (label.includes('Trạng thái')) {
          if (
            value.toLowerCase().includes('đang chiếu') ||
            value.toLowerCase().includes('ongoing')
          ) {
            status = WorkStatus.Ongoing;
          } else if (
            value.toLowerCase().includes('kết thúc') ||
            value.toLowerCase().includes('hoàn thành')
          ) {
            status = WorkStatus.Completed;
          }
        }
      });

      const chapters: Chapter[] = [];
      $('.episodes-grid a').each((_, el) => {
        const epName =
          $(el).find('.episode-number').text().trim() || $(el).text().trim();
        const epUrl = $(el).attr('href');
        if (epName && epUrl) {
          chapters.push({
            title: epName,
            path: epUrl.replace(SITE, ''),
            number: chapters.length + 1,
          });
        }
      });

      return {
        layout: ChapterLayout.Flat,
        path: novelPath,
        title: name || 'Unknown',
        cover: cover,
        summary: description,
        authors: [author],
        status: status,
        chapters: chapters,
      };
    },
    async chapter({ ctx, path: chapterPath }) {
      const url = normalizeUrl(chapterPath);
      const res = await ctx.fetch(url);
      const html = await res.text();

      const match = html.match(/all_sources\s*=\s*\[\s*["']([^"']+)["']/);
      if (!match) throw new Error('Không tìm thấy link video trên trang này!');

      const streamUrl = match[1];

      const isM3u8 = streamUrl.includes('.m3u8');
      const isMp4 = streamUrl.includes('.mp4');
      const type = isM3u8 ? 'm3u8' : isMp4 ? 'video-file' : 'iframe';

      return {
        state: ChapterState.Ready,
        contentType: ContentType.Video,
        noCache: true,
        noPrefetch: true,
        html: [
          '<meta name="nekori-video-mode" content="direct">',
          `<meta name="nekori-video-type" content="${type}">`,
          `<meta name="nekori-video-url" content="${encodeHtmlEntities(streamUrl)}">`,
        ].join('\n'),
      };
    },
  },
  events => {
    events.handle(NekoriEvents.HomepageAction, ({ ctx, page, filters }) =>
      filteredList(ctx, page, filters),
    );
  },
);
