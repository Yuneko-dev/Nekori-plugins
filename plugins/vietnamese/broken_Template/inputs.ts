import {
  ChapterLayout,
  type FilterNode,
  InputType as T,
  type SettingNode,
  SettingPersistence as Save,
} from '@nekori/api/plugin';

import { books } from './utils';

const options = (values: string[]) =>
  [...new Set(values)].map(value => ({ label: value, value }));

export const authors = options(books.map(book => book.author));
export const genres = options(books.flatMap(book => book.genres));

export const settings: SettingNode[] = [
  {
    type: T.Picker,
    key: 'site',
    label: 'Địa chỉ (khởi động lại để áp dụng)',
    defaultValue: 'main',
    persistence: Save.Persistent,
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
        label: 'URL video MP4 mẫu (HTTPS)',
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
        label: 'Thử API mẫu (cần mock /sample.txt)',
        defaultValue: false,
        persistence: Save.Session,
      },
    ],
  },
];

export function filters(): FilterNode[] {
  return [
    {
      type: T.Group,
      label: 'Tác giả và thể loại',
      children: [
        {
          type: T.Text,
          key: 'author',
          label: 'Tác giả',
          defaultValue: '',
          autocomplete: true,
        },
        {
          type: T.MultiText,
          key: 'tags',
          label: 'Có đủ các thẻ',
          defaultValue: [],
          autocomplete: true,
        },
        {
          type: T.XCheckbox,
          key: 'genres',
          label: 'Bao gồm / loại trừ',
          defaultValue: { include: [], exclude: [] },
          options: genres,
        },
      ],
    },
    { type: T.Separator },
    {
      type: T.Checkbox,
      key: 'layouts',
      label: 'Cách chia chương',
      defaultValue: [],
      options: options(Object.values(ChapterLayout)),
    },
    {
      type: T.Number,
      key: 'count',
      label: 'Số chương tối thiểu',
      defaultValue: 0,
      min: 0,
      step: 1,
    },
    {
      type: T.Range,
      key: 'stars',
      label: 'Điểm tối thiểu',
      defaultValue: 0,
      min: 0,
      max: 5,
      step: 1,
    },
    {
      type: T.DateTime,
      key: 'since',
      label: 'Phát hành từ',
      defaultValue: '2020-01-01T00:00:00.000Z',
    },
    {
      type: T.Radio,
      key: 'order',
      label: 'Sắp xếp',
      defaultValue: 'popular',
      options: [
        { label: 'Đang nổi', value: 'popular' },
        { label: 'Mới nhất', value: 'new' },
      ],
    },
  ];
}
