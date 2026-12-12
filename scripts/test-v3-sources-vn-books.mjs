import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import test from 'node:test';
import { URLSearchParams } from 'node:url';

import { fixture, latest, popular } from './v3-source-fixture.mjs';

test('Khotruyenchu: one ranking, normalized search, first and arbitrary chapter pages, checkpoint', async () => {
  const path = '/truyen/book/';
  const card =
    '<a class="ktc-rank-name" href="https://khotruyenchu.fun/truyen/book/">Story</a>';
  const { plugin, requests } = await fixture(
    'vietnamese/Khotruyenchu',
    'khotruyenchu',
    [popular],
    {
      '/': url =>
        url.search
          ? card + card
          : '<li><img data-src="/cover.jpg">' + card + '</li>',
      [path]:
        '<h1>Story - Site</h1><script type="application/ld+json">{"author":"Author","genre":"A, B"}</script><a class="page-numbers">3</a><a href="/chuong-1-one/">One</a>',
      [path + 'page/3/']: '<a href="/chuong-3-end/">Three</a>',
      '/chuong-1-one/': '<title>Verification</title>',
      '/chuong-3-end/':
        '<h1>Three</h1><div class="entry-content"><p>Text</p></div>',
    },
  );
  assert.equal(plugin.metadata.version, '1.1.0');
  const page = await plugin.homepageAction({ action: popular, page: 1 });
  assert.equal(page.items[0].cover, 'https://khotruyenchu.fun/cover.jpg');
  assert.equal(page.hasNextPage, false);
  assert.equal(
    (await plugin.homepageAction({ action: popular, page: 2 })).items.length,
    0,
  );
  assert.equal((await plugin.search({ query: '  ', page: 1 })).items.length, 0);
  assert.equal(requests.length, 1);
  const { items } = await plugin.search({ query: ' a & b ', page: 1 });
  assert.equal(requests.at(-1).searchParams.get('s'), 'a & b');
  assert.deepEqual(
    items.map(item => item.path),
    [path],
  );
  const details = await plugin.details({ path });
  assert.equal(details.layout, 'paged');
  assert.equal(details.totalPages, 3);
  assert.equal(details.chapters[0].number, 1);
  assert.deepEqual(details.authors, ['Author']);
  assert.deepEqual(details.genres, ['A', 'B']);
  const checkpoint = await plugin.chapter({
    work: path,
    path: details.chapters[0].path,
  });
  assert.equal(checkpoint.state, 'checkpoint');
  assert.equal(checkpoint.noCache, true);
  assert.equal(checkpoint.noPrefetch, true);
  const { chapters } = await plugin.getChapterPage({ path, page: 3 });
  assert.equal(chapters[0].number, 3);
  assert.equal(
    (await plugin.chapter({ work: path, path: chapters[0].path })).html,
    '<h1>Three</h1>\n<p>Text</p>',
  );
});

test('Twkan: independent popular pages, single latest feed, search, date, status, clean HTML and checkpoint', async () => {
  const path = '/book/42.html';
  const link = '<a href="' + path + '">Book</a>';
  const { plugin, requests } = await fixture(
    'vietnamese/Twkan',
    'twkan.com',
    [popular, latest],
    {
      '/novels/newhot_0_0_2.html':
        '<ul id="article_list_content"><li><div class="newnav"><h3>' +
        link +
        '</h3></div><div class="imgbox"><img src="/cover.png"></div></li></ul><a href="/novels/newhot_0_0_3.html">3</a>',
      '/last': '<ul class="recentupdate2"><li>' + link + '</li></ul>',
      '/search': link + link + '<a href="/book/abc.html">Ad</a>',
      [path]:
        '<meta property="og:title" content="Book"><meta property="og:novel:status" content="已完結"><ul class="qustime"><li><a href="/txt/42/11"><span>One</span><small>2025-02-01</small></a></li><li><a href="/txt/42/12"><span>Two</span><small>unknown</small></a></li></ul>',
      '/txt/42/11':
        '<h1>One</h1><div id="txtcontent0"><script>Bad</script><div class="txtad">Ad</div><p>Text</p></div>',
      '/txt/42/12': () => new globalThis.Response('Forbidden', { status: 403 }),
    },
  );
  assert.equal(plugin.metadata.version, '1.1.0');
  const page = await plugin.homepageAction({ action: popular, page: 2 });
  assert.equal(page.items[0].cover, 'https://twkan.com/cover.png');
  assert.equal(page.hasNextPage, true);
  const fresh = await plugin.homepageAction({ action: latest, page: 1 });
  assert.equal(fresh.items[0].path, path);
  assert.equal(fresh.hasNextPage, false);
  assert.equal(
    (await plugin.homepageAction({ action: latest, page: 2 })).items.length,
    0,
  );
  assert.equal(
    (await plugin.search({ query: 'test', page: 2 })).items.length,
    0,
  );
  assert.equal(requests.length, 2);
  assert.equal(
    (await plugin.search({ query: ' test ', page: 1 })).items.length,
    1,
  );
  assert.equal(requests.at(-1).searchParams.get('searchkey'), 'test');
  const details = await plugin.details({ path });
  assert.equal(details.status, 'Completed');
  assert.equal(details.layout, 'flat');
  assert.equal(details.chapters[0].releasedAt, '2025-02-01T00:00:00.000Z');
  assert.equal(details.chapters[1].releasedAt, undefined);
  assert.equal(
    (await plugin.chapter({ work: path, path: details.chapters[0].path })).html,
    '<h1>One</h1>\n<p>Text</p>',
  );
  const checkpoint = await plugin.chapter({
    work: path,
    path: details.chapters[1].path,
  });
  assert.equal(checkpoint.state, 'checkpoint');
  assert.equal(checkpoint.noCache, true);
  assert.equal(checkpoint.noPrefetch, true);
});

