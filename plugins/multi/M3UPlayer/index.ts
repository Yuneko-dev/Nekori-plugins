import {
  ChapterLayout,
  ChapterState,
  ContentType,
  type Context,
  definePlugin,
  HomepageType,
  InputType,
  NekoriEvents,
  type Work,
  WorkStatus,
} from '@nekori/api/plugin';

type PlaylistItem = {
  name: string;
  tvg: {
    id: string;
    name: string;
    logo: string;
    url: string;
    rec: string;
    shift: string;
  };
  group: {
    title: string;
  };
  http: {
    referrer: string;
    'user-agent': string;
  };
  url: string;
  catchup: {
    type: string;
    days: string;
    source: string;
  };
  timeshift: string;
  lang: string;
};

const iptvPlaylistParser = {
  parse: (content: string) => {
    const getAttribute = (str: string, name: string) => {
      const regex = new RegExp(`${name}="(.*?)"`, 'gi');
      const match = regex.exec(str);
      return match?.[1] ?? '';
    };
    const getName = (str: string) => {
      const info = str.replace(/="(.*?)"/g, '');
      const parts = info.split(/,(.*)/);
      return parts[1] || '';
    };
    const getOption = (str: string, name: string) => {
      const regex = new RegExp(`:${name}=(.*)`, 'gi');
      const match = regex.exec(str);
      return typeof match?.[1] === 'string' ? match[1].replace(/"/g, '') : '';
    };
    const getValue = (str: string) => {
      const regex = new RegExp(':(.*)', 'gi');
      const match = regex.exec(str);
      return typeof match?.[1] === 'string' ? match[1].replace(/"/g, '') : '';
    };
    const getParameter = (str: string, name: string) => {
      const params = str.replace(/^(.*)\|/, '');
      const regex = new RegExp(`${name}=(\\w[^&]*)`, 'gi');
      const match = regex.exec(params);
      return match?.[1] ?? '';
    };

    const lines = content.split(/\r?\n/);
    if (!lines[0] || !/^#EXTM3U/.test(lines[0]))
      throw new Error('Playlist is not valid');

    const items: PlaylistItem[] = [];
    let currentItem: Partial<PlaylistItem> | null = null;

    for (let i = 1; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;

      if (line.startsWith('#EXTINF:')) {
        currentItem = {
          name: getName(line),
          tvg: {
            id: getAttribute(line, 'tvg-id'),
            name: getAttribute(line, 'tvg-name'),
            logo: getAttribute(line, 'tvg-logo'),
            url: getAttribute(line, 'tvg-url'),
            rec: getAttribute(line, 'tvg-rec'),
            shift: getAttribute(line, 'tvg-shift'),
          },
          group: {
            title: getAttribute(line, 'group-title'),
          },
          http: {
            referrer: getAttribute(line, 'referrer'),
            'user-agent': getAttribute(line, 'user-agent'),
          },
          url: '',
          catchup: {
            type: getAttribute(line, 'catchup'),
            days: getAttribute(line, 'catchup-days'),
            source: getAttribute(line, 'catchup-source'),
          },
          timeshift: getAttribute(line, 'timeshift'),
          lang: getAttribute(line, 'lang'),
        };
      } else if (line.startsWith('#EXTVLCOPT:')) {
        if (!currentItem?.http) continue;
        currentItem.http.referrer =
          getOption(line, 'http-referrer') || currentItem.http.referrer;
        currentItem.http['user-agent'] =
          getOption(line, 'http-user-agent') || currentItem.http['user-agent'];
      } else if (line.startsWith('#EXTGRP:')) {
        if (!currentItem?.group) continue;
        currentItem.group.title = getValue(line) || currentItem.group.title;
      } else if (line.startsWith('#')) {
        continue;
      } else {
        if (!currentItem?.http) continue;
        currentItem.url = line;
        currentItem.http['user-agent'] =
          getParameter(line, 'user-agent') || currentItem.http['user-agent'];
        currentItem.http.referrer =
          getParameter(line, 'referer') || currentItem.http.referrer;
        items.push(currentItem as PlaylistItem);
        currentItem = null;
      }
    }

    return { items };
  },
};

async function channels(ctx: Context, page: number, query = '') {
  if (page > 1) return { items: [], hasNextPage: false };
  const { m3uUrl } = ctx.settings;
  if (typeof m3uUrl !== 'string' || !m3uUrl.trim())
    throw new Error(
      'Please add a valid M3U playlist URL in the plugin settings.',
    );
  const response = await ctx.fetch(m3uUrl);
  if (!response.ok) throw new Error('Playlist HTTP ' + response.status);
  const playlist = iptvPlaylistParser.parse(await response.text());
  const needle = query.toLowerCase();
  const items: Work[] = [];
  for (const item of playlist.items) {
    if (!item.name.toLowerCase().includes(needle)) continue;
    const params = new URLSearchParams();
    params.set('url', item.url);
    params.set('name', item.name);
    if (item.tvg.logo) params.set('logo', item.tvg.logo);
    items.push({
      title: item.name,
      path: '/m3u?' + params,
      cover: item.tvg.logo || undefined,
    });
  }
  return { items, hasNextPage: false };
}

function channel(path: string) {
  if (!path.startsWith('/m3u?')) throw new Error('Invalid URL');
  return new URLSearchParams(path.slice(5));
}

export default definePlugin(
  {
    apiVersion: 3,
    id: 'yuneko.m3uplayer',
    name: 'M3U Player',
    assets: { icon: 'icon.png' },
    version: '1.2.1',
    baseUrl: 'https://vnepg.site',
    defaultContentType: ContentType.Video,
    getSettings: () => [
      {
        key: 'm3uUrl',
        label: 'M3U URL',
        type: InputType.Text,
        defaultValue: '',
      },
      {
        key: 'referer',
        label: 'Referer URL (Optional)',
        requiresRestart: true,
        type: InputType.Text,
        defaultValue: '',
      },
    ],
    resolveBaseUrl({ settings, defaultUrl }) {
      const url = settings.referer;
      return typeof url === 'string' && url.trim() ? url.trim() : defaultUrl;
    },
    renderHomepage: () => [{ type: HomepageType.Popular }],
    search: ({ ctx, query, page }) => channels(ctx, page, query),
    details({ path }) {
      const params = channel(path);
      const title = params.get('name') || 'Unknown';
      return {
        path,
        title,
        cover: params.get('logo') || undefined,
        status: WorkStatus.Ongoing,
        layout: ChapterLayout.Flat,
        chapters: [{ title, path, number: 1 }],
      };
    },
    chapter({ path }) {
      const url = channel(path).get('url');
      if (!url) throw new Error('Missing channel URL');
      const encoded = url
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;');
      return {
        noCache: true,
        noPrefetch: true,
        contentType: ContentType.Video,
        state: ChapterState.Ready,
        html: [
          '<meta name="nekori-video-mode" content="direct">',
          '<meta name="nekori-video-type" content="m3u8">',
          '<meta name="nekori-video-url" content="' + encoded + '">',
          '<meta id="nekori-video-disable-progress"/>',
        ].join('\n'),
      };
    },
    resolveUrl: ({ ctx }) => ctx.baseUrl,
  },
  events => {
    events.handle(NekoriEvents.HomepageAction, ({ ctx, page }) =>
      channels(ctx, page),
    );
  },
);
