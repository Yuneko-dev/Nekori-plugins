import { fetchApi } from '@libs/fetch';
import { Filters, FilterTypes } from '@libs/filterInputs';
import { NovelStatus } from '@libs/novelStatus';
import { storage } from '@libs/storage';
import { NekoriBasePlugin } from '@nekori/plugin';
import { fetchPage } from '@nekori/webview';
import { CheerioAPI, load as parseHTML } from 'cheerio';

import { Plugin } from '@/types/plugin';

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
 * plugin does not imitate a browser to try. Where the app offers
 * `fetchPage`, parseChapter has the reader page do its own work in the
 * app's hidden WebView and returns the text it displays, so chapters download
 * like any other. Otherwise, or when the page wants the person (a visible
 * check, a sign-in), parseChapter returns a placeholder: the reader script
 * (webview/index.js) loads the reader page in a frame of Nekori's reader,
 * whose base URL is this plugin's site, and shows the frame when the page asks
 * the person for something.
 *
 * Paths: `series/<slug>` and `series/<slug>/<chapter slug>`; the LNReader
 * plugin's `<slug>` and `<slug>/<chapter>~~<uuid>` are accepted too.
 */
const SITE = 'https://fenrirealm.com/';
const API = SITE + 'api/new/v2/';
const PER_PAGE = 24;

/**
 * The app's `fetchPage`, where it has one (Nekori 0.1.3 does not).
 *
 * Read through a named import, not `import * as`: the bundler turns a
 * namespace import into getters made in a `let` loop, and Hermes, which runs
 * plugins, gives every such getter the loop's last key, so `fetchApi` would
 * call whatever the app lists last.
 */
function webviewFetch(): typeof fetchPage | undefined {
  return typeof fetchPage === 'function' ? fetchPage : undefined;
}

/** The reader page's check can take a while; this is the most it gets. */
const WEBVIEW_TIMEOUT_MS = 60000;
// Zero-width and direction marks, and the tag and variation-selector
// characters (U+E0000-U+E01EF) a site may put after every word as a marker.
const INVISIBLE =
  /[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]|\uDB40[\uDC00-\uDDEF]/g;
// The reader box also holds hidden decoy paragraphs and the site's attribution.
const DROP =
  '[aria-hidden="true"], .reader-attribution, [data-fr-attr], style, script, noscript, template, ' +
  'button, svg, form, input, select, textarea, iframe';
const KEEP_ATTRS: Record<string, string[]> = {
  a: ['href'],
  img: ['src', 'alt'],
  td: ['colspan', 'rowspan'],
  th: ['colspan', 'rowspan'],
};

/** Matches the chapter's reader box (a uuid may start with a digit, so no `#id`). */
const readerBox = (uuid: string): string => '[id="reader-area-' + uuid + '"]';

/**
 * The chapter text the reader page displays, cleaned the way the reader
 * script cleans it; undefined while there is none or while the box shows one
 * of the site's prompts for the person.
 */
function chapterText($: CheerioAPI, uuid: string): string | undefined {
  const area = $(readerBox(uuid)).first();
  if (!area.length || area.find('[data-testid^="unlock-"]').length) {
    return undefined;
  }
  area.find(DROP).remove();
  area.find('p, div, span, small').each((_, node) => {
    const t = $(node).text().trim();
    if (t.startsWith('Copy reference:') || t.startsWith('Bookmark:')) {
      $(node).remove();
    }
  });
  area.find('*').each((_, node) => {
    const el = $(node);
    const tag = String(el.prop('tagName') || '').toLowerCase();
    const keep = KEEP_ATTRS[tag] || [];
    for (const [name, value] of Object.entries(el.attr() || {})) {
      const lower = name.toLowerCase();
      if (
        !keep.includes(lower) ||
        ((lower === 'href' || lower === 'src') && !/^https?:/i.test(value))
      ) {
        el.removeAttr(name);
      }
    }
  });
  const text = area.text().replace(INVISIBLE, '').replace(/\s+/g, ' ').trim();
  if (text.length < 20) return undefined;
  area
    .find('*')
    .addBack()
    .contents()
    .each((_, node) => {
      const textNode = node as { type: string; data?: string };
      if (textNode.type === 'text' && textNode.data) {
        textNode.data = textNode.data.replace(INVISIBLE, '');
      }
    });
  return (area.html() || '').trim();
}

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

