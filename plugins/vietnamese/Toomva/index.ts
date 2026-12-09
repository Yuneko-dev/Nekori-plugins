import { fetchApi } from '@libs/fetch';
import { type Filters, FilterTypes } from '@libs/filterInputs';
import {
  assertNoChallenge,
  checkResponse,
  createPluginError,
  PluginError,
} from '@libs/pluginError';
import { NekoriBasePlugin } from '@nekori/plugin';
import { ContentType } from '@nekori/pluginMetadata';
import { encodeHtmlEntities } from '@nekori/utils';
import { type CheerioAPI, load } from 'cheerio';

import type { Plugin } from '@/types/plugin';

const SITE = 'https://toomva.com';
const LESSON_PATH = /^\/video\/[\w.%-]+=\d+$/;
const CATEGORIES = [
  { label: 'Video Học tiếng Anh', value: '/Video-Hoc-Tieng-Anh/c=45' },
  { label: 'Luyện nghe tiếng Anh', value: '/Luyen-nghe-tieng-Anh/c=46' },
  { label: 'Tiếng Anh giao tiếp', value: '/Tieng-Anh-giao-tiep/c=31' },
  { label: 'Học phát âm tiếng Anh', value: '/Hoc-phat-am-tieng-Anh/c=48' },
];

function publicUrl(raw?: string): URL | undefined {
  if (!raw?.trim()) return;
  try {
    const url = new URL(raw, SITE);
    if (url.protocol === 'https:' && !url.username && !url.password) return url;
  } catch {
    return;
  }
}

function lessonPath(raw?: string): string | undefined {
  const url = publicUrl(raw);
  if (url?.origin !== SITE || !LESSON_PATH.test(url.pathname)) return;
  try {
    if (!/[\\/?#%\s]/.test(decodeURIComponent(url.pathname.slice(7))))
      return url.pathname;
  } catch {
    return;
  }
}

function hostedUrl(raw?: string) {
  const url = publicUrl(raw);
  return url && [SITE, 'https://cloud1.toomva.net'].includes(url.origin)
    ? url.href
    : undefined;
}

function categoryFrom(raw?: string) {
  const url = publicUrl(raw);
  if (url?.origin === SITE)
    return CATEGORIES.find(category => category.value === url.pathname);
}

function listLessons(
  $: CheerioAPI,
  options: { category?: string; sortByViews?: boolean } = {},
): Plugin.NovelItem[] {
  const entries = new Map<string, { item: Plugin.NovelItem; views: number }>();
  $('.grid-search-video').each((_, element) => {
    const card = $(element);
    const link = card.find('a[title][href*="/video/"]').first();
    const name = link.attr('title')?.trim();
    const path = lessonPath(link.attr('href'));
    const cover = hostedUrl(
      card.find('.search-video-img img').first().attr('src'),
    );
    const categoryLink = card
      .find('.search-view-time a[href]')
      .first()
      .attr('href');
    const category = categoryLink
      ? categoryFrom(categoryLink)?.value
      : options.category;
    if (!path || !name || !cover || !category || entries.has(path)) return;
    if (options.category && category !== options.category) return;
    const count = card
      .find('.search-view-time')
      .text()
      .match(/([\d.,]+)\s*lượt xem/i);
    entries.set(path, {
      item: { name, path, cover },
      views: count ? Number(count[1].replace(/\D/g, '')) : 0,
    });
  });
  const results = [...entries.values()];
  if (options.sortByViews) results.sort((a, b) => b.views - a.views);
  return results.map(result => result.item);
}

class Toomva extends NekoriBasePlugin {
  id = 'toomva.com';
  name = 'Toomva';
  icon = 'icon.png';
  site = SITE;
  version = '1.0.0';
  contentType = ContentType.VIDEO;
  minApiVersion = 2;

  filters = {
    category: {
      type: FilterTypes.Picker,
      label: 'Chủ đề học',
      value: CATEGORIES[0].value,
      options: CATEGORIES,
    },
  } satisfies Filters;

  private async readPage(path: string) {
    const url = this.site + path;
    const response = checkResponse(await fetchApi(url));
    const html = await response.text();
    assertNoChallenge(html, url, response.url);
    if (response.url && new URL(response.url).origin !== this.site)
      throw createPluginError(PluginError.InvalidResponse);
    return load(html);
  }

  async popularNovels(
    page: number,
    options: Plugin.PopularNovelsOptions<typeof this.filters>,
  ) {
    if (!Number.isSafeInteger(page) || page < 1) return [];
    const category =
      CATEGORIES.find(
        value => value.value === options.filters?.category?.value,
      ) ?? CATEGORIES[0];
    const suffix = page === 1 ? '' : `?page=${page}`;
    return listLessons(await this.readPage(category.value + suffix), {
      category: category.value,
      sortByViews: !options.showLatestNovels,
    });
  }

  async searchNovels(searchTerm: string, page: number) {
    const s = searchTerm.trim();
    if (!s || page !== 1) return [];
    const query = new URLSearchParams({ s, search_learn: '1' });
    return listLessons(await this.readPage(`/search/video?${query}`));
  }

  private async readLesson(path: string) {
    if (lessonPath(path) !== path)
      throw createPluginError(PluginError.NotFound);
    const $ = await this.readPage(path);
    const name = $('h1').first().text().trim();
    const category = categoryFrom(
      $('.vide-cate-single a[href]').first().attr('href'),
    );
    const canonical = $('meta[property="og:url"]').attr('content');
    if (!name || canonical !== this.site + path || !category)
      throw createPluginError(PluginError.NotFound);
    const video = $('.mediaplayer video.videoplayer').first();
    const sources = video
      .find('source[src]')
      .map((_, element) => $(element).attr('src'))
      .get();
    if (!sources.some(src => hostedUrl(src))) {
      throw createPluginError(PluginError.NotFound, {
        message: 'Không có trình phát Toomva công khai cho bài học này.',
      });
    }
    return {
      name,
      cover: hostedUrl($('meta[property="og:image"]').attr('content')),
      summary: $('meta[property="og:description"]').attr('content'),
      genres: category.label,
    };
  }

  async parseNovel(path: string): Promise<Plugin.SourceNovel> {
    const lesson = await this.readLesson(path);
    return {
      ...lesson,
      path,
      chapters: [{ path, name: lesson.name, chapterNumber: 1 }],
    };
  }

  async parseChapter(path: string): Promise<Plugin.ChapterContent> {
    await this.readLesson(path);
    const url = encodeHtmlEntities(this.site + path);
    return {
      state: 'ready',
      type: 'video',
      noCache: true,
      noPrefetch: true,
      html: [
        '<meta name="nekori-video-mode" content="direct">',
        '<meta name="nekori-video-type" content="iframe">',
        `<meta name="nekori-video-url" content="${url}">`,
      ].join('\n'),
    };
  }
}

export default new Toomva();
