import {
  type Chapter,
  ChapterLayout,
  ChapterState,
  ContentType,
  ContentWarning,
  type Context,
  definePlugin,
  HomepageType,
  NekoriEvents,
  type Values,
  WorkStatus,
} from '@nekori/api/plugin';
import { encodeHtmlEntities } from '@nekori/utils';

import filters from './filters';

const SITE = 'https://truyenkira.net';
const API = SITE.replace('://', '://api.');

const CHAPTERS_PER_VOLUME = 50;

type ComicListItem = {
  id: string;
  title: string;
  thumbnail?: string | null;
  status?: string;
  type?: string;
};

type ComicListResponse = {
  comics: ComicListItem[];
  current_page: number;
  total_pages: number;
};

type ComicDetail = {
  id: string;
  title: string;
  thumbnail?: string | null;
  description?: string | null;
  author?: { name?: string } | null;
  authors?: string;
  status?: string;
  type?: string;
  genres?: { id: string; name: string }[];
  other_names?: string | null;
  chapters?: {
    id: number;
    name: string;
    coinPrice?: number;
    unlockAt?: string;
  }[];
};

type ChapterContentResponse = {
  type?: string;
  images?: { page: number; src: string }[];
  textContent?: string | null;
  chapter_name?: string;
};

const requestHeaders = {
  Accept: 'application/json',
  Referer: SITE + '/',
  Origin: SITE,
};
async function fetchJson<T>(ctx: Context, path: string): Promise<T> {
  const url = API + path;
  const res = await ctx.fetch(url, { headers: requestHeaders });
  if (!res.ok) {
    throw new Error(`Request failed ${res.status}: ${url}`);
  }
  return (await res.json()) as T;
}

function mapContentType(type?: string): ContentType | undefined {
  if (!type) return undefined;
  return type === 'novel' ? ContentType.Novel : ContentType.Image;
}

async function list(
  ctx: Context,
  path: string,
  page: number,
  options: Record<string, string>,
) {
  const params = new URLSearchParams({ ...options, page: String(page) });
  const data = await fetchJson<ComicListResponse>(ctx, path + '?' + params);
  const items = (data.comics || []).map(c => {
    const contentType = mapContentType(c.type);
    return {
      title: c.title,
      path: '/comics/' + c.id,
      cover: c.thumbnail || undefined,
      ...(contentType ? { contentType } : {}),
    };
  });
  return { items, hasNextPage: page < data.total_pages };
}

function parseChapterNumber(name: string): number | null {
  const m = name.match(/(?:chương|chapter)\s*(\d+(?:\.\d+)?)/i);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isNaN(n) || n <= 0 ? null : n;
}

function mapStatus(status?: string) {
  switch ((status || '').toLowerCase()) {
    case 'updating':
    case 'ongoing':
    case 'đang cập nhật':
      return WorkStatus.Ongoing;
    case 'completed':
    case 'hoàn thành':
      return WorkStatus.Completed;
    case 'paused':
    case 'hiatus':
      return WorkStatus.OnHiatus;
    case 'cancelled':
    case 'dropped':
      return WorkStatus.Cancelled;
    default:
      return WorkStatus.Unknown;
  }
}
function catalog(ctx: Context, page: number, filters: Values) {
  const { sort, status, genres } = filters;
  return list(ctx, '/new-comics', page, {
    sort: String(sort || 'updated'),
    status: String(status || 'all'),
    ...(Array.isArray(genres) && genres.length
      ? { genres: genres.join(',') }
      : {}),
  });
}

