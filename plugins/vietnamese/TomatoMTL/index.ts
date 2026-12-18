import {
  type Chapter,
  ChapterLayout,
  ChapterState,
  ContentType,
  type Context,
  definePlugin,
  HomepageType,
  InputType,
  NekoriEvents,
  type Values,
  type Work,
  WorkStatus,
} from '@nekori/api/plugin';
import { Buffer, encodeHtmlEntities, NodeCrypto } from '@nekori/utils';
import { load as parseHTML } from 'cheerio';
const SITE = 'https://tomatomtl.com';
const CHAPTERS_PER_VOLUME = 50;

const CATEGORY_OPTIONS = [
  { label: 'Tất cả', value: '-1' },
  { label: 'Đô thị', value: '1' },
  { label: 'Ngôn tình hiện đại', value: '3' },
  { label: 'Ngôn tình cổ đại', value: '5' },
  { label: 'Huyền huyễn', value: '7' },
  { label: 'Trinh thám / Suy luận', value: '10' },
  { label: 'Lịch sử', value: '12' },
  { label: 'Thể thao', value: '15' },
  { label: 'Võ hiệp', value: '16' },
  { label: 'Ngôn tình huyền ảo', value: '32' },
  { label: 'Kỳ ảo / Tiên hiệp', value: '259' },
  { label: 'Trường học', value: '4' },
  { label: 'Khoa huyễn / Mạt thế', value: '8' },
  { label: 'Đồng quê', value: '11' },
  { label: 'Hệ thống', value: '19' },
  { label: 'Thần hào', value: '20' },
  { label: 'Điền văn', value: '23' },
  { label: 'Khoái xuyên (Quick Transmigration)', value: '24' },
  { label: 'Trùng sinh', value: '36' },
  { label: 'Xuyên việt', value: '37' },
  { label: '2D / Anime', value: '39' },
  { label: 'Trọng sinh xuyên thư', value: '102' },
  { label: 'Đô thị võ thuật', value: '1014' },
  { label: 'Bại tế (Live-in son-in-law)', value: '25' },
  { label: 'Thần y', value: '26' },
  { label: 'Tổng tài', value: '29' },
];

type EncryptedPayload = {
  iv: string;
  enc: string;
};

function isUrlAbsolute(url: string): boolean {
  if (url) {
    if (url.indexOf('//') === 0) return true;
    if (url.indexOf('://') === -1) return false;
    if (url.indexOf('.') === -1) return false;
    if (url.indexOf('/') === -1) return false;
    if (url.indexOf(':') > url.indexOf('/')) return false;
    if (url.indexOf('://') < url.indexOf('.')) return true;
  }
  return false;
}

function normalizeCoverUrl(ctx: Context, url: unknown): string {
  if (typeof url !== 'string' || !url) return '';
  if (!isUrlAbsolute(url)) return '';
  const urlObj = new URL(url);
  // Query parameters: url, w, h, fit, output
  urlObj.searchParams.set('output', 'jpg'); // better safe than webp
  if (ctx.settings.usingProxyThumbnail) return urlObj.toString();
  return urlObj.searchParams.get('url') || urlObj.toString();
}

// ─── Cookie / session management ───────────────────────────
const cookieJar: Record<string, string> = {};

