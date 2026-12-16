import assert from 'node:assert/strict';
import test from 'node:test';

import { fixture, popular } from './v3-source-fixture.mjs';

test('KhoTruyen: mixed warning, image referer, filters, API pagination and composite chapter paths', async () => {
  const story = {
    slug: 'novel',
    title: 'Book',
    cover: '/covers/book.png',
    author: 'Đang cập nhật',
    status: 'Sắp ra mắt',
    taxonomies: [
      { group: 'genre', name: 'Fantasy' },
      { group: 'tag', name: 'Ignored' },
    ],
    chapters: [
      {
        slug: 'later',
        num: 2,
        title: 'Later',
        mediaType: 'text',
        updatedAt: '2026-04-05T06:00:00Z',
      },
      { slug: 'other', num: 1, mediaType: 'image' },
      {
        slug: 'first',
        num: 1,
        title: '',
        mediaType: 'text',
        publishedAt: '2026-04-04T13:00:00+07:00',
      },
    ],
  };
  const list = JSON.stringify({ data: [story], meta: { totalPages: 3 } });
  const { plugin, requests } = await fixture(
    'vietnamese/KhoTruyen',
    'khotruyen',
    [popular],
    {
      '/api/stories': list,
      '/api/search': list,
      '/api/stories/novel': JSON.stringify(story),
      '/api/stories/novel/chapters/first': JSON.stringify({
        chapters: [
          { slug: 'other', bodyHtml: 'Wrong' },
          { slug: 'first', bodyHtml: '<p>First</p>' },
        ],
      }),
      '/api/stories/novel/chapters/later': JSON.stringify({
        chapters: [{ slug: 'later', bodyHtml: '' }],
      }),
    },
  );
  assert.equal(plugin.metadata.version, '1.1.0');
  assert.equal(plugin.metadata.contentWarning, 2);
  assert.equal(
    plugin.metadata.imageRequestInit.headers.Referer,
    'https://khotruyen.site/',
  );
  const { definitions } = await plugin.filters();
  assert.deepEqual(
    definitions.map(d => d.key),
    ['sort', 'status', 'genre'],
  );
  const browse = await plugin.homepageAction({
    action: popular,
    page: 2,
    filters: {
      genre: ['ngon-tinh', 'tien-hiep'],
      status: 'ongoing',
      sort: 'views_desc',
    },
  });
  assert.equal(browse.totalPages, 3);
  assert.equal(browse.hasNextPage, true);
  assert.equal(
    browse.items[0].cover,
    'https://api.khotruyen.site/covers/book.png',
  );
  assert.equal(requests[0].origin, 'https://api.khotruyen.site');
  assert.deepEqual(Object.fromEntries(requests[0].searchParams), {
    type: 'novel',
    paginated: '1',
    page: '2',
    perPage: '20',
    sort: 'views_desc',
    filter: 'ongoing',
    genres: 'ngon-tinh,tien-hiep',
  });
  const result = await plugin.search({ query: ' a & b ', page: 3 });
  assert.equal(result.hasNextPage, false);
  assert.equal(requests.at(-1).searchParams.get('q'), 'a & b');
  const path = result.items[0].path;
  assert.equal(path, 'novel');
  const details = await plugin.details({ path });
  assert.equal(details.status, 'On Hiatus');
  assert.deepEqual(details.authors, []);
  assert.deepEqual(details.genres, ['Fantasy']);
  assert.deepEqual(
    details.chapters.map(c => c.path),
    ['novel@@first', 'novel@@later'],
  );
  assert.equal(details.chapters[0].title, 'Chương 1');
  assert.equal(details.chapters[0].releasedAt, '2026-04-04T06:00:00.000Z');
  assert.equal(details.chapters[1].releasedAt, '2026-04-05T06:00:00.000Z');
  const chapter = details.chapters[0].path;
  assert.equal(
    (await plugin.resolveUrl({ path, kind: 'work' })).url,
    'https://khotruyen.site/truyen/novel',
  );
  assert.equal(
    (await plugin.resolveUrl({ path: chapter, kind: 'chapter' })).url,
    'https://khotruyen.site/truyen/novel/chuong/first',
  );
  assert.equal(
    (await plugin.chapter({ work: path, path: chapter })).html,
    '<p>First</p>',
  );
  await assert.rejects(
    plugin.chapter({ work: path, path: 'novel@@later' }),
    /Không đọc được/,
  );
  await assert.rejects(
    plugin.chapter({ work: path, path: 'bad' }),
    /không hợp lệ/,
  );
});

