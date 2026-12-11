import { fetchApi } from '@libs/fetch';
import { type Filters, FilterTypes } from '@libs/filterInputs';
import { createPluginError, PluginError } from '@libs/pluginError';
import { storage } from '@libs/storage';
import { NekoriBasePlugin } from '@nekori/plugin';
import { ContentType } from '@nekori/pluginMetadata';
import { decodeHtmlEntities, encodeHtmlEntities } from '@nekori/utils';

import type { Plugin } from '@/types/plugin';

const API = 'https://www.googleapis.com/youtube/v3';
const VIDEO_ID = /^[\w-]{11}$/;
const WATCH_PATH = /^\/watch\?v=([\w-]{11})$/;
const MAX_PAGE = 20;
const CATEGORY_OPTIONS = [
  { label: 'All categories', value: '' },
  { label: 'Film & Animation', value: '1' },
  { label: 'Music', value: '10' },
  { label: 'Sports', value: '17' },
  { label: 'Gaming', value: '20' },
  { label: 'Entertainment', value: '24' },
  { label: 'Education', value: '27' },
];
const REGION_OPTIONS = [
  { label: 'Default region', value: '' },
  { label: 'Vietnam', value: 'VN' },
  { label: 'United States', value: 'US' },
  { label: 'United Kingdom', value: 'GB' },
  { label: 'France', value: 'FR' },
  { label: 'Japan', value: 'JP' },
  { label: 'South Korea', value: 'KR' },
];

type Snippet = {
  title?: string;
  description?: string;
  channelTitle?: string;
  categoryId?: string;
  publishedAt?: string;
  thumbnails?: Record<string, { url?: string }>;
};
type SearchResult = { id?: { videoId?: string }; snippet?: Snippet };
type Video = {
  id?: string;
  snippet?: Snippet;
  status?: { privacyStatus?: string; embeddable?: boolean };
  contentDetails?: { contentRating?: { ytRating?: string } };
};
type ApiReason = { reason?: string };
type ApiResponse<T> = {
  items?: (T | null)[];
  nextPageToken?: string;
  error?: { errors?: ApiReason[]; details?: ApiReason[] };
};
type Cursor = { expiresAt: number; tokens: (string | null)[] };

function text(value?: string): string | undefined {
  return typeof value === 'string'
    ? decodeHtmlEntities(value).trim() || undefined
    : undefined;
}

function videoItem(
  id?: string,
  snippet?: Snippet,
): Plugin.NovelItem | undefined {
  const name = text(snippet?.title);
  if (typeof id !== 'string' || !VIDEO_ID.test(id) || !name) return;
  const images = snippet?.thumbnails;
  const cover = ['high', 'medium', 'default']
    .map(size => images?.[size]?.url)
    .find(
      url =>
        typeof url === 'string' && /^https:\/\/i\d?\.ytimg\.com\//.test(url),
    );
  return { name, path: `/watch?v=${id}`, cover };
}

class YouTubePlugin extends NekoriBasePlugin {
  id = 'youtube.com';
  name = 'YouTube';
  site = 'https://www.youtube.com';
  icon = 'icon.png';
  version = '1.0.0';
  minApiVersion = 2;
  contentType = ContentType.VIDEO;

  filters = {
    category: {
      type: FilterTypes.Picker,
      label: 'Category',
      value: '',
      options: CATEGORY_OPTIONS,
    },
    region: {
      type: FilterTypes.Picker,
      label: 'Available in',
      value: '',
      options: REGION_OPTIONS,
    },
    live: { type: FilterTypes.Switch, label: 'Live now', value: false },
  } satisfies Filters;

  pluginSettings: Plugin.PluginSettings = {
    apiKey: { label: 'YouTube Data API v3 key', value: '' },
  };

  private cursors = new Map<string, Cursor>();

  private async read<T>(
    endpoint: 'search' | 'videos',
    params: URLSearchParams,
  ) {
    const setting: unknown = storage.get('apiKey');
    const key = typeof setting === 'string' ? setting.trim() : '';
    if (!/^[a-zA-Z0-9_-]{16,128}$/.test(key)) {
      throw createPluginError(PluginError.AuthRequired, {
        message: 'Add your YouTube Data API v3 key in plugin settings.',
      });
    }
    const response = await fetchApi(`${API}/${endpoint}?${params}`, {
      headers: { Accept: 'application/json', 'X-Goog-Api-Key': key },
    });
    const data = (await response
      .json()
      .catch(() => null)) as ApiResponse<T> | null;
    if (!response.ok) {
      const reasons = [data?.error?.errors, data?.error?.details].flatMap(
        errors =>
          Array.isArray(errors) ? errors.map(error => error?.reason) : [],
      );
      const status = response.status;
      if (
        status === 429 ||
        reasons.some(reason =>
          [
            'quotaExceeded',
            'dailyLimitExceeded',
            'rateLimitExceeded',
            'userRateLimitExceeded',
          ].includes(reason ?? ''),
        )
      ) {
        throw createPluginError(PluginError.RateLimited, {
          status,
          message: 'YouTube Data API quota or rate limit reached.',
        });
      }
      if (
        status === 401 ||
        status === 403 ||
        reasons.includes('keyInvalid') ||
        reasons.includes('API_KEY_INVALID')
      ) {
        throw createPluginError(PluginError.AuthRequired, {
          status,
          message:
            'Check your API key and enable YouTube Data API v3 for its project.',
        });
      }
      throw createPluginError(PluginError.NetworkError, { status });
    }
    if (!data || !Array.isArray(data.items)) {
      throw createPluginError(PluginError.InvalidResponse);
    }
    return { items: data.items, nextPageToken: data.nextPageToken };
  }

