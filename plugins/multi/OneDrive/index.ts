import {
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
  type Work,
  WorkStatus,
} from '@nekori/api/plugin';
type GraphItem = {
  id: string;
  name: string;
  size?: number;
  folder?: { childCount?: number };
  package?: Record<string, unknown>;
  remoteItem?: { id?: string; parentReference?: { driveId?: string } };
  file?: { mimeType?: string };
  parentReference?: { path?: string };
  '@microsoft.graph.downloadUrl'?: string;
};

type VideoEntry = {
  item: GraphItem;
  path: string;
};

type FolderEntry = {
  item: GraphItem;
  path: string;
};

type GraphChildrenResponse = {
  value: GraphItem[];
  '@odata.nextLink'?: string;
};

type GraphThumbnailsResponse = {
  value?: {
    large?: { url?: string };
    medium?: { url?: string };
  }[];
};

type TokenResponse = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
};

type DeviceCodeResponse = {
  device_code?: string;
  user_code?: string;
  verification_uri?: string;
  message?: string;
  expires_in?: number;
  interval?: number;
  error?: string;
  error_description?: string;
};

class OneDrive {
  constructor(private readonly ctx: Context) {}

  private setting(name: string): string {
    const value = this.ctx.settings[name] ?? this.ctx.storage.get(name);
    return typeof value === 'string' ? value : '';
  }

  private get folder(): string {
    const folder = this.setting('folder').trim();
    if (folder.includes('\\')) {
      throw new Error(
        'Invalid OneDrive folder path. Use forward slashes (/) between folder names.',
      );
    }
    return folder.replace(/^\/+|\/+$/g, '');
  }

  clearAuthentication(): void {
    this.ctx.storage.delete('accessToken');
    this.ctx.storage.delete('refreshToken');
    this.ctx.storage.delete('deviceCode');
  }

