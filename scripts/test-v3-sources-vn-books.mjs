import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import crypto from 'node:crypto';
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
  assert.equal(plugin.metadata.version, '1.1.1');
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
  assert.equal(plugin.metadata.version, '1.1.2');
  const page = await plugin.homepageAction({ action: popular, page: 2 });
  assert.equal(page.items[0].path, path);
  assert.equal(requests[0].searchParams.get('page'), '2');
  assert.equal(page.hasNextPage, true);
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
  assert.equal(plugin.metadata.version, '1.2.2');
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
    true,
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
  assert.equal(plugin.metadata.version, '1.2.2');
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

test('MeTruyenCV, MotTruyen, TomatoMTL: AES-CBC and AES-ECB roundtrips decrypt chapters cleanly', async () => {
  const mtcKey = Buffer.from('aa4uCch7CR8KiBdQ', 'utf8');
  const { plugin: mtc } = await fixture(
    'vietnamese/MeTruyenCV',
    'metruyencv',
    [popular],
    {
      '/api/chapters/10': (url, init) => {
        const sig = init.headers['X-Signature'];
        const sigDec = crypto.createDecipheriv('aes-128-cbc', mtcKey, mtcKey);
        const sigPayload = JSON.parse(
          Buffer.concat([
            sigDec.update(Buffer.from(sig, 'base64')),
            sigDec.final(),
          ]).toString('utf8'),
        );
        assert.equal(sigPayload.path, '/api/chapters/10');
        const hash = url.searchParams.get('hash');
        const seed = Buffer.from(hash + hash, 'binary')
          .toString('base64')
          .slice(0, 16);
        const aesKey = Buffer.from(
          crypto.createHash('sha1').update(seed).digest('hex').slice(0, 16),
          'utf8',
        );
        const enc = crypto.createCipheriv('aes-128-cbc', aesKey, aesKey);
        const content = Buffer.concat([
          enc.update('Line 1\nLine 2', 'utf8'),
          enc.final(),
        ]).toString('base64');
        return JSON.stringify({ success: true, data: { content } });
      },
    },
  );
  const mtcChapter = await mtc.chapter({ work: '1', path: '10' });
  assert.equal(mtcChapter.html, '<p>Line 1</p><br><p>Line 2</p>');

  const motKey = Buffer.from('7BdHgqdizVWKwzCHBcXluUtorL09lrnk', 'utf8');
  const motEnc = crypto.createCipheriv('aes-256-ecb', motKey, Buffer.alloc(0));
  const motCiphertext = Buffer.concat([
    motEnc.update(JSON.stringify({ content: '<p>Hello ECB</p>' }), 'utf8'),
    motEnc.final(),
  ]).toString('base64');
  const { plugin: mot } = await fixture(
    'vietnamese/MotTruyen',
    'mottruyen.com.vn',
    [popular],
    {
      '/api/v1/story/1/chapter/2/encryption': JSON.stringify({
        data: motCiphertext,
      }),
    },
  );
  const motChapter = await mot.chapter({ work: '1', path: '1/2' });
  assert.equal(motChapter.html, '<p>Hello ECB</p>');

  const tomatoKey = Buffer.from('0123456789abcdef', 'utf8');
  const tomatoIv = Buffer.from('fedcba9876543210', 'utf8');
  const tomatoEnc = crypto.createCipheriv('aes-128-cbc', tomatoKey, tomatoIv);
  const tomatoBody = Buffer.concat([
    tomatoEnc.update('First paragraph\nSecond paragraph', 'utf8'),
    tomatoEnc.final(),
  ]).toString('base64');
  const { plugin: tomato } = await fixture(
    'vietnamese/TomatoMTL',
    'tomatomtl',
    [popular, latest],
    {
      '/book/1/2':
        `<h1 id="chapter_title">Ch 2</h1><script>` +
        `var unlock_code = "${tomatoKey.toString('base64')}";` +
        `var encryptedData = ${JSON.stringify({ iv: tomatoIv.toString('base64'), enc: tomatoBody })};` +
        `</script>`,
    },
  );
  const tomatoChapter = await tomato.chapter({
    work: '/book/1',
    path: '/book/1/2',
  });
  assert.equal(
    tomatoChapter.html,
    '<h2>Ch 2</h2>\n<p>First paragraph</p>\n<p>Second paragraph</p>',
  );
});

