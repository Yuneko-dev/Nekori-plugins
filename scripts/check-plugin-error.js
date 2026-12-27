import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

import { build } from 'esbuild';

const bundle = await build({
  entryPoints: ['src/lib/plugin-check-validation.ts'],
  bundle: true,
  write: false,
  format: 'cjs',
  packages: 'external',
  platform: 'node',
  tsconfig: 'tsconfig.json',
});
const mod = { exports: {} };
Function(
  'require',
  'module',
  'exports',
  bundle.outputFiles[0].text,
)(createRequire(import.meta.url), mod, mod.exports);
const { classifyError } = mod.exports;

for (const status of [401, 403, 429, 503]) {
  assert.equal(
    classifyError(Object.assign(new Error('Request failed'), { status })),
    'blocked',
    String(status),
  );
}
for (const status of [400, 404, 500, 502]) {
  assert.equal(
    classifyError(Object.assign(new Error('Request failed'), { status })),
    'failed',
    String(status),
  );
}
for (const message of [
  'CHECK_BLOCKED interaction required',
  'Captcha required',
  'Cloudflare challenge',
  'Access denied',
  'Forbidden',
  'HTTP 403',
  'HTTP 429',
  'Robot detected',
  'Rate limit exceeded',
  'Login required',
  'Unauthorized',
  'Unauthorised',
  'Sign in',
]) {
  assert.equal(classifyError(new Error(message)), 'blocked', message);
  assert.equal(classifyError(message), 'blocked', message);
}
assert.equal(classifyError(new Error('plain error')), 'failed');
assert.equal(
  classifyError(Object.assign(new Error('plain error'), { status: '503' })),
  'failed',
);
console.log('Error.status and message classification passed.');
