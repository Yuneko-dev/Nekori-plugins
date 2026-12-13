import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import process from 'node:process';

const { nekoriRevisions } = JSON.parse(readFileSync('package.json', 'utf8'));
for (const [directory, expected] of [
  ['.nekori/api', nekoriRevisions.api],
  ['.nekori/reader', nekoriRevisions.reader],
]) {
  if (directory === '.nekori/api' && process.env.NEKORI_LOCAL_API === '1') {
    if (process.env.NEKORI_DEV_SUBSET !== '1' || process.env.CI)
      throw new Error('Local API edits are only supported by dev:local-api.');
    console.warn(
      'Using explicitly selected local NekoriAPI edits; release pin is unchanged.',
    );
    continue;
  }
  if (!existsSync(resolve(directory, '.git')))
    throw new Error('Missing ' + directory + '. Run npm run setup.');
  const git = (...args) =>
    execFileSync('git', ['-C', directory, ...args], {
      encoding: 'utf8',
    }).trim();
  if (
    git('rev-parse', 'HEAD') !== expected ||
    git('status', '--porcelain', '--untracked-files=normal')
  )
    throw new Error(
      'Save any edits in ' +
        directory +
        ', check out ' +
        expected +
        ' and rebuild (see README.md).',
    );
}

const api = 'node_modules/@nekori/api';
const identity = 'react-native/core-identity';
if (
  !existsSync(resolve(api, 'dist', identity + '.js')) ||
  realpathSync(api) !== realpathSync('.nekori/api/packages/api')
)
  throw new Error('Run npm run setup to install the pinned NekoriAPI.');
const { runtimeIdentity } = await import(
  '../node_modules/@nekori/api/dist/react-native/core-identity.js'
);
if (
  !readFileSync(resolve(api, 'src', identity + '.ts'), 'utf8').includes(
    runtimeIdentity.sdkFingerprint,
  )
)
  throw new Error('Rebuild NekoriAPI with npm run setup:api.');

const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'));
const reader = lock.packages['node_modules/@nekori/reader'];
const tar = reader.resolved.slice('file:'.length);
if (
  !existsSync(tar) ||
  'sha512-' +
    createHash('sha512').update(readFileSync(tar)).digest('base64') !==
    reader.integrity
)
  throw new Error('Run npm run setup to repack the pinned NekoriReader.');

// Compare the actual files used by build-reader-client.js, not npm's hidden cache.
for (const file of [
  'index.js',
  'styles/reader.css',
  'vendor/hls.min.js',
  'vendor/videojs.min.js',
]) {
  const built = resolve('.nekori/reader/dist', file);
  const installed = resolve('node_modules/@nekori/reader/dist', file);
  if (
    !existsSync(built) ||
    !existsSync(installed) ||
    !readFileSync(installed).equals(readFileSync(built))
  )
    throw new Error(
      'Run npm run setup to rebuild and install the pinned NekoriReader.',
    );
}
