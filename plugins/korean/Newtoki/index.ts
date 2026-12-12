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
import { get, setFromResponse } from '@nekori/cookie';
import {
  Buffer,
  encodeHtmlEntities,
  getUserAgent,
  NodeCrypto,
} from '@nekori/utils';
import { load as loadCheerio } from 'cheerio';

// https://t.me/s/newtoki_url
const SITE = 'https://toki34.com';

function timestamp(value: string | null | undefined) {
  const ms = Date.parse(value || '');
  return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
}

class Newtoki {
  constructor(private readonly ctx: Context) {}

  private async fetchText(url: string, init: Parameters<Context['fetch']>[1]) {
    const response = await this.ctx.fetch(url, init);
    return response.ok ? response.text() : '';
  }
  private defaultHeaders(): Record<string, string> {
    return {
      'Referer': this.ctx.baseUrl,
      'Accept':
        'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    };
  }

  // --- Base64url helpers ---
  private base64urlEncode(buf: Uint8Array): string {
    return Buffer.from(buf)
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/g, '');
  }

  private base64urlDecode(str: string): Uint8Array {
    let s = str.replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4 !== 0) s += '=';
    return Buffer.from(s, 'base64');
  }

  private textToParagraphs(text: string): string {
    return text
      .split(/\n{2,}/)
      .map((p: string) => p.trim())
      .filter((p: string) => p.length > 0)
      .map((p: string) => `<p>${encodeHtmlEntities(p)}</p>`)
      .join('');
  }

  private hmacSha256(key: string, message: string): string {
    const hmac = NodeCrypto.createHmac('sha256', key);
    hmac.update(message);
    return this.base64urlEncode(new Uint8Array(hmac.digest()));
  }

  // --- XOR decrypt payload ---
  private xorDecrypt(payload: string, key: string): string {
    const payloadBytes = this.base64urlDecode(payload);
    const keyBytes = this.base64urlDecode(key);
    const result = new Uint8Array(payloadBytes.length);
    for (let i = 0; i < payloadBytes.length; i++) {
      result[i] = payloadBytes[i] ^ keyBytes[i % keyBytes.length];
    }
    return new TextDecoder('utf-8').decode(result);
  }

  // --- Novel list parsing ---
  private parseNovelList($: any): Work[] {
    const novels: Work[] = [];

    $('a.novel-card').each((_i: number, el: any) => {
      const $el = $(el);
      const path = $el.attr('href') || '';
      const name = $el.find('.nv-title').text().trim();
      const cover = $el.find('.nv-thumb img').attr('src') || undefined;

      if (name && path) {
        novels.push({ title: name, path, cover });
      }
    });

    return novels;
  }

  async browse(pageNo: number, filters: Values, term: string) {
    const url = new URL(`${this.ctx.baseUrl}/novel`);

    if (pageNo > 1) {
      url.searchParams.set('page', pageNo.toString());
    }

    if (term) url.searchParams.set('q', term);
    if (filters) {
      if (filters.sort as string) {
        url.searchParams.set('sort', filters.sort as string);
      }
      if (filters.genre as string) {
        url.searchParams.set('g', filters.genre as string);
      }
      if (filters.platform as string) {
        url.searchParams.set('p', filters.platform as string);
      }
    }

    const body = await this.fetchText(url.toString(), {
      headers: this.defaultHeaders(),
    });
    if (!body) {
      throw new Error(
        'This website is using Cloudflare to protect against malicious bots. Use WebView to bypass it.',
      );
    }
    const $ = loadCheerio(body);

    const novels = this.parseNovelList($);

    return novels;
  }

  async details(novelPath: string): Promise<Details> {
    const url = `${this.ctx.baseUrl}${novelPath}`;
    const body = await this.fetchText(url, { headers: this.defaultHeaders() });
    if (!body) {
      throw new Error(
        'This website is using Cloudflare to protect against malicious bots. Use WebView to bypass it.',
      );
    }
    const $ = loadCheerio(body);

    // Parse novel info
    const name = $('section.novel-detail .nd-info h1').text().trim();
    const cover =
      $('section.novel-detail .nd-thumb img').attr('src') || undefined;
    const authorText = $('section.novel-detail .nd-meta span')
      .first()
      .text()
      .trim();
    const summary = $('section.novel-detail .nd-desc').text().trim();
    const genres = $('section.novel-detail .hero-v2-tags a')
      .map((_i: number, el: any) => $(el).text().replace('#', '').trim())
      .get()
      .filter(Boolean);

    // Parse chapters
    const chapters: Chapter[] = [];
    $('ul.novel-eps > li').each((_i: number, el: any) => {
      const $el = $(el);
      const chapterLink = $el.find('a');
      const chapterPath = chapterLink.attr('href') || '';
      const chapterName = $el.find('.ne-title').text().trim();
      const releaseTime = $el.find('.ne-date').text().trim();
      const epNum = $el.attr('data-ep');

      if (chapterPath) {
        chapters.push({
          title: chapterName || `${epNum}화`,
          path: chapterPath,
          releasedAt: this.convertDate(releaseTime),
          number:
            epNum && Number.isFinite(Number(epNum)) ? Number(epNum) : undefined,
        });
      }
    });

    // Chapters are listed newest-first on the page, reverse for correct order
    chapters.reverse();

    const novel: Details = {
      layout: ChapterLayout.Flat,
      path: novelPath,
      title: name,
      authors: [authorText].filter(Boolean),
      summary,
      genres,
      cover,
      status: WorkStatus.Unknown,
      chapters,
    };

    return novel;
  }

  // Format: "yy. mm. dd."
  convertDate(date: string) {
    const [yy, mm, dd] = date.split('.').map(s => s.trim());
    if (!dd || !mm || !yy) return undefined;
    return timestamp(
      `20${yy}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}T00:00:00+09:00`,
    );
  }

  async chapter(chapterPath: string): Promise<ChapterResult> {
    const url = `${this.ctx.baseUrl}${chapterPath}`;
    const userAgent = getUserAgent();

    const pageHtml = await this.fetchText(url, {
      headers: { ...this.defaultHeaders(), 'User-Agent': userAgent },
    });

    const tokenMatch =
      pageHtml.match(
        /\\"token\\":\\"(eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)?)\\"/,
      ) ||
      pageHtml.match(
        /"token":"(eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)?)"/,
      );
    if (!tokenMatch) {
      throw new Error('Unable to load content (token not found).');
    }
    const token = tokenMatch[1];

    const pathMatch = chapterPath.match(/\/novel\/(\d+)\/(\d+)/);
    if (!pathMatch) {
      throw new Error('Invalid chapter path.');
    }
    const novelId = pathMatch[1];
    const episodeId = pathMatch[2];

    let nvCookie = '';

    const nvRes = await this.ctx.fetch(`${this.ctx.baseUrl}/api/nv-issue`, {
      method: 'POST',
      headers: {
        ...this.defaultHeaders(),
        'User-Agent': userAgent,
        'Content-Type': 'application/json',
      },
    });

    const setCookieHeader = nvRes.headers?.get?.('set-cookie') || '';

    if (setCookieHeader) {
      const nvFromHeader = setCookieHeader.match(/nv=([A-Za-z0-9_.-]+)/);
      if (nvFromHeader) {
        nvCookie = nvFromHeader[1];
      }
      await setFromResponse(this.ctx.baseUrl, setCookieHeader);
    }

    if (!nvCookie) {
      const cookiesAfter = await get(this.ctx.baseUrl);
      nvCookie = cookiesAfter.nv?.value || '';
    }

    if (!nvCookie) {
      throw new Error('Unable to load content (nv cookie not found).');
    }

    // Generate nonce
    const nonceBytes = NodeCrypto.randomBytes(24);
    const nonce = this.base64urlEncode(nonceBytes);

    const proofMessage = `${token}.${nonce}.${userAgent}`;
    const proof = this.hmacSha256(nvCookie, proofMessage);
    const contentRes = await this.ctx.fetch(
      `${this.ctx.baseUrl}/api/novel-content`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': userAgent,
          'x-novel-client': 'shadow-v2',
          'Origin': this.ctx.baseUrl,
          'Referer': url,
          'Sec-Fetch-Site': 'same-origin',
          'Sec-Fetch-Mode': 'cors',
        },
        body: JSON.stringify({ novelId, episodeId, token, nonce, proof }),
      },
    );

    const contentJson = await contentRes.json();

    if (!contentJson.ok || contentJson.empty || !contentJson.payload) {
      throw new Error('Unable to load content (json error).');
    }
    const xorKey = nvCookie.split('.')[0] || '';
    if (!xorKey) {
      throw new Error('Decryption key not available.');
    }

    const decrypted = this.xorDecrypt(contentJson.payload, xorKey);

    // Parse the decrypted content
    let chapterHtml = '';
    try {
      const parsed = JSON.parse(decrypted);
      if (parsed.kind === 'html' && typeof parsed.html === 'string') {
        chapterHtml = parsed.html;
      } else if (parsed.kind === 'text' && typeof parsed.text === 'string') {
        chapterHtml = this.textToParagraphs(parsed.text);
      } else {
        chapterHtml = this.textToParagraphs(decrypted);
      }
    } catch {
      chapterHtml = this.textToParagraphs(decrypted);
    }

    if (!chapterHtml) throw new Error('No content available.');
    return {
      html: chapterHtml,
      state: ChapterState.Ready,
      contentType: ContentType.Novel,
    };
  }

  resolveUrl(path: string): string {
    return `${this.ctx.baseUrl}${path}`;
  }
}

