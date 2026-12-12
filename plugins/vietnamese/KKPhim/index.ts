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
  type SettingNode,
  type Values,
  type Work,
  WorkStatus,
} from '@nekori/api/plugin';
import { encodeHtmlEntities } from '@nekori/utils';

import filterFields from './filters';

const SITE = 'https://kkphim.com';
const API = 'https://phimapi.com/v1/api';

type Movie = {
  name?: string;
  slug?: string;
  content?: string;
  thumb_url?: string;
  poster_url?: string;
  status?: string;
  actor?: string[];
  director?: string[];
  category?: { name?: string }[];
  country?: { name?: string }[];
  episodes?: {
    server_name?: string;
    server_data?: {
      name?: string;
      link_m3u8?: string;
      link_embed?: string;
    }[];
  }[];
};

type ListResponse = {
  data?: { items?: Movie[]; APP_DOMAIN_CDN_IMAGE?: string };
  items?: Movie[];
  APP_DOMAIN_CDN_IMAGE?: string;
};

function statusOf(value: string | undefined): WorkStatus {
  if (value === 'completed') return WorkStatus.Completed;
  if (value === 'ongoing') return WorkStatus.Ongoing;
  return WorkStatus.Unknown;
}

function imageOf(
  url: string | undefined,
  cdn = 'https://phimimg.com/',
): string | undefined {
  if (!url) return undefined;
  return url.startsWith('http')
    ? url
    : new URL(url, `${cdn.replace(/\/$/, '')}/`).toString();
}

function parseList(response: ListResponse): Work[] {
  const items = response.data?.items || response.items || [];
  const cdn =
    response.data?.APP_DOMAIN_CDN_IMAGE ||
    response.APP_DOMAIN_CDN_IMAGE ||
    'https://phimimg.com';
  return items.flatMap(movie => {
    if (!movie.slug || !movie.name) return [];
    return [
      {
        title: movie.name,
        path: `/phim/${movie.slug}`,
        cover: imageOf(movie.thumb_url || movie.poster_url, cdn),
      },
    ];
  });
}

const settings = [
  {
    key: 'enableAdBlocker',
    defaultValue: false,
    label: 'Tắt chặn quảng cáo',
    type: InputType.Switch,
  },
] satisfies SettingNode[];

async function getJson<T>(ctx: Context, url: string): Promise<T> {
  const response = await ctx.fetch(url, {
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) throw new Error(`KKPhim API HTTP ${response.status}`);
  return (await response.json()) as T;
}

async function browse(
  ctx: Context,
  pageNo: number,
  filters: Values,
): Promise<Work[]> {
  const params = new URLSearchParams({
    page: String(pageNo),
    sort_field: String(filters.sort_field || 'modified.time'),
    sort_type: 'desc',
  });

  for (const key of ['category', 'country', 'year', 'sort_lang'] as const) {
    const value = filters[key];
    if (value) params.set(key, String(value));
  }
  const type = filters.type;
  const endpoint = type
    ? `${API}/danh-sach/${encodeURIComponent(String(type))}`
    : `${API}/danh-sach`;
  return parseList(await getJson<ListResponse>(ctx, `${endpoint}?${params}`));
}

async function keyword(
  ctx: Context,
  searchTerm: string,
  pageNo: number,
): Promise<Work[]> {
  const params = new URLSearchParams({
    keyword: searchTerm.trim(),
    page: String(pageNo),
    limit: '64',
  });
  return parseList(
    await getJson<ListResponse>(ctx, `${API}/tim-kiem?${params}`),
  );
}

async function filteredList(ctx: Context, page: number, filters: Values) {
  const items = await browse(ctx, page, filters);
  return { items, hasNextPage: items.length > 0 };
}

export default definePlugin(
  {
    apiVersion: 3,
    id: 'kkphim',
    name: 'KKPhim',
    baseUrl: SITE,
    version: '1.1.0',
    assets: { icon: 'icon.png', customJS: 'player.js' },
    defaultContentType: ContentType.Video,
    imageRequestInit: {
      headers: { Referer: `${SITE}/` },
    },
    renderHomepage: () => [{ type: HomepageType.Popular }],
    getFilters: () => filterFields,
    getSettings: () => settings,
    async search({ ctx, query, page, filters }) {
      if (!query.trim()) return filteredList(ctx, page, filters);
      const items = await keyword(ctx, query, page);
      return { items, hasNextPage: items.length > 0 };
    },
    async details({ ctx, path: novelPath }) {
      const slug = novelPath.replace(/^\/phim\//, '').replace(/\.html$/, '');
      const response = await getJson<{ data?: { item?: Movie } }>(
        ctx,
        `${API}/phim/${encodeURIComponent(slug)}`,
      );
      const movie = response.data?.item;
      if (!movie?.name) throw new Error('Cannot fetch movie from KKPhim API');

      const chapters: Chapter[] = [];
      let chapterNumber = 0;
      for (const server of movie.episodes || []) {
        for (const episode of server.server_data || []) {
          const videoUrl = episode.link_m3u8 || episode.link_embed;
          if (!videoUrl || !episode.name) continue;
          chapterNumber++;
          const parsedNumber = Number.parseFloat(
            episode.name.replace(/[^0-9.]/g, ''),
          );
          chapters.push({
            title: episode.name,
            path: videoUrl,
            number: Number.isFinite(parsedNumber)
              ? parsedNumber
              : chapterNumber,
            page: server.server_name || 'KKPhim',
          });
        }
      }

      const tags = [
        ...(movie.category || []).map(item => item.name),
        ...(movie.country || []).map(item => item.name),
      ];
      return {
        layout: chapters.length ? ChapterLayout.Volume : ChapterLayout.Flat,
        path: novelPath,
        title: movie.name,
        cover: imageOf(movie.thumb_url || movie.poster_url),
        summary: movie.content?.replace(/<[^>]*>/g, '').trim() || '',
        authors: movie.director?.length ? movie.director : ['Đang cập nhật'],
        genres: tags.filter((tag): tag is string => !!tag),
        status: statusOf(movie.status),
        chapters,
      };
    },
    async chapter({ ctx, path: chapterPath }) {
      if (!chapterPath.startsWith('http')) {
        return {
          state: ChapterState.Checkpoint,
          message: 'Không tìm thấy nguồn video cho tập phim này.',
          contentType: ContentType.Video,
          noCache: true,
          noPrefetch: true,
          html: '<p style="color:#ff4444;font-size:14px;font-family:sans-serif;text-align:center;padding:16px;">Không tìm thấy nguồn video cho tập phim này.</p>',
        };
      }
      const escapedUrl = encodeHtmlEntities(chapterPath);
      return {
        state: ChapterState.Ready,
        contentType: ContentType.Video,
        noCache: true,
        noPrefetch: true,
        html: [
          '<meta name="nekori-video-mode" content="lazy">',
          `<div id="kkphim-player-container" data-m3u8="${escapedUrl}" data-ad-blocker="${ctx.settings.enableAdBlocker}" style="display:none;"></div>`,
        ].join('\n'),
      };
    },
    resolveUrl({ path }) {
      return path.startsWith('http') ? path : `${SITE}${path}`;
    },
  },
  events => {
    events.handle(NekoriEvents.HomepageAction, ({ ctx, page, filters }) =>
      filteredList(ctx, page, filters),
    );
  },
);
