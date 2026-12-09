import { fetchApi } from '@libs/fetch';
import { Filters, FilterTypes } from '@libs/filterInputs';
import { NovelStatus } from '@libs/novelStatus';
import { NekoriBasePlugin } from '@nekori/plugin';
import { ContentType, ContentWarning } from '@nekori/pluginMetadata';
import { load as parseHTML } from 'cheerio';

import { Plugin } from '@/types/plugin';

const CATEGORIES = [
  { label: 'Phim lẻ', value: '/en/movie/' },
  { label: 'Phim bộ', value: '/en/tv' },
  { label: 'Hành động', value: '/en/tag/Action/' },
  { label: 'Chính kịch', value: '/en/tag/Drama/' },
  { label: 'Phiêu lưu', value: '/en/tag/Adventure/' },
  { label: 'Hài', value: '/en/tag/Comedy/' },
  { label: 'Kinh dị', value: '/en/tag/horror/' },
  { label: 'Khoa học viễn tưởng', value: '/en/tag/Sci-Fi/' },
  { label: 'Hoạt hình', value: '/en/tag/animation/' },
  { label: 'Hàn Quốc', value: '/en/tag/korean/' },
];

class FourKAV extends NekoriBasePlugin {
  id = '4kav';
  name = '4KAV';
  icon = 'icon.png';
  site = 'https://4k-av.com';
  version = '1.0.1';
  contentType = ContentType.VIDEO;
  contentWarning = ContentWarning.SAFE;
  filters = {
    category: {
      type: FilterTypes.Picker,
      label: 'Danh mục',
      value: '',
      options: [{ label: 'Tất cả', value: '' }, ...CATEGORIES],
    },
  } satisfies Filters;

  private async getHtml(url: string): Promise<string> {
    const response = await fetchApi(url);
    if (!response.ok) throw new Error(`4KAV returned HTTP ${response.status}`);
    return response.text();
  }

  private absolute(path: string): string {
    try {
      return new URL(path, this.site).toString();
    } catch {
      return path;
    }
  }

  private path(url: string): string {
    try {
      const parsed = new URL(url, this.site);
      return parsed.origin === new URL(this.site).origin
        ? `${parsed.pathname}${parsed.search}`
        : '';
    } catch {
      return '';
    }
  }

  private parseItems(html: string): Plugin.NovelItem[] {
    const $ = parseHTML(html);
    const items: Plugin.NovelItem[] = [];
    const seen = new Set<string>();
    $('.NTMitem').each((_, item) => {
      const link = $(item).find('.title a').first();
      const href = link.attr('href');
      const name =
        $(item).find('h2').first().text().trim() || link.attr('title');
      const poster = $(item).find('.poster img').first().attr('src');
      if (!href || !name || !poster) return;
      const path = this.path(href);
      if (!path || seen.has(path)) return;
      seen.add(path);
      items.push({ name, path, cover: this.absolute(poster) });
    });
    return items;
  }

  async popularNovels(
    pageNo: number,
    {
      filters,
      showLatestNovels,
    }: Plugin.PopularNovelsOptions<typeof this.filters>,
  ): Promise<Plugin.NovelItem[]> {
    if (!Number.isSafeInteger(pageNo) || pageNo < 1) return [];
    let path = filters?.category.value || '';
    if (!path) path = showLatestNovels ? '/en/' : '/en/movie/';
    const baseUrl = this.absolute(`${path.replace(/\/+$/, '')}/`);
    const firstPage = await this.getHtml(baseUrl);
    if (pageNo === 1) return this.parseItems(firstPage);

    // Archives count down: the root is page N, followed by page N-1.
    // Read the selected archive each time so totals cannot leak across filters
    // or become stale when the site adds a page.
    const $ = parseHTML(firstPage);
    const totalPages = Number(
      $('.page-nav .page-number')
        .first()
        .text()
        .match(/(\d+)\s*\/\s*(\d+)/)?.[2],
    );
    if (!Number.isSafeInteger(totalPages) || pageNo > totalPages) return [];
    const pageUrl = new URL(`page-${totalPages - pageNo + 1}.html`, baseUrl);
    return this.parseItems(await this.getHtml(pageUrl.toString()));
  }

