import {
  checkResponse,
  createPluginError,
  PluginError,
} from '@libs/pluginError';
import {
  ChapterLayout,
  type ChapterResult,
  ChapterState,
  ContentType,
  type Context,
  definePlugin,
  type Details,
  HomepageType,
  InputType,
  NekoriEvents,
  type Page,
  type Values,
  type Work,
} from '@nekori/api/plugin';
import { encodeHtmlEntities } from '@nekori/utils';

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
const CATEGORIES = [
  { label: 'Tất cả', value: '' },
  { label: 'Phim', value: 'shortfilms' },
  { label: 'Truyền hình', value: 'tv' },
  { label: 'Giải trí', value: 'fun' },
  { label: 'Âm nhạc', value: 'music' },
  { label: 'Thể thao', value: 'sport' },
  { label: 'Tin tức', value: 'news' },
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

function playableItem(video: Video | null): Work | undefined {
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
  return { title: name, path: `/video/${video.id}`, cover };
}

class Dailymotion {
  constructor(private readonly ctx: Context) {}

  private async getJson<T>(endpoint: string, params: URLSearchParams) {
    const response = checkResponse(
      await this.ctx.fetch(`${API}${endpoint}?${params}`, {
        headers: { Accept: 'application/json' },
      }),
    );
    return (await response.json()) as T;
  }

  private async listVideos(
    pageNo: number,
    query: Record<string, string>,
  ): Promise<Page<Work>> {
    if (!Number.isInteger(pageNo) || pageNo < 1 || pageNo > MAX_PAGE) {
      return { items: [], hasNextPage: false };
    }
    const setting: unknown = this.ctx.settings.videoLanguage;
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
    const { list } = await this.getJson<{
      list?: (Video | null)[];
    }>('/videos', params);
    if (!Array.isArray(list)) {
      throw createPluginError(PluginError.InvalidResponse);
    }
    const items = new Map<string, Work>();
    for (const video of list) {
      if (language !== 'all' && video?.language !== language) continue;
      const item = playableItem(video);
      if (item) items.set(item.path, item);
    }
    const result = [...items.values()];
    return {
      items: result,
      hasNextPage: pageNo < MAX_PAGE && result.length > 0,
    };
  }

  async browse(pageNo: number, filters: Values, term: string, latest: boolean) {
    const query: Record<string, string> = term
      ? { search: term }
      : { sort: latest ? 'recent' : 'visited' };
    const category = filters.category;
    return this.listVideos(
      pageNo,
      typeof category === 'string' &&
        category &&
        CATEGORIES.some(option => option.value === category)
        ? { ...query, channel: category }
        : query,
    );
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

  async details(path: string): Promise<Details> {
    const { item, video } = await this.loadVideo(path);
    return {
      layout: ChapterLayout.Flat,
      ...item,
      authors: video['owner.screenname'] ? [video['owner.screenname']] : [],
      genres: video['channel.name'] ? [video['channel.name']] : [],
      summary: video.description ?? undefined,
      chapters: [{ title: item.title, path: item.path }],
    };
  }

  async chapter(path: string): Promise<ChapterResult> {
    const { video } = await this.loadVideo(path);
    const setting: unknown = this.ctx.settings.playerId;
    const playerId = typeof setting === 'string' ? setting.trim() : '';
    if (!/^[a-z0-9]+$/i.test(playerId)) {
      const message =
        'Nhập Player ID từ Dailymotion Studio trong cài đặt nguồn.';
      const watchUrl = encodeHtmlEntities(this.ctx.baseUrl + path);
      return {
        state: ChapterState.Checkpoint,
        contentType: ContentType.Video,
        noCache: true,
        noPrefetch: true,
        message,
        html: `<p>${message}</p><p><a href="${watchUrl}">Xem trên Dailymotion</a></p>`,
      };
    }
    const url = `${PLAYER}/player/${playerId}.html?video=${video.id}`;
    return {
      state: ChapterState.Ready,
      contentType: ContentType.Video,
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

async function listing(
  ctx: Context,
  page: number,
  filters: Values,
  query = '',
  latest = false,
) {
  return new Dailymotion(ctx).browse(page, filters, query.trim(), latest);
}
export default definePlugin(
  {
    apiVersion: 3,
    id: 'dailymotion.com',
    name: 'Dailymotion',
    version: '1.2.1',
    baseUrl: 'https://www.dailymotion.com',
    assets: { icon: 'icon.png' },
    defaultContentType: ContentType.Video,
    renderHomepage: () => [
      { type: HomepageType.Popular },
      { type: HomepageType.Latest },
    ],
    getFilters() {
      return [
        {
          key: 'category',
          label: 'Thể loại',
          type: InputType.Picker,
          defaultValue: '',
          options: CATEGORIES,
        },
      ];
    },
    getSettings: () => [
      {
        key: 'playerId',
        label: 'Player ID từ Dailymotion Studio',
        type: InputType.Text,
        defaultValue: '',
      },
      {
        key: 'videoLanguage',
        label: 'Video language',
        type: InputType.Picker,
        defaultValue: DEFAULT_LANGUAGE,
        options: LANGUAGES,
      },
    ],
    search({ ctx, page, filters, query }) {
      const term = query.trim();
      if (!term && !Object.keys(filters).length) {
        return { items: [], hasNextPage: false };
      }
      return listing(ctx, page, filters, term);
    },
    details: ({ ctx, path }) => new Dailymotion(ctx).details(path),

    chapter: ({ ctx, path }) => new Dailymotion(ctx).chapter(path),
  },
  events => {
    events.handle(
      NekoriEvents.HomepageAction,
      ({ ctx, page, filters, action }) =>
        listing(ctx, page, filters, '', action.type === HomepageType.Latest),
    );
  },
);
