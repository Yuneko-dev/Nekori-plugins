import assert from 'node:assert/strict';
import test from 'node:test';

import { fixture, latest, popular } from './v3-source-fixture.mjs';

const both = [popular, latest];
const title = 'Example';
const html = '<a class="group" href="/series/a"><h3>Example</h3></a>';
const cases = [
  {
    source: 'chinese/Ciweimao',
    id: 'ciweimao.com',
    actions: both,
    query: 'Book',
    filters: { wordCount: '2' },
    route: '/get-search-book-list/0-0-0-0-2-0/%E5%85%A8%E9%83%A8/Book/1',
    body: '<div class="book-item"><a href="/book/123">Example</a></div>',
  },
  {
    source: 'chinese/Faloo',
    id: 'faloo.com',
    actions: both,
    query: 'Book',
    filters: { searchType: '2' },
    route: '/l/0/1.html',
    params: { t: '2', k: 'Book' },
    body: '<div class="TwoBox02_02"><div class="TwoBox02_08"><a href="/123.html">Example</a></div></div>',
  },
  {
    source: 'chinese/Fanqie',
    id: 'fanqienovel.com',
    actions: both,
    query: '',
    filters: { gender: '1' },
    route: '/api/library/book_list',
    params: { gender: '1', page_index: '0' },
    body: {
      code: 0,
      data: { book_list: [{ book_id: '123', book_name: title }] },
    },
  },
  {
    source: 'chinese/Qidian',
    id: 'qidian.com',
    actions: both,
    query: 'Book',
    filters: { updated: '1' },
    route: '/webcommon/search/list',
    params: { kw: 'Book', update: '1' },
    body: {
      code: 0,
      data: { bookInfo: { records: [{ bid: '123', bName: title }] } },
    },
    cookies: { get: async () => ({ _csrfToken: { value: 'fixture' } }) },
  },
  {
    source: 'english/AllShort',
    id: 'allshort',
    actions: both,
    query: 'Book',
    filters: { provider: 'netshort' },
    route: '/api/catalog/dramas',
    params: { q: 'Book', provider: 'netshort' },
    body: { items: [{ slug: 'a', title }] },
  },
  {
    source: 'english/CosplayTele',
    id: 'cosplaytele',
    actions: [popular],
    query: 'Book',
    filters: { topCosplay: 'https://cosplaytele.com/24-hours/' },
    route: '/24-hours/',
    params: { s: 'Book' },
    body: '<div class="large-10"><div class="box-blog-post"><h5><a href="/post/">Example</a></h5></div></div>',
  },
  {
    source: 'english/FenrirRealm',
    id: 'fenrirealm',
    actions: both,
    query: 'Book',
    filters: { genres: ['2'], status: 'completed' },
    route: '/api/new/v2/series',
    params: { search: 'Book', 'genres[]': '2', 'statuses[]': 'completed' },
    body: [{ slug: 'a', title }],
  },
  {
    source: 'english/KDTNovels',
    id: 'kdtnovelsnet',
    actions: [popular],
    query: 'Book',
    filters: { genre: 'action' },
    route: '/search/',
    params: { q: 'Book', genre: 'action' },
    body: html,
  },
  {
    source: 'japanese/NocSyosetu',
    id: 'noc.syosetu',
    actions: [popular],
    query: 'Book',
    filters: { scope: ['title'], tags: [] },
    route: '/search/search/search.php',
    params: { word: 'Book', title: '1', ispickup: null },
    body: '<div class="searchkekka_box"><a class="tl" href="/book/">Example</a></div>',
    cookies: ({ createCookies }) =>
      createCookies({
        async readArray() {
          // An existing, synthetic parent-scoped consent record, never a live cookie.
          return [
            {
              name: 'over18',
              value: 'yes',
              domain: '.syosetu.com',
              path: '/',
              secure: true,
              hostOnly: false,
            },
          ];
        },
        prepareSet: () =>
          assert.fail('Existing consent should not be rewritten'),
      }),
  },
  {
    source: 'japanese/Pixiv',
    id: 'pixiv.novel',
    actions: [popular],
    query: '',
    filters: { genre: 'romance' },
    route: '/ajax/genre/novel/romance',
    params: { mode: 'safe' },
    body: { body: { thumbnails: { novelSeries: [{ id: '123', title }] } } },
  },
  {
    source: 'korean/Newtoki',
    id: 'newtoki.novel',
    actions: [popular],
    query: 'Book',
    filters: { sort: 'views' },
    route: '/novel',
    params: { q: 'Book', sort: 'views' },
    body: '<a class="novel-card" href="/novel/1"><span class="nv-title">Example</span></a>',
    cookies: {},
  },
  {
    source: 'multi/Dailymotion',
    id: 'dailymotion.com',
    actions: both,
    query: 'Book',
    filters: { category: 'music' },
    route: '/videos',
    params: { search: 'Book', channel: 'music', languages: 'vi' },
    body: {
      list: [
        {
          id: 'xab',
          title,
          published: true,
          private: false,
          explicit: false,
          allow_embed: true,
          'owner.verified': true,
          language: 'vi',
        },
      ],
      has_more: false,
    },
  },
];
for (const {
  source,
  id,
  actions,
  query,
  filters,
  route,
  params,
  body,
  cookies,
} of cases) {
  test(
    source + ': search uses selected filters on the built V3 source',
    async () => {
      const { plugin, requests } = await fixture(
        source,
        id,
        actions,
        {
          [route]: typeof body === 'string' ? body : JSON.stringify(body),
        },
        typeof cookies === 'function'
          ? scope => ({ '@nekori/cookie': cookies(scope) })
          : cookies
            ? { '@nekori/cookie': cookies }
            : {},
      );
      if (id === 'noc.syosetu') {
        assert.deepEqual(plugin.metadata.hostPermissions, [
          'https://novel18.syosetu.com/*',
          'https://syosetu.com/*',
        ]);
      }
      const result = await plugin.search({ query, filters, page: 1 });
      assert.equal(requests.length, 1);
      for (const [key, value] of Object.entries(params ?? {}))
        assert.equal(requests[0].searchParams.get(key), value, key);
      assert.equal(result.items[0].title, title);
    },
  );
}

