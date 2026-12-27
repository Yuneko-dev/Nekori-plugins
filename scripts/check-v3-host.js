import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

import { build } from 'esbuild';

// Node host-contract smoke only. check-plugin-runner.js is the real Electron test.
const bundle = await build({
  entryPoints: ['src/lib/v3-host.ts'],
  bundle: true,
  write: false,
  format: 'cjs',
  packages: 'external',
  platform: 'node',
});
const module = { exports: {} };
const requests = [];
globalThis.window = {
  electronAPI: {
    async invoke(channel, ...args) {
      if (channel === 'settings:get-user-agent') return 'fixture';
      requests.push([channel, ...args]);
      if (channel === 'cookie:get') return [];
      if (channel === 'cookie:set') return true;
      if (channel === 'fetch:request')
        return { status: 200, url: args[0], headers: {}, body: btoa('ok') };
      throw new Error('Unexpected channel: ' + channel);
    },
  },
};
Function(
  'require',
  'module',
  'exports',
  bundle.outputFiles[0].text,
)(createRequire(import.meta.url), module, module.exports);
const { createDevHost } = module.exports;
const data = new Map();
const store = {
  getItem: key => data.get(key),
  setItem: (key, item) => data.set(key, item),
};
const entry = {
  id: 'fixture',
  lang: 'English',
  apiVersion: 3,
  entry: '/.js/plugins/test/demo.js',
  assets: { icon: 'src/fixture/icon.png' },
};
const code = `
const {definePlugin, NekoriEvents} = require('@nekori/api/plugin');
const cookies = require('@nekori/cookie');
for (const name of [
  '@libs/fetch', '@libs/storage', '@libs/novelStatus', '@libs/filterInputs',
  '@libs/defaultCover', '@libs/aes', '@libs/utils', '@libs/isAbsoluteUrl',
  '@libs/pluginError', '@libs/webview', '@nekori/aes', '@nekori/pluginMetadata',
  '@nekori/plugin',
]) {
  if (require(name) !== undefined) throw new Error('Unexpected V3 module: ' + name);
}
const sdk = require('@nekori/api/plugin');
for (const name of ['PluginError', 'createPluginError', 'httpError', 'checkResponse',
  'isPluginError', 'isChallengeHtml', 'assertNoChallenge']) {
  if (name in sdk) throw new Error('Unexpected SDK helper: ' + name);
}
module.exports.default = definePlugin({
  id:'fixture', apiVersion:3, version:'1.0.0', name:'Fixture', assets:{icon:'icon.png'},
  baseUrl:'https://example.org', hostPermissions:[],
  resolveBaseUrl: async ({settings}) => settings.address,
  rateLimits: ({baseUrl, settings}) => {
    if (baseUrl !== settings.address) throw new Error('Unexpected rate limit origin');
    return [{ permits: 1, match: url => {
      if (url.pathname === '/reject') throw new Error('Rule rejected request');
      return url.pathname === '/x' ? 1 : 0;
    }}];
  },
  getSettings: () => [
    {type:'text',key:'address',label:'Base',defaultValue:'https://b.example.org'},
    {type:'text',key:'session',label:'Session',defaultValue:'',persistence:'session'},
    {type:'text',key:'edition',label:'Edition',defaultValue:'',persistence:'until-update'},
  ],
  renderHomepage: () => [{type:'popular'}],
  async search({ctx,query}) {
    if (query === 'fetch') await ctx.fetch('https://elsewhere.test/x');
    else if (query === 'reject') await ctx.fetch('https://elsewhere.test/reject');
    else if (query === 'write') await cookies.setFromResponse(ctx.baseUrl, 'test=a; Domain=bad.test; Path=/');
    else if (query === 'allowed') await cookies.set(ctx.baseUrl, {name:'test',value:'a',path:'/'});
    else await cookies.get(query);
    return {items:[],hasNextPage:false};
  },
  details: ({path}) => ({title:'Test',path,layout:'flat',chapters:[]}),
  chapter: ({path}) => ({state:'ready',origin:path,injectDocumentStartJavaScript:'window.fixture = true;'}),
}, events => { events.handle(NekoriEvents.HomepageAction, () => ({items:[],hasNextPage:false})); });
`;
const host = createDevHost(store);
await assert.rejects(
  host.open(entry, "module.exports.default={id:'fixture',minApiVersion:2}"),
  /Unsupported plugin API version/,
);
const first = await host.open(entry, code);
assert.equal(first.assets.icon, entry.assets.icon);
const search = query => first.search({ query, page: 1 });
// Android and the developer host currently keep host-permission controls off.
await search('https://bad.test/');
assert.equal(
  (await first.chapter({ path: 'https://bad.test', work: 'work' })).origin,
  'https://bad.test',
);
const chapter = await first.chapter({ path: 'https://bad.test', work: 'work' });
assert.equal(chapter.html, '');
assert.equal(chapter.injectDocumentStartJavaScript, 'window.fixture = true;');
// Invalid cookie scope still fails independently of hostPermissions.
await assert.rejects(search('write'));
assert.equal(requests.length, 1);
await search('https://example.org/');
await search('https://b.example.org/');
await search('allowed');
await search('fetch');
await assert.rejects(search('reject'), /Rule rejected request/);
assert.deepEqual(
  requests.map(([name]) => name),
  ['cookie:get', 'cookie:get', 'cookie:get', 'cookie:set', 'fetch:request'],
);
assert.equal(requests[3][1].name, 'test');
assert.equal(requests[4][1], 'https://elsewhere.test/x');
for (const [storageKey, value] of [
  ['session', 'temporary'],
  ['edition', 'accepted'],
  ['address', 'https://c.example.org'],
])
  await first.settingSet({ storageKey, value });
assert.equal((await first.settings()).values.session, 'temporary');
assert.equal(first.baseUrl, 'https://b.example.org');
const reloaded = await host.open(entry, code);
await assert.rejects(first.homepage());
assert.equal(reloaded.baseUrl, 'https://c.example.org');
assert.equal((await reloaded.settings()).values.session, '');
assert.equal((await reloaded.settings()).values.edition, 'accepted');
await reloaded.search({ query: 'https://b.example.org/', page: 1 });
await host.close();
await assert.rejects(reloaded.search({ query: 'https://bad.test/', page: 1 }));
const cold = createDevHost(store);
const updated = await cold.open(entry, code + '\n// changed artifact');
assert.equal((await updated.settings()).values.edition, '');
assert.equal(updated.baseUrl, 'https://c.example.org');
await cold.close();
console.log('V3 host smoke passed (Node with mocked Electron IPC).');
