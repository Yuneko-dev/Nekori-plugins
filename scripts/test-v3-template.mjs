import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import process from 'node:process';

import { init } from '@nekori/api';
import { InputType, validateSchema } from '@nekori/api/plugin';
import { build } from 'esbuild';

import { planAssets } from './build-webviews.js';
import { bundleFor, pluginEntries, readPlugin } from './plugin-build-utils.js';

// Run directly during development; --built exercises the exact full-build output.
const active = 'plugins/vietnamese/Template';
const dir = pluginEntries().includes(active + '/index.ts')
  ? active
  : 'plugins/vietnamese/broken_Template';
const built = process.argv.includes('--built');
if (built)
  assert.equal(
    dir,
    active,
    'Template is disabled; run without --built for an offline bundle',
  );
const bundle = async (entry, format) =>
  (
    await build({
      entryPoints: [dir + '/' + entry],
      write: false,
      bundle: true,
      minify: true,
      charset: 'utf8',
      format,
      target: 'es2020',
      packages: 'external',
      tsconfigRaw: { compilerOptions: {} },
    })
  ).outputFiles[0].text;
const file = bundleFor(dir + '/index.ts');
const code = built
  ? readFileSync(file, 'utf8')
  : await bundle('index.ts', 'cjs');
const plugin = readPlugin(file, code);
const { id, lang: language } = plugin;
assert.equal(plugin.apiVersion, 3);
const assets = planAssets([{ dir, plugin }]);
assert.equal(assets.length, 3);
if (built) {
  for (const { destination } of assets)
    assert.ok(readFileSync(destination).length);
} else assert.ok((await bundle('webview/index.ts', 'iife')).length);

let reads = 0,
  requests = 0;
const runtime = init({
  v3Only: true,
  capabilities: { documentStartJavaScript: true },
  warn: assert.fail,
  modules: ({ createCookies }) => ({
    '@nekori/cookie': createCookies({
      async readArray(url) {
        assert.equal(url, plugin.baseUrl);
        reads++;
        return [{ name: 'locale', value: 'vi', hostOnly: true }];
      },
    }),
  }),
  async fetch(input, init) {
    const request = new globalThis.Request(input, init);
    assert.equal(request.url, plugin.baseUrl + '/sample.txt');
    assert.equal(request.headers.get('Accept-Language'), 'vi');
    assert.equal(init.signal.aborted, false);
    requests++;
    return new globalThis.Response('<em>offline</em>');
  },
});
await runtime.load(id, code, id, true, { language });
const source = runtime.get(id);
const cards = await source.homepage();
assert.deepEqual(
  cards.map(action => action.type),
  ['popular', 'latest', 'custom'],
);
const list = (action, page = 1) => source.homepageAction({ action, page });
const first = await list(cards[0]);
const last = await list(cards[0], 2);
assert(first.hasNextPage && !last.hasNextPage);
const webview = '/library/webview';
const sky = '/library/sky';
const sea = '/library/sea';
const moon = '/library/moon';
assert.deepEqual(
  first.items.map(book => book.path),
  [webview, sky],
);
assert.deepEqual(
  last.items.map(book => book.path),
  [sea, moon],
);
assert.equal((await list(cards[1])).items[0].path, moon);
const { type, value } = cards[2];
const custom = await list({ type, value });
assert.equal(custom.hasNextPage, true);
assert.deepEqual(
  custom.items.map(row => row.path),
  [webview, sea],
);
assert.deepEqual(
  (await list({ type, value }, 2)).items.map(row => row.path),
  [moon],
);

const inputs = [
  (await source.settings()).definitions,
  (await source.filters()).definitions,
];
const fields = [
  ...validateSchema(inputs[0], 'setting'),
  ...validateSchema(inputs[1], 'filter'),
];
const covered = new Set([...inputs.flat(), ...fields].map(node => node.type));
assert.deepEqual(covered, new Set(Object.values(InputType)));
assert.deepEqual(
  fields.filter(field => field.requiresRestart).map(field => field.key),
  ['samplePacing', 'site'],
);
for (const field of fields)
  if (field.type === InputType.Number || field.type === InputType.Range)
    assert.equal(field.step, 1, 'Template numeric fields demonstrate integers');
const search = async (query, filters) =>
  (await source.search({ query, filters, page: 1 })).items.map(row => row.path);
assert.deepEqual(await search('trời'), [sky, sea]);
assert.deepEqual(await search('', { layouts: ['volume'] }), [sea]);
assert.deepEqual(await search('trời', { author: 'An' }), [sky]);
assert.deepEqual(
  await search('', {
    genres: { include: ['Phiêu lưu'], exclude: ['Đời thường'] },
  }),
  [moon],
);
assert.deepEqual(
  await search('', { tags: ['Đời thường'], stars: 4, order: 'new' }),
  [sea, sky],
);
assert.deepEqual(
  await search('', { count: 3, since: '2026-01-01T00:00:00.000Z' }),
  [webview, moon],
);
assert.deepEqual(await search('absent'), []);
for (const [filterKey, query] of [
  ['author', 'An'],
  ['tags', 'Phiêu'],
])
  assert.equal(
    (await source.filterSuggestions({ filterKey, query })).suggestions.length,
    1,
  );
assert.equal((await source.details({ path: sky })).layout, 'flat');
assert.equal((await source.details({ path: sea })).chapters[1].page, 'Tập 2');
const page = await source.getChapterPage({ path: moon, page: 2 });
assert.equal(page.chapters[0].contentType, 'video');
assert.equal((await source.details({ path: moon })).totalPages, 3);
assert.equal(
  (await source.resolveUrl({ path: sky, kind: 'work' })).url,
  plugin.baseUrl + '/book' + sky,
);

const session = await runtime.call('host.sessionBegin', { id });
const set = (storageKey, value) =>
  runtime.call('plugin.settingSet', { id, storageKey, value }, session);
const chapter = (work, n) =>
  runtime.call('plugin.chapter', { id, work, path: work + '/' + n }, session);
assert.equal((await chapter(sky, 1)).contentType, 'novel');
const locked = await chapter(sky, 2);
assert(locked.state === 'checkpoint' && locked.noCache && locked.noPrefetch);
await set('code', 'V3');
assert.equal((await chapter(sky, 2)).state, 'ready');
assert.equal((await chapter(sea, 1)).origin, 'https://media.example.invalid');
assert.equal((await chapter(sea, 2)).contentType, 'mixed');
assert.equal((await chapter(moon, 2)).state, 'checkpoint');
await set('clip', 'https://media.example.invalid/clip.mp4?a=1&b=2');
assert.match(
  (await chapter(moon, 2)).html,
  /video-file.*clip\.mp4\?a=1&amp;b=2/,
);
assert.equal(requests + reads, 0);
await set('early', true);
await set('remote', true);
const remote = await chapter(sky, 1);
assert.equal(requests, 1);
assert.equal(reads, 1);
assert.match(remote.html, /&lt;em&gt;offline&lt;\/em&gt;/);
assert.match(remote.injectDocumentStartJavaScript, /nekoriTemplateStarted/);
await runtime.call('host.sessionEnd', { id, ...session });
await runtime.remove(id);
process.stdout.write(
  'Template V3: offline bundle, assets, input types, search, chapters and remote sample passed.\n',
);
