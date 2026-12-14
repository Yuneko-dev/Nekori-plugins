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
import { webview } from '@nekori/webview';
import { CheerioAPI, load as parseHTML } from 'cheerio';

/**
 * kdtnovels.net is a Next.js site.
 *
 * - listing/search: `/search/?page=<n>&genre=<slug>&q=<term>`, 24 cards
 *   (`a.group`) per page, most recently updated first
 * - novel: `/series/<slug>/`; the HTML lists only the expanded volume's
 *   chapters, every volume's chapters are in the server-component payload
 * - chapter: `/<chapter-slug>/`. Its text is given only to the site's own
 *   chapter page: the reader API (`/api/reader/...`) refuses clients that are
 *   not that page running in a browser. chapter reads that page in a hidden
 *   page of `@nekori/webview` and returns its text (`article.reader-content`,
 *   formerly `div.text-content`), so chapters download and load ahead like
 *   any other. Where the host has no WebView, chapter returns a placeholder
 *   and the reader script (webview/index.js) loads the chapter page in a
 *   frame of Nekori's reader, whose base URL is this plugin's site.
 *
 * Paths are the same as the LNReader plugin's (`series/<slug>/`,
 * `<chapter-slug>/`).
 */
const SITE = 'https://kdtnovels.net/';
/**
 * The site's firewall answers 403 to a request with `Accept-Language: *`
 * together with `Sec-Fetch-Mode: cors`, so requests send a language.
 */
const HEADERS = { 'Accept-Language': 'en-US,en;q=0.9' };

/** How long the chapter page gets to show its text in the hidden page. */
const WEBVIEW_TIMEOUT_MS = 45_000;
const LOCKED = /This chapter is locked[^.]*\.?/i;
// Zero-width and direction marks, and the tag and variation-selector
// characters (U+E0000-U+E01EF) a site may put after every word as a marker.
const INVISIBLE =
  /[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]|\uDB40[\uDC00-\uDDEF]/g;
const DROP =
  'style, script, noscript, template, button, svg, form, input, select, textarea, iframe';
const KEEP_ATTRS: Record<string, string[]> = {
  a: ['href'],
  img: ['src', 'alt'],
  td: ['colspan', 'rowspan'],
  th: ['colspan', 'rowspan'],
};

/**
 * Where a chapter page shows its text; the first is the current layout. The
 * box is there, blurred, behind the site's "How would you like to read?"
 * question, so nothing has to be chosen for it.
 */
const CHAPTER_BOX = 'article.reader-content, .text-content';

/**
 * Run in the hidden page: true once the chapter box holds text or the page
 * says the chapter is locked.
 */
const PAGE_READY =
  'var box = document.querySelector(args.box);' +
  'if (box && box.textContent.trim().length > 20) return true;' +
  "return /This chapter is locked/i.test(document.body ? document.body.innerText : '');";

/**
 * The chapter a page shows in its chapter box, cleaned the way the reader
 * script cleans it, or undefined while there is none. Illustrations are
 * `span.kdt-ilus[data-ilus]` placeholders the page fills in itself; they
 * become plain images.
 */
