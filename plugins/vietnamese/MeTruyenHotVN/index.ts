import { fetchApi } from '@libs/fetch';
import { Filters, FilterTypes } from '@libs/filterInputs';
import { NovelStatus } from '@libs/novelStatus';
import { NekoriPagePlugin } from '@nekori/plugin';
import { ContentType, ContentWarning } from '@nekori/pluginMetadata';
import { load as parseHTML } from 'cheerio';

import { Plugin } from '@/types/plugin';

const LISTS = [
  { label: 'Mới cập nhật', value: '/danh-sach/truyen-moi-cap-nhat/' },
  { label: 'Truyện hot', value: '/danh-sach/truyen-hot/' },
  { label: 'Truyện full', value: '/danh-sach/truyen-full/' },
  { label: 'Ngôn tình hay', value: '/danh-sach/ngon-tinh-hay/' },
  { label: 'Ngôn tình ngược', value: '/danh-sach/ngon-tinh-nguoc/' },
  { label: 'Đam mỹ hay', value: '/danh-sach/dam-my-hay/' },
  { label: 'Kiếm hiệp', value: '/danh-sach/kiem-hiep-hay/' },
  { label: 'Tiên hiệp', value: '/danh-sach/tien-hiep-hay/' },
  { label: 'Truyện teen', value: '/danh-sach/truyen-teen-hay/' },
];
const CHAPTERS_PER_PAGE = 100;

class MeTruyenHotVN extends NekoriPagePlugin {
  id = 'metruyenhotvn';
  name = 'Mê Truyện Hot VN';
  icon = 'icon.png';
  site = 'https://metruyenhot.fit';
  version = '1.0.0';
  contentType = ContentType.NOVEL;
  contentWarning = ContentWarning.SAFE;

  filters = {
    list: {
      type: FilterTypes.Picker,
      label: 'Danh sách',
      value: LISTS[0].value,
      options: LISTS,
    },
  } satisfies Filters;

  private async getHtml(url: string): Promise<string> {
    const response = await fetchApi(url);
    if (!response.ok) {
      throw new Error(`MeTruyenHot returned HTTP ${response.status}`);
    }
    return response.text();
  }

  private absolute(url: string): string {
    try {
      return new URL(url, this.site).toString();
    } catch {
      return url;
    }
  }

  private path(url: string): string {
    try {
      const parsed = new URL(url, this.site);
      if (parsed.origin !== new URL(this.site).origin) return '';
      return parsed.pathname;
    } catch {
      return '';
    }
  }

  private novels(html: string): Plugin.NovelItem[] {
    const $ = parseHTML(html);
    const novels: Plugin.NovelItem[] = [];
    const seen = new Set<string>();
    const add = (href?: string, title?: string, image?: string) => {
      if (!href || !title?.trim()) return;
      const path = this.path(href);
      if (!path || seen.has(path)) return;
      seen.add(path);
      novels.push({
        name: title.trim(),
        path,
        cover: image ? this.absolute(image) : undefined,
      });
    };

    $('table.list-story-show tr').each((_, row) => {
      const link = $(row).find('.info h3 a').first();
      const image = $(row).find('img.image-book').first();
      add(
        link.attr('href'),
        link.text(),
        image.attr('data-src') || image.attr('src'),
      );
    });
    $('.book-item').each((_, item) => {
      const link = $(item).find('a.thumb, h3 a, .info > a').first();
      const title =
        $(item).find('.name-book, h3').first().text() || link.text();
      const image = $(item).find('img.image-book').first();
      add(
        link.attr('href'),
        title,
        image.attr('data-src') || image.attr('src'),
      );
    });
    $('#rows-newest table tr').each((_, row) => {
      const link = $(row).find('.name .book-name').first();
      add(link.attr('href'), link.text());
    });
    return novels;
  }

  private chapterCount($: ReturnType<typeof parseHTML>): number {
    let total = 0;
    const latest = $(
      '.summary-content-chapter .chapter-title, .l-chapter .chapter-title',
    ).first();
    const latestNumber = latest.attr('href')?.match(/chuong-(\d+)/i)?.[1];
    if (latestNumber) total = Number(latestNumber) || 0;

    if (!total) {
      $('a[href*="chuong-"]').each((_, link) => {
        const number = $(link)
          .attr('href')
          ?.match(/chuong-(\d+)/i)?.[1];
        total = Math.max(total, Number(number) || 0);
      });
    }
    if (!total) {
      $('.author').each((_, author) => {
        const number = $(author)
          .text()
          .match(/(\d+)\s*chương/i)?.[1];
        total = Math.max(total, Number(number) || 0);
      });
    }
    return Math.max(total, 1);
  }

