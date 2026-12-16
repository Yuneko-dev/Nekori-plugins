import {
  type Chapter,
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
  WorkStatus,
} from '@nekori/api/plugin';
/**
 * fenrirealm.com is a SvelteKit front end over a JSON API:
 *
 * - browse: `api/new/v2/series?sort=popular|latest|updated&page=N&per_page=24`
 *   (`&statuses[]=<status>`, `&genres[]=<numeric id>`); search adds `&search=`
 * - novel: `api/new/v2/series/<slug>`, chapters `.../series/<slug>/chapters`
 * - reader page: `https://fenrirealm.com/series/<slug>/<chapter slug>` (the
 *   chapter slug already carries a volume, `vol-1/1`, or a part, `441-1`)
 *
 * Chapter text is given only to the site's own reader page: for every chapter
 * that page passes the site's check in the browser (proof of work or an
 * invisible Turnstile), sends the result with its token request and decrypts
 * the chapter it gets back. A plugin's requests cannot do that, and this
 * plugin does not imitate a browser to try. chapter returns a
 * placeholder; the reader script (webview/index.js) loads the site's reader
 * page in a frame of Nekori's reader, whose base URL is this plugin's site,
 * and puts the text that page displays in place of the placeholder. If the
 * page asks the person for something (a visible check, a sign-in), the frame
 * is shown so they can do it.
 *
 * Paths: `series/<slug>` and `series/<slug>/<chapter slug>`; the LNReader
 * plugin's `<slug>` and `<slug>/<chapter>~~<uuid>` are accepted too.
 */
const SITE = 'https://fenrirealm.com/';
const API = SITE + 'api/new/v2/';
const PER_PAGE = 24;

/**
 * Plain errors: Nekori 0.1.3, the current release, has no `@libs/pluginError`
 * (requiring it returns undefined), so this plugin does not use it.
 */
const fail = (message: string, status?: number): Error =>
  Object.assign(new Error(message), status ? { status } : {});

type ApiNovel = {
  slug?: string;
  title?: string;
  cover?: string;
  description?: string;
  status?: string;
  user?: { name?: string; username?: string };
  genres?: { name?: string; slug?: string }[];
};
type Lock = { price?: number; unlocked_at?: string | null } | null;
type ApiChapter = {
  slug?: string | number;
  uuid?: string;
  number?: number;
  name?: string;
  title?: string;
  part?: number | null;
  created_at?: string;
  locked?: Lock;
  bought?: { bought_at?: string | null } | null;
};
type KnownChapter = Pick<ApiChapter, 'uuid' | 'locked' | 'bought'>;

const GENRES = [
  'Action',
  'Adult',
  'Adventure',
  'Comedy',
  'Drama',
  'Ecchi',
  'Fantasy',
  'Gender Bender',
  'Harem',
  'Historical',
  'Horror',
  'Josei',
  'Martial Arts',
  'Mature',
  'Mecha',
  'Mystery',
  'Psychological',
  'Romance',
  'School Life',
  'Sci-fi',
  'Seinen',
  'Shoujo',
  'Shoujo Ai',
  'Shounen',
  'Shounen Ai',
  'Slice of Life',
  'Smut',
  'Sports',
  'Supernatural',
  'Tragedy',
  'Wuxia',
  'Xianxia',
  'Xuanhuan',
  'Yaoi',
  'Yuri',
];

const clean = (s: unknown): string =>
  String(s ?? '')
    .replace(/\s+/g, ' ')
    .trim();

