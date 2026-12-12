import assert from 'node:assert/strict';
import test from 'node:test';

import { fixture, latest, popular } from './v3-source-fixture.mjs';

for (const [name, id, path, body, filters, params] of [
  [
    'AppTruyenChu',
    'apptruyenchu.app',
    '/truyen',
    '<main><a href="/truyen/test"><h3>Book</h3></a></main>',
    { genre: 'tien-hiep', status: 'COMPLETED' },
    { keyword: 'a & b', cate: 'tien-hiep', status: 'COMPLETED' },
  ],
  [
    'SotTruyen',
    'sottruyen.com',
    '/api/v1/stories',
    JSON.stringify({ data: [{ slug: 'test', title: 'Book' }], last_page: 3 }),
    { genre: 'kiem-hiep', status: 'ongoing' },
    { q: 'a & b', genre: 'kiem-hiep', status: 'ongoing' },
  ],
]) {
  test(
    name +
      ': Search combines the keyword and filters independently of the homepage sort',
    async () => {
      const { plugin, requests } = await fixture(
        'vietnamese/' + name,
        id,
        [popular, latest],
        { [path]: body },
      );
      const result = await plugin.search({
        query: ' a & b ',
        page: 2,
        filters,
      });
      assert.equal(result.items[0].title, 'Book');
      assert.equal(requests.length, 1);
      const sent = requests[0].searchParams;
      assert.equal(sent.get('page'), '2');
      assert.equal(sent.has('sort'), false);
      for (const [key, value] of Object.entries(params))
        assert.equal(sent.get(key), value);
    },
  );
}

test('TruyenFull: applying filters through Search loads the selected catalog page, not a blank keyword request', async () => {
  const row =
    '<div class="list-truyen"><div class="row"><h3 class="truyen-title"><a href="/book/">Book</a></h3></div></div>';
  const { plugin, requests } = await fixture(
    'vietnamese/TruyenFull',
    'truyenfull',
    [popular],
    {
      '/danh-sach/truyen-full/hoan/trang-2':
        row + '<div class="pagination"><a href="/trang-3/">Next</a></div>',
      '/tim-kiem': row,
    },
  );
  await plugin.search({ query: '   ', page: 1 });
  assert.equal(requests.length, 0);
  const result = await plugin.search({
    query: '',
    page: 2,
    filters: { sort: 'truyen-full', status: ['hoan'] },
  });
  assert.equal(result.items[0].title, 'Book');
  assert.equal(result.hasNextPage, true);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].pathname, '/danh-sach/truyen-full/hoan/trang-2');
  await plugin.search({ query: 'one & two', page: 1 });
  assert.equal(requests[1].searchParams.get('tukhoa'), 'one & two');
});

test('Wattpad: keyword searches distinguish selected all languages from omitted filters', async () => {
  const { plugin, requests } = await fixture(
    'vietnamese/Wattpad',
    'wattpad',
    [popular],
    {
      '/v4/search/stories': '{"stories":[]}',
    },
  );
  await plugin.search({ query: 'Book', page: 1, filters: { language: '' } });
  await plugin.search({ query: 'Book', page: 1 });
  assert.equal(requests[0].searchParams.has('language'), false);
  assert.equal(requests[1].searchParams.get('language'), '19');
});

test('TruyenC: title search stays in the selected category', async () => {
  const { plugin, requests } = await fixture(
    'vietnamese/TruyenC',
    'truyenc.com',
    [popular],
    {
      '/tim-truyen-cuoi':
        '<a href="/truyen/test"><img class="story-image" alt="Book"></a>',
    },
  );
  const result = await plugin.search({
    query: 'book',
    page: 1,
    filters: { category: '/tim-truyen-cuoi' },
  });
  assert.equal(result.items[0].title, 'Book');
  assert.equal(requests.length, 1);
});

test('LMVN: both title search lists use the selected category and deduplicate books', async () => {
  const { plugin, requests } = await fixture(
    'vietnamese/LMVN',
    'lmvn.com',
    [popular, latest],
    {
      '/truyen/index.php':
        '<table><tr><td class="ucell"><a href="index.php?func=viewpost&id=a1">Book</a></td></tr></table>',
    },
  );
  const result = await plugin.search({
    query: 'book',
    page: 1,
    filters: { category: '4' },
  });
  assert.deepEqual(
    result.items.map(item => item.title),
    ['Book'],
  );
  assert.deepEqual(
    requests.map(url => url.searchParams.get('cat')),
    ['4', '4'],
  );
});
