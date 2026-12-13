import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import vm from 'node:vm';

import { normalizeCatalog } from '@nekori/api';
import { resolveAssetOutputPath } from '@nekori/api/plugin';

import { planAssets } from './build-webviews.js';
import {
  compiledPlugins,
  devSubset,
  pluginEntries,
  staticPath,
} from './plugin-build-utils.js';
import { catalogEntry, indexFile, releaseBase } from './v3-release.js';

assert.equal(resolveAssetOutputPath('demo', 'icon.png'), 'src/demo/icon.png');
assert.equal(
  resolveAssetOutputPath('demo', 'src/old/icon.png'),
  'src/old/icon.png',
);
for (const invalid of [
  '../escape.png',
  '/absolute.png',
  'C:/absolute.png',
  'nested\\asset.png',
  'https://example.test/a.png',
  'asset?query',
  'asset#fragment',
  'asset:scheme',
  'nested//a.png',
])
  assert.throws(() => staticPath(invalid));

const plugins = compiledPlugins();
const files = pluginEntries();
if (!devSubset) assert.equal(plugins.length, files.length);
const devList = JSON.parse(fs.readFileSync('.js/entries.json', 'utf8'));
assert.deepEqual(
  devList,
  JSON.parse(
    JSON.stringify(
      plugins.map(({ plugin, file }) => ({ ...plugin, entry: '/' + file })),
    ),
  ),
);
const sample = plugins[0];
assert.throws(() => planAssets([sample, sample]), /asset collision/);
assert.throws(
  () =>
    planAssets([
      {
        ...sample,
        plugin: {
          ...sample.plugin,
          assets: { ...sample.plugin.assets, icon: 'missing-icon.png' },
        },
      },
    ]),
  /missing icon source/,
);
const assets = planAssets(plugins);
for (const { field, source, destination } of assets) {
  assert(fs.statSync(destination).isFile(), 'Missing asset: ' + destination);
  if (field === 'customJS')
    new vm.Script(fs.readFileSync(destination, 'utf8'), {
      filename: destination,
    });
  else
    assert.deepEqual(
      fs.readFileSync(destination),
      fs.readFileSync(source),
      'Asset mismatch: ' + path.basename(source),
    );
}
const rows = JSON.parse(fs.readFileSync(indexFile, 'utf8'));
assert.deepEqual(rows, JSON.parse(fs.readFileSync('.dist/index.json', 'utf8')));
assert.equal(
  normalizeCatalog({ entries: rows, allowEmpty: false }).items.length,
  plugins.length,
);
const base =
  process.env.USER_CONTENT_BASE?.replace(/\/+$/, '') || releaseBase();
assert.deepEqual(
  rows,
  JSON.parse(JSON.stringify(plugins.map(item => catalogEntry(item, base)))),
);
console.log(
  'Verified ' + rows.length + ' V3 bundles and ' + assets.length + ' assets.',
);
