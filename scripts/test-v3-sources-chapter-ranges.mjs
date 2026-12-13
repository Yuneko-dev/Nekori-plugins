import assert from 'node:assert/strict';
import test from 'node:test';

import { fixture, latest, popular } from './v3-source-fixture.mjs';

async function checkRange(plugin, path, last) {
  const work = await plugin.details({ path });
  assert.equal(work.layout, 'paged');
  assert.equal(work.totalPages, 2);
  assert.equal(work.chapters.length, 100);
  assert.equal(work.chapters[99].number, 100);
  assert.deepEqual(work.authors, ['A']);
  assert.deepEqual(work.genres, ['History']);
  const page = await plugin.getChapterPage({ path, page: 2 });
  assert.deepEqual(
    page.chapters.map(x => x.number),
    [101, 102],
  );
  assert.equal(page.chapters[1].path, last);
  const checkpoint = await plugin.chapter({ work: path, path: last });
  assert.equal(checkpoint.state, 'checkpoint');
  assert.ok(checkpoint.message);
  assert.equal(checkpoint.noCache, true);
  assert.equal(checkpoint.noPrefetch, true);
  const first = await plugin.chapter({
    work: path,
    path: work.chapters[0].path,
  });
  assert.equal(first.state, 'ready');
  assert.match(first.html, /Read &amp; write/);
  assert.doesNotMatch(first.html, /unwanted|onclick/);
}

test('MeTruyenHotVN: Popular and Latest differ by default, explicit list overrides, exact chapter ranges', async () => {
  const path = '/book/';
  const row =
    '<table class="list-story-show"><tr><td class="info"><h3><a href="/book/">Book</a></h3></td></tr></table>';
  const { plugin } = await fixture(
    'vietnamese/MeTruyenHotVN',
    'metruyenhotvn',
    [popular, latest],
    {
      '/danh-sach/truyen-hot/': row + row + '<a href="?page=2">2</a>',
      '/danh-sach/truyen-moi-cap-nhat/': row,
      '/danh-sach/truyen-full/': url => {
        assert.equal(url.searchParams.get('page'), '2');
        return row;
      },
      '/tim-truyen': url => {
        assert.equal(url.searchParams.get('q'), 'one & two');
        return row;
      },
      [path]:
        '<div class="title"><h1>Title</h1></div><span itemprop="author">A</span><span itemprop="genre">History</span><a href="/book/chuong-102/">Final</a>',
      '/book/chuong-1/':
        '<div class="chapter-c"><p data-text="Read &amp; write"></p><p class="ms-b">unwanted</p></div>',
      '/book/chuong-102/': '<div class="chapter-c"></div>',
    },
  );
  assert.equal(plugin.metadata.contentWarning, 1);
  const hot = await plugin.homepageAction({ action: popular, page: 1 });
  assert.equal(hot.hasNextPage, true);
  assert.deepEqual(
    hot.items.map(x => x.path),
    [path],
  );
  assert.equal(
    (await plugin.homepageAction({ action: latest, page: 1 })).hasNextPage,
    false,
  );
  await plugin.homepageAction({
    action: latest,
    page: 2,
    filters: { list: '/danh-sach/truyen-full/' },
  });
  assert.equal(
    (await plugin.search({ page: 1, query: 'one & two' })).items[0].title,
    'Book',
  );
  await checkRange(plugin, path, '/book/chuong-102/');
});

test('DocTruyen14: content warning, ordering within category, search and single-chapter URLs', async () => {
  const path = '/book/';
  const card =
    '<article class="post"><a class="entry-title" href="/book/">Book</a></article>';
  const { plugin, requests } = await fixture(
    'vietnamese/DocTruyen14',
    'doctruyen14',
    [popular, latest],
    {
      '/truyen-ma/':
        card + card + '<a class="next" href="/truyen-ma/page/2/">Next</a>',
      '/truyen-ma/page/2/': card,
      '/': url => {
        assert.equal(url.searchParams.get('s'), 'one & two');
        assert.equal(url.searchParams.get('paged'), '3');
        return card;
      },
      [path]:
        '<h1 class="entry-title">Book</h1><div class="muc-luc">Tác Giả <a>A</a></div><a rel="category tag">History</a><a href="/book/102/">Last</a><a href="/other-book/800/">Other</a><div class="entry-content"><p onclick="unwanted()">Read &amp; write</p><script>unwanted</script></div>',
      '/book/102/':
        '<div class="entry-content"><script>unwanted</script></div>',
      '/single/':
        '<h1 class="entry-title">Single</h1><div class="entry-content">One</div>',
    },
  );
  assert.equal(plugin.metadata.contentWarning, 3);
  const filters = { category: '/truyen-ma/' };
  const result = await plugin.homepageAction({
    action: popular,
    page: 1,
    filters,
  });
  assert.equal(result.hasNextPage, true);
  assert.deepEqual(
    result.items.map(x => x.path),
    [path],
  );
  await plugin.homepageAction({ action: latest, page: 2, filters });
  assert.equal(requests[0].search, '');
  assert.equal(requests[1].searchParams.get('orderby'), 'date');
  assert.equal(
    (await plugin.search({ page: 3, query: 'one & two' })).items[0].title,
    'Book',
  );
  await checkRange(plugin, path, '/book/102/');
  const single = await plugin.details({ path: '/single/' });
  assert.deepEqual(
    single.chapters.map(x => [x.title, x.path]),
    [['Đọc ngay', '/single/']],
  );
});
