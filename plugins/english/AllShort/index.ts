import { fetchApi } from '@libs/fetch';
import { type Filters, FilterTypes } from '@libs/filterInputs';
import { NekoriBasePlugin } from '@nekori/plugin';
import { ContentType, ContentWarning } from '@nekori/pluginMetadata';

import type { Plugin } from '@/types/plugin';

type Drama = {
  slug: string;
  title: string;
  poster?: string;
  synopsis?: string;
  genres?: { name: string }[];
  episodes?: { id: number; number: number; title?: string }[];
};

class AllShort extends NekoriBasePlugin {
  id = 'allshort';
  name = 'All Short (AnyDrama)';
  site = 'https://any-drama.com';
  icon = 'icon.png';
  version = '1.0.0';
  customJS = 'player.js';
  contentType = ContentType.VIDEO;
  contentWarning = ContentWarning.MIXED;
  private api = 'https://api.any-drama.com';
  filters = {
    genre: {
      type: FilterTypes.Picker,
      label: 'Genre',
      value: '',
      options: [
        { label: 'All', value: '' },
        { label: 'Romance', value: 'romance' },
        { label: 'Revenge', value: 'revenge' },
        { label: 'Fantasy', value: 'fantasy' },
        { label: 'Hidden Identity', value: 'hidden-identity' },
        { label: 'Billionaire', value: 'billionaire' },
        { label: 'Family', value: 'family-drama' },
        { label: 'Historical', value: 'historical' },
        { label: 'Comedy', value: 'comedy' },
        { label: 'Action', value: 'action' },
        { label: 'Mystery', value: 'mystery' },
      ],
    },
    provider: {
      type: FilterTypes.Picker,
      label: 'Provider',
      value: '',
      options: [
        { label: 'All', value: '' },
        ...[
          'netshort',
          'dramabox',
          'pinedrama',
          'reelshort',
          'freereels',
          'goodshort',
          'shortmax',
          'flextv',
        ].map(value => ({ label: value, value })),
      ],
    },
  } satisfies Filters;

  private async json<T>(path: string): Promise<T> {
    const response = await fetchApi(this.api + path, {
      headers: {
        Accept: 'application/json',
        Origin: this.site,
        Referer: this.site + '/en/',
      },
    });
    if (!response.ok) throw new Error(`AnyDrama HTTP ${response.status}`);
    return response.json();
  }

  private async list(
    page: number,
    params: Record<string, string>,
  ): Promise<Plugin.NovelItem[]> {
    if (!Number.isInteger(page) || page < 1) return [];
    const query = new URLSearchParams({
      limit: '30',
      offset: String((page - 1) * 30),
      ui: 'en',
      ...params,
    });
    const data = await this.json<{ items?: Drama[]; dramas?: Drama[] }>(
      `/api/catalog/dramas?${query}`,
    );
    return (data.items || data.dramas || [])
      .filter(item => item.slug && item.title)
      .map(item => ({ name: item.title, path: item.slug, cover: item.poster }));
  }

  async popularNovels(
    page: number,
    {
      filters,
      showLatestNovels,
    }: Plugin.PopularNovelsOptions<typeof this.filters>,
  ) {
    return this.list(page, {
      ...(showLatestNovels ? {} : { sort: 'popular' }),
      ...(filters?.genre.value ? { genre: filters.genre.value } : {}),
      ...(filters?.provider.value ? { provider: filters.provider.value } : {}),
    });
  }

  async searchNovels(query: string, page: number) {
    return query.trim() ? this.list(page, { q: query.trim() }) : [];
  }

  async parseNovel(path: string): Promise<Plugin.SourceNovel> {
    const drama = await this.json<Drama>(
      `/api/catalog/dramas/${encodeURIComponent(path)}?ui=en`,
    );
    return {
      path,
      name: drama.title || path,
      cover: drama.poster,
      summary: drama.synopsis,
      genres: drama.genres?.map(genre => genre.name).join(', '),
      chapters: (drama.episodes || [])
        .filter(episode => episode.id)
        .sort((a, b) => a.number - b.number)
        .map(episode => ({
          name: episode.title || `Episode ${episode.number}`,
          path: `/api/play/${episode.id}`,
          chapterNumber: episode.number,
        })),
    };
  }

  async parseChapter(path: string): Promise<Plugin.ChapterContent> {
    if (!/^\/api\/play\/\d+$/.test(path))
      throw new Error('Invalid episode path');
    const data = await this.json<{
      url?: string;
      format?: string;
      subtitles?: { url?: string; lang?: string }[];
    }>(path);
    if (!data.url || !/^https?:\/\//i.test(data.url))
      throw new Error('No playable stream returned');
    const escape = (value: string) =>
      value.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
    const tracks = (data.subtitles || [])
      .filter(track => track.url && /^https?:\/\//i.test(track.url))
      .map(track => ({
        url: track.url,
        label: track.lang || 'Subtitle',
        lang: track.lang,
      }));
    return {
      state: 'ready',
      type: 'video',
      noCache: true,
      noPrefetch: true,
      html: [
        '<meta name="nekori-video-mode" content="direct">',
        `<meta name="nekori-video-type" content="${/hls|m3u8/i.test(data.format || '') ? 'm3u8' : 'video-file'}">`,
        `<meta name="nekori-video-url" content="${escape(data.url)}">`,
        `<meta name="allshort-subtitles" content="${escape(JSON.stringify(tracks))}">`,
      ].join('\n'),
    };
  }

  resolveUrl(path: string) {
    return path.startsWith('/api/play/')
      ? this.api + path
      : `${this.site}/en/watch/${encodeURIComponent(path)}`;
  }
}

export default new AllShort();