test('Luvevaland: novel-only search, designer, calendar date, locked and waiting chapter identities', async () => {
  const path = '/novel/book';
  const row = (name, icon) =>
    '<tr class="sort-item"><td class="list-chapter__name"><a href="/chapter/1">' +
    name +
    '</a></td><td class="list-chapter__cost"><img alt="' +
    icon +
    '"></td><td class="list-chapter__date">1/2/2026</td></tr>';
  const { plugin, requests } = await fixture(
    'vietnamese/Luvevaland',
    'luvevaland.co',
    [popular],
    {
      '/danh-sach-chuong-moi-cap-nhat/novel':
        '<div class="comic-box-container"><div class="row"><div><div class="book__lg-title"><a>Book</a></div><div class="book__lg-image"><a href="' +
        path +
        '"></a></div></div></div></div><div class="pagination"><a href="?page=1">1</a></div>',
      '/tim-kiem':
        '<table class="book__list"><tbody><tr><td class="book__list-name"><a href="' +
        path +
        '">Book<span>Badge</span></a></td></tr></tbody></table>',
      [path]:
        '<h1 class="book__detail-name">Book</h1><div class="book__detail-text">Tác giả: A</div><div class="book__detail-text">Designer: B</div><div class="book__detail-text">Tag: X, Y</div><div class="book__detail-text">Tình trạng: Đang tiến hành</div><table><tbody class="chapter-list-inner">' +
        row('One', '') +
        row('Two', 'Chương hp-mp') +
        row('Three', 'Chương chờ') +
        '</tbody></table>',
      '/chapter/1': '<div id="chapter-content"><p>Text</p></div>',
    },
  );
  assert.equal(plugin.metadata.version, '1.1.0');
  const page = await plugin.homepageAction({ action: popular, page: 2 });
  assert.equal(page.items[0].path, path);
  assert.equal(requests[0].searchParams.get('page'), '2');
  assert.equal(page.hasNextPage, false);
  assert.equal(
    (await plugin.search({ query: 'x', page: 1 })).items[0].title,
    'Book',
  );
  assert.equal(requests.at(-1).searchParams.get('word_type'), '2');
  const details = await plugin.details({ path });
  assert.deepEqual(details.authors, ['A']);
  assert.deepEqual(details.artists, ['B']);
  assert.deepEqual(details.genres, ['X', 'Y']);
  assert.equal(details.status, 'Ongoing');
  assert.equal(details.chapters[0].releasedAt, '2026-02-01T00:00:00.000Z');
  assert.deepEqual(
    details.chapters.map(item => item.path),
    ['/chapter/1', '/login-lock#1&' + path, '/time-lock#2&' + path],
  );
  const read = index =>
    plugin.chapter({ work: path, path: details.chapters[index].path });
  assert.equal((await read(0)).html, '<p>Text</p>');
  const count = requests.length;
  await assert.rejects(read(1), /locked/);
  await assert.rejects(read(2), /not yet available/);
  assert.equal(requests.length, count);
});