  private chapters(
    path: string,
    page: number,
    total: number,
  ): Plugin.ChapterItem[] {
    const basePath = `/${path.replace(/^\/+|\/+$/g, '')}/`;
    const start = (page - 1) * CHAPTERS_PER_PAGE + 1;
    const end = Math.min(page * CHAPTERS_PER_PAGE, total);
    const chapters: Plugin.ChapterItem[] = [];
    for (let number = start; number <= end; number++) {
      chapters.push({
        name: `Chương ${number}`,
        path: `${basePath}chuong-${number}/`,
        chapterNumber: number,
      });
    }
    return chapters;
  }

  async popularNovels(
    pageNo: number,
    {
      filters,
      showLatestNovels,
    }: Plugin.PopularNovelsOptions<typeof this.filters>,
  ): Promise<Plugin.NovelItem[]> {
    const category =
      filters?.list.value ||
      (showLatestNovels ? LISTS[0].value : LISTS[1].value);
    const url = new URL(category, this.site);
    if (pageNo > 1) url.searchParams.set('page', String(pageNo));
    return this.novels(await this.getHtml(url.toString()));
  }

  async parseNovel(
    novelPath: string,
  ): Promise<Plugin.SourceNovel & { totalPages: number }> {
    const path = this.path(novelPath) || novelPath;
    const html = await this.getHtml(this.absolute(path));
    const $ = parseHTML(html);
    const title =
      $('.title h1').first().text().trim() ||
      $('meta[property="og:title"]').attr('content')?.trim() ||
      'Không có tiêu đề';
    const summary = $('.content1').text().replace(/\s+/g, ' ').trim();
    const author = $('[itemprop="author"]').first().text().trim();
    const genres = $('[itemprop="genre"]')
      .map((_, element) => $(element).text().trim())
      .toArray()
      .filter(Boolean);
    const image =
      $('.wrap-detail img, .summary_image img, img.lazyload')
        .first()
        .attr('data-src') ||
      $('.wrap-detail img, .summary_image img, img.lazyload')
        .first()
        .attr('src') ||
      $('meta[property="og:image"]').attr('content');
    const rawStatus = $('.status').first().text().trim();
    const status = /hoàn thành|full/i.test(rawStatus)
      ? NovelStatus.Completed
      : /đang ra|đang cập nhật/i.test(rawStatus)
        ? NovelStatus.Ongoing
        : NovelStatus.Unknown;
    const totalChapters = this.chapterCount($);

    return {
      path,
      name: title,
      cover: image ? this.absolute(image) : undefined,
      author,
      genres: [...new Set(genres)].join(', '),
      summary,
      status,
      chapters: [],
      totalPages: Math.max(1, Math.ceil(totalChapters / CHAPTERS_PER_PAGE)),
    };
  }

  async parsePage(novelPath: string, page: string): Promise<Plugin.SourcePage> {
    const pageNo = Number(page);
    if (!Number.isInteger(pageNo) || pageNo < 1) return { chapters: [] };
    const path = this.path(novelPath) || novelPath;
    const html = await this.getHtml(this.absolute(path));
    const total = this.chapterCount(parseHTML(html));
    return { chapters: this.chapters(path, pageNo, total) };
  }

  async parseChapter(chapterPath: string): Promise<Plugin.ChapterContent> {
    const html = await this.getHtml(this.absolute(chapterPath));
    const $ = parseHTML(html);
    const chapter = $('.chapter-c').first();
    const paragraphs: string[] = [];
    chapter.children().each((_, element) => {
      if (element.tagName !== 'p' || $(element).hasClass('ms-b')) return;
      const textAttribute = Object.entries(element.attribs || {}).find(
        ([key, value]) =>
          key !== 'class' && key !== 'style' && Boolean(value.trim()),
      )?.[1];
      const text = textAttribute || $(element).html() || '';
      if (text.trim()) paragraphs.push(`<p>${text}</p>`);
    });
    const content = paragraphs.join('\n');
    if (!content) {
      return {
        state: 'checkpoint',
        type: 'novel',
        html: '<p>Không tìm thấy nội dung chương. Hãy mở trang trong WebView rồi thử lại.</p>',
        checkpointMessage: 'Không tìm thấy nội dung chương',
        noCache: true,
        noPrefetch: true,
      };
    }

    const title = $('.rv-chapt-title h2').first().text().trim();
    return {
      state: 'ready',
      type: 'novel',
      html: (title ? `<h1>${title}</h1>` : '') + content,
    };
  }

  async searchNovels(
    searchTerm: string,
    pageNo: number,
  ): Promise<Plugin.NovelItem[]> {
    const query = searchTerm.trim();
    if (!query || pageNo < 1) return [];
    const url = new URL('/tim-truyen', this.site);
    url.searchParams.set('q', query);
    if (pageNo > 1) url.searchParams.set('page', String(pageNo));
    return this.novels(await this.getHtml(url.toString()));
  }

  resolveUrl(path: string): string {
    return this.absolute(path);
  }
}

export default new MeTruyenHotVN();
