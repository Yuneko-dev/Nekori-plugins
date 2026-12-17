import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import process from 'node:process';

import { build } from 'esbuild';

const output = resolve('.js/webview-check');
mkdirSync(output, { recursive: true });
await build({
  entryPoints: ['scripts/fixtures/webview-check.ts'],
  outfile: resolve(output, 'check.cjs'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  external: ['electron', 'esbuild'],
});
const env = { ...process.env, NEKORI_WEBVIEW_CHECK: output };
delete env.ELECTRON_RUN_AS_NODE;
const code = await new Promise((resolveCode, reject) => {
  const child = spawn(
    createRequire(import.meta.url)('electron'),
    [resolve(output, 'check.cjs')],
    { env, stdio: 'inherit', windowsHide: true, timeout: 90000 },
  );
  child.once('error', reject);
  child.once('exit', resolveCode);
});
assert.equal(code, 0, 'Electron WebView integration failed');
