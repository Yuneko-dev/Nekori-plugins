import {
  ChapterLayout,
  ChapterState,
  ContentType,
  ContentWarning,
  type Context,
  definePlugin,
  type FilterNode,
  HomepageType,
  InputType,
  NekoriEvents,
  type Values,
} from '@nekori/api/plugin';

const SITE = 'https://anidoki.com';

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

const filterFields = [
  {
    key: 'category',
    type: InputType.Picker,
    label: 'Danh sách',
    defaultValue: '',
    options: [
      { label: 'Mặc định', value: '' },
      { label: 'Mới cập nhật', value: 'recently-updated' },
      { label: 'Thịnh hành', value: 'trending' },
      { label: 'Phim lẻ', value: 'movies' },
    ],
  },
  {
    key: 'genre',
    type: InputType.Picker,
    label: 'Thể loại',
    defaultValue: '',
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
] satisfies FilterNode[];

function absolute(path: string) {
  return new URL(path, SITE).toString();
}

async function json<T>(
  ctx: Context,
  path: string,
  init?: Parameters<typeof fetch>[1],
): Promise<T> {
  const response = await ctx.fetch(absolute(path), {
    ...init,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Referer: SITE + '/',
      Origin: SITE,
    },
  });
  if (!response.ok) throw new Error(`AniDoki HTTP ${response.status}`);
  const data = await response.json();
  if (data.success === false)
    throw new Error(data.message || 'AniDoki request failed');
  return data;
}

function title(anime: Anime) {
  return typeof anime.title === 'string'
    ? anime.title
    : anime.title.vietnamese ||
        anime.title.english ||
        anime.title.romaji ||
        anime.id;
}

async function list(ctx: Context, path: string, page: number) {
  const result = await json<Result<Anime[]>>(ctx, path);
  const total = result.pagination?.totalPages;
  if (total && page > total) return { items: [], hasNextPage: false };
  const items = (result.data || []).map(anime => ({
    path: anime.id,
    title: title(anime),
    cover: anime.coverImage,
  }));
  return {
    items,
    hasNextPage: total
      ? page < total
      : result.pagination?.hasMore ?? items.length > 0,
  };
}

async function browse(
  ctx: Context,
  page: number,
  filters: Values,
  latest = false,
) {
  const genre = filters.genre;
  const category =
    filters.category || (latest ? 'recently-updated' : 'trending');
  return list(
    ctx,
    genre
      ? `/api/anime/by-genres?categories=${encodeURIComponent(String(genre))}&page=${page}&limit=24`
      : `/api/anime/${category}?page=${page}&limit=24`,
    page,
  );
}

export default definePlugin(
  {
    apiVersion: 3,
    id: 'anidoki',
    name: 'AniDoki',
    baseUrl: SITE,
    version: '1.1.0',
    assets: { icon: 'icon.png', customJS: 'player.js' },
    defaultContentType: ContentType.Video,
    contentWarning: ContentWarning.Mixed,
    renderHomepage: () => [
      { type: HomepageType.Popular },
      { type: HomepageType.Latest },
    ],
    getFilters: () => filterFields,
    async search({ ctx, query, page, filters }) {
      if (!query.trim()) return browse(ctx, page, filters);
      return list(
        ctx,
        '/api/search?q=' + encodeURIComponent(query.trim()) + '&page=' + page,
        page,
      );
    },
    async details({ ctx, path }) {
      const { data: anime } = await json<Result<Anime>>(
        ctx,
        `/api/anime/${encodeURIComponent(path)}`,
      );
      return {
        layout: ChapterLayout.Flat,
        path,
        title: title(anime),
        cover: anime.coverImage,
        summary: anime.description,
        genres: anime.genres,
        chapters: (anime.episodes || [])
          .slice()
          .sort((a, b) => a.number - b.number)
          .map(episode => ({
            title: `Tập ${episode.number}${episode.title && episode.title !== String(episode.number).padStart(2, '0') ? ': ' + episode.title : ''}`,
            path: `/api/anime/${encodeURIComponent(path)}?ep=${episode.number}`,
            number: episode.number,
          })),
      };
    },
    async chapter({ ctx, path }) {
      const match = path.match(/^\/api\/anime\/([^/?]+)\?ep=(\d+(?:\.\d+)?)$/);
      if (!match) throw new Error('Invalid AniDoki episode');
      const data = await json<{
        stream_url?: string;
        type?: string;
        subtitles?: { label?: string; file: string }[];
      }>(ctx, '/api/watch/sources', {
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
          url: absolute(sub.file),
          label: sub.label || 'Subtitle',
        }));
      return {
        state: ChapterState.Ready,
        contentType: ContentType.Video,
        noCache: true,
        noPrefetch: true,
        html: [
          '<meta name="nekori-video-mode" content="direct">',
          `<meta name="nekori-video-type" content="${/hls|m3u8/i.test(data.type || '') || /\.m3u8(?:\?|$)/i.test(data.stream_url) ? 'm3u8' : 'video-file'}">`,
          `<meta name="nekori-video-url" content="${escape(absolute(data.stream_url))}">`,
          `<meta name="anidoki-subtitles" content="${escape(JSON.stringify(subtitles))}">`,
        ].join('\n'),
      };
    },
    resolveUrl({ path }) {
      return path.startsWith('/api/')
        ? absolute(path)
        : `${SITE}/anime/${encodeURIComponent(path)}`;
    },
  },
  events => {
    events.handle(
      NekoriEvents.HomepageAction,
      ({ ctx, page, filters, action }) =>
        browse(ctx, page, filters, action.type === HomepageType.Latest),
    );
  },
);
