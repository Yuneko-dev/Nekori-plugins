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

type CatalogNovel = { name?: unknown; slug?: unknown; img?: unknown };

class WebNovelVNPlugin extends NekoriPagePlugin {
  id = 'webnovel.vn';
  name = 'WebNovel.vn';
  icon = 'icon.png';
  site = 'https://webnovel.vn';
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
        { label: 'Lịch Sử', value: 'lich-su' },
      ],
    },
    status: {
      label: 'Tình trạng',
      type: FilterTypes.Picker,
      value: '',
      options: [
        { label: 'Tất cả', value: '' },
        { label: 'Đã full', value: 'full' },
      ],
    },
  } satisfies Filters;

  private async read(path: string, listing = false) {
    const url = this.resolveUrl(path);
    const response = checkResponse(await fetchApi(url), { search: listing });
    if (response.status === 404) return load('');
    const html = await response.text();
    assertNoChallenge(html, url, response.url);
    return load(html);
  }

  private async list(path: string): Promise<Plugin.NovelItem[]> {
    const $ = await this.read(path, true);
    const novels = new Map<string, Plugin.NovelItem>();
    $('.catx-card__wrapper').each((_, el) => {
      const card = $(el);
      const title = card.find('.catx-card__title').first();
      const name = title.text().trim();
      const href =
        title.find('a[href]').first().attr('href') ??
        title.closest('a[href]').attr('href');
      if (!href || !name) return;
      const url = new URL(href, this.site);
      if (url.origin !== this.site || !/^\/[^/]+\/$/.test(url.pathname)) return;
      const img = card.find('img').first().attr('src');
      novels.set(url.pathname, {
        path: url.pathname,
        name,
        cover: img ? new URL(img, this.site).href : undefined,
      });
    });
    return [...novels.values()];
  }

  private async completedGenre(pageNo: number, genre: string) {
    const url = this.resolveUrl('/ajax');
    const response = checkResponse(
      await fetchApi(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: new URLSearchParams({
          page: String(pageNo),
          sort: 'full',
          slug: genre,
          type: 'cate_sort',
        }).toString(),
      }),
      { search: true },
    );
    if (response.status === 404) return [];
    const body = await response.text();
    assertNoChallenge(body, url, response.url);
    let data: unknown;
    try {
      data = (JSON.parse(body) as { data?: unknown } | null)?.data;
    } catch {
      throw createPluginError(PluginError.InvalidResponse);
    }
    if (!Array.isArray(data))
      throw createPluginError(PluginError.InvalidResponse);
    const novels = new Map<string, Plugin.NovelItem>();
    for (const novel of data as (CatalogNovel | null)[]) {
      const slug = novel?.slug;
      const name = typeof novel?.name === 'string' ? novel.name.trim() : '';
      if (typeof slug !== 'string' || !/^[a-z0-9-]+$/i.test(slug) || !name)
        continue;
      const path = `/${slug}/`;
      const image = novel?.img;
      novels.set(path, {
        path,
        name,
        cover:
          typeof image === 'string' && image.trim()
            ? new URL(image, 'https://cdn.webnovel.vn/img/nor/').href
            : undefined,
      });
    }
    return [...novels.values()];
  }

  popularNovels(
    pageNo: number,
    options: Plugin.PopularNovelsOptions<typeof this.filters>,
  ) {
    const selected = options.filters?.genre?.value;
    const genre = this.filters.genre.options.find(
      option => option.value === selected,
    )?.value;
    const completed = options.filters?.status?.value === 'full';
    if (genre && completed) return this.completedGenre(pageNo, genre);
    const section =
      genre ||
      (completed
        ? 'truyen-full'
        : options.showLatestNovels
          ? 'all'
          : 'truyen-duoc-xem-nhieu-nhat');
    return this.list(`/${section}/${pageNo > 1 ? `${pageNo}/` : ''}`);
  }

  searchNovels(searchTerm: string, pageNo: number) {
    const tukhoa = searchTerm.trim();
    return tukhoa && pageNo === 1
      ? this.list(`/tim-kiem/?${new URLSearchParams({ tukhoa })}`)
      : Promise.resolve([]);
  }

  private chapters(
    $: ReturnType<typeof load>,
    path: string,
  ): Plugin.ChapterItem[] {
    const chapters = new Map<string, Plugin.ChapterItem>();
    $('#chapterList a.chapter-item__link[href]').each((_, el) => {
      const a = $(el);
      const url = new URL(a.attr('href')!, this.site);
      if (
        url.origin !== this.site ||
        !url.pathname.startsWith(`${path}chuong-`)
      )
        return;
      const index = a.find('.chapter-item__index').text().trim();
      const title = a.find('.chapter-item__title').text().trim();
      const name =
        index && title
          ? `Chương ${index}: ${title}`
          : title || (index ? `Chương ${index}` : '');
      if (name) chapters.set(url.pathname, { path: url.pathname, name });
    });
    return [...chapters.values()];
  }

  async parseNovel(
    path: string,
  ): Promise<Plugin.SourceNovel & { totalPages: number }> {
    const $ = await this.read(path);
    const name = $('.book-detail__title').first().text().trim();
    if (!name) throw createPluginError(PluginError.NovelNotFound);
    const cover = $('.book-detail__cover img').first().attr('src');
    const state = $('.book-detail__status .status__text').text().trim();
    let totalPages = 1;
    $('#panel-chapters .chapters-pagination a[href]').each((_, el) => {
      const url = new URL($(el).attr('href')!, this.site);
      if (url.origin !== this.site || !url.pathname.startsWith(path)) return;
      const match = url.pathname.slice(path.length).match(/^(\d+)\/$/);
      if (match && Number.isSafeInteger(Number(match[1])))
        totalPages = Math.max(totalPages, Number(match[1]));
    });
    return {
      path,
      name,
      totalPages,
      cover: cover ? new URL(cover, this.site).href : undefined,
      author: $('.book-detail__author').first().text().trim() || undefined,
      genres:
        $('.book-detail__genres .genre')
          .map((_, el) => $(el).text().trim())
          .get()
          .join(',') || undefined,
      summary:
        $('#panel-summary .book-detail__summary').first().text().trim() ||
        undefined,
      status: /đã hoàn|hoàn thành|full/i.test(state)
        ? NovelStatus.Completed
        : /đang (ra|cập nhật|dịch)/i.test(state)
          ? NovelStatus.Ongoing
          : NovelStatus.Unknown,
      chapters: this.chapters($, path),
    };
  }

  async parsePage(path: string, page: string): Promise<Plugin.SourcePage> {
    if (!/^[1-9]\d*$/.test(page)) return { chapters: [] };
    const $ = await this.read(page === '1' ? path : `${path}${page}/`, true);
    return { chapters: this.chapters($, path) };
  }

  async parseChapter(path: string): Promise<Plugin.ChapterContent> {
    const $ = await this.read(path);
    const content = $('#chapter-c').first();
    if (content.find('.unlock__chapter').length) {
      throw createPluginError(PluginError.AuthRequired, {
        message: 'Chương này cần được mở khóa trên WebNovel.vn.',
        url: this.resolveUrl(path),
      });
    }
    content.find('.bastorypush, script, style, form, iframe, ins').remove();
    const html = content.html()?.trim();
    if (!html || !content.text().trim())
      throw createPluginError(PluginError.EmptyContent);
    return { state: 'ready', type: 'novel', html };
  }
}

export default new WebNovelVNPlugin();
