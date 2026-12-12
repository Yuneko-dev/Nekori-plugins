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

const SITE = 'https://envasion.net';

async function list(
  ctx: Context,
  url: string,
  search = false,
): Promise<Work[]> {
  const html = await ctx.fetch(url).then(res => (res.ok ? res.text() : ''));
  const $ = loadCheerio(html);

  const novels: Work[] = [];

  if (!search) $('#featured-titles').remove();
  const seen = new Set<string>();

  $('.result-item, .item, article').each((_, el) => {
    const $el = $(el);
    const $a = $el.find('a').first();
    const path = $a.attr('href')?.replace(SITE, '') || '';
    if (!path || path === '/' || seen.has(path)) return;
    seen.add(path);

    let name =
      $el.find('.title').first().text() ||
      $a.attr('title') ||
      $el.find('h3').first().text();
    name = name.trim();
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
  const url = `${SITE}/phim-bo${pageNo > 1 ? `/page/${pageNo}` : ''}`;
  return list(ctx, url);
}

async function keyword(
  ctx: Context,
  searchTerm: string,
  pageNo: number,
): Promise<Work[]> {
  const term = encodeURIComponent(searchTerm.trim());
  const url = `${SITE}${pageNo > 1 ? `/page/${pageNo}` : '/'}?s=${term}`;
  return list(ctx, url, true);
}

export default definePlugin(
  {
    apiVersion: 3,
    id: 'yuneko.motchill',
    name: 'Motchill',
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
      return { items, hasNextPage: items.length > 0 };
    },
    async details({ ctx, path: novelPath }) {
      const url = SITE + novelPath;
      const html = await ctx.fetch(url).then(res => (res.ok ? res.text() : ''));
      const $ = loadCheerio(html);

      let name =
        $('.sheader .data h1').first().text().trim() ||
        $('meta[property="og:title"]').attr('content')?.trim() ||
        '';

      name = name.replace(/\s*Full\s+HD\s+Vietsub\s*-\s*Motchill\s*$/i, '');
      name = name.replace(/\s*-\s*Motchill\s*$/i, '');

      const cover =
        $('.sheader .poster img').first().attr('src') ||
        $('meta[property="og:image"]').attr('content') ||
        undefined;

      const summary =
        $('#info .wp-content p, .wp-content p').first().text().trim() ||
        $('meta[name="description"]').attr('content') ||
        '';

      const genres: string[] = [];
      $(".sheader .sgeneros a[href*='/the-loai/']").each((_, el) => {
        const title = $(el).text().trim();
        if (title) genres.push(title);
      });

      const episodeCount = $('.sheader .item-label')
        .first()
        .text()
        .toLowerCase();
      let status: WorkStatus = WorkStatus.Unknown;

      if (
        episodeCount.includes('hoàn tất') ||
        episodeCount.includes('full') ||
        episodeCount.includes('completed')
      ) {
        status = WorkStatus.Completed;
      } else if (
        episodeCount.includes('tập') ||
        episodeCount.includes('đang') ||
        episodeCount.includes('ongoing')
      ) {
        status = WorkStatus.Ongoing;
      }

      const author =
        $('#cast .persons .person .name a').first().text().trim() ||
        'Đang cập nhật';

      const chapters: Chapter[] = [];

      // Parse TOC
      let watchUrl = url
        .replace(/\/phim-/, '/watch/')
        .replace(/\/phim\//, '/watch/');
      if (watchUrl === url) {
        watchUrl = url.replace(/\/$/, '') + '/watch/';
      }

      const watchHtml = await ctx
        .fetch(watchUrl)
        .then(res => (res.ok ? res.text() : ''));
      const $watch = loadCheerio(watchHtml);

      let episodeNodes = $watch('.episodios li a');
      if (episodeNodes.length === 0) {
        episodeNodes = $watch("a[href*='/xem-phim/']");
      }

      episodeNodes.each((_, el) => {
        const epName = $(el).text().trim();
        const href = $(el).attr('href') || '';
        if (epName && href) {
          chapters.push({
            title: epName,
            path: href.replace(SITE, ''),
          });
        }
      });

      if (chapters.length === 0) {
        chapters.push({
          title: 'Full',
          path: watchUrl.replace(SITE, ''),
        });
      }

      return {
        layout: ChapterLayout.Flat,
        path: novelPath,
        title: name,
        cover,
        summary,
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

      // Get the first server using dooplay ajax
      const $server = $('.dooplay_player_option').first();
      const post = $server.attr('data-post');
      const nume = $server.attr('data-nume');
      const type = $server.attr('data-type') || 'tv';

      let videoUrl = '';

      if (post && nume) {
        const ajaxUrl = SITE + '/wp-admin/admin-ajax.php';
        const body = `action=doo_player_ajax&post=${post}&nume=${nume}&type=${type}`;
        try {
          const responseText = await ctx
            .fetch(ajaxUrl, {
              method: 'POST',
              headers: {
                'X-Requested-With': 'XMLHttpRequest',
                'Content-Type': 'application/x-www-form-urlencoded',
                Referer: url,
              },
              body,
            })
            .then(res => (res.ok ? res.text() : ''));
          const m = responseText.match(/src=["']([^"']+)["']/i);
          if (m) {
            videoUrl = m[1];
          } else {
            const urlMatch = responseText.match(/https?:\/\/[^"'\s<>]+/i);
            if (urlMatch) videoUrl = urlMatch[0];
          }
          if (!videoUrl) {
            const json = JSON.parse(responseText);
            if (json.type === 'iframe') videoUrl = json.embed_url;
          }
        } catch (e) {
          console.error('Motchill fetch error', e);
        }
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

      return {
        state: ChapterState.Ready,
        contentType: ContentType.Video,
        noCache: true,
        noPrefetch: true,
        html: [
          '<meta name="nekori-video-mode" content="direct">',
          '<meta name="nekori-video-type" content="iframe">',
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
