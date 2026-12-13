import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

import { normalizeCatalog } from '@nekori/api';

import { planAssets } from './build-webviews.js';
import {
  compiledPlugins,
  devSubset,
  pluginEntries,
} from './plugin-build-utils.js';
import { catalogEntry, indexFile, releaseBranch } from './v3-release.js';

if (devSubset || process.env.USER_CONTENT_BASE)
  throw new Error('A development build cannot be released.');
const plugins = compiledPlugins();
assert.equal(plugins.length, pluginEntries().length);
const rows = JSON.parse(fs.readFileSync(indexFile, 'utf8'));
assert.deepEqual(
  rows,
  JSON.parse(JSON.stringify(plugins.map(item => catalogEntry(item)))),
);
normalizeCatalog({ entries: rows, allowEmpty: false });

// Never stage the checkout, old .dist files, V2 bundles, or unrelated static files.
const root = fs.realpathSync('.');
const destination = fs.mkdtempSync(path.resolve('.js/release-'));
const files = [
  indexFile,
  '.dist/index.json',
  ...plugins.map(({ file }) => file),
  ...planAssets(plugins).map(asset => path.relative('.', asset.destination)),
];
assert.deepEqual(rows, JSON.parse(fs.readFileSync('.dist/index.json', 'utf8')));
for (const file of files) {
  const relative = path.relative(root, fs.realpathSync(file));
  if (relative !== path.normalize(file) || !fs.lstatSync(file).isFile())
    throw new Error('Invalid release file: ' + file);
  const out = path.join(destination, relative);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.copyFileSync(file, out, fs.constants.COPYFILE_EXCL);
}
console.log(
  'Prepared ' +
    rows.length +
    ' V3 plugins for ' +
    releaseBranch +
    ' at ' +
    destination,
);
if (process.env.GITHUB_OUTPUT)
  fs.appendFileSync(
    process.env.GITHUB_OUTPUT,
    'directory=' + destination + '\nbranch=' + releaseBranch + '\n',
  );
