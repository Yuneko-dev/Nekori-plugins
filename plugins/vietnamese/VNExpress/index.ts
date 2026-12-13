import {
  ChapterLayout,
  ChapterState,
  ContentType,
  type Context,
  definePlugin,
  type Details,
  HomepageType,
  InputType,
  NekoriEvents,
  type Work,
  WorkStatus,
} from '@nekori/api/plugin';
// VNExpress - Vietnamese news via RSS (https://vnexpress.net/rss)
import { get, set } from '@nekori/cookie';
import { load as loadCheerio } from 'cheerio';
const SEARCH_SITE = 'https://timkiem.vnexpress.net';

const UserAgent =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36';
async function fixCookie(url: string) {
  const urlObj = new URL(url);
  // check device_env cookie
  const cookies = await get(urlObj.origin);
  if (!cookies.device_env || cookies.device_env.value !== '4') {
    await set(urlObj.origin, {
      name: 'device_env',
      value: '4',
      domain: `.${urlObj.host}`,
    });
  }
  // check device_env_real cookie
  if (!cookies.device_env_real || cookies.device_env_real.value !== '4') {
    await set(urlObj.origin, {
      name: 'device_env_real',
      value: '4',
      domain: `.${urlObj.host}`,
    });
  }
}

/**
 * VNExpress checks the User-Agent to serve RSS feeds.
 * An Android UA yields empty responses and sets the device_env and device_env_real cookies to 1.
 * Changing to a desktop UA and setting these cookies to 4 resolves the issue and returns the expected data.
 */
async function fetchTextWithUA(ctx: Context, url: string) {
  await fixCookie(url);
  return (
    await ctx.fetch(url, {
      headers: {
        'User-Agent': UserAgent,
      },
    })
  ).text();
}
/**
 * RSS chỉ trả ~30 bài mới nhất và không có phân trang,
 * nên danh sách chỉ được lấy ở trang 1.
 */
async function feed(
  ctx: Context,
  pageNo: number,
  category = 'rss/tin-moi-nhat.rss',
) {
  if (pageNo > 1) {
    return { items: [], hasNextPage: false };
  }
  const novels: Work[] = [];
  const cacheSet = new Set<string>();
  const response = await fetchTextWithUA(ctx, `${SITE}/${category}`);
  const $ = loadCheerio(response, { xmlMode: true });
  $('item').each((_, element) => {
    const item = $(element);
    const title = item.find('title').first().text().trim();
    const link = item.find('link').first().text().trim();
    if (!title || !link) {
      return;
    }
    if (cacheSet.has(link)) {
      return;
    }
    // Ảnh nằm trong <enclosure> hoặc thẻ <img> đầu tiên trong description CDATA
    let cover = item.find('enclosure').attr('url');
    if (!cover) {
      const descriptionHtml = item.find('description').first().text();
      cover = loadCheerio(descriptionHtml, { xmlMode: true })('img').attr(
        'src',
      );
    }
    novels.push({
      title: title,
      path: link.replace(SITE, ''),
      cover,
    });
    cacheSet.add(link);
  });
  return { items: novels, hasNextPage: false };
}
/** "Thứ tư, 26/8/2026, 11:13 (GMT+7)" -> ISO string */
function parseVnexpressDate(text: string): string | undefined {
  const match = text.match(
    /(\d{1,2})\/(\d{1,2})\/(\d{4}),\s*(\d{1,2}):(\d{1,2})/,
  );
  if (!match) {
    return undefined;
  }
  const [, day, month, year, hour, minute] = match;
  // GMT+7 -> UTC
  const date = new Date(
    Date.UTC(
      Number(year),
      Number(month) - 1,
      Number(day),
      Number(hour) - 7,
      Number(minute),
    ),
  );
  return isNaN(date.getTime()) ? undefined : date.toISOString();
}
async function readArticle(ctx: Context, novelPath: string) {
  const text = await fetchTextWithUA(ctx, new URL(novelPath, SITE).href);
  const $ = loadCheerio(text);
  const article = $('article.fck_detail');
  if (!article.length) {
    throw new Error('Failed to find article content in the novel page');
  }

  const title =
    $('h1.title-detail').text().trim() ||
    $('meta[property="og:title"]').attr('content') ||
    '';
  const summary = $('p.description').text().trim();

  // Ảnh bìa: ưu tiên data-src của ảnh đầu tiên trong bài
  const firstImage =
    article.find('figure img[data-src]').first().attr('data-src') ||
    article.find('img[itemprop="contentUrl"]').first().attr('src') ||
    $('meta[property="og:image"]').attr('content');
  const cover = firstImage || undefined;

  // Thể loại: mục đầu tiên trong breadcrumb
  const category = $('ul.breadcrumb li a').first().text().trim() || '';
  const releaseTime = parseVnexpressDate($('span.date').first().text());
  const chapters = [
    {
      title: 'Ấn vào để xem chi tiết bài viết',
      path: novelPath + '#read',
      number: 0,
      releasedAt:
        releaseTime ||
        new Date(
          Date.parse(
            $('meta[property="article:published_time"]').attr('content') || '',
          ) || Date.now(),
        ).toISOString(),
    },
  ];
  // Làm sạch nội dung bài viết trong bản sao của <article>
  const body = article.clone();
  body
    .find(
      'script, style, iframe, ul.list-news, ul.link_content, .item_quiz, .box_comment, .widget, .mb20, .block_ads',
    )
    .remove();
  // Bỏ h1/mô tả vì đã đưa vào trường riêng
  body.find('h1.title-detail, p.description').remove();
  // Khôi phục ảnh lazy-load: src placeholder base64 -> data-src thật
  body.find('img').each((_, img) => {
    const el = $(img);
    const realSrc =
      el.attr('data-src') ||
      el.attr('data-original') ||
      (el.attr('src') && !el.attr('src')!.startsWith('data:')
        ? el.attr('src')
        : undefined);
    if (realSrc) {
      el.attr('src', realSrc);
    } else {
      el.remove();
    }
    el.removeAttr('data-src data-original class style intrinsicsize');
  });
  body.find('picture source').remove(); // source dùng data-srcset, vô dụng khi không có JS
  body.find('figcaption').each((_, cap) => {
    const el = $(cap);
    const captionText = el.text().trim();
    if (captionText) {
      el.html(`<em>${captionText}</em>`);
    }
  });

  const content =
    `<h2>${title}</h2>\n` +
    `<p><em>${summary}</em></p>\n` +
    body.html()?.trim();
  return {
    content,
    details: {
      path: novelPath,
      title,
      summary,
      cover,
      genres: category ? [category] : [],
      authors: ['VNExpress'],
      status: WorkStatus.Completed,
      chapters,
      layout: ChapterLayout.Flat,
    } satisfies Details,
  };
}
const SITE = 'https://vnexpress.net';

