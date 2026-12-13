import {
  type Chapter,
  ChapterLayout,
  ChapterState,
  ContentType,
  type Context,
  definePlugin,
  HomepageType,
  NekoriEvents,
  type Values,
  type Work,
  WorkStatus,
} from '@nekori/api/plugin';
import { type Cheerio, type CheerioAPI, load } from 'cheerio';

import filters from './filters';
import { ChapterBlock, NovelReaderConfig } from './interface';
import { decryptImage, openChapter } from './NovelDecryptor';

const SITE = 'https://moetruyen.net';

function pathOf(value: string): string {
  try {
    return new URL(value, SITE).pathname + (new URL(value, SITE).search || '');
  } catch {
    return value;
  }
}

function statusOf(value: string): WorkStatus {
  const status = value.toLowerCase();
  if (status.includes('hoàn thành')) return WorkStatus.Completed;
  if (status.includes('tạm dừng') || status.includes('tạm ngưng')) {
    return WorkStatus.OnHiatus;
  }
  if (status.includes('còn tiếp') || status.includes('đang')) {
    return WorkStatus.Ongoing;
  }
  return WorkStatus.Unknown;
}

const escapeHtml = (value: unknown) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

function renderRuns(block: ChapterBlock, annotations: Map<string, string>) {
  const runs =
    Array.isArray(block.runs) && block.runs.length
      ? block.runs
      : [{ text: block.text ?? '' }];

  return runs
    .map(rawRun => {
      const run = rawRun && typeof rawRun === 'object' ? rawRun : {};
      if (run.annotationId) {
        const note = annotations.get(String(run.annotationId));
        return note ? `<sup title="${escapeHtml(note)}">(*)</sup>` : '';
      }

      let text = escapeHtml(run.text)
        .replace(/\r\n?/g, '\n')
        .replace(/\n/g, '<br>');
      if (run.bold) text = `<strong>${text}</strong>`;
      if (run.italic) text = `<em>${text}</em>`;
      if (run.underline) text = `<u>${text}</u>`;
      if (run.strikethrough) text = `<s>${text}</s>`;
      return text;
    })
    .join('');
}

