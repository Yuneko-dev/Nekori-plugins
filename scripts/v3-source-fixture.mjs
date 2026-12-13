import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { init } from '@nekori/api';
import { build } from 'esbuild';
import process from 'node:process';
import { join } from 'node:path';
import { URL } from 'node:url';

// Exercise exactly the built files. No site or platform APIs are contacted.
const require = createRequire(import.meta.url);
const { Response } = globalThis;
const host = await build({
  stdin: {
    contents: `export * as pluginError from './src/libs/pluginError';
      export * as utils from './src/libs/utils';
      export * as urls from './src/libs/isAbsoluteUrl';
      export * as nekoriUtils from './src/nekori/utils';`,
    resolveDir: process.cwd(),
  },
  format: 'cjs',
  platform: 'node',
  bundle: true,
  packages: 'external',
  tsconfig: 'tsconfig.json',
  write: false,
});
const mod = { exports: {} };
Function(
  'require',
  'module',
  'exports',
  host.outputFiles[0].text,
)(require, mod, mod.exports);
const modules = {
  cheerio: require('cheerio'),
  'node-html-markdown': require('node-html-markdown'),
  '@libs/pluginError': mod.exports.pluginError,
  '@libs/isAbsoluteUrl': mod.exports.urls,
  '@libs/utils': mod.exports.utils,
  '@nekori/utils': mod.exports.nekoriUtils,
};
export const popular = { type: 'popular' };
export const latest = { type: 'latest' };
export async function fixture(name, id, actions, routes, extraModules = {}) {
  const requests = [];
  const api = init({
    v3Only: true,
    modules:
      typeof extraModules === 'function'
        ? scope => ({ ...modules, ...extraModules(scope) })
        : { ...modules, ...extraModules },
    warn: message => assert.fail(message),
    fetch: async (input, init) => {
      const url = new URL(input);
      requests.push(url);
      const body = routes[url.pathname];
      assert.notEqual(body, undefined, 'Unexpected request: ' + url);
      const result = typeof body === 'function' ? await body(url, init) : body;
      return result instanceof Response ? result : new Response(result);
    },
  });
  const file = process.env.NEKORI_TEST_PLUGIN_DIR
    ? join(process.env.NEKORI_TEST_PLUGIN_DIR, name + '.js')
    : new URL('../.js/plugins/' + name + '.js', import.meta.url);
  const code = readFileSync(file, 'utf8');
  const load = () =>
    api.load(id, code, id, true, { languageDirectory: name.split('/')[0] });
  const plugin = await load();
  assert.equal(plugin.metadata.apiVersion, 3);
  assert.equal(plugin.metadata.id, id);
  assert.deepEqual(
    (await plugin.homepage()).map(action => action.type),
    actions.map(action => action.type),
  );
  return { plugin, requests, load };
}
