import {
  ChapterLayout,
  type ChapterResult,
  ChapterState,
  ContentType,
  ContentWarning,
  type Context,
  definePlugin,
  type Details,
  HomepageType,
  InputType,
  NekoriEvents,
  type Values,
  type Work,
} from '@nekori/api/plugin';
type Drama = {
  slug: string;
  title: string;
  poster?: string;
  synopsis?: string;
  genres?: { name: string }[];
  episodes?: { id: number; number: number; title?: string }[];
};

class AllShort {
  constructor(private readonly ctx: Context) {}

  private api = 'https://api.any-drama.com';

  private async json<T>(path: string): Promise<T> {
    const response = await this.ctx.fetch(this.api + path, {
      headers: {
        Accept: 'application/json',
        Origin: this.ctx.baseUrl,
        Referer: this.ctx.baseUrl + '/en/',
      },
    });
    if (!response.ok) throw new Error(`AnyDrama HTTP ${response.status}`);
    return response.json();
  }

  private async list(
    page: number,
    params: Record<string, string>,
  ): Promise<Work[]> {
    if (!Number.isInteger(page) || page < 1) return [];
    const query = new URLSearchParams({
      limit: '30',
      offset: String((page - 1) * 30),
      ui: 'en',
      ...params,
    });
    const data = await this.json<{ items?: Drama[]; dramas?: Drama[] }>(
      `/api/catalog/dramas?${query}`,
    );
    return (data.items || data.dramas || [])
      .filter(item => item.slug && item.title)
      .map(item => ({
        title: item.title,
        path: item.slug,
        cover: item.poster,
      }));
  }

  async browse(pageNo: number, filters: Values, term: string, latest: boolean) {
    return this.list(pageNo, {
      ...(term ? { q: term } : latest ? {} : { sort: 'popular' }),
      ...((filters.genre as string) ? { genre: filters.genre as string } : {}),
      ...((filters.provider as string)
        ? { provider: filters.provider as string }
        : {}),
    });
  }

  async details(path: string): Promise<Details> {
    const drama = await this.json<Drama>(
      `/api/catalog/dramas/${encodeURIComponent(path)}?ui=en`,
    );
    return {
      layout: ChapterLayout.Flat,
      path,
      title: drama.title || path,
      cover: drama.poster,
      summary: drama.synopsis,
      genres: drama.genres?.map(genre => genre.name),
      chapters: (drama.episodes || [])
        .filter(episode => episode.id)
        .sort((a, b) => a.number - b.number)
        .map(episode => ({
          title: episode.title || `Episode ${episode.number}`,
          path: `/api/play/${episode.id}`,
          number: episode.number,
        })),
    };
  }

  async chapter(path: string): Promise<ChapterResult> {
    if (!/^\/api\/play\/\d+$/.test(path))
      throw new Error('Invalid episode path');
    const data = await this.json<{
      url?: string;
      format?: string;
      subtitles?: { url?: string; lang?: string }[];
    }>(path);
    if (!data.url || !/^https?:\/\//i.test(data.url))
      throw new Error('No playable stream returned');
    const escape = (value: string) =>
      value.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
    const tracks = (data.subtitles || [])
      .filter(track => track.url && /^https?:\/\//i.test(track.url))
      .map(track => ({
        url: track.url,
        label: track.lang || 'Subtitle',
        lang: track.lang,
      }));
    return {
      state: ChapterState.Ready,
      contentType: ContentType.Video,
      noCache: true,
      noPrefetch: true,
      html: [
        '<meta name="nekori-video-mode" content="direct">',
        `<meta name="nekori-video-type" content="${/hls|m3u8/i.test(data.format || '') ? 'm3u8' : 'video-file'}">`,
        `<meta name="nekori-video-url" content="${escape(data.url)}">`,
        `<meta name="allshort-subtitles" content="${escape(JSON.stringify(tracks))}">`,
      ].join('\n'),
    };
  }

  resolveUrl(path: string) {
    return path.startsWith('/api/play/')
      ? this.api + path
      : `${this.ctx.baseUrl}/en/watch/${encodeURIComponent(path)}`;
  }
}

async function listing(
  ctx: Context,
  page: number,
  filters: Values,
  query = '',
  latest = false,
) {
  const items = await new AllShort(ctx).browse(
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
    id: 'allshort',
    name: 'All Short (AnyDrama)',
    version: '1.1.0',
    baseUrl: 'https://any-drama.com',
    assets: { icon: 'icon.png', customJS: 'player.js' },
    defaultContentType: ContentType.Video,
    contentWarning: ContentWarning.Mixed,
    renderHomepage: () => [
      { type: HomepageType.Popular },
      { type: HomepageType.Latest },
    ],
    getFilters() {
      return [
        {
          key: 'genre',
          label: 'Genre',
          type: InputType.Picker,
          defaultValue: '',
          options: [
            { label: 'All', value: '' },
            { label: 'Romance', value: 'romance' },
            { label: 'Revenge', value: 'revenge' },
            { label: 'Fantasy', value: 'fantasy' },
            { label: 'Hidden Identity', value: 'hidden-identity' },
            { label: 'Billionaire', value: 'billionaire' },
            { label: 'Family', value: 'family-drama' },
            { label: 'Historical', value: 'historical' },
            { label: 'Comedy', value: 'comedy' },
            { label: 'Action', value: 'action' },
            { label: 'Mystery', value: 'mystery' },
          ],
        },
        {
          key: 'provider',
          label: 'Provider',
          type: InputType.Picker,
          defaultValue: '',
          options: [
            { label: 'All', value: '' },
            ...[
              'netshort',
              'dramabox',
              'pinedrama',
              'reelshort',
              'freereels',
              'goodshort',
              'shortmax',
              'flextv',
            ].map(value => ({ label: value, value })),
          ],
        },
      ];
    },
    search: ({ ctx, page, filters, query }) =>
      listing(ctx, page, filters, query),
    details: ({ ctx, path }) => new AllShort(ctx).details(path),

    chapter: ({ ctx, path }) => new AllShort(ctx).chapter(path),
    resolveUrl: ({ ctx, path }) => new AllShort(ctx).resolveUrl(path),
  },
  events => {
    events.handle(
      NekoriEvents.HomepageAction,
      ({ ctx, page, filters, action }) =>
        listing(ctx, page, filters, '', action.type === HomepageType.Latest),
    );
  },
);