const stripTags = (s: unknown): string =>
  clean(
    String(s ?? '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  );

const escapeHtml = (s: string): string =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const listOf = <T>(res: unknown): T[] => {
  if (Array.isArray(res)) return res as T[];
  const data = (res as { data?: unknown } | null)?.data;
  return Array.isArray(data) ? (data as T[]) : [];
};

const coverOf = (n: ApiNovel): string | undefined =>
  n.cover
    ? /^https?:/i.test(n.cover)
      ? n.cover
      : SITE + n.cover.replace(/^\/+/, '')
    : undefined;

const toNovel = (n: ApiNovel): Work => ({
  title: clean(n.title) || String(n.slug),
  path: 'series/' + n.slug,
  cover: coverOf(n),
});

const splitPath = (path: string): { slug: string; chapter: string } => {
  const parts = path
    .split('~~')[0]
    .replace(/^\/+|\/+$/g, '')
    .replace(/^series\//, '')
    .split('/');
  return { slug: parts[0], chapter: parts.slice(1).join('/') };
};

/** Locked = has a price, not bought, and not yet released for free. */
const isLocked = (c: KnownChapter): boolean => {
  const lock = c.locked || {};
  if (!lock.price) return false;
  if (c.bought?.bought_at) return false;
  if (!lock.unlocked_at) return true;
  const at = Date.parse(lock.unlocked_at);
  return isNaN(at) || at > Date.now();
};

const chapterName = (c: ApiChapter): string => {
  let name = clean(c.name) || 'Chapter ' + (c.number ?? c.slug);
  const title = clean(c.title);
  if (title && !name.toLowerCase().includes(title.toLowerCase())) {
    name += ': ' + title;
  }
  if (c.part) name += ' (Part ' + c.part + ')';
  return (isLocked(c) ? '🔒 ' : '') + name;
};

function timestamp(value: string | null | undefined) {
  const ms = Date.parse(value || '');
  return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
}

class FenrirRealm {
  constructor(private readonly ctx: Context) {}

  private async json(path: string): Promise<unknown> {
    const url = API + path;
    const r = await this.ctx.fetch(url, {
      headers: { Accept: 'application/json' },
    });
    if (r.status === 429) {
      throw fail(
        'Fenrir Realm is rate limiting requests. Wait a minute, then try again.',
        429,
      );
    }
    if (!r.ok) {
      throw fail(
        'Fenrir Realm returned HTTP ' + r.status + ' for ' + url,
        r.status,
      );
    }
    try {
      return await r.json();
    } catch {
      throw fail('Fenrir Realm sent an unreadable answer for ' + url);
    }
  }

  /**
   * The chapter list as last read, per novel: the chapter's uuid (which the
   * reader page needs) and whether it is locked, without a request per
   * chapter. Refreshed when a chapter is missing or looks locked.
   */
  private remember(slug: string, list: ApiChapter[]) {
    const byChapter: Record<string, KnownChapter> = {};
    for (const c of list) {
      if (c && c.slug !== undefined && c.slug !== null && c.uuid) {
        byChapter[String(c.slug)] = {
          uuid: c.uuid,
          locked: c.locked || null,
          bought: c.bought || null,
        };
      }
    }
    this.ctx.storage.set(
      'chapters:' + slug,
      byChapter,
      Date.now() + 7 * 24 * 3600 * 1000,
    );
    return byChapter;
  }

  private async chapterInfo(
    slug: string,
    chapter: string,
  ): Promise<KnownChapter | undefined> {
    let known = this.ctx.storage.get('chapters:' + slug) as
      | Record<string, KnownChapter>
      | undefined;
    let c = known?.[chapter];
    if (!c || isLocked(c)) {
      known = this.remember(
        slug,
        listOf<ApiChapter>(
          await this.json('series/' + encodeURIComponent(slug) + '/chapters'),
        ),
      );
      c = known[chapter];
    }
    return c;
  }

  async browse(pageNo: number, filters: Values, term: string, latest: boolean) {
    const sort = latest ? 'latest' : (filters.sort as string) || 'popular';
    const params = new URLSearchParams({
      page: String(pageNo),
      per_page: String(PER_PAGE),
    });
    if (term) params.set('search', term);
    if (!term || (filters.sort && filters.sort !== 'popular')) {
      params.set('sort', sort);
    }
    if (filters.status as string) {
      params.append('statuses[]', String(filters.status));
    }
    for (const g of (filters.genres as readonly string[] | undefined) || []) {
      params.append('genres[]', g);
    }
    return listOf<ApiNovel>(await this.json('series?' + params))
      .filter(n => n && n.slug)
      .map(toNovel);
  }

  async details(novelPath: string): Promise<Details> {
    const { slug } = splitPath(novelPath);
    const res = (await this.json('series/' + encodeURIComponent(slug))) as {
      data?: ApiNovel;
    } & ApiNovel;
    const s: ApiNovel = res?.data || res || {};
    const list = listOf<ApiChapter>(
      await this.json('series/' + encodeURIComponent(slug) + '/chapters'),
    );
    this.remember(slug, list);
    const chapters: Chapter[] = list
      .filter(c => c && c.slug !== undefined && c.slug !== null)
      .map(c => ({
        title: chapterName(c),
        path: 'series/' + slug + '/' + c.slug,
        releasedAt: timestamp(c.created_at || undefined),
        number: typeof c.number === 'number' ? c.number : undefined,
      }))
      .sort((a, b) => (a.number || 0) - (b.number || 0));

    const summary = stripTags(s.description);
    const author = s.user?.name || s.user?.username;
    const genres = (s.genres || []).flatMap(g =>
      g.name || g.slug ? [g.name || g.slug!] : [],
    );
    const status = (s.status || '').toLowerCase();
    return {
      layout: ChapterLayout.Flat,
      path: 'series/' + slug,
      title: clean(s.title) || slug,
      cover: coverOf(s),
      chapters,
      summary: summary || undefined,
      authors: author ? [author] : [],
      genres,
      status:
        status === 'on-going' || status === 'ongoing'
          ? WorkStatus.Ongoing
          : status === 'completed'
            ? WorkStatus.Completed
            : status === 'hiatus' || status === 'on-hold'
              ? WorkStatus.OnHiatus
              : status === 'dropped'
                ? WorkStatus.Cancelled
                : WorkStatus.Unknown,
    };
  }

  async chapter(chapterPath: string): Promise<ChapterResult> {
    const p = splitPath(chapterPath);
    if (!p.slug || !p.chapter) {
      throw fail('Not a Fenrir Realm chapter path: ' + chapterPath);
    }
    const pageUrl = SITE + 'series/' + p.slug + '/' + p.chapter;
    const c = await this.chapterInfo(p.slug, p.chapter);
    if (!c) {
      throw fail(
        "This chapter is no longer in the novel's chapter list on Fenrir Realm.",
      );
    }
    if (isLocked(c)) {
      const price = c.locked?.price;
      const message =
        'This chapter is locked' +
        (price ? ' (' + price + ' runes)' : '') +
        '. Unlock it on fenrirealm.com to read it here.';
      return {
        state: ChapterState.Checkpoint,
        contentType: ContentType.Novel,
        html:
          '<p>' +
          escapeHtml(message) +
          '</p><p><a href="' +
          escapeHtml(pageUrl) +
          '">Open this chapter on fenrirealm.com</a></p>',
        message,
        noCache: true,
        noPrefetch: true,
      };
    }
    if (!/^[0-9a-f-]{8,64}$/i.test(String(c.uuid))) {
      throw fail('Fenrir Realm listed this chapter with an unexpected id.');
    }
    // The reader script (webview/index.js) replaces this with the text of
    // the site's reader page; without it, the note says why and what to do.
    // Each load costs the site a check, so there is no read-ahead.
    return {
      state: ChapterState.Ready,
      contentType: ContentType.Novel,
      noPrefetch: true,
      html:
        '<div class="fenrir-reader" data-fenrir-page="' +
        escapeHtml(pageUrl) +
        '" data-fenrir-uuid="' +
        escapeHtml(String(c.uuid)) +
        '">' +
        '<p class="fenrir-reader-status">Loading this chapter from Fenrir Realm\'s reader page…</p>' +
        '<p class="fenrir-reader-help">Fenrir Realm gives chapter text only to its own reader page, so this ' +
        'chapter is read from that page inside the reader. If this message stays: turn on "Use plugin custom ' +
        'JavaScript" in the reader settings, or open the chapter in WebView. A downloaded copy of a Fenrir ' +
        'chapter holds only this note and loads the text when opened online.</p>' +
        '<p><a href="' +
        escapeHtml(pageUrl) +
        '">Open this chapter on fenrirealm.com</a></p>' +
        '</div>',
    };
  }

  resolveUrl(path: string, isNovel?: boolean): string {
    const p = splitPath(path);
    return (
      SITE + 'series/' + p.slug + (isNovel || !p.chapter ? '' : '/' + p.chapter)
    );
  }
}

async function listing(
  ctx: Context,
  page: number,
  filters: Values,
  query = '',
  latest = false,
) {
  const items = await new FenrirRealm(ctx).browse(
    page,
    filters,
    query.trim(),
    latest,
  );
  return { items, hasNextPage: items.length > 0 };
}
export default definePlugin(
  {
    apiVersion: 3,
    id: 'fenrirealm',
    name: 'Fenrir Realm',
    version: '1.1.1',
    baseUrl: SITE,
    assets: {
      icon: 'icon.png',
      customJS: 'reader.js',
      customCSS: 'reader.css',
    },
    renderHomepage: () => [
      { type: HomepageType.Popular },
      { type: HomepageType.Latest },
    ],
    getFilters() {
      return [
        {
          key: 'sort',
          label: 'Sort',
          type: InputType.Picker,
          defaultValue: 'popular',
          options: [
            { label: 'Popular', value: 'popular' },
            { label: 'Latest', value: 'latest' },
            { label: 'Updated', value: 'updated' },
          ],
        },
        {
          key: 'status',
          label: 'Status',
          type: InputType.Picker,
          defaultValue: '',
          options: [
            { label: 'All', value: '' },
            { label: 'Ongoing', value: 'on-going' },
            { label: 'Completed', value: 'completed' },
            { label: 'Hiatus', value: 'hiatus' },
            { label: 'On Hold', value: 'on-hold' },
            { label: 'Dropped', value: 'dropped' },
          ],
        },
        {
          key: 'genres',
          label: 'Genres',
          type: InputType.Checkbox,
          defaultValue: [],
          options: GENRES.map((g, i) => ({ label: g, value: String(i + 1) })),
        },
      ];
    },
    search: ({ ctx, page, filters, query }) =>
      listing(ctx, page, filters, query),
    details: ({ ctx, path }) => new FenrirRealm(ctx).details(path),

    chapter: ({ ctx, path }) => new FenrirRealm(ctx).chapter(path),
    resolveUrl: ({ ctx, path, kind }) =>
      new FenrirRealm(ctx).resolveUrl(path, kind === 'work'),
  },
  events => {
    events.handle(
      NekoriEvents.HomepageAction,
      ({ ctx, page, filters, action }) =>
        listing(ctx, page, filters, '', action.type === HomepageType.Latest),
    );
  },
);
