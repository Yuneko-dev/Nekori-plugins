import {
  type Chapter,
  ChapterLayout,
  ChapterState,
  ContentType,
  type Context,
  definePlugin,
  type Exclusions,
  HomepageType,
  InputType,
  NekoriEvents,
  type Work,
  WorkStatus,
} from '@nekori/api/plugin';
import { load } from 'cheerio';

import css from './css';
import filters from './filters';
import {
  decodeProtectedContent,
  htmlToMarkdown,
  parseDmyToIso,
  parseProtectedChunks,
  urlToPath,
} from './utils';

const baseUrl = 'https://ln.hako.vn';

async function document(ctx: Context, path: string) {
  const response = await ctx.fetch(ctx.baseUrl + path);
  const html = await response.text();
  const $ = load(html);
  const error = $('.error-page').first();
  if (error.length) {
    const name = error.find('.error-name').first().text().trim();
    const note = error.find('.error-note').first().text().trim();
    throw new Error(`Hako error: ${name} - ${note}`);
  }
  if (!response.ok) throw new Error('Hako HTTP ' + response.status);
  if (!html.trim())
    throw new Error('Failed to fetch valid HTML from ' + ctx.baseUrl);
  return $;
}

async function list(ctx: Context, url: URL, page: number) {
  if (page > 1) url.searchParams.set('page', String(page));
  const $ = await document(ctx, url.pathname + url.search);
  const novels: Work[] = [];

  $('.thumb-item-flow').each((_, ele) => {
    const name = $(ele).find('.series-title a').attr('title') || '';
    let path = $(ele).find('.series-title a').attr('href') || '';
    path = urlToPath(path);
    const cover = $(ele).find('.img-in-ratio').attr('data-bg') || '';

    if (name && path) {
      novels.push({ title: name, path, cover });
    }
  });

  const hasNextPage = $(
    '.pagination-footer a[href], .pagination_wrap a[href], .pagination a[href], a[rel=next]',
  )
    .toArray()
    .some(el => {
      const href = el.attribs.href;
      return (
        el.attribs.rel === 'next' ||
        Number(href?.match(/[?&]page=(\d+)/)?.[1]) > page
      );
    });
  return { items: novels, hasNextPage };
}