test('SotTruyen: filter, sort, page totals, opaque slugs, encoded text, auth-required error', async () => {
  const path = '/truyen/book';
  const story = {
    title: 'Book',
    slug: 'book',
    description: '<b>About</b>',
    genres: [{ name: 'A' }],
    rating_avg: '4.2',
    status: 'ongoing',
  };
  const { plugin, requests } = await fixture(
    'vietnamese/SotTruyen',
    'sottruyen.com',
    [popular, latest],
    {
      '/api/v1/stories': JSON.stringify({
        data: [story, { title: 'Bad', slug: 'bad/slug' }],
        last_page: 2,
      }),
      '/api/v1/stories/book': JSON.stringify({ data: story }),
      '/api/v1/stories/book/chapters': url => {
        const number = Number(url.searchParams.get('page'));
        assert.equal(url.searchParams.get('per_page'), '50');
        return JSON.stringify({
          last_page: 3,
          data: [
            {
              title: 'Chapter',
              slug: 'slug-' + number,
              chapter_number: number,
              created_at: '2026-04-05T13:00:00+07:00',
            },
          ],
        });
      },
      '/api/v1/chapters/slug-1': JSON.stringify({ data: { is_premium: true } }),
      '/api/v1/chapters/slug-3': JSON.stringify({
        data: { content: Buffer.from('A <b> & B').toString('base64') },
      }),
    },
  );
  assert.equal(plugin.metadata.version, '1.2.0');
  assert.deepEqual(
    (await plugin.filters()).definitions.map(x => x.key),
    ['genre', 'status'],
  );
  const page = await plugin.homepageAction({
    action: popular,
    page: 1,
    filters: { genre: 'tien-hiep', status: 'ongoing' },
  });
  assert.equal(page.items.length, 1);
  assert.equal(page.items[0].path, path);
  assert.equal(page.hasNextPage, true);
  assert.equal(requests[0].searchParams.get('genre'), 'tien-hiep');
  assert.equal(requests[0].searchParams.get('status'), 'ongoing');
  assert.equal(requests[0].searchParams.get('sort'), 'popular');
  assert.equal(
    (await plugin.homepageAction({ action: latest, page: 2 })).hasNextPage,
    false,
  );
  assert.equal(requests[1].searchParams.get('sort'), 'latest');
  await plugin.search({ query: ' A & B ', page: 2 });
  assert.equal(requests.at(-1).searchParams.get('q'), 'A & B');
  const details = await plugin.details({ path });
  assert.equal(details.totalPages, 3);
  assert.equal(details.ratingOutOfFive, 4.2);
  assert.equal(details.summary, 'About');
  assert.deepEqual(details.genres, ['A']);
  assert.equal(details.chapters[0].releasedAt, '2026-04-05T06:00:00.000Z');
  await assert.rejects(
    plugin.chapter({ work: path, path: details.chapters[0].path }),
    /Authentication required/,
  );
  const { chapters } = await plugin.getChapterPage({ path, page: 3 });
  const chapterPath = chapters[0].path;
  assert.equal(chapterPath, path + '/chuong-3#slug-3');
  assert.equal(
    (await plugin.resolveUrl({ kind: 'chapter', path: chapterPath })).url,
    'https://sottruyen.com/truyen/book/chuong-3',
  );
  assert.match(
    (await plugin.chapter({ work: path, path: chapterPath })).html,
    /A &lt;b&gt; &amp; B/,
  );
});

test('MeTruyenHot: independent listings, category override, AJAX POST, origin filtering, chapter pagination', async () => {
  const path = '/book/';
  const card = '<a href="/book/"><img alt="Book" data-src="/cover"></a>';
  const listing =
    '<div class="book-list"><div class="image">' +
    card +
    card +
    '<a href="https://other.test/ad/" title="Ad"></a></div></div>';
  const list = n =>
    '<div class="list-chap"><div class="col-sm-6"><ul><li><a href="/book/' +
    n +
    '/">Ch</a></li><li><a href="/other/2/">Unrelated</a></li></ul></div></div>';
  const { plugin, requests } = await fixture(
    'vietnamese/MeTruyenHot',
    'metruyenhot.me',
    [popular, latest],
    {
      '/danh-sach/truyen-hot/': listing,
      '/danh-sach/truyen-moi-cap-nhat/': listing,
      '/the-loai/tien-hiep/': listing,
      '/ajax/search-story': (_, init) => {
        assert.equal(init.method, 'POST');
        assert.equal(new URLSearchParams(init.body).get('q'), 'a & b');
        assert.equal(new URLSearchParams(init.body).get('page'), '2');
        return JSON.stringify({ html: card });
      },
      [path]: url =>
        url.search
          ? list(2)
          : '<div class="wrap-detail"><h1 class="title">Book</h1><div class="info"><p>Tác giả: <a class="rv-sr-a">Author</a></p><p>Trạng thái: Hoàn thành</p></div></div><a href="?page=2">Next</a><a href="https://other.test/book/?page=999">Ad</a>' +
            list(1),
      '/book/2/':
        '<div class="chapter-c"><p>Story</p><script>Ignore</script><iframe></iframe></div>',
    },
  );
  assert.equal(plugin.metadata.version, '1.2.0');
  for (const action of [popular, latest]) {
    const page = await plugin.homepageAction({ action, page: 1 });
    assert.deepEqual(
      page.items.map(item => item.path),
      [path],
    );
    assert.equal(page.items[0].cover, 'https://metruyenhot.me/cover');
  }
  assert.notEqual(requests[0].pathname, requests[1].pathname);
  await plugin.homepageAction({
    action: popular,
    page: 2,
    filters: { category: '/the-loai/tien-hiep/' },
  });
  assert.equal(requests.at(-1).searchParams.get('page'), '2');
  assert.equal(
    (await plugin.search({ query: ' a & b ', page: 2 })).items[0].title,
    'Book',
  );
  const details = await plugin.details({ path });
  assert.equal(details.totalPages, 2);
  assert.equal(details.chapters.length, 1);
  assert.equal(details.status, 'Completed');
  assert.deepEqual(details.authors, ['Author']);
  const { chapters } = await plugin.getChapterPage({ path, page: 2 });
  assert.equal(chapters[0].path, '/book/2/');
  assert.equal(
    (await plugin.chapter({ work: path, path: chapters[0].path })).html,
    '<p>Story</p>',
  );
});