export default definePlugin(
  {
    apiVersion: 3,
    id: 'truyenkira.vn',
    name: 'TruyenKira',
    baseUrl: SITE,
    version: '1.1.1',
    assets: { icon: 'icon.png', customCSS: 'style.css', customJS: 'index.js' },
    defaultContentType: ContentType.Mixed,
    contentWarning: ContentWarning.Safe,
    imageRequestInit: { headers: { Referer: SITE + '/' } },
    // The former Latest switch used the same 'updated' sort as the default.
    renderHomepage: () => [{ type: HomepageType.Popular }],
    getFilters: () => filters,
    search({ ctx, page, query, filters }) {
      if (!query.trim())
        return Object.keys(filters).length
          ? catalog(ctx, page, filters)
          : { items: [], hasNextPage: false };
      return list(ctx, '/search', page, { q: query });
    },
    async details({ ctx, path }) {
      const slug = path.replace(/^\/+/, '').replace(/^comics\//, '');
      const data = await fetchJson<ComicDetail>(ctx, '/comics/' + slug);
      const workContentType = mapContentType(data.type);
      const genres = (data.genres || []).map(g => g.name);
      if (data.type) genres.unshift(data.type === 'novel' ? 'Novel' : 'Manga');
      const author = data.author?.name || data.authors;
      // API returns chapters newest-first; group into volumes of 50 like the site
      const chapters = (data.chapters || [])
        .slice()
        .sort((a, b) => a.id - b.id)
        .map(ch => {
          const chapterNumber = parseChapterNumber(ch.name) ?? ch.id;
          const volStart =
            Math.floor((chapterNumber - 1) / CHAPTERS_PER_VOLUME) *
              CHAPTERS_PER_VOLUME +
            1;
          const released = Date.parse(ch.unlockAt || '');
          const chapter: Chapter = {
            title: ch.name,
            path: `/chapters/${data.id}/${ch.id}`,
            ...(workContentType ? { contentType: workContentType } : {}),
            number: chapterNumber,
            page: `Chương ${volStart} - ${volStart + CHAPTERS_PER_VOLUME - 1}`,
            releasedAt: Number.isFinite(released)
              ? new Date(released).toISOString()
              : undefined,
          };
          return chapter;
        });
      return {
        path: '/comics/' + data.id,
        title: data.title,
        cover: data.thumbnail || undefined,
        ...(workContentType ? { contentType: workContentType } : {}),
        authors: author ? [author] : [],
        summary: data.description || '',
        genres,
        status: mapStatus(data.status),
        layout: chapters.length ? ChapterLayout.Volume : ChapterLayout.Flat,
        chapters,
      };
    },
    async chapter({ ctx, path: chapterPath }) {
      const match = chapterPath.match(/\/chapters\/([^/]+)\/(\d+)/);
      if (!match) {
        throw new Error('Invalid chapter path: ' + chapterPath);
      }
      const [, slug, chapterId] = match;
      const res = await ctx.fetch(
        `${API}/comics/${slug}/chapters/${chapterId}`,
        {
          headers: requestHeaders,
        },
      );
      if (res.status === 401 || res.status === 402 || res.status === 403) {
        return {
          state: ChapterState.Checkpoint,
          html: `<div><p>Chương này yêu cầu đăng nhập hoặc trả phí trên truyenkira.net.</p></div>`,
          message: 'Chapter requires login or purchase',
          noCache: true,
          noPrefetch: true,
        };
      }
      if (!res.ok) {
        throw new Error(`Request failed ${res.status}: ${chapterPath}`);
      }
      const data = (await res.json()) as ChapterContentResponse;

      const figures = data.images?.length
        ? data.images
            .slice()
            .sort((a, b) => a.page - b.page)
            .map(
              img =>
                `<figure><img src="${encodeHtmlEntities(
                  img.src,
                )}" alt="Page ${img.page}" loading="lazy" /></figure>`,
            )
            .join('\n')
        : '';

      const explicitType = mapContentType(data.type);
      const text = (data.textContent || '').trim();
      if (text) {
        const paragraphs = text
          .split(/\n{1,}/)
          .map(line => line.trim())
          .filter(Boolean)
          .map(line => `<p>${encodeHtmlEntities(line)}</p>`)
          .join('\n');
        const body = figures ? `${paragraphs}\n${figures}` : paragraphs;

        return {
          state: ChapterState.Ready,
          ...(explicitType ? { contentType: explicitType } : {}),
          html: `<div>\n${body}\n</div>`,
        };
      }

      if (figures) {
        const isNovel = explicitType === ContentType.Novel;
        return {
          state: ChapterState.Ready,
          ...(explicitType ? { contentType: explicitType } : {}),
          html: isNovel
            ? `<div>\n${figures}\n</div>`
            : `<div class="truyenkira-pages">\n${figures}\n</div>`,
        };
      }

      throw new Error('Chapter content is empty or locked.');
    },
  },
  events => {
    events.handle(NekoriEvents.HomepageAction, ({ ctx, page, filters }) =>
      catalog(ctx, page, filters),
    );
  },
);