  async parseNovel(novelPath: string): Promise<Plugin.SourceNovel> {
    const path = this.path(novelPath) || novelPath;
    const html = await this.getHtml(this.absolute(path));
    const $ = parseHTML(html);
    const title =
      $('#MainContent_videodetail h1').first().text().trim() ||
      $('h1').first().text().trim() ||
      $('meta[property="og:title"]').attr('content')?.trim() ||
      'Untitled';
    const poster =
      $('#MainContent_poster img').attr('src') ||
      $('meta[property="og:image"]').attr('content');
    const description = $('.videodesc').text().replace(/\s+/g, ' ').trim();
    const genreList = $('#MainContent_tags a')
      .map((_, tag) => $(tag).text().trim())
      .toArray()
      .filter(Boolean);
    const episodeLinks: Plugin.ChapterItem[] = [];

    $('#rtlist li').each((_, item) => {
      const link = $(item).find('a').first();
      const href = link.attr('href');
      const label =
        $(item).find('.screenshot span').text().trim() ||
        link.attr('title') ||
        '';
      if (!href || !/(?:S\d+E\d+|EP\d+|Episode\s*\d+)/i.test(label)) return;
      episodeLinks.push({
        name: label,
        path: this.path(href) || href,
        chapterNumber:
          Number(label.match(/(?:E|EP|Episode\s*)(\d+)/i)?.[1]) || undefined,
      });
    });

    return {
      path,
      name: title,
      cover: poster,
      summary: description,
      genres: [...new Set(genreList)].join(', '),
      status:
        episodeLinks.length > 1 ? NovelStatus.Ongoing : NovelStatus.Unknown,
      chapters: episodeLinks.length
        ? episodeLinks
        : [{ name: 'Phim đầy đủ', path }],
    };
  }

  async parseChapter(chapterPath: string): Promise<Plugin.ChapterContent> {
    const url = this.absolute(chapterPath);
    const html = await this.getHtml(url);
    const $ = parseHTML(html);
    const stream =
      $('#video1 source[src]').attr('src') ||
      $('video source[src]').first().attr('src') ||
      $('video[src]').attr('src') ||
      html.match(/https?:[^"'\s]+\.m3u8(?:\?[^"'\s]*)?/i)?.[0];
    const poster =
      $('#video1').attr('poster') ||
      $('meta[property="og:image"]').attr('content') ||
      '';

    if (stream) {
      const escapeAttribute = (value: string) =>
        value.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
      return {
        state: 'ready',
        type: 'video',
        noCache: true,
        noPrefetch: true,
        html: [
          '<meta name="nekori-video-mode" content="direct">',
          '<meta name="nekori-video-type" content="m3u8">',
          `<meta name="nekori-video-url" content="${escapeAttribute(this.absolute(stream))}">`,
          poster
            ? `<meta name="nekori-video-poster" content="${escapeAttribute(poster)}">`
            : '',
        ].join('\n'),
      };
    }

    const frame = $('iframe[src]').first().attr('src');
    if (frame) {
      return {
        state: 'ready',
        type: 'video',
        noCache: true,
        noPrefetch: true,
        html: [
          '<meta name="nekori-video-mode" content="direct">',
          '<meta name="nekori-video-type" content="iframe">',
          `<meta name="nekori-video-url" content="${this.absolute(frame).replace(/"/g, '&quot;')}">`,
        ].join('\n'),
      };
    }

    return {
      state: 'checkpoint',
      type: 'video',
      html: `<p>Không tìm thấy luồng phát. Mở trang nguồn để kiểm tra: <a href="${url}">${url}</a></p>`,
      checkpointMessage: 'Nguồn phát chưa được nhận diện',
      noCache: true,
      noPrefetch: true,
    };
  }

  async searchNovels(
    searchTerm: string,
    pageNo: number,
  ): Promise<Plugin.NovelItem[]> {
    const query = searchTerm.trim();
    if (!query || pageNo > 1) return [];
    const url = new URL('/en/s', this.site);
    url.searchParams.set('u', query);
    return this.parseItems(await this.getHtml(url.toString()));
  }

  resolveUrl(path: string): string {
    return this.absolute(path);
  }
}

export default new FourKAV();
