import {
  type Chapter,
  ChapterLayout,
  ChapterState,
  ContentType,
  ContentWarning,
  type Context,
  definePlugin,
  type HomepageAction,
  HomepageType,
  InputType,
  NekoriEvents,
  type Page,
  type SettingNode,
  type Values,
  type Work,
  WorkStatus,
} from '@nekori/api/plugin';
import { encodeHtmlEntities } from '@nekori/utils';

import filterFields from './filters';

const BASE_URL = 'https://film4k.net';
const MIRROR_URL = 'https://film4k.pl';
const ALLOWED_DOMAINS = new Set([BASE_URL, MIRROR_URL]);
const PAGE_SIZE = 24;
const SLUG_RE = /^[a-z0-9][a-z0-9._-]*$/i;
const EPISODE_TAG_RE = /^s(\d+)e(\d+)$/i;

type LocalizedText = string | { vi?: string; en?: string };
type LocalizedList = string[] | { vi?: string[]; en?: string[] };

type StreamSource = {
  kind?: string;
  url?: string;
  label?: string;
};

type Film4kMovie = {
  slug?: string;
  title?: LocalizedText;
  overview?: LocalizedText;
  poster?: LocalizedText;
  backdrop?: string;
  genres?: LocalizedList;
  country?: LocalizedText;
  mediaType?: 'movie' | 'tv' | string;
  score?: number;
  year?: number;
  maxRes?: string;
  viDub?: boolean;
  viSubs?: boolean;
  epTotal?: number;
  epCount?: number;
  nextAir?: string;
  hlsUrl?: string;
  okruId?: string;
  adult?: boolean;
};

type Film4kEpisode = {
  season: number;
  episode: number;
  title?: string;
  overview?: string;
  still?: string;
  airDate?: string;
  sources?: StreamSource[];
};

type HomeResponse = {
  list?: Film4kMovie[];
  more?: boolean;
  page?: number;
  total?: number;
};

type TitleResponse = {
  movie?: Film4kMovie;
  episodes?: Film4kEpisode[];
  playable?: boolean;
};

type WatchResponse = {
  movie?: Film4kMovie;
  episodes?: Film4kEpisode[];
  sources?: StreamSource[];
};

type PlayerSource = {
  url: string;
  label: string;
  kind: string;
};

const settings = [
  {
    key: 'domain',
    defaultValue: BASE_URL,
    label: 'Tên miền',
    requiresRestart: true,
    type: InputType.Picker,
    options: [
      { label: 'film4k.net (Chính)', value: BASE_URL },
      { label: 'film4k.pl (Dự phòng)', value: MIRROR_URL },
    ],
  },
  {
    key: 'serverIndex',
    defaultValue: '0',
    label: 'Máy chủ ưu tiên',
    type: InputType.Picker,
    options: [
      { label: 'Server 1 (Mặc định)', value: '0' },
      { label: 'Server 2 (Dự phòng)', value: '1' },
    ],
  },
  {
    key: 'audioPreference',
    defaultValue: 'stereo',
    label: 'Chế độ âm thanh',
    type: InputType.Picker,
    options: [
      { label: 'Stereo (Tương thích tốt nhất)', value: 'stereo' },
      { label: 'Gốc (Giữ nguyên 5.1 / EAC3)', value: 'original' },
    ],
  },
  {
    key: 'autoViSub',
    defaultValue: true,
    label: 'Tự động bật phụ đề Tiếng Việt',
    type: InputType.Switch,
  },
  {
    key: 'enableDebug',
    defaultValue: false,
    label: 'Bật debug',
    type: InputType.Switch,
  },
] satisfies SettingNode[];

function pickLocalized(value: LocalizedText | undefined): string {
  if (!value) return '';
  if (typeof value === 'string') return value.trim();
  return (value.vi || value.en || '').trim();
}

