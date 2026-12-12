import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture, latest, popular } from './v3-source-fixture.mjs';

test('Storya: weekly rankings are single-page; filtered browse and chapter pages are independent', async () => {
  const path = '/vi/stories/a';
  const row =
    '<main><a href="/vi/stories/a"><h3>A</h3><img src="/_next/image?url=%2Fa.jpg"></a><a href="/vi/stories/a"><h3>A</h3></a></main>';
  const { plugin, requests } = await fixture(
    'vietnamese/Storya',
    'storya.click',
    [popular, latest],
    {
      '/vi/rankings': row,
      '/vi/stories': row + '<a href="?page=3">3</a>',
      '/vi/search': row,
      [path]: url => {
        assert.equal(url.searchParams.get('order'), 'asc');
        const n = url.searchParams.get('cpage');
        return (
          '<main><h1>A</h1><span>8 / 10</span></main><div id="chapters"><a href="?cpage=2">2</a><li><a href="/vi/stories/a/' +
          n +
          '"><span class="truncate">Chapter ' +
          n +
          '</span><time datetime="2026-12-01T00:00:00Z"></time></a></li></div>'
        );
      },
      [path + '/2']:
        '<div class="reader-content"><script>ignored</script><p>Two</p></div>',
    },
  );
  const top = await plugin.homepageAction({ action: popular, page: 1 });
  assert.equal(top.items.length, 1);
  assert.equal(top.items[0].cover, 'https://storya.click/a.jpg');
  assert.equal(top.hasNextPage, false);
  assert.equal(requests[0].searchParams.get('tab'), 'week');
  assert.equal(
    (await plugin.homepageAction({ action: popular, page: 2 })).items.length,
    0,
  );
  assert.equal(requests.length, 1);
  const next = await plugin.homepageAction({ action: latest, page: 2 });
  assert.equal(next.hasNextPage, true);
  assert.equal(requests.at(-1).searchParams.has('sort'), false);
  await plugin.homepageAction({
    action: popular,
    page: 1,
    filters: { genre: 'kiem-hiep', status: 'completed' },
  });
  assert.equal(requests.at(-1).searchParams.get('genre'), 'kiem-hiep');
  assert.equal(requests.at(-1).searchParams.get('sort'), 'reads');
  await plugin.search({ query: ' a & b ', page: 2 });
  assert.equal(requests.at(-1).searchParams.get('q'), 'a & b');
  const book = await plugin.details({ path });
  assert.equal(book.ratingOutOfFive, 4);
  assert.equal(book.totalPages, 2);
  const { chapters } = await plugin.getChapterPage({ path, page: 2 });
  assert.equal(chapters[0].releasedAt, '2026-12-01T00:00:00.000Z');
  assert.equal(
    (await plugin.chapter({ work: path, path: chapters[0].path })).html,
    '<p>Two</p>',
  );
});

test('TruyenDich: categories, JSON-LD, cross-host chapter rejection, chapters after first 50', async () => {
  const path = '/doc-truyen/novel';
  const row = '<main><a href="/doc-truyen/novel"><h3>Novel</h3></a></main>';
  const section = n =>
    '<main><section><h2>Danh sách chương</h2><a href="' +
    path +
    '/chuong-' +
    n +
    '"><span class="truncate">Title</span></a><a href="https://other.test' +
    path +
    '/chuong-7">Ad</a></section></main>';
  const { plugin, requests } = await fixture(
    'vietnamese/TruyenDich',
    'truyendich.space',
    [popular, latest],
    {
      '/danh-sach/truyen-hot': row,
      '/danh-sach/truyen-moi': row,
      '/the-loai/tien-hiep': row,
      '/tim-kiem': row,
      [path]:
        '<script type="application/ld+json">{"@type":"Book","author":{"name":"Author"}}</script><main><h1>Novel</h1><div><span>Số chương</span></div><p>51</p></main>' +
        section(1),
      [path + '/trang-2']: section(51),
      [path + '/chuong-51']:
        '<div id="original-content-tab"><form>ignored</form><p>51</p></div>',
    },
  );
  for (const action of [popular, latest])
    await plugin.homepageAction({ action, page: 1 });
  await plugin.homepageAction({
    action: popular,
    page: 2,
    filters: { category: '/the-loai/tien-hiep' },
  });
  assert.deepEqual(
    requests.map(url => url.pathname + url.search),
    [
      '/danh-sach/truyen-hot',
      '/danh-sach/truyen-moi',
      '/the-loai/tien-hiep?page=2',
    ],
  );
  assert.equal(
    (await plugin.search({ query: 'novel', page: 1 })).items[0].path,
    path,
  );
  const book = await plugin.details({ path });
  assert.deepEqual(book.authors, ['Author']);
  assert.equal(book.totalPages, 2);
  const { chapters } = await plugin.getChapterPage({ path, page: 2 });
  assert.deepEqual(
    chapters.map(ch => ch.number),
    [51],
  );
  assert.equal(
    (await plugin.chapter({ work: path, path: chapters[0].path })).html,
    '<p>51</p>',
  );
});

