import { fetchApi } from '@libs/fetch';
import { Filters, FilterTypes } from '@libs/filterInputs';
import { NovelStatus } from '@libs/novelStatus';
import { NekoriBasePlugin } from '@nekori/plugin';
import { ContentType, ContentWarning } from '@nekori/pluginMetadata';

import { Plugin } from '@/types/plugin';

const API_BASE = 'https://api.khotruyen.site/api';

type KhoTaxonomy = {
  group: string;
  slug: string;
  name: string;
  parentSlug?: string | null;
};

type KhoChapter = {
  id: number;
  slug: string;
  title: string;
  mediaType: string;
  num: number;
  numberText?: string;
  date?: string;
  publishedAt?: string | null;
  updatedAt?: string;
  bodyText?: string | null;
  bodyHtml?: string | null;
};

type KhoStory = {
  id: number;
  slug: string;
  title: string;
  cover?: string;
  author?: string;
  status?: string;
  genres?: string[];
  taxonomies?: KhoTaxonomy[];
  chapters?: KhoChapter[];
  updateTime?: string;
  description?: string;
  type?: string;
  isAdult?: boolean;
};

type KhoListResponse = {
  data: KhoStory[];
  meta?: { page: number; perPage: number; total: number; totalPages: number };
};

class KhoTruyenPlugin extends NekoriBasePlugin {
  id = 'khotruyen';
  name = 'KhoTruyen';
  icon = 'icon.png';
  site = 'https://khotruyen.site';
  version = '1.0.0';

  contentType = ContentType.NOVEL;
  contentWarning = ContentWarning.MIXED;

  get imageRequestInit(): Plugin.ImageRequestInit {
    return {
      headers: { Referer: this.site + '/' },
    };
  }