test('MoetruyenNovel: AES-256-GCM chapter and image decryptor roundtrip', async () => {
  const storageKey = 'novels/1/ch1.bin';
  const rawKey = Buffer.alloc(32, 7);
  const wrapKey = (keyBuf, grant, normKey) => {
    const wrapped = Buffer.from(keyBuf);
    const context = [
      'IMGX-GRANT-WRAP-v1',
      grant.version,
      grant.algorithm,
      grant.imageId,
      grant.issuedAt,
      grant.expiresAt,
      grant.nonce,
      grant.keyNonce,
      grant.signature,
      normKey,
    ].join('.');
    let state = 2166136261;
    for (const byte of Buffer.from(context, 'utf8')) {
      state = Math.imul(state ^ byte, 16777619) >>> 0;
    }
    state ||= 2654435769;
    for (let i = 0; i < 32; i += 4) {
      state = (state + i + 2654435769) >>> 0;
      state ^= (state << 13) >>> 0;
      state ^= state >>> 17;
      state ^= (state << 5) >>> 0;
      state >>>= 0;
      wrapped[i] ^= state & 0xff;
      wrapped[i + 1] ^= (state >>> 8) & 0xff;
      wrapped[i + 2] ^= (state >>> 16) & 0xff;
      wrapped[i + 3] ^= (state >>> 24) & 0xff;
    }
    return wrapped.toString('base64url');
  };
  const baseGrant = {
    algorithm: 'aes-256-gcm',
    version: 1,
    imageId: 'img1',
    issuedAt: 1,
    expiresAt: 2,
    nonce: 'n1',
    keyNonce: 'kn1',
    signature: 'sig1',
  };
  const chGrantObj = {
    ...baseGrant,
    wrappedContentKey: wrapKey(rawKey, baseGrant, storageKey),
  };
  const chNonce = Buffer.alloc(12, 3);
  const chCipher = crypto.createCipheriv('aes-256-gcm', rawKey, chNonce);
  chCipher.setAAD(Buffer.from(`BFANG-NOVEL-v1.${storageKey}`, 'utf8'));
  const chPlain = JSON.stringify({
    version: 1,
    blocks: [
      { type: 'paragraph', text: 'Hello GCM' },
      { type: 'image', assetId: 1 },
    ],
  });
  const chBody = Buffer.concat([
    chCipher.update(chPlain, 'utf8'),
    chCipher.final(),
  ]);
  const chPayload = Buffer.concat([
    Buffer.from([0x4e, 0x4f, 0x56, 0x4c, 1]),
    chNonce,
    chBody,
    chCipher.getAuthTag(),
  ]);

  const imgKey = 'assets/1.webp';
  const imgGrantObj = {
    ...baseGrant,
    wrappedContentKey: wrapKey(rawKey, baseGrant, imgKey),
  };
  const imgNonce = Buffer.alloc(12, 4);
  const imgCipher = crypto.createCipheriv('aes-256-gcm', rawKey, imgNonce);
  imgCipher.setAAD(Buffer.from(`IMGX-v3.img1.${imgKey}.10.20`, 'utf8'));
  const imgBytes = Buffer.from('WEBP_DATA', 'utf8');
  const imgBody = Buffer.concat([
    imgCipher.update(imgBytes),
    imgCipher.final(),
  ]);
  const dims = Buffer.alloc(8);
  dims.writeUInt32BE(10, 0);
  dims.writeUInt32BE(20, 4);
  const imgPayload = Buffer.concat([
    Buffer.from([0x49, 0x4d, 0x47, 0x58, 3]),
    dims,
    imgNonce,
    imgBody,
    imgCipher.getAuthTag(),
  ]);

  const config = {
    contentUrl: '/content/1.bin',
    storageKey,
    grant: Buffer.from(JSON.stringify(chGrantObj), 'utf8').toString(
      'base64url',
    ),
    assetBaseUrl: '/assets/',
    assetCacheToken: 't1',
    assets: [
      {
        id: 1,
        storageKey: imgKey,
        grant: Buffer.from(JSON.stringify(imgGrantObj), 'utf8').toString(
          'base64url',
        ),
      },
    ],
  };
  const { plugin } = await fixture(
    'vietnamese/MoetruyenNovel',
    'moetruyen.novel',
    [popular, latest],
    {
      '/novel/1/ch-1': `<script id="novel-reader-config">${JSON.stringify(config)}</script>`,
      '/content/1.bin': () => new globalThis.Response(chPayload),
      '/assets/1.bin': () => new globalThis.Response(imgPayload),
    },
  );
  const chapter = await plugin.chapter({
    work: '/novel/1',
    path: '/novel/1/ch-1',
  });
  assert.match(chapter.html, /<p>Hello GCM<\/p>/);
  assert.match(
    chapter.html,
    new RegExp(`data:image/webp;base64,${imgBytes.toString('base64')}`),
  );
});
