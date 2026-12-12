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
import { type CheerioAPI, load } from 'cheerio';

async function document(ctx: Context, url: URL) {
  const response = await ctx.fetch(url.href);
  if (!response.ok) throw new Error('AkayTruyen HTTP ' + response.status);
  return load(await response.text());
}

async function list(ctx: Context, page: number, query?: string) {
  const items: Work[] = [];
  if (page > 1) return { items, hasNextPage: false };
  const search = query !== undefined;
  const url = new URL(search ? '/tim-kiem' : '/', ctx.baseUrl);
  if (search) url.searchParams.set('key_word', query);
  const $ = await document(ctx, url);
  $(search ? '.story-item-list' : '.story-item').each((_, el) => {
    const entry = $(el);
    const title = entry
      .find(search ? '.story-name' : 'h3')
      .text()
      .trim();
    const path = entry.find(search ? '.story-name' : 'a').attr('href');
    const cover = entry
      .find(search ? '.story-item-list__image img' : 'img')
      .attr('src');
    if (title && path) items.push({ title, path, cover });
  });
  return { items, hasNextPage: false };
}

function workPage(ctx: Context, path: string, page?: number) {
  const url = new URL(path, ctx.baseUrl);
  url.searchParams.set('old_first', '1');
  if (page) url.searchParams.set('page', String(page));
  return document(ctx, url);
}

function getChapters($: CheerioAPI) {
  const chapters: Chapter[] = [];
  $('.chapter-card-mobile').each((_, el) => {
    const path = $(el).find('a').attr('href');
    const title = $(el).find('.chapter-title').text().trim();
    const number = Number($(el).attr('data-chapter'));
    if (path && title)
      chapters.push({
        path,
        title,
        number: Number.isFinite(number) ? number : undefined,
      });
  });
  return chapters;
}

export default definePlugin(
  {
    apiVersion: 3,
    id: 'akaytruyen.com',
    name: 'AkayTruyen',
    version: '1.1.0',
    assets: { icon: 'favicon.png' },
    baseUrl: 'https://akaytruyen.com',
    renderHomepage: () => [{ type: HomepageType.Popular }],
    search: ({ ctx, page, query }) => list(ctx, page, query),
    async details({ ctx, path }) {
      const $ = await workPage(ctx, path);
      const author = $('.story-detail__bottom--info p')
        .first()
        .find('a')
        .text()
        .trim();

      const genres: string[] = [];
      $('.story-detail__bottom--info .d-flex.align-items-center.mb-1.flex-wrap')
        .first()
        .find('a')
        .each((_, el) => {
          const genre = $(el).text().replace(/,/g, '').trim();
          if (genre) {
            genres.push(genre);
          }
        });

      const statusText = $('.story-detail__bottom--info p')
        .last()
        .find('span')
        .text()
        .trim();
      const status =
        statusText.toLowerCase() === 'full'
          ? WorkStatus.Completed
          : WorkStatus.Ongoing;

      const name = $('h3.story-name').text() || '';
      const cover = $('meta[property="og:image"]').attr('content') || '';
      const summary = $('.story-detail__top--desc.px-3').text() || '';

      let totalPages = 1;
      $('.pagination-btn.story-ajax-paginate:not(.pagination-arrow)').each(
        (_, el) => {
          const page = Number($(el).text().trim());
          if (Number.isSafeInteger(page) && page > totalPages) {
            totalPages = page;
          }
        },
      );

      return {
        path,
        title: name.trim(),
        cover: cover || undefined,
        authors: author ? [author] : [],
        genres,
        status,
        summary: summary.trim(),
        layout: ChapterLayout.Paged,
        totalPages,
        chapters: getChapters($),
      };
    },
    async getChapterPage({ ctx, path, page }) {
      return { chapters: getChapters(await workPage(ctx, path, page)) };
    },
    async chapter({ ctx, path }) {
      const $ = await document(ctx, new URL(path, ctx.baseUrl));
      const html = $('#chapter-content').html()?.trim();
      if (!html) throw new Error('AkayTruyen: empty chapter');
      return { state: ChapterState.Ready, html };
    },
    resolveUrl: ({ ctx, path }) => new URL(path, ctx.baseUrl).href,
  },
  events => {
    events.handle(NekoriEvents.HomepageAction, ({ ctx, page }) =>
      list(ctx, page),
    );
  },
);
