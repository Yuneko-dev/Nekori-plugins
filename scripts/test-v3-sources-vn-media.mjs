import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import crypto from 'node:crypto';
import test from 'node:test';

import { fixture, latest, popular } from './v3-source-fixture.mjs';

const filtered = (plugin, filters, page = 1) =>
  plugin.search({ query: '', filters, page });
const first = page => assert.equal(page.items[0]?.title, 'Book');

test('4KAV: filter selects the archive and counts its pages down', async () => {
  const row =
    '<div class="NTMitem"><div class="title"><a href="/title" title="Book"></a></div><div class="poster"><img src="/cover"></div></div>';
  const { plugin } = await fixture(
    'vietnamese/4KAV',
    '4kav',
    [popular, latest],
    {
      '/en/tag/Action/':
        '<div class="page-nav"><span class="page-number">3/3</span></div>',
      '/en/tag/Action/page-2.html': row,
      '/title': '<h1>Book</h1><video src="/preview.mp4"></video>',
    },
  );
  const result = await filtered(plugin, { category: '/en/tag/Action/' }, 2);
  first(result);
  assert.equal(result.totalPages, 3);
  const details = await plugin.details({ path: '/title' });
  const video = await plugin.chapter({
    work: '/title',
    path: details.chapters[0].path,
  });
  assert.equal(video.contentType, 'video');
  assert.match(video.html, /preview\.mp4/);
});

test('AniDoki: distinct shelves, genre, keyword, final page and episode', async () => {
  const body = JSON.stringify({
    data: [{ id: 'a', title: 'Book' }],
    pagination: { totalPages: 1 },
  });
  const { plugin, requests } = await fixture(
    'vietnamese/AniDoki',
    'anidoki',
    [popular, latest],
    {
      '/api/anime/trending': body,
      '/api/anime/recently-updated': body,
      '/api/anime/by-genres': body,
      '/api/search': body,
      '/api/anime/a': JSON.stringify({
        data: { id: 'a', title: 'Book', episodes: [{ number: 1 }] },
      }),
      '/api/watch/sources': (_, init) => {
        assert.equal(JSON.parse(init.body).episode_number, 1);
        return JSON.stringify({ stream_url: '/clip.mp4' });
      },
    },
  );
  for (const action of [popular, latest])
    first(await plugin.homepageAction({ action, page: 1 }));
  assert.deepEqual(
    requests.map(url => url.pathname),
    ['/api/anime/trending', '/api/anime/recently-updated'],
  );
  assert.equal(
    (await filtered(plugin, { genre: 'hanh-dong' })).hasNextPage,
    false,
  );
  assert.equal(requests.at(-1).searchParams.get('categories'), 'hanh-dong');
  first(await plugin.search({ query: 'a & b', page: 1 }));
  assert.equal(requests.at(-1).searchParams.get('q'), 'a & b');
  const { chapters } = await plugin.details({ path: 'a' });
  assert.equal(chapters[0].number, 1);
  assert.match(
    (await plugin.chapter({ work: 'a', path: chapters[0].path })).html,
    /clip\.mp4/,
  );
});

test('AnimeVietsub: checkbox group, sort, and page reach the filtered route', async () => {
  const { plugin, requests } = await fixture(
    'vietnamese/AnimeVietsub',
    'animevietsub',
    [popular, latest],
    {
      '/danh-sach/list-le/1-2/all/all/all/all/all/trang-2.html/':
        '<div class="TPostMv"><article><a href="/phim/title" title="Book"></a></article></div>',
    },
  );
  first(
    await filtered(
      plugin,
      { category: 'list-le', genre: ['1', '2'], sort: 'rating' },
      2,
    ),
  );
  assert.equal(requests[0].searchParams.get('sort'), 'rating');
});

test('AnimeVsub: genre list stops after the only page', async () => {
  const { plugin } = await fixture(
    'vietnamese/AnimeVsub',
    'yuneko.animevsub',
    [popular],
    {
      '/action':
        '<div class="movie-item"><div class="movie-title"><a href="/title">Book</a></div></div>',
    },
  );
  const page = await filtered(plugin, { genre: '/action' });
  first(page);
  assert.equal(page.hasNextPage, false);
});

