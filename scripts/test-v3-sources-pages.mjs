import assert from 'node:assert/strict';
import test from 'node:test';

import { fixture, latest, popular } from './v3-source-fixture.mjs';

test('WebNovel.vn: latest, completed genre POST, single-page search and paged chapters', async () => {
  const path = '/book/';
  const card =
    '<div class="catx-card__wrapper"><div class="catx-card__title"><a href="/book/">Book</a></div><img src="/cover.jpg"></div>';
  const chapter = n =>
    '<div id="chapterList"><a class="chapter-item__link" href="/book/chuong-' +
    n +
    '"><span class="chapter-item__index">' +
    n +
    '</span><span class="chapter-item__title">Title</span></a></div>';
  const { plugin, requests } = await fixture(
    'vietnamese/WebNovelVN',
    'webnovel.vn',
    [popular, latest],
    {
      '/truyen-duoc-xem-nhieu-nhat/':
        card +
        card +
        '<a rel="next" href="/truyen-duoc-xem-nhieu-nhat/2/">Next</a>',
      '/all/2/': card,
      '/ajax': (_, options) => {
        assert.equal(options.method, 'POST');
        assert.deepEqual(
          Object.fromEntries(new globalThis.URLSearchParams(options.body)),
          { page: '2', sort: 'full', slug: 'tien-hiep', type: 'cate_sort' },
        );
        return JSON.stringify({
          data: [{ slug: 'done', name: 'Done', img: 'done.jpg' }],
        });
      },
      '/tim-kiem/': url => {
        assert.equal(url.searchParams.get('tukhoa'), 'B & C');
        return card;
      },
      [path]:
        '<h1 class="book-detail__title">Book</h1><span class="book-detail__author">A</span><div class="book-detail__genres"><span class="genre">X</span></div><div id="panel-chapters"><div class="chapters-pagination"><a href="/book/2/">2</a></div></div>' +
        chapter(1),
      '/book/2/': chapter(2),
      '/book/chuong-1':
        '<div id="chapter-c"><script>remove</script><p>Content</p></div>',
      '/book/chuong-2':
        '<div id="chapter-c"><div class="unlock__chapter">Locked</div></div>',
    },
  );
  const first = await plugin.homepageAction({ action: popular, page: 1 });
  assert.deepEqual(
    first.items.map(x => x.path),
    [path],
  );
  assert.equal(first.hasNextPage, true);
  assert.equal(
    (await plugin.homepageAction({ action: latest, page: 2 })).hasNextPage,
    false,
  );
  const completed = await plugin.homepageAction({
    action: popular,
    page: 2,
    filters: { genre: 'tien-hiep', status: 'full' },
  });
  assert.equal(
    completed.items[0].cover,
    'https://cdn.webnovel.vn/img/nor/done.jpg',
  );
  assert.equal(
    (await plugin.search({ query: 'B & C', page: 1 })).hasNextPage,
    false,
  );
  assert.deepEqual(
    (await plugin.search({ query: 'B & C', page: 2 })).items,
    [],
  );
  assert.equal(requests.length, 4);
  const work = await plugin.details({ path });
  assert.equal(work.layout, 'paged');
  assert.equal(work.totalPages, 2);
  assert.deepEqual(work.authors, ['A']);
  assert.deepEqual(work.genres, ['X']);
  assert.equal(work.chapters[0].title, 'Chương 1: Title');
  const page = await plugin.getChapterPage({ path, page: 2 });
  assert.equal(page.chapters[0].path, '/book/chuong-2');
  assert.equal(
    (await plugin.chapter({ work: path, path: work.chapters[0].path })).html,
    '<p>Content</p>',
  );
  await assert.rejects(
    plugin.chapter({ work: path, path: page.chapters[0].path }),
    /mở khóa|AUTH_REQUIRED/i,
  );
});

test('ViVu Truyện: AJAX Latest, genre and query routes, newest-first pages become oldest-first', async () => {
  const path = '/truyen/book';
  const card = '<h3><a href="/truyen/book">Book</a></h3>';
  const row = '<div class="list-truyen-item-wrap">' + card + '</div>';
  const update = '<div class="itemupdate">' + card + '</div>';
  const chapter = n =>
    '<div class="chap-item"><a href="/truyen/book/c' +
    n +
    '">C' +
    n +
    '</a></div>';
  const { plugin, load } = await fixture(
    'vietnamese/ViVuTruyen',
    'vivutruyen.com',
    [popular, latest],
    {
      '/the-loai/tat-ca/':
        row +
        '<div class="pagination"><a href="/the-loai/tat-ca/2">2</a></div>',
      '/the-loai/tien-hiep/2': row,
      '/': '<div id="contentstory">' + update + '</div>',
      '/loadmore/2': (_, options) => {
        assert.equal(
          new globalThis.Headers(options.headers).get('Referer'),
          'https://vivutruyen.com/',
        );
        return JSON.stringify({ data: update });
      },
      '/loadmore/3': JSON.stringify({ data: '' }),
      '/search': url => {
        assert.deepEqual(Object.fromEntries(url.searchParams), {
          k: 'B & C',
          page: '3',
        });
        return row;
      },
      [path]:
        '<div class="book-info-text"><h1>Book</h1><a href="/tac-gia/a">Author</a></div><a href="/truyen/book/17/2">2</a>' +
        chapter(4) +
        chapter(3),
      '/truyen/book/17/2': (_, options) => {
        assert.equal(
          new globalThis.Headers(options.headers).get('Referer'),
          'https://vivutruyen.com/truyen/book',
        );
        return chapter(2) + chapter(1);
      },
      '/truyen/book/c1':
        '<div class="truyen"><p>Read</p><iframe>remove</iframe></div>',
    },
  );
  assert.equal(
    (await plugin.homepageAction({ action: popular, page: 1 })).hasNextPage,
    true,
  );
  for (const page of [1, 2]) {
    const result = await plugin.homepageAction({ action: latest, page });
    assert.deepEqual(
      result.items.map(x => x.path),
      [path],
    );
  }
  assert.equal(
    (await plugin.homepageAction({ action: latest, page: 3 })).hasNextPage,
    false,
  );
  assert.equal(
    (
      await plugin.homepageAction({
        action: latest,
        page: 2,
        filters: { genre: 'tien-hiep' },
      })
    ).items[0].title,
    'Book',
  );
  assert.equal(
    (await plugin.search({ query: 'B & C', page: 3 })).items[0].path,
    path,
  );
  const work = await plugin.details({ path });
  assert.equal(work.layout, 'paged');
  assert.equal(work.totalPages, 2);
  assert.deepEqual(work.authors, ['Author']);
  assert.deepEqual(
    work.chapters.map(c => c.title),
    ['C1', 'C2'],
  );
  assert.deepEqual(
    (await plugin.getChapterPage({ path, page: 2 })).chapters.map(c => c.title),
    ['C3', 'C4'],
  );
  assert.equal(
    (await plugin.chapter({ work: path, path: work.chapters[0].path })).html,
    '<p>Read</p>',
  );
  const cold = await load();
  assert.deepEqual(
    (await cold.getChapterPage({ path, page: 1 })).chapters.map(c => c.title),
    ['C1', 'C2'],
  );
});
