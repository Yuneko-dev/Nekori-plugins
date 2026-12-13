import {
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
import { encodeHtmlEntities as escape } from '@nekori/utils';
import { load } from 'cheerio';

type Post = { title: string; url: string; thumb?: string };
type Listing = { items?: Post[]; sections?: { items: Post[] }[] };
type Body = {
  type: string;
  subType?: string;
  content: string;
  width?: number;
  height?: number;
  poster?: string;
  lazyLoad?: boolean;
};
type Article = Post & {
  thumbL?: string;
  publisher?: { name?: string };
  tags?: { name: string }[];
  description?: string;
  publishedDate?: number;
  date?: number;
  bodys?: Body[];
};

async function read<T>(ctx: Context, path: string): Promise<T> {
  const response = await ctx.fetch(ctx.baseUrl + path);
  if (!response.ok) throw new Error('Báo Mới HTTP ' + response.status);
  const $ = load(await response.text());
  const source = $('#__NEXT_DATA__').html();
  const content =
    source && JSON.parse(source)?.props?.pageProps?.resp?.data?.content;
  if (!content) throw new Error('Báo Mới: missing article data');
  return content;
}

async function list(ctx: Context, section: string, page: number) {
  const data = await read<Listing>(
    ctx,
    '/' + section + '/trang' + page + '.epi',
  );
  const posts =
    data.items ?? data.sections?.flatMap(section => section.items) ?? [];
  // A page must not depend on whether a different page was requested earlier.
  const seen = new Set<string>();
  const items: Work[] = [];
  for (const post of posts) {
    if (!post?.title || !post.url || seen.has(post.title)) continue;
    seen.add(post.title);
    items.push({
      title: post.title,
      path: post.url,
      cover: post.thumb || undefined,
    });
  }
  // The feed has no page count: stop at the first empty page.
  return { items, hasNextPage: items.length > 0 };
}

function render(item: Body) {
  if (!item.content) return '';
  if (item.type === 'text')
    return (
      '<p class="' +
      escape(item.subType || 'body-text') +
      '">' +
      item.content +
      '</p>'
    );
  const size =
    (item.width ? ' width="' + escape(String(item.width)) + '"' : '') +
    (item.height ? ' height="' + escape(String(item.height)) + '"' : '');
  const src = escape(item.content);
  if (item.type === 'image')
    return (
      '<figure class="article-image"><img src="' +
      src +
      '"' +
      size +
      ' alt="Hình ảnh bài viết"' +
      (item.lazyLoad ? ' loading="lazy"' : '') +
      ' /></figure>'
    );
  if (item.type === 'video')
    return (
      '<figure class="article-video"><video controls' +
      size +
      (item.poster ? ' poster="' + escape(item.poster) + '"' : '') +
      '><source src="' +
      src +
      '" type="video/mp4" />Trình duyệt của bạn không hỗ trợ thẻ video.</video></figure>'
    );
  return '';
}

function catalog(ctx: Context, page: number, filters: Values) {
  return list(ctx, String(filters.page).replace(/\.epi$/, ''), page);
}

export default definePlugin(
  {
    apiVersion: 3,
    id: 'baomoi.com',
    name: 'Báo Mới',
    assets: { icon: 'icon.png' },
    baseUrl: 'https://baomoi.com',
    version: '1.2.0',
    defaultContentType: ContentType.Mixed,
    renderHomepage: () => [{ type: HomepageType.Popular }],
    getFilters: () => [
      {
        key: 'page',
        label: 'Tìm theo trang',
        type: InputType.Picker,
        defaultValue: 'tin-moi.epi',
        options: [
          { label: 'Tin mới', value: 'tin-moi.epi' },
          {
            label: 'Thế giới',
            value: 'the-gioi.epi',
          },
          {
            label: 'Xã hội',
            value: 'xa-hoi.epi',
          },
          {
            label: 'Thời sự',
            value: 'thoi-su.epi',
          },
          {
            label: 'Giao thông',
            value: 'giao-thong.epi',
          },
          {
            label: 'Môi trường - Khí hậu',
            value: 'moi-truong-khi-hau.epi',
          },
          {
            label: 'Văn hóa',
            value: 'van-hoa.epi',
          },
          {
            label: 'Nghệ thuật',
            value: 'nghe-thuat.epi',
          },
          {
            label: 'Ẩm thực',
            value: 'am-thuc.epi',
          },
          {
            label: 'Du lịch',
            value: 'du-lich.epi',
          },
          {
            label: 'Kinh tế',
            value: 'kinh-te.epi',
          },
          {
            label: 'Lao động - Việc làm',
            value: 'lao-dong-viec-lam.epi',
          },
          {
            label: 'Tài chính',
            value: 'tai-chinh.epi',
          },
          {
            label: 'Chứng khoán',
            value: 'chung-khoan.epi',
          },
          {
            label: 'Kinh doanh',
            value: 'kinh-doanh.epi',
          },
          {
            label: 'Giáo dục',
            value: 'giao-duc.epi',
          },
          {
            label: 'Học bổng - Du học',
            value: 'hoc-bong-du-hoc.epi',
          },
          {
            label: 'Đào tạo - Thi cử',
            value: 'dao-tao-thi-cu.epi',
          },
          {
            label: 'Thể thao',
            value: 'the-thao.epi',
          },
          {
            label: 'Bóng đá quốc tế',
            value: 'bong-da-quoc-te.epi',
          },
          {
            label: 'Bóng đá Việt Nam',
            value: 'bong-da-viet-nam.epi',
          },
          {
            label: 'Quần vợt',
            value: 'quan-vot.epi',
          },
          {
            label: 'Giải trí',
            value: 'giai-tri.epi',
          },
          {
            label: 'Âm nhạc',
            value: 'am-nhac.epi',
          },
          {
            label: 'Thời trang',
            value: 'thoi-trang.epi',
          },
          {
            label: 'Điện ảnh - Truyền hình',
            value: 'dien-anh-truyen-hinh.epi',
          },
          {
            label: 'Pháp luật',
            value: 'phap-luat.epi',
          },
          {
            label: 'An ninh - Trật tự',
            value: 'an-ninh-trat-tu.epi',
          },
          {
            label: 'Hình sự - Dân sự',
            value: 'hinh-su-dan-su.epi',
          },
          {
            label: 'Khoa học - Công nghệ',
            value: 'khoa-hoc-cong-nghe.epi',
          },
          {
            label: 'CNTT - Viễn thông',
            value: 'cntt-vien-thong.epi',
          },
          {
            label: 'Thiết bị phần cứng',
            value: 'thiet-bi-phan-cung.epi',
          },
          {
            label: 'Khoa học',
            value: 'khoa-hoc.epi',
          },
          {
            label: 'Đời sống',
            value: 'doi-song.epi',
          },
          {
            label: 'Dinh dưỡng - Làm đẹp',
            value: 'dinh-duong-lam-dep.epi',
          },
          {
            label: 'Tình yêu - Hôn nhân',
            value: 'tinh-yeu-hon-nhan.epi',
          },
          {
            label: 'Sức khỏe - Y tế',
            value: 'suc-khoe-y-te.epi',
          },
          {
            label: 'Xe cộ',
            value: 'xe-co.epi',
          },
          {
            label: 'Nhà đất',
            value: 'nha-dat.epi',
          },
          {
            label: 'Quản lý - Quy hoạch',
            value: 'quan-ly-quy-hoach.epi',
          },
          {
            label: 'Không gian - Kiến trúc',
            value: 'khong-gian-kien-truc.epi',
          },
        ],
      },
    ],
    search({ ctx, page, query, filters }) {
      if (!query.trim())
        return Object.keys(filters).length
          ? catalog(ctx, page, filters)
          : { items: [], hasNextPage: false };
      return list(ctx, 'tim-kiem/' + encodeURIComponent(query), page);
    },
    async details({ ctx, path }) {
      const data = await read<Article>(ctx, path);
      const date = new Date(Number(data.publishedDate || data.date) * 1000);
      return {
        path,
        title: data.title,
        authors: [data.publisher?.name || 'Unknown'],
        cover: data.thumbL || data.thumb || undefined,
        genres: data.tags?.map(tag => tag.name).filter(Boolean),
        status: WorkStatus.Completed,
        summary: data.description || undefined,
        layout: ChapterLayout.Flat,
        chapters: [
          {
            title: 'Ấn vào để xem chi tiết bài viết',
            path: (data.url || path) + '#read',
            number: 0,
            releasedAt: Number.isFinite(date.getTime())
              ? date.toISOString()
              : undefined,
          },
        ],
      };
    },
    async chapter({ ctx, path }) {
      const data = await read<Article>(ctx, path.replace(/#read$/, ''));
      const body = data.bodys?.map(render).filter(Boolean).join('\n');
      if (!body) throw new Error('Báo Mới: empty article');
      return {
        state: ChapterState.Ready,
        contentType: ContentType.Mixed,
        html: '<h2>' + escape(data.title) + '</h2>\n' + body,
      };
    },
  },
  events => {
    events.handle(NekoriEvents.HomepageAction, ({ ctx, page, filters }) =>
      catalog(ctx, page, filters),
    );
  },
);
