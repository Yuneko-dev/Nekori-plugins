import { fetchApi } from '@libs/fetch';
import { type Filters, FilterTypes } from '@libs/filterInputs';
import { NovelStatus } from '@libs/novelStatus';
import {
  assertNoChallenge,
  checkResponse,
  createPluginError,
  PluginError,
} from '@libs/pluginError';
import { NekoriPagePlugin } from '@nekori/plugin';
import { Buffer, encodeHtmlEntities } from '@nekori/utils';
import { load } from 'cheerio';

import type { Plugin } from '@/types/plugin';

type Story = {
  title: string;
  slug: string;
  author?: string | null;
  description?: string | null;
  cover_image?: string | null;
  cover_image_thumb?: string | null;
  status?: string;
  genres?: { name: string }[];
  rating_avg?: string | number | null;
};

type Chapter = {
  title: string;
  slug: string;
  chapter_number: number;
  created_at?: string | null;
  is_premium?: boolean;
  content?: string | null;
};

type ChapterPage = { data: Chapter[]; last_page: number };

class SotTruyenPlugin extends NekoriPagePlugin {
  id = 'sottruyen.com';
  name = 'Sọt Truyện';
  icon = 'icon.png';
  site = 'https://sottruyen.com';
  version = '1.1.1';
  filters = {
    genre: {
      label: 'Thể loại',
      type: FilterTypes.Picker,
      value: '',
      options: [
        { label: 'Tất cả', value: '' },
        { label: 'Tiên Hiệp', value: 'tien-hiep' },
        { label: 'Kiếm Hiệp', value: 'kiem-hiep' },
        { label: 'Huyền Huyễn', value: 'huyen-huyen' },
        { label: 'Ngôn Tình', value: 'ngon-tinh' },
        { label: 'Đô Thị', value: 'do-thi' },
        { label: 'Đam Mỹ', value: 'dam-my' },
        { label: 'Xuyên Không', value: 'xuyen-khong' },
        { label: 'Linh Dị', value: 'linh-di' },
        { label: 'Hài Hước', value: 'hai-huoc' },
        { label: 'Cổ Đại', value: 'co-dai' },
      ],
    },
    status: {
      label: 'Trạng thái',
      type: FilterTypes.Picker,
      value: '',
      options: [
        { label: 'Tất cả', value: '' },
        { label: 'Đang ra', value: 'ongoing' },
        { label: 'Hoàn thành', value: 'completed' },
      ],
    },
  } satisfies Filters;

  private async api<T>(path: string): Promise<T> {
    const url = `${this.site}/api/v1${path}`;
    const response = checkResponse(
      await fetchApi(url, { headers: { Accept: 'application/json' } }),
    );
    const text = await response.text();
    assertNoChallenge(text, url, response.url);
    return JSON.parse(text) as T;
  }

  private async list(page: number, extras: Record<string, string>) {
    const params = new URLSearchParams({
      page: String(page),
      per_page: '20',
      ...extras,
    });
    const { data } = await this.api<{ data: Story[] }>(`/stories?${params}`);
    return data
      .filter(story => story.title && /^[\w-]+$/.test(story.slug))
      .map(story => ({
        name: story.title,
        path: `/truyen/${story.slug}`,
        cover: story.cover_image_thumb || undefined,
      }));
  }

  popularNovels(
    pageNo: number,
    options: Plugin.PopularNovelsOptions<typeof this.filters>,
  ) {
    const extras: Record<string, string> = {
      sort: options.showLatestNovels ? 'latest' : 'popular',
    };
    const genre = options.filters?.genre?.value;
    const status = options.filters?.status?.value;
    if (genre) extras.genre = genre;
    if (status) extras.status = status;
    return this.list(pageNo, extras);
  }

  searchNovels(searchTerm: string, pageNo: number) {
    const q = searchTerm.trim();
    return q ? this.list(pageNo, { q }) : Promise.resolve([]);
  }

  private storySlug(path: string) {
    const slug = path.match(/^\/truyen\/([\w-]+)$/)?.[1];
    if (!slug) throw createPluginError(PluginError.NovelNotFound);
    return slug;
  }

  private getPage(slug: string, page: string) {
    return this.api<ChapterPage>(
      `/stories/${slug}/chapters?page=${page}&per_page=50`,
    );
  }

  private readChapters(path: string, data: Chapter[]): Plugin.ChapterItem[] {
    return data
      .filter(
        chapter =>
          chapter.title &&
          /^[\w-]+$/.test(chapter.slug) &&
          Number.isFinite(chapter.chapter_number),
      )
      .map(chapter => ({
        name: chapter.title,
        path: `${path}/chuong-${chapter.chapter_number}#${chapter.slug}`,
        releaseTime: chapter.created_at,
      }));
  }

  async parseNovel(
    path: string,
  ): Promise<Plugin.SourceNovel & { totalPages: number }> {
    const slug = this.storySlug(path);
    const [{ data }, page] = await Promise.all([
      this.api<{ data: Story }>(`/stories/${slug}`),
      this.getPage(slug, '1'),
    ]);
    if (
      !data?.title ||
      !Number.isSafeInteger(page.last_page) ||
      page.last_page < 1
    )
      throw createPluginError(PluginError.InvalidResponse);
    const rating = Number(data.rating_avg);
    return {
      path,
      name: data.title,
      author: data.author || undefined,
      cover: data.cover_image || data.cover_image_thumb || undefined,
      summary: data.description
        ? load(data.description).text().trim()
        : undefined,
      genres: data.genres?.map(genre => genre.name).join(','),
      rating: rating > 0 && rating <= 5 ? rating : undefined,
      status:
        data.status === 'ongoing'
          ? NovelStatus.Ongoing
          : data.status === 'completed'
            ? NovelStatus.Completed
            : NovelStatus.Unknown,
      chapters: this.readChapters(path, page.data),
      totalPages: page.last_page,
    };
  }

  async parsePage(path: string, page: string): Promise<Plugin.SourcePage> {
    if (!/^[1-9]\d*$/.test(page)) return { chapters: [] };
    const { data } = await this.getPage(this.storySlug(path), page);
    return { chapters: this.readChapters(path, data) };
  }

  override resolveUrl(path: string) {
    return this.site + path.split('#', 1)[0];
  }

  async parseChapter(path: string): Promise<Plugin.ChapterContent> {
    const slug = path.match(/#([\w-]+)$/)?.[1];
    if (!slug) throw createPluginError(PluginError.ChapterNotFound);
    const { data } = await this.api<{ data: Chapter }>(`/chapters/${slug}`);
    if (!data?.content)
      throw createPluginError(
        data?.is_premium ? PluginError.AuthRequired : PluginError.EmptyContent,
      );
    const text = Buffer.from(data.content, 'base64').toString('utf8').trim();
    if (!text) throw createPluginError(PluginError.EmptyContent);
    return {
      state: 'ready',
      type: 'novel',
      html: `<div style="white-space:pre-wrap">${encodeHtmlEntities(text)}</div>`,
    };
  }
}

export default new SotTruyenPlugin();
