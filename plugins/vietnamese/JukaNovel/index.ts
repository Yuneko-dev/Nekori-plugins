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
import { Buffer, encodeHtmlEntities } from '@nekori/utils';
import { load as loadCheerio } from 'cheerio';
async function list(
  ctx: Context,
  page: number,
  query = '',
  filters: Values = {},
) {
  const params = new URLSearchParams({ page: String(page) });
  if (query) params.set('q', query);
  if (filters.sort) params.set('sort', String(filters.sort));
  if (filters.origin) params.set('origin', String(filters.origin));
  if (filters.status) params.set('is_full', String(filters.status));
  if (Array.isArray(filters.tags)) params.set('tags', filters.tags.join(','));
  if (Array.isArray(filters.exclude_tags))
    params.set('exclude_tags', filters.exclude_tags.join(','));
  const $ = loadCheerio(
    await (await ctx.fetch(SITE + '/kham-pha?' + params)).text(),
  );
  checkLogin($);
  const items = parseNovels($);
  return { items, hasNextPage: items.length > 0 };
}
function decryptJukaNovel(readerData: any, preferRaw: boolean): string {
  const n = readerData.cipherKey || '';
  const chapter = readerData.chapter || {};

  if (!n || !chapter) return '';

  const contentCipher = (e: string) => {
    if (!e) return null;
    try {
      const r = Buffer.from(e, 'base64');
      const i = n.length;
      let a = '';
      for (let o = 0; o < r.length; o++) {
        a += String.fromCharCode(r[o] ^ n.charCodeAt(o % i));
      }
      return Buffer.from(a, 'base64').toString('utf-8');
    } catch (error) {
      return null;
    }
  };

  let content: string | null = null;
  if (preferRaw) {
    content = contentCipher(chapter.raw_content);
  } else {
    content = contentCipher(
      chapter.published_content ||
        chapter.translated_content ||
        chapter.raw_content,
    );
  }

  if (!content) return '';

  const $ = loadCheerio(content);
  $('.jkz-trap').remove();
  content = $('body').html() || '';

  const notes: string[] = [];
  let regex: RegExp | null = null;
  try {
    regex =
      /<span class="ann-marker"[^>]*>.*?<span class="ann-bubble">(.*?)<\/span><\/span>/gs;
  } catch {
    regex =
      /<span class="ann-marker"[^>]*>[\s\S]*?<span class="ann-bubble">([\s\S]*?)<\/span><\/span>/g;
  }
  content = content.replace(regex, (match, noteContent) => {
    const noteId = notes.length + 1;
    notes.push(noteContent);
    return ` <span id="anchor-note-${noteId}" class="note-icon none-print inline note-tooltip" data-tooltip-content="#note${noteId} .note-content" data-note-id="note${noteId}"><i class="fas fa-sticky-note"></i></span><a class="inline-print none" href="#note${noteId}">[note]</a>`;
  });

  const hasHtmlTags = ['<p>', '<img', '<div'].some(tag =>
    content?.includes(tag),
  );

  if (!hasHtmlTags) {
    content = content
      .replace(/\t/g, '<br>')
      .split(/\n\n+/)
      .filter(block => block.trim())
      .map(block => {
        const lines = block.split('\n').filter(l => l.trim());
        return `<div>${lines.map(l => `<p>${encodeHtmlEntities(l)}</p>`).join('<br>')}</div>`;
      })
      .join('');
  }

  content = content
    .replace(/src="\/\//g, 'src="https://')
    .replace(
      /<p>\s*(\*\*\*|[=\-_*~]{7,}|---)\s*<\/p>/g,
      '<p style="text-align:center; text-indent:0">* * *</p>',
    );

  if (notes.length > 0) {
    content +=
      '<br><p style="text-align: center; font-weight: bold;">Ghi chú</p><br>';
    let notesHtml = '\n<div class="note-reg">';
    notes.forEach((note, index) => {
      const noteId = index + 1;
      notesHtml += `<div id="note${noteId}" class="none"><div class="note-content"><a href="#anchor-note-${noteId}">[^]</a> ${note}</div></div>`;
    });
    notesHtml += '</div>';
    content += notesHtml;
  }
  content = '<div>' + content + '</div>';
  return content;
}
function checkLogin($: any): void {
  if ($('form[action*="/login"].space-y-5').length) {
    throw new Error('Vui lòng đăng nhập ở WebView rồi thử lại !');
  }
}
function parseNovels($: any): Work[] {
  const novels: Work[] = [];
  $('.flex-1 a.group').each((i: number, el: any) => {
    const h3 = $(el).find('h3');
    const name = h3.text().trim();
    const path = $(el).attr('href');
    const cover = $(el).find('img').attr('src');

    if (name && path) {
      novels.push({
        title: name,
        path: path.replace(SITE, ''),
        cover: cover || undefined,
      });
    }
  });
  return novels;
}
const SITE = 'https://sangtacviet.online';

export default definePlugin(
  {
    apiVersion: 3,
    id: 'jukanovel',
    name: 'JukaNovel',
    baseUrl: SITE,
    version: '1.2.1',
    assets: { icon: 'icon.png' },

    renderHomepage: () => [{ type: HomepageType.Popular }],
    getSettings: () => [
      {
        key: 'preferRaw',
        defaultValue: false,
        label: 'Ưu tiên hiển thị nội dung gốc (Raw)',
        type: InputType.Switch,
      },
    ],
    getFilters: () => [
      {
        key: 'sort',
        type: InputType.Picker,
        label: 'Sắp xếp',
        defaultValue: 'new_update',
        options: [
          { label: 'Mới Cập Nhật', value: 'new_update' },
          { label: 'Lượt Xem (Ngày)', value: 'view_day' },
          { label: 'Lượt Xem (Tuần)', value: 'view_week' },
          { label: 'Lượt Xem (Tháng)', value: 'view_month' },
          { label: 'Tổng Lượt Xem', value: 'view_total' },
          { label: 'Đánh Giá (Sao)', value: 'rating' },
          { label: 'Truyện Mới Đăng', value: 'new_novel' },
        ],
      },
      {
        key: 'origin',
        type: InputType.Picker,
        label: 'Quốc Gia',
        defaultValue: 'Toàn bộ',
        options: [
          { label: 'Toàn bộ', value: 'Toàn bộ' },
          { label: 'Hàn Quốc', value: 'Hàn Quốc' },
          { label: 'Nhật Bản', value: 'Nhật Bản' },
        ],
      },
      {
        key: 'status',
        type: InputType.Picker,
        label: 'Trình trạng dịch',
        defaultValue: '0',
        options: [
          { label: 'Toàn bộ', value: '0' },
          { label: 'Đã dịch FULL', value: '1' },
        ],
      },
      {
        key: 'tags',
        type: InputType.Checkbox,
        label: 'Thể Loại (Bao gồm)',
        defaultValue: [],
        options: [
          { label: 'Academy', value: 'Academy' },
          { label: 'Action', value: 'Action' },
          { label: 'Adventure', value: 'Adventure' },
          { label: 'Comedy', value: 'Comedy' },
          { label: 'Drama', value: 'Drama' },
          { label: 'Ecchi', value: 'Ecchi' },
          { label: 'Fantasy', value: 'Fantasy' },
          { label: 'Gender Bender', value: 'Gender Bender' },
          { label: 'Harem', value: 'Harem' },
          { label: 'Historical', value: 'Historical' },
          { label: 'Horror', value: 'Horror' },
          { label: 'Josei', value: 'Josei' },
          { label: 'Martial Arts', value: 'Martial Arts' },
          { label: 'Mature', value: 'Mature' },
          { label: 'Mecha', value: 'Mecha' },
          { label: 'Mystery', value: 'Mystery' },
          { label: 'Psychological', value: 'Psychological' },
          { label: 'Romance', value: 'Romance' },
          { label: 'School Life', value: 'School Life' },
          { label: 'Sci-fi', value: 'Sci-fi' },
          { label: 'Seinen', value: 'Seinen' },
          { label: 'Shoujo', value: 'Shoujo' },
          { label: 'Shoujo Ai', value: 'Shoujo Ai' },
          { label: 'Shounen', value: 'Shounen' },
          { label: 'Slice of Life', value: 'Slice of Life' },
          { label: 'Sports', value: 'Sports' },
          { label: 'Supernatural', value: 'Supernatural' },
          { label: 'Tragedy', value: 'Tragedy' },
          { label: 'Wuxia', value: 'Wuxia' },
          { label: 'Xianxia', value: 'Xianxia' },
          { label: 'Xuanhuan', value: 'Xuanhuan' },
          { label: 'Yuri', value: 'Yuri' },
        ],
      },
      {
        key: 'exclude_tags',
        type: InputType.Checkbox,
        label: 'Thể Loại (Loại trừ)',
        defaultValue: [],
        options: [
          { label: 'Academy', value: 'Academy' },
          { label: 'Action', value: 'Action' },
          { label: 'Adventure', value: 'Adventure' },
          { label: 'Comedy', value: 'Comedy' },
          { label: 'Drama', value: 'Drama' },
          { label: 'Ecchi', value: 'Ecchi' },
          { label: 'Fantasy', value: 'Fantasy' },
          { label: 'Gender Bender', value: 'Gender Bender' },
          { label: 'Harem', value: 'Harem' },
          { label: 'Historical', value: 'Historical' },
          { label: 'Horror', value: 'Horror' },
          { label: 'Josei', value: 'Josei' },
          { label: 'Martial Arts', value: 'Martial Arts' },
          { label: 'Mature', value: 'Mature' },
          { label: 'Mecha', value: 'Mecha' },
          { label: 'Mystery', value: 'Mystery' },
          { label: 'Psychological', value: 'Psychological' },
          { label: 'Romance', value: 'Romance' },
          { label: 'School Life', value: 'School Life' },
          { label: 'Sci-fi', value: 'Sci-fi' },
          { label: 'Seinen', value: 'Seinen' },
          { label: 'Shoujo', value: 'Shoujo' },
          { label: 'Shoujo Ai', value: 'Shoujo Ai' },
          { label: 'Shounen', value: 'Shounen' },
          { label: 'Slice of Life', value: 'Slice of Life' },
          { label: 'Sports', value: 'Sports' },
          { label: 'Supernatural', value: 'Supernatural' },
          { label: 'Tragedy', value: 'Tragedy' },
          { label: 'Wuxia', value: 'Wuxia' },
          { label: 'Xianxia', value: 'Xianxia' },
          { label: 'Xuanhuan', value: 'Xuanhuan' },
          { label: 'Yuri', value: 'Yuri' },
        ],
      },
    ],
    search: ({ ctx, page, query, filters }) => list(ctx, page, query, filters),
    async details({ ctx, path: novelPath }) {
      const response = await (await ctx.fetch(`${SITE}${novelPath}`)).text();
      const $ = loadCheerio(response);
      checkLogin($);
      const chapters: Chapter[] = [];

      $('#chapter-list-container li').each((i: number, el: any) => {
        const li = $(el);
        const a = li.find('a');
        const path = a.attr('href');
        const nameVi = a.find('span.font-medium').attr('data-vi');
        const status = a.find('div').find('span').find('span').text().trim();
        const chapterName = nameVi || a.find('span.font-medium').text().trim();
        const chapterNumber = li.attr('data-chapter');

        if (path) {
          chapters.push({
            title: `[${status}] ${chapterName}`,
            path: path.replace(SITE, ''),
            number:
              chapterNumber && Number.isFinite(Number(chapterNumber))
                ? Number(chapterNumber)
                : undefined,
          });
        }
      });

      return {
        layout: ChapterLayout.Flat,
        chapters,
        path: novelPath,
        title: $('h1').text().trim() || 'Untitled',
        cover: $('[class*="aspect"]').find('img').attr('src') || undefined,
        authors: [
          $('.text-sm.text-paper-muted.font-mono').text().trim() || 'Unknown',
        ],
        status: $('.flex-1')
          .find('div')
          .find('span')
          .text()
          .trim()
          .split('/')[0]
          .includes('Hoàn Thành')
          ? WorkStatus.Completed
          : WorkStatus.Ongoing,
        genres: $('.flex.flex-wrap')
          .find('a')
          .map((i, el) => $(el).text().trim())
          .get()
          .filter(Boolean),
        summary: $('#novel-description').text().trim(),
      };
    },
    async chapter({ ctx, path: chapterPath }) {
      const chapterIdMatch = chapterPath.match(/\/(\d+)/);
      if (!chapterIdMatch) {
        throw new Error('Không thể tìm thấy ID chương.');
      }
      const chapterId = chapterIdMatch[1];
      const response = await (await ctx.fetch(`${SITE}${chapterPath}`)).text();
      const $ = loadCheerio(response);
      checkLogin($);
      const scriptContent =
        $('script:contains("__READER_DATA__")').html() || '';
      const tokenMatch = scriptContent.match(
        new RegExp(`"chapter_id":${chapterId},"token":"([^"]+)"`),
      );
      const token = tokenMatch ? tokenMatch[1] : null;

      const cipherKeyMatch = scriptContent.match(/"cipherKey":"([^"]+)"/);
      const cipherKey = cipherKeyMatch ? cipherKeyMatch[1] : '';

      if (!token) throw new Error('Không tìm thấy token cho chương này.');

      const getDataContent = await ctx.fetch(
        `${SITE}/api/reader/chapter/${chapterId}`,
        {
          headers: {
            'accept': 'application/json',
            'x-requested-with': 'XMLHttpRequest',
            'referer': `${SITE}${chapterPath}`,
            'x-reader-token': token,
          },
        },
      );

      try {
        const chapterData = await getDataContent.json();
        const readerData = {
          cipherKey: cipherKey,
          chapter: chapterData,
        };
        const chapterContent = decryptJukaNovel(
          readerData,
          ctx.settings.preferRaw === true,
        );
        if (!chapterContent) throw new Error('chapterContent = null');
        return {
          state: ChapterState.Ready,
          contentType: ContentType.Novel,
          html: chapterContent,
        };
      } catch (e) {
        throw new Error('Lỗi xử lý dữ liệu chương: ' + (e as any).message);
      }
    },
    resolveUrl: ({ path }) => SITE + path,
  },
  events => {
    events.handle(NekoriEvents.HomepageAction, ({ ctx, page, filters }) =>
      list(ctx, page, '', filters),
    );
  },
);