test('HentaiZ: search keeps both the keyword and explicit sort and decrypts AES-256-CTR stream', async () => {
  const videoId = 'deadbeef-1234';
  const key = crypto.createHash('sha256').update(videoId).digest();
  const iv = Buffer.from('00112233445566778899aabbccddeeff', 'hex');
  const cipher = crypto.createCipheriv('aes-256-ctr', key, iv);
  const payload = JSON.stringify({
    id: videoId,
    segmentDomains: ['https://cdn.test'],
    defaultM3u8: {
      master: '#EXTM3U\n720p/playlist.m3u8',
      playlists: ['#EXTM3U\nseg.ts'],
    },
  });
  const encrypted = Buffer.concat([
    cipher.update(payload, 'utf8'),
    cipher.final(),
  ]);
  const { plugin, requests } = await fixture(
    'vietnamese/HentaiZ',
    'hentaiz',
    [popular],
    {
      '/browse/__data.json': JSON.stringify({
        nodes: [
          null,
          null,
          {
            data: [{ episodes: 1 }, [2], { title: 3, slug: 4 }, 'Book', 'test'],
          },
        ],
      }),
      '/watch/test/__data.json': JSON.stringify({
        nodes: [
          null,
          null,
          {
            data: [
              { episode: 1 },
              { embedUrl: 2 },
              'https://x.haiten.org/embed?v=' + videoId,
            ],
          },
        ],
      }),
      ['/watch/' + videoId]:
        `${iv.toString('hex')}:${encrypted.toString('hex')}`,
    },
  );
  first(
    await plugin.search({
      query: 'a & b',
      page: 2,
      filters: { sort: 'views_desc' },
    }),
  );
  const params = requests[0].searchParams;
  assert.equal(params.get('q'), 'a & b');
  assert.equal(params.get('sort'), 'views_desc');
  assert.equal(params.get('page'), '2');
  const chapter = await plugin.chapter({
    work: '/watch/test',
    path: '/watch/test',
  });
  assert.equal(chapter.contentType, 'video');
  assert.match(
    chapter.html,
    /https:\/\/cdn\.test\/deadbeef-1234\/master\.m3u8/,
  );
});

test('KKPhim: typed list, genre, server volume and checkpoint', async () => {
  const { plugin, requests } = await fixture(
    'vietnamese/KKPhim',
    'kkphim',
    [popular],
    {
      '/v1/api/danh-sach/phim-le': JSON.stringify({
        items: [{ name: 'Book', slug: 'test' }],
      }),
      '/v1/api/phim/test': JSON.stringify({
        data: {
          item: {
            name: 'Book',
            episodes: [
              {
                server_name: 'Server',
                server_data: [
                  { name: '1', link_embed: 'https://example.test/ep1' },
                ],
              },
            ],
          },
        },
      }),
    },
  );
  first(await filtered(plugin, { type: 'phim-le', category: 'hanh-dong' }));
  assert.equal(requests[0].searchParams.get('category'), 'hanh-dong');
  const details = await plugin.details({ path: '/phim/test' });
  assert.equal(details.layout, 'volume');
  assert.equal(details.chapters[0].page, 'Server');
  assert.equal(
    (await plugin.chapter({ work: '/phim/test', path: 'missing' })).state,
    'checkpoint',
  );
});

