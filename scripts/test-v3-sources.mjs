import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture, popular, latest } from './v3-source-fixture.mjs';

test('TruyenFull: no duplicate Latest, filtered catalog, direct chapter pagination', async () => {
  const path = '/book/';
  const row =
    '<div class="list-truyen"><div class="row"><h3 class="truyen-title"><a href="/book/">Book</a></h3></div></div>';
  const ul = n =>
    '<ul class="list-chapter"><li><a href="/book/chuong-' +
    n +
    '/">Chapter ' +
    n +
    '</a></li></ul>';
  const { plugin, requests } = await fixture(
    'vietnamese/TruyenFull',
    'truyenfull',
    [popular],
    {
      '/danh-sach/truyen-full/hoan/trang-1':
        row + '<div class="pagination"><a href="/trang-2/">Next</a></div>',
      '/tim-kiem': row,
      [path]:
        '<div class="book"><img alt="Book"></div><ul class="pagination pagination-sm"><li><a href="/book/trang-2/">2</a></li></ul>' +
        ul(1),
      '/book/trang-2/': ul(2),
      '/book/chuong-2/':
        '<div class="chapter-title">Title</div><div id="chapter-c">Text</div>',
    },
  );
  await assert.rejects(
    plugin.homepageAction({ action: latest, page: 1 }),
    /does not declare/,
  );
  assert.equal(requests.length, 0);
  const page = await plugin.homepageAction({
    action: popular,
    page: 1,
    filters: { sort: 'truyen-full', status: ['hoan'] },
  });
  assert.equal(page.items[0].path, path);
  assert.equal(page.hasNextPage, true);
  const search = await plugin.search({ query: 'a & b', page: 2 });
  assert.equal(search.items[0].title, 'Book');
  assert.equal(requests.at(-1).searchParams.get('tukhoa'), 'a & b');
  const details = await plugin.details({ path });
  assert.equal(details.totalPages, 2);
  assert.equal(details.layout, 'paged');
  const { chapters } = await plugin.getChapterPage({ path, page: 2 });
  assert.equal(chapters[0].number, 2);
  assert.equal(
    (await plugin.chapter({ work: path, path: chapters[0].path })).html,
    'TitleText',
  );
});

test('TruyenFullMoi: separate Latest, same-origin filtering, clean chapter HTML', async () => {
  const path = '/novel.12/';
  const row =
    '<div class="col-list-info"><div class="truyen-title"><a href="/novel.12/">Book</a><a href="https://other.test/no.8/">Ad</a></div></div>';
  const { plugin } = await fixture(
    'vietnamese/TruyenFullMoi',
    'truyenfullmoi.net',
    [popular, latest],
    {
      '/truyen-hot/': row,
      '/truyen-moi-cap-nhat/': row,
      '/truyen-tien-hiep/trang-2/': row,
      [path]:
        '<h1>Book</h1><ul class="list-chapter"><li><a href="/novel.12/one.html">One</a></li></ul>',
      '/novel.12/one.html':
        '<div id="chapter-c"><script>ignored</script><p>Story</p></div>',
    },
  );
  for (const action of [popular, latest]) {
    const { items } = await plugin.homepageAction({ action, page: 1 });
    assert.deepEqual(
      items.map(item => item.path),
      [path],
    );
  }
  await plugin.homepageAction({
    action: popular,
    page: 2,
    filters: { category: 'truyen-tien-hiep' },
  });
  const { chapters } = await plugin.details({ path });
  const content = await plugin.chapter({ work: path, path: chapters[0].path });
  assert.equal(content.html, '<p>Story</p>');
});