  private async requestToken(refreshToken: string): Promise<string> {
    const clientId = this.setting('clientId').trim();
    if (!clientId)
      throw new Error('Configure the Microsoft Entra client ID first.');
    const response = await this.ctx.fetch(
      'https://login.microsoftonline.com/common/oauth2/v2.0/token',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: clientId,
          grant_type: 'refresh_token',
          refresh_token: refreshToken,
          scope: 'Files.Read offline_access User.Read',
        }).toString(),
      },
    );
    const data = (await response.json()) as TokenResponse;
    if (!response.ok || !data.access_token) {
      throw new Error(
        data.error_description || data.error || 'Microsoft Graph login failed.',
      );
    }
    if (data.refresh_token)
      this.ctx.storage.set('refreshToken', data.refresh_token);
    this.ctx.storage.set('accessToken', data.access_token);
    return data.access_token;
  }

  private async deviceLogin(): Promise<string> {
    const clientId = this.setting('clientId').trim();
    if (!clientId)
      throw new Error('Configure the Microsoft Entra client ID first.');

    let deviceCode = this.setting('deviceCode').trim();
    if (!deviceCode) {
      const response = await this.ctx.fetch(
        'https://login.microsoftonline.com/common/oauth2/v2.0/devicecode',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            client_id: clientId,
            scope: 'Files.Read offline_access User.Read',
          }).toString(),
        },
      );
      const data = (await response.json()) as DeviceCodeResponse;
      if (
        !response.ok ||
        !data.device_code ||
        !data.user_code ||
        !data.verification_uri
      ) {
        throw new Error(
          data.error_description ||
            data.error ||
            'Unable to start Microsoft login.',
        );
      }
      deviceCode = data.device_code;
      this.ctx.storage.set('deviceCode', deviceCode);
      throw new Error(
        `${data.message || 'Open the verification URL and enter the code.'} Then retry the plugin.`,
      );
    }

    const response = await this.ctx.fetch(
      'https://login.microsoftonline.com/common/oauth2/v2.0/token',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: clientId,
          grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
          device_code: deviceCode,
        }).toString(),
      },
    );
    const data = (await response.json()) as TokenResponse;
    if (!response.ok || !data.access_token) {
      if (data.error === 'authorization_pending') {
        throw new Error(
          'Microsoft login is not finished. Complete it, then retry the plugin.',
        );
      }
      if (data.error === 'expired_token') this.ctx.storage.delete('deviceCode');
      throw new Error(
        data.error_description || data.error || 'Microsoft login failed.',
      );
    }
    this.ctx.storage.delete('deviceCode');
    if (data.refresh_token)
      this.ctx.storage.set('refreshToken', data.refresh_token);
    this.ctx.storage.set('accessToken', data.access_token);
    return data.access_token;
  }

  private async accessToken(): Promise<string> {
    if (this.ctx.settings.logout === true) {
      this.clearAuthentication();
      throw new Error(
        'Microsoft tokens cleared. Turn off Logout to sign in again.',
      );
    }
    const accessToken = this.setting('accessToken').trim();
    if (accessToken) return accessToken;
    const refreshToken = this.setting('refreshToken').trim();
    if (refreshToken) return this.requestToken(refreshToken);
    return this.deviceLogin();
  }

  private async graph<T>(url: string, retry = true): Promise<T> {
    const response = await this.ctx.fetch(url, {
      headers: { Authorization: `Bearer ${await this.accessToken()}` },
    });
    if (response.status === 401 && retry && this.setting('refreshToken')) {
      this.ctx.storage.delete('accessToken');
      await this.requestToken(this.setting('refreshToken'));
      return this.graph<T>(url, false);
    }
    const data = (await response.json()) as T & {
      error?: { message?: string };
    };
    if (!response.ok)
      throw new Error(
        data.error?.message || `Graph request failed (${response.status}).`,
      );
    return data;
  }

  private pathFor(
    item: GraphItem,
    path: string,
    type: 'video' | 'folder',
  ): string {
    const params = new URLSearchParams();
    params.set('type', type);
    params.set('id', item.id);
    params.set('path', path);
    params.set('name', item.name);
    return `/onedrive?${params.toString()}`;
  }

  private async children(url: string): Promise<GraphItem[]> {
    const result = await this.graph<GraphChildrenResponse>(url);
    const items = [...result.value];
    if (result['@odata.nextLink'])
      items.push(...(await this.children(result['@odata.nextLink'])));
    return items;
  }

  private rootChildrenUrl(): string {
    return 'https://graph.microsoft.com/v1.0/me/drive/root/children';
  }

  private normalizeFolderName(name: string): string {
    return name
      .trim()
      .replace(/^[^A-Za-z0-9]+/, '')
      .toLowerCase();
  }

  private async selectedFolderChildrenUrl(): Promise<string> {
    const pathSegments = this.folder.split('/').filter(Boolean);
    const encodedPath = pathSegments.map(encodeURIComponent).join('/');

    try {
      const folder = await this.graph<GraphItem>(
        `https://graph.microsoft.com/v1.0/me/drive/root:/${encodedPath}`,
      );
      if (folder.folder || folder.package) {
        return `https://graph.microsoft.com/v1.0/me/drive/items/${encodeURIComponent(folder.id)}/children`;
      }
    } catch {
      // Fall back to resolving each folder by its children/search results.
    }

    let childrenUrl = this.rootChildrenUrl();
    for (const segment of pathSegments) {
      const expectedName = this.normalizeFolderName(segment);
      const listedItems = await this.children(childrenUrl);
      let folder = listedItems.find(
        item =>
          (item.folder || item.package) &&
          this.normalizeFolderName(item.name) === expectedName,
      );

      if (!folder) {
        const searchUrl = `https://graph.microsoft.com/v1.0/me/drive/root/search(q='${encodeURIComponent(segment)}')`;
        folder = (await this.children(searchUrl)).find(
          item =>
            (item.folder || item.package) &&
            this.normalizeFolderName(item.name) === expectedName,
        );
      }

      if (!folder) {
        const availableFolders = listedItems
          .filter(item => item.folder)
          .map(item => item.name)
          .slice(0, 20);
        const suffix = availableFolders.length
          ? ` Available root folders: ${availableFolders.join(', ')}`
          : '';
        throw new Error(`OneDrive folder not found: ${segment}.${suffix}`);
      }
      childrenUrl = `https://graph.microsoft.com/v1.0/me/drive/items/${encodeURIComponent(folder.id)}/children`;
    }
    return childrenUrl;
  }

  private async listFolderContents(
    url: string,
    parentPath: string,
  ): Promise<{ videos: VideoEntry[]; folders: FolderEntry[] }> {
    const videos: VideoEntry[] = [];
    const folders: FolderEntry[] = [];
    for (const item of await this.children(url)) {
      const path = parentPath ? `${parentPath}/${item.name}` : item.name;
      if (item.folder) {
        folders.push({ item, path });
      } else if (/\.(mp4|mkv|ts)$/i.test(item.name)) {
        videos.push({ item, path });
      }
    }
    return { videos, folders };
  }

  private async itemDownloadUrl(item: GraphItem): Promise<string | undefined> {
    if (item['@microsoft.graph.downloadUrl']) {
      return item['@microsoft.graph.downloadUrl'];
    }
    const details = await this.graph<GraphItem>(
      `https://graph.microsoft.com/v1.0/me/drive/items/${encodeURIComponent(item.id)}`,
    );
    return details['@microsoft.graph.downloadUrl'];
  }

  private async videoThumbnailUrl(
    item: GraphItem,
  ): Promise<string | undefined> {
    const result = await this.graph<GraphThumbnailsResponse>(
      `https://graph.microsoft.com/v1.0/me/drive/items/${encodeURIComponent(item.id)}/thumbnails`,
    );
    return result.value?.[0]?.large?.url || result.value?.[0]?.medium?.url;
  }

  private videoDisplayName(name: string): string {
    return name.replace(/\.(mp4|mkv|ts)$/i, '');
  }

  private async folderCoverUrl(
    folder: FolderEntry,
  ): Promise<string | undefined> {
    const contents = await this.listFolderContents(
      `https://graph.microsoft.com/v1.0/me/drive/items/${encodeURIComponent(folder.item.id)}/children`,
      folder.path,
    );
    const cover = (
      await this.children(
        `https://graph.microsoft.com/v1.0/me/drive/items/${encodeURIComponent(folder.item.id)}/children`,
      )
    ).find(item => /^cover\.(png|jpe?g|webp)$/i.test(item.name));
    if (cover) return (await this.itemDownloadUrl(cover)) || undefined;
    const firstVideo = contents.videos[0];
    if (firstVideo)
      return (await this.videoThumbnailUrl(firstVideo.item)) || undefined;
    return undefined;
  }

  private async listVideosRecursively(
    url: string,
    parentPath: string,
  ): Promise<VideoEntry[]> {
    const videos: VideoEntry[] = [];
    const contents = await this.listFolderContents(url, parentPath);
    videos.push(...contents.videos);
    for (const folder of contents.folders) {
      videos.push(
        ...(await this.listVideosRecursively(
          `https://graph.microsoft.com/v1.0/me/drive/items/${folder.item.id}/children`,
          folder.path,
        )),
      );
    }
    return videos;
  }

  private async listRootContents(): Promise<{
    videos: VideoEntry[];
    folders: FolderEntry[];
  }> {
    return this.listFolderContents(
      await this.selectedFolderChildrenUrl(),
      this.folder,
    );
  }

  async items(pageNo: number, term: string): Promise<Work[]> {
    if (pageNo > 1) return [];
    await this.accessToken();
    const contents = await this.listRootContents();
    const items = [
      ...(await Promise.all(
        contents.folders.map(async folder => ({
          title: folder.item.name,
          path: this.pathFor(folder.item, folder.path, 'folder'),
          cover: await this.folderCoverUrl(folder),
        })),
      )),
      ...(await Promise.all(
        contents.videos.map(async ({ item, path }) => ({
          title: this.videoDisplayName(item.name),
          path: this.pathFor(item, path, 'video'),
          cover: (await this.videoThumbnailUrl(item)) || undefined,
        })),
      )),
    ];
    const query = term.toLowerCase();
    return query
      ? items.filter(item => item.title.toLowerCase().includes(query))
      : items;
  }

  async details(novelPath: string): Promise<Details> {
    const params = new URLSearchParams(novelPath.split('?')[1] || '');
    const name = params.get('name') || 'Video';
    const type = params.get('type') || 'video';
    const id = params.get('id');
    const path = params.get('path') || name;
    if (!id) throw new Error('Invalid OneDrive item ID.');

    if (type === 'folder') {
      const videos = await this.listVideosRecursively(
        `https://graph.microsoft.com/v1.0/me/drive/items/${encodeURIComponent(id)}/children`,
        path,
      );
      return {
        layout: ChapterLayout.Flat,
        path: novelPath,
        title: name,
        cover: await this.folderCoverUrl({
          item: { id, name, folder: {} },
          path,
        }),
        status: WorkStatus.Ongoing,
        chapters: videos.map(({ item, path: videoPath }, index) => ({
          title: item.name.replace(/\.(mp4|mkv|ts)$/i, ''),
          path: this.pathFor(item, videoPath, 'video'),
          number: index + 1,
        })),
      };
    }

    return {
      layout: ChapterLayout.Flat,
      path: novelPath,
      title: this.videoDisplayName(name),
      cover: (await this.videoThumbnailUrl({ id, name })) || undefined,
      status: WorkStatus.Ongoing,
      chapters: [
        {
          title: this.videoDisplayName(name),
          path: this.pathFor({ id, name }, path, 'video'),
          number: 1,
        },
      ],
    };
  }

  async chapter(chapterPath: string): Promise<ChapterResult> {
    const params = new URLSearchParams(chapterPath.split('?')[1] || '');
    const id = params.get('id');
    if (!id) throw new Error('Invalid OneDrive video ID.');
    const result = await this.graph<GraphItem>(
      `https://graph.microsoft.com/v1.0/me/drive/items/${encodeURIComponent(id)}`,
    );
    const url = result['@microsoft.graph.downloadUrl'];
    if (!url)
      throw new Error(
        'Microsoft Graph did not return a playable download URL.',
      );

    return {
      state: ChapterState.Ready,
      contentType: ContentType.Video,
      noCache: true,
      noPrefetch: true,
      html: [
        '<meta name="nekori-video-mode" content="direct">',
        '<meta name="nekori-video-type" content="video-file">',
        `<meta name="nekori-video-url" content="${this.escapeAttribute(url)}">`,
      ].join('\n'),
    };
  }

  private escapeAttribute(value: string): string {
    return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  }

  resolveUrl(): string {
    return this.ctx.baseUrl;
  }
}

