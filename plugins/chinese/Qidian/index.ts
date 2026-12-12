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
import { get as getCookies, set as setCookie } from '@nekori/cookie';
import { load as loadCheerio } from 'cheerio';

const FEMALE_CATEGORIES = new Set([
  '80',
  '81',
  '82',
  '83',
  '84',
  '85',
  '86',
  '87',
  '88',
  '30083',
  '30120',
]);

const CSRF_CHARS =
  'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

type CsrfToken = { token: string; fromJar: boolean };

let cachedCsrfToken: string | undefined;
let csrfResolution: Promise<CsrfToken> | undefined;

function timestamp(value: string | null | undefined) {
  const ms = Date.parse(value || '');
  return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
}

class Qidian {
  constructor(private readonly ctx: Context) {}

  private isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
  }

  private absoluteUrl(path: string): string {
    if (/^https?:\/\//i.test(path)) return path;
    if (path.startsWith('//')) return `https:${path}`;
    return `${this.ctx.baseUrl}${path.startsWith('/') ? path : `/${path}`}`;
  }

  private normalizeCover(
    path: string | undefined,
    bookId?: string,
  ): string | undefined {
    const raw =
      path ||
      (bookId ? `//bookcover.yuewen.com/qdbimg/349573/${bookId}/180` : '');
    return raw ? this.absoluteUrl(raw) : undefined;
  }

  private parseNovelId(path: string): string | undefined {
    return path.match(/\/(?:book|chapter)\/(\d+)/)?.[1];
  }

  private generateCsrfToken(): string {
    let token = '';
    for (let i = 0; i < 40; i += 1) {
      token += CSRF_CHARS[Math.floor(Math.random() * CSRF_CHARS.length)];
    }
    return token;
  }

  private updateCsrfFromResponse(response: Response): void {
    const setCookieHeader =
      response.headers.get('set-cookie') || response.headers.get('Set-Cookie');
    const match = setCookieHeader?.match(/(?:^|[,;\s])_csrfToken=([^;,\s]+)/);
    if (match?.[1]) {
      cachedCsrfToken = match[1];
    }
  }

  private async resolveCsrfToken(rejectedToken?: string): Promise<CsrfToken> {
    // Concurrent chapter requests must share cookie initialization/rotation.
    if (csrfResolution) {
      const csrf = await csrfResolution;
      if (!rejectedToken || csrf.token !== rejectedToken) return csrf;
    }
    if (!csrfResolution) {
      csrfResolution = this.readCsrfToken(rejectedToken).finally(() => {
        csrfResolution = undefined;
      });
    }
    return csrfResolution;
  }

  private async readCsrfToken(rejectedToken?: string): Promise<CsrfToken> {
    try {
      const cookies = await getCookies(this.ctx.baseUrl);
      const token = cookies?.['_csrfToken']?.value?.trim();
      if (token && token !== rejectedToken) {
        cachedCsrfToken = token;
        return { token, fromJar: true };
      }
    } catch {
      // Fallback when host cookie reader is unavailable
    }

    if (!cachedCsrfToken || cachedCsrfToken === rejectedToken) {
      cachedCsrfToken = this.generateCsrfToken();
    }
    const token = cachedCsrfToken;
    try {
      await setCookie(this.ctx.baseUrl, {
        name: '_csrfToken',
        value: token,
        domain: '.qidian.com',
        path: '/',
      });
      return { token, fromJar: true };
    } catch {
      return { token, fromJar: false };
    }
  }

  private async requestWebcommon(
    endpointPath: string,
    params: URLSearchParams,
    referer = `${this.ctx.baseUrl}/`,
  ): Promise<Record<string, unknown>> {
    const request = (csrf: CsrfToken) => {
      params.set('_csrfToken', csrf.token);
      const headers: Record<string, string> = { Referer: referer };
      if (!csrf.fromJar) {
        headers.Cookie = `_csrfToken=${csrf.token}`;
      }
      return this.ctx.fetch(
        `${this.ctx.baseUrl}${endpointPath}?${params.toString()}`,
        {
          headers,
        },
      );
    };

    const csrf = await this.resolveCsrfToken();
    let response = await request(csrf);
    this.updateCsrfFromResponse(response);

    if (response.status === 403) {
      response = await request(await this.resolveCsrfToken(csrf.token));
      this.updateCsrfFromResponse(response);
    }

    if (!response.ok) {
      throw new Error(
        `Qidian API request failed (${endpointPath}): HTTP ${response.status}`,
      );
    }

    let payload: unknown;
    try {
      payload = JSON.parse(await response.text());
    } catch {
      throw new Error('Qidian returned invalid JSON data');
    }

    if (!this.isRecord(payload) || payload.code !== 0) {
      const message =
        this.isRecord(payload) && typeof payload.msg === 'string'
          ? payload.msg
          : 'Unknown response';
      throw new Error(`Qidian API error: ${message}`);
    }

    return this.isRecord(payload.data) ? payload.data : {};
  }

  private parseRecordsToNovels(records: unknown[]): Work[] {
    const novels: Work[] = [];
    const seen = new Set<string>();
    for (const record of records) {
      if (!this.isRecord(record)) continue;
      const idValue = record.bid ?? record.bookId;
      const id =
        typeof idValue === 'number' || typeof idValue === 'string'
          ? String(idValue)
          : '';
      const name = typeof record.bName === 'string' ? record.bName.trim() : '';
      if (!/^\d+$/.test(id) || !name || seen.has(id)) continue;
      seen.add(id);

      const image =
        typeof record.imgUrl === 'string' ? record.imgUrl : undefined;
      novels.push({
        title: name,
        path: `/book/${id}/`,
        cover: this.normalizeCover(image, id),
      });
    }
    return novels;
  }

  private async fetchSearchResults(
    term: string,
    pageNo: number,
    filters?: Values,
    latest = false,
  ): Promise<Work[]> {
    const params = new URLSearchParams({
      kw: term,
      pageNum: String(pageNo),
    });
    if (latest) params.set('orderBy', '4');

    if (filters) {
      const selectedCategory = (filters.category as string) || '';
      const selectedGender = (filters.gender as string) || '';
      const isFemaleCategory = FEMALE_CATEGORIES.has(selectedCategory);

      if (selectedGender === 'female' || isFemaleCategory) {
        params.set('siteid', '0');
      } else if (selectedGender === 'male') {
        params.set('siteid', '1');
      }

      if (selectedCategory) {
        const compatibleCategory =
          selectedGender === 'female' && !isFemaleCategory
            ? ''
            : selectedCategory;
        if (compatibleCategory) params.set('catId', compatibleCategory);
      }

      if (filters.sort as string) params.set('orderBy', filters.sort as string);
      if (filters.access as string) params.set('vip', filters.access as string);
      if (filters.length as string)
        params.set('size', filters.length as string);
      if (filters.status as string)
        params.set('state', filters.status as string);
      if (filters.quality as string)
        params.set('sign', filters.quality as string);
      if (filters.updated as string)
        params.set('update', filters.updated as string);
    }

    const referer = `${this.ctx.baseUrl}/so/${encodeURIComponent(term)}.html`;
    const data = await this.requestWebcommon(
      '/webcommon/search/list',
      params,
      referer,
    );
    const bookInfo = this.isRecord(data.bookInfo) ? data.bookInfo : undefined;
    if (!bookInfo || !Array.isArray(bookInfo.records)) {
      throw new Error('Qidian search response did not contain novel records');
    }

    return this.parseRecordsToNovels(bookInfo.records);
  }

  async browse(pageNo: number, filters: Values, term: string, latest: boolean) {
    if (!Number.isInteger(pageNo) || pageNo < 1) return [];

    const keyword = term || String(filters.keyword || '').trim();
    if (keyword) {
      return this.fetchSearchResults(keyword, pageNo, filters, latest);
    }

    const selectedCategory = (filters.category as string) || '';
    const selectedGender = (filters.gender as string) || 'male';
    const isFemaleCategory = FEMALE_CATEGORIES.has(selectedCategory);
    const category =
      selectedGender === 'female' && !isFemaleCategory
        ? '80'
        : selectedCategory || '21';
    const gender = FEMALE_CATEGORIES.has(category) ? 'female' : 'male';

    const params = new URLSearchParams({
      catId: category,
      gender,
      pageNum: String(pageNo),
    });
    const sort = (filters.sort as string) || (latest ? '4' : '');
    if (sort) params.set('orderBy', sort);
    if (filters.access as string) params.set('isvip', filters.access as string);
    if (filters.length as string) params.set('size', filters.length as string);
    if (filters.status as string)
      params.set('isfinish', filters.status as string);
    if (filters.quality as string)
      params.set('sign', filters.quality as string);
    if (filters.updated as string)
      params.set('update', filters.updated as string);

    const referer =
      gender === 'female'
        ? `${this.ctx.baseUrl}/mm/all/chanId${category}/`
        : `${this.ctx.baseUrl}/all/chanId${category}/`;

    const data = await this.requestWebcommon(
      '/webcommon/category/list',
      params,
      referer,
    );
    if (!Array.isArray(data.records)) {
      throw new Error('Qidian category response did not contain novel records');
    }

    return this.parseRecordsToNovels(data.records);
  }

  private formatDescription(rawDesc: string): string {
    if (!rawDesc) return '';
    return loadCheerio(`<div>${rawDesc.replace(/<br\s*\/?>/gi, '\n')}</div>`)
      .text()
      .split('\n')
      .map(line => line.replace(/^[\s\u3000]+/, '').trim())
      .filter(Boolean)
      .join('\n');
  }

  async details(novelPath: string): Promise<Details> {
    const bookId = this.parseNovelId(novelPath);
    if (!bookId) throw new Error(`Invalid Qidian novel path: ${novelPath}`);

    const referer = `${this.ctx.baseUrl}/book/${bookId}/`;
    const catalogData = await this.requestWebcommon(
      '/webcommon/book/mCategory',
      new URLSearchParams({ bookId }),
      referer,
    );

    const chapters: Chapter[] = [];
    const seen = new Set<string>();
    let firstChapterId: string | undefined;

    if (Array.isArray(catalogData.vs)) {
      for (const volume of catalogData.vs) {
        if (!this.isRecord(volume) || !Array.isArray(volume.cs)) continue;
        const isVipVolume = volume.vS === 1;
        for (const chap of volume.cs) {
          if (!this.isRecord(chap)) continue;
          const cid =
            typeof chap.id === 'number' || typeof chap.id === 'string'
              ? String(chap.id)
              : '';
          const cName = typeof chap.cN === 'string' ? chap.cN.trim() : '';
          if (!cid || !cName || seen.has(cid)) continue;
          seen.add(cid);
          if (!firstChapterId) firstChapterId = cid;

          const isLocked = chap.sS === 0 || (isVipVolume && chap.sS !== 1);
          const releaseTime =
            typeof chap.uT === 'string' && chap.uT.trim()
              ? chap.uT.trim()
              : null;
          chapters.push({
            title: isLocked ? `🔒 ${cName}` : cName,
            path: `/chapter/${bookId}/${cid}/`,
            releasedAt: timestamp(
              releaseTime?.replace(
                /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})$/,
                '$1T$2+08:00',
              ),
            ),
          });
        }
      }
    }

    let bookInfo: Record<string, unknown> | undefined;
    if (firstChapterId) {
      const chapterData = await this.requestWebcommon(
        '/webcommon/chapter/getMChapterInfo',
        new URLSearchParams({ bookId, chapterId: firstChapterId }),
        referer,
      ).catch(() => undefined);
      if (chapterData && this.isRecord(chapterData.bookInfo)) {
        bookInfo = chapterData.bookInfo;
      }
    }

    const name =
      (typeof bookInfo?.bookName === 'string' && bookInfo.bookName.trim()) ||
      (typeof catalogData.bookName === 'string' &&
        catalogData.bookName.trim()) ||
      `Qidian ${bookId}`;
    const author =
      (typeof bookInfo?.authorName === 'string' &&
        bookInfo.authorName.trim()) ||
      (this.isRecord(catalogData.authorInfo) &&
      typeof catalogData.authorInfo.authorName === 'string'
        ? catalogData.authorInfo.authorName.trim()
        : '');
    const summary =
      typeof bookInfo?.desc === 'string'
        ? this.formatDescription(bookInfo.desc.trim())
        : '';

    const genresSet = new Set<string>();
    const addGenre = (value: unknown) => {
      if (typeof value === 'string') {
        const trimmed = value.trim();
        if (trimmed) genresSet.add(trimmed);
      }
    };
    addGenre(bookInfo?.chanName);
    addGenre(bookInfo?.subCateName);
    if (this.isRecord(bookInfo?.bookTag)) {
      addGenre(bookInfo.bookTag.tagName);
    }
    if (Array.isArray(bookInfo?.bookLabels)) {
      for (const label of bookInfo.bookLabels) {
        if (this.isRecord(label)) {
          addGenre(label.tag);
        }
      }
    }

    const statusText =
      (typeof bookInfo?.bookStatus === 'string' && bookInfo.bookStatus) ||
      (typeof bookInfo?.actionStatus === 'string' && bookInfo.actionStatus) ||
      (typeof catalogData.bookStatus === 'string' && catalogData.bookStatus) ||
      (typeof catalogData.actionStatus === 'string' &&
        catalogData.actionStatus) ||
      '';
    const isCompleted = /完结|完本/.test(statusText);

    return {
      layout: ChapterLayout.Flat,
      title: name,
      path: `/book/${bookId}/`,
      cover: this.normalizeCover(undefined, bookId),
      authors: author ? [author] : [],
      summary: summary || undefined,
      genres: [...genresSet],
      status: isCompleted ? WorkStatus.Completed : WorkStatus.Ongoing,
      chapters,
    };
  }

  async chapter(chapterPath: string): Promise<ChapterResult> {
    const match = chapterPath.match(/\/chapter\/(\d+)\/(\d+)/);
    if (!match) throw new Error(`Invalid Qidian chapter path: ${chapterPath}`);

    const [, bookId, chapterId] = match;
    const data = await this.requestWebcommon(
      '/webcommon/chapter/getMChapterInfo',
      new URLSearchParams({ bookId, chapterId }),
      `${this.ctx.baseUrl}/chapter/${bookId}/${chapterId}/`,
    );

    const chapterInfo = this.isRecord(data.chapterInfo)
      ? data.chapterInfo
      : undefined;
    const rawContent =
      typeof chapterInfo?.content === 'string'
        ? chapterInfo.content.trim()
        : '';

    const $ = loadCheerio(
      `<div>${rawContent.replace(/<br\s*\/?>/gi, '\n')}</div>`,
    );
    const paragraphs: string[] = [];
    $('p').each((_index, element) => {
      for (const line of $(element).text().split('\n')) {
        const text = line.replace(/[\u00a0\u3000]+/g, ' ').trim();
        if (text) paragraphs.push(text);
      }
    });

    if (!paragraphs.length && rawContent) {
      for (const line of $.text().split('\n')) {
        const text = line.replace(/[\u00a0\u3000]+/g, ' ').trim();
        if (text) paragraphs.push(text);
      }
    }

    if (!paragraphs.length) {
      throw new Error('Qidian chapter content was empty or unavailable');
    }

    const html = paragraphs
      .map(
        text =>
          `<p>${text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>`,
      )
      .join('');
    return { state: ChapterState.Ready, contentType: ContentType.Novel, html };
  }

  resolveUrl(path: string, isNovel = true): string {
    const value = path.trim();
    if (isNovel) {
      const bookId = this.parseNovelId(value);
      if (bookId) return `${this.ctx.baseUrl}/book/${bookId}/`;
    }
    const chapter = value.match(/\/chapter\/(\d+)\/(\d+)/);
    if (chapter) {
      return `${this.ctx.baseUrl}/chapter/${chapter[1]}/${chapter[2]}/`;
    }
    return this.absoluteUrl(value);
  }
}

