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
});
const module = { exports: {} };
Function(
  'require',
  'module',
  'exports',
  bundle.outputFiles[0].text,
)(createRequire(import.meta.url), module, module.exports);
const { validateChapter, classifyError } = module.exports;
assert.throws(() => validateChapter('<p>Legacy</p>'), /V3/);
assert.equal(
  validateChapter({
    state: 'ready',
    contentType: 'video',
    html: '<meta name="nekori-video-url">',
  }),
  '<meta name="nekori-video-url">',
);
assert.throws(() => validateChapter({ state: 'ready', html: '' }), /empty/);
assert.equal(
  validateChapter({
    state: 'ready',
    injectDocumentStartJavaScript: 'window.produce = true;',
  }),
  '',
);
for (const input of [
  {
    state: 'checkpoint',
    message: 'Verify token',
    noCache: true,
    noPrefetch: true,
  },
  { state: 'ready', html: '<title>Just a moment</title>' },
]) {
  assert.throws(
    () => validateChapter(input),
    error => classifyError(error) === 'blocked',
  );
}
console.log('V3 chapter response regressions passed.');