test('Hako: genre exclusions, separate Latest, volume and flat modes, domain pinned until reload', async () => {
  const path = '/truyen/42';
  const chapter = '/truyen/42/1';
  const row =
    '<div class="thumb-item-flow"><div class="series-title"><a title="Book" href="https://ln.hako.vn/truyen/42">Book</a></div></div>';
  const { plugin, requests, load } = await fixture(
    'vietnamese/LNHako',
    'ln.hako.vn',
    [
      popular,
      latest,
      { type: 'custom' },
      { type: 'custom' },
      { type: 'custom' },
    ],
    {
      '/tim-kiem-nang-cao': row,
      '/tim-kiem': row,
      [path]:
        '<div class="series-name">Book</div><div class="volume-list"><div class="sect-title">Volume 1</div><ul class="list-chapters"><li><div class="chapter-name"><a href="/truyen/42/1">Chapter 1</a></div><span class="chapter-time">15/10/2026</span></li></ul></div>',
      [chapter]:
        '<div id="chapter-content"><p>Text</p><p class="none">Hidden</p></div><div id="chapter-comments">Comment</div>',
    },
  );
  const { definitions, values } = await plugin.filters();
  const groups = definitions.filter(field => field.key === 'genres');
  assert.equal(groups.length, 1);
  const [genres] = groups;
  assert.equal(genres.type, 'xcheckbox');
  assert.equal(genres.label, 'Thể loại');
  assert.deepEqual(values.genres, { include: [], exclude: [] });
  assert.deepEqual(
    genres.options.filter(option => ['1', '2'].includes(option.value)),
    [
      { value: '1', label: 'Action' },
      { value: '2', label: 'Adventure' },
    ],
  );
  const selected = { genres: { include: ['1', '3'], exclude: ['2', '4'] } };
  const { items } = await plugin.search({
    query: 'Book',
    page: 1,
    filters: selected,
  });
  assert.equal(items[0].path, path);
  assert.equal(requests[0].searchParams.get('selectgenres'), '1,3');
  assert.equal(requests[0].searchParams.get('rejectgenres'), '2,4');
  assert.equal(requests[0].searchParams.get('title'), 'Book');
  await plugin.search({ query: '', page: 1, filters: selected });
  assert.equal(requests[1].pathname, '/tim-kiem-nang-cao');
  assert.equal(requests[1].searchParams.has('title'), false);
  assert.equal(requests[1].searchParams.get('rejectgenres'), '2,4');
  await plugin.homepageAction({ action: popular, page: 1 });
  assert.equal(requests[2].searchParams.get('sapxep'), 'top');
  await plugin.homepageAction({ action: latest, page: 2 });
  assert.equal(requests[3].searchParams.get('sapxep'), 'capnhat');
  const volume = await plugin.details({ path });
  assert.equal(volume.layout, 'volume');
  assert.equal(volume.chapters[0].page, 'Volume 1');
  await plugin.settingSet({ storageKey: 'showAllChapters', value: true });
  const flat = await plugin.details({ path });
  assert.equal(flat.layout, 'flat');
  assert.equal(flat.chapters[0].title, '[Volume 1]: Chapter 1');
  const read = () => plugin.chapter({ work: path, path: chapter });
  assert.doesNotMatch((await read()).html, /Hidden|Comment/);
  await plugin.settingSet({ storageKey: 'showChapterComments', value: true });
  assert.match((await read()).html, /Comment/);
  await plugin.settingSet({ storageKey: 'domain', value: 'https://docln.sbs' });
  await plugin.search({ query: 'book', page: 1 });
  assert.equal(requests.at(-1).origin, 'https://ln.hako.vn');
  assert.equal(requests.at(-1).pathname, '/tim-kiem');
  assert.equal(requests.at(-1).searchParams.get('keywords'), 'book');
  const next = await load();
  await next.search({ query: 'book', page: 1 });
  assert.equal(requests.at(-1).origin, 'https://docln.sbs');
});

test('M3UPlayer: external playlist, retained channel path and direct video without caching', async () => {
  const { plugin, requests } = await fixture(
    'multi/M3UPlayer',
    'yuneko.m3uplayer',
    [popular],
    {
      '/playlist.m3u':
        '#EXTM3U\n#EXTINF:-1,Channel 1\nhttps://media.test/live.m3u8?a=1&b=2\n#EXTINF:-1,Channel 2\nhttps://media.test/2.m3u8',
    },
  );
  const browse = page => plugin.homepageAction({ action: popular, page });
  await assert.rejects(browse(1), /playlist URL/);
  await plugin.settingSet({
    storageKey: 'm3uUrl',
    value: 'https://playlist.test/playlist.m3u',
  });
  const page = await browse(1);
  assert.equal(page.items.length, 2);
  assert.equal(page.hasNextPage, false);
  assert.equal((await browse(2)).items.length, 0);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].origin, 'https://playlist.test');
  const search = await plugin.search({ query: 'channel 1', page: 1 });
  assert.equal(search.items.length, 1);
  const { path } = search.items[0];
  assert.match(path, /^\/m3u\?/);
  const { chapters } = await plugin.details({ path });
  const video = await plugin.chapter({ work: path, path: chapters[0].path });
  assert.equal(video.contentType, 'video');
  assert.equal(video.noCache, true);
  assert.equal(video.noPrefetch, true);
  assert.match(video.html, /live\.m3u8\?a=1&amp;b=2/);
});

