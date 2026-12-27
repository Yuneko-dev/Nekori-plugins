import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import process from 'node:process';

import { checkRevisions } from './prepare-nekori.js';

const localApi = process.env.NEKORI_LOCAL_API === '1';
if (localApi) {
  if (process.env.NEKORI_DEV_SUBSET !== '1' || process.env.CI)
    throw new Error('Local API edits are only supported by dev:local-api.');
  console.warn(
    'Using explicitly selected local NekoriAPI edits; release pin is unchanged.',
  );
}
const sync = process.argv.includes('--sync') && !process.env.CI && !localApi;
const changed = checkRevisions(sync, localApi);
const npm = (...args) =>
  execFileSync(process.execPath, [process.env.npm_execpath, ...args], {
    stdio: 'inherit',
  });

const api = 'node_modules/@nekori/api';
const source = '.nekori/api/packages/api';
const identity = 'react-native/core-identity';
function apiBuilt() {
  if (
    !['index', 'sdk', identity].every(name =>
      existsSync(resolve(source, 'dist', name + '.js')),
    )
  )
    return false;
  const fingerprint = readFileSync(
    resolve(source, 'dist', identity + '.js'),
    'utf8',
  ).match(/sdkFingerprint:\s*'([a-f0-9]{64})'/)?.[1];
  return (
    fingerprint &&
    readFileSync(resolve(source, 'src', identity + '.ts'), 'utf8').includes(
      fingerprint,
    )
  );
}

const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'));
const reader = lock.packages['node_modules/@nekori/reader'];
const tar = reader.resolved.slice('file:'.length);
function readerPacked() {
  return (
    existsSync(tar) &&
    'sha512-' +
      createHash('sha512').update(readFileSync(tar)).digest('base64') ===
      reader.integrity
  );
}

// Compare the actual files used by build-reader-client.js, not npm's hidden cache.
function readerInstalled() {
  return [
    'index.js',
    'styles/reader.css',
    'vendor/hls.min.js',
    'vendor/videojs.min.js',
  ].every(file => {
    const built = resolve('.nekori/reader/dist', file);
    const installed = resolve('node_modules/@nekori/reader/dist', file);
    return (
      existsSync(built) &&
      existsSync(installed) &&
      readFileSync(installed).equals(readFileSync(built))
    );
  });
}

if (sync && (changed.includes('api') || !apiBuilt())) npm('run', 'setup:api');
if (!apiBuilt()) throw new Error('Rebuild NekoriAPI with npm run setup:api.');

if (
  sync &&
  (changed.includes('reader') || !readerPacked() || !readerInstalled())
)
  npm('run', 'setup:reader');
if (!readerPacked())
  throw new Error(
    'NekoriReader archive does not match package-lock.json. Check the reader pin and lockfile.',
  );
if (sync && !readerInstalled()) npm('ci');
if (!readerInstalled())
  throw new Error(
    'Run npm run setup to rebuild and install the pinned NekoriReader.',
  );

if (sync && !existsSync(api)) await import('./link-nekori-api.js');
if (!existsSync(api) || realpathSync(api) !== realpathSync(source))
  throw new Error('Run npm run setup to install the pinned NekoriAPI.');
if (sync && changed.length) checkRevisions(false);
