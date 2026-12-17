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
  type Work,
  WorkStatus,
} from '@nekori/api/plugin';
import { encodeHtmlEntities } from '@nekori/utils';

import filters from './filters';
import { extractMangaId, extractSignedImageUrls, stripHtml } from './utils';

const SITE = 'https://yurinekoz.com';
const CDN = SITE.replace('https://', 'https://cdn.');
const API = `${SITE}/api/v1`;

const LIST_LIMIT = 24;
const CHAPTER_LIMIT = 100;

type MangaDto = {
  id: string;
  title: string;
  slug: string;
  description?: string | null;
  thumbnailUrl?: string | null;
  type?: string;
  status?: string;
  averageRating?: number;
  tags?: { name: string }[];
  linkedAuthors?: { name: string }[];
  linkedArtists?: { name: string }[];
  alternativeTitles?: string[];
};

type ChapterDto = {
  id: string;
  title?: string | null;
  name?: string | null;
  chapterNumber?: string;
  slug: string;
  contentType?: 'TEXT' | 'IMAGES' | string;
  volumeId?: string | null;
  order?: number;
  publishedAt?: string | null;
  createdAt?: string;
};

type VolumeDto = {
  id: string;
  title?: string | null;
  volumeNumber?: number;
  order?: number;
};

type ChapterListDto = {
  data: ChapterDto[];
  totalPages?: number;
  lastPage?: number;
};

type ChapterDetailDto = ChapterDto & {
  content?: string | null;
  images?: { url: string; order?: number }[];
};

function coverUrl(path?: string | null): string | undefined {
  if (!path) return undefined;
  if (path.startsWith('http')) return path;
  return `${CDN}/${path.replace(/^\/+/, '')}`;
}

