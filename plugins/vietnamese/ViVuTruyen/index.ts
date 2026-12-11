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
import { ContentWarning } from '@nekori/pluginMetadata';
import { load } from 'cheerio';

import type { Plugin } from '@/types/plugin';

type ChapterPaging = { basePath?: string; totalPages: number };

class ViVuTruyenPlugin extends NekoriPagePlugin {
  id = 'vivutruyen.com';
  name = 'ViVu Truyện';
  icon = 'icon.png';
  site = 'https://vivutruyen.com';
  version = '1.1.0';
  contentWarning = ContentWarning.MIXED;
  filters = {
    genre: {
      label: 'Thể loại',
      type: FilterTypes.Picker,
      value: '',
      options: [
        { label: 'Tất cả', value: '' },
        { label: 'Tiên Hiệp', value: 'tien-hiep' },
        { label: 'Kiếm Hiệp', value: 'kiem-hiep' },
        { label: 'Huyền Huyễn', value: 'huyen-huyen' },
        { label: 'Đô Thị', value: 'do-thi' },
        { label: 'Ngôn Tình', value: 'ngon-tinh' },
        { label: 'Khoa Huyễn', value: 'khoa-huyen' },
        { label: 'Linh Dị', value: 'linh-di' },
        { label: 'Lịch Sử', value: 'lich-su' },
        { label: 'Hệ Thống', value: 'he-thong' },
        { label: 'Light Novel', value: 'light-novel' },
      ],
    },
  } satisfies Filters;
  private paging = new Map<string, ChapterPaging>();

  private async readText(path: string, referer?: string, listing = false) {
    const url = this.resolveUrl(path);
    const response = checkResponse(
      await fetchApi(
        url,
        referer
          ? {
              headers: {
                'X-Requested-With': 'XMLHttpRequest',
                Referer: referer,
              },
            }
          : undefined,
      ),
      { search: listing },
    );
    if (response.status === 404) return '';
    const html = await response.text();
    assertNoChallenge(html, url, response.url);
    return html;
  }

  private async read(path: string, referer?: string, listing = false) {
    return load(await this.readText(path, referer, listing));
  }

  private cards(
    $: ReturnType<typeof load>,
    selector = '.list-truyen-item-wrap',
  ): Plugin.NovelItem[] {
    const novels = new Map<string, Plugin.NovelItem>();
    $(selector).each((_, el) => {
      const item = $(el);
      const link = item.find('h3 a, h4 a').first();
      const href = link.attr('href');
      const name = link.text().trim();
      if (!href || !name) return;
      const url = new URL(href, this.site);
      if (url.origin !== this.site || !/^\/truyen\/[^/]+$/.test(url.pathname))
        return;
      const img = item.find('img').first();
      const src = img.attr('data-src') || img.attr('src');
      novels.set(url.pathname, {
        path: url.pathname,
        name,
        cover: src ? new URL(src, this.site).href : undefined,
      });
    });
    return [...novels.values()];
  }

  private async list(path: string) {
    return this.cards(await this.read(path, undefined, true));
  }

  private async latest(pageNo: number) {
    if (pageNo <= 1) {
      return this.cards(
        await this.read('/', undefined, true),
        '#contentstory .itemupdate',
      );
    }
    const body = await this.readText(
      `/loadmore/${pageNo}`,
      this.resolveUrl('/'),
      true,
    );
    if (!body) return [];
    let fragment: unknown;
    try {
      fragment = (JSON.parse(body) as { data?: unknown } | null)?.data;
    } catch {
      throw createPluginError(PluginError.InvalidResponse);
    }
    if (typeof fragment !== 'string')
      throw createPluginError(PluginError.InvalidResponse);
    return this.cards(load(fragment), '.itemupdate');
  }

  popularNovels(
    pageNo: number,
    options: Plugin.PopularNovelsOptions<typeof this.filters>,
  ) {
    const selected = options.filters?.genre?.value;
    const genre = this.filters.genre.options.find(
      option => option.value === selected,
    )?.value;
    if (!genre && options.showLatestNovels) return this.latest(pageNo);
    const path = `/the-loai/${genre || 'tat-ca'}`;
    return this.list(
      pageNo > 1 ? `${path}/${pageNo}` : genre ? path : `${path}/`,
    );
  }

