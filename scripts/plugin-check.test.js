import assert from 'node:assert/strict';
import test from 'node:test';

import {
  classifyError,
  validateChapter,
} from '../src/lib/plugin-check-validation.ts';
import { changedIds, verdict } from './plugin-live-check.js';

test('classify HTTP errors and challenge messages', () => {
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
});

test('accept readable chapters and distinguish empty content from blocks', () => {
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
});

test('PR checks select changed active sources once, including nested modules', () => {
  const active = [
    { dir: 'plugins/english/Book', plugin: { id: 'book.one' } },
    { dir: 'plugins/english/Books', plugin: { id: 'book.two' } },
  ];
  assert.deepEqual(
    changedIds(active, [
      'plugins/english/Books/parser.ts',
      'plugins/english/Books/webview/index.js',
      'plugins/english/Book/README.md',
      'plugins/english/broken_Old/index.ts',
      'plugins/multisrc/demo/template.ts',
    ]),
    ['book.two'],
  );
});

test('network problems are inconclusive unless a method also fails', () => {
  const check = (...states) =>
    verdict({
      status: 'needs_attention',
      methods: states.map(status => ({ status })),
    });
  assert.equal(
    verdict({ status: 'passed', methods: [{ status: 'passed' }] }),
    'PASS',
  );
  for (const status of ['timeout', 'network_error', 'blocked']) {
    assert.equal(check(status, 'skipped'), 'INCONCLUSIVE');
    assert.equal(check(status, 'failed'), 'FAIL');
  }
  assert.equal(check('empty'), 'FAIL');
  assert.equal(check('skipped'), 'FAIL');
  assert.equal(check(), 'FAIL');
});
