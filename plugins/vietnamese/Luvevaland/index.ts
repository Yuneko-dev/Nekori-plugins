import {
  checkResponse,
  createPluginError,
  PluginError,
} from '@libs/pluginError';
import {
  type Chapter,
  ChapterLayout,
  ChapterState,
  type Context,
  definePlugin,
  HomepageType,
  isReleasedAt,
  NekoriEvents,
  type Work,
  WorkStatus,
} from '@nekori/api/plugin';
import { load } from 'cheerio';

async function document(ctx: Context, path: string) {
  const response = checkResponse(await ctx.fetch(ctx.baseUrl + path));
  return load(await response.text());
}

function releasedAt(text: string) {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  if (!match) return undefined;
  const [, day, month, year] = match;
  const stamp =
    [year, month.padStart(2, '0'), day.padStart(2, '0')].join('-') +
    'T00:00:00.000Z';
  return isReleasedAt(stamp) ? stamp : undefined;
}

export default definePlugin(
  {
    apiVersion: 3,
    id: 'luvevaland.co',
    name: 'Luvevaland',
    assets: { icon: 'icon.png' },
    baseUrl: 'https://luvevalandn1.co',
    version: '1.1.0',
    renderHomepage: () => [{ type: HomepageType.Popular }],
    async search({ ctx, page, query }) {
      const items: Work[] = [];
      if (page > 1) return { items, hasNextPage: false };
      const params = new URLSearchParams({ s: query, word_type: '2' });
      const $ = await document(ctx, '/tim-kiem?' + params);
      $('table.book__list')
        .first()
        .find('tbody tr')
        .each((_, row) => {
          const link = $(row).find('.book__list-name a');
          const href = link.attr('href');
          const title = link.clone().children().remove().end().text().trim();
          if (!href || !title) return;
          items.push({
            title,
            path: new URL(href, ctx.baseUrl).pathname,
            cover: $(row).find('.book__list-image img').attr('data-src'),
          });
        });
      return { items, hasNextPage: false };
    },
    async details({ ctx, path }) {
      const $ = await document(ctx, path);
      const field = (label: string) =>
        $('.book__detail-text')
          .filter((_, el) => $(el).text().trim().startsWith(label))
          .first()
          .text()
          .trim()
          .slice(label.length)
          .trim();
      const author = field('Tác giả:');
      const designer = field('Designer:');
      const state = field('Tình trạng:').toLowerCase();
      const chapters: Chapter[] = [];
      $('tbody.chapter-list-inner tr.sort-item').each((index, el) => {
        const row = $(el);
        const link = row.find('.list-chapter__name a');
        const href = link.attr('href');
        let title = link.text().replace(/\s+/g, ' ').trim();
        let chapterPath = href ? new URL(href, ctx.baseUrl).pathname : '/';
        const icon = row.find('.list-chapter__cost img').attr('alt');
        if (icon === 'Chương hp-mp') {
          title = '🔒 ' + title;
          chapterPath = '/login-lock#' + index + '&' + path;
        } else if (icon === 'Chương chờ') {
          title = '⏳ ' + title;
          chapterPath = '/time-lock#' + index + '&' + path;
        }
        if (chapterPath === '/' || !title) return;
        chapters.push({
          title,
          path: chapterPath,
          number: index + 1,
          releasedAt: releasedAt(row.find('.list-chapter__date').text().trim()),
        });
      });
      return {
        path,
        title: $('.book__detail-name').text().trim() || 'Untitled',
        authors: author ? [author] : [],
        artists: designer ? [designer] : [],
        genres: field('Tag:')
          .split(',')
          .map(value => value.trim())
          .filter(Boolean),
        status: state.includes('full')
          ? WorkStatus.Completed
          : state.includes('đang tiến hành')
            ? WorkStatus.Ongoing
            : WorkStatus.Unknown,
        cover: $('.book__detail-image').first().children().first().attr('src'),
        summary: $('.tab-comic-description')
          .html()
          ?.trim()
          .replace(/<br>/g, '\n'),
        chapters,
        layout: ChapterLayout.Flat,
      };
    },
    async chapter({ ctx, path }) {
      if (path.includes('/login-lock'))
        throw new Error(
          'This chapter is locked. Please log in to view its content.',
        );
      if (path.includes('/time-lock'))
        throw new Error(
          'This chapter is not yet available. Please check back later.',
        );
      const $ = await document(ctx, path);
      const html = $('#chapter-content').html();
      if (!html?.trim()) throw createPluginError(PluginError.EmptyContent);
      return { state: ChapterState.Ready, html };
    },
  },
  events => {
    events.handle(NekoriEvents.HomepageAction, async ({ ctx, page }) => {
      const $ = await document(
        ctx,
        '/danh-sach-chuong-moi-cap-nhat/novel?page=' + page,
      );
      const items: Work[] = [];
      $('.comic-box-container .row')
        .children()
        .each((_, el) => {
          const item = $(el);
          const title = item.find('.book__lg-title a').text().trim();
          const href = item.find('.book__lg-image a').attr('href');
          if (!title || !href) return;
          items.push({
            title,
            path: new URL(href, ctx.baseUrl).pathname,
            cover: item.find('.img-wrap img').attr('data-src'),
          });
        });
      const links = $('.pagination a[href]').toArray();
      const hasNextPage =
        items.length > 0 &&
        (!links.length ||
          links.some(
            el =>
              el.attribs.rel === 'next' ||
              Number(el.attribs.href.match(/[?&]page=(\d+)/)?.[1]) > page,
          ));
      return { items, hasNextPage };
    });
  },
);
