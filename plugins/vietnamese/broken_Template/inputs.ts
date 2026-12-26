import {
  ChapterLayout,
  type FilterNode,
  InputType as T,
  type SettingNode,
  SettingPersistence as Save,
  type Values,
} from '@nekori/api/plugin';

import { books } from './utils';

const options = (values: string[]) =>
  [...new Set(values)].map(value => ({ label: value, value }));

export const authors = options(books.map(book => book.author));
export const genres = options(books.flatMap(book => book.genres));

const baseSettings: SettingNode[] = [
  {
    type: T.Switch,
    key: 'samplePacing',
    label: 'Giới hạn yêu cầu URL mẫu',
    defaultValue: false,
    persistence: Save.Persistent,
    requiresRestart: true,
  },
  {
    type: T.Text,
    key: 'webviewUrl',
    label: 'Trang để thử WebView (URL HTTPS)',
    defaultValue: '',
  },
  {
    type: T.Picker,
    key: 'site',
    label: 'Địa chỉ',
    defaultValue: 'main',
    persistence: Save.Persistent,
    requiresRestart: true,
    options: [
      { label: 'Chính', value: 'main' },
      { label: 'Dự phòng', value: 'mirror' },
    ],
  },
  {
    type: T.Color,
    key: 'accent',
    label: 'Màu tiêu đề',
    defaultValue: '#087770',
  },
  {
    type: T.Switch,
    key: 'tips',
    label: 'Hiện hướng dẫn đến bản cập nhật tiếp theo',
    defaultValue: true,
    persistence: Save.UntilUpdate,
  },
  {
    type: T.Group,
    label: 'Chỉ trong phiên này',
    children: [
      {
        type: T.Password,
        key: 'code',
        label: 'Mã mẫu để mở chương 2 của Bầu trời tháng tư: V3',
        defaultValue: '',
        persistence: Save.Session,
      },
      {
        type: T.Text,
        key: 'clip',
        label: 'URL video hoặc trình phát HTTPS của bạn',
        defaultValue: '',
        persistence: Save.Session,
      },
      {
        type: T.Radio,
        key: 'videoFormat',
        label: 'Loại video',
        defaultValue: 'video-file',
        options: [
          { label: 'MP4', value: 'video-file' },
          { label: 'HLS', value: 'm3u8' },
          { label: 'DASH', value: 'mpd' },
          { label: 'Trình phát nhúng', value: 'iframe' },
        ],
        persistence: Save.Session,
      },
      {
        type: T.Text,
        key: 'coverUrl',
        label: 'URL ảnh bìa HTTPS của bạn (trống: không tải)',
        defaultValue: '',
        persistence: Save.Session,
      },
      {
        type: T.Switch,
        key: 'early',
        label: 'Thử document-start trên host hỗ trợ',
        defaultValue: false,
        persistence: Save.Session,
      },
      {
        type: T.Switch,
        key: 'remote',
        label: 'Đọc chương từ URL văn bản thay vì đoạn ngoại tuyến',
        defaultValue: false,
        persistence: Save.Session,
      },
      {
        type: T.Text,
        key: 'sampleUrl',
        label: 'URL văn bản HTTPS của bạn (trống: /sample.txt trên nguồn)',
        defaultValue: '',
        persistence: Save.Session,
      },
      {
        type: T.Switch,
        key: 'cookies',
        label: 'Thử cookie mẫu khi mở Nhật ký mặt trăng · chương 3',
        defaultValue: false,
        persistence: Save.Session,
      },
      {
        type: T.Switch,
        key: 'slow',
        label:
          'Làm chậm cài đặt, bộ lọc và tìm kiếm để thử quay lại khi đang tải',
        defaultValue: false,
        persistence: Save.Session,
      },
    ],
  },
  {
    type: T.Switch,
    key: 'shelf',
    label: 'Hiện nút Kệ riêng trên trang chủ',
    defaultValue: false,
  },
];

export function settings(saved: Values): SettingNode[] {
  return [
    ...baseSettings,
    { type: T.Separator },
    {
      type: T.Group,
      label: saved.shelf ? 'Kệ riêng (đang hiện)' : 'Kệ riêng (đang ẩn)',
      children: libraryFields('shelf_'),
    },
  ];
}

export function shelfFilters(settings: Values): Values {
  return Object.fromEntries(
    Object.entries(settings)
      .filter(([key]) => key.startsWith('shelf_'))
      .map(([key, value]) => [key.slice(6), value]),
  );
}

export function filters(shelf: boolean): FilterNode[] {
  return [
    ...libraryFields(''),
    {
      type: T.Group,
      label: 'Màu và kệ',
      children: [
        {
          type: T.Switch,
          key: 'matchColor',
          label: 'Lọc theo màu tác phẩm',
          defaultValue: false,
        },
        {
          type: T.Color,
          key: 'coverColor',
          label: 'Màu tác phẩm',
          defaultValue: '#087770',
        },
        {
          type: T.Password,
          key: 'shelfCode',
          label: 'Mã kệ mẫu (V3: chỉ Nhật ký mặt trăng)',
          defaultValue: '',
        },
        {
          type: T.Picker,
          key: 'shelfYear',
          label: 'Năm của kệ',
          defaultValue: '',
          options: [
            { label: 'Tất cả', value: '' },
            { label: '2025', value: '2025' },
            { label: '2026', value: '2026' },
            ...(shelf
              ? [{ label: 'Theo cấu hình Kệ riêng', value: 'shelf' }]
              : []),
          ],
        },
      ],
    },
  ];
}

// Cùng một bộ tiêu chí dùng cho tìm kiếm và kệ riêng; hai màn hình lưu giá trị riêng.
function libraryFields(prefix: string): FilterNode[] {
  return [
    {
      type: T.Group,
      label: 'Tác giả và thể loại',
      children: [
        {
          type: T.Text,
          key: prefix + 'author',
          label: 'Tác giả',
          defaultValue: '',
          autocomplete: true,
        },
        {
          type: T.MultiText,
          key: prefix + 'tags',
          label: 'Có đủ các thẻ',
          defaultValue: [],
          autocomplete: true,
        },
        {
          type: T.XCheckbox,
          key: prefix + 'genres',
          label: 'Bao gồm / loại trừ',
          defaultValue: { include: [], exclude: [] },
          options: genres,
        },
      ],
    },
    { type: T.Separator },
    {
      type: T.Checkbox,
      key: prefix + 'layouts',
      label: 'Cách chia chương',
      defaultValue: [],
      options: options(Object.values(ChapterLayout)),
    },
    {
      type: T.Number,
      key: prefix + 'count',
      label: 'Số chương tối thiểu',
      defaultValue: 0,
      min: 0,
      step: 1,
    },
    {
      type: T.Range,
      key: prefix + 'stars',
      label: 'Điểm tối thiểu',
      defaultValue: 0,
      min: 0,
      max: 5,
      step: 1,
    },
    {
      type: T.DateTime,
      key: prefix + 'since',
      label: 'Phát hành từ',
      defaultValue: '2020-01-01T00:00:00.000Z',
    },
    {
      type: T.Radio,
      key: prefix + 'order',
      label: 'Sắp xếp',
      defaultValue: 'popular',
      options: [
        { label: 'Đang nổi', value: 'popular' },
        { label: 'Mới nhất', value: 'new' },
      ],
    },
  ];
}