export default definePlugin(
  {
    apiVersion: 3,
    id: 'ln.hako.vn',
    name: 'Hako Novel',
    assets: { icon: 'icon.png' },
    version: '1.4.4',
    baseUrl,
    // Observed on docln.sbs and docln.net: lists cost 2 with a 30-unit cutoff,
    // while details and chapters cost 1 with a 60-unit cutoff on the same counter.
    // Charge 4 locally to allow 15 lists OR 60 pages per rolling 120s. Mixed
    // traffic can still hit Hako's list cutoff. Space starts to avoid edge bursts.
    rateLimits: [
      {
        permits: 60,
        periodMs: 120_000,
        intervalMs: 700,
        match: ({ pathname }) =>
          pathname === '/tim-kiem' || pathname === '/tim-kiem-nang-cao' ? 4 : 1,
      },
    ],
    imageRequestInit: { headers: { Referer: baseUrl } },
    getSettings: () => [
      {
        key: 'domain',
        defaultValue: baseUrl,
        label: 'Chọn tên miền',
        requiresRestart: true,
        type: InputType.Picker,
        options: [
          {
            label: 'ln.hako.vn',
            value: 'https://ln.hako.vn',
          },
          {
            label: 'docln.sbs',
            value: 'https://docln.sbs',
          },
          {
            label: 'docln.net',
            value: 'https://docln.net',
          },
        ],
      },
      {
        key: 'showAllChapters',
        defaultValue: false,
        label:
          'Hiển thị tất cả các chương, không chia theo Volume. Tên chương có dạng [{volume_name}]: {chapter_name}',
        type: InputType.Switch,
      },
      {
        key: 'showTitleInfo',
        defaultValue: false,
        label: 'Hiển thị tên Volume, Chapter và thông tin truyện ở đầu chương',
        type: InputType.Switch,
      },
      {
        key: 'showChapterComments',
        defaultValue: false,
        label: 'Hiển thị bình luận ở cuối mỗi chương (thử nghiệm)',
        type: InputType.Switch,
      },
      {
        key: 'showMetadataInDescription',
        defaultValue: false,
        label:
          'Hiển thị chi tiết thông tin truyện trong mô tả. Cũng sử dụng markdown để hiển thị.',
        type: InputType.Switch,
      },
    ],
    resolveBaseUrl: ({ settings, defaultUrl }) =>
      typeof settings.domain === 'string' && settings.domain
        ? settings.domain
        : defaultUrl,
    getFilters: () => filters,
    renderHomepage: () => [
      { type: HomepageType.Popular },
      { type: HomepageType.Latest },
      {
        type: HomepageType.Custom,
        title: 'Truyện dịch',
        value: 'status=0&sapxep=capnhat&seriestype=1',
      },
      {
        type: HomepageType.Custom,
        title: 'AI dịch',
        value: 'status=0&sapxep=capnhat&seriestype=2',
      },
      {
        type: HomepageType.Custom,
        title: 'Sáng tác',
        value: 'status=0&sapxep=capnhat&seriestype=3',
      },
    ],
    search({ ctx, query, page, filters }) {
      const author = String(filters.author ?? '');
      const illustrator = String(filters.illustrator ?? '');
      const status = String(filters.status ?? '0');
      const sapxep = String(filters.sapxep ?? '');
      const seriestype = String(filters.seriestype ?? '0');
      const genres = filters.genres as Partial<Exclusions> | undefined;
      const include = Array.isArray(genres?.include) ? genres.include : [];
      const exclude = Array.isArray(genres?.exclude) ? genres.exclude : [];
      const hasCustomFilter =
        Boolean(author.trim() || illustrator.trim() || sapxep) ||
        (status !== '' && status !== '0') ||
        (seriestype !== '' && seriestype !== '0') ||
        include.length > 0 ||
        exclude.length > 0;
      const trimmedQuery = query.trim();

      let url: URL;
      if (!trimmedQuery || hasCustomFilter) {
        url = new URL(ctx.baseUrl + '/tim-kiem-nang-cao');
        url.searchParams.set('author', author);
        url.searchParams.set('illustrator', illustrator);
        url.searchParams.set('status', status || '0');
        url.searchParams.set('sapxep', sapxep);
        url.searchParams.set('seriestype', seriestype || '0');
        if (include.length)
          url.searchParams.set('selectgenres', include.join(','));
        if (exclude.length)
          url.searchParams.set('rejectgenres', exclude.join(','));
        if (trimmedQuery) url.searchParams.set('title', trimmedQuery);
      } else {
        url = new URL(ctx.baseUrl + '/tim-kiem');
        url.searchParams.set('keywords', trimmedQuery);
      }
      return list(ctx, url, page);
    },
    async details({ ctx, path }) {
      const novelPath = urlToPath(path);
      const novel = {
        title: '',
        author: '',
        artist: '',
        summary: '',
        genres: [] as string[],
        status: '',
        cover: undefined as string | undefined,
        alternativeNames: [] as string[],
      };
      const $ = await document(ctx, novelPath);
      if (!$('.volume-list .list-chapters li').length)
        throw new Error('Hako: missing chapter list');

      const novelType = $('.series-type').first().text().trim();
      novel.title = $('.series-name').first().text().trim();

      if (ctx.settings.showMetadataInDescription) {
        const summary = htmlToMarkdown($('.summary-content').html() || '');
        const prefixHeader = '## ✦';
        const facts = $('.fact-item')
          .map((_, el) => {
            const factName = $(el)
              .find('.fact-name')
              .first()
              .text()
              .trim()
              .replace(/:$/, '');

            if (factName.toLowerCase().includes('tên khác')) {
              novel.alternativeNames = $(el)
                .find('.fact-value .block')
                .map((_, item) => $(item).text().trim())
                .get()
                .filter(Boolean);
              return '';
            }
            const factValue = htmlToMarkdown(
              $(el).find('.fact-value').html() || '',
            );
            return `${prefixHeader} ${factName}\n${factValue}`;
          })
          .get();
        const note = $('.series-note').first();
        const result = note.length
          ? {
              title: note.find('header .sect-title').first().text().trim(),
              content: note.find('main').first().html()?.trim() ?? '',
            }
          : null;

        novel.summary = [
          ...(facts.length ? facts : []),
          `${prefixHeader} Tóm tắt`,
          summary,
          ...(result
            ? [
                `${prefixHeader} ${result.title}`,
                htmlToMarkdown(result.content).trim(),
              ]
            : []),
        ].join('\n');
      } else {
        novel.summary = $('.summary-content p')
          .map(function () {
            return $(this).text().trim();
          })
          .get()
          .join('\n');
      }

      const coverEl = $('.series-cover .img-in-ratio').first();
      const coverDataBg = coverEl.attr('data-bg')?.trim();
      if (coverDataBg) {
        novel.cover = coverDataBg;
      } else {
        const style = coverEl.attr('style') || '';
        const matchedCover = style.match(/url\(['"]?(.*?)['"]?\)/i);
        if (matchedCover?.[1]) {
          novel.cover = matchedCover[1];
        }
      }

      novel.genres = $('.series-gernes .series-gerne-item')
        .map((_, element) => $(element).text().trim())
        .get()
        .filter(Boolean);

      novel.genres.unshift(novelType || '🐛');

      const infoItems = $('.series-information .info-item');
      novel.author = '';
      novel.artist = '';
      novel.status = '';

      infoItems.each((_, element) => {
        const item = $(element);
        const label = item
          .find('.info-name')
          .first()
          .text()
          .toLowerCase()
          .trim();
        const value = item
          .find('.info-value')
          .first()
          .text()
          .replace(/\s+/g, ' ')
          .trim();

        if (!value) {
          return;
        }

        if (!novel.author && label.includes('tác giả')) {
          novel.author = value;
          return;
        }

        if (
          !novel.artist &&
          (label.includes('họa sĩ') ||
            label.includes('hoạ sĩ') ||
            label.includes('artist'))
        ) {
          novel.artist = value;
          return;
        }

        if (!novel.status && label.includes('tình trạng')) {
          novel.status = value;
        }
      });

      const parsedChapters: Chapter[] = [];
      let num = 0;
      let part = 1;

      $('.volume-list').each((_, volumeElement) => {
        const volume = $(volumeElement)
          .find('.sect-title')
          .first()
          .text()
          .replace(/\*/g, '') // ?
          .replace(/\s+/g, ' ')
          .trim();

        $(volumeElement)
          .find('.list-chapters > li')
          .each((__, chapterElement) => {
            const chapterNode = $(chapterElement)
              .find('.chapter-name a')
              .first();
            let path = chapterNode.attr('href') || '';
            path = urlToPath(path);
            const name =
              chapterNode.attr('title')?.trim() ||
              chapterNode.text().replace(/\s+/g, ' ').trim();

            if (!path || !name) {
              return;
            }

            const matchedChapterNumber = name.match(
              /(?:chương|chapter)\s*(\d+(?:\.\d+)?)/i,
            );

            let chapterNumber = num + part / 10;
            if (matchedChapterNumber) {
              const parsedNumber = Number(matchedChapterNumber[1]);
              if (!Number.isNaN(parsedNumber) && parsedNumber > 0) {
                if (num === parsedNumber) {
                  chapterNumber = num + part / 10;
                  part += 1;
                } else {
                  num = parsedNumber;
                  part = 1;
                  chapterNumber = parsedNumber;
                }
              }
            } else {
              part += 1;
            }

            const releasedAt = parseDmyToIso(
              $(chapterElement).find('.chapter-time').first().text(),
            );
            parsedChapters.push({
              path,
              title: ctx.settings.showAllChapters
                ? `[${volume}]: ${name}`
                : name,
              page: ctx.settings.showAllChapters ? undefined : volume,
              number: chapterNumber,
              releasedAt: releasedAt || undefined,
            });
          });
      });

      let status: WorkStatus;
      switch (novel.status?.trim()) {
        case 'Đang tiến hành':
        case 'đang tiến hành':
          status = WorkStatus.Ongoing;
          break;
        case 'Tạm ngưng':
        case 'tạm ngưng':
          status = WorkStatus.OnHiatus;
          break;
        case 'Đã hoàn thành':
        case 'Hoàn thành':
        case 'đã hoàn thành':
        case 'hoàn thành':
        case 'Completed':
          status = WorkStatus.Completed;
          break;
        default:
          status = WorkStatus.Unknown;
      }

      return {
        path: novelPath,
        title: novel.title.trim(),
        cover: novel.cover,
        summary: novel.summary.trim(),
        genres: novel.genres,
        authors: novel.author ? [novel.author] : [],
        artists: novel.artist ? [novel.artist] : [],
        status,
        layout: parsedChapters.some(chapter => chapter.page?.trim())
          ? ChapterLayout.Volume
          : ChapterLayout.Flat,
        chapters: parsedChapters,
        alternativeNames: novel.alternativeNames.length
          ? novel.alternativeNames
          : undefined,
      };
    },
    async chapter({ ctx, path: chapterPath }) {
      const $ = await document(ctx, chapterPath);
      const chapterContainer = $('div#chapter-content').first();

      if (!chapterContainer.length) {
        throw new Error('Chapter content is empty or could not be parsed.');
      }

      const protectedContent = chapterContainer
        .find('#chapter-c-protected')
        .first();

      if (protectedContent.length) {
        const mode = protectedContent.attr('data-s') || '';
        const key = protectedContent.attr('data-k') || '';
        const chunks = parseProtectedChunks(
          protectedContent.attr('data-c') || '',
        );
        const decodedContent = decodeProtectedContent(mode, key, chunks);

        if (decodedContent.trim()) {
          protectedContent.replaceWith(decodedContent);
        } else {
          protectedContent.remove();
        }
      }

      $('a').each((_, el) => {
        // console.log('Processing link:', $(el).attr('href'), $(el).html());
        const href = $(el).attr('href');
        if (href && href.startsWith('/')) {
          if ($(el).attr('target')) {
            $(el).remove();
          } else {
            $(el).attr('href', '#skip-link');
          }
        }
      });

      chapterContainer
        .find(
          'p.none,script,style,iframe,[style*="display: none"],[style*="display:none"]',
        )
        .remove();

      const chapterText = (chapterContainer.html() || '')
        .replace(/<p id="\d+">/g, '<p>')
        // .replace(/\[note\d+]/gi, '')
        .replace(/&nbsp;/g, '')
        // .replace(/\[Lên trên\]/gi, '🔼')
        // Fix mixed content for images
        .replace(/(<img\b[^>]*\bsrc\s*=\s*["'])http:\/\//gi, '$1https://')
        .trim();

      if (!chapterText) {
        throw new Error('Chapter content is empty or could not be parsed.');
      }

      let output = `<div>\n${chapterText}\n</div>`;

      if (ctx.settings.showChapterComments) {
        // Comment
        const commentSection = $('#chapter-comments').first();
        // Báo cáo bình luận không phù hợp
        commentSection.find('#fbcmt_root > span').remove();
        // Bạn phải đăng nhập hoặc tạo tài khoản để bình luận
        commentSection.find('.ln-comment_sign-in').remove();
        // Comment form (login)
        commentSection
          .find('.ln-comment > header, .ln-comment > script')
          .remove();
        commentSection.find('#ln-comment-submit').remove();
        // Other buttons
        commentSection.find('.do-like').remove();
        commentSection.find('.do-reply').remove();
        commentSection.find('.my-auto').remove();
        commentSection.find('.fas.fa-chevron-down').remove();
        commentSection.find('.ln-comment-page').remove();
        commentSection.find('.comment_see_more').remove();
        commentSection.find('.leading-tight').remove();

        // Spoiler
        commentSection
          .find('.comment-spoiler-reveal')
          .attr(
            'onclick',
            "this.closest('[data-comment-spoiler]').querySelector('[data-comment-content]').removeAttribute('aria-hidden'),this.remove()",
          );

        // Remove loading svg
        commentSection.find('.loading').remove();

        // Avatar decoration
        commentSection.find('img[src*="/images/frames"]').remove();

        // Edit comment
        commentSection.find('.ln-comment-toolkit').parent().remove();

        output = `${output}<div id="chapter-comments"><template shadowrootmode="open"><style>${css}</style>${commentSection.prop('outerHTML')}</template></div>`;
      }

      if (ctx.settings.showTitleInfo) {
        const volumeName = `<h2>${$('h2.title-item').first().text().trim()}</h2>`;
        const chapterName = `<h4>${$('h4.title-item').first().text().trim()}</h4>`;
        const infoComponent = $('h6.title-item').first();
        const $link = infoComponent.find('a');
        if ($link.length > 0) {
          $link.attr('href', '#chapter-comments');
        }
        const $time = infoComponent.find('time');
        if ($time.length > 0) {
          $time.attr('class', 'chapter-release-time');
          $time.text($time.attr('title')!);
        }
        output = `<div>${volumeName}${chapterName}<h6>${infoComponent.html()}</h6></div>\n${output}`;
      }

      return {
        html: output,
        state: ChapterState.Ready,
        contentType: ContentType.Novel,
      };
    },
  },
  events => {
    events.handle(NekoriEvents.HomepageAction, ({ ctx, action, page }) => {
      const url = new URL(ctx.baseUrl + '/tim-kiem-nang-cao');
      switch (action.type) {
        case HomepageType.Popular:
          url.search = 'sapxep=top&seriestype=0';
          break;
        case HomepageType.Latest:
          url.search = 'sapxep=capnhat&seriestype=0';
          break;
        case HomepageType.Custom:
          url.search = action.value;
          break;
      }
      return list(ctx, url, page);
    });
  },
);