  searchNovels(searchTerm: string, pageNo: number) {
    const k = searchTerm.trim();
    return k
      ? this.list(`/search?${new URLSearchParams({ k, page: String(pageNo) })}`)
      : Promise.resolve([]);
  }

  private chapterPaging($: ReturnType<typeof load>, path: string) {
    const paging: ChapterPaging = { totalPages: 1 };
    $('a[href]').each((_, el) => {
      const href = $(el).attr('href')!;
      if (!href.includes(`${path}/`)) return;
      const url = new URL(href, this.site);
      if (url.origin !== this.site || !url.pathname.startsWith(`${path}/`))
        return;
      const match = url.pathname
        .slice(path.length)
        .match(/^\/(\d+)\/(\d+)\/?$/);
      if (!match || !Number.isSafeInteger(Number(match[2]))) return;
      paging.basePath = `${path}/${match[1]}`;
      paging.totalPages = Math.max(paging.totalPages, Number(match[2]));
    });
    this.paging.set(path, paging);
    return paging;
  }

  private chapters(
    $: ReturnType<typeof load>,
    path: string,
  ): Plugin.ChapterItem[] {
    const chapters = new Map<string, Plugin.ChapterItem>();
    $('.chap-item a[href]').each((_, el) => {
      const link = $(el);
      const url = new URL(link.attr('href')!, this.site);
      const name = link.text().trim();
      if (
        name &&
        url.origin === this.site &&
        url.pathname.startsWith(`${path}/`)
      )
        chapters.set(url.pathname, { name, path: url.pathname });
    });
    return [...chapters.values()].reverse();
  }

  private async loadChapterPage(
    path: string,
    paging: ChapterPaging,
    page: number,
    firstPage?: ReturnType<typeof load>,
  ) {
    // Source lists newest chapters first; Nekori page 1 starts at the beginning.
    const sourcePage = paging.totalPages - page + 1;
    if (sourcePage === 1)
      return this.chapters(firstPage ?? (await this.read(path)), path);
    const $ = await this.read(
      `${paging.basePath}/${sourcePage}`,
      this.resolveUrl(path),
    );
    const chapters = this.chapters($, path);
    if (!chapters.length) throw createPluginError(PluginError.InvalidResponse);
    return chapters;
  }

  async parseNovel(
    path: string,
  ): Promise<Plugin.SourceNovel & { totalPages: number }> {
    const $ = await this.read(path);
    const name = $('.book-info-text h1, h1').first().text().trim();
    if (!name || !$('.book-info-text').length)
      throw createPluginError(PluginError.NovelNotFound);
    const cover = $('.book-info-pic img').first().attr('src');
    const state = $('.label-status').first().text();
    const paging = this.chapterPaging($, path);
    return {
      path,
      name,
      author:
        $('.book-info-text a[href*="/tac-gia/"]').first().text().trim() ||
        undefined,
      cover: cover ? new URL(cover, this.site).href : undefined,
      genres:
        $('.book-info-text a.label-tag')
          .map((_, el) => $(el).text().trim())
          .get()
          .join(',') || undefined,
      status: /full|hoàn thành/i.test(state)
        ? NovelStatus.Completed
        : /đang (ra|cập nhật)/i.test(state)
          ? NovelStatus.Ongoing
          : NovelStatus.Unknown,
      summary:
        $('div[itemprop="description"]').first().text().trim() || undefined,
      chapters: await this.loadChapterPage(path, paging, 1, $),
      totalPages: paging.totalPages,
    };
  }

  async parsePage(path: string, page: string): Promise<Plugin.SourcePage> {
    if (!/^[1-9]\d*$/.test(page)) return { chapters: [] };
    const $ = this.paging.has(path) ? undefined : await this.read(path);
    const paging = $ ? this.chapterPaging($, path) : this.paging.get(path)!;
    return {
      chapters:
        Number(page) <= paging.totalPages
          ? await this.loadChapterPage(path, paging, Number(page), $)
          : [],
    };
  }

  async parseChapter(path: string): Promise<Plugin.ChapterContent> {
    const $ = await this.read(path);
    const content = $('.truyen').first();
    content.find('script, style, iframe, form, ins').remove();
    const html = content.html()?.trim();
    if (!html || !content.text().trim())
      throw createPluginError(PluginError.EmptyContent);
    return { state: 'ready', type: 'novel', html };
  }
}

export default new ViVuTruyenPlugin();
