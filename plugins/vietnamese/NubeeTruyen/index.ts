import { fetchApi } from '@libs/fetch';
import { Filters, FilterTypes } from '@libs/filterInputs';
import { NovelStatus } from '@libs/novelStatus';
import { NekoriBasePlugin } from '@nekori/plugin';
import { ContentType, ContentWarning } from '@nekori/pluginMetadata';
import { getUserAgent } from '@nekori/utils';
import { CheerioAPI, load as parseHTML } from 'cheerio';

import { Plugin } from '@/types/plugin';

// The site injects zero-width watermark characters into chapter text
// (U+200B, U+200C, U+2060, ...). Strip them so copied text stays readable.
const stripWatermark = (text: string): string =>
  // eslint-disable-next-line no-misleading-character-class -- intentional: matches watermark chars one by one
  text.replace(/[\u200B\u200C\u200D\u2060\uFEFF]/g, '');

const BLOCK_MESSAGE =
  'Nubee Truyện đang tạm chặn lượt đọc không đăng nhập từ mạng của bạn. Mở WebView của plugin, đăng nhập (miễn phí qua Google), rồi tải lại chương.';

const LOGIN_MESSAGE =
  'Chương này yêu cầu đăng nhập. Mở WebView của plugin, đăng nhập (miễn phí qua Google), rồi tải lại chương.';

// Server 403s empty / okhttp User-Agents (Cloudflare worker "Forbidden").
// Browser-like UAs (desktop or mobile) pass; use the host-configured one.
const userAgent = () => getUserAgent();

class NubeeTruyenPlugin extends NekoriBasePlugin {
  id = 'nubeetruyen';
  name = 'Nubee Truyện';
  icon = 'icon.png';
  site = 'https://nubeetruyen.com';
  version = '1.0.0';

  contentType = ContentType.NOVEL;
  contentWarning = ContentWarning.MIXED;

  // Cover images live on the same host — UA override applies there too.
  get imageRequestInit(): Plugin.ImageRequestInit {
    return {
      headers: {
        'User-Agent': userAgent(),
        Referer: this.site + '/',
      },
    };
  }

  // Mimic browser navigation requests. The Cloudflare worker in front of
  // the site 403s bot-shaped requests (okhttp UA, XHR-style fetches).
  private get requestHeaders(): Record<string, string> {
    return {
      'User-Agent': userAgent(),
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'vi-VN,vi;q=0.9,en;q=0.8',
      'Upgrade-Insecure-Requests': '1',
      'Sec-Fetch-Dest': 'document',
      'Sec-Fetch-Mode': 'navigate',
      'Sec-Fetch-Site': 'none',
      'Sec-Fetch-User': '?1',
      Referer: this.site + '/',
    };
  }

  private async fetchHtml(url: string): Promise<string> {
    const res = await fetchApi(url, {
      headers: this.requestHeaders,
    });
    if (!res.ok) {
      if (res.status === 403) throw new Error(BLOCK_MESSAGE);
      throw new Error(`HTTP ${res.status} khi tải ${url}`);
    }
    return res.text();
  }

  private parseNovelCards(
    $: CheerioAPI,
    scopeSelector?: string,
  ): Plugin.NovelItem[] {
    const novels: Plugin.NovelItem[] = [];
    const seen = new Set<string>();
    $((scopeSelector ? scopeSelector + ' ' : '') + 'li.the-truyen')
      .not('.the-qc')
      .each((_, el) => {
        const anchor = $(el).find('a.the-truyen-lk').first();
        const href = anchor.attr('href') || '';
        // Hidden honeypot entries point at /truyen/loi-tua-nguoi-dich or
        // chuong-9999 — never collect them, fetching those URLs gets the
        // visitor IP blocked site-wide.
        if (!href.startsWith('/truyen/') || href.includes('nguoi-dich')) return;
        if ($(el).is('[hidden]') || $(el).closest('[hidden]').length) return;
        const name = anchor.find('h3').first().text().trim();
        if (!name || seen.has(href)) return;
        seen.add(href);
        const coverSrc = anchor.find('img.bia').first().attr('src');
        novels.push({
          name,
          path: href,
          cover: coverSrc ? new URL(coverSrc, this.site).href : undefined,
        });
      });
    return novels;
  }

  async popularNovels(
    pageNo: number,
    {
      showLatestNovels,
      filters,
    }: Plugin.PopularNovelsOptions<typeof this.filters>,
  ): Promise<Plugin.NovelItem[]> {
    const selectedGenres = (filters?.genre?.value || []).filter(Boolean);

    // Genre pages list every matching novel on one page and cannot be
    // combined with sorting on the site itself.
    if (selectedGenres.length > 0) {
      if (pageNo > 1) return [];
      const results: Plugin.NovelItem[] = [];
      const seen = new Set<string>();
      for (const genre of selectedGenres) {
        const html = await this.fetchHtml(`${this.site}/the-loai/${genre}`);
        for (const novel of this.parseNovelCards(parseHTML(html))) {
          if (seen.has(novel.path)) continue;
          seen.add(novel.path);
          results.push(novel);
        }
      }
      return results;
    }

    if (pageNo > 1) return [];
    const html = await this.fetchHtml(this.site);
    const $ = parseHTML(html);
    return this.parseNovelCards(
      $,
      showLatestNovels ? 'section#moi' : 'section#doc-nhieu',
    );
  }

