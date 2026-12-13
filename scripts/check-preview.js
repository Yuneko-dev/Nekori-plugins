import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
fs.mkdirSync(path.join(root, '.js'), { recursive: true });
const temp = fs.mkdtempSync(path.join(root, '.js', 'preview-check-'));
try {
  const entry = path.join(temp, 'check.cjs');
  await build({
    entryPoints: [path.join(root, 'scripts/fixtures/preview-check.ts')],
    outfile: entry,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    external: ['electron'],
  });
  const env = { ...process.env, NEKORI_PREVIEW_CHECK: temp };
  delete env.ELECTRON_RUN_AS_NODE;
  const code = await new Promise((resolve, reject) => {
    const child = spawn(createRequire(import.meta.url)('electron'), [entry], {
      cwd: root,
      env,
      stdio: 'inherit',
      windowsHide: true,
      timeout: 45000,
    });
    child.once('error', reject);
    child.once('exit', resolve);
  });
  assert.equal(code, 0, 'Electron preview regression failed');
} finally {
  // Only this run's exact mkdtemp child of .js is disposable.
  fs.rmSync(temp, {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 200,
  });
}
