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

class MeTruyenHotPlugin extends NekoriPagePlugin {
  id = 'metruyenhot.me';
  name = 'Mê Truyện Hot';
  icon = 'icon.png';
  site = 'https://metruyenhot.me';
  version = '1.1.1';
  filters = {
    category: {
      label: 'Danh mục',
      type: FilterTypes.Picker,
      value: '',
      options: [
        { label: 'Tất cả', value: '' },
        { label: 'Truyện Full', value: '/danh-sach/truyen-full/' },
        { label: 'Tiên Hiệp', value: '/the-loai/tien-hiep/' },
        { label: 'Huyền Huyễn', value: '/the-loai/huyen-huyen/' },
        { label: 'Kiếm Hiệp', value: '/the-loai/kiem-hiep/' },
        { label: 'Ngôn Tình', value: '/the-loai/ngon-tinh/' },
        { label: 'Đô Thị', value: '/the-loai/do-thi/' },
        { label: 'Đam Mỹ', value: '/the-loai/dam-my/' },
        { label: 'Lịch Sử', value: '/the-loai/lich-su/' },
      ],
    },
  } satisfies Filters;

  private async loadPage(url: string) {
    const response = checkResponse(await fetchApi(url));
    const html = await response.text();
    assertNoChallenge(html, url, response.url);
    return load(html);
  }

  private readCards(
    $: ReturnType<typeof load>,
    selector = '.book-list .image a[href], .row-custom .image a[href]',
  ): Plugin.NovelItem[] {
    const novels = new Map<string, Plugin.NovelItem>();
    $(selector).each((_, el) => {
      const link = $(el);
      const url = new URL(link.attr('href')!, this.site);
      const name = (
        link.attr('title') ||
        link.find('img').attr('alt') ||
        ''
      ).trim();
      if (
        url.origin !== this.site ||
        !/^\/[^/]+\/$/.test(url.pathname) ||
        !name
      )
        return;
      const img = link.find('img');
      const src = img.attr('data-src') || img.attr('src');
      const path = url.pathname;
      novels.set(path, {
        name,
        path,
        cover: src ? new URL(src, this.site).href : undefined,
      });
    });
    return [...novels.values()];
  }

  async popularNovels(
    pageNo: number,
    options: Plugin.PopularNovelsOptions<typeof this.filters>,
  ) {
    const selected = options.filters?.category?.value;
    const category = this.filters.category.options.find(
      option => option.value === selected,
    );
    const path =
      category?.value ||
      (options.showLatestNovels
        ? '/danh-sach/truyen-moi-cap-nhat/'
        : '/danh-sach/truyen-hot/');
    return this.readCards(
      await this.loadPage(`${this.site}${path}?page=${pageNo}`),
    );
  }

  async searchNovels(searchTerm: string, pageNo: number) {
    const q = searchTerm.trim();
    if (!q) return [];
    const url = `${this.site}/ajax/search-story`;
    const response = checkResponse(
      await fetchApi(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: new URLSearchParams({ q, page: String(pageNo) }).toString(),
      }),
    );
    const text = await response.text();
    assertNoChallenge(text, url, response.url);
    const data = JSON.parse(text) as { html?: string };
    return typeof data.html === 'string' && data.html
      ? this.readCards(load(data.html), 'a[href]:has(img)')
      : [];
  }

  private chapters(
    $: ReturnType<typeof load>,
    path: string,
  ): Plugin.ChapterItem[] {
    const chapters = new Map<string, Plugin.ChapterItem>();
    $('.list-chap > .col-sm-6:not(.book-list) li a[href]').each((_, el) => {
      const link = $(el);
      const url = new URL(link.attr('href')!, this.site);
      const name = link.text().trim();
      if (url.origin === this.site && url.pathname.startsWith(path) && name) {
        chapters.set(url.pathname, { path: url.pathname, name });
      }
    });
    return [...chapters.values()];
  }

  async parseNovel(
    path: string,
  ): Promise<Plugin.SourceNovel & { totalPages: number }> {
    const $ = await this.loadPage(this.resolveUrl(path));
    const name = $('.wrap-detail h1.title').text().trim();
    if (!name) throw createPluginError(PluginError.NovelNotFound);
    const info = $('.wrap-detail .info p');
    const author = info
      .filter((_, el) => /^tác giả:/i.test($(el).text().trim()))
      .find('.rv-sr-a')
      .text()
      .trim();
    const genres = info
      .filter((_, el) => /^thể loại:/i.test($(el).text().trim()))
      .find('.rv-sr-a')
      .map((_, el) => $(el).text().trim())
      .get()
      .join(',');
    const state = info
      .filter((_, el) => /^trạng thái:/i.test($(el).text().trim()))
      .text()
      .toLowerCase();
    const summary = $('#more').parent();
    summary.find('#dots, #myBtn, script').remove();
    const cover = $('meta[property="og:image:url"], meta[property="og:image"]')
      .first()
      .attr('content');
    let totalPages = 1;
    $('a[href*="?page="]').each((_, el) => {
      const url = new URL($(el).attr('href')!, this.site);
      const page = Number(url.searchParams.get('page'));
      if (
        url.origin === this.site &&
        url.pathname.replace(/\/$/, '') === path.replace(/\/$/, '') &&
        Number.isSafeInteger(page)
      ) {
        totalPages = Math.max(totalPages, page);
      }
    });
    return {
      path,
      name,
      cover: cover ? new URL(cover, this.site).href : undefined,
      author: author || undefined,
      genres: genres || undefined,
      summary:
        summary.text().trim() ||
        $('meta[property="og:description"]').attr('content'),
      status: /hoàn thành|hoàn tất|full/.test(state)
        ? NovelStatus.Completed
        : state.includes('đang ra')
          ? NovelStatus.Ongoing
          : NovelStatus.Unknown,
      chapters: this.chapters($, path),
      totalPages,
    };
  }

  async parsePage(path: string, page: string): Promise<Plugin.SourcePage> {
    if (!/^[1-9]\d*$/.test(page)) return { chapters: [] };
    const url = new URL(this.resolveUrl(path));
    url.searchParams.set('page', page);
    return { chapters: this.chapters(await this.loadPage(url.href), path) };
  }

  async parseChapter(path: string): Promise<Plugin.ChapterContent> {
    const $ = await this.loadPage(this.resolveUrl(path));
    const content = $('.chapter-c').first();
    content.find('script, style, iframe, ins, form').remove();
    const html = content.html()?.trim();
    if (!html || !content.text().trim())
      throw createPluginError(PluginError.EmptyContent);
    return { state: 'ready', type: 'novel', html };
  }
}

export default new MeTruyenHotPlugin();
