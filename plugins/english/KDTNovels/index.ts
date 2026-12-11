import { fetchApi } from '@libs/fetch';
import { Filters, FilterTypes } from '@libs/filterInputs';
import { NovelStatus } from '@libs/novelStatus';
import { NekoriBasePlugin } from '@nekori/plugin';
import { CheerioAPI, load as parseHTML } from 'cheerio';

import { Plugin } from '@/types/plugin';

/**
 * kdtnovels.net is a Next.js site.
 *
 * - listing/search: `/search/?page=<n>&genre=<slug>&q=<term>`, 24 cards
 *   (`a.group`) per page, most recently updated first
 * - novel: `/series/<slug>/`; the HTML lists only the expanded volume's
 *   chapters, every volume's chapters are in the server-component payload
 * - chapter: `/<chapter-slug>/`. Its text is given only to the site's own
 *   chapter page: the reader API (`/api/reader/...`) refuses clients that are
 *   not that page running in a browser. parseChapter returns a placeholder; the
 *   reader script (webview/index.js) loads the chapter page in a frame of
 *   Nekori's reader, whose base URL is this plugin's site, and puts the text
 *   the page shows (`div.text-content`) in place of the placeholder.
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

class KDTNovelsPlugin extends NekoriBasePlugin {
  id = 'kdtnovels';
  name = 'KDT Novels';
  icon = 'icon.png';
  site = SITE;
  version = '1.0.0';
  customJS = 'reader.js';
  customCSS = 'reader.css';

  filters = {
    genre: {
      type: FilterTypes.Picker,
      label: 'Genre',
      value: '',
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
  } satisfies Filters;

  private async fetchHtml(url: string): Promise<string> {
    const r = await fetchApi(url, { headers: HEADERS });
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

  private cards($: CheerioAPI): Plugin.NovelItem[] {
    const novels: Plugin.NovelItem[] = [];
    $('a.group[href^="/series/"]').each((_, el) => {
      const card = $(el);
      const title = card.find('h3');
      novels.push({
        name: title.attr('title') || title.text().trim(),
        path: (card.attr('href') || '').slice(1),
        cover: this.absolute(card.find('img').attr('src')),
      });
    });
    return novels;
  }

  async popularNovels(
    pageNo: number,
    {
      showLatestNovels,
      filters,
    }: Plugin.PopularNovelsOptions<typeof this.filters>,
  ): Promise<Plugin.NovelItem[]> {
    let url = SITE + 'search/?page=' + pageNo;
    if (!showLatestNovels && filters?.genre?.value) {
      url += '&genre=' + encodeURIComponent(filters.genre.value);
    }
    return this.cards(parseHTML(await this.fetchHtml(url)));
  }

  async searchNovels(
    searchTerm: string,
    pageNo: number,
  ): Promise<Plugin.NovelItem[]> {
    const url =
      SITE +
      'search/?q=' +
      encodeURIComponent(searchTerm.trim()) +
      '&page=' +
      pageNo;
    return this.cards(parseHTML(await this.fetchHtml(url)));
  }

  async parseNovel(novelPath: string): Promise<Plugin.SourceNovel> {
    const url = SITE + novelPath;
    const html = await this.fetchHtml(url);
    const $ = parseHTML(html);
    const title = $('main h1').first();
    const name = title.text().trim();
    if (!name) throw fail('KDT Novels has no novel at ' + url);
    const novel: Plugin.SourceNovel = {
      path: novelPath,
      name,
      cover: this.absolute($('meta[property="og:image"]').attr('content')),
    };
    const genres = $('main a[href^="/search/?genre="]')
      .map((_, el) => $(el).text().trim())
      .get()
      .join(', ');
    if (genres) novel.genres = genres;
    const summaryBox = $('main .reader-content').first();
    const paragraphs = summaryBox
      .find('p')
      .map((_, el) => $(el).text().trim())
      .get()
      .filter(Boolean);
    const summary = paragraphs.length
      ? paragraphs.join('\n\n')
      : summaryBox.text().trim();
    if (summary) novel.summary = summary;
    // "<author> · Art: <artist>" below the title (the view counter after it
    // is a .flex paragraph).
    const credits = title
      .parent()
      .next('p:not(.flex)')
      .text()
      .split(' · Art: ');
    if (credits[0].trim()) novel.author = credits[0].trim();
    if (credits[1]?.trim()) novel.artist = credits[1].trim();
    // Only finished or paused series carry a badge next to the title.
    switch (title.siblings('span').first().text().trim().toLowerCase()) {
      case '':
        novel.status = NovelStatus.Ongoing;
        break;
      case 'completed':
        novel.status = NovelStatus.Completed;
        break;
      case 'hiatus':
        novel.status = NovelStatus.OnHiatus;
        break;
      default:
        novel.status = NovelStatus.Unknown;
    }

    const groups = chapterGroups(html);
    if (!groups) {
      throw fail("KDT Novels' page has no chapter list: " + url);
    }
    const chapters: Plugin.ChapterItem[] = [];
    for (const group of groups) {
      for (const chapter of group.chapters) {
        let chapterName = group.label + ' · Ch. ' + chapter.chapter_no;
        if (chapter.subtitle) chapterName += ': ' + chapter.subtitle;
        chapters.push({
          name: chapter.locked ? '🔒 ' + chapterName : chapterName,
          path: chapter.slug + '/',
          chapterNumber: chapters.length + 1,
        });
      }
    }
    novel.chapters = chapters;
    return novel;
  }

  async parseChapter(chapterPath: string): Promise<Plugin.ChapterContent> {
    const page = escapeHtml(SITE + chapterPath.replace(/^\/+|\/+$/g, '') + '/');
    // The reader script (webview/index.js) replaces this with the text of the
    // site's chapter page; without it, the note says why and what to do.
    return {
      state: 'ready',
      type: 'novel',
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

export default new KDTNovelsPlugin();
