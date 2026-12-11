import { fetchApi } from '@libs/fetch';
import { type Filters, FilterTypes } from '@libs/filterInputs';
import {
  checkResponse,
  createPluginError,
  PluginError,
} from '@libs/pluginError';
import { NekoriBasePlugin } from '@nekori/plugin';
import { ContentType } from '@nekori/pluginMetadata';
import { encodeHtmlEntities } from '@nekori/utils';

import type { Plugin } from '@/types/plugin';

const SITE = 'https://theshortfilmshow.com';
const API = 'https://api.theshortfilmshow.com/api/v1/home';
const LIVE_URL = 'https://channel.theshortfilmshow.com/';
const LIVE: Plugin.NovelItem = {
  name: 'The Short Film Show 24/7',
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

function filmItem(film: Film | null): Plugin.NovelItem | undefined {
  if (typeof film?._id !== 'string' || !FILM_ID.test(film._id)) return;
  const title = film.project?.title;
  if (typeof title !== 'string' || !title.trim()) return;
  return {
    name: title.trim(),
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

class TheShortFilmShow extends NekoriBasePlugin {
  id = 'theshortfilmshow.com';
  name = 'The Short Film Show';
  icon = 'icon.png';
  site = SITE;
  version = '1.0.1';
  minApiVersion = 2;
  contentType = ContentType.VIDEO;

  filters = {
    genre: {
      type: FilterTypes.Picker,
      label: 'Genre',
      value: '',
      options: [
        { label: 'All', value: '' },
        { label: 'Live 24/7', value: 'live' },
        ...GENRES,
      ],
    },
  } satisfies Filters;

  private async read<T>(endpoint: string, params: URLSearchParams): Promise<T> {
    const response = checkResponse(
      await fetchApi(`${API}/${endpoint}?${params}`, {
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
    const items = new Map<string, Plugin.NovelItem>();
    for (const film of films) {
      const item = filmItem(film);
      if (item && !items.has(item.path)) items.set(item.path, item);
    }
    return [...items.values()];
  }

  async popularNovels(
    pageNo: number,
    options: Plugin.PopularNovelsOptions<typeof this.filters>,
  ): Promise<Plugin.NovelItem[]> {
    if (!Number.isSafeInteger(pageNo) || pageNo < 1) return [];
    const genre = this.filters.genre.options.find(
      option => option.value === options.filters?.genre?.value,
    )?.value;
    if (genre === 'live') return pageNo === 1 ? [LIVE] : [];
    const params = new URLSearchParams({
      page: String(pageNo),
      limit: '24',
      type: options.showLatestNovels ? 'newReleases' : 'trending',
    });
    if (genre) params.set('category[]', genre);
    const { data } = await this.read<{ data?: (Film | null)[] }>(
      'list',
      params,
    );
    const items = this.filmItems(data);
    return !genre && !options.showLatestNovels && pageNo === 1
      ? [LIVE, ...items]
      : items;
  }

  async searchNovels(searchTerm: string, pageNo: number) {
    const search = searchTerm.trim();
    if (!Number.isSafeInteger(pageNo) || pageNo < 1 || !search) return [];
    const films = await this.read<(Film | null)[]>(
      'search',
      new URLSearchParams({ search, page: String(pageNo), limit: '24' }),
    );
    return this.filmItems(films);
  }

  resolveUrl(path: string) {
    if (path === LIVE.path) return LIVE_URL;
    // The provider redirects this ID-based URL to the canonical title slug.
    return `${SITE}/film/short-film/${filmId(path)}`;
  }

  async parseNovel(path: string): Promise<Plugin.SourceNovel> {
    if (path === LIVE.path) {
      return {
        ...LIVE,
        summary: 'Independent short films, live 24/7 with ads.',
        chapters: [{ name: 'Watch live', path }],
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
      ...item,
      summary: film.project?.synopsis,
      genres: Array.isArray(genres)
        ? genres
            .map(genre => genre?.name)
            .filter(Boolean)
            .join(',') || undefined
        : undefined,
      chapters: [{ name: 'Watch on the official site', path }],
    };
  }

  async parseChapter(path: string): Promise<Plugin.ChapterContent> {
    const url = encodeHtmlEntities(this.resolveUrl(path));
    const policy = { type: 'video', noCache: true, noPrefetch: true } as const;
    if (path === LIVE.path) {
      return {
        ...policy,
        state: 'ready',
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
      state: 'checkpoint',
      checkpointMessage: message,
      html: `<p>${message}</p><p><a href="${url}">Watch on The Short Film Show</a></p>`,
    };
  }
}

export default new TheShortFilmShow();