test('NguonC: year selection goes to the year archive and opens AES-256-GCM bootstrap envelope', async () => {
  const apiHref = 'https://embed.test/api/boot';
  const aad = Buffer.from(`stream-bootstrap-v1\n${apiHref}`, 'utf8');
  const key = crypto.createHash('sha256').update(aad).digest();
  const iv = Buffer.from('0102030405060708090a0b0c', 'hex');
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(aad);
  const body = Buffer.concat([
    cipher.update(
      JSON.stringify({
        preissued: { playlist: 'https://cdn.test/live.m3u8' },
        video: 'vid-hash-1',
      }),
      'utf8',
    ),
    cipher.final(),
  ]);
  const envelope = {
    format: 'aesgcm-v1',
    iv: iv.toString('hex'),
    data: Buffer.concat([body, cipher.getAuthTag()]).toString('base64'),
  };
  const { plugin } = await fixture('vietnamese/NguonC', 'nguonc', [popular], {
    '/api/films/nam-phat-hanh/2025': JSON.stringify({
      status: 'success',
      items: [{ name: 'Book', slug: 'test' }],
    }),
    '/api/film/test': JSON.stringify({
      movie: {
        episodes: [
          { items: [{ slug: 'tap-1', embed: 'https://embed.test/v/1' }] },
        ],
      },
    }),
    '/v/1': `<script id="stream-bootstrap">${JSON.stringify({ api: apiHref })}</script>`,
    '/api/boot': JSON.stringify(envelope),
  });
  first(await filtered(plugin, { year: '2025' }));
  const chapter = await plugin.chapter({ work: 'test', path: 'test/0/tap-1' });
  assert.equal(chapter.contentType, 'video');
  assert.match(chapter.html, /data-playlist="https:\/\/cdn\.test\/live\.m3u8"/);
  assert.match(chapter.html, /data-hash="vid-hash-1"/);
});

test('ShortMax: filtered shelf retains the canonical genre path', async () => {
  const genre = 'hiện-đại-200052';
  const route = '/vi/genres/' + encodeURIComponent(genre);
  const { plugin } = await fixture(
    'vietnamese/ShortMax',
    'shorttv.live',
    [popular, latest],
    {
      [route]:
        '<link rel="canonical" href="https://www.shorttv.live' +
        route +
        '"><div class="dramas-section"><div class="drama-card"><a href="/vi/drama/show-1">Book</a></div></div>',
    },
  );
  first(await filtered(plugin, { genre }));
});

test('Toomva: keyword alone and keyword with category are different searches', async () => {
  const category = '/Luyen-nghe-tieng-Anh/c=46';
  const row = topic =>
    '<div class="grid-search-video"><a href="/video/test=' +
    topic.slice(-2) +
    '" title="Book"></a><div class="search-video-img"><img src="/poster"></div><div class="search-view-time"><a href="' +
    topic +
    '">Topic</a></div></div>';
  const { plugin } = await fixture(
    'vietnamese/Toomva',
    'toomva.com',
    [popular, latest],
    {
      '/search/video': row(category) + row('/Video-Hoc-Tieng-Anh/c=45'),
    },
  );
  assert.equal((await plugin.search({ query: 'a', page: 1 })).items.length, 2);
  const page = await plugin.search({
    query: 'a',
    page: 1,
    filters: { category },
  });
  assert.deepEqual(
    page.items.map(item => item.path),
    ['/video/test=46'],
  );
});

test('YanHH3D: filtered category uses the list, not the homepage ranking', async () => {
  const { plugin, requests } = await fixture(
    'vietnamese/YanHH3D',
    'yanhh3d.plus',
    [popular, latest],
    {
      '/hoat-hinh-3d':
        '<div class="flw-item"><h3 class="film-name"><a href="/title">Book</a></h3></div>',
    },
  );
  first(await filtered(plugin, { category: 'hoat-hinh-3d' }, 2));
  assert.equal(requests.at(-1).searchParams.get('page'), '2');
});

for (const [name, path, key, row] of [
  [
    'Motchill',
    '/',
    's',
    '<article><a href="/title" title="Book"></a></article>',
  ],
  [
    'PhimFun',
    '/search',
    'k',
    '<div class="TPostMv"><a href="/title" title="Book"></a></div>',
  ],
  [
    'YeuAnime',
    '/tim-kiem',
    'keyword',
    '<a href="/phim/title" title="Book"></a>',
  ],
]) {
  test(
    name + ': keyword goes to the search route without leaking delimiters',
    async () => {
      const { plugin, requests } = await fixture(
        'vietnamese/' + name,
        'yuneko.' + name.toLowerCase(),
        [popular],
        { [path]: row },
      );
      first(await plugin.search({ query: 'a & b', page: 1 }));
      assert.equal(requests.at(-1).searchParams.get(key), 'a & b');
    },
  );
}
