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
  const novelPath = '/comics/novel-book';
  const comic = { id: 'book', title: 'Book' };
  const novelComic = { id: 'novel-book', title: 'Novel Book', type: 'novel' };
  const mangaComic = { id: 'manga-book', title: 'Manga Book', type: 'manga' };
  const list = JSON.stringify({
    comics: [comic, novelComic, mangaComic],
    total_pages: 2,
  });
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
      [novelPath]: JSON.stringify({
        ...novelComic,
        genres: [{ name: 'Fantasy' }],
        chapters: [
          { id: 1, name: 'Chương 1' },
          { id: 2, name: 'Chương 2' },
          { id: 3, name: 'Chương 3' },
        ],
      }),
      [novelPath + '/chapters/1']: JSON.stringify({
        type: 'novel',
        textContent: 'Prose line',
        images: [{ page: 1, src: 'https://i.test/illus.jpg' }],
      }),
      [novelPath + '/chapters/2']: JSON.stringify({
        type: 'novel',
        images: [{ page: 1, src: 'https://i.test/cover-art.jpg' }],
      }),
      [novelPath + '/chapters/3']: new globalThis.Response(null, {
        status: 402,
      }),
    },
  );
  assert.equal(plugin.metadata.version, '1.1.1');
  assert.equal(plugin.metadata.defaultContentType, 'mixed');
  const top = await plugin.homepageAction({
    action: popular,
    page: 1,
    filters: { genres: ['Action', 'Romance'] },
  });
  assert.equal(top.items[0].path, path);
  assert.equal(top.items[0].contentType, undefined);
  assert.equal(top.items[1].contentType, 'novel');
  assert.equal(top.items[2].contentType, 'image');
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
  assert.equal(book.contentType, 'image');
  assert.equal(book.layout, 'volume');
  assert.deepEqual(book.genres, ['Manga', 'Action']);
  assert.deepEqual(
    book.chapters.map(ch => ch.number),
    [1, 51, 53],
  );
  assert.ok(book.chapters.every(ch => ch.contentType === 'image'));
  assert.equal(book.chapters[1].page, 'Chương 51 - 100');
  assert.equal(book.chapters[0].releasedAt, '2026-01-01T00:00:00.000Z');
  const read = index =>
    plugin.chapter({ work: path, path: book.chapters[index].path });
  const images = await read(0);
  assert.equal(images.contentType, 'image');
  assert.match(images.html, /a=1&amp;b=2/);
  assert.ok(images.html.indexOf('Page 1') < images.html.indexOf('Page 2'));
  const text = await read(1);
  assert.equal(text.contentType, 'image');
  assert.match(text.html, /A &amp; B/);
  assert.doesNotMatch(text.html, /<tag>/);
  const checkpoint = await read(2);
  assert.equal(checkpoint.state, 'checkpoint');
  assert.equal(checkpoint.contentType, 'image');
  assert.equal(checkpoint.noCache, true);
  assert.equal(checkpoint.noPrefetch, true);
  assert.match(checkpoint.message, /login/);

  const novel = await plugin.details({ path: novelPath });
  assert.equal(novel.contentType, 'novel');
  assert.ok(novel.chapters.every(ch => ch.contentType === 'novel'));
  const illustrated = await plugin.chapter({
    work: novelPath,
    path: novel.chapters[0].path,
  });
  assert.equal(illustrated.contentType, 'novel');
  assert.match(illustrated.html, /<p>Prose line<\/p>/);
  assert.match(illustrated.html, /illus\.jpg/);
  const novelArt = await plugin.chapter({
    work: novelPath,
    path: novel.chapters[1].path,
  });
  assert.equal(novelArt.contentType, 'novel');
  assert.match(novelArt.html, /cover-art\.jpg/);
  const novelCheckpoint = await plugin.chapter({
    work: novelPath,
    path: novel.chapters[2].path,
  });
  assert.equal(novelCheckpoint.state, 'checkpoint');
  assert.equal(novelCheckpoint.contentType, 'novel');
  assert.equal(novelCheckpoint.noCache, true);
  assert.equal(novelCheckpoint.noPrefetch, true);
});