async function listing(
  ctx: Context,
  page: number,
  filters: Values,
  query = '',
  latest = false,
) {
  const items = await new Qidian(ctx).browse(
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
    id: 'qidian.com',
    name: 'Qidian',
    version: '1.1.0',
    baseUrl: 'https://www.qidian.com',
    assets: { icon: 'icon.svg' },
    renderHomepage: () => [
      { type: HomepageType.Popular },
      { type: HomepageType.Latest },
    ],
    getFilters() {
      return [
        {
          key: 'keyword',
          label: '关键词搜索 (Search Keyword)',
          type: InputType.Text,
          defaultValue: '',
        },
        {
          key: 'category',
          label: '分类 (Category)',
          type: InputType.Picker,
          defaultValue: '',
          options: [
            { label: '全部 / 默认玄幻 (All / Default)', value: '' },
            { label: '男频·玄幻 (Male - Xuanhuan)', value: '21' },
            { label: '男频·奇幻 (Male - Fantasy)', value: '1' },
            { label: '男频·武侠 (Male - Wuxia)', value: '2' },
            { label: '男频·仙侠 (Male - Xianxia)', value: '22' },
            { label: '男频·都市 (Male - Urban)', value: '4' },
            { label: '男频·现实 (Male - Realistic Fiction)', value: '15' },
            { label: '男频·军事 (Male - Military)', value: '6' },
            { label: '男频·历史 (Male - Historical)', value: '5' },
            { label: '男频·游戏 (Male - Gaming)', value: '7' },
            { label: '男频·体育 (Male - Sports)', value: '8' },
            { label: '男频·科幻 (Male - Science Fiction)', value: '9' },
            { label: '男频·悬疑灵异 (Male - Mystery)', value: '10' },
            { label: '男频·诸天无限 (Male - Endless Worlds)', value: '20109' },
            { label: '男频·轻小说 (Male - Light Novel)', value: '12' },
            { label: '男频·短篇 (Male - Short Stories)', value: '20076' },
            { label: '女频·古代言情 (Female - Ancient Romance)', value: '80' },
            { label: '女频·仙侠奇缘 (Female - Immortal Romance)', value: '81' },
            { label: '女频·现代言情 (Female - Modern Romance)', value: '82' },
            { label: '女频·浪漫青春 (Female - Romantic Youth)', value: '83' },
            { label: '女频·玄幻言情 (Female - Fantasy Romance)', value: '84' },
            {
              label: '女频·悬疑推理 (Female - Mystery & Suspense)',
              value: '85',
            },
            { label: '女频·科幻空间 (Female - Sci-Fi Space)', value: '86' },
            { label: '女频·轻小说 (Female - Light Novel)', value: '87' },
            { label: '女频·游戏竞技 (Female - Gaming & Sports)', value: '88' },
            {
              label: '女频·现实生活 (Female - Realistic Life)',
              value: '30120',
            },
            { label: '女频·短篇 (Female - Short Stories)', value: '30083' },
          ],
        },
        {
          key: 'gender',
          label: '频道 (Audience)',
          type: InputType.Picker,
          defaultValue: '',
          options: [
            { label: '全部 / 默认男频 (All / Default Male)', value: '' },
            { label: '男频 (Male-Oriented)', value: 'male' },
            { label: '女频 (Female-Oriented)', value: 'female' },
          ],
        },
        {
          key: 'sort',
          label: '排序 (Sort By)',
          type: InputType.Picker,
          defaultValue: '',
          options: [
            { label: '人气 (Popularity)', value: '' },
            { label: '时间 (Recently Updated)', value: '4' },
            { label: '字数 (Word Count)', value: '3' },
            { label: '收藏 (Favorites)', value: '11' },
            { label: '周推荐 (Weekly Recommendations)', value: '9' },
            { label: '月推荐 (Monthly Recommendations)', value: '10' },
            { label: '总推荐 (Total Recommendations)', value: '2' },
            { label: '月票 (Monthly Tickets)', value: '12' },
            { label: '点击 (Views)', value: '1' },
          ],
        },
        {
          key: 'access',
          label: '收费类型 (Access)',
          type: InputType.Picker,
          defaultValue: '',
          options: [
            { label: '全部 (All)', value: '' },
            { label: '免费 (Free)', value: '0' },
            { label: 'VIP (VIP)', value: '1' },
          ],
        },
        {
          key: 'length',
          label: '字数 (Length)',
          type: InputType.Picker,
          defaultValue: '',
          options: [
            { label: '不限 (Any Length)', value: '' },
            { label: '30万字以下 (Under 300K)', value: '1' },
            { label: '30万–50万字 (300K–500K)', value: '2' },
            { label: '50万–100万字 (500K–1M)', value: '3' },
            { label: '100万–200万字 (1M–2M)', value: '4' },
            { label: '200万字以上 (Over 2M)', value: '5' },
          ],
        },
        {
          key: 'status',
          label: '状态 (Status)',
          type: InputType.Picker,
          defaultValue: '',
          options: [
            { label: '全部 (All)', value: '' },
            { label: '连载 (Ongoing)', value: '0' },
            { label: '完本 (Completed)', value: '1' },
          ],
        },
        {
          key: 'quality',
          label: '作品品质 (Quality)',
          type: InputType.Picker,
          defaultValue: '',
          options: [
            { label: '不限 (Any)', value: '' },
            { label: '签约作品 (Contracted)', value: '1' },
            { label: "精品小说 (Editor's Choice)", value: '2' },
          ],
        },
        {
          key: 'updated',
          label: '更新时间 (Updated Within)',
          type: InputType.Picker,
          defaultValue: '',
          options: [
            { label: '不限 (Any Time)', value: '' },
            { label: '三日内 (3 Days)', value: '1' },
            { label: '七日内 (7 Days)', value: '2' },
            { label: '半月内 (15 Days)', value: '3' },
            { label: '一月内 (30 Days)', value: '4' },
          ],
        },
      ];
    },
    search: ({ ctx, page, filters, query }) =>
      listing(ctx, page, filters, query),
    details: ({ ctx, path }) => new Qidian(ctx).details(path),

    chapter: ({ ctx, path }) => new Qidian(ctx).chapter(path),
    resolveUrl: ({ ctx, path, kind }) =>
      new Qidian(ctx).resolveUrl(path, kind === 'work'),
  },
  events => {
    events.handle(
      NekoriEvents.HomepageAction,
      ({ ctx, page, filters, action }) =>
        listing(ctx, page, filters, '', action.type === HomepageType.Latest),
    );
  },
);
