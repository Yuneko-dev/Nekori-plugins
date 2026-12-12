import {
  type Chapter,
  ChapterLayout,
  ChapterState,
  ContentType,
  type Context,
  definePlugin,
  HomepageType,
  InputType,
  NekoriEvents,
  type Work,
  WorkStatus,
} from '@nekori/api/plugin';
import { Buffer } from '@nekori/utils';
import { load as loadCheerio } from 'cheerio';
function convertDate(value: string) {
  const match = value.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!match) return;
  const [, day, month, year] = match;
  return new Date(
    Date.UTC(Number(year), Number(month) - 1, Number(day)),
  ).toISOString();
}
async function list(
  ctx: Context,
  pageNo: number,
  latest: boolean,
  genre = '',
  sort = 'views',
) {
  const novels: Work[] = [];
  if (!genre && pageNo > 1) return { items: [], hasNextPage: false };
  if (genre) {
    const url = `${SITE}/the-loai/${genre}/?krp=${pageNo}&sort=${sort}`;
    let text = await (await ctx.fetch(url)).text();
    text = text.replace(
      /<script\b([^>]*?)\bsrc=["']data:text\/javascript;base64,([^"']+)["']([^>]*)><\/script>/gi,
      (_, before, base64, after) => {
        const js = Buffer.from(base64, 'base64').toString('utf8');
        return `<script${before}${after}>${js}</script>`;
      },
    );
    // Opt
    const ajaxUrl = text.match(/const\s+AJAX_URL\s*=\s*["']([^"']+)["']/)?.[1];
    const nonce = text.match(/const\s+NONCE\s*=\s*["']([^"']+)["']/)?.[1];
    const loaiId = text.match(/const\s+LOAI_ID\s*=\s*(\d+)/)?.[1];
    if (!ajaxUrl || !nonce || !loaiId) {
      throw new Error(
        'Regex không khớp. Hãy kiểm tra lại trang web hoặc cập nhật plugin.',
      );
    }
    const body = new URLSearchParams({
      action: 'kr_load_terms',
      nonce: nonce!,
      sort: sort,
      page: `${pageNo}`,
      loai_id: loaiId!,
    });
    const response = await ctx.fetch(ajaxUrl!, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: body.toString(),
    });
    const jsonResponse = await response.json();
    let $: ReturnType<typeof loadCheerio>;
    if (response.ok && jsonResponse.success && jsonResponse.data?.html) {
      $ = loadCheerio(jsonResponse.data.html);
    } else {
      $ = loadCheerio(text);
    }

    $('.kr-card').each((i, el) => {
      const card = $(el);
      const cover = card.find('.kr-card__cover img').attr('data-src');
      const name = card.find('.kr-card__title a').text().trim();
      const url = card.find('.kr-card__title a').attr('href')!;
      if (url) {
        const path = new URL(url).pathname;
        novels.push({
          title: name,
          cover,
          path,
        });
      }
    });
  } else if (latest) {
    const data = await ctx.fetch(
      `${SITE}/wp-content/uploads/truyen_moi_cap_nhat.json?v=${Date.now()}`,
    );
    const json = (await data.json()) as {
      name: string;
      link: string;
      image: string;
      latest_ts: number;
    }[];
    json
      .sort((a, b) => b.latest_ts - a.latest_ts)
      .forEach(item => {
        const url = new URL(item.link);
        novels.push({
          title: item.name,
          cover: item.image,
          path: url.pathname,
        });
      });
  } else {
    const data = await ctx.fetch(
      `${SITE}/wp-content/uploads/bxh_truyen.json?v=${Date.now()}`,
    );
    const json = (await data.json()) as {
      title: string;
      link: string;
      real_cover: string;
      views_all: number;
    }[];
    json
      .sort((a, b) => b.views_all - a.views_all)
      .forEach(item => {
        const url = new URL(item.link);
        novels.push({
          title: item.title,
          cover: item.real_cover,
          path: url.pathname,
        });
      });
  }
  return { items: novels, hasNextPage: Boolean(genre && novels.length) };
}
const SITE = 'https://lnkuro.top';