async function listing(
  ctx: Context,
  page: number,
  filters: Values,
  query = '',
) {
  const items = await new Newtoki(ctx).browse(page, filters, query.trim());
  return { items, hasNextPage: items.length > 0 };
}
export default definePlugin(
  {
    apiVersion: 3,
    id: 'newtoki.novel',
    name: 'Newtoki',
    version: '1.2.0',
    baseUrl: SITE,
    assets: { icon: 'icon.png' },
    imageRequestInit: {
      headers: {
        Referer: SITE + '/',
      },
    },
    renderHomepage: () => [{ type: HomepageType.Popular }],
    getFilters() {
      const getLabel = (kr: string, en: string) => `${kr} (${en})`;
      return [
        {
          key: 'sort',
          label: getLabel('정렬', 'Sort'),
          type: InputType.Picker,
          defaultValue: '',
          options: [
            { label: getLabel('최신순', 'Latest'), value: '' },
            { label: getLabel('북마크순', 'Bookmarks'), value: 'bookmarks' },
            { label: getLabel('조회순', 'Views'), value: 'views' },
          ],
        },
        {
          key: 'genre',
          label: getLabel('장르', 'Genre'),
          type: InputType.Picker,
          defaultValue: '',
          options: [
            { label: getLabel('전체', 'All'), value: '' },
            { label: getLabel('판타지', 'Fantasy'), value: '판타지' },
            { label: getLabel('무협', 'Martial Arts'), value: '무협' },
            { label: getLabel('19금', 'Adult (19+)'), value: '19금' },
            { label: getLabel('현대', 'Modern'), value: '현대' },
            { label: getLabel('로맨스', 'Romance'), value: '로맨스' },
            {
              label: getLabel('로맨스 판타지', 'Romance Fantasy'),
              value: '로맨스 판타지',
            },
            { label: 'BL', value: 'BL' },
            { label: getLabel('라노벨', 'Light Novel'), value: '라노벨' },
            { label: getLabel('기타', 'Other'), value: '기타' },
          ],
        },
        {
          key: 'platform',
          label: getLabel('플랫폼', 'Platform'),
          type: InputType.Picker,
          defaultValue: '',
          options: [
            { label: getLabel('전체', 'All'), value: '' },
            {
              label: getLabel('직접 업로드', 'Direct Upload'),
              value: '직접 업로드',
            },
            { label: getLabel('노벨피아', 'Novelpia'), value: '노벨피아' },
            { label: getLabel('북토끼', 'Booktoki'), value: '북토끼' },
            { label: getLabel('문피아', 'Munpia'), value: '문피아' },
            { label: getLabel('조아라', 'Joara'), value: '조아라' },
            {
              label: getLabel('카카오페이지', 'KakaoPage'),
              value: '카카오페이지',
            },
            {
              label: getLabel('네이버 시리즈', 'Naver Series'),
              value: '네이버 시리즈',
            },
            { label: getLabel('리디북스', 'Ridibooks'), value: '리디북스' },
            { label: getLabel('기타', 'Other'), value: '기타' },
          ],
        },
      ];
    },
    search: ({ ctx, page, filters, query }) =>
      listing(ctx, page, filters, query),
    details: ({ ctx, path }) => new Newtoki(ctx).details(path),

    chapter: ({ ctx, path }) => new Newtoki(ctx).chapter(path),
    resolveUrl: ({ ctx, path }) => new Newtoki(ctx).resolveUrl(path),
  },
  events => {
    events.handle(NekoriEvents.HomepageAction, ({ ctx, page, filters }) =>
      listing(ctx, page, filters),
    );
  },
);