function pickAlternateTitle(value: LocalizedText | undefined): string[] {
  if (!value || typeof value === 'string') return [];
  const vi = (value.vi || '').trim();
  const en = (value.en || '').trim();
  if (vi && en && vi.toLowerCase() !== en.toLowerCase()) return [en];
  return [];
}

function pickGenres(
  genres: LocalizedList | undefined,
  country: LocalizedText | undefined,
): string[] {
  const list = Array.isArray(genres)
    ? genres
    : genres?.vi?.length
      ? genres.vi
      : genres?.en || [];
  const result: string[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  const countryName = pickLocalized(country);
  if (countryName && !seen.has(countryName)) result.push(countryName);
  return result;
}

function safeImageUrl(
  raw: string | undefined,
  baseUrl: string,
): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed, baseUrl);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function parseOrigin(baseUrl: string): string {
  try {
    return new URL(baseUrl).origin;
  } catch {
    return BASE_URL;
  }
}

function extractSlug(rawPath: string): string {
  let pathname = rawPath.trim();
  if (/^https?:\/\//i.test(pathname)) {
    try {
      pathname = new URL(pathname).pathname;
    } catch {
      throw new Error('Film4k: đường dẫn phim không hợp lệ.');
    }
  }
  pathname = pathname.split('?')[0].split('#')[0];
  const stripped = pathname
    .replace(/^\/(?:movie|watch|adult)\//i, '')
    .replace(/^\/+|\/+$/g, '');
  let decoded = stripped;
  try {
    decoded = decodeURIComponent(stripped);
  } catch {
    throw new Error('Film4k: đường dẫn phim không hợp lệ.');
  }
  if (!decoded || !SLUG_RE.test(decoded)) {
    throw new Error('Film4k: đường dẫn phim không hợp lệ.');
  }
  return decoded;
}

function parseWatchTarget(
  chapterPath: string,
  workPath?: string,
): { slug: string; season: number | null; episode: number | null } {
  let url: URL;
  try {
    url = new URL(chapterPath, BASE_URL);
  } catch {
    throw new Error('Film4k: đường dẫn tập phim không hợp lệ.');
  }
  let slug = '';
  try {
    slug = extractSlug(url.pathname);
  } catch {
    if (workPath) slug = extractSlug(workPath);
  }
  if (!slug) throw new Error('Film4k: không xác định được phim từ đường dẫn.');

  const epTag = url.searchParams.get('e')?.trim() || '';
  const match = epTag.match(EPISODE_TAG_RE);
  if (match) {
    return {
      slug,
      season: Number.parseInt(match[1], 10),
      episode: Number.parseInt(match[2], 10),
    };
  }
  return { slug, season: null, episode: null };
}

function formatEpisodeTag(season: number, episode: number): string {
  return `s${String(season).padStart(2, '0')}e${String(episode).padStart(2, '0')}`;
}

function sortEpisodes(episodes: readonly Film4kEpisode[]): Film4kEpisode[] {
  const seen = new Set<string>();
  const unique: Film4kEpisode[] = [];
  for (const ep of episodes) {
    if (!Number.isFinite(ep.season) || !Number.isFinite(ep.episode)) continue;
    const key = `${ep.season}:${ep.episode}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(ep);
  }
  const rankSeason = (season: number) =>
    season > 0 ? season : Number.MAX_SAFE_INTEGER;
  return unique.sort(
    (a, b) =>
      rankSeason(a.season) - rankSeason(b.season) || a.episode - b.episode,
  );
}

function normalizeSources(
  rawSources: readonly StreamSource[] | undefined,
  baseUrl: string,
  preferredIndex: number,
): PlayerSource[] {
  const seen = new Set<string>();
  const list: PlayerSource[] = [];
  for (let i = 0; i < (rawSources || []).length; i++) {
    const src = rawSources![i];
    const rawUrl = src?.url?.trim();
    if (!rawUrl) continue;
    let absUrl: string;
    try {
      absUrl = new URL(rawUrl, baseUrl).href;
    } catch {
      continue;
    }
    if (!/^https?:\/\//i.test(absUrl) || seen.has(absUrl)) continue;
    seen.add(absUrl);
    list.push({
      url: absUrl,
      label: src.label?.trim() || `Server ${i + 1}`,
      kind: src.kind?.trim() || 'hls',
    });
  }
  if (preferredIndex > 0 && preferredIndex < list.length) {
    const [preferred] = list.splice(preferredIndex, 1);
    list.unshift(preferred);
  }
  return list;
}

async function fetchJson<T>(ctx: Context, apiPath: string): Promise<T> {
  const origin = parseOrigin(ctx.baseUrl);
  const url = `${origin}${apiPath}`;
  const response = await ctx.fetch(url, {
    signal: ctx.signal,
    headers: {
      Accept: 'application/json',
      Referer: `${origin}/`,
    },
  });
  if (response.headers.get('cf-mitigated') === 'challenge') {
    throw Object.assign(
      new Error('Film4k: cần xác minh Cloudflare. Mở WebView rồi thử lại.'),
      { status: 403 },
    );
  }
  if (!response.ok) {
    throw Object.assign(new Error(`Film4k HTTP ${response.status}`), {
      status: response.status,
    });
  }
  const text = await response.text();
  if (!text.trim()) throw new Error('Film4k: phản hồi rỗng từ máy chủ.');
  try {
    return JSON.parse(text) as T;
  } catch {
    if (/<title>.*Just a moment|cf-turnstile|challenge-platform/i.test(text)) {
      throw Object.assign(
        new Error('Film4k: bị chặn bởi Cloudflare. Mở WebView để xác minh.'),
        { status: 403 },
      );
    }
    throw new Error('Film4k: dữ liệu JSON không hợp lệ.');
  }
}

function mapMovieWork(movie: Film4kMovie, baseUrl: string): Work | null {
  const slug = movie.slug?.trim();
  const title = pickLocalized(movie.title);
  if (!slug || !title || !SLUG_RE.test(slug)) return null;
  const cover = safeImageUrl(
    pickLocalized(movie.poster) || movie.backdrop,
    baseUrl,
  );
  return {
    path: `/movie/${encodeURIComponent(slug)}`,
    title,
    cover,
    contentType: ContentType.Video,
  };
}

function buildCatalogQuery(
  page: number,
  filters: Values,
  query = '',
  preset?: HomepageAction,
): string {
  const params = new URLSearchParams();
  const trimmedQuery = query.trim();

  if (trimmedQuery) {
    params.set('q', trimmedQuery);
  }

  let type = typeof filters.type === 'string' ? filters.type.trim() : '';
  let sort = typeof filters.sort === 'string' ? filters.sort.trim() : '';
  const genre = typeof filters.genre === 'string' ? filters.genre.trim() : '';
  const country =
    typeof filters.country === 'string' ? filters.country.trim() : '';
  const year = typeof filters.year === 'string' ? filters.year.trim() : '';
  const track = typeof filters.track === 'string' ? filters.track.trim() : '';
  let res = typeof filters.res === 'string' ? filters.res.trim() : '';

  if (preset && !trimmedQuery) {
    if (preset.type === HomepageType.Popular && !sort) {
      sort = 'views';
    } else if (preset.type === HomepageType.Custom) {
      if (preset.value === 'movie' && !type) type = 'movie';
      else if (preset.value === 'tv' && !type) type = 'tv';
      else if (preset.value === '4k' && !res) res = '4K';
      else if (preset.value === 'score' && !sort) sort = 'score';
    }
  }

  if (type === 'movie' || type === 'tv') params.set('type', type);
  if (sort) params.set('sort', sort);
  if (genre) params.set('genre', genre);
  if (country) params.set('country', country);
  if (year) params.set('year', year);
  if (track) params.set('track', track);
  if (res) params.set('res', res);

  if (!trimmedQuery && !type) {
    params.set('browse', '1');
  }
  if (page > 1) {
    params.set('page', String(page));
  }

  const qs = params.toString();
  return qs ? `/api/home?${qs}` : '/api/home?browse=1';
}

async function fetchCatalog(
  ctx: Context,
  page: number,
  filters: Values,
  query = '',
  preset?: HomepageAction,
): Promise<Page<Work>> {
  const apiPath = buildCatalogQuery(page, filters, query, preset);
  const data = await fetchJson<HomeResponse>(ctx, apiPath);
  const items: Work[] = [];
  const seen = new Set<string>();
  for (const movie of data.list || []) {
    const work = mapMovieWork(movie, ctx.baseUrl);
    if (!work || seen.has(work.path)) continue;
    seen.add(work.path);
    items.push(work);
  }
  const totalPages =
    typeof data.total === 'number' && data.total > 0
      ? Math.ceil(data.total / PAGE_SIZE)
      : undefined;
  const hasNextPage =
    typeof data.more === 'boolean'
      ? data.more
      : totalPages !== undefined
        ? page < totalPages
        : items.length >= PAGE_SIZE;

  return {
    items,
    hasNextPage,
    ...(totalPages !== undefined ? { totalPages } : {}),
  };
}

function resolveWorkStatus(
  movie: Film4kMovie,
  episodes: readonly Film4kEpisode[],
): WorkStatus {
  if (movie.mediaType === 'movie') {
    return movie.hlsUrl || movie.okruId
      ? WorkStatus.Completed
      : WorkStatus.Unknown;
  }
  if (movie.mediaType === 'tv') {
    const total = typeof movie.epTotal === 'number' ? movie.epTotal : 0;
    const count = episodes.length || movie.epCount || 0;
    if (movie.nextAir) return WorkStatus.Ongoing;
    if (total > 0 && count >= total) return WorkStatus.Completed;
    if (count > 0) return WorkStatus.Ongoing;
  }
  return WorkStatus.Unknown;
}

function buildMovieBadges(movie: Film4kMovie): string {
  const parts: string[] = [];
  if (movie.maxRes) parts.push(movie.maxRes);
  if (movie.viDub && movie.viSubs) parts.push('TM | PD');
  else if (movie.viDub) parts.push('Thuyết minh');
  else if (movie.viSubs) parts.push('Phụ đề');
  return parts.join(' · ');
}

function buildLazyPlayerHtml(
  ctx: Context,
  opts: {
    sources: readonly PlayerSource[];
    poster?: string;
    site: string;
  },
): string {
  const esc = (s: string) => encodeHtmlEntities(s);
  const debug = Boolean(ctx.settings.enableDebug);
  const audioMode =
    ctx.settings.audioPreference === 'original' ? 'original' : 'stereo';
  const autoViSub = ctx.settings.autoViSub !== false;

  const lines: string[] = [
    '<meta name="nekori-video-mode" content="lazy">',
    `<meta name="nekori-debug-mode" content="${debug}">`,
  ];
  if (opts.poster) {
    lines.push(
      `<meta name="nekori-video-poster" content="${esc(opts.poster)}">`,
    );
  }
  lines.push(
    [
      '<div id="film4k-player"',
      `data-sources="${esc(JSON.stringify(opts.sources))}"`,
      `data-site="${esc(opts.site)}"`,
      `data-audio="${audioMode}"`,
      `data-auto-vi-sub="${autoViSub ? '1' : '0'}"`,
      `data-debug="${debug ? '1' : '0'}"`,
      'style="display:none;"></div>',
    ].join(' '),
  );
  return lines.join('\n');
}

export default definePlugin(
  {
    apiVersion: 3,
    id: 'yuneko.film4k',
    name: 'Film4k',
    baseUrl: BASE_URL,
    hostPermissions: [
      `${BASE_URL}/*`,
      `${MIRROR_URL}/*`,
      'https://image.tmdb.org/*',
    ],
    version: '1.0.0',
    assets: { icon: 'icon.png', customJS: 'player.js' },
    defaultContentType: ContentType.Video,
    contentWarning: ContentWarning.Safe,
    imageRequestInit: {
      headers: {
        Referer: `${BASE_URL}/`,
      },
    },
    getSettings: () => settings,
    resolveBaseUrl: ({ settings: saved, defaultUrl }) =>
      typeof saved.domain === 'string' && ALLOWED_DOMAINS.has(saved.domain)
        ? saved.domain
        : defaultUrl,
    getFilters: () => filterFields,
    renderHomepage: () => [
      { type: HomepageType.Popular },
      { type: HomepageType.Latest },
      { type: HomepageType.Custom, title: 'Phim lẻ', value: 'movie' },
      { type: HomepageType.Custom, title: 'Phim bộ', value: 'tv' },
      { type: HomepageType.Custom, title: 'Phim 4K', value: '4k' },
      { type: HomepageType.Custom, title: 'Điểm cao', value: 'score' },
    ],
    async search({ ctx, query, page, filters }) {
      return fetchCatalog(ctx, page, filters, query);
    },
    async details({ ctx, path }) {
      const slug = extractSlug(path);
      const data = await fetchJson<TitleResponse>(
        ctx,
        `/api/title/${encodeURIComponent(slug)}`,
      );
      const movie = data.movie;
      if (!movie) {
        throw new Error('Film4k: không tìm thấy thông tin phim.');
      }

      const title = pickLocalized(movie.title) || slug;
      const alternativeNames = pickAlternateTitle(movie.title);
      const cover = safeImageUrl(
        pickLocalized(movie.poster) || movie.backdrop,
        ctx.baseUrl,
      );
      const banner = safeImageUrl(movie.backdrop, ctx.baseUrl);
      const summary = pickLocalized(movie.overview);
      const genres = pickGenres(movie.genres, movie.country);
      const ratingOutOfFive =
        typeof movie.score === 'number' &&
        Number.isFinite(movie.score) &&
        movie.score > 0
          ? Math.min(5, Math.max(0, Math.round((movie.score / 2) * 100) / 100))
          : undefined;

      const sortedEpisodes = sortEpisodes(data.episodes || []);
      const seasonSet = new Set(sortedEpisodes.map(ep => ep.season));
      const isMultiSeason = seasonSet.size > 1;
      const chapters: Chapter[] = [];

      if (sortedEpisodes.length > 0) {
        for (const ep of sortedEpisodes) {
          const epTitle = ep.title?.trim();
          const label = epTitle
            ? `Tập ${ep.episode}: ${epTitle}`
            : `Tập ${ep.episode}`;
          const still = safeImageUrl(ep.still, ctx.baseUrl);
          const airDate = ep.airDate?.trim();
          chapters.push({
            title: label,
            path: `/watch/${encodeURIComponent(slug)}?e=${formatEpisodeTag(ep.season, ep.episode)}`,
            number: ep.episode,
            contentType: ContentType.Video,
            ...(isMultiSeason
              ? { page: ep.season > 0 ? `Mùa ${ep.season}` : 'Đặc biệt' }
              : {}),
            ...(still ? { cover: still, coverAspectRatio: 16 / 9 } : {}),
            ...(airDate ? { releaseLabel: airDate } : {}),
          });
        }
      } else if (data.playable !== false || movie.hlsUrl || movie.okruId) {
        const badge = buildMovieBadges(movie);
        chapters.push({
          title: badge ? `Full (${badge})` : 'Full',
          path: `/watch/${encodeURIComponent(slug)}`,
          number: 1,
          contentType: ContentType.Video,
          ...(banner ? { cover: banner, coverAspectRatio: 16 / 9 } : {}),
          ...(movie.year ? { releaseLabel: String(movie.year) } : {}),
        });
      }

      return {
        path,
        title,
        cover,
        ...(banner ? { banner } : {}),
        ...(alternativeNames.length ? { alternativeNames } : {}),
        summary,
        genres,
        status: resolveWorkStatus(movie, sortedEpisodes),
        ...(ratingOutOfFive !== undefined ? { ratingOutOfFive } : {}),
        layout: isMultiSeason ? ChapterLayout.Volume : ChapterLayout.Flat,
        chapters,
      };
    },
    async chapter({ ctx, work, path }) {
      const target = parseWatchTarget(path, work);
      const data = await fetchJson<WatchResponse>(
        ctx,
        `/api/watch/${encodeURIComponent(target.slug)}`,
      );
      const origin = parseOrigin(ctx.baseUrl);
      const preferredIndex = Number.parseInt(
        String(ctx.settings.serverIndex ?? '0'),
        10,
      );

      let rawSources: StreamSource[] | undefined;
      let poster = safeImageUrl(
        data.movie?.backdrop || pickLocalized(data.movie?.poster),
        origin,
      );

      if (target.season !== null && target.episode !== null) {
        const matchedEpisode = (data.episodes || []).find(
          ep => ep.season === target.season && ep.episode === target.episode,
        );
        rawSources = matchedEpisode?.sources;
        const still = safeImageUrl(matchedEpisode?.still, origin);
        if (still) poster = still;
      } else {
        rawSources = data.sources;
        if ((!rawSources || rawSources.length === 0) && data.movie?.hlsUrl) {
          rawSources = [
            { kind: 'hls', url: data.movie.hlsUrl, label: 'Server 1' },
          ];
        }
      }

      const sources = normalizeSources(
        rawSources,
        origin,
        Number.isFinite(preferredIndex) ? preferredIndex : 0,
      );

      if (sources.length > 0) {
        return {
          state: ChapterState.Ready,
          contentType: ContentType.Video,
          noCache: true,
          noPrefetch: true,
          html: buildLazyPlayerHtml(ctx, {
            sources,
            poster,
            site: origin,
          }),
        };
      }

      const okruId = data.movie?.okruId?.trim();
      if (target.season === null && okruId) {
        const embedUrl = `https://ok.ru/videoembed/${encodeURIComponent(okruId)}`;
        return {
          state: ChapterState.Ready,
          contentType: ContentType.Video,
          noCache: true,
          noPrefetch: true,
          html: [
            '<meta name="nekori-video-mode" content="direct">',
            '<meta name="nekori-video-type" content="iframe">',
            `<meta name="nekori-video-url" content="${encodeHtmlEntities(embedUrl)}">`,
            ...(poster
              ? [
                  `<meta name="nekori-video-poster" content="${encodeHtmlEntities(poster)}">`,
                ]
              : []),
          ].join('\n'),
        };
      }

      return {
        state: ChapterState.Checkpoint,
        message: 'Không tìm thấy nguồn video cho tập phim này.',
        contentType: ContentType.Video,
        noCache: true,
        noPrefetch: true,
        html: '<p style="text-align:center;padding:16px;">Không tìm thấy nguồn video cho tập phim này.</p>',
      };
    },
    resolveUrl({ ctx, path, kind }) {
      const origin = parseOrigin(ctx.baseUrl);
      if (/^https?:\/\//i.test(path)) return path;
      if (path.startsWith('/')) return `${origin}${path}`;
      return kind === 'chapter'
        ? `${origin}/watch/${encodeURIComponent(path)}`
        : `${origin}/movie/${encodeURIComponent(path)}`;
    },
  },
  events => {
    events.handle(
      NekoriEvents.HomepageAction,
      ({ ctx, action, page, filters }) =>
        fetchCatalog(ctx, page, filters, '', action),
    );
  },
);
