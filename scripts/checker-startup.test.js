import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';

import { prepareCheckRunner } from '../electron/main/check-runner-startup.ts';

const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};
const tick = () => Promise.resolve();
const url = 'http://localhost/electron/checks/index.html';
function fixture() {
  const win = new EventEmitter();
  const contents = new EventEmitter();
  const imports = [];
  const navigations = [];
  const navigation = deferred();
  contents.executeJavaScript = script => {
    assert.match(script, /^import\('/);
    assert.doesNotMatch(script, /\.checkPlugin\(/);
    const pending = deferred();
    imports.push(pending);
    return pending.promise;
  };
  win.webContents = contents;
  win.loadURL = value => {
    navigations.push(value);
    return navigation.promise;
  };
  const controller = new AbortController();
  const ready = prepareCheckRunner(win, url, controller.signal);
  const start = (mainFrame = true, inPlace = false) =>
    contents.emit('did-start-navigation', {}, url, inPlace, mainFrame);
  const loaded = () => contents.emit('did-finish-load');
  const clean = () => {
    for (const event of [
      'did-start-navigation',
      'did-finish-load',
      'render-process-gone',
    ])
      assert.equal(contents.listenerCount(event), 0, event);
    assert.equal(win.listenerCount('closed'), 0);
  };
  return {
    win,
    contents,
    imports,
    navigations,
    navigation,
    controller,
    ready,
    start,
    loaded,
    clean,
  };
}

test('checker startup: a cold-cache reload replaces the abandoned import, not the plugin invocation', async () => {
  const f = fixture();
  assert.deepEqual(f.navigations, [url]);
  f.start();
  f.loaded();
  await tick();
  assert.equal(f.imports.length, 1);
  // Simulate Vite reload while the old executeJavaScript promise never settles.
  f.start();
  f.loaded();
  await tick();
  assert.equal(f.imports.length, 2);
  f.imports[1].resolve();
  await f.ready;
  f.clean();
  // A late failure from the old document is handled and cannot undo readiness.
  f.imports[0].reject(new Error('Old context destroyed'));
  await tick();
});

test('checker startup: only the current document can report success', async () => {
  const f = fixture();
  f.start();
  f.loaded();
  await tick();
  f.start();
  let ready = false;
  void f.ready.then(() => {
    ready = true;
  });
  f.imports[0].resolve();
  await tick();
  await tick();
  assert.equal(ready, false);
  f.loaded();
  await tick();
  f.imports[1].resolve();
  await f.ready;
  f.clean();
});

test('checker startup: iframe and in-place navigation do not discard a valid import', async () => {
  const f = fixture();
  f.start();
  f.loaded();
  await tick();
  f.start(false);
  f.start(true, true);
  f.imports[0].resolve();
  await f.ready;
  assert.equal(f.imports.length, 1);
  f.clean();
});

test('checker startup: module and navigation failures still fail instead of retrying plugin work', async () => {
  const module = fixture();
  module.loaded();
  await tick();
  module.imports[0].reject(new Error('Broken module'));
  await assert.rejects(module.ready, /Broken module/);
  module.clean();
  const navigation = fixture();
  navigation.navigation.reject(new Error('Page unavailable'));
  await assert.rejects(navigation.ready, /Page unavailable/);
  navigation.clean();
});

test('checker startup: a replaced initial loadURL can abort without failing the new document', async () => {
  const f = fixture();
  f.start();
  f.start();
  f.navigation.reject(
    Object.assign(new Error('Aborted navigation'), { code: 'ERR_ABORTED' }),
  );
  f.loaded();
  await tick();
  f.imports[0].resolve();
  await f.ready;
  f.clean();
});

test('checker startup: cancellation, window closure and renderer crash release listeners', async () => {
  for (const failure of ['abort', 'closed', 'crashed']) {
    const f = fixture();
    f.loaded();
    await tick();
    if (failure === 'abort') f.controller.abort();
    else if (failure === 'closed') f.win.emit('closed');
    else f.contents.emit('render-process-gone', {}, { reason: 'crashed' });
    await assert.rejects(f.ready, /cancelled|closed|exited/);
    f.clean();
    f.imports[0].resolve();
    await tick();
  }
});
