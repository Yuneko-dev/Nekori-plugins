import fs from 'node:fs';
import process from 'node:process';

import { normalizeCatalog } from '@nekori/api';

import { compiledPlugins, devSubset } from './plugin-build-utils.js';
import { catalogEntry, indexFile, releaseBase } from './v3-release.js';

if (process.argv.length > 2)
  throw new Error(
    'V3 manifests are complete snapshots, not incremental merges.',
  );
const base =
  process.env.USER_CONTENT_BASE?.replace(/\/+$/, '') || releaseBase();
const rows = compiledPlugins().map(entry => catalogEntry(entry, base));
normalizeCatalog({ entries: JSON.stringify(rows), allowEmpty: false });
fs.mkdirSync('.dist', { recursive: true });
fs.writeFileSync(indexFile, JSON.stringify(rows));
fs.writeFileSync('.dist/index.json', JSON.stringify(rows, null, 2) + '\n');
console.log(
  'Wrote ' +
    rows.length +
    ' V3 entries to ' +
    indexFile +
    (devSubset ? ' (development subset)' : ''),
);
