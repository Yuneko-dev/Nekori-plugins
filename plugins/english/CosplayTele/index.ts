import {
  type Chapter,
  ChapterLayout,
  type ChapterResult,
  ChapterState,
  ContentType,
  ContentWarning,
  type Context,
  definePlugin,
  type Details,
  HomepageType,
  InputType,
  NekoriEvents,
  type Values,
  type Work,
  WorkStatus,
} from '@nekori/api/plugin';
import { decodeHtmlEntities, encodeHtmlEntities } from '@nekori/utils';
import { load as loadCheerio } from 'cheerio';

const SITE = 'https://cosplaytele.com';

const PHOTOS_SUFFIX = '#cosplaytele-photos';
const VIDEO_SUFFIX = '#cosplaytele-video';

const levelCosplayOptions = [
  { label: 'All', value: '' },
  { label: 'Cosplay Nude', value: `${SITE}/category/nude/` },
  { label: 'Cosplay Ero', value: `${SITE}/category/cosplay-ero/` },
  { label: 'Cosplay', value: `${SITE}/category/cosplay/` },
];

const topCosplayOptions = [
  { label: 'All', value: '' },
  { label: '24 hours', value: `${SITE}/24-hours/` },
  { label: '3 day', value: `${SITE}/3-day/` },
  { label: '7 Day', value: `${SITE}/7-day/` },
];

function isUrlAbsolute(url: string): boolean {
  if (url) {
    if (url.indexOf('//') === 0) return true;
    if (url.indexOf('://') === -1) return false;
    if (url.indexOf('.') === -1) return false;
    if (url.indexOf('/') === -1) return false;
    if (url.indexOf(':') > url.indexOf('/')) return false;
    if (url.indexOf('://') < url.indexOf('.')) return true;
  }
  return false;
}