  private async searchPage(pageNo: number, query: Record<string, string>) {
    if (!Number.isInteger(pageNo) || pageNo < 1 || pageNo > MAX_PAGE) return [];
    const params = new URLSearchParams({
      part: 'snippet',
      type: 'video',
      safeSearch: 'strict',
      videoEmbeddable: 'true',
      videoSyndicated: 'true',
      maxResults: '24',
      ...query,
    });
    const context = params.toString();
    let cursor = this.cursors.get(context);
    if (!cursor || cursor.expiresAt <= Date.now()) {
      cursor = { expiresAt: Date.now() + 120_000, tokens: [''] };
      this.cursors.delete(context);
      if (this.cursors.size >= 32) {
        const oldest = this.cursors.keys().next();
        if (!oldest.done) this.cursors.delete(oldest.value);
      }
      this.cursors.set(context, cursor);
    }

    // Nekori uses numbered pages; YouTube returns an opaque next-page token.
    const { tokens } = cursor;
    for (
      let index = Math.min(pageNo - 1, tokens.length - 1);
      index < pageNo;
      index++
    ) {
      const token = tokens[index];
      if (token == null) return [];
      if (token) params.set('pageToken', token);
      const page = await this.read<SearchResult>('search', params);
      const next =
        typeof page.nextPageToken === 'string' &&
        page.nextPageToken &&
        !tokens.slice(0, index + 1).includes(page.nextPageToken)
          ? page.nextPageToken
          : null;
      if (tokens[index + 1] !== next) {
        tokens.splice(index + 1, tokens.length - index - 1, next);
      }
      if (index + 1 !== pageNo) continue;
      const items = new Map<string, Plugin.NovelItem>();
      for (const row of page.items ?? []) {
        const item = videoItem(row?.id?.videoId, row?.snippet);
        if (item && !items.has(item.path)) items.set(item.path, item);
      }
      return [...items.values()];
    }
    return [];
  }

  popularNovels(
    pageNo: number,
    options: Plugin.PopularNovelsOptions<typeof this.filters>,
  ) {
    const { filters, showLatestNovels } = options;
    const query: Record<string, string> = {
      order: showLatestNovels ? 'date' : 'viewCount',
    };
    const category = CATEGORY_OPTIONS.find(
      option => option.value === filters?.category?.value,
    )?.value;
    const region = REGION_OPTIONS.find(
      option => option.value === filters?.region?.value,
    )?.value;
    if (category) query.videoCategoryId = category;
    if (region) query.regionCode = region;
    if (filters?.live?.value === true) query.eventType = 'live';
    return this.searchPage(pageNo, query);
  }

  async searchNovels(searchTerm: string, pageNo: number) {
    const q = searchTerm.trim();
    return q ? this.searchPage(pageNo, { order: 'relevance', q }) : [];
  }

  resolveUrl(path: string) {
    if (!WATCH_PATH.test(path)) throw createPluginError(PluginError.NotFound);
    return this.site + path;
  }

  private async video(path: string) {
    const id = WATCH_PATH.exec(path)?.[1];
    if (!id) throw createPluginError(PluginError.NotFound);
    const { items } = await this.read<Video>(
      'videos',
      new URLSearchParams({
        part: 'snippet,status,contentDetails',
        id,
      }),
    );
    const video = items?.find(row => row?.id === id);
    const item = videoItem(id, video?.snippet);
    if (
      !item ||
      video?.status?.privacyStatus !== 'public' ||
      video.status.embeddable !== true ||
      video.contentDetails?.contentRating?.ytRating === 'ytAgeRestricted'
    ) {
      throw createPluginError(PluginError.NotFound, {
        message: 'This video is not available in the embedded YouTube player.',
      });
    }
    return { id, item, snippet: video.snippet };
  }

  async parseNovel(path: string): Promise<Plugin.SourceNovel> {
    const { item, snippet } = await this.video(path);
    return {
      ...item,
      author: text(snippet?.channelTitle),
      summary: text(snippet?.description),
      genres: CATEGORY_OPTIONS.find(
        category => category.value === snippet?.categoryId,
      )?.label,
      chapters: [{ name: item.name, path, releaseTime: snippet?.publishedAt }],
    };
  }

  async parseChapter(path: string): Promise<Plugin.ChapterContent> {
    const { id } = await this.video(path);
    const embed = encodeHtmlEntities(`${this.site}/embed/${id}`);
    return {
      state: 'ready',
      type: 'video',
      noCache: true,
      noPrefetch: true,
      html: [
        '<meta name="nekori-video-mode" content="direct">',
        '<meta name="nekori-video-type" content="iframe">',
        `<meta name="nekori-video-url" content="${embed}">`,
      ].join('\n'),
    };
  }
}

export default new YouTubePlugin();
