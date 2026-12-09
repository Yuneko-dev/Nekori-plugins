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

const chaptersPerPage = 50;

type Book = {
  '@type': string;
  description?: string;
  author?: { name?: string };
  image?: string;
};

class TruyenDichPlugin extends NekoriPagePlugin {
  id = 'truyendich.space';
  name = 'Truyện Dịch AI';
  icon = 'icon.webp';
  site = 'https://truyendich.space';
  version = '1.1.0';
  filters = {
    category: {
      label: 'Danh mục',
      type: FilterTypes.Picker,
      value: '',
      options: [
        { label: 'Tất cả', value: '' },
        { label: 'Truyện Full', value: '/danh-sach/truyen-full' },
        { label: 'Tiên Hiệp', value: '/the-loai/tien-hiep' },
        { label: 'Kiếm Hiệp', value: '/the-loai/kiem-hiep' },
        { label: 'Ngôn Tình', value: '/the-loai/ngon-tinh' },
        { label: 'Đô Thị', value: '/the-loai/do-thi' },
        { label: 'Huyền Huyễn', value: '/the-loai/huyen-huyen' },
        { label: 'Khoa Huyễn', value: '/the-loai/khoa-huyen' },
        { label: 'Linh Dị', value: '/the-loai/linh-di' },
        { label: 'Đam Mỹ', value: '/the-loai/dam-my' },
      ],
    },
  } satisfies Filters;

  private async page(path: string, list = false) {
    const url = this.resolveUrl(path);
    const response = checkResponse(await fetchApi(url), { search: list });
    if (response.status === 404) return load('');
    const html = await response.text();
    assertNoChallenge(html, url, response.url);
    return load(html);
  }

  private async list(path: string): Promise<Plugin.NovelItem[]> {
    const $ = await this.page(path, true);
    const listing = $('main section h2')
      .filter((_, el) =>
        /^(?:Thư viện|Tất cả truyện)\s/i.test($(el).text().trim()),
      )
      .first()
      .closest('section');
    const novels = new Map<string, Plugin.NovelItem>();
    (listing.length ? listing : $('main'))
      .find('a[href^="/doc-truyen/"]')
      .each((_, el) => {
        const a = $(el);
        const path = new URL(a.attr('href')!, this.site).pathname;
        if (!/^\/doc-truyen\/[^/]+$/.test(path)) return;
        const img = a.find('img').first();
        const name = (
          a.find('h2,h3,h4').first().text() ||
          img.attr('alt') ||
          ''
        ).trim();
        if (!name || novels.has(path)) return;
        const src = img.attr('src');
        novels.set(path, {
          path,
          name,
          cover: src ? new URL(src, this.site).href : undefined,
        });
      });
    return [...novels.values()];
  }

  popularNovels(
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
        ? '/danh-sach/truyen-moi'
        : '/danh-sach/truyen-hot');
    return this.list(`${path}${pageNo > 1 ? `?page=${pageNo}` : ''}`);
  }

  searchNovels(searchTerm: string, pageNo: number) {
    const q = searchTerm.trim();
    return q
      ? this.list(
          `/tim-kiem?${new URLSearchParams({ q, page: String(pageNo) })}`,
        )
      : Promise.resolve([]);
  }

  private chapters($: ReturnType<typeof load>, path: string) {
    const section = $('main h2, div[hidden][id^="S:"] h2')
      .filter((_, el) => $(el).text().trim() === 'Danh sách chương')
      .closest('section')
      .first();
    const chapters = new Map<string, Plugin.ChapterItem>();
    section.find('a[href]').each((_, el) => {
      const a = $(el);
      const url = new URL(a.attr('href')!, this.site);
      if (
        url.origin !== this.site ||
        !url.pathname.startsWith(`${path}/`) ||
        !/\/chuong-\d+$/.test(url.pathname)
      )
        return;
      const number = Number(
        url.pathname.slice(url.pathname.lastIndexOf('-') + 1),
      );
      const title = a
        .find('span.truncate, h3.truncate, p.truncate')
        .first()
        .text()
        .trim();
      chapters.set(url.pathname, {
        name: title ? `Chương ${number}: ${title}` : `Chương ${number}`,
        path: url.pathname,
        chapterNumber: number,
      });
    });
    return [...chapters.values()];
  }

  private field($: ReturnType<typeof load>, name: string) {
    return $('main span')
      .filter((_, el) => $(el).text().trim() === name)
      .first()
      .parent()
      .next('p')
      .text()
      .trim();
  }

  private book($: ReturnType<typeof load>) {
    for (const el of $('script[type="application/ld+json"]').get()) {
      try {
        const book = JSON.parse($(el).text()) as Book | null;
        if (book?.['@type'] === 'Book') return book;
      } catch {
        continue;
      }
    }
  }

  async parseNovel(
    path: string,
  ): Promise<Plugin.SourceNovel & { totalPages: number }> {
    const $ = await this.page(path);
    const name = $('main h1').text().trim();
    if (!name) throw createPluginError(PluginError.NovelNotFound);
    const book = this.book($);
    const cover =
      book?.image ||
      $('meta[property="og:image"]').attr('content') ||
      $('img[src^="/anh-bia/"]').first().attr('src');
    const state = this.field($, 'Trạng thái');
    const chapters = this.chapters($, path);
    const count = Number(this.field($, 'Số chương').replace(/\D/g, ''));
    const genres = $('main a[href^="/the-loai/"]')
      .map((_, el) => $(el).text().trim())
      .get();
    return {
      path,
      name,
      author: book?.author?.name || this.field($, 'Tác giả') || undefined,
      summary:
        $('main div.prose').first().text().trim() ||
        book?.description ||
        undefined,
      cover: cover ? new URL(cover, this.site).href : undefined,
      genres: [...new Set(genres)].filter(Boolean).join(',') || undefined,
      status: /hoàn thành|hoàn tất/i.test(state)
        ? NovelStatus.Completed
        : /đang ra|đang cập nhật/i.test(state)
          ? NovelStatus.Ongoing
          : NovelStatus.Unknown,
      chapters,
      totalPages: Math.max(1, Math.ceil(count / chaptersPerPage)),
    };
  }

  async parsePage(path: string, page: string): Promise<Plugin.SourcePage> {
    if (!/^[1-9]\d*$/.test(page)) return { chapters: [] };
    const $ = await this.page(page === '1' ? path : `${path}/trang-${page}`);
    return { chapters: this.chapters($, path) };
  }

  async parseChapter(path: string): Promise<Plugin.ChapterContent> {
    const $ = await this.page(path);
    const content = $('#original-content-tab').first();
    content.find('script, style, form, iframe, ins').remove();
    const html = content.html()?.trim();
    if (!html || !content.text().trim())
      throw createPluginError(PluginError.EmptyContent);
    return { state: 'ready', type: 'novel', html };
  }
}

export default new TruyenDichPlugin();