const toNovel = (n: ApiNovel): Plugin.NovelItem => ({
  name: clean(n.title) || String(n.slug),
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

class FenrirRealmPlugin extends NekoriBasePlugin {
  id = 'fenrirealm';
  name = 'Fenrir Realm';
  icon = 'icon.png';
  site = SITE;
  version = '1.1.0';
  customJS = 'reader.js';
  customCSS = 'reader.css';

  filters = {
    sort: {
      type: FilterTypes.Picker,
      label: 'Sort',
      value: 'popular',
      options: [
        { label: 'Popular', value: 'popular' },
        { label: 'Latest', value: 'latest' },
        { label: 'Updated', value: 'updated' },
      ],
    },
    status: {
      type: FilterTypes.Picker,
      label: 'Status',
      value: '',
      options: [
        { label: 'All', value: '' },
        { label: 'Ongoing', value: 'on-going' },
        { label: 'Completed', value: 'completed' },
        { label: 'Hiatus', value: 'hiatus' },
        { label: 'On Hold', value: 'on-hold' },
        { label: 'Dropped', value: 'dropped' },
      ],
    },
    // The site's numeric genre ids; it ignores genre slugs.
    genres: {
      type: FilterTypes.CheckboxGroup,
      label: 'Genres',
      value: [] as string[],
      options: GENRES.map((g, i) => ({ label: g, value: String(i + 1) })),
    },
  } satisfies Filters;

  private async json(path: string): Promise<unknown> {
    const url = API + path;
    const r = await fetchApi(url, { headers: { Accept: 'application/json' } });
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
    storage.set(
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
    let known = storage.get('chapters:' + slug) as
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

  async popularNovels(
    pageNo: number,
    {
      showLatestNovels,
      filters,
    }: Plugin.PopularNovelsOptions<typeof this.filters>,
  ): Promise<Plugin.NovelItem[]> {
    const sort = showLatestNovels
      ? 'latest'
      : filters?.sort?.value || 'popular';
    let q = `series?sort=${sort}&page=${pageNo}&per_page=${PER_PAGE}`;
    if (filters?.status?.value) {
      q += '&statuses[]=' + encodeURIComponent(filters.status.value);
    }
    for (const g of filters?.genres?.value || []) {
      q += '&genres[]=' + encodeURIComponent(g);
    }
    return listOf<ApiNovel>(await this.json(q))
      .filter(n => n && n.slug)
      .map(toNovel);
  }

  async searchNovels(
    searchTerm: string,
    pageNo: number,
  ): Promise<Plugin.NovelItem[]> {
    const q = `series?search=${encodeURIComponent(searchTerm)}&page=${pageNo}&per_page=${PER_PAGE}`;
    return listOf<ApiNovel>(await this.json(q))
      .filter(n => n && n.slug)
      .map(toNovel);
  }

  async parseNovel(novelPath: string): Promise<Plugin.SourceNovel> {
    const { slug } = splitPath(novelPath);
    const res = (await this.json('series/' + encodeURIComponent(slug))) as {
      data?: ApiNovel;
    } & ApiNovel;
    const s: ApiNovel = res?.data || res || {};
    const list = listOf<ApiChapter>(
      await this.json('series/' + encodeURIComponent(slug) + '/chapters'),
    );
    this.remember(slug, list);
    const chapters: Plugin.ChapterItem[] = list
      .filter(c => c && c.slug !== undefined && c.slug !== null)
      .map(c => ({
        name: chapterName(c),
        path: 'series/' + slug + '/' + c.slug,
        releaseTime: c.created_at || undefined,
        chapterNumber: typeof c.number === 'number' ? c.number : undefined,
      }))
      .sort((a, b) => (a.chapterNumber || 0) - (b.chapterNumber || 0));

    const novel: Plugin.SourceNovel = {
      path: 'series/' + slug,
      name: clean(s.title) || slug,
      cover: coverOf(s),
      chapters,
    };
    const summary = stripTags(s.description);
    if (summary) novel.summary = summary;
    const author = s.user?.name || s.user?.username;
    if (author) novel.author = author;
    const genres = (s.genres || [])
      .map(g => g.name || g.slug)
      .filter(Boolean)
      .join(', ');
    if (genres) novel.genres = genres;
    const status = (s.status || '').toLowerCase();
    if (status === 'on-going' || status === 'ongoing') {
      novel.status = NovelStatus.Ongoing;
    } else if (status === 'completed') novel.status = NovelStatus.Completed;
    else if (status === 'hiatus' || status === 'on-hold') {
      novel.status = NovelStatus.OnHiatus;
    } else if (status === 'dropped') novel.status = NovelStatus.Cancelled;
    return novel;
  }

  async parseChapter(chapterPath: string): Promise<Plugin.ChapterContent> {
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
        state: 'checkpoint',
        type: 'novel',
        html:
          '<p>' +
          escapeHtml(message) +
          '</p><p><a href="' +
          escapeHtml(pageUrl) +
          '">Open this chapter on fenrirealm.com</a></p>',
        checkpointMessage: message,
        noCache: true,
        noPrefetch: true,
      };
    }
    if (!/^[0-9a-f-]{8,64}$/i.test(String(c.uuid))) {
      throw fail('Fenrir Realm listed this chapter with an unexpected id.');
    }
    // Text read here may be loaded ahead by the app (one chapter, after the one
    // on screen); the reader-page placeholder below may not.
    const viaWebview = webviewFetch();
    if (viaWebview) {
      let html: string | undefined;
      try {
        html = (
          await viaWebview(pageUrl, {
            waitForSelector:
              readerBox(String(c.uuid)) + ' p:not([aria-hidden="true"])',
            timeoutMs: WEBVIEW_TIMEOUT_MS,
            settleMs: 500,
          })
        ).html;
      } catch {
        // The hidden WebView could not open the page; the reader path below
        // can still show it to the person.
      }
      const text = html ? chapterText(parseHTML(html), String(c.uuid)) : '';
      if (text) {
        return { state: 'ready', type: 'novel', html: text };
      }
    }
    // The reader script (webview/index.js) replaces this with the text of
    // the site's reader page; without it, the note says why and what to do.
    const placeholder: Plugin.ChapterContent = {
      state: 'ready',
      type: 'novel',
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
    if (viaWebview) {
      // The hidden WebView was offered and did not give the text. As a
      // checkpoint the chapter is not saved: a download fails with this
      // message and can be retried, and the reader still shows the
      // placeholder for its own script to fill.
      return {
        state: 'checkpoint',
        type: 'novel',
        html: placeholder.html,
        noCache: true,
        noPrefetch: true,
        checkpointMessage:
          'Fenrir Realm did not load this chapter. Try again, or open it in WebView.',
      };
    }
    return placeholder;
  }

  resolveUrl(path: string, isNovel?: boolean): string {
    const p = splitPath(path);
    return (
      SITE + 'series/' + p.slug + (isNovel || !p.chapter ? '' : '/' + p.chapter)
    );
  }
}

export default new FenrirRealmPlugin();