  async parseNovel(novelPath: string): Promise<Plugin.SourceNovel> {
    const html = await this.fetchHtml(this.site + novelPath);
    const $ = parseHTML(html);

    const novel: Plugin.SourceNovel = {
      path: novelPath,
      name: $('h1.giay-ten').first().text().trim() || 'Không có tiêu đề',
    };

    const coverSrc = $('article .truyen-bia img').first().attr('src');
    if (coverSrc) novel.cover = new URL(coverSrc, this.site).href;

    novel.genres = $('p.giay-loai a')
      .map((_, el) => $(el).text().trim())
      .get()
      .filter(Boolean)
      .join(',');

    const infoText = $('p.giay-tin').eq(1).text();
    if (/Hoàn/.test(infoText)) {
      novel.status = NovelStatus.Completed;
    } else if (/Đang/.test(infoText)) {
      novel.status = NovelStatus.Ongoing;
    } else {
      novel.status = NovelStatus.Unknown;
    }

    novel.summary = $('.khoi-gioi-thieu p')
      .map((_, el) => $(el).text().trim())
      .get()
      .filter(Boolean)
      .join('\n');

    const chapters: Plugin.ChapterItem[] = [];
    let chapterNumber = 0;
    $('ol.muc-luc li').each((_, li) => {
      // Hidden entries are honeypot links (chuong-9999, loi-nguoi-dich).
      // Fetching them blocks the visitor IP — skip them entirely.
      if ($(li).is('[hidden]')) return;
      const anchor = $(li).find('a').first();
      // Trap links also carry rel="nofollow"; real chapters never do.
      if ((anchor.attr('rel') || '').includes('nofollow')) return;
      const href = anchor.attr('href');
      const name = anchor.text().trim();
      if (!href || !name || href.includes('nguoi-dich')) return;
      chapterNumber += 1;
      chapters.push({
        name,
        path: href,
        chapterNumber,
      });
    });
    novel.chapters = chapters;
    return novel;
  }

  private checkpointContent(message: string): Plugin.ChapterContent {
    return {
      state: 'checkpoint',
      type: 'novel',
      html: `<p>${message}</p>`,
      checkpointMessage: message,
      noCache: true,
      noPrefetch: true,
    };
  }

  async parseChapter(chapterPath: string): Promise<Plugin.ChapterContent> {
    const res = await fetchApi(this.site + chapterPath, {
      headers: this.requestHeaders,
    });
    if (res.status === 403) return this.checkpointContent(BLOCK_MESSAGE);
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} khi tải ${chapterPath}`);
    }
    const html = await res.text();
    const $ = parseHTML(html);

    if ($('title').text().includes('Mạng bị chặn')) {
      return this.checkpointContent(BLOCK_MESSAGE);
    }

    // From chapter 4 onward the site shows a login wall
    // ("Đăng nhập để đọc tiếp") with only a short excerpt for guests.
    if ($('.doc-chu').length === 0 && $('.can-dang-nhap').length) {
      return this.checkpointContent(LOGIN_MESSAGE);
    }

    const parts: string[] = [];
    $('.doc-chu p[data-d]').each((_, p) => {
      const inner = stripWatermark($(p).html() || '').trim();
      if (inner) parts.push(`<p>${inner}</p>`);
    });

    if (!parts.length) {
      throw new Error('Không đọc được nội dung chương: ' + chapterPath);
    }

    return { state: 'ready', type: 'novel', html: parts.join('') };
  }

  async searchNovels(
    searchTerm: string,
    pageNo: number,
  ): Promise<Plugin.NovelItem[]> {
    const url = `${this.site}/?q=${encodeURIComponent(searchTerm)}&trang=${pageNo}#moi`;
    const html = await this.fetchHtml(url);
    return this.parseNovelCards(parseHTML(html));
  }

  resolveUrl(path: string): string {
    return this.site + path;
  }

  filters = {
    genre: {
      type: FilterTypes.CheckboxGroup,
      label: 'Thể loại',
      value: [],
      options: [
        { label: 'Cổ trang', value: 'co-trang' },
        { label: 'Hiện đại', value: 'hien-dai' },
        { label: 'Tương lai', value: 'tuong-lai' },
        { label: 'Bách hợp', value: 'bach-hop' },
        { label: 'Đam mỹ', value: 'dam-my' },
        { label: 'Ngôn tình', value: 'ngon-tinh' },
        { label: 'ABO', value: 'abo' },
        { label: 'Ngọt', value: 'ngot' },
        { label: 'Ngược', value: 'nguoc' },
        { label: 'HE', value: 'he' },
        { label: 'Trọng sinh', value: 'trong-sinh' },
        { label: 'Xuyên không', value: 'xuyen-khong' },
        { label: 'Cung đấu', value: 'cung-dau' },
        { label: 'Quyền mưu', value: 'quyen-muu' },
        { label: 'Sảng văn', value: 'sang-van' },
        { label: 'Nữ cường', value: 'nu-cuong' },
        { label: 'Báo thù', value: 'bao-thu' },
        { label: 'Hài hước', value: 'hai-huoc' },
        { label: 'Giới giải trí', value: 'gioi-giai-tri' },
        { label: 'Dị năng', value: 'di-nang' },
        { label: 'Linh dị', value: 'linh-di' },
        { label: 'Kinh dị', value: 'kinh-di' },
        { label: 'Trinh thám', value: 'trinh-tham' },
      ],
    },
  } satisfies Filters;
}

export default new NubeeTruyenPlugin();
