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

const TITLE_PATH = /^\/vi\/drama\/([\w.%-]+-\d+)$/;
const EPISODE_PATH = /^\/vi\/episode\/([\w.%-]+-\d+)-([1-9]\d*)$/;
const CARDS = '.drama-card, .cards-list-card, .search-card';

function matchPath(path: string | undefined, pattern: RegExp) {
  const match = path?.match(pattern);
  if (!match) return;
  try {
    if (!/[\\/?#%\s]/.test(decodeURIComponent(match[1]))) return match;
  } catch {
    return;
  }
}

function coverUrl(value?: string) {
  return value?.startsWith('https://') ? value : undefined;
}

function freeEpisodes($: CheerioAPI, slug: string): Plugin.ChapterItem[] {
  const episodes = new Map<number, Plugin.ChapterItem>();
  $('a.all-episodes-list-item:not(.locked)').each((_, element) => {
    const link = $(element);
    const path = link.attr('href');
    const match = matchPath(path, EPISODE_PATH);
    if (!path || match?.[1] !== slug || link.find('.lock-icon').length) return;
    const chapterNumber = Number(match[2]);
    if (!Number.isSafeInteger(chapterNumber)) return;
    episodes.set(chapterNumber, {
      name: `Tập ${chapterNumber}`,
      path,
      chapterNumber,
    });
  });
  return [...episodes.values()].sort(
    (a, b) => a.chapterNumber! - b.chapterNumber!,
  );
}

class ShortMax extends NekoriBasePlugin {
  id = 'shorttv.live';
  name = 'ShortMax';
  icon = 'icon.png';
  site = 'https://www.shorttv.live';
  version = '1.0.0';
  contentType = ContentType.VIDEO;
  minApiVersion = 2;

  filters = {
    genre: {
      type: FilterTypes.Picker,
      label: 'Thể loại',
      value: '',
      options: [
        { label: 'Tất cả', value: '' },
        { label: 'Hiện đại', value: 'hiện-đại-200052' },
        { label: 'Cổ đại', value: 'cổ-đại-200053' },
        { label: 'Tương lai', value: 'tương-lai-200054' },
        { label: 'Em bé dễ thương', value: 'em-bé-dễ-thương-200055' },
        { label: 'Tình yêu ngược', value: 'tình-yêu-ngược-200056' },
        { label: 'Cưới trước yêu sau', value: 'cưới-trước-yêu-sau-200057' },
        { label: 'Kết hôn thế thân', value: 'kết-hôn-thế-thân-200059' },
        { label: 'Thế thân', value: 'thế-thân-200060' },
      ],
    },
  } satisfies Filters;

  private async readPage(path: string) {
    const url = this.site + path;
    const response = checkResponse(await fetchApi(url));
    const body = await response.text();
    assertNoChallenge(body, url, response.url);
    if (response.url && new URL(response.url).origin !== this.site)
      throw createPluginError(PluginError.InvalidResponse);
    return load(body);
  }

  private items($: CheerioAPI, cards: ReturnType<CheerioAPI>) {
    const items = new Map<string, Plugin.NovelItem>();
    cards.each((_, element) => {
      const card = $(element);
      const title = card.find('a[href^="/vi/drama/"]').first();
      const path = title.attr('href');
      const name = title.text().trim();
      if (!name || !path || !matchPath(path, TITLE_PATH)) return;
      items.set(path, {
        path,
        name,
        cover: coverUrl(card.find('img').first().attr('src')),
      });
    });
    return [...items.values()];
  }

  async popularNovels(
    page: number,
    options: Plugin.PopularNovelsOptions<typeof this.filters>,
  ) {
    if (!Number.isSafeInteger(page) || page < 1) return [];
    const genre = this.filters.genre.options.find(
      option => option.value === options.filters?.genre?.value,
    )?.value;
    if (genre) {
      const path = `/vi/genres/${encodeURIComponent(genre)}${page === 1 ? '' : `/${page}`}`;
      const $ = await this.readPage(path);
      if ($('link[rel="canonical"]').attr('href') !== this.site + path)
        return [];
      return this.items($, $('.dramas-section').find(CARDS));
    }
    if (page !== 1) return [];
    const $ = await this.readPage('/vi');
    const heading = options.showLatestNovels
      ? 'phát hành mới'
      : 'phổ biến nhất';
    const shelf = $('.section-header h2')
      .filter((_, element) =>
        $(element).text().trim().toLowerCase().startsWith(heading),
      )
      .first()
      .closest('.section');
    if (!shelf.length) throw createPluginError(PluginError.InvalidResponse);
    return this.items($, shelf.find(CARDS));
  }

  async searchNovels(searchTerm: string, page: number) {
    const query = searchTerm.trim();
    if (page !== 1 || !query || query === '.' || query === '..') return [];
    const $ = await this.readPage(`/vi/search/${encodeURIComponent(query)}`);
    if (!$('main .search-container').length)
      throw createPluginError(PluginError.InvalidResponse);
    return this.items($, $('main .search-results-grid .search-card'));
  }

  async parseNovel(path: string): Promise<Plugin.SourceNovel> {
    const match = matchPath(path, TITLE_PATH);
    if (!match) throw createPluginError(PluginError.NotFound);
    const $ = await this.readPage(path);
    const name = $('h1').first().text().trim();
    if (!name || $('link[rel="canonical"]').attr('href') !== this.site + path)
      throw createPluginError(PluginError.InvalidResponse);
    const chapters = freeEpisodes($, match[1]);
    if (!chapters.length)
      throw createPluginError(PluginError.NotFound, {
        message: 'Không có tập miễn phí.',
      });
    const genres = new Set(
      $('a.tag[href^="/vi/genres/"]')
        .map((_, element) => $(element).text().trim())
        .get()
        .filter(Boolean),
    );
    return {
      name,
      path,
      chapters,
      cover: coverUrl($('meta[property="og:image"]').attr('content')),
      summary: $('meta[property="og:description"]').attr('content'),
      genres: [...genres].join(',') || undefined,
    };
  }

  async parseChapter(path: string): Promise<Plugin.ChapterContent> {
    const match = matchPath(path, EPISODE_PATH);
    if (!match) throw createPluginError(PluginError.NotFound);
    const $ = await this.readPage(path);
    if ($('link[rel="canonical"]').attr('href') !== this.site + path)
      throw createPluginError(PluginError.NotFound);
    if (!freeEpisodes($, match[1]).some(episode => episode.path === path))
      throw createPluginError(PluginError.AuthRequired, {
        message: 'Tập này không còn miễn phí.',
      });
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

export default new ShortMax();