function releaseDateOf(item: Cheerio<any>): string | undefined {
  const time = item.find('.chapter-time, time').first();
  const datetime = time.attr('datetime');
  if (datetime) {
    const date = new Date(datetime);
    if (!Number.isNaN(date.getTime())) return date.toISOString();
  }
  const title = time
    .attr('title')
    ?.match(/(\d{1,2}:\d{2}:\d{2})\s+(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (title) {
    const [, clock, day, month, year] = title;
    const date = new Date(
      `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}T${clock}`,
    );
    if (!Number.isNaN(date.getTime())) return date.toISOString();
  }
  return undefined;
}

function parseItems($: CheerioAPI): Work[] {
  const items: Work[] = [];
  $('article.manga-card a[href^="/novel/"]').each((_, element) => {
    const link = $(element);
    const path = link.attr('href');
    const name =
      link.find('h3[title]').attr('title')?.trim() ||
      link
        .text()
        .replace(/Bìa|Thông tin truyện chữ|Còn tiếp|Tạm dừng/gi, '')
        .trim();
    const cover =
      link.find('img').first().attr('src') ||
      link.find('img').first().attr('data-src');
    if (path && name && !items.some(item => item.path === path)) {
      items.push({ title: name, path, cover });
    }
  });
  return items;
}

function parseChapters($: CheerioAPI): Chapter[] {
  const chapters: Chapter[] = [];
  const parseChapterList = (list: Cheerio<any>, volume?: string) => {
    list.find('li').each((__, element) => {
      const item = $(element);
      const link = item.find('a.chapter-link').first();
      const path = link.attr('href');
      const number = Number(link.attr('data-chapter-number'));
      const title = item.find('.chapter-title').text().trim();
      const chapterLabel = item.find('.chapter-num').text().trim();
      const baseName =
        title && chapterLabel
          ? `${chapterLabel} - ${title}`
          : title || chapterLabel;
      const requiresComment = item.find('.chapter-lock-icon').length > 0;
      const name = requiresComment ? `🔒 ${baseName}` : baseName;
      if (path && name && !chapters.some(chapter => chapter.path === path)) {
        chapters.push({
          title: name,
          path: pathOf(path),
          releasedAt: releaseDateOf(item),
          page: volume || undefined,
          number: Number.isFinite(number) ? number : undefined,
        });
      }
    });
  };

  const volumes = $('.novel-volume');
  if (volumes.length) {
    volumes.each((_, volumeElement) => {
      const volume = $(volumeElement)
        .find('.novel-volume__name')
        .first()
        .text()
        .replace(/\s+/g, ' ')
        .trim();
      parseChapterList($(volumeElement).find('.chapter-list'), volume);
    });
  } else {
    parseChapterList($('.novel-loose-chapters .chapter-list').first());
  }
  return chapters;
}

async function list(
  ctx: Context,
  page: number,
  query = '',
  values: Values = {},
) {
  if (query && page > 1) return { items: [], hasNextPage: false };
  const params = new URLSearchParams();
  if (query) params.set('q', query);
  else params.set('page', String(page));
  if (values.sort) params.set('sort', String(values.sort));
  if (values.status) params.set('status', String(values.status));
  if (Array.isArray(values.genre) && values.genre.length)
    params.set('include', values.genre.join(','));
  const items = parseItems(
    load(await (await ctx.fetch(SITE + '/novel?' + params)).text()),
  );
  return { items, hasNextPage: !query && items.length > 0 };
}

export default definePlugin(
  {
    apiVersion: 3,
    id: 'moetruyen.novel',
    name: 'Moetruyen Novel',
    baseUrl: SITE,
    version: '1.1.0',
    assets: { icon: 'icon.png' },

    renderHomepage: () => [
      { type: HomepageType.Popular },
      { type: HomepageType.Latest },
    ],

    getFilters: () => filters,
    search: ({ ctx, page, query, filters }) => list(ctx, page, query, filters),
    async details({ ctx, path: novelPath }) {
      const html = await (await ctx.fetch(`${SITE}${novelPath}`)).text();
      const $ = load(html);
      const title = $('.manga-detail-title').first().text().trim();
      const authors = $('.manga-detail-meta-line')
        .filter((_, el) => $(el).text().includes('Tác giả'))
        .find('a')
        .map((_, el) => $(el).text().trim())
        .get()
        .filter(Boolean);
      const statusText = $('.manga-detail-meta-line')
        .filter((_, el) => $(el).text().includes('Trạng thái'))
        .text();
      const pages = $('a[href*="chapterPage="]')
        .map((_, el) =>
          Number(
            $(el)
              .attr('href')
              ?.match(/chapterPage=(\d+)/)?.[1],
          ),
        )
        .get()
        .filter(Number.isFinite);
      const chapters = parseChapters($);
      const totalPages = Math.max(1, ...pages);
      for (let page = 2; page <= totalPages; page++) {
        const url = new URL(novelPath, SITE);
        url.searchParams.set('chapterPage', String(page));
        const pageHtml = await (await ctx.fetch(url.toString())).text();
        chapters.push(...parseChapters(load(pageHtml)));
      }
      const siteDescription = $('[data-description-content]').text().trim();
      const alternateTitleValue = $('.manga-detail-meta-line')
        .filter((_, element) =>
          $(element)
            .find('.manga-detail-meta-label')
            .text()
            .trim()
            .startsWith('Tên khác'),
        )
        .find('.manga-detail-meta-value')
        .first()
        .text()
        .trim();
      return {
        path: novelPath,
        title,
        authors,
        alternativeNames: alternateTitleValue ? [alternateTitleValue] : [],
        layout: chapters.some(ch => ch.page)
          ? ChapterLayout.Volume
          : ChapterLayout.Flat,
        cover: $('meta[property="og:image"]').attr('content'),
        genres: $('.manga-detail-tags a')
          .map((_, el) => $(el).text().trim())
          .get()
          .filter(Boolean),
        summary: siteDescription,
        status: statusOf(statusText || $('body').text()),
        chapters: chapters.reverse(),
      };
    },
    async chapter({ ctx, path: chapterPath }) {
      const chapterHtml = await (
        await ctx.fetch(`${SITE}${chapterPath}`)
      ).text();
      const $ = load(chapterHtml);
      const configNode = $('#novel-reader-config');
      if (!configNode.length) {
        const lock = $('.novel-reader__lock').first();
        if (lock.length) {
          const title = lock.find('h2').first().text().trim();
          const description = lock
            .find('.novel-reader__lock-description')
            .first()
            .text()
            .trim();
          if (title && description) {
            return {
              state: ChapterState.Checkpoint,
              message: title + ' ' + description,
              contentType: ContentType.Novel,
              noCache: true,
              noPrefetch: true,
              html: `<h2>${title}</h2>\n<p>${description}</p>`,
            };
          }
        }
        throw new Error('Không tìm thấy nội dung chương.');
      }
      const config = JSON.parse(configNode.text().trim()) as NovelReaderConfig;
      const document = await openChapter(SITE, config, ctx.fetch);
      if (document.version !== 1 || !Array.isArray(document.blocks)) {
        throw new Error('Document chương không hợp lệ.');
      }
      const annotations = new Map(
        (Array.isArray(document.annotations) ? document.annotations : [])
          .map(
            annotation =>
              [String(annotation.id), String(annotation.text)] as [
                string,
                string,
              ],
          )
          .filter(([id, text]) => id && text),
      );
      const assets = new Map(
        config.assets.map(asset => [Number(asset.id), asset]),
      );
      const html: (string | Promise<string>)[] = [];

      let orderedListNumber = 0;

      for (const rawBlock of document.blocks) {
        if (!rawBlock || typeof rawBlock !== 'object') {
          throw new Error('Block chương không hợp lệ.');
        }

        const block = rawBlock;

        switch (block.type) {
          case 'paragraph':
            orderedListNumber = 0;
            html.push(`<p>${renderRuns(block, annotations)}</p>`);
            break;

          case 'heading': {
            orderedListNumber = 0;
            const level = Number(block.level) === 3 ? 3 : 2;
            html.push(
              `<h${level}>${renderRuns(block, annotations)}</h${level}>`,
            );
            break;
          }

          case 'quote':
            orderedListNumber = 0;
            html.push(
              `<blockquote>${renderRuns(block, annotations)}</blockquote>`,
            );
            break;

          case 'list_item': {
            const ordered = block.listStyle === 'ordered';
            orderedListNumber = ordered ? orderedListNumber + 1 : 0;
            const prefix = ordered ? `${orderedListNumber}. ` : '• ';
            html.push(
              `<p>${escapeHtml(prefix)}${renderRuns(block, annotations)}</p>`,
            );
            break;
          }

          case 'scene_break':
            orderedListNumber = 0;
            html.push(
              '<p class="scene-break" style="text-align: center">* * *</p>',
            );
            break;

          case 'image': {
            orderedListNumber = 0;
            const asset = assets.get(Number(block.assetId));
            if (!asset) {
              throw new Error('Không tìm thấy ảnh của chương.');
            }
            html.push(
              decryptImage(SITE, config, asset, ctx.fetch).then(
                image =>
                  `<img src="data:image/webp;base64,${image}" alt="Minh họa trong chương" />`,
              ),
            );

            break;
          }

          default:
            throw new Error('Loại block chương không được hỗ trợ.');
        }
      }

      return {
        state: ChapterState.Ready,
        contentType: ContentType.Novel,
        html: (await Promise.all(html)).join('\n'),
      };
    },
  },
  events => {
    events.handle(NekoriEvents.HomepageAction, ({ ctx, page, action }) =>
      list(ctx, page, '', {
        sort:
          action.type === HomepageType.Latest ? 'updated_desc' : 'views_desc',
      }),
    );
  },
);
