import { fetchApi } from '@libs/fetch';
import { type Filters, FilterTypes } from '@libs/filterInputs';
import { NovelStatus } from '@libs/novelStatus';
import {
  assertNoChallenge,
  checkResponse,
  createPluginError,
  PluginError,
} from '@libs/pluginError';
import { NekoriPagePlugin } from '@nekori/plugin';
import { load } from 'cheerio';

import type { Plugin } from '@/types/plugin';

class StoryaPlugin extends NekoriPagePlugin {
  id = 'storya.click';
  name = 'Storya';
  icon = 'icon.png';
  site = 'https://storya.click';
  version = '1.1.0';
  filters = {
    genre: {
      label: 'Thể loại',
      type: FilterTypes.Picker,
      value: '',
      options: [
        { label: 'Tất cả', value: '' },
        { label: 'Tiên Hiệp', value: 'tien-hiep' },
        { label: 'Huyền Huyễn', value: 'huyen-huyen' },
        { label: 'Kiếm Hiệp', value: 'kiem-hiep' },
        { label: 'Khoa Huyễn', value: 'khoa-huyen' },
        { label: 'Ngôn Tình', value: 'ngon-tinh' },
        { label: 'Đô Thị', value: 'do-thi' },
        { label: 'Cổ Đại', value: 'co-dai' },
        { label: 'Đam Mỹ', value: 'dam-my' },
        { label: 'Xuyên Không', value: 'xuyen-khong' },
        { label: 'Linh Dị', value: 'linh-di' },
      ],
    },
    status: {
      label: 'Trạng thái',
      type: FilterTypes.Picker,
      value: '',
      options: [
        { label: 'Tất cả', value: '' },
        { label: 'Đang ra', value: 'ongoing' },
        { label: 'Hoàn thành', value: 'completed' },
        { label: 'Tạm ngưng', value: 'hiatus' },
      ],
    },
    sort: {
      label: 'Sắp xếp',
      type: FilterTypes.Picker,
      value: '',
      options: [
        { label: 'Mặc định', value: '' },
        { label: 'Đọc nhiều', value: 'reads' },
        { label: 'Đánh giá cao', value: 'rating' },
        { label: 'A–Z', value: 'title' },
      ],
    },
  } satisfies Filters;

  private async page(url: string, list = false) {
    const response = checkResponse(await fetchApi(url), { search: list });
    if (response.status === 404) return load('');
    const html = await response.text();
    assertNoChallenge(html, url, response.url);
    return load(html);
  }

  private cover(src?: string) {
    if (!src) return undefined;
    const url = new URL(src, this.site);
    const value =
      url.origin === this.site && url.pathname === '/_next/image'
        ? new URL(url.searchParams.get('url') || src, this.site)
        : url;
    return /^https?:$/.test(value.protocol) ? value.href : undefined;
  }

  private async list(path: string) {
    const $ = await this.page(this.resolveUrl(path), true);
    const novels = new Map<string, Plugin.NovelItem>();
    $('main a[href^="/vi/stories/"]').each((_, el) => {
      const link = $(el);
      const { pathname: path } = new URL(link.attr('href')!, this.site);
      if (!/^\/vi\/stories\/[^/]+$/.test(path) || novels.has(path)) return;
      const heading = link.find('h2,h3').first();
      const img = link.find('img').add(link.closest('li').find('img')).first();
      const name = (
        heading.text() ||
        (link.parent().is('h2,h3') ? link.text() : '') ||
        img.attr('alt') ||
        ''
      ).trim();
      if (name)
        novels.set(path, { path, name, cover: this.cover(img.attr('src')) });
    });
    return [...novels.values()];
  }

  popularNovels(
    pageNo: number,
    options: Plugin.PopularNovelsOptions<typeof this.filters>,
  ) {
    const genre = options.filters?.genre?.value;
    const status = options.filters?.status?.value;
    const sort = options.filters?.sort?.value;
    if (!options.showLatestNovels && !genre && !status && !sort) {
      return pageNo === 1
        ? this.list('/vi/rankings?tab=week')
        : Promise.resolve([]);
    }
    const params = new URLSearchParams({ page: String(pageNo) });
    if (genre) params.set('genre', genre);
    if (status) params.set('status', status);
    if (sort || !options.showLatestNovels) params.set('sort', sort || 'reads');
    return this.list(`/vi/stories?${params}`);
  }

  searchNovels(searchTerm: string, pageNo: number) {
    const q = searchTerm.trim();
    if (!q) return Promise.resolve([]);
    return this.list(
      `/vi/search?${new URLSearchParams({ q, page: String(pageNo) })}`,
    );
  }

  private chapters(
    $: ReturnType<typeof load>,
    path: string,
  ): Plugin.ChapterItem[] {
    const chapters = new Map<string, Plugin.ChapterItem>();
    $('#chapters li a[href^="/vi/stories/"]').each((_, el) => {
      const link = $(el);
      const chapter = new URL(link.attr('href')!, this.site).pathname;
      const name = link.children('span.truncate').text().trim();
      if (name && chapter.startsWith(`${path}/`)) {
        chapters.set(chapter, {
          name,
          path: chapter,
          releaseTime: link.find('time').attr('datetime'),
        });
      }
    });
    return [...chapters.values()];
  }

  private novelPage(path: string, page = '1') {
    return this.page(`${this.resolveUrl(path)}?order=asc&cpage=${page}`);
  }

  async parseNovel(
    path: string,
  ): Promise<Plugin.SourceNovel & { totalPages: number }> {
    const $ = await this.novelPage(path);
    const heading = $('main h1').first();
    const name = heading.text().trim();
    if (!name) throw createPluginError(PluginError.NovelNotFound);
    const metadata = heading.siblings().text();
    const rating = Number(metadata.match(/(\d+(?:\.\d+)?)\s*\/\s*10/)?.[1]);
    const genres = $('main a[href^="/vi/genres/"]')
      .map((_, el) => $(el).text().trim())
      .get();
    let totalPages = 1;
    $('#chapters a[href*="cpage="]').each((_, el) => {
      const page = Number(
        new URL($(el).attr('href')!, this.site).searchParams.get('cpage'),
      );
      if (Number.isSafeInteger(page)) totalPages = Math.max(totalPages, page);
    });
    return {
      path,
      name,
      cover: this.cover($('meta[property="og:image"]').attr('content')),
      genres: [...new Set(genres)].filter(Boolean).join(',') || undefined,
      summary:
        $('main p.whitespace-pre-line').first().text().trim() ||
        $('meta[property="og:description"]').attr('content'),
      status: /hoàn thành/i.test(metadata)
        ? NovelStatus.Completed
        : /đang (ra|tiến hành)/i.test(metadata)
          ? NovelStatus.Ongoing
          : NovelStatus.Unknown,
      rating: rating > 0 && rating <= 10 ? rating / 2 : undefined,
      chapters: this.chapters($, path),
      totalPages,
    };
  }

  async parsePage(path: string, page: string): Promise<Plugin.SourcePage> {
    if (!/^[1-9]\d*$/.test(page)) return { chapters: [] };
    return { chapters: this.chapters(await this.novelPage(path, page), path) };
  }

  async parseChapter(path: string): Promise<Plugin.ChapterContent> {
    const $ = await this.page(this.resolveUrl(path));
    const content = $('div.reader-content').first();
    content.find('script, style, form, iframe, ins').remove();
    const html = content.html()?.trim();
    if (!html || !content.text().trim())
      throw createPluginError(PluginError.EmptyContent);
    return { state: 'ready', type: 'novel', html };
  }
}

export default new StoryaPlugin();
