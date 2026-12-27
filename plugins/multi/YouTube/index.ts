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
  type Values,
  type Work,
} from '@nekori/api/plugin';
import { decodeHtmlEntities, encodeHtmlEntities } from '@nekori/utils';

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

function videoItem(id?: string, snippet?: Snippet): Work | undefined {
  const name = text(snippet?.title);
  if (typeof id !== 'string' || !VIDEO_ID.test(id) || !name) return;
  const images = snippet?.thumbnails;
  const cover = ['high', 'medium', 'default']
    .map(size => images?.[size]?.url)
    .find(
      url =>
        typeof url === 'string' && /^https:\/\/i\d?\.ytimg\.com\//.test(url),
    );
  return { title: name, path: `/watch?v=${id}`, cover };
}

const cursors = new Map<string, Cursor>();

function timestamp(value: string | null | undefined) {
  const ms = Date.parse(value || '');
  return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
}

class YouTube {
  constructor(private readonly ctx: Context) {}

  private async read<T>(
    endpoint: 'search' | 'videos',
    params: URLSearchParams,
  ) {
    const setting: unknown = this.ctx.settings.apiKey;
    const key = typeof setting === 'string' ? setting.trim() : '';
    if (!/^[a-zA-Z0-9_-]{16,128}$/.test(key)) {
      throw Object.assign(
        new Error('Add your YouTube Data API v3 key in plugin settings.'),
        { status: 401 },
      );
    }
    const response = await this.ctx.fetch(`${API}/${endpoint}?${params}`, {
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
        throw Object.assign(
          new Error('YouTube Data API quota or rate limit reached.'),
          { status },
        );
      }
      if (
        status === 401 ||
        status === 403 ||
        reasons.includes('keyInvalid') ||
        reasons.includes('API_KEY_INVALID')
      ) {
        throw Object.assign(
          new Error(
            'Check your API key and enable YouTube Data API v3 for its project.',
          ),
          { status },
        );
      }
      throw Object.assign(
        new Error('Could not reach site, please try to open in webview.'),
        { status },
      );
    }
    if (!data || !Array.isArray(data.items)) {
      throw new Error('Invalid response from source.');
    }
    return { items: data.items, nextPageToken: data.nextPageToken };
  }

  private async searchPage(pageNo: number, query: Record<string, string>) {
    if (!Number.isInteger(pageNo) || pageNo < 1 || pageNo > MAX_PAGE)
      return { items: [], hasNextPage: false };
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
    let cursor = cursors.get(context);
    if (!cursor || cursor.expiresAt <= Date.now()) {
      cursor = { expiresAt: Date.now() + 120_000, tokens: [''] };
      cursors.delete(context);
      if (cursors.size >= 32) {
        const oldest = cursors.keys().next();
        if (!oldest.done) cursors.delete(oldest.value);
      }
      cursors.set(context, cursor);
    }

    // Nekori uses numbered pages; YouTube returns an opaque next-page token.
    const { tokens } = cursor;
    for (
      let index = Math.min(pageNo - 1, tokens.length - 1);
      index < pageNo;
      index++
    ) {
      const token = tokens[index];
      if (token == null) return { items: [], hasNextPage: false };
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
      const items = new Map<string, Work>();
      for (const row of page.items ?? []) {
        const item = videoItem(row?.id?.videoId, row?.snippet);
        if (item && !items.has(item.path)) items.set(item.path, item);
      }
      return {
        items: [...items.values()],
        hasNextPage: pageNo < MAX_PAGE && !!next,
      };
    }
    return { items: [], hasNextPage: false };
  }

  async browse(pageNo: number, filters: Values, term: string, latest: boolean) {
    const query: Record<string, string> = {
      ...(term
        ? { order: 'relevance', q: term }
        : { order: latest ? 'date' : 'viewCount' }),
    };
    const category = CATEGORY_OPTIONS.find(
      option => option.value === (filters.category as string),
    )?.value;
    const region = REGION_OPTIONS.find(
      option => option.value === (filters.region as string),
    )?.value;
    if (category) query.videoCategoryId = category;
    if (region) query.regionCode = region;
    if (filters.live === true) query.eventType = 'live';
    return this.searchPage(pageNo, query);
  }

  resolveUrl(path: string) {
    if (!WATCH_PATH.test(path))
      throw new Error(
        'Content not found (404), it may have been removed from this source.',
      );
    return this.ctx.baseUrl + path;
  }

  private async video(path: string) {
    const id = WATCH_PATH.exec(path)?.[1];
    if (!id)
      throw new Error(
        'Content not found (404), it may have been removed from this source.',
      );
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
      throw new Error(
        'This video is not available in the embedded YouTube player.',
      );
    }
    return { id, item, snippet: video.snippet };
  }

  async details(path: string): Promise<Details> {
    const { item, snippet } = await this.video(path);
    const author = text(snippet?.channelTitle);
    const category = CATEGORY_OPTIONS.find(
      entry => entry.value === snippet?.categoryId,
    )?.label;
    return {
      layout: ChapterLayout.Flat,
      ...item,
      authors: author ? [author] : [],
      summary: text(snippet?.description),
      genres: category ? [category] : [],
      chapters: [
        {
          title: item.title,
          path,
          releasedAt: timestamp(snippet?.publishedAt),
        },
      ],
    };
  }

  async chapter(path: string): Promise<ChapterResult> {
    const { id } = await this.video(path);
    const embed = encodeHtmlEntities(`${this.ctx.baseUrl}/embed/${id}`);
    return {
      state: ChapterState.Ready,
      contentType: ContentType.Video,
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

async function listing(
  ctx: Context,
  page: number,
  filters: Values,
  query = '',
  latest = false,
) {
  return new YouTube(ctx).browse(page, filters, query.trim(), latest);
}
export default definePlugin(
  {
    apiVersion: 3,
    id: 'youtube.com',
    name: 'YouTube',
    version: '1.1.2',
    baseUrl: 'https://www.youtube.com',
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
          label: 'Category',
          type: InputType.Picker,
          defaultValue: '',
          options: CATEGORY_OPTIONS,
        },
        {
          key: 'region',
          label: 'Available in',
          type: InputType.Picker,
          defaultValue: '',
          options: REGION_OPTIONS,
        },
        {
          key: 'live',
          label: 'Live now',
          type: InputType.Switch,
          defaultValue: false,
        },
      ];
    },
    getSettings: () => [
      {
        key: 'apiKey',
        label: 'YouTube Data API v3 key',
        type: InputType.Password,
        defaultValue: '',
      },
    ],
    search: ({ ctx, page, filters, query }) =>
      listing(ctx, page, filters, query),
    details: ({ ctx, path }) => new YouTube(ctx).details(path),

    chapter: ({ ctx, path }) => new YouTube(ctx).chapter(path),
    resolveUrl: ({ ctx, path }) => new YouTube(ctx).resolveUrl(path),
  },
  events => {
    events.handle(
      NekoriEvents.HomepageAction,
      ({ ctx, page, filters, action }) =>
        listing(ctx, page, filters, '', action.type === HomepageType.Latest),
    );
  },
);
