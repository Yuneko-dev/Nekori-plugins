import { fetchApi } from '@libs/fetch';
import { Filters, FilterTypes } from '@libs/filterInputs';
import { NovelStatus } from '@libs/novelStatus';
import { NekoriPagePlugin } from '@nekori/plugin';
import { ContentType, ContentWarning } from '@nekori/pluginMetadata';
import { load as parseHTML } from 'cheerio';

import { Plugin } from '@/types/plugin';

const CATEGORIES = [
  { label: 'Truyện Sex Người Lớn', value: '/truyen-sex-nguoi-lon/' },
  { label: 'Truyện Ma', value: '/truyen-ma/' },
  { label: 'Truyện Teen', value: '/truyen-teen/' },
  { label: 'Truyện Tình Cảm', value: '/truyen-tinh-cam/' },
  { label: 'Truyện Cười', value: '/truyen-cuoi/' },
  { label: 'Truyện Gay', value: '/truyen-gay/' },
  { label: 'Truyện Les', value: '/truyen-les/' },
  { label: 'Nghe Audio Truyện Sex Mp3', value: '/nghe-audio-truyen-sex-mp3/' },
];

const CHAPTERS_PER_PAGE = 100;

class DocTruyen14 extends NekoriPagePlugin {
  id = 'doctruyen14';
  name = 'DocTruyen14';
  icon = 'icon.png';
  site = 'https://doctruyen14.net';
  version = '1.0.1';
  contentType = ContentType.NOVEL;
  contentWarning = ContentWarning.NSFW;

  filters = {
    category: {
      type: FilterTypes.Picker,
      label: 'Thể loại',
      value: CATEGORIES[0].value,
      options: CATEGORIES,
    },
  } satisfies Filters;

  private async getHtml(url: string): Promise<string> {
    const response = await fetchApi(url);
    if (!response.ok) {
      throw new Error(`DocTruyen14 returned HTTP ${response.status}`);
    }
    return response.text();
  }

  private parseNovels(html: string): Plugin.NovelItem[] {
    const $ = parseHTML(html);
    const novels: Plugin.NovelItem[] = [];
    const seen = new Set<string>();

    $('article.post').each((_, article) => {
      const link = $(article).find('a.entry-title').first();
      const href = link.attr('href');
      const name = link.text().trim();
      if (!href || !name) return;

      const path = this.toPath(href);
      if (!path || seen.has(path)) return;
      seen.add(path);

      const cover =
        $(article).find('img').first().attr('data-src') ||
        $(article).find('img').first().attr('src');
      novels.push({
        name,
        path,
        cover: cover ? this.toAbsoluteUrl(cover) : undefined,
      });
    });

    return novels;
  }

  private toAbsoluteUrl(path: string): string {
    try {
      return new URL(path, this.site).toString();
    } catch {
      return path;
    }
  }

  private toPath(url: string): string {
    try {
      const parsed = new URL(url, this.site);
      if (parsed.origin !== new URL(this.site).origin) return '';
      return parsed.pathname;
    } catch {
      return '';
    }
  }

  private getChapterCount(html: string, novelPath: string): number {
    const basePath = this.normalizeNovelPath(novelPath).replace(/\/$/, '');
    if (!basePath) return 1;

    const escapedPath = basePath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const chapterPattern = new RegExp(
      `(?:https?:\\/\\/[^"'\\s]+)?${escapedPath}\\/(\\d+)\\/?`,
      'gi',
    );
    let totalChapters = 1;
    let match: RegExpExecArray | null;

    while ((match = chapterPattern.exec(html)) !== null) {
      totalChapters = Math.max(totalChapters, Number(match[1]) || 1);
    }

    const pageCount = html.match(/Trang\s+\d+\s+(?:of|của|trên|\/)\s+(\d+)/i);
    if (totalChapters <= 1 && pageCount) {
      totalChapters = Math.max(totalChapters, Number(pageCount[1]) || 1);
    }

    return totalChapters;
  }