function buildCookieHeader(extra?: Record<string, string>): string {
  const merged: Record<string, string> = {
    ...cookieJar,
    translator_button: 'vi',
    machine_translation: 'google',
    ...(extra || {}),
  };
  return Object.entries(merged)
    .filter(([, v]) => v != null && v !== '')
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

function absorbSetCookie(header: string | null | undefined): void {
  if (!header) return;
  // Multiple Set-Cookie headers may be comma-joined; split safely on
  // boundaries that look like a new cookie (name=value preceded by comma).
  const parts = header.split(/,(?=\s*[A-Za-z0-9_-]+=)/);
  for (const raw of parts) {
    const seg = raw.split(';')[0].trim();
    if (!seg) continue;
    const eq = seg.indexOf('=');
    if (eq <= 0) continue;
    const name = seg.substring(0, eq).trim();
    const value = seg.substring(eq + 1).trim();
    if (
      !name ||
      value === '' ||
      value === 'deleted' ||
      /max-age=0/i.test(raw)
    ) {
      delete cookieJar[name];
    } else {
      cookieJar[name] = value;
    }
  }
}

async function fetchHtml(
  ctx: Context,
  url: string,
  init: {
    method?: string;
    body?: string | FormData;
    headers?: Record<string, string>;
  } = {},
): Promise<{ html: string; status: number }> {
  const headers: Record<string, string> = {
    Referer: SITE + '/',
    ...(init.headers || {}),
  };
  const cookieHeader = buildCookieHeader();
  if (cookieHeader) headers.Cookie = cookieHeader;

  const res = await ctx.fetch(url, { ...init, headers });
  absorbSetCookie(res.headers.get('set-cookie'));
  const html = await res.text();
  return { html, status: res.status };
}

// Login is handled exclusively in LNReader's WebView (the site uses
// Cloudflare Turnstile, so programmatic POST always fails). Anything
// here is just a best-effort warm-up of the session in case the user
// is already logged in.
async function warmUpSession(ctx: Context): Promise<void> {
  try {
    const headers: Record<string, string> = {
      Referer: `${SITE}/`,
    };
    const cookieHeader = buildCookieHeader();
    if (cookieHeader) headers.Cookie = cookieHeader;
    const res = await ctx.fetch(`${SITE}/user/login`, {
      method: 'GET',
      headers,
    });
    absorbSetCookie(res.headers.get('set-cookie'));
    // Drain the body so the underlying connection is released.
    await res.text();
  } catch (err) {
    if (ctx.signal.aborted) throw err;
  }
}

// ─── AES-128-CBC decryption matching the site's chapter_decrypt() ─────
function decryptPayload(unlockCode: string, payload: EncryptedPayload): string {
  const key = Buffer.from(unlockCode, 'base64').subarray(0, 16);
  const iv = Buffer.from(payload.iv, 'base64');
  const enc = Buffer.from(payload.enc, 'base64');
  const decipher = NodeCrypto.createDecipheriv('aes-128-cbc', key, iv);
  return Buffer.concat([decipher.update(enc), decipher.final()]).toString(
    'utf8',
  );
}

function extractInlineString(html: string, name: string): string {
  const re = new RegExp(name + '\\s*=\\s*"([^"]+)"');
  const m = re.exec(html);
  return m ? m[1] : '';
}

function extractEncryptedData(html: string): EncryptedPayload | null {
  const m = /encryptedData\s*=\s*(\{[\s\S]*?\})\s*;/.exec(html);
  if (!m) return null;
  try {
    return JSON.parse(m[1]) as EncryptedPayload;
  } catch {
    return null;
  }
}

async function browse(ctx: Context, pageNo: number, filters: Values) {
  const params = new URLSearchParams({
    ajax: '1',
    page_index: String(Math.max(0, pageNo - 1)),
    page_count: '18',
    gender: (filters.gender as string) || '-1',
    creation_status: (filters.creation_status as string) || '-1',
    word_count: (filters.word_count as string) || '-1',
    sort: (filters.sort as string) || '0',
    category_id: (filters.category_id as string) || '-1',
  });

  const url = `${SITE}/fanqie-explorer?${params.toString()}`;
  const headers: Record<string, string> = {
    'X-Requested-With': 'XMLHttpRequest',
    Accept: 'application/json',
    Referer: `${SITE}/fanqie-explorer`,
  };
  const cookieHeader = buildCookieHeader();
  if (cookieHeader) headers.Cookie = cookieHeader;

  const res = await ctx.fetch(url, { headers });
  if (!res.ok) {
    throw new Error('Open this plugin in a WebView to bypass Cloudflare.');
  }
  absorbSetCookie(res.headers.get('set-cookie'));

  const data = (await res.json().catch(() => null)) as {
    books?: { book_id?: string; book_name?: string; thumb_url?: string }[];
  } | null;
  if (!data || !Array.isArray(data.books))
    return { items: [], hasNextPage: false };

  const items = data.books
    .filter(b => b && b.book_id)
    .map(book => ({
      title: String(book.book_name || '').trim() || `#${book.book_id}`,
      path: `/book/${book.book_id}`,
      cover: normalizeCoverUrl(ctx, book.thumb_url) || undefined,
    }));
  return { items, hasNextPage: items.length > 0 };
}
// The catalog endpoint returns the full chapter list as an encrypted
// JSON blob. The decryption key (`unlock_code`) lives on the book HTML
// page. We re-use the freshly-fetched book page rather than making a
// second round trip.
async function fetchChapterList(
  ctx: Context,
  bookId: string,
  bookHtml: string,
): Promise<Chapter[]> {
  let unlockCode = extractInlineString(bookHtml, 'unlock_code');
  if (!unlockCode) {
    const { html } = await fetchHtml(ctx, `${SITE}/book/${bookId}`);
    unlockCode = extractInlineString(html, 'unlock_code');
  }
  if (!unlockCode) {
    throw new Error(
      'Không lấy được mã giải mã (unlock_code) từ trang truyện. ' +
        'Trang web có thể đã thay đổi cấu trúc, hoặc bạn cần mở ' +
        'tomatomtl.com trong WebView của LNReader để vượt Cloudflare.',
    );
  }

  const headers: Record<string, string> = {
    Accept: 'application/json',
    Referer: `${SITE}/book/${bookId}`,
  };
  const cookieHeader = buildCookieHeader();
  if (cookieHeader) headers.Cookie = cookieHeader;

  const res = await ctx.fetch(`${SITE}/catalog/${bookId}`, { headers });
  absorbSetCookie(res.headers.get('set-cookie'));

  if (!res.ok) {
    throw new Error(
      `Catalog request failed: HTTP ${res.status} ${res.statusText}. ` +
        'Hãy đăng nhập tomatomtl.com qua WebView rồi thử lại.',
    );
  }

  // The catalog endpoint always replies with JSON. If the body is HTML
  // (e.g. a Cloudflare interstitial or "Login Required" page) JSON.parse
  // will throw and we surface a helpful message instead of an empty list.
  const rawText = await res.text();
  let payload: EncryptedPayload | null;
  try {
    payload = JSON.parse(rawText) as EncryptedPayload;
  } catch {
    throw new Error(
      'Catalog không trả về JSON (có thể là trang Cloudflare/Login). ' +
        'Hãy mở https://tomatomtl.com trong WebView của LNReader, ' +
        'đăng nhập, rồi quay lại.',
    );
  }
  if (!payload || !payload.iv || !payload.enc) {
    throw new Error('Catalog JSON thiếu trường iv/enc.');
  }

  let plaintext: string;
  try {
    plaintext = decryptPayload(unlockCode, payload);
  } catch (err) {
    throw new Error(
      `Giải mã danh sách chương thất bại: ${(err as Error).message}`,
    );
  }

  type CatalogEntry = { id?: string; title?: string };
  let parsed: unknown;
  try {
    parsed = JSON.parse(plaintext);
  } catch {
    throw new Error('Danh sách chương sau khi giải mã không phải JSON hợp lệ.');
  }

  const entries: { id: string; title: string }[] = [];
  if (Array.isArray(parsed)) {
    for (const c of parsed as CatalogEntry[]) {
      const id = String(c?.id || '').trim();
      const title = String(c?.title || '').trim();
      if (id) entries.push({ id, title: title || `Chương ${id}` });
    }
  } else if (parsed && typeof parsed === 'object') {
    // Object map keyed by index.
    const obj = parsed as Record<string, CatalogEntry>;
    for (const key of Object.keys(obj)) {
      const c = obj[key];
      const id = String(c?.id || '').trim();
      const title = String(c?.title || '').trim();
      if (id) entries.push({ id, title: title || `Chương ${id}` });
    }
  }

  if (!entries.length) {
    throw new Error('Catalog trả về danh sách chương rỗng.');
  }

  // Group every 50 chapters into a "Volume" page label so the chapter
  // list mirrors the accordion the website itself shows. This makes
  // long catalogs (often 1k+ chapters) browsable inside LNReader.
  const titles = entries.map(e => e.title);

  const chapters: Chapter[] = entries.map((entry, idx) => {
    const chapterNumber = idx + 1;
    const start =
      Math.floor((chapterNumber - 1) / CHAPTERS_PER_VOLUME) *
        CHAPTERS_PER_VOLUME +
      1;
    const end = Math.min(start + CHAPTERS_PER_VOLUME - 1, entries.length);
    return {
      title: titles[idx] || entry.title,
      path: `/book/${bookId}/${entry.id}`,
      number: chapterNumber,
      page: `Chapter ${start} - ${end}`,
    };
  });
  return chapters;
}
function detectLoginRequired(html: string): boolean {
  return /Login Required|need to log in to read chapter content/i.test(html);
}
function extractBookId(path: string): string {
  const m = /\/book\/(\d+)/.exec(path);
  return m ? m[1] : '';
}

export default definePlugin(
  {
    apiVersion: 3,
    id: 'tomatomtl',
    name: 'TomatoMTL',
    baseUrl: SITE,
    version: '1.2.2',
    assets: { icon: 'icon.png' },

    renderHomepage: () => [
      { type: HomepageType.Popular },
      { type: HomepageType.Latest },
    ],
    getSettings: () => [
      {
        key: 'usingProxyThumbnail',
        defaultValue: false,
        label: 'Use proxied thumbnail URLs (may fix missing covers)',
        type: InputType.Switch,
      },
    ],
    getFilters: () => [
      {
        key: 'sort',
        type: InputType.Picker,
        label: 'Sắp xếp',
        defaultValue: '0',
        options: [
          { label: 'Phổ biến nhất', value: '0' },
          { label: 'Mới nhất', value: '1' },
          { label: 'Số chữ', value: '2' },
        ],
      },
      {
        key: 'gender',
        type: InputType.Picker,
        label: 'Đối tượng',
        defaultValue: '-1',
        options: [
          { label: 'Tất cả', value: '-1' },
          { label: 'Nam (Male)', value: '1' },
          { label: 'Nữ (Female)', value: '0' },
        ],
      },
      {
        key: 'creation_status',
        type: InputType.Picker,
        label: 'Trạng thái',
        defaultValue: '-1',
        options: [
          { label: 'Tất cả', value: '-1' },
          { label: 'Hoàn thành', value: '0' },
          { label: 'Đang ra', value: '1' },
        ],
      },
      {
        key: 'word_count',
        type: InputType.Picker,
        label: 'Số chữ',
        defaultValue: '-1',
        options: [
          { label: 'Tất cả', value: '-1' },
          { label: 'Dưới 300k', value: '0' },
          { label: '300k - 500k', value: '1' },
          { label: '500k - 1M', value: '2' },
          { label: '1M - 2M', value: '3' },
          { label: 'Trên 2M', value: '4' },
        ],
      },
      {
        key: 'category_id',
        type: InputType.Picker,
        label: 'Thể loại',
        defaultValue: '-1',
        options: CATEGORY_OPTIONS,
      },
    ],
    async search({ ctx, query: searchTerm, page: pageNo, filters }) {
      const trimmed = searchTerm.trim();
      if (!trimmed) return browse(ctx, pageNo, filters);

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Referer: `${SITE}/search?q=${encodeURIComponent(trimmed)}`,
      };
      const cookieHeader = buildCookieHeader();
      if (cookieHeader) headers.Cookie = cookieHeader;

      const res = await ctx.fetch(`${SITE}/api/search-proxy.php`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          query: trimmed,
          page_index: Math.max(0, pageNo - 1),
          page_count: 10,
          query_type: 0,
        }),
      });
      absorbSetCookie(res.headers.get('set-cookie'));

      type SearchBook = {
        book_id?: string;
        book_name?: string;
        thumb_url?: string;
      };
      const data = (await res.json().catch(() => null)) as {
        search_tabs?: {
          data?: { book_data?: SearchBook[] }[];
        }[];
      } | null;
      if (!data || !Array.isArray(data.search_tabs))
        return { items: [], hasNextPage: false };

      const novels: Work[] = [];
      const seen = new Set<string>();
      for (const tab of data.search_tabs) {
        const items = Array.isArray(tab?.data) ? tab.data : [];
        for (const item of items) {
          const books = Array.isArray(item?.book_data) ? item.book_data : [];
          for (const book of books) {
            const id = String(book?.book_id || '').trim();
            if (!id || seen.has(id)) continue;
            seen.add(id);
            novels.push({
              title: String(book.book_name || '').trim() || `#${id}`,
              path: `/book/${id}`,
              cover: normalizeCoverUrl(ctx, book.thumb_url) || undefined,
            });
          }
        }
      }
      return { items: novels, hasNextPage: novels.length > 0 };
    },
    async details({ ctx, path: novelPath }) {
      const bookId = extractBookId(novelPath);
      if (!bookId) throw new Error(`Invalid novel path: ${novelPath}`);

      const { html } = await fetchHtml(ctx, `${SITE}/book/${bookId}`);
      const $ = parseHTML(html);

      // The inline script has the original Chinese title as `book_name`.
      const rawBookName = extractInlineString(html, 'book_name');
      // Decode unicode escapes (e.g. \u6211 → 我)
      const chineseName = rawBookName
        ? rawBookName.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) =>
            String.fromCharCode(parseInt(hex, 16)),
          )
        : '';
      const fallbackName =
        $('meta[property="og:title"]').attr('content')?.trim() ||
        $('title').text().trim() ||
        '';

      const novelName = chineseName || fallbackName || `#${bookId}`;

      // Extract cover from inline JS `book_cover` variable (direct byteimg URL)
      // or fall back to the HTML element / og:image.
      const inlineCover = extractInlineString(html, 'book_cover').replace(
        /\\\//g,
        '/',
      );
      const coverEl = $('#book_cover').first();
      const cover =
        normalizeCoverUrl(ctx, inlineCover) ||
        normalizeCoverUrl(ctx, coverEl.attr('data-src')) ||
        normalizeCoverUrl(ctx, coverEl.attr('src')) ||
        normalizeCoverUrl(
          ctx,
          $('meta[property="og:image"]').attr('content'),
        ) ||
        undefined;

      let author = '';
      let status = '';
      let score = '';
      let chineseReaders = '';
      let lastUpdated = '';
      let createdAt = '';
      $('.book-meta-item').each((_, el) => {
        const $el = $(el);
        const label = $el.find('b').first().text().toLowerCase();
        const value = $el
          .clone()
          .find('b, i')
          .remove()
          .end()
          .text()
          .replace(/\|/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();

        if (!author && label.includes('author')) {
          author = $el.find('button').first().text().trim() || value;
        } else if (!status && label.includes('status')) {
          status = $el.find('.badge').first().text().trim();
        } else if (!score && label.includes('score')) {
          score = value.replace(/[^0-9.]/g, '');
        } else if (label.includes('chinese readers')) {
          chineseReaders = value.replace(/[^0-9,]/g, '');
        } else if (label.includes('last updated')) {
          lastUpdated = $el.find('span').last().text().trim();
        } else if (label.includes('created')) {
          createdAt = $el.find('span').last().text().trim();
        }
      });
      const genres = $('#book_categories a')
        .map((_, a) => $(a).text().trim())
        .get()
        .filter(Boolean);
      let summary = ($('#description').text() || '').trim();
      if (chineseName && chineseName !== novelName) {
        summary =
          `Tên gốc: ${chineseName}\n` +
          (score ? `Điểm: ${score}\n` : '') +
          (chineseReaders ? `Lượt đọc CN: ${chineseReaders}\n` : '') +
          (lastUpdated ? `Cập nhật: ${lastUpdated}\n` : '') +
          (createdAt ? `Tạo: ${createdAt}\n` : '') +
          '\n' +
          summary;
      }
      let workStatus: WorkStatus;
      const normalized = status.toLowerCase();
      if (/ongoing|đang|loading/.test(normalized))
        workStatus = WorkStatus.Ongoing;
      else if (/completed|hoàn|finished/.test(normalized))
        workStatus = WorkStatus.Completed;
      else if (/hiatus|pause|tạm/.test(normalized))
        workStatus = WorkStatus.OnHiatus;
      else workStatus = WorkStatus.Unknown;
      const chapters = await fetchChapterList(ctx, bookId, html);
      return {
        path: '/book/' + bookId,
        title: novelName,
        cover,
        authors: author ? [author] : [],
        genres,
        summary,
        status: workStatus,
        chapters,
        layout: chapters.length ? ChapterLayout.Volume : ChapterLayout.Flat,
      };
    },
    async chapter({ ctx, path: chapterPath }) {
      const url = `${SITE}${chapterPath.startsWith('/') ? '' : '/'}${chapterPath}`;
      let { html } = await fetchHtml(ctx, url);

      if (detectLoginRequired(html)) {
        await warmUpSession(ctx);
        ({ html } = await fetchHtml(ctx, url));
        if (detectLoginRequired(html)) {
          throw new Error(
            'TomatoMTL yêu cầu đăng nhập để đọc chương.\n' +
              'Mở https://tomatomtl.com/user/login bằng trình duyệt trong app (LNReader → WebView), đăng nhập một lần để cookie được lưu, rồi thử lại.',
          );
        }
      }

      const unlockCode = extractInlineString(html, 'unlock_code');
      const payload = extractEncryptedData(html);
      if (!unlockCode || !payload) {
        throw new Error(
          'Không tìm thấy nội dung mã hóa trong trang chương. Trang web có thể đã thay đổi cấu trúc.',
        );
      }

      let plaintext: string;
      try {
        plaintext = decryptPayload(unlockCode, payload);
      } catch (err) {
        throw new Error(`Giải mã chương thất bại: ${(err as Error).message}`);
      }

      const $ = parseHTML(html);
      const chapterTitle =
        $('#chapter_title').first().text().trim() || $('title').text().trim();

      // The decrypted blob is plain Chinese text with `\n` paragraph breaks.
      const rawLines = plaintext
        .replace(/\r\n/g, '\n')
        .replace(/\r/g, '\n')
        .split('\n')
        .map(line => line.trim())
        .filter(line => line.length > 0);

      if (!rawLines.length) {
        throw new Error('Nội dung chương rỗng sau khi giải mã.');
      }

      const out: string[] = [];
      if (chapterTitle) {
        out.push(`<h2>${encodeHtmlEntities(chapterTitle)}</h2>`);
      }

      for (const line of rawLines) {
        out.push(`<p>${encodeHtmlEntities(line)}</p>`);
      }

      return {
        state: ChapterState.Ready,
        contentType: ContentType.Novel,
        html: out.join('\n'),
      };
    },
    resolveUrl: ({ path }) => SITE + path,
  },
  events => {
    events.handle(NekoriEvents.HomepageAction, ({ ctx, page, action }) =>
      browse(ctx, page, {
        sort: action.type === HomepageType.Latest ? '1' : '0',
      }),
    );
  },
);