test('Wattpad: Vietnamese ordering, all-language switch, merged genre cards, search, drafts and numeric URL forms', async () => {
  const story = {
    id: 42,
    title: 'Novel',
    language: { id: 19 },
    user: { name: 'Author' },
    tags: ['X', 'Y'],
    completed: true,
    parts: [
      { id: 71, title: 'Draft', draft: true },
      { id: 72, title: 'One', createDate: '2026-05-06T00:00:00Z' },
      null,
      { id: 73, title: 'Two', createDate: 'unknown' },
      { id: 74 },
    ],
  };
  const data = JSON.stringify({
    stories: [
      { id: 1, title: 'English' },
      { id: 2, title: 'Truyện tiếng Việt' },
      null,
      story,
      { id: 3 },
    ],
    total: 41,
  });
  const { plugin, requests } = await fixture(
    'vietnamese/Wattpad',
    'wattpad',
    [popular],
    {
      '/api/v3/stories': data,
      '/stories/romance':
        '<a href="/story/42-novel"><img data-src="/cover.jpg"></a><a href="/story/42-novel">Novel</a>',
      '/v4/search/stories': data,
      '/api/v3/stories/42': JSON.stringify(story),
      '/api/v3/stories/99': '{}',
      '/apiv2/storytext': url =>
        url.searchParams.get('id') === '72'
          ? '<p>Text</p>'
          : new globalThis.Response('Forbidden', { status: 403 }),
    },
  );
  assert.equal(plugin.metadata.version, '1.1.1');
  assert.equal(plugin.metadata.contentWarning, 2);
  const first = await plugin.homepageAction({ action: popular, page: 2 });
  assert.deepEqual(
    first.items.map(x => x.path),
    ['42', '2', '1'],
  );
  assert.equal(first.hasNextPage, true);
  assert.equal(requests[0].searchParams.get('language'), '19');
  assert.equal(requests[0].searchParams.get('offset'), '20');
  const all = await plugin.homepageAction({
    action: popular,
    page: 3,
    filters: { language: '' },
  });
  assert.equal(all.hasNextPage, true);
  assert.equal(requests[1].searchParams.has('language'), false);
  const genre = await plugin.homepageAction({
    action: popular,
    page: 2,
    filters: { genre: 'romance' },
  });
  assert.equal(requests[2].searchParams.get('page'), '2');
  assert.equal(genre.items.length, 1);
  assert.equal(genre.items[0].cover, '/cover.jpg');
  assert.equal(genre.items[0].title, 'Novel');
  assert.equal((await plugin.search({ query: ' ', page: 1 })).items.length, 0);
  await plugin.search({ query: ' a & b ', page: 3 });
  assert.equal(requests.length, 4);
  assert.equal(requests.at(-1).searchParams.get('query'), 'a & b');
  assert.equal(requests.at(-1).searchParams.get('language'), '19');
  assert.equal(requests.at(-1).searchParams.get('offset'), '40');
  const details = await plugin.details({
    path: 'https://www.wattpad.com/story/42-novel',
  });
  assert.equal(details.path, '42');
  assert.deepEqual(details.authors, ['Author']);
  assert.deepEqual(details.genres, ['X', 'Y']);
  assert.equal(details.status, 'Completed');
  assert.deepEqual(
    details.chapters.map(c => [c.path, c.number]),
    [
      ['72', 1],
      ['73', 2],
    ],
  );
  assert.equal(details.chapters[1].releasedAt, undefined);
  assert.equal(
    (await plugin.resolveUrl({ kind: 'work', path: '42' })).url,
    'https://www.wattpad.com/story/42',
  );
  assert.equal(
    (
      await plugin.resolveUrl({
        kind: 'chapter',
        path: 'https://www.wattpad.com/72-part',
      })
    ).url,
    'https://www.wattpad.com/72',
  );
  assert.equal(
    (await plugin.chapter({ work: '42', path: '/apiv2/storytext?id=72' })).html,
    '<p>Text</p>',
  );
  await assert.rejects(plugin.chapter({ work: '42', path: '73' }), /HTTP 403/);
  await assert.rejects(plugin.details({ path: '99' }), /Invalid Wattpad/);
});