test('AkayTruyen: existing absolute paths and direct pages ordered oldest first', async () => {
  const path = 'https://akaytruyen.com/book';
  const { plugin, requests } = await fixture(
    'vietnamese/AkayTruyen',
    'akaytruyen.com',
    [popular],
    {
      '/': '<div class="story-item"><a href="https://akaytruyen.com/book"><h3>Book</h3></a></div>',
      '/tim-kiem':
        '<div class="story-item-list"><a class="story-name" href="https://akaytruyen.com/book">Book</a></div>',
      '/book': url => {
        assert.equal(url.searchParams.get('old_first'), '1');
        const page = url.searchParams.get('page') || '1';
        return (
          '<h3 class="story-name">Book</h3><a class="pagination-btn story-ajax-paginate">2</a><div class="chapter-card-mobile" data-chapter="' +
          page +
          '"><a href="/book/' +
          page +
          '"><span class="chapter-title">Part ' +
          page +
          '</span></a></div>'
        );
      },
      '/book/2': '<article id="chapter-content">Story</article>',
    },
  );
  const first = await plugin.homepageAction({ action: popular, page: 1 });
  assert.equal(first.items[0].path, path);
  assert.equal(first.hasNextPage, false);
  assert.equal(
    (await plugin.search({ query: 'a & b', page: 1 })).items[0].path,
    path,
  );
  assert.equal(requests.at(-1).searchParams.get('key_word'), 'a & b');
  assert.equal((await plugin.resolveUrl({ path, kind: 'work' })).url, path);
  const details = await plugin.details({ path });
  assert.equal(details.totalPages, 2);
  assert.equal(details.chapters[0].number, 1);
  const { chapters } = await plugin.getChapterPage({ path, page: 2 });
  assert.equal(chapters[0].number, 2);
  assert.equal(
    (await plugin.chapter({ path: chapters[0].path, work: path })).html,
    'Story',
  );
});

test('TruyenC: categories and accent-insensitive search deduplicate standalone stories', async () => {
  const path = '/truyen/do';
  const list =
    '<a href="/truyen/do"><img class="story-image" alt="Đỏ" src="/cover.jpg"></a>';
  const { plugin, requests } = await fixture(
    'vietnamese/TruyenC',
    'truyenc.com',
    [popular],
    {
      '/tim-truyen-ma': list,
      '/truyen-kiem-hiep': list,
      '/tim-truyen-cuoi': list,
      [path]:
        '<div class="page-title"><h1>Đỏ</h1></div><div class="story-content">Text<script>x</script></div>',
    },
  );
  const page = await plugin.homepageAction({
    action: popular,
    page: 1,
    filters: { category: '/tim-truyen-cuoi' },
  });
  assert.equal(page.items[0].path, path);
  assert.equal(requests[0].pathname, '/tim-truyen-cuoi');
  assert.equal((await plugin.search({ query: 'DO', page: 1 })).items.length, 1);
  const details = await plugin.details({ path });
  assert.equal(details.chapters[0].path, path);
  assert.equal((await plugin.chapter({ path, work: path })).html, 'Text');
});

test('Truyen4U: Latest plus genre, complete chapter list instead of preview, image content', async () => {
  const path = '/book-1/';
  const row =
    '<div class="storylist"><div class="story"><h2><a href="/book-1/">Book</a></h2></div></div><a href="?page=3">Next</a>';
  const { plugin, requests } = await fixture(
    'vietnamese/Truyen4U',
    'truyen4u.com',
    [popular, latest],
    {
      '/the-loai/ngon-tinh/': row,
      '/the-loai/phieu-luu/': row,
      '/tim-kiem/Book': row,
      [path]:
        '<h1 class="title">Book</h1><ul class="chapters"><li><a href="/book-1/preview">Preview</a></li></ul><ul class="chapters"><li><a href="/book-1/1">One</a></li></ul>',
      '/book-1/1':
        '<div class="chapter-body"><img src="https://media.test/1.png"><div class="chapter-end">Next</div></div>',
    },
  );
  await plugin.homepageAction({ action: popular, page: 1 });
  assert.equal(requests[0].search, '');
  const page = await plugin.homepageAction({
    action: latest,
    page: 2,
    filters: { genre: 'phieu-luu' },
  });
  assert.equal(requests[1].searchParams.get('filter'), 'new');
  assert.equal(requests[1].searchParams.get('page'), '2');
  assert.equal(page.hasNextPage, true);
  assert.equal(
    (await plugin.search({ query: 'Book', page: 3 })).hasNextPage,
    false,
  );
  const { chapters } = await plugin.details({ path });
  assert.deepEqual(
    chapters.map(ch => ch.path),
    ['/book-1/1'],
  );
  const content = await plugin.chapter({ path: chapters[0].path, work: path });
  assert.match(content.html, /1\.png/);
  assert.doesNotMatch(content.html, /Next/);
});