function chapterText($: CheerioAPI): string | undefined {
  const area = $(CHAPTER_BOX).first();
  if (!area.length) return undefined;
  area.find('.kdt-ilus[data-ilus]').each((_, node) => {
    const el = $(node);
    const src = el.attr('data-ilus') || '';
    if (!/^\/[^/]/.test(src) && !/^https:\/\//i.test(src)) return;
    const img = $('<img>');
    img.attr('src', new URL(src, SITE).href);
    img.attr('alt', el.attr('aria-label') || 'Illustration');
    el.replaceWith(img);
  });
  area.find(DROP).remove();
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
  const images = area.find('img[src]').length;
  const text = area.text().replace(INVISIBLE, '').replace(/\s+/g, ' ').trim();
  if (text.length < 20 && !images) return undefined;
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

type ChapterGroup = {
  label: string;
  chapters: {
    slug: string;
    chapter_no: string | number;
    subtitle?: string;
    locked?: boolean;
  }[];
};

const escapeHtml = (s: string): string =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** The first `groups` array of chapter groups in a payload row. */
function findGroups(node: unknown): ChapterGroup[] | undefined {
  if (!node || typeof node !== 'object') return undefined;
  const groups = (node as { groups?: unknown }).groups;
  if (
    Array.isArray(groups) &&
    groups.every(g => Array.isArray((g as ChapterGroup)?.chapters))
  ) {
    return groups as ChapterGroup[];
  }
  for (const value of Object.values(node)) {
    const found = findGroups(value);
    if (found) return found;
  }
  return undefined;
}

/** The volume groups from the page's `self.__next_f.push([1, "..."])` payload. */
function chapterGroups(html: string): ChapterGroup[] | undefined {
  const push = /self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g;
  let flight = '';
  let m: RegExpExecArray | null;
  while ((m = push.exec(html))) flight += JSON.parse(m[1]) as string;
  for (const line of flight.split('\n')) {
    if (!line.includes('"groups":[')) continue;
    let row: unknown;
    try {
      row = JSON.parse(line.slice(line.indexOf(':') + 1));
    } catch {
      continue; // a text row, not a JSON one
    }
    const found = findGroups(row);
    if (found) return found;
  }
  return undefined;
}

class KDTNovels {
  constructor(private readonly ctx: Context) {}

  private async fetchHtml(url: string): Promise<string> {
    const r = await this.ctx.fetch(url, { headers: HEADERS });
    if (!r.ok) {
      throw fail(
        'KDT Novels returned HTTP ' + r.status + ' for ' + url,
        r.status,
      );
    }
    return r.text();
  }

  private absolute(url: string | undefined): string | undefined {
    if (!url) return undefined;
    return url.startsWith('/') ? SITE + url.slice(1) : url;
  }

  private cards($: CheerioAPI): Work[] {
    const novels: Work[] = [];
    $('a.group[href^="/series/"]').each((_, el) => {
      const card = $(el);
      const heading = card.find('h3');
      // A card the site streams in later has no h3 yet, only the cover.
      const title =
        heading.attr('title') ||
        heading.text().trim() ||
        card.find('img').attr('alt')?.trim();
      if (!title) return;
      novels.push({
        title,
        path: (card.attr('href') || '').slice(1),
        cover: this.absolute(card.find('img').attr('src')),
      });
    });
    return novels;
  }

  async browse(pageNo: number, filters: Values, term: string) {
    let url = SITE + 'search/?page=' + pageNo;
    if (term) url += '&q=' + encodeURIComponent(term);
    if (filters.genre) {
      url += '&genre=' + encodeURIComponent(filters.genre as string);
    }
    return this.cards(parseHTML(await this.fetchHtml(url)));
  }

  async details(novelPath: string): Promise<Details> {
    const url = SITE + novelPath;
    const html = await this.fetchHtml(url);
    const $ = parseHTML(html);
    const title = $('main h1').first();
    const name = title.text().trim();
    if (!name) throw fail('KDT Novels has no novel at ' + url);
    const novel = {
      path: novelPath,
      title: name,
      cover: this.absolute($('meta[property="og:image"]').attr('content')),
    };
    const genres = $('main a[href^="/search/?genre="]')
      .map((_, el) => $(el).text().trim())
      .get()
      .filter(Boolean);
    const summaryBox = $('main .reader-content').first();
    const paragraphs = summaryBox
      .find('p')
      .map((_, el) => $(el).text().trim())
      .get()
      .filter(Boolean);
    const summary = paragraphs.length
      ? paragraphs.join('\n\n')
      : summaryBox.text().trim();

    // "<author> · Art: <artist>" below the title (the view counter after it
    // is a .flex paragraph).
    const credits = title
      .parent()
      .next('p:not(.flex)')
      .text()
      .split(' · Art: ');
    const authors = credits[0].trim() ? [credits[0].trim()] : [];
    const artists = credits[1]?.trim() ? [credits[1].trim()] : [];
    let status: WorkStatus;
    // Only finished or paused series carry a badge next to the title.
    switch (title.siblings('span').first().text().trim().toLowerCase()) {
      case '':
        status = WorkStatus.Ongoing;
        break;
      case 'completed':
        status = WorkStatus.Completed;
        break;
      case 'hiatus':
        status = WorkStatus.OnHiatus;
        break;
      default:
        status = WorkStatus.Unknown;
    }

    const groups = chapterGroups(html);
    if (!groups) {
      throw fail("KDT Novels' page has no chapter list: " + url);
    }
    const chapters: Chapter[] = [];
    for (const group of groups) {
      for (const chapter of group.chapters) {
        let chapterName = group.label + ' · Ch. ' + chapter.chapter_no;
        if (chapter.subtitle) chapterName += ': ' + chapter.subtitle;
        chapters.push({
          title: chapter.locked ? '🔒 ' + chapterName : chapterName,
          path: chapter.slug + '/',
          number: chapters.length + 1,
        });
      }
    }
    return {
      ...novel,
      layout: ChapterLayout.Flat,
      genres,
      summary: summary || undefined,
      authors,
      artists,
      status,
      chapters,
    };
  }

  /** The chapter page as the hidden page shows it, or undefined without a WebView. */
  private async readPage(pageUrl: string): Promise<string | undefined> {
    try {
      return await webview.run(
        { signal: this.ctx.signal, timeout: WEBVIEW_TIMEOUT_MS },
        async page => {
          await page.load(pageUrl, { headers: HEADERS });
          await page.waitFor(
            PAGE_READY,
            { box: CHAPTER_BOX },
            { timeout: WEBVIEW_TIMEOUT_MS - 5_000 },
          );
          return page.evaluate<string>(
            'return document.documentElement.outerHTML;',
          );
        },
      );
    } catch (e) {
      if ((e as { code?: string }).code === 'WEBVIEW_UNAVAILABLE') {
        return undefined;
      }
      this.ctx.signal?.throwIfAborted();
      // The page did not show the text in time (or could not open). As a
      // checkpoint the chapter is not saved: a download fails with this
      // message and can be retried.
      return '';
    }
  }

  async chapter(chapterPath: string): Promise<ChapterResult> {
    const pageUrl = SITE + chapterPath.replace(/^\/+|\/+$/g, '') + '/';
    const html = await this.readPage(pageUrl);
    if (html) {
      const $ = parseHTML(html);
      const text = chapterText($);
      if (text) {
        return {
          state: ChapterState.Ready,
          contentType: ContentType.Novel,
          html: text,
        };
      }
      $('script, style, noscript, template').remove();
      const locked = LOCKED.exec($('body').text().replace(/\s+/g, ' '));
      if (locked) {
        throw fail(
          'KDT Novels says: "' +
            locked[0].trim() +
            '" Unlock it on kdtnovels.net, then refresh the chapter.',
        );
      }
    }
    if (html !== undefined) {
      return {
        state: ChapterState.Checkpoint,
        contentType: ContentType.Novel,
        message:
          'KDT Novels did not load this chapter. Try again, or open it in WebView.',
        noCache: true,
        noPrefetch: true,
      };
    }
    const page = escapeHtml(pageUrl);
    // Without a WebView in the host, the reader script (webview/index.js)
    // replaces this with the text of the site's chapter page; without that
    // script, the note says why and what to do.
    return {
      state: ChapterState.Ready,
      contentType: ContentType.Novel,
      noPrefetch: true,
      html:
        '<div class="kdt-reader" data-kdt-page="' +
        page +
        '">' +
        '<p class="kdt-reader-status">Loading this chapter from KDT Novels\' own page…</p>' +
        '<p class="kdt-reader-help">KDT Novels gives chapter text only to its own chapter page, so this ' +
        'chapter is read from that page inside the reader. If this message stays: turn on "Use plugin custom ' +
        'JavaScript" in the reader settings, or open the chapter in WebView. A downloaded copy holds only this ' +
        'note and loads the text when opened online.</p>' +
        '<p><a href="' +
        page +
        '">Open this chapter on kdtnovels.net</a></p>' +
        '</div>',
    };
  }
}

async function listing(
  ctx: Context,
  page: number,
  filters: Values,
  query = '',
) {
  const items = await new KDTNovels(ctx).browse(page, filters, query.trim());
  return { items, hasNextPage: items.length > 0 };
}
export default definePlugin(
  {
    apiVersion: 3,
    id: 'kdtnovelsnet',
    name: 'KDT Novels',
    version: '1.2.0',
    baseUrl: SITE,
    assets: {
      icon: 'icon.png',
      customJS: 'reader.js',
      customCSS: 'reader.css',
    },
    renderHomepage: () => [{ type: HomepageType.Popular }],
    getFilters() {
      return [
        {
          key: 'genre',
          label: 'Genre',
          type: InputType.Picker,
          defaultValue: '',
          options: [
            { label: 'All', value: '' },
            { label: 'Action', value: 'action' },
            { label: 'Adult', value: 'adult' },
            { label: 'Adventure', value: 'adventure' },
            { label: 'Battle Royale', value: 'battle-royale' },
            { label: 'Childhood Friends', value: 'childhood-friends' },
            { label: 'Cohabitation', value: 'cohabitation' },
            { label: 'Comedy', value: 'comedy' },
            { label: 'Drama', value: 'drama' },
            { label: 'Ecchi', value: 'ecchi' },
            { label: 'Fantasy', value: 'fantasy' },
            { label: 'Gender Bender', value: 'gender-bender' },
            { label: 'Genderswap', value: 'genderswap' },
            { label: 'Gore', value: 'gore' },
            { label: 'Harem', value: 'harem' },
            { label: 'Horror', value: 'horror' },
            { label: 'Idol', value: 'idol' },
            { label: 'Isekai', value: 'isekai' },
            { label: 'Isekai reincarnation', value: 'isekai-reincarnation' },
            { label: 'Magic', value: 'magic' },
            { label: 'Martial Arts', value: 'martial-arts' },
            { label: 'Mature', value: 'mature' },
            { label: 'Mecha', value: 'mecha' },
            { label: 'Monster Girls', value: 'monster-girls' },
            { label: 'Monsters', value: 'monsters' },
            { label: 'Mystery', value: 'mystery' },
            { label: 'Parallel world', value: 'parallel-world' },
            { label: 'Psychological', value: 'psychological' },
            { label: 'Psychological drama', value: 'psychological-drama' },
            { label: 'Reincarnation', value: 'reincarnation' },
            { label: 'Romance', value: 'romance' },
            { label: 'Romance school', value: 'romance-school' },
            { label: 'Romantic Comedy', value: 'romantic-comedy' },
            { label: 'School', value: 'school' },
            { label: 'School Life', value: 'school-life' },
            { label: 'Sci-fi', value: 'sci-fi' },
            { label: 'Seinen', value: 'seinen' },
            { label: 'Sexual Violence', value: 'sexual-violence' },
            { label: 'Shonen', value: 'shonen' },
            { label: 'Shota', value: 'shota' },
            { label: 'Shoujo Ai', value: 'shoujo-ai' },
            { label: 'Shounen', value: 'shounen' },
            { label: 'Slice of Life', value: 'slice-of-life' },
            { label: 'Smut', value: 'smut' },
            { label: 'Supernatural', value: 'supernatural' },
            { label: 'Survival', value: 'survival' },
            { label: 'Time Travel', value: 'time-travel' },
            { label: 'Tragedy', value: 'tragedy' },
            { label: 'Villainess Otome Game', value: 'villainess-otome-game' },
            { label: 'Yamikawa', value: 'yamikawa' },
            { label: 'Youth', value: 'youth' },
            { label: 'Yuri', value: 'yuri' },
          ],
        },
      ];
    },
    search: ({ ctx, page, filters, query }) =>
      listing(ctx, page, filters, query),
    details: ({ ctx, path }) => new KDTNovels(ctx).details(path),

    chapter: ({ ctx, path }) => new KDTNovels(ctx).chapter(path),
  },
  events => {
    events.handle(NekoriEvents.HomepageAction, ({ ctx, page, filters }) =>
      listing(ctx, page, filters),
    );
  },
);