test('AppTruyenChu: streamed cards, Next action discovery and reuse, valid chapter slugs only', async () => {
  const path = '/truyen/novel';
  const chunk = '/_next/static/chunks/chapter.js';
  const action = 'a'.repeat(40);
  const bookId = 'b'.repeat(24);
  const { plugin, requests } = await fixture(
    'vietnamese/AppTruyenChu',
    'apptruyenchu.app',
    [popular, latest],
    {
      '/truyen':
        '<div hidden id="S:1"><a href="/truyen/novel"><h3>Novel</h3></a></div>',
      [path]: (_, init) => {
        if (init?.method !== 'POST')
          return (
            '<main><h1>Novel</h1><p>Author</p><p>Đang ra</p></main><script src="' +
            chunk +
            '"></script><script>{"bookId":"' +
            bookId +
            '"}</script>'
          );
        assert.equal(
          new globalThis.Headers(init.headers).get('Next-Action'),
          action,
        );
        assert.equal(init.body, JSON.stringify([bookId]));
        return '0:{}\n1:[{"label":"One","slugId":"one"},{"label":"Invalid","slugId":".."},{"label":"Duplicate","slugId":"one"}]';
      },
      [chunk]:
        'createServerReference)("' + action + '", x, "fetchChaptersOfBook")',
      [path + '/one']:
        '<main><article><div class="reader-text">Text<button>Next</button></div></article></main>',
    },
  );
  const first = await plugin.homepageAction({
    action: popular,
    page: 1,
    filters: { genre: 'do-thi', status: 'UPDATING' },
  });
  assert.equal(first.items[0].path, path);
  assert.equal(requests[0].searchParams.get('cate'), 'do-thi');
  assert.equal(requests[0].searchParams.get('sort'), '5');
  await plugin.homepageAction({ action: latest, page: 1 });
  assert.equal(requests.at(-1).searchParams.get('sort'), '1');
  await plugin.search({ query: ' Novel ', page: 2 });
  assert.equal(requests.at(-1).searchParams.get('keyword'), 'Novel');
  const book = await plugin.details({ path });
  assert.equal(book.layout, 'flat');
  assert.deepEqual(book.authors, ['Author']);
  assert.deepEqual(
    book.chapters.map(ch => ch.path),
    [path + '/one'],
  );
  await plugin.details({ path });
  assert.equal(requests.filter(url => url.pathname === chunk).length, 1);
  const content = await plugin.chapter({
    work: path,
    path: book.chapters[0].path,
  });
  assert.match(content.html, /pre-wrap.+Text/);
  assert.doesNotMatch(content.html, /Next/);
});

test('DocTruyenLN: Popular only, POST search is single-page, chapter pagination and ad removal', async () => {
  const path = '/truyen/book';
  const row =
    '<div itemtype="Book"><a href="/truyen/book"><h3>Book</h3></a></div>';
  const { plugin, requests } = await fixture(
    'vietnamese/DocTruyenLN',
    'doctruyenln',
    [popular],
    {
      '/truyen-moi-ds': row + row,
      '/api/book-search': (_, init) => {
        assert.equal(init.method, 'POST');
        assert.deepEqual(JSON.parse(init.body), { keyword: 'Book' });
        return JSON.stringify({
          data: [{ slug: 'book', name: 'Book', coverUrl: '/default.jpg' }],
        });
      },
      [path]:
        '<h1>Book</h1><a href="/tac-gia/author">Author</a><a itemprop="genre">Genre</a>',
      [path + '/danh-sach-chuong']: url => {
        const page = url.searchParams.get('page') || '1';
        return (
          '<a href="?page=2">2</a><a href="/truyen/book/chuong-1">Start</a><a href="/truyen/book/chuong-' +
          page +
          '">Chapter ' +
          page +
          '</a>'
        );
      },
      [path + '/chuong-2']:
        '<div id="chapter-content"><div class="ads">Ad</div><p>End</p></div>',
    },
  );
  await assert.rejects(
    plugin.homepageAction({ action: latest, page: 1 }),
    /does not declare/,
  );
  const page = await plugin.homepageAction({
    action: popular,
    page: 2,
    filters: { sort: 'truyen-moi-ds' },
  });
  assert.deepEqual(
    page.items.map(item => item.path),
    [path],
  );
  const found = await plugin.search({ query: 'Book', page: 1 });
  assert.equal(found.items[0].cover, 'https://static.quykiep.com/150.jpg');
  assert.equal(found.hasNextPage, false);
  assert.equal(
    (await plugin.search({ query: 'Book', page: 2 })).items.length,
    0,
  );
  assert.equal(requests.length, 2);
  const book = await plugin.details({ path });
  assert.deepEqual(book.genres, ['Genre']);
  assert.equal(book.totalPages, 2);
  const { chapters } = await plugin.getChapterPage({ path, page: 2 });
  assert.equal(
    (await plugin.chapter({ work: path, path: chapters[0].path })).html,
    '<p>End</p>',
  );
});