test('TruyenCV: direct cold page, reverse WordPress pages and chapter order, taxonomy, query and escaped HTML', async () => {
  const path = '/truyen/book/';
  const manga = {
    id: 7,
    slug: 'book',
    title: { rendered: 'Book' },
    content: { rendered: '<p>About</p>' },
    manga_status: 'completed',
    _embedded: {
      'wp:featuredmedia': [{ source_url: 'https://img.test/book.jpg' }],
      'wp:term': [
        [
          { taxonomy: 'author_tax', name: 'A' },
          { taxonomy: 'author_tax', name: 'B' },
        ],
        [{ taxonomy: 'genre', name: 'Genre' }],
      ],
    },
  };
  const { plugin, requests } = await fixture(
    'vietnamese/TruyenCV',
    'truyencv.io',
    [popular],
    {
      '/wp-json/wp/v2/manga': url =>
        new globalThis.Response(
          JSON.stringify(
            url.searchParams.get('slug') === 'absent' ? [] : [manga],
          ),
          { headers: { 'X-WP-TotalPages': '4' } },
        ),
      '/wp-json/initmanga/v1/chapters': url => {
        assert.equal(url.searchParams.get('manga_id'), '7');
        const n = Number(url.searchParams.get('paged'));
        assert.ok(n >= 1 && n <= 3);
        const last = (4 - n) * 2;
        return JSON.stringify({
          total_pages: 3,
          items: [last, last - 1].map(number => ({
            id: 100 + number,
            number,
            title: 'Text',
            created_at: '2026-01-02T00:00:00Z',
          })),
        });
      },
      '/wp-json/initlise/v1/search': JSON.stringify([
        { post_type: 'page' },
        {
          post_type: 'manga',
          url: 'https://truyencv.io/truyen/book/',
          title: '<b>Book</b>',
        },
      ]),
      '/wp-json/initmanga/v1/chapter/101': JSON.stringify({
        content: '<p id=\\"a\\">Story<\\/p>',
      }),
      '/wp-json/initmanga/v1/chapter/102': JSON.stringify({ content: '' }),
    },
  );
  assert.equal(plugin.metadata.version, '1.1.1');
  const cold = await plugin.getChapterPage({ path, page: 2 });
  assert.equal(requests[0].searchParams.get('_fields'), 'id');
  assert.deepEqual(
    cold.chapters.map(c => c.number),
    [3, 4],
  );
  const page = await plugin.homepageAction({
    action: popular,
    page: 4,
    filters: { sort: 'title', genre: ['29', '30'], status: 'ongoing' },
  });
  assert.equal(page.totalPages, undefined);
  assert.equal(page.hasNextPage, true);
  assert.equal(page.items[0].path, path);
  const params = requests.at(-1).searchParams;
  assert.equal(params.get('order'), 'asc');
  assert.equal(params.get('genre'), '29,30');
  assert.equal(params.get('manga_status'), 'ongoing');
  const search = await plugin.search({ query: 'a & b', page: 1 });
  assert.equal(requests.at(-1).searchParams.get('term'), 'a & b');
  assert.deepEqual(
    search.items.map(x => [x.title, x.path]),
    [['Book', path]],
  );
  assert.equal(search.hasNextPage, false);
  const count = requests.length;
  assert.equal((await plugin.search({ query: 'a', page: 2 })).items.length, 0);
  assert.equal(requests.length, count);
  const details = await plugin.details({ path });
  assert.equal(details.totalPages, 3);
  assert.equal(details.layout, 'paged');
  assert.equal(details.status, 'Completed');
  assert.equal(details.summary, 'About');
  assert.deepEqual(details.authors, ['A', 'B']);
  assert.deepEqual(details.genres, ['Genre']);
  assert.deepEqual(
    details.chapters.map(c => c.number),
    [1, 2],
  );
  const before = requests.length;
  const newest = await plugin.getChapterPage({ path, page: 3 });
  assert.deepEqual(
    newest.chapters.map(c => c.number),
    [5, 6],
  );
  assert.equal(requests.length, before + 1);
  assert.equal(
    (await plugin.getChapterPage({ path, page: 4 })).chapters.length,
    0,
  );
  assert.equal(
    (await plugin.resolveUrl({ kind: 'chapter', path: '/chapter/101' })).url,
    'https://truyencv.io',
  );
  assert.equal(
    (await plugin.chapter({ work: path, path: details.chapters[0].path })).html,
    '<p id="a">Story</p>',
  );
  await assert.rejects(
    plugin.chapter({ work: path, path: '/chapter/102' }),
    /readable content/,
  );
  await assert.rejects(plugin.details({ path: '/truyen/absent/' }));
});
