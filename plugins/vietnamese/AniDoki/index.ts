import { fetchApi } from '@libs/fetch';
import { type Filters, FilterTypes } from '@libs/filterInputs';
import { NekoriBasePlugin } from '@nekori/plugin';
import { ContentType, ContentWarning } from '@nekori/pluginMetadata';

import type { Plugin } from '@/types/plugin';

type Anime = {
  id: string;
  title: string | { vietnamese?: string; english?: string; romaji?: string };
  coverImage?: string;
  description?: string;
  genres?: string[];
  episodes?: { number: number; title?: string }[];
};
type Result<T> = {
  success?: boolean;
  message?: string;
  data: T;
  pagination?: { hasMore?: boolean; totalPages?: number };
};

class AniDoki extends NekoriBasePlugin {
  id = 'anidoki';
  name = 'AniDoki';
  site = 'https://anidoki.com';
  icon = 'icon.png';
  version = '1.0.0';
  customJS = 'player.js';
  contentType = ContentType.VIDEO;
  contentWarning = ContentWarning.MIXED;
  filters = {
    category: {
      type: FilterTypes.Picker,
      label: 'Danh sách',
      value: '',
      options: [
        { label: 'Mặc định', value: '' },
        { label: 'Mới cập nhật', value: 'recently-updated' },
        { label: 'Thịnh hành', value: 'trending' },
        { label: 'Phim lẻ', value: 'movies' },
      ],
    },
    genre: {
      type: FilterTypes.Picker,
      label: 'Thể loại',
      value: '',
      options: [
        { label: 'Tất cả', value: '' },
        { label: 'Hành động', value: 'hanh-dong' },
        { label: 'Phiêu lưu', value: 'phieu-luu' },
        { label: 'Hài hước', value: 'hai-huoc' },
        { label: 'Học đường', value: 'hoc-duong' },
        { label: 'Tình cảm', value: 'tinh-cam' },
        { label: 'Kinh dị', value: 'kinh-di' },
        { label: 'Thể thao', value: 'the-thao' },
        { label: 'Võ thuật', value: 'vo-thuat' },
        { label: 'Bí ẩn', value: 'bi-an' },
        { label: 'Fantasy', value: 'fantasy' },
        { label: 'Isekai', value: 'isekai' },
      ],
    },
  } satisfies Filters;

  private absolute(path: string) {
    return new URL(path, this.site).toString();
  }

  private async json<T>(
    path: string,
    init?: Parameters<typeof fetchApi>[1],
  ): Promise<T> {
    const response = await fetchApi(this.absolute(path), {
      ...init,
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Referer: this.site + '/',
        Origin: this.site,
      },
    });
    if (!response.ok) throw new Error(`AniDoki HTTP ${response.status}`);
    const data = await response.json();
    if (data.success === false)
      throw new Error(data.message || 'AniDoki request failed');
    return data;
  }

  private title(anime: Anime) {
    return typeof anime.title === 'string'
      ? anime.title
      : anime.title.vietnamese ||
          anime.title.english ||
          anime.title.romaji ||
          anime.id;
  }

  private async list(path: string, page: number) {
    const result = await this.json<Result<Anime[]>>(path);
    if (page > 1 && result.pagination?.totalPages === 1) return [];
    return (result.data || []).map(anime => ({
      path: anime.id,
      name: this.title(anime),
      cover: anime.coverImage,
    }));
  }

  async popularNovels(
    page: number,
    {
      filters,
      showLatestNovels,
    }: Plugin.PopularNovelsOptions<typeof this.filters>,
  ): Promise<Plugin.NovelItem[]> {
    const genre = filters?.genre?.value;
    const category =
      filters?.category?.value ||
      (showLatestNovels ? 'recently-updated' : 'trending');
    return this.list(
      genre
        ? `/api/anime/by-genres?categories=${encodeURIComponent(genre)}&page=${page}&limit=24`
        : `/api/anime/${category}?page=${page}&limit=24`,
      page,
    );
  }

  searchNovels(query: string, page: number): Promise<Plugin.NovelItem[]> {
    return query.trim()
      ? this.list(
          `/api/search?q=${encodeURIComponent(query.trim())}&page=${page}`,
          page,
        )
      : Promise.resolve([]);
  }

  async parseNovel(path: string): Promise<Plugin.SourceNovel> {
    const { data: anime } = await this.json<Result<Anime>>(
      `/api/anime/${encodeURIComponent(path)}`,
    );
    return {
      path,
      name: this.title(anime),
      cover: anime.coverImage,
      summary: anime.description,
      genres: anime.genres?.join(', '),
      chapters: (anime.episodes || [])
        .slice()
        .sort((a, b) => a.number - b.number)
        .map(episode => ({
          name: `Tập ${episode.number}${episode.title && episode.title !== String(episode.number).padStart(2, '0') ? ': ' + episode.title : ''}`,
          path: `/api/anime/${encodeURIComponent(path)}?ep=${episode.number}`,
          chapterNumber: episode.number,
        })),
    };
  }

  async parseChapter(path: string): Promise<Plugin.ChapterContent> {
    const match = path.match(/^\/api\/anime\/([^/?]+)\?ep=(\d+(?:\.\d+)?)$/);
    if (!match) throw new Error('Invalid AniDoki episode');
    const data = await this.json<{
      stream_url?: string;
      type?: string;
      subtitles?: { label?: string; file: string }[];
    }>('/api/watch/sources', {
      method: 'POST',
      body: JSON.stringify({
        anime_id: decodeURIComponent(match[1]),
        episode_number: Number(match[2]),
        language: 'Vietsub',
        provider: 'AniDoki',
      }),
    });
    if (!data.stream_url) throw new Error('AniDoki returned no stream');
    const escape = (value: string) =>
      value.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
    const subtitles = (data.subtitles || [])
      .filter(sub => sub.file)
      .map(sub => ({
        url: this.absolute(sub.file),
        label: sub.label || 'Subtitle',
      }));
    return {
      state: 'ready',
      type: 'video',
      noCache: true,
      noPrefetch: true,
      html: [
        '<meta name="nekori-video-mode" content="direct">',
        `<meta name="nekori-video-type" content="${/hls|m3u8/i.test(data.type || '') || /\.m3u8(?:\?|$)/i.test(data.stream_url) ? 'm3u8' : 'video-file'}">`,
        `<meta name="nekori-video-url" content="${escape(this.absolute(data.stream_url))}">`,
        `<meta name="anidoki-subtitles" content="${escape(JSON.stringify(subtitles))}">`,
      ].join('\n'),
    };
  }

  resolveUrl(path: string) {
    return path.startsWith('/api/')
      ? this.absolute(path)
      : `${this.site}/anime/${encodeURIComponent(path)}`;
  }
}

export default new AniDoki();
