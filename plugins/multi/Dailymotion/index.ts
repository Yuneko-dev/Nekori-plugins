import { fetchApi } from '@libs/fetch';
import { type Filters, FilterTypes } from '@libs/filterInputs';
import {
  checkResponse,
  createPluginError,
  PluginError,
} from '@libs/pluginError';
import { storage } from '@libs/storage';
import { NekoriBasePlugin } from '@nekori/plugin';
import { ContentType } from '@nekori/pluginMetadata';
import { encodeHtmlEntities } from '@nekori/utils';

import type { Plugin } from '@/types/plugin';

const API = 'https://api.dailymotion.com';
const PLAYER = 'https://geo.dailymotion.com';
const LIST_FIELDS =
  'id,title,thumbnail_480_url,language,published,private,explicit,allow_embed,owner.verified';
const DETAIL_FIELDS = `${LIST_FIELDS},description,channel.name,owner.screenname`;
const MAX_PAGE = 100;
const DEFAULT_LANGUAGE = 'vi';
const LANGUAGES = [
  { label: 'Tiếng Việt', value: DEFAULT_LANGUAGE },
  { label: 'English', value: 'en' },
  { label: 'Français', value: 'fr' },
  { label: 'Español', value: 'es' },
  { label: 'Bahasa Indonesia', value: 'id' },
  { label: '日本語', value: 'ja' },
  { label: '한국어', value: 'ko' },
  { label: 'All languages', value: 'all' },
];

type Video = {
  id: string;
  title: string;
  thumbnail_480_url?: string | null;
  language: string;
  published: boolean;
  private: boolean;
  explicit: boolean;
  allow_embed: boolean;
  'owner.verified': boolean;
  'owner.screenname'?: string | null;
  'channel.name'?: string | null;
  description?: string | null;
};

function playableItem(video: Video | null): Plugin.NovelItem | undefined {
  if (
    !video ||
    !/^x[a-z0-9]+$/.test(video.id) ||
    video.published !== true ||
    video.private !== false ||
    video.explicit !== false ||
    video.allow_embed !== true ||
    video['owner.verified'] !== true
  ) {
    return;
  }
  const name = video.title?.trim();
  if (!name) return;
  const cover = video.thumbnail_480_url?.startsWith('https://')
    ? video.thumbnail_480_url
    : undefined;
  return { name, path: `/video/${video.id}`, cover };
}

class DailymotionPlugin extends NekoriBasePlugin {
  id = 'dailymotion.com';
  name = 'Dailymotion';
  icon = 'icon.png';
  site = 'https://www.dailymotion.com';
  version = '1.1.0';
  minApiVersion = 2;
  contentType = ContentType.VIDEO;

  filters = {
    category: {
      type: FilterTypes.Picker,
      label: 'Thể loại',
      value: '',
      options: [
        { label: 'Tất cả', value: '' },
        { label: 'Phim', value: 'shortfilms' },
        { label: 'Truyền hình', value: 'tv' },
        { label: 'Giải trí', value: 'fun' },
        { label: 'Âm nhạc', value: 'music' },
        { label: 'Thể thao', value: 'sport' },
        { label: 'Tin tức', value: 'news' },
      ],
    },
  } satisfies Filters;

  pluginSettings: Plugin.PluginSettings = {
    playerId: { label: 'Player ID từ Dailymotion Studio', value: '' },
    videoLanguage: {
      type: 'Select',
      label: 'Video language',
      value: DEFAULT_LANGUAGE,
      options: LANGUAGES,
    },
  };

  private async getJson<T>(endpoint: string, params: URLSearchParams) {
    const response = checkResponse(
      await fetchApi(`${API}${endpoint}?${params}`, {
        headers: { Accept: 'application/json' },
      }),
    );
    return (await response.json()) as T;
  }

  private async listVideos(
    pageNo: number,
    query: Record<string, string>,
  ): Promise<Plugin.NovelItem[]> {
    if (!Number.isInteger(pageNo) || pageNo < 1 || pageNo > MAX_PAGE) {
      return [];
    }
    const setting: unknown = storage.get('videoLanguage');
    const language =
      LANGUAGES.find(option => option.value === setting)?.value ??
      DEFAULT_LANGUAGE;
    const params = new URLSearchParams({
      fields: LIST_FIELDS,
      page: String(pageNo),
      limit: '24',
      family_filter: '1',
      verified: 'true',
      ...query,
    });
    if (language !== 'all') params.set('languages', language);
    const { list } = await this.getJson<{ list?: (Video | null)[] }>(
      '/videos',
      params,
    );
    if (!Array.isArray(list)) {
      throw createPluginError(PluginError.InvalidResponse);
    }
    const items = new Map<string, Plugin.NovelItem>();
    for (const video of list) {
      if (language !== 'all' && video?.language !== language) continue;
      const item = playableItem(video);
      if (item) items.set(item.path, item);
    }
    return [...items.values()];
  }

  popularNovels(
    pageNo: number,
    options: Plugin.PopularNovelsOptions<typeof this.filters>,
  ): Promise<Plugin.NovelItem[]> {
    const query = { sort: options.showLatestNovels ? 'recent' : 'visited' };
    const category = options.filters?.category?.value;
    return this.listVideos(
      pageNo,
      category && this.filters.category.options.some(o => o.value === category)
        ? { ...query, channel: category }
        : query,
    );
  }

  async searchNovels(searchTerm: string, pageNo: number) {
    const search = searchTerm.trim();
    return search ? this.listVideos(pageNo, { search }) : [];
  }

  private async loadVideo(path: string) {
    if (!/^\/video\/x[a-z0-9]+$/.test(path)) {
      throw createPluginError(PluginError.NotFound);
    }
    const video = await this.getJson<Video | null>(
      path,
      new URLSearchParams({ fields: DETAIL_FIELDS }),
    );
    const item = playableItem(video);
    if (!video || item?.path !== path) {
      throw createPluginError(PluginError.NotFound, {
        message: 'Video không còn khả dụng để nhúng.',
      });
    }
    return { item, video };
  }

  async parseNovel(path: string): Promise<Plugin.SourceNovel> {
    const { item, video } = await this.loadVideo(path);
    return {
      ...item,
      author: video['owner.screenname'] ?? undefined,
      genres: video['channel.name'] ?? undefined,
      summary: video.description ?? undefined,
      chapters: [{ name: item.name, path: item.path }],
    };
  }

  async parseChapter(path: string): Promise<Plugin.ChapterContent> {
    const { video } = await this.loadVideo(path);
    const setting: unknown = storage.get('playerId');
    const playerId = typeof setting === 'string' ? setting.trim() : '';
    if (!/^[a-z0-9]+$/i.test(playerId)) {
      const message =
        'Nhập Player ID từ Dailymotion Studio trong cài đặt nguồn.';
      const watchUrl = encodeHtmlEntities(this.resolveUrl(path));
      return {
        state: 'checkpoint',
        type: 'video',
        noCache: true,
        noPrefetch: true,
        checkpointMessage: message,
        html: `<p>${message}</p><p><a href="${watchUrl}">Xem trên Dailymotion</a></p>`,
      };
    }
    const url = `${PLAYER}/player/${playerId}.html?video=${video.id}`;
    return {
      state: 'ready',
      type: 'video',
      noCache: true,
      noPrefetch: true,
      html: [
        '<meta name="nekori-video-mode" content="direct">',
        '<meta name="nekori-video-type" content="iframe">',
        `<meta name="nekori-video-url" content="${encodeHtmlEntities(url)}">`,
      ].join('\n'),
    };
  }
}

export default new DailymotionPlugin();