export default definePlugin(
  {
    apiVersion: 3,
    id: 'lnkuro',
    name: 'LNKuro',
    baseUrl: SITE,
    version: '1.2.0',
    assets: { icon: 'icon.png' },

    renderHomepage: () => [
      { type: HomepageType.Popular },
      { type: HomepageType.Latest },
    ],

    getFilters: () => [
      {
        key: 'genre',
        label: 'Thể loại',
        type: InputType.Picker,
        defaultValue: '',
        options: [
          { label: 'None', value: '' },
          { label: 'Action', value: 'action' },
          { label: 'Adventure', value: 'adventure' },
          { label: 'Comedy', value: 'comedy' },
          { label: 'Đô Thị Dị Biến', value: 'do-thi' },
          { label: 'Drama', value: 'drama' },
          { label: 'Echi', value: 'echi' },
          { label: 'Fantasy', value: 'fantasy' },
          { label: 'Gender Bender', value: 'gender-bender' },
          { label: 'Harem', value: 'harem' },
          { label: 'Historical', value: 'historical' },
          { label: 'Horror', value: 'horror' },
          { label: 'Huyền huyễn', value: 'huyen-huyen' },
          { label: 'Kiếm Hiệp', value: 'wuxia' },
          { label: 'Mature', value: 'mature' },
          { label: 'Mystery', value: 'mystery' },
          { label: 'Psychological', value: 'psychological' },
          { label: 'Romance', value: 'romance' },
          { label: 'School Life', value: 'truyen-han-quoc-hoc-duong' },
          { label: 'Sci-fi', value: 'sci-fi' },
          { label: 'Seinen', value: 'seinen' },
          { label: 'Shounen', value: 'shounen' },
          { label: 'Slice of Life', value: 'slice-of-life' },
          { label: 'Sport', value: 'sport' },
          { label: 'Supernatural', value: 'supernatural' },
          { label: 'Thriller', value: 'thriller' },
          { label: 'Tragedy', value: 'tragedy' },
          { label: 'Truyện Trung', value: 'truyen-trung' },
          { label: 'Võ Hiệp', value: 'vo-hiep' },
          { label: 'Võ thuật', value: 'vo-thuat' },
          { label: 'Web Novel', value: 'web-novel' },
          { label: 'Xianxia', value: 'xianxia' },
          { label: 'Yandere', value: 'yandere' },
          { label: 'Yuri', value: 'yuri' },
        ],
      },
      {
        key: 'sort',
        label: 'Sắp xếp',
        type: InputType.Picker,
        defaultValue: 'views',
        options: [
          { label: 'Xem nhiều', value: 'views' },
          { label: 'Mới cập nhật', value: 'updated' },
        ],
      },
    ],
    async search({ ctx, query: searchTerm, page: pageNo, filters }) {
      if (!searchTerm.trim())
        return list(
          ctx,
          pageNo,
          filters.sort === 'updated',
          String(filters.genre || ''),
          String(filters.sort || 'views'),
        );
      const novels: Work[] = [];
      const text = await (await ctx.fetch(`${SITE}/truyen-han-quoc/`)).text();
      const $ = loadCheerio(text);
      const nonceValue = $('input[name="kr_nonce"]').val();

      const urlencoded = new URLSearchParams();
      urlencoded.append('q', searchTerm);
      urlencoded.append('action', 'kr_search_truyen');
      urlencoded.append('kr_nonce', nonceValue as string);
      urlencoded.append('page', pageNo.toString());
      urlencoded.append('per_page', '12');

      const data = await ctx.fetch(
        'https://lnkuro.top/wp-admin/admin-ajax.php',
        {
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'origin': 'https://lnkuro.top',
            'referer': 'https://lnkuro.top/truyen-han-quoc/',
          },
          body: urlencoded.toString(),
          redirect: 'follow',
          method: 'POST',
        },
      );
      const json = (await data.json()) as {
        success: boolean;
        items?: { title: string; link: string; cover: string }[];
        total_pages?: number;
        has_next?: boolean;
      };
      if (!json.success || !json.items)
        return { items: [], hasNextPage: false };
      json.items.forEach(item => {
        const url = new URL(item.link);
        novels.push({
          title: item.title,
          path: url.pathname,
          cover: item.cover,
        });
      });
      return {
        items: novels,
        hasNextPage: json.has_next ?? pageNo < (json.total_pages ?? 1),
      };
    },
    async details({ ctx, path: novelPath }) {
      const text = await (await ctx.fetch(`${SITE}${novelPath}`)).text();
      if (!text) {
        throw new Error('Không thể tải truyện');
      }
      const $ = loadCheerio(text);

      const name = $('title').text();

      const authorLine = $('p:contains("Tác giả")').text();
      const author = authorLine.replace('Tác giả:', '').trim();

      const cover = $('.cover_kuro img').attr('data-src') || undefined;
      const genres = $('.genres_kuro a')
        .map((i, el) => $(el).text().trim())
        .get()
        .filter(Boolean);
      const statusLine = $('p:contains("Tình trạng")').text().toLowerCase();
      const summaryLine = $('.summary_kuro div').first().text().trim();
      const summary = summaryLine.replace('Tóm tắt', '').trim();

      const chapters: Chapter[] = [];

      const webnovelSection = $('.section_kuro');

      $('.kuro-edit-badge').each((i, el) => {
        $(el).remove();
      });

      webnovelSection.each((i, el) => {
        const w = loadCheerio(el);
        const volumeName = w('.section-title_kuro').text().trim();
        w('.novel_kuro ul.chapter-list_kuro li').each((i, el) => {
          const li = $(el);
          const aTag = li.find('a');

          const chapterName = aTag
            .text()
            .trim()
            .replace(/[\n\s]+/g, ' ');
          const chapterUrl = aTag.attr('href')!;
          const releaseTime =
            li.find('span.date').text().trim() || li.find('span').text().trim(); // DD/MM/YYYY

          const isVip = li.find('.fa-solid.fa-crown').length > 0;

          const chapterPath = new URL(chapterUrl).pathname;

          chapters.push({
            title: isVip ? `👑 ${chapterName}` : chapterName,
            path: chapterPath,
            releasedAt: convertDate(releaseTime),
            page: volumeName || undefined,
          });
        });
      });
      if (chapters.length === 0) {
        throw new Error(
          'Không tìm thấy chương nào hoặc truyện yêu cầu đăng nhập',
        );
      }
      return {
        path: novelPath,
        title: name,
        authors: author ? [author] : [],
        cover,
        genres,
        summary,
        status: statusLine.includes('ongoing')
          ? WorkStatus.Ongoing
          : WorkStatus.Completed,
        layout: chapters.some(ch => ch.page)
          ? ChapterLayout.Volume
          : ChapterLayout.Flat,
        chapters,
      };
    },
    async chapter({ ctx, path: chapterPath }) {
      const response = await (await ctx.fetch(`${SITE}${chapterPath}`)).text();
      if (!response) throw new Error(`API error: ${SITE}${chapterPath}`);
      const $ = loadCheerio(response);
      const chapterElementRaw = $('.kuro-chapter-content');

      let isP = false;
      chapterElementRaw.children().each((i, el) => {
        if (isP) return;
        const $el = $(el);
        if ($el.is('p')) {
          isP = true;
          return;
        } else {
          $el.remove();
        }
      });

      // remove ads
      chapterElementRaw.find('#vip-inline-gold-hyper').parent().remove();
      $('.post-views').each((i, el) => {
        $(el).remove();
      });
      $('.blog-share').each((i, el) => {
        $(el).remove();
      });
      chapterElementRaw
        .children('div')
        .filter(function () {
          const textContent = $(this).text().toLowerCase();
          const ads = ['discord kuro', 'lnkuro.top', 'xem minh họa'];
          const isAdBlock = ads.some(ad => textContent.includes(ad));
          return isAdBlock;
        })
        .remove();
      const chapterContent = chapterElementRaw.html()!.trim()!;
      if (chapterContent.length <= '<p></p>'.length)
        throw new Error(
          'Chương không có nội dung, yêu cầu VIP / đăng nhập hoặc plugin bị lỗi.',
        );
      return {
        state: ChapterState.Ready,
        contentType: ContentType.Novel,
        html: chapterContent,
      };
    },
  },
  events => {
    events.handle(NekoriEvents.HomepageAction, ({ ctx, page, action }) =>
      list(ctx, page, action.type === HomepageType.Latest),
    );
  },
);