test('LMVN: subdirectory preserved, category ordering, chapter links bound to the work', async () => {
  const path = '/index.php?func=viewpost&id=a1';
  const { plugin, requests } = await fixture(
    'vietnamese/LMVN',
    'lmvn.com',
    [popular, latest],
    {
      '/truyen/index.php': url => {
        if (url.searchParams.get('func') === 'main')
          return '<table><tr><td class="ucell"><a href="index.php?func=viewpost&id=a1">Đồi</a></td></tr></table>';
        if (url.searchParams.has('ssid'))
          return '<div id="id8r63"><font>Text<img src="img/1.png"></font></div>';
        return '<title>Đồi - Test Author - Truyen.com</title><div id="id8r63"></div><div class="id8673"><a href="index.php?func=viewpost&id=a1&ssid=1">One</a><a href="index.php?func=viewpost&id=b2&ssid=2">Other work</a></div>';
      },
    },
  );
  const page = await plugin.homepageAction({ action: popular, page: 1 });
  assert.equal(page.items[0].path, path);
  assert.equal(requests[0].searchParams.get('sortby'), 'views');
  await plugin.homepageAction({
    action: latest,
    page: 1,
    filters: { category: '4' },
  });
  assert.equal(requests[1].searchParams.get('sortby'), 'postdate');
  assert.equal(requests[1].searchParams.get('cat'), '4');
  assert.equal(
    (await plugin.search({ query: 'doi', page: 1 })).items.length,
    1,
  );
  assert.equal(
    (await plugin.resolveUrl({ kind: 'work', path })).url,
    'https://lmvn.com/truyen' + path,
  );
  const details = await plugin.details({ path });
  assert.deepEqual(details.authors, ['Test Author']);
  assert.deepEqual(
    details.chapters.map(ch => ch.path),
    [path + '&ssid=1'],
  );
  assert.match(
    (await plugin.chapter({ path: details.chapters[0].path, work: path })).html,
    /https:\/\/lmvn.com\/truyen\/img\/1.png/,
  );
});

test('BaoMoi: one feed, section deduplication, article keeps text-image-video order', async () => {
  const path = '/news.epi';
  const article = {
    title: 'News & more',
    url: path,
    publisher: { name: 'Reporter' },
    tags: [{ name: 'Travel' }],
    publishedDate: 1735689600,
    bodys: [
      { type: 'text', content: 'First' },
      {
        type: 'image',
        content: 'https://media.test/photo.jpg',
        width: 100,
        height: 100,
        lazyLoad: true,
      },
      {
        type: 'video',
        content: 'https://media.test/clip.mp4',
        poster: 'https://media.test/thumb.jpg',
      },
      { type: 'text', content: 'Last' },
    ],
  };
  const payload = content =>
    '<script id="__NEXT_DATA__" type="application/json">' +
    JSON.stringify({ props: { pageProps: { resp: { data: { content } } } } }) +
    '</script>';
  const { plugin, requests } = await fixture(
    'vietnamese/BaoMoi',
    'baomoi.com',
    [popular],
    {
      '/tin-moi/trang1.epi': payload({
        sections: [{ items: [article] }, { items: [article] }],
      }),
      '/the-gioi/trang2.epi': payload({ items: [article] }),
      '/the-gioi/trang3.epi': payload({ items: [] }),
      '/tim-kiem/A%20B/trang1.epi': payload({ items: [article] }),
      [path]: payload(article),
    },
  );
  assert.equal(plugin.metadata.defaultContentType, 'mixed');
  const first = await plugin.homepageAction({ action: popular, page: 1 });
  assert.deepEqual(
    first.items.map(item => item.path),
    [path],
  );
  const filters = { page: 'the-gioi.epi' };
  const second = await plugin.homepageAction({
    action: popular,
    filters,
    page: 2,
  });
  assert.equal(second.items[0].path, path);
  assert.equal(
    (await plugin.homepageAction({ action: popular, filters, page: 3 }))
      .hasNextPage,
    false,
  );
  assert.equal(
    (await plugin.search({ query: 'A B', page: 1 })).items[0].path,
    path,
  );
  const book = await plugin.details({ path });
  assert.deepEqual(book.authors, ['Reporter']);
  assert.deepEqual(book.genres, ['Travel']);
  assert.equal(book.chapters[0].path, path + '#read');
  assert.equal(book.chapters[0].releasedAt, '2025-01-01T00:00:00.000Z');
  const chapter = await plugin.chapter({
    path: book.chapters[0].path,
    work: path,
  });
  assert.equal(requests.at(-1).hash, '');
  assert.equal(chapter.contentType, 'mixed');
  assert.match(
    chapter.html,
    /First.*<img .*loading="lazy".*<video .*clip\.mp4.*Last/s,
  );
});
