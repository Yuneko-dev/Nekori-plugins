import { fetchApi } from '@libs/fetch';
import { type Filters, FilterTypes } from '@libs/filterInputs';
import {
  assertNoChallenge,
  checkResponse,
  createPluginError,
  PluginError,
} from '@libs/pluginError';
import { NekoriBasePlugin } from '@nekori/plugin';
import { load } from 'cheerio';

import type { Plugin } from '@/types/plugin';

const searchKey = (text: string) =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/\s+/g, ' ')
    .trim();

class LMVNPlugin extends NekoriBasePlugin {
  id = 'lmvn.com';
  name = 'LMVN';
  icon = 'icon.png';
  site = 'https://lmvn.com/truyen';
  version = '1.1.0';
  filters = {
    category: {
      label: 'Danh mục',
      type: FilterTypes.Picker,
      value: '2',
      options: [
        { label: 'Truyện Dài', value: '2' },
        { label: 'Truyện Ngắn', value: '1' },
        { label: 'Lịch Sử', value: '4' },
        { label: 'Cổ Tích', value: '5' },
        { label: 'Kiếm Hiệp', value: '6' },
        { label: 'Khoa Học', value: '9' },
        { label: 'Trinh Thám, Hình Sự', value: '12' },
        { label: 'Tiểu Thuyết', value: '23' },
      ],
    },
  } satisfies Filters;

  private async readPage(url: string) {
    const response = checkResponse(await fetchApi(url));
    const html = await response.text();
    assertNoChallenge(html, url, response.url);
    return load(html);
  }

  private postPath(href?: string) {
    if (!href) return undefined;
    const url = new URL(href, `${this.site}/`);
    if (
      `${url.origin}${url.pathname}` !== `${this.site}/index.php` ||
      url.searchParams.get('func') !== 'viewpost'
    )
      return undefined;
    const id = url.searchParams.get('id');
    const section = url.searchParams.get('ssid');
    if (!id || !/^[a-z\d]+$/i.test(id) || (section && !/^\d+$/.test(section)))
      return undefined;
    return `/index.php?func=viewpost&id=${id}${section ? `&ssid=${section}` : ''}`;
  }

  private readList($: ReturnType<typeof load>): Plugin.NovelItem[] {
    const novels = new Map<string, Plugin.NovelItem>();
    $('td.ucell a[href*="func=viewpost"]').each((_, el) => {
      const link = $(el);
      const path = this.postPath(link.attr('href'));
      const name = link.text().trim();
      const category = link
        .closest('tr')
        .find('a[href*="cat="]')
        .last()
        .attr('href');
      const categoryId =
        category && new URL(category, `${this.site}/`).searchParams.get('cat');
      if (
        path &&
        !path.includes('&ssid=') &&
        name &&
        !['25', '29', '30', '32'].includes(categoryId || '')
      ) {
        novels.set(path, { name, path });
      }
    });
    return [...novels.values()];
  }

  private async list(pageNo: number, sortby: 'postdate' | 'views', cat = '2') {
    const params = new URLSearchParams({
      func: 'main',
      cat,
      sortby,
      sorttype: 'desc',
      page: String(pageNo),
    });
    return this.readList(
      await this.readPage(`${this.site}/index.php?${params}`),
    );
  }

  popularNovels(
    pageNo: number,
    options: Plugin.PopularNovelsOptions<typeof this.filters>,
  ) {
    const cat = options.filters?.category?.value;
    const category = this.filters.category.options.find(
      option => option.value === cat,
    );
    return this.list(
      pageNo,
      options.showLatestNovels ? 'postdate' : 'views',
      category?.value,
    );
  }

  async searchNovels(searchTerm: string, pageNo: number) {
    const query = searchKey(searchTerm);
    if (!query || pageNo !== 1) return [];
    // Site search returns unrelated pages. Match titles in the first catalog pages instead.
    const lists = await Promise.all([
      this.list(1, 'views'),
      this.list(1, 'postdate'),
    ]);
    const matches = new Map<string, Plugin.NovelItem>();
    for (const novel of lists.flat()) {
      if (searchKey(novel.name).includes(query)) matches.set(novel.path, novel);
    }
    return [...matches.values()];
  }

  async parseNovel(path: string): Promise<Plugin.SourceNovel> {
    const $ = await this.readPage(this.resolveUrl(path));
    const title = $('title')
      .text()
      .replace(/\s+-\s+Truyen\.com\s*$/i, '')
      .trim()
      .split(' - ');
    const author = title.length > 1 ? title.pop()?.trim() : undefined;
    const name = title.join(' - ').trim();
    const content = $('#id8r63');
    if (!name || !content.length)
      throw createPluginError(PluginError.NovelNotFound);
    const chapters = new Map<string, Plugin.ChapterItem>();
    const novelId = new URL(this.resolveUrl(path)).searchParams.get('id');
    $('.id8673 a[href*="ssid="]').each((_, el) => {
      const link = $(el);
      const chapterPath = this.postPath(link.attr('href'));
      const name = link.text().trim();
      if (
        chapterPath &&
        name &&
        new URL(this.resolveUrl(chapterPath)).searchParams.get('id') === novelId
      ) {
        chapters.set(chapterPath, { name, path: chapterPath });
      }
    });
    return {
      path,
      name,
      author,
      summary:
        $('meta[name="description"]').attr('content')?.trim() || undefined,
      chapters: chapters.size ? [...chapters.values()] : [{ name, path }],
    };
  }

  async parseChapter(path: string): Promise<Plugin.ChapterContent> {
    const url = this.resolveUrl(path);
    const $ = await this.readPage(url);
    const content = $(
      '#id8r63 > div[style*="padding"], #id8r63 > font',
    ).first();
    content.find('script, style, iframe, form, ins').remove();
    content.find('img[src]').each((_, el) => {
      const img = $(el);
      const src = new URL(img.attr('src')!, url);
      if (/^https?:$/.test(src.protocol)) img.attr('src', src.href);
    });
    const html = content.html()?.trim();
    if (!html || (!content.text().trim() && !content.find('img').length))
      throw createPluginError(PluginError.EmptyContent);
    return { state: 'ready', type: 'novel', html };
  }
}

export default new LMVNPlugin();