test('TheShortFilmShow: local live filter, details and playback need no search request', async () => {
  const { plugin, requests } = await fixture(
    'english/TheShortFilmShow',
    'theshortfilmshow.com',
    both,
    {},
  );
  const result = await plugin.search({
    query: '',
    filters: { genre: 'live' },
    page: 1,
  });
  assert.equal(result.hasNextPage, false);
  const work = await plugin.details({ path: result.items[0].path });
  const chapter = await plugin.chapter({
    path: work.chapters[0].path,
    work: work.path,
  });
  assert.equal(chapter.contentType, 'video');
  assert.equal(requests.length, 0);
});

test('YouTube: query, region and live filter survive page-token navigation', async () => {
  const { plugin, requests } = await fixture(
    'multi/YouTube',
    'youtube.com',
    both,
    {
      '/youtube/v3/search': url =>
        JSON.stringify({
          items: [{ id: { videoId: 'example1234' }, snippet: { title } }],
          nextPageToken: url.searchParams.has('pageToken') ? undefined : 'next',
        }),
    },
  );
  await plugin.settingSet({
    storageKey: 'apiKey',
    value: 'fixture-placeholder-key',
  });
  const query = { query: 'Book', filters: { region: 'JP', live: true } };
  assert.equal((await plugin.search({ ...query, page: 1 })).hasNextPage, true);
  const second = await plugin.search({ ...query, page: 2 });
  assert.equal(second.hasNextPage, false);
  assert.equal(second.items[0].title, title);
  assert.equal(requests[1].searchParams.get('pageToken'), 'next');
  for (const url of requests) {
    assert.equal(url.searchParams.get('regionCode'), 'JP');
    assert.equal(url.searchParams.get('q'), 'Book');
    assert.equal(url.searchParams.get('eventType'), 'live');
  }
});

test('OneDrive: clearing the session does not contact Graph or request a new login', async () => {
  const { plugin, requests } = await fixture(
    'multi/OneDrive',
    'yuneko.onedrive',
    [popular],
    {},
  );
  await plugin.settingSet({ storageKey: 'logout', value: true });
  await assert.rejects(
    plugin.homepageAction({ action: popular, page: 1 }),
    /tokens cleared/,
  );
  assert.equal(requests.length, 0);
});