test('YuriNeko: contentType tagging, 0-10 rating scaling, and novel/image chapter branches', async () => {
  const novelId = '11111111-1111-1111-1111-111111111111';
  const mangaId = '22222222-2222-2222-2222-222222222222';
  const { plugin } = await fixture(
    'vietnamese/YuriNeko',
    'yurineko.vn',
    [popular, latest],
    {
      '/api/v1/mangas': JSON.stringify({
        data: [
          { id: novelId, title: 'Story', slug: 'story', type: 'NOVEL' },
          { id: mangaId, title: 'Comic', slug: 'comic', type: 'MANGA' },
        ],
        lastPage: 1,
      }),
      '/novel/story': `<img src="https://cdn.yurinekoz.com/covers/${novelId}/cover.jpg">`,
      '/manga/comic': `<img src="https://cdn.yurinekoz.com/covers/${mangaId}/cover.jpg">`,
      [`/api/v1/mangas/${novelId}`]: JSON.stringify({
        id: novelId,
        title: 'Story',
        slug: 'story',
        type: 'NOVEL',
        averageRating: 8.6,
        status: 'ONGOING',
      }),
      [`/api/v1/mangas/${mangaId}`]: JSON.stringify({
        id: mangaId,
        title: 'Comic',
        slug: 'comic',
        type: 'MANGA',
        averageRating: 11,
        status: 'COMPLETED',
      }),
      [`/api/v1/chapters/${novelId}`]: JSON.stringify({
        data: [
          { id: 'c1', slug: 'ch-1', title: 'One', order: 1 },
          { id: 'c2', slug: 'ch-2', title: 'Empty', order: 2 },
          { id: 'c3', slug: 'ch-3', title: 'Missing Type', order: 3 },
        ],
        lastPage: 1,
      }),
      [`/api/v1/chapters/${mangaId}`]: JSON.stringify({
        data: [
          { id: 'm1', slug: 'ch-1', title: 'Pages', order: 1 },
          { id: 'm2', slug: 'ch-2', title: 'No Pages', order: 2 },
        ],
        lastPage: 1,
      }),
      [`/api/v1/volumes/manga/${novelId}`]: JSON.stringify([]),
      [`/api/v1/volumes/manga/${mangaId}`]: JSON.stringify([]),
      '/api/v1/chapters/detail/c1': JSON.stringify({
        id: 'c1',
        slug: 'ch-1',
        contentType: 'TEXT',
        content: '<p>Hello</p><img src="http://cdn.test/a.jpg">',
      }),
      '/api/v1/chapters/detail/c2': JSON.stringify({
        id: 'c2',
        slug: 'ch-2',
        contentType: 'TEXT',
        content: '   ',
      }),
      '/api/v1/chapters/detail/c3': JSON.stringify({
        id: 'c3',
        slug: 'ch-3',
        content: null,
      }),
      '/api/v1/chapters/detail/m1': JSON.stringify({
        id: 'm1',
        slug: 'ch-1',
        contentType: 'IMAGES',
      }),
      '/api/v1/chapters/detail/m2': JSON.stringify({
        id: 'm2',
        slug: 'ch-2',
        contentType: 'IMAGES',
      }),
      '/manga/comic/ch-1': '{"url":"/api/img?d=abc&s=def"}',
      '/manga/comic/ch-2': '<div>no images</div>',
    },
  );
  assert.equal(plugin.metadata.version, '1.1.1');
  assert.equal(plugin.metadata.defaultContentType, 'mixed');

  const feed = await plugin.homepageAction({ action: popular, page: 1 });
  assert.equal(feed.items[0].path, '/novel/story');
  assert.equal(feed.items[0].contentType, 'novel');
  assert.equal(feed.items[1].path, '/manga/comic');
  assert.equal(feed.items[1].contentType, 'image');

  const novel = await plugin.details({ path: '/novel/story' });
  assert.equal(novel.contentType, 'novel');
  assert.equal(novel.ratingOutOfFive, 4.3);
  assert.ok(novel.chapters.every(ch => ch.contentType === 'novel'));

  const manga = await plugin.details({ path: '/manga/comic' });
  assert.equal(manga.contentType, 'image');
  assert.equal(manga.ratingOutOfFive, undefined);
  assert.ok(manga.chapters.every(ch => ch.contentType === 'image'));

  const novelReady = await plugin.chapter({
    work: '/novel/story',
    path: novel.chapters[0].path,
  });
  assert.equal(novelReady.state, 'ready');
  assert.equal(novelReady.contentType, 'novel');
  assert.match(novelReady.html, /https:\/\/cdn\.test\/a\.jpg/);

  const novelEmpty = await plugin.chapter({
    work: '/novel/story',
    path: novel.chapters[1].path,
  });
  assert.equal(novelEmpty.state, 'checkpoint');
  assert.equal(novelEmpty.contentType, 'novel');
  assert.equal(novelEmpty.noCache, true);
  assert.equal(novelEmpty.noPrefetch, true);

  const novelFallback = await plugin.chapter({
    work: '/novel/story',
    path: novel.chapters[2].path,
  });
  assert.equal(novelFallback.state, 'checkpoint');
  assert.equal(novelFallback.contentType, 'novel');

  const mangaReady = await plugin.chapter({
    work: '/manga/comic',
    path: manga.chapters[0].path,
  });
  assert.equal(mangaReady.state, 'ready');
  assert.equal(mangaReady.contentType, 'image');
  assert.match(
    mangaReady.html,
    /data-yurineko-src="\/api\/img\?d=abc&amp;s=def"/,
  );

  const mangaEmpty = await plugin.chapter({
    work: '/manga/comic',
    path: manga.chapters[1].path,
  });
  assert.equal(mangaEmpty.state, 'checkpoint');
  assert.equal(mangaEmpty.contentType, 'image');
  assert.equal(mangaEmpty.noCache, true);
  assert.equal(mangaEmpty.noPrefetch, true);
});