test('TruyenKira: single updated feed, filtered comics, volume labels, images, text and locked chapters', async () => {
  const path = '/comics/book';
  const comic = { id: 'book', title: 'Book' };
  const list = JSON.stringify({ comics: [comic], total_pages: 2 });
  const { plugin, requests } = await fixture(
    'vietnamese/TruyenKira',
    'truyenkira.vn',
    [popular],
    {
      '/new-comics': list,
      '/search': list,
      [path]: JSON.stringify({
        ...comic,
        type: 'manga',
        genres: [{ name: 'Action' }],
        chapters: [
          { id: 53, name: 'Chương 53' },
          { id: 51, name: 'Chapter 51' },
          { id: 1, name: 'Chapter 1', unlockAt: '2026-01-01T00:00:00Z' },
        ],
      }),
      [path + '/chapters/1']: JSON.stringify({
        images: [
          { page: 2, src: 'https://i.test/2' },
          { page: 1, src: 'https://i.test/1?a=1&b=2' },
        ],
      }),
      [path + '/chapters/51']: JSON.stringify({ textContent: 'A & B\n<tag>' }),
      [path + '/chapters/53']: new globalThis.Response(null, { status: 402 }),
    },
  );
  const top = await plugin.homepageAction({
    action: popular,
    page: 1,
    filters: { genres: ['Action', 'Romance'] },
  });
  assert.equal(top.items[0].path, path);
  assert.equal(top.hasNextPage, true);
  assert.equal(requests[0].origin, 'https://api.truyenkira.net');
  assert.equal(requests[0].searchParams.get('genres'), 'Action,Romance');
  assert.equal(requests[0].searchParams.get('sort'), 'updated');
  await assert.rejects(
    plugin.homepageAction({ action: latest, page: 1 }),
    /does not declare/,
  );
  const last = await plugin.homepageAction({
    action: popular,
    page: 2,
    filters: { sort: 'views' },
  });
  assert.equal(last.hasNextPage, false);
  assert.equal(requests[1].searchParams.get('sort'), 'views');
  await plugin.search({ query: 'A & B', page: 1 });
  assert.equal(requests.at(-1).searchParams.get('q'), 'A & B');
  const book = await plugin.details({ path });
  assert.equal(book.layout, 'volume');
  assert.deepEqual(book.genres, ['Manga', 'Action']);
  assert.deepEqual(
    book.chapters.map(ch => ch.number),
    [1, 51, 53],
  );
  assert.equal(book.chapters[1].page, 'Chương 51 - 100');
  assert.equal(book.chapters[0].releasedAt, '2026-01-01T00:00:00.000Z');
  const read = index =>
    plugin.chapter({ work: path, path: book.chapters[index].path });
  const images = await read(0);
  assert.equal(images.contentType, 'image');
  assert.match(images.html, /a=1&amp;b=2/);
  assert.ok(images.html.indexOf('Page 1') < images.html.indexOf('Page 2'));
  const text = await read(1);
  assert.equal(text.contentType, 'novel');
  assert.match(text.html, /A &amp; B/);
  assert.doesNotMatch(text.html, /<tag>/);
  const checkpoint = await read(2);
  assert.equal(checkpoint.state, 'checkpoint');
  assert.equal(checkpoint.noCache, true);
  assert.equal(checkpoint.noPrefetch, true);
  assert.match(checkpoint.message, /login/);
});
