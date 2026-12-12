import {
  type Chapter,
  ChapterLayout,
  ChapterState,
  ContentType,
  type Context,
  definePlugin,
  HomepageType,
  NekoriEvents,
  type Work,
  WorkStatus,
} from '@nekori/api/plugin';
import { load as loadCheerio } from 'cheerio';

const SITE = 'https://phimfun.net';

async function list(ctx: Context, url: string): Promise<Work[]> {
  const html = await ctx.fetch(url).then(res => (res.ok ? res.text() : ''));
  const $ = loadCheerio(html);

  const novels: Work[] = [];

  $('.TPostMv').each((_, el) => {
    const $el = $(el);
    const $a = $el.find('a').first();
    const path = $a.attr('href')?.replace(SITE, '') || '';
    if (!path) return;

    let name = $el.find('.Title').first().text() || $a.attr('title');
    name = name?.trim() || '';
    if (!name) return;

    const $img = $el.find('img').first();
    let cover =
      $img.attr('src') || $img.attr('data-src') || $img.attr('data-lazy-src');

    if (cover && !cover.startsWith('http')) {
      cover = SITE + cover;
    }

    novels.push({
      title: name,
      path,
      cover,
    });
  });

  return novels;
}

async function browse(ctx: Context, pageNo: number): Promise<Work[]> {
  const url = `${SITE}/the-loai/phim-moi-${pageNo}`;
  return list(ctx, url);
}

async function keyword(
  ctx: Context,
  searchTerm: string,
  pageNo: number,
): Promise<Work[]> {
  if (pageNo > 1) return [];
  const term = encodeURIComponent(searchTerm.trim());
  const url = `${SITE}/search?k=${term}`;
  return list(ctx, url);
}

export default definePlugin(
  {
    apiVersion: 3,
    id: 'yuneko.phimfun',
    name: 'PhimFun',
    baseUrl: SITE,
    version: '1.1.0',
    assets: { icon: 'icon.png' },
    defaultContentType: ContentType.Video,
    imageRequestInit: {
      headers: {
        Referer: SITE + '/',
      },
    },
    renderHomepage: () => [{ type: HomepageType.Popular }],
    async search({ ctx, query, page }) {
      const items = await keyword(ctx, query, page);
      return { items, hasNextPage: false };
    },
    async details({ ctx, path: novelPath }) {
      const url = SITE + novelPath;
      const html = await ctx.fetch(url).then(res => (res.ok ? res.text() : ''));
      const $ = loadCheerio(html);

      let name = $('.Title').first().text().trim();
      if (!name) {
        name = $('meta[property="og:title"]').attr('content')?.trim() || '';
      }

      let cover =
        $('.TPostBg').attr('src') ||
        $('.Image figure img').attr('src') ||
        $('meta[property="og:image"]').attr('content');
      if (cover && !cover.startsWith('http')) {
        cover = SITE + cover;
      }

      let description = $('.Description p').first().text().trim();
      if (!description) {
        description =
          $('meta[property="og:description"]').attr('content') || '';
      }

      const genres: string[] = [];
      $('.Genre.phayCuoiCau a').each((_, el) => {
        const title = $(el).text().trim();
        if (title) genres.push(title);
      });

      const statusText = $('.Status, .StatusTxt, .Qlty').text().toLowerCase();
      let status: WorkStatus = WorkStatus.Unknown;

      if (
        statusText.includes('full') ||
        statusText.includes('hoàn thành') ||
        statusText.includes('completed')
      ) {
        status = WorkStatus.Completed;
      } else if (
        statusText.includes('tập') ||
        statusText.includes('đang') ||
        statusText.includes('ongoing') ||
        statusText.includes('trailer') ||
        statusText.includes('/')
      ) {
        status = WorkStatus.Ongoing;
      }

      const author =
        $(".phayCuoiCau a[href*='/dao-dien/']").first().text().trim() ||
        'Đang cập nhật';

      const chapters: Chapter[] = [];

      const watchUrl = url.replace('/phim/', '/xem-phim/');
      const watchHtml = await ctx
        .fetch(watchUrl)
        .then(res => (res.ok ? res.text() : ''));
      const $watch = loadCheerio(watchHtml);

      $watch('section.SeasonBx').each((_, section) => {
        const $section = $(section);
        const title = $section.find('.Title').text().trim();
        if (title.toLowerCase().includes('tập')) {
          $section.find('.halim-list-eps li a').each((_, el) => {
            chapters.push({
              title: $(el).text().trim(),
              path: $(el).attr('href')?.replace(SITE, '') || '',
            });
          });
        }
      });

      if (chapters.length === 0) {
        const $fullLink = $watch('.halim-list-eps li a').first();
        if ($fullLink.length > 0) {
          chapters.push({
            title: $fullLink.text().trim(),
            path: $fullLink.attr('href')?.replace(SITE, '') || '',
          });
        } else {
          chapters.push({
            title: 'Full',
            path: watchUrl.replace(SITE, ''),
          });
        }
      }

      return {
        layout: ChapterLayout.Flat,
        path: novelPath,
        title: name,
        cover,
        summary: description,
        authors: author ? [author] : [],
        genres,
        status,
        chapters,
      };
    },
    async chapter({ ctx, path: chapterPath }) {
      const url = SITE + chapterPath;
      const html = await ctx.fetch(url).then(res => (res.ok ? res.text() : ''));
      const $ = loadCheerio(html);

      let videoUrl = $('#iframeStream').attr('src');

      if (!videoUrl) {
        // Find inside sections like chap.js
        $(`section.SeasonBx`).each((_, section) => {
          const title = $(section).find('.Title').text().trim();
          if (title.toLowerCase().includes('máy chủ')) {
            $(section)
              .find('.halim-list-eps li a')
              .each((_, el) => {
                if (
                  !videoUrl &&
                  $(el).text().trim().toLowerCase().includes('gốc')
                ) {
                  videoUrl = $(el).attr('href');
                }
              });
          }
        });
      }

      if (!videoUrl) {
        return {
          state: ChapterState.Checkpoint,
          message: 'Không tìm thấy nguồn video cho tập phim này.',
          contentType: ContentType.Video,
          noCache: true,
          noPrefetch: true,
          html: '<p style="text-align:center;padding:16px;">Không tìm thấy video.</p>',
        };
      }

      const isIframe = !videoUrl.includes('.m3u8');

      return {
        state: ChapterState.Ready,
        contentType: ContentType.Video,
        noCache: true,
        noPrefetch: true,
        html: [
          '<meta name="nekori-video-mode" content="direct">',
          `<meta name="nekori-video-type" content="${isIframe ? 'iframe' : 'm3u8'}">`,
          `<meta name="nekori-video-url" content="${videoUrl}">`,
        ].join('\n'),
      };
    },
    resolveUrl({ path }) {
      return SITE + path;
    },
  },
  events => {
    events.handle(NekoriEvents.HomepageAction, async ({ ctx, page }) => {
      const items = await browse(ctx, page);
      return { items, hasNextPage: items.length > 0 };
    });
  },
);