function cleanTitle(raw: string): string {
  let title = decodeHtmlEntities(raw).trim();
  title = title.replace(
    /\s*[“"']?(?:\d+\s+(?:photos?|videos?|gifs?)(?:,\s*|\s+and\s+)?)+[”"']?\s*$/i,
    '',
  );
  title = title.replace(/[“"”]/g, '').trim();
  return title;
}

function toPath(url: string): string {
  if (!url) return '/';
  if (!isUrlAbsolute(url)) return url.startsWith('/') ? url : `/${url}`;
  try {
    const u = new URL(url);
    if (u.origin === SITE) return `${u.pathname}${u.search}`;
    return url;
  } catch {
    return url;
  }
}

function buildListUrl(
  pageNo: number,
  levelCosplay: string,
  topCosplay: string,
): string {
  const base = levelCosplay || topCosplay || `${SITE}/`;
  const normalized = base.endsWith('/') ? base : `${base}/`;
  if (pageNo <= 1) return normalized;
  if (normalized === `${SITE}/`) {
    return `${SITE}/page/${pageNo}/`;
  }
  return `${normalized}page/${pageNo}/`;
}

function parseNovelCards($: ReturnType<typeof loadCheerio>): Work[] {
  const novels: Work[] = [];
  const seen = new Set<string>();

  $('.large-10 .box-blog-post').each((_, box) => {
    const $box = $(box);
    const $link = $box.find('.post-title a, h5 a').first();
    const href = $link.attr('href');
    if (!href || href === '#') return;
    const path = toPath(href);
    if (seen.has(path)) return;
    seen.add(path);

    const rawName = $link.text().trim() || $link.attr('title') || '';
    const name = cleanTitle(rawName);
    if (!name) return;

    let cover =
      $box.find('.box-image img').attr('data-src') ||
      $box.find('.box-image img').attr('src') ||
      $box.find('img').first().attr('src') ||
      undefined;
    if (cover && !isUrlAbsolute(cover)) {
      cover = SITE + cover;
    }

    novels.push({ title: name, path, cover });
  });

  return novels;
}

function extractAuthor($: ReturnType<typeof loadCheerio>): string {
  const cosplayerLink = $('blockquote a[href*="/category/"]')
    .first()
    .text()
    .trim();
  if (cosplayerLink) return cosplayerLink;

  const block = $('blockquote').first().text();
  const match = block.match(/Cosplayer:\s*([^\n\r]+)/i);
  return match?.[1]?.trim() || '';
}

function extractDownloadSummary($: ReturnType<typeof loadCheerio>): string {
  const urls: {
    buttonText: string;
    url: string;
  }[] = [];
  const $content = $('.entry-content').first();

  $content.find('a.button, a[class*="button"]').each((_, el) => {
    const $a = $(el);
    const text = $a.find('span').first().text().trim() || $a.text().trim();
    if (!/download/i.test(text)) return;
    const href = ($a.attr('href') || '').trim();
    if (href && href !== '#') {
      urls.push({
        buttonText: text,
        url: href,
      });
    }
  });

  if (!urls.length) return '';
  return `## Download link:\n${urls.map(u => `- [${u.buttonText}](${u.url})`).join('\n')}`;
}

function collectPhotoUrls($: ReturnType<typeof loadCheerio>): string[] {
  const urls: string[] = [];
  const seen = new Set<string>();
  const $content = $('.entry-content').first();

  $content.find('figure a[href]').each((_, el) => {
    const href = $(el).attr('href')?.trim();
    if (!href || !/\.(webp|jpe?g|png|gif)(\?|$)/i.test(href)) return;
    const full = isUrlAbsolute(href) ? href : SITE + href;
    if (seen.has(full)) return;
    seen.add(full);
    urls.push(full);
  });

  return urls;
}

function collectVideoEmbeds($: ReturnType<typeof loadCheerio>): string[] {
  const embeds: string[] = [];
  const seen = new Set<string>();
  const $content = $('.entry-content').first();

  $content.find('iframe[src]').each((_, el) => {
    const src = $(el).attr('src')?.trim();
    if (!src || /googletagmanager/i.test(src)) return;
    if (seen.has(src)) return;
    seen.add(src);
    embeds.push(src);
  });

  return embeds;
}

class CosplayTele {
  constructor(private readonly ctx: Context) {}

  private async fetchPage(url: string): Promise<string> {
    const response = await this.ctx.fetch(
      url.startsWith('http') ? url : `${SITE}${url}`,
    );
    return response.ok ? response.text() : '';
  }

  async browse(pageNo: number, filters: Values, term: string) {
    const level = String(filters.levelCosplay || '');
    const top = String(filters.topCosplay || '');
    const url =
      buildListUrl(pageNo, level, top) +
      (term ? '?s=' + encodeURIComponent(term) : '');
    const html = await this.fetchPage(url);
    const $ = loadCheerio(html);
    return parseNovelCards($);
  }

  async details(novelPath: string): Promise<Details> {
    const path = novelPath.split('#')[0];
    const html = await this.fetchPage(path);
    const $ = loadCheerio(html);

    const rawTitle =
      $('h1.entry-title').first().text().trim() ||
      $('meta[property="og:title"]').attr('content') ||
      'Untitled';
    const name = cleanTitle(rawTitle);

    const author = extractAuthor($);
    const genres: string[] = [];
    $('.entry-category a, h6.entry-category a').each((_, el) => {
      const g = $(el).text().trim();
      if (g) genres.push(g);
    });

    let cover =
      $('meta[property="og:image"]').attr('content') ||
      $('.entry-content figure img').first().attr('src') ||
      undefined;
    if (cover && !isUrlAbsolute(cover)) cover = SITE + cover;

    const summary = extractDownloadSummary($);
    const embeds = collectVideoEmbeds($);

    const chapters: Chapter[] = [
      {
        title: 'Photos',
        path: `${path}${PHOTOS_SUFFIX}`,
        number: 1,
      },
    ];

    if (embeds.length > 0) {
      chapters.push({
        title: 'Video',
        path: `${path}${VIDEO_SUFFIX}`,
        number: 2,
      });
    }

    return {
      layout: ChapterLayout.Flat,
      path,
      title: name,
      authors: author ? [author] : [],
      artists: author ? [author] : [],
      cover,
      genres,
      status: WorkStatus.Completed,
      summary,
      chapters,
    };
  }

  async chapter(chapterPath: string): Promise<ChapterResult> {
    if (chapterPath.endsWith(PHOTOS_SUFFIX)) {
      const novelPath = chapterPath.slice(0, -PHOTOS_SUFFIX.length);
      const html = await this.fetchPage(novelPath);
      const $ = loadCheerio(html);
      const photos = collectPhotoUrls($);
      if (!photos.length) {
        return {
          html: '<p>No photos found in this post.</p>',
          state: ChapterState.Checkpoint,
          contentType: ContentType.Image,
          noCache: true,
          noPrefetch: true,
          message: 'No photos found in this post.',
        };
      }
      const imgs = photos
        .map(
          url =>
            `<figure style="margin:0 0 1rem;"><img src="${encodeHtmlEntities(url)}" alt="" style="max-width:100%;height:auto;display:block;margin:0 auto;" loading="lazy"/></figure>`,
        )
        .join('\n');
      return {
        html: `<div class="cosplaytele-photos">${imgs}</div>`,
        state: ChapterState.Ready,
        contentType: ContentType.Image,
      };
    }

    if (chapterPath.endsWith(VIDEO_SUFFIX)) {
      const novelPath = chapterPath.slice(0, -VIDEO_SUFFIX.length);
      const html = await this.fetchPage(novelPath);
      const $ = loadCheerio(html);
      const embeds = collectVideoEmbeds($);
      if (!embeds.length) {
        return {
          html: '<p>No embedded video on this post.</p>',
          state: ChapterState.Checkpoint,
          contentType: ContentType.Video,
          noCache: true,
          noPrefetch: true,
          message: 'No embedded video on this post.',
        };
      }

      const embedJson = encodeHtmlEntities(JSON.stringify(embeds));
      return {
        html: [
          '<meta name="nekori-video-mode" content="lazy">',
          `<div id="cosplaytele-player" data-embeds="${embedJson}" style="display:none"></div>`,
        ].join('\n'),
        state: ChapterState.Ready,
        contentType: ContentType.Video,
        noCache: true,
        noPrefetch: true,
      };
    }

    throw new Error('Invalid chapter path: ' + chapterPath);
  }

  resolveUrl(path: string): string {
    const clean = path.split('#')[0];
    if (isUrlAbsolute(clean)) return clean;
    return `${SITE}${clean.startsWith('/') ? clean : `/${clean}`}`;
  }
}

async function listing(
  ctx: Context,
  page: number,
  filters: Values,
  query = '',
) {
  const items = await new CosplayTele(ctx).browse(page, filters, query.trim());
  return { items, hasNextPage: items.length > 0 };
}
export default definePlugin(
  {
    apiVersion: 3,
    id: 'cosplaytele',
    name: 'CosplayTele',
    version: '1.2.1',
    baseUrl: SITE,
    assets: {
      icon: 'icon.png',
      customJS: 'custom.js',
      customCSS: 'custom.css',
    },
    defaultContentType: ContentType.Mixed,
    contentWarning: ContentWarning.Nsfw,
    imageRequestInit: {
      headers: {
        Referer: `${SITE}/`,
      },
    },
    renderHomepage: () => [{ type: HomepageType.Popular }],
    getFilters() {
      return [
        {
          key: 'levelCosplay',
          label: 'Level Cosplay',
          type: InputType.Picker,
          defaultValue: '',
          options: levelCosplayOptions,
        },
        {
          key: 'topCosplay',
          label: 'Top Cosplay',
          type: InputType.Picker,
          defaultValue: '',
          options: topCosplayOptions,
        },
      ];
    },
    search: ({ ctx, page, filters, query }) =>
      listing(ctx, page, filters, query),
    details: ({ ctx, path }) => new CosplayTele(ctx).details(path),

    chapter: ({ ctx, path }) => new CosplayTele(ctx).chapter(path),
    resolveUrl: ({ ctx, path }) => new CosplayTele(ctx).resolveUrl(path),
  },
  events => {
    events.handle(NekoriEvents.HomepageAction, ({ ctx, page, filters }) =>
      listing(ctx, page, filters),
    );
  },
);
