import {
  type Chapter,
  ChapterLayout,
  ChapterState,
  ContentWarning,
  type Context,
  definePlugin,
  HomepageType,
  NekoriEvents,
  type Work,
  WorkStatus,
} from '@nekori/api/plugin';
import { load } from 'cheerio';

async function document(ctx: Context, path: string) {
  const response = await ctx.fetch(ctx.baseUrl + path);
  return load(response.ok ? await response.text() : '');
}

function status(value: string) {
  if (['完結', '完本', '已完結'].includes(value)) return WorkStatus.Completed;
  if (['連載', '连载', 'Đang cập nhật'].includes(value))
    return WorkStatus.Ongoing;
  if (['暫停', '暂停'].includes(value)) return WorkStatus.OnHiatus;
  return WorkStatus.Unknown;
}

export default definePlugin(
  {
    apiVersion: 3,
    id: 'twkan.com',
    name: 'Twkan',
    assets: { icon: 'icon.png' },
    baseUrl: 'https://twkan.com',
    version: '1.1.0',
    contentWarning: ContentWarning.Safe,
    renderHomepage: () => [
      { type: HomepageType.Popular },
      { type: HomepageType.Latest },
    ],
    async search({ ctx, page, query }) {
      const items: Work[] = [];
      const trimmed = query.trim();
      if (page > 1 || !trimmed) return { items, hasNextPage: false };
      const $ = await document(
        ctx,
        '/search?searchkey=' + encodeURIComponent(trimmed) + '&searchtype=all',
      );
      const seen = new Set<string>();
      $('a[href*="/book/"]').each((_, el) => {
        const url = new URL(el.attribs.href, ctx.baseUrl);
        const path = url.pathname;
        const title = $(el).text().trim();
        if (
          !title ||
          url.origin !== ctx.baseUrl ||
          !/^\/book\/\d+\.html$/.test(path) ||
          seen.has(path)
        )
          return;
        seen.add(path);
        items.push({ title, path });
      });
      return { items, hasNextPage: false };
    },
    async details({ ctx, path }) {
      const $ = await document(ctx, path);
      const meta = (field: string) =>
        $('meta[property="og:' + field + '"]')
          .attr('content')
          ?.trim();
      const title = meta('title') || $('h1').first().text().trim();
      if (!title && !$('body').children().length)
        throw new Error('Không thể tải trang sách twkan.com');
      const author = meta('novel:author');
      const category = meta('novel:category');
      const chapters: Chapter[] = [];
      $('.qustime li a[href]').each((_, el) => {
        const url = new URL(el.attribs.href, ctx.baseUrl);
        const title = $(el).find('span').text().trim() || $(el).text().trim();
        if (
          !title ||
          url.origin !== ctx.baseUrl ||
          !/\/txt\/\d+\/\d+$/.test(url.pathname)
        )
          return;
        const date = Date.parse($(el).find('small').text().trim());
        chapters.push({
          title,
          path: url.pathname,
          number: chapters.length + 1,
          releasedAt: Number.isFinite(date)
            ? new Date(date).toISOString()
            : undefined,
        });
      });
      return {
        path,
        title: title || 'Không có tiêu đề',
        cover: meta('image'),
        summary: meta('description'),
        authors: author ? [author] : [],
        genres: category ? [category] : [],
        status: status(meta('novel:status') || ''),
        chapters,
        layout: ChapterLayout.Flat,
      };
    },
    async chapter({ ctx, path }) {
      const $ = await document(ctx, path);
      const title = $('h1').first().text().trim();
      const body = $('#txtcontent0').first();
      body.find('.txtad, script, style, ins, iframe').remove();
      const html = body.html() || '';
      if (!html && !title)
        return {
          state: ChapterState.Checkpoint,
          message: 'Không có nội dung chương, cần xác thực qua WebView',
          html: '<div>Không tìm thấy nội dung chương. Có thể trang bị Cloudflare chặn. Vui lòng mở trong WebView để xác thực và tải lại.</div>',
          noCache: true,
          noPrefetch: true,
        };
      return {
        state: ChapterState.Ready,
        html:
          (title ? '<h1>' + $('<span>').text(title).html() + '</h1>\n' : '') +
          html,
      };
    },
  },
  events => {
    events.handle(
      NekoriEvents.HomepageAction,
      async ({ ctx, page, action }) => {
        const latest = action.type === HomepageType.Latest;
        const items: Work[] = [];
        if (latest && page > 1) return { items, hasNextPage: false };
        const $ = await document(
          ctx,
          latest ? '/last' : '/novels/newhot_0_0_' + page + '.html',
        );
        $(latest ? 'ul.recentupdate2 li' : 'ul#article_list_content li').each(
          (_, el) => {
            const link = $(el)
              .find(latest ? 'a[href*="/book/"]' : '.newnav h3 a')
              .first();
            const href = link.attr('href');
            const title = link.text().trim();
            if (!title || !href) return;
            const url = new URL(href, ctx.baseUrl);
            if (url.origin !== ctx.baseUrl) return;
            const image = $(el).find('.imgbox img');
            const cover = image.attr('data-src') || image.attr('src');
            items.push({
              title,
              path: url.pathname + url.search + url.hash,
              cover: cover ? new URL(cover, ctx.baseUrl).href : undefined,
            });
          },
        );
        const links = $('a[href*="/novels/newhot_0_0_"]').toArray();
        const hasNextPage =
          !latest &&
          items.length > 0 &&
          (!links.length ||
            links.some(
              el => Number(el.attribs.href.match(/_(\d+)\.html/)?.[1]) > page,
            ));
        return { items, hasNextPage };
      },
    );
  },
);