function parseStatus(status?: string): WorkStatus {
  switch (status) {
    case 'ONGOING':
      return WorkStatus.Ongoing;
    case 'COMPLETED':
      return WorkStatus.Completed;
    case 'HIATUS':
      return WorkStatus.OnHiatus;
    case 'CANCELLED':
      return WorkStatus.Cancelled;
    default:
      return WorkStatus.Unknown;
  }
}
async function apiJson<T>(ctx: Context, path: string): Promise<T> {
  const res = await ctx.fetch(`${API}${path}`);
  if (!res.ok) {
    throw new Error(`YuriNeko API ${path} -> HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

function toNovelItem(manga: MangaDto): Work {
  const isNovel = manga.type === 'NOVEL';
  return {
    title: manga.title,
    path: `/${isNovel ? 'novel' : 'manga'}/${manga.slug}`,
    cover: coverUrl(manga.thumbnailUrl),
    contentType: isNovel ? ContentType.Novel : ContentType.Image,
  };
}
async function list(ctx: Context, page: number, query: string, values: Values) {
  const params = new URLSearchParams({
    page: String(page),
    limit: String(LIST_LIMIT),
    sort: String(values.sort || 'latest'),
  });
  if (query.trim()) params.set('search', query.trim());
  if (values.type) params.set('type', String(values.type));
  if (values.status) params.set('status', String(values.status));
  if (values.creator) {
    params.set('authorSlugs', String(values.creator));
    params.set('artistSlugs', String(values.creator));
  }
  if (Array.isArray(values.tags) && values.tags.length)
    params.set('tags', values.tags.join(','));
  const payload = await apiJson<{ data: MangaDto[]; lastPage?: number }>(
    ctx,
    '/mangas?' + params,
  );
  return {
    items: payload.data.map(toNovelItem),
    hasNextPage:
      payload.lastPage === undefined
        ? payload.data.length === LIST_LIMIT
        : page < payload.lastPage,
  };
}
async function fetchMangaId(
  ctx: Context,
  type: string,
  slug: string,
): Promise<{ id: string; type: string }> {
  const html = await (await ctx.fetch(`${SITE}/${type}/${slug}`)).text();
  if (!html) {
    throw new Error(`Không tải được trang ${type}/${slug}`);
  }
  const id = extractMangaId(html);
  if (!id) {
    throw new Error(`Không tìm thấy manga id: ${type}/${slug}`);
  }
  return { id, type };
}

async function fetchAllChapters(
  ctx: Context,
  mangaId: string,
): Promise<ChapterDto[]> {
  const chapters = new Map<string, ChapterDto>();
  const first = await apiJson<ChapterListDto>(
    ctx,
    `/chapters/${mangaId}?page=1&limit=${CHAPTER_LIMIT}&sort=desc`,
  );
  const pageCount = first.totalPages ?? first.lastPage ?? 1;
  const pages = [first];
  for (let page = 2; page <= pageCount; page++) {
    pages.push(
      await apiJson<ChapterListDto>(
        ctx,
        `/chapters/${mangaId}?page=${page}&limit=${CHAPTER_LIMIT}&sort=desc`,
      ),
    );
  }
  for (const payload of pages) {
    for (const chapter of payload.data) {
      if (!chapters.has(chapter.id)) chapters.set(chapter.id, chapter);
    }
  }
  return [...chapters.values()];
}

export default definePlugin(
  {
    apiVersion: 3,
    id: 'yurineko.vn',
    name: 'YuriNeko',
    baseUrl: SITE,
    version: '1.1.1',
    assets: { icon: 'icon.png', customCSS: 'style.css', customJS: 'custom.js' },
    defaultContentType: ContentType.Mixed,
    contentWarning: ContentWarning.Mixed,
    imageRequestInit: { headers: { Referer: SITE + '/' } },
    renderHomepage: () => [
      { type: HomepageType.Popular },
      { type: HomepageType.Latest },
    ],

    getFilters: () => filters,
    search: ({ ctx, page, query, filters }) => list(ctx, page, query, filters),
    async details({ ctx, path: novelPath }) {
      const parts = novelPath.replace(/^\/+|\/+$/g, '').split('/');
      const type = parts[0] || 'novel';
      const slug = parts[1] || '';

      const { id: mangaId } = await fetchMangaId(ctx, type, slug);

      const [details, chaptersRaw, volumes] = await Promise.all([
        apiJson<MangaDto>(ctx, `/mangas/${mangaId}`),
        fetchAllChapters(ctx, mangaId),
        apiJson<VolumeDto[]>(ctx, `/volumes/manga/${mangaId}`).catch(
          () => [] as VolumeDto[],
        ),
      ]);

      const volumeNames = new Map<string, string>();
      for (const volume of [...volumes].sort(
        (a, b) =>
          (a.order ?? a.volumeNumber ?? 0) - (b.order ?? b.volumeNumber ?? 0),
      )) {
        const label = volume.title?.trim()
          ? /^(volume|tập)/i.test(volume.title.trim())
            ? volume.title.trim()
            : `Tập ${volume.volumeNumber ?? ''}: ${volume.title.trim()}`
                .replace(':  ', ': ')
                .trim()
          : `Tập ${volume.volumeNumber ?? ''}`.trim();
        volumeNames.set(volume.id, label);
      }

      const workContentType = (
        details.type ? details.type === 'NOVEL' : type === 'novel'
      )
        ? ContentType.Novel
        : ContentType.Image;

      const chapters: Chapter[] = [...chaptersRaw]
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
        .map(chapter => {
          const base = chapter.title?.trim() || chapter.name?.trim() || '';
          const name =
            base && !/^(chương|chapter)/i.test(base)
              ? `Chương ${chapter.chapterNumber ?? ''}: ${base}`
              : base || `Chương ${chapter.chapterNumber ?? ''}`.trim();
          const released = Date.parse(
            chapter.publishedAt ?? chapter.createdAt ?? '',
          );
          return {
            title: name.trim(),
            path: `${novelPath.startsWith('/') ? '' : '/'}${novelPath}/${chapter.slug}@${chapter.id}`,
            contentType: workContentType,
            releasedAt: Number.isFinite(released)
              ? new Date(released).toISOString()
              : undefined,
            number: (chapter.order ?? Number(chapter.chapterNumber)) || 0,
            page: chapter.volumeId
              ? volumeNames.get(chapter.volumeId)
              : undefined,
          };
        });
      return {
        path: novelPath.startsWith('/') ? novelPath : `/${novelPath}`,
        title: details.title,
        cover: coverUrl(details.thumbnailUrl),
        contentType: workContentType,
        layout: chapters.some(ch => ch.page)
          ? ChapterLayout.Volume
          : ChapterLayout.Flat,
        summary: details.description ? stripHtml(details.description) : '',
        alternativeNames: details.alternativeTitles?.filter(Boolean),
        authors: details.linkedAuthors?.map(a => a.name).filter(Boolean),
        artists: details.linkedArtists?.map(a => a.name).filter(Boolean),
        genres: details.tags?.map(t => t.name).filter(Boolean),
        status: parseStatus(details.status),
        ratingOutOfFive:
          typeof details.averageRating === 'number' &&
          details.averageRating > 0 &&
          details.averageRating <= 10
            ? details.averageRating / 2
            : undefined,
        chapters,
      };
    },
    async chapter({ ctx, path: chapterPath }) {
      const at = chapterPath.lastIndexOf('@');
      const chapterId = chapterPath.slice(at + 1);
      const pagePath = chapterPath.slice(0, at);

      const detail = await apiJson<ChapterDetailDto>(
        ctx,
        `/chapters/detail/${chapterId}`,
      );

      if (
        detail.contentType === 'TEXT' ||
        (!detail.contentType && /^\/?novel\//.test(pagePath))
      ) {
        const html = (detail.content || '')
          .replace(/(<img\b[^>]*\bsrc\s*=\s*["'])http:\/\//gi, '$1https://')
          .trim();
        if (!html) {
          return {
            html: `<div class="yurineko-novel"><p>Không tìm thấy nội dung chương. Mở trang trong WebView để xem.</p></div>`,
            state: ChapterState.Checkpoint,
            contentType: ContentType.Novel,
            message: 'Không tìm thấy nội dung chương.',
            noCache: true,
            noPrefetch: true,
          };
        }
        return {
          html: `<div class="yurineko-novel">\n${html}\n</div>`,
          state: ChapterState.Ready,
          contentType: ContentType.Novel,
        };
      }

      // IMAGES chapter — decrypt client-side via customJS
      const html = await (await ctx.fetch(`${SITE}${pagePath}`)).text();
      const urls = extractSignedImageUrls(html);
      if (!urls.length) {
        return {
          html: `<div id="yurineko-image-error"><p>Không tìm thấy ảnh. Mở trang trong WebView để xem.</p></div>`,
          state: ChapterState.Checkpoint,
          contentType: ContentType.Image,
          message: 'Không trích xuất được ảnh đã ký.',
          noCache: true,
          noPrefetch: true,
        };
      }

      const imgs = urls
        .map(
          url =>
            `<figure><img data-yurineko-src="${encodeHtmlEntities(url)}" alt="" loading="lazy"/></figure>`,
        )
        .join('\n');
      return {
        html: `<div class="yurineko-pages">\n${imgs}\n</div>`,
        state: ChapterState.Ready,
        contentType: ContentType.Image,
      };
    },
    resolveUrl({ path }) {
      const clean = path.split('@')[0];
      return `${SITE}${clean.startsWith('/') ? clean : `/${clean}`}`;
    },
  },
  events => {
    events.handle(NekoriEvents.HomepageAction, ({ ctx, page, action }) =>
      list(ctx, page, '', {
        sort: action.type === HomepageType.Latest ? 'latest' : 'views',
      }),
    );
  },
);