async function listing(ctx: Context, page: number, query = '') {
  const items = await new OneDrive(ctx).items(page, query);
  return { items, hasNextPage: false };
}
export default definePlugin(
  {
    apiVersion: 3,
    id: 'yuneko.onedrive',
    name: 'OneDrive',
    version: '1.1.0',
    baseUrl: 'https://onedrive.live.com',
    assets: { icon: 'icon.png' },
    defaultContentType: ContentType.Video,
    renderHomepage: () => [{ type: HomepageType.Popular }],
    getSettings: () => [
      {
        key: 'clientId',
        label: 'Microsoft Entra application client ID',
        type: InputType.Text,
        defaultValue: '440009a4-c67b-4d15-8426-92308c3d9ae8',
      },
      {
        key: 'folder',
        label: 'OneDrive folder path',
        type: InputType.Text,
        defaultValue: '',
      },
      {
        key: 'logout',
        label: 'Logout and clear Microsoft tokens',
        type: InputType.Switch,
        defaultValue: false,
      },
    ],
    search: ({ ctx, page, query }) => listing(ctx, page, query),
    details: ({ ctx, path }) => new OneDrive(ctx).details(path),

    chapter: ({ ctx, path }) => new OneDrive(ctx).chapter(path),
    resolveUrl: ({ ctx }) => new OneDrive(ctx).resolveUrl(),
  },
  events => {
    events.handle(NekoriEvents.HomepageAction, ({ ctx, page }) =>
      listing(ctx, page),
    );
    events.on(NekoriEvents.SettingChange, ({ ctx, key, newValue }) => {
      if (key === 'logout' && newValue.present && newValue.value === true)
        new OneDrive(ctx).clearAuthentication();
    });
  },
);