  private async apiGet(url: string) {
    const res = await fetchApi(url, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} khi tải dữ liệu KhoTruyen`);
    }
    return res.json();
  }

  private coverUrl(cover?: string): string | undefined {
    if (!cover) return undefined;
    if (cover.startsWith('http')) return cover;
    return 'https://api.khotruyen.site' + cover;
  }

  private toNovelItem(story: KhoStory): Plugin.NovelItem {
    return {
      name: story.title,
      path: story.slug,
      cover: this.coverUrl(story.cover),
    };
  }

  async popularNovels(
    pageNo: number,
    { filters }: Plugin.PopularNovelsOptions<typeof this.filters>,
  ): Promise<Plugin.NovelItem[]> {
    const params = new URLSearchParams();
    params.set('type', 'novel');
    params.set('paginated', '1');
    params.set('page', String(pageNo));
    params.set('perPage', '20');
    params.set('sort', filters?.sort?.value || 'updated_desc');

    const status = filters?.status?.value;
    if (status === 'ongoing' || status === 'completed') {
      params.set('filter', status);
    }

    const genres = (filters?.genre?.value || []).filter(Boolean);
    if (genres.length) params.set('genres', genres.join(','));

    const json: KhoListResponse = await this.apiGet(
      `${API_BASE}/stories?${params.toString()}`,
    );
    return (json.data || []).map(story => this.toNovelItem(story));
  }

  async parseNovel(novelPath: string): Promise<Plugin.SourceNovel> {
    const story: KhoStory = await this.apiGet(
      `${API_BASE}/stories/${novelPath}`,
    );
    if (!story || !story.slug) {
      throw new Error('Không tìm thấy truyện');
    }

    let status: string = NovelStatus.Unknown;
    if (story.status === 'Hoàn thành' || story.status === 'Hoàn tất') {
      status = NovelStatus.Completed;
    } else if (story.status === 'Đang phát hành') {
      status = NovelStatus.Ongoing;
    } else if (story.status === 'Sắp ra mắt') {
      status = NovelStatus.OnHiatus;
    }

    const genres = (story.taxonomies || [])
      .filter(t => t.group === 'genre')
      .map(t => t.name)
      .join(',');

    const chapters: Plugin.ChapterItem[] = (story.chapters || [])
      .filter(ch => ch.mediaType === 'text')
      .sort((a, b) => a.num - b.num)
      .map(ch => ({
        name: ch.title || `Chương ${ch.num}`,
        path: `${story.slug}@@${ch.slug}`,
        chapterNumber: ch.num,
        releaseTime: ch.publishedAt || ch.updatedAt || undefined,
      }));

    const novel: Plugin.SourceNovel = {
      path: novelPath,
      name: story.title || 'Không có tiêu đề',
      cover: this.coverUrl(story.cover),
      genres,
      summary: story.description || '',
      status,
      chapters,
    };
    if (story.author && story.author !== 'Đang cập nhật') {
      novel.author = story.author;
    }
    return novel;
  }

  async parseChapter(chapterPath: string): Promise<Plugin.ChapterContent> {
    const [storySlug, chapterSlug] = chapterPath.split('@@');
    if (!storySlug || !chapterSlug) {
      throw new Error('Đường dẫn chương không hợp lệ');
    }

    const story: KhoStory = await this.apiGet(
      `${API_BASE}/stories/${storySlug}/chapters/${chapterSlug}`,
    );
    const chapter = (story?.chapters || []).find(ch => ch.slug === chapterSlug);

    const html = chapter?.bodyHtml || '';
    if (!html.trim()) {
      throw new Error('Không đọc được nội dung chương');
    }
    return { state: 'ready', type: 'novel', html };
  }

  async searchNovels(
    searchTerm: string,
    pageNo: number,
  ): Promise<Plugin.NovelItem[]> {
    const params = new URLSearchParams();
    params.set('q', searchTerm.trim());
    params.set('type', 'novel');
    params.set('paginated', '1');
    params.set('page', String(pageNo));
    params.set('perPage', '20');

    const json: KhoListResponse = await this.apiGet(
      `${API_BASE}/search?${params.toString()}`,
    );
    return (json.data || []).map(story => this.toNovelItem(story));
  }

  resolveUrl(path: string, isNovel?: boolean): string {
    if (isNovel) {
      return `${this.site}/truyen/${path}`;
    }
    const [storySlug, chapterSlug] = path.split('@@');
    return `${this.site}/truyen/${storySlug}/chuong/${chapterSlug}`;
  }

  filters = {
    sort: {
      type: FilterTypes.Picker,
      label: 'Sắp xếp',
      value: 'updated_desc',
      options: [
        { label: 'Mới cập nhật', value: 'updated_desc' },
        { label: 'Cập nhật cũ nhất', value: 'updated_asc' },
        { label: 'Đọc nhiều', value: 'views_desc' },
        { label: 'Đánh giá cao', value: 'rating_desc' },
        { label: 'Nhiều đánh giá', value: 'votes_desc' },
        { label: 'Nhiều chương', value: 'chapter_desc' },
        { label: 'Ít chương', value: 'chapter_asc' },
        { label: 'Tên A-Z', value: 'title_asc' },
        { label: 'Tên Z-A', value: 'title_desc' },
      ],
    },
    status: {
      type: FilterTypes.Picker,
      label: 'Tình trạng',
      value: '',
      options: [
        { label: 'Tất cả', value: '' },
        { label: 'Đang phát hành', value: 'ongoing' },
        { label: 'Hoàn thành', value: 'completed' },
      ],
    },
    genre: {
      type: FilterTypes.CheckboxGroup,
      label: 'Thể loại',
      value: [],
      options: [
        { label: 'Ngôn Tình', value: 'ngon-tinh' },
        { label: 'Đô Thị', value: 'do-thi' },
        { label: 'Cổ Đại', value: 'co-dai' },
        { label: 'Xuyên Không', value: 'xuyen-khong' },
        { label: 'Sủng', value: 'sung' },
        { label: 'Huyền Huyễn', value: 'huyen-huyen' },
        { label: 'Trọng Sinh', value: 'trong-sinh' },
        { label: 'Nữ Cường', value: 'nu-cuong' },
        { label: 'Hài Hước', value: 'hai-huoc' },
        { label: 'Đoản Văn', value: 'doan-van' },
        { label: 'Điền Văn', value: 'dien-van' },
        { label: 'Bách Hợp', value: 'bach-hop' },
        { label: 'Linh Dị', value: 'linh-di' },
        { label: 'Đam Mỹ', value: 'dam-my' },
        { label: 'Hệ Thống', value: 'he-thong' },
        { label: 'Tiên Hiệp', value: 'tien-hiep' },
        { label: 'Ngược', value: 'nguoc' },
        { label: 'Phương Tây', value: 'phuong-tay' },
        { label: 'Drama', value: 'drama' },
        { label: 'Cung Đấu', value: 'cung-dau' },
        { label: 'Kiếm Hiệp', value: 'kiem-hiep' },
        { label: 'Romance', value: 'romance' },
        { label: 'Dị Giới', value: 'di-gioi' },
        { label: 'Trinh Thám', value: 'trinh-tham' },
        { label: 'Truyện Teen', value: 'truyen-teen' },
        { label: 'Dị Năng', value: 'di-nang' },
        { label: 'Nữ Phụ', value: 'nu-phu' },
        { label: 'Khoa Huyễn', value: 'khoa-huyen' },
        { label: 'Gia Đấu', value: 'gia-dau' },
        { label: 'Xuyên Nhanh', value: 'xuyen-nhanh' },
        { label: 'Mạt Thế', value: 'mat-the' },
        { label: 'School Life', value: 'school-life' },
        { label: 'Fantasy', value: 'fantasy' },
        { label: 'Võng Du', value: 'vong-du' },
        { label: 'Thám Hiểm', value: 'tham-hiem' },
        { label: 'Lịch Sử', value: 'lich-su' },
        { label: 'Quân Sự', value: 'quan-su' },
        { label: 'Đông Phương', value: 'dong-phuong' },
        { label: 'Supernatural', value: 'supernatural' },
        { label: 'Gender Bender', value: 'gender-bender' },
        { label: 'Slice Of Life', value: 'slice-of-life' },
        { label: 'Adventure', value: 'adventure' },
        { label: 'Quan Trường', value: 'quan-truong' },
        { label: 'Light Novel', value: 'light-novel' },
        { label: 'Mystery', value: 'mystery' },
        { label: 'Psychological', value: 'psychological' },
        { label: 'Historical', value: 'historical' },
        { label: 'Horror', value: 'horror' },
        { label: 'Chuyển Sinh', value: 'chuyen-sinh' },
        { label: 'Truyện Ngắn', value: 'truyen-ngan' },
        { label: 'Martial Arts', value: 'martial-arts' },
        { label: 'Kinh Dị', value: 'kinh-di' },
        { label: 'Xuyên Sách', value: 'xuyen-sach' },
        { label: 'Cận Đại', value: 'can-dai' },
        { label: 'Sci-fi', value: 'sci-fi' },
        { label: 'Việt Nam', value: 'viet-nam' },
        { label: 'Truyện Sáng Tác', value: 'truyen-sang-tac' },
        { label: 'Khác', value: 'khac' },
      ],
    },
  } satisfies Filters;
}

export default new KhoTruyenPlugin();