  private normalizeNovelPath(path: string): string {
    const normalized = this.toPath(path) || path;
    return normalized
      .split(/[?#]/, 1)[0]
      .replace(/^\/+|\/+$/g, '')
      .replace(/\/\d+$/, '');
  }

  private getChapterPage(
    novelPath: string,
    page: number,
    totalChapters: number,
  ): Plugin.ChapterItem[] {
    const basePath = `/${this.normalizeNovelPath(novelPath)}/`;
    const start = (page - 1) * CHAPTERS_PER_PAGE + 1;
    const end = Math.min(page * CHAPTERS_PER_PAGE, totalChapters);
    const chapters: Plugin.ChapterItem[] = [];

    if (totalChapters <= 1 && page === 1) {
      return [{ name: 'Đọc ngay', path: basePath, chapterNumber: 1 }];
    }

    for (let number = start; number <= end; number++) {
      chapters.push({
        name: `Chương ${number}`,
        path: number === 1 ? basePath : `${basePath}${number}/`,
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
    const category = filters?.category.value || CATEGORIES[0].value;
    const categoryPath = `/${category.replace(/^\/+|\/+$/g, '')}/`;
    const pagePath =
      pageNo > 1 ? `${categoryPath}page/${pageNo}/` : categoryPath;
    const url = new URL(pagePath, this.site);
    // WordPress category archives are newest-first; keep the active category
    // and make the Latest entry's ordering explicit.
    if (showLatestNovels) url.searchParams.set('orderby', 'date');
    return this.parseNovels(await this.getHtml(url.toString()));
  }

  async parseNovel(
    novelPath: string,
  ): Promise<Plugin.SourceNovel & { totalPages: number }> {
    const normalizedPath = `/${this.normalizeNovelPath(novelPath)}/`;
    const html = await this.getHtml(this.toAbsoluteUrl(normalizedPath));
    const $ = parseHTML(html);
    const name =
      $('h1.entry-title').first().text().trim() ||
      $('meta[property="og:title"]').attr('content')?.trim() ||
      $('title').text().trim() ||
      'Không có tiêu đề';
    const description =
      $('meta[property="og:description"]').attr('content') ||
      $('meta[name="description"]').attr('content') ||
      '';
    const authorSection = $('.noi-dung-bv-danh-muc, .muc-luc').filter(
      (_, element) => /Tác\s*Giả/i.test($(element).text()),
    );
    const author = authorSection.find('a').first().text().trim();
    const genres = $('a[rel="category tag"]')
      .map((_, element) => $(element).text().trim())
      .toArray()
      .filter(Boolean);
    const image =
      $('meta[property="og:image"]').attr('content') ||
      $('article.post img').first().attr('src');
    const totalChapters = this.getChapterCount(html, normalizedPath);

    return {
      path: normalizedPath,
      name,
      cover: image ? this.toAbsoluteUrl(image) : undefined,
      summary: description.trim(),
      author,
      genres: [...new Set(genres)].join(', '),
      status: NovelStatus.Unknown,
      chapters: this.getChapterPage(normalizedPath, 1, totalChapters),
      totalPages: Math.max(1, Math.ceil(totalChapters / CHAPTERS_PER_PAGE)),
    };
  }

  async parsePage(novelPath: string, page: string): Promise<Plugin.SourcePage> {
    const pageNo = Number(page);
    if (!Number.isInteger(pageNo) || pageNo < 1) return { chapters: [] };

    const normalizedPath = `/${this.normalizeNovelPath(novelPath)}/`;
    const html = await this.getHtml(this.toAbsoluteUrl(normalizedPath));
    const totalChapters = this.getChapterCount(html, normalizedPath);
    return {
      chapters: this.getChapterPage(normalizedPath, pageNo, totalChapters),
    };
  }

  async parseChapter(chapterPath: string): Promise<Plugin.ChapterContent> {
    const html = await this.getHtml(this.toAbsoluteUrl(chapterPath));
    const $ = parseHTML(html);
    const contentSelectors = [
      '.entry-content',
      '.post-content',
      '.single-content',
      'article.post .entry-content',
      'article .entry-content',
      '.noi-dung-bv',
    ];
    let content = '';

    for (const selector of contentSelectors) {
      const candidate = $(selector).first().html() || '';
      if (candidate.length > content.length) content = candidate;
    }

    if (content) {
      const contentDocument = parseHTML(content);
      contentDocument(
        'script, style, iframe, form, nav, .share, .related, .comment, .navigation, .paging, .breadcrumb, .wp-pagenavi',
      ).remove();
      contentDocument('*').each((_, element) => {
        if (!('attribs' in element)) return;
        for (const [attribute, value] of Object.entries(element.attribs)) {
          if (/^on/i.test(attribute) || /^javascript:/i.test(value)) {
            contentDocument(element).removeAttr(attribute);
          }
        }
      });
      content = contentDocument.root().html() || '';
    }

    if (!content.trim()) {
      return {
        state: 'checkpoint',
        type: 'novel',
        html: '<p>Không tìm thấy nội dung chương. Vui lòng mở trang trong WebView và thử lại.</p>',
        checkpointMessage: 'Không tìm thấy nội dung chương',
        noCache: true,
        noPrefetch: true,
      };
    }

    const title = $('h1.entry-title').first().text().trim();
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

    const url = new URL('/', this.site);
    url.searchParams.set('s', query);
    if (pageNo > 1) url.searchParams.set('paged', String(pageNo));
    return this.parseNovels(await this.getHtml(url.toString()));
  }

  resolveUrl(path: string): string {
    return this.toAbsoluteUrl(path);
  }
}

export default new DocTruyen14();
