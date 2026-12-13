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
  type Values,
  type Work,
} from '@nekori/api/plugin';
import { encodeHtmlEntities } from '@nekori/utils';

const SITE = 'https://theshortfilmshow.com';
const API = 'https://api.theshortfilmshow.com/api/v1/home';
const LIVE_URL = 'https://channel.theshortfilmshow.com/';
const LIVE: Work = {
  title: 'The Short Film Show 24/7',
  path: '/live',
};
const FILM_ID = /^[a-f0-9]{24}$/;
const GENRES = [
  { label: 'Comedy', value: '6892091f455458f3c962b3de' },
  { label: 'Animation', value: '68920ace455458f3c962b472' },
  { label: 'Thriller', value: '6890b4f051e3947a8de3f761' },
  { label: 'Sci-Fi', value: '689209b6455458f3c962b452' },
  { label: 'Documentary', value: '68920a8b455458f3c962b46a' },
  { label: 'Drama', value: '68998326ef4b66995c62aa96' },
];

type Film = {
  _id?: string;
  project?: { title?: string; synopsis?: string; genres?: { name?: string }[] };
  poster?: { url?: string };
  banner?: { url?: string };
};

function coverUrl(value: unknown): string | undefined {
  return typeof value === 'string' &&
    value.startsWith('https://assets.cdn.theshortfilmshow.com/')
    ? value
    : undefined;
}

function filmItem(film: Film | null): Work | undefined {
  if (typeof film?._id !== 'string' || !FILM_ID.test(film._id)) return;
  const title = film.project?.title;
  if (typeof title !== 'string' || !title.trim()) return;
  return {
    title: title.trim(),
    path: `/film/${film._id}`,
    cover: coverUrl(film.poster?.url) ?? coverUrl(film.banner?.url),
  };
}

function filmId(path: string): string {
  const id = path.slice('/film/'.length);
  if (!path.startsWith('/film/') || !FILM_ID.test(id)) {
    throw createPluginError(PluginError.NotFound);
  }
  return id;
}

class TheShortFilmShow {
  constructor(private readonly ctx: Context) {}

  private async read<T>(endpoint: string, params: URLSearchParams): Promise<T> {
    const response = checkResponse(
      await this.ctx.fetch(`${API}/${endpoint}?${params}`, {
        headers: { Accept: 'application/json' },
      }),
    );
    const result = (await response.json()) as {
      data?: T;
      error?: boolean;
    } | null;
    if (result?.error || result?.data == null) {
      throw createPluginError(PluginError.InvalidResponse);
    }
    return result.data;
  }

  private filmItems(films: (Film | null)[] | undefined) {
    if (!Array.isArray(films)) {
      throw createPluginError(PluginError.InvalidResponse);
    }
    const items = new Map<string, Work>();
    for (const film of films) {
      const item = filmItem(film);
      if (item && !items.has(item.path)) items.set(item.path, item);
    }
    return [...items.values()];
  }

  async browse(pageNo: number, filters: Values, term: string, latest: boolean) {
    if (!Number.isSafeInteger(pageNo) || pageNo < 1) return [];
    const genre = String(filters.genre || '');
    if (genre === 'live')
      return pageNo === 1 &&
        LIVE.title.toLowerCase().includes(term.toLowerCase())
        ? [LIVE]
        : [];
    if (term) {
      const params = new URLSearchParams({
        search: term,
        page: String(pageNo),
        limit: '24',
      });
      if (genre) params.set('category[]', genre);
      return this.filmItems(await this.read<(Film | null)[]>('search', params));
    }
    const params = new URLSearchParams({
      page: String(pageNo),
      limit: '24',
      type: latest ? 'newReleases' : 'trending',
    });
    if (genre) params.set('category[]', genre);
    const { data } = await this.read<{ data?: (Film | null)[] }>(
      'list',
      params,
    );
    const items = this.filmItems(data);
    return !genre && !latest && pageNo === 1 ? [LIVE, ...items] : items;
  }

  resolveUrl(path: string) {
    if (path === LIVE.path) return LIVE_URL;
    // The provider redirects this ID-based URL to the canonical title slug.
    return `${SITE}/film/short-film/${filmId(path)}`;
  }

  async details(path: string): Promise<Details> {
    if (path === LIVE.path) {
      return {
        layout: ChapterLayout.Flat,
        ...LIVE,
        summary: 'Independent short films, live 24/7 with ads.',
        chapters: [{ title: 'Watch live', path }],
      };
    }
    const film = await this.read<Film>(
      'getMovie',
      new URLSearchParams({ _id: filmId(path) }),
    );
    const item = filmItem(film);
    if (item?.path !== path)
      throw createPluginError(PluginError.InvalidResponse);
    const genres = film.project?.genres;
    return {
      layout: ChapterLayout.Flat,
      ...item,
      summary: film.project?.synopsis,
      genres: Array.isArray(genres)
        ? genres.flatMap(genre => (genre?.name ? [genre.name] : []))
        : [],
      chapters: [{ title: 'Watch on the official site', path }],
    };
  }

  async chapter(path: string): Promise<ChapterResult> {
    const url = encodeHtmlEntities(this.resolveUrl(path));
    const policy = {
      contentType: ContentType.Video,
      noCache: true,
      noPrefetch: true,
    } as const;
    if (path === LIVE.path) {
      return {
        ...policy,
        state: ChapterState.Ready,
        html: [
          '<meta name="nekori-video-mode" content="direct">',
          '<meta name="nekori-video-type" content="iframe">',
          `<meta name="nekori-video-url" content="${url}">`,
          '<meta id="nekori-video-disable-progress">',
        ].join('\n'),
      };
    }

    const message = 'On-demand films play on the official site.';
    return {
      ...policy,
      state: ChapterState.Checkpoint,
      message,
      html: `<p>${message}</p><p><a href="${url}">Watch on The Short Film Show</a></p>`,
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
  const items = await new TheShortFilmShow(ctx).browse(
    page,
    filters,
    query.trim(),
    latest,
  );
  return { items, hasNextPage: items.some(item => item.path !== LIVE.path) };
}
export default definePlugin(
  {
    apiVersion: 3,
    id: 'theshortfilmshow.com',
    name: 'The Short Film Show',
    version: '1.1.0',
    baseUrl: SITE,
    assets: { icon: 'icon.png' },
    defaultContentType: ContentType.Video,
    renderHomepage: () => [
      { type: HomepageType.Popular },
      { type: HomepageType.Latest },
    ],
    getFilters() {
      return [
        {
          key: 'genre',
          label: 'Genre',
          type: InputType.Picker,
          defaultValue: '',
          options: [
            { label: 'All', value: '' },
            { label: 'Live 24/7', value: 'live' },
            ...GENRES,
          ],
        },
      ];
    },
    search: ({ ctx, page, filters, query }) =>
      listing(ctx, page, filters, query),
    details: ({ ctx, path }) => new TheShortFilmShow(ctx).details(path),

    chapter: ({ ctx, path }) => new TheShortFilmShow(ctx).chapter(path),
    resolveUrl: ({ ctx, path }) => new TheShortFilmShow(ctx).resolveUrl(path),
  },
  events => {
    events.handle(
      NekoriEvents.HomepageAction,
      ({ ctx, page, filters, action }) =>
        listing(ctx, page, filters, '', action.type === HomepageType.Latest),
    );
  },
);