export default definePlugin(
  {
    apiVersion: 3,
    id: 'vnexpress.net',
    name: 'VNExpress',
    baseUrl: SITE,
    version: '1.1.0',
    assets: { icon: 'icon.png' },
    defaultContentType: ContentType.Mixed,
    hostPermissions: ['https://*.vnexpress.net/*'],
    renderHomepage: () => [{ type: HomepageType.Popular }],

    getFilters: () => [
      {
        key: 'page',
        label: 'Chuyên mục',
        type: InputType.Picker,
        options: [
          { label: 'Tin mới nhất', value: 'rss/tin-moi-nhat.rss' },
          { label: 'Tin nổi bật', value: 'rss/tin-noi-bat.rss' },
          { label: 'Tin xem nhiều', value: 'rss/tin-xem-nhieu.rss' },
          { label: 'Thời sự', value: 'rss/thoi-su.rss' },
          { label: 'Thế giới', value: 'rss/the-gioi.rss' },
          { label: 'Kinh doanh', value: 'rss/kinh-doanh.rss' },
          {
            label: 'Khoa học - Công nghệ',
            value: 'rss/khoa-hoc-cong-nghe.rss',
          },
          { label: 'Giải trí', value: 'rss/giai-tri.rss' },
          { label: 'Thể thao', value: 'rss/the-thao.rss' },
          { label: 'Pháp luật', value: 'rss/phap-luat.rss' },
          { label: 'Giáo dục', value: 'rss/giao-duc.rss' },
          { label: 'Sức khỏe', value: 'rss/suc-khoe.rss' },
          { label: 'Đời sống', value: 'rss/gia-dinh.rss' },
          { label: 'Du lịch', value: 'rss/du-lich.rss' },
          { label: 'Ô tô - Xe máy', value: 'rss/oto-xe-may.rss' },
          { label: 'Bất động sản', value: 'rss/bat-dong-san.rss' },
          { label: 'Ý kiến', value: 'rss/y-kien.rss' },
          { label: 'Góc nhìn', value: 'rss/goc-nhin.rss' },
        ],
        defaultValue: 'rss/tin-moi-nhat.rss',
      },
    ],
    async search({ ctx, query: searchTerm, page: pageNo, filters }) {
      if (!searchTerm.trim())
        return feed(
          ctx,
          pageNo,
          String(filters.page || 'rss/tin-moi-nhat.rss'),
        );
      const novels: Work[] = [];
      const url =
        `${SEARCH_SITE}/?q=${encodeURIComponent(searchTerm)}` +
        `&media_type=all&fromdate=0&todate=0&latest=&cate_code=` +
        `&search_f=title,tag_list&date_format=all&page=${pageNo}`;
      const response = await fetchTextWithUA(ctx, url);
      const $ = loadCheerio(response);
      $('article.item-news').each((_, element) => {
        const item = $(element);
        const linkEl = item.find('h3.title-news a').first();
        const title = linkEl.attr('title') || linkEl.text().trim();
        const href = linkEl.attr('href');
        if (!title || !href) {
          return;
        }
        // Ảnh thật nằm trong data-srcset của <source>, img chỉ có placeholder base64
        const srcset = item
          .find('picture source[data-srcset]')
          .first()
          .attr('data-srcset');
        const thumbImg = item.find('a.thumb img').first();
        const rawCover =
          (srcset ? srcset.split(/\s+/)[0] : '') ||
          thumbImg.attr('data-src') ||
          thumbImg.attr('src') ||
          '';
        if (!rawCover || rawCover.startsWith('data:')) {
          return;
        }
        novels.push({
          title: title.trim(),
          path: href.startsWith('http') ? href.replace(SITE, '') : href,
          cover: rawCover.startsWith('//') ? 'https:' + rawCover : rawCover,
        });
      });
      return { items: novels, hasNextPage: novels.length > 0 };
    },
    async details({ ctx, path }) {
      return (await readArticle(ctx, path)).details;
    },
    async chapter({ ctx, path }) {
      const { content } = await readArticle(ctx, path.replace(/#.*$/, ''));
      return {
        state: ChapterState.Ready,
        contentType: ContentType.Mixed,
        html: content,
      };
    },
    resolveUrl: ({ path }) => new URL(path, SITE).href,
  },
  events => {
    events.handle(NekoriEvents.HomepageAction, ({ ctx, page }) =>
      feed(ctx, page),
    );
  },
);