test('Ciweimao, Faloo, Fanqie: illustrated and checkpoint chapters stay ContentType.Novel', async () => {
  const ciweimao = (
    await fixture('chinese/Ciweimao', 'ciweimao.com', both, {
      '/chapter/1':
        '<div id="J_BookRead"><p class="chapter">Line</p><img src="https://img.test/a.jpg"></div>',
    })
  ).plugin;
  const cwCh = await ciweimao.chapter({
    work: '/book/1',
    path: '/chapter/1',
  });
  assert.equal(cwCh.contentType, 'novel');
  assert.match(cwCh.html, /https:\/\/img\.test\/a\.jpg/);

  const faloo = (
    await fixture('chinese/Faloo', 'faloo.com', both, {
      '/123_1.html':
        '<div class="noveContent"><p>Prose</p><img src="https://img.test/b.jpg"></div>',
      '/123_2.html':
        '<div class="noveContent"><img src="https://img.test/b.jpg"><div class="c_c1">VIP</div></div>',
    })
  ).plugin;
  assert.equal(
    (await faloo.chapter({ work: '/123.html', path: '/123_1.html' }))
      .contentType,
    'novel',
  );
  const falooCp = await faloo.chapter({
    work: '/123.html',
    path: '/123_2.html',
  });
  assert.equal(falooCp.state, 'checkpoint');
  assert.equal(falooCp.contentType, 'novel');

  const fanqie = (
    await fixture('chinese/Fanqie', 'fanqienovel.com', both, {
      '/reader/10': `<script>window.__INITIAL_STATE__=${JSON.stringify({
        reader: {
          chapterData: {
            bookId: '123',
            content: '<p>Prose</p><img src="https://img.test/c.jpg">',
          },
        },
      })};</script>`,
      '/reader/11': `<script>window.__INITIAL_STATE__=${JSON.stringify({
        reader: {
          chapterData: {
            bookId: '123',
            isChapterLock: true,
            content: '<img src="https://img.test/c.jpg">',
          },
        },
      })};</script>`,
    })
  ).plugin;
  await fanqie.settingSet({ storageKey: 'fanqieProxyUrl', value: [] });
  assert.equal(
    (await fanqie.chapter({ work: '/page/123', path: '/reader/10' }))
      .contentType,
    'novel',
  );
  const fqCp = await fanqie.chapter({
    work: '/page/123',
    path: '/reader/11',
  });
  assert.equal(fqCp.state, 'checkpoint');
  assert.equal(fqCp.contentType, 'novel');
});

test('Ciweimao and Fanqie expose the intended pacing and proxy controls', async () => {
  const ciweimao = (await fixture('chinese/Ciweimao', 'ciweimao.com', both, {}))
    .plugin;
  const ciweimaoSettings = await ciweimao.settings();
  const delay = ciweimaoSettings.definitions.find(
    field => field.key === 'ciweimaoRequestDelayMs',
  );
  assert.equal(delay.type, 'number');
  assert.equal(delay.min, 0);
  assert.equal(delay.max, 10_000);
  assert.equal(delay.step, 1);
  assert.equal(ciweimaoSettings.values.ciweimaoRequestDelayMs, 1000);

  const fanqie = (await fixture('chinese/Fanqie', 'fanqienovel.com', both, {}))
    .plugin;
  const fanqieSettings = await fanqie.settings();
  const leaves = fanqieSettings.definitions.flatMap(
    field => field.children || [field],
  );
  const proxyUrls = leaves.find(field => field.key === 'fanqieProxyUrl');
  const timeout = leaves.find(field => field.key === 'fanqieProxyTimeout');
  const proxyRetry = leaves.find(
    field => field.key === 'fanqieProxyRetryCount',
  );
  const readerRetry = leaves.find(field => field.key === 'fanqieRetryCount');
  assert.equal(proxyUrls.type, 'multitext');
  assert.deepEqual(fanqieSettings.values.fanqieProxyUrl, [
    'https://wanhoo.duckdns.org:10443/fanqie/api/content?item_id={itemId}&book_id={bookId}',
  ]);
  assert.equal(timeout.type, 'number');
  assert.equal(timeout.min, 2);
  assert.equal(timeout.max, 60);
  assert.equal(timeout.step, 1);
  assert.equal(fanqieSettings.values.fanqieProxyTimeout, 12);
  assert.equal(proxyRetry.type, 'range');
  assert.equal(proxyRetry.min, 0);
  assert.equal(proxyRetry.max, 3);
  assert.equal(proxyRetry.step, 1);
  assert.equal(fanqieSettings.values.fanqieProxyRetryCount, 1);
  assert.equal(readerRetry.type, 'range');
  assert.equal(readerRetry.min, 0);
  assert.equal(readerRetry.max, 5);
  assert.equal(readerRetry.step, 1);
  assert.equal(fanqieSettings.values.fanqieRetryCount, 2);
});
