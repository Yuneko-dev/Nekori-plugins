import assert from 'node:assert/strict';
import path from 'node:path';
import process from 'node:process';

import { app, BrowserWindow } from 'electron';

import { loadPreviewDocument } from '../../electron/main/preview-document';

app.setPath(
  'userData',
  path.join(process.env.NEKORI_PREVIEW_CHECK!, 'profile'),
);
app.setPath(
  'sessionData',
  path.join(process.env.NEKORI_PREVIEW_CHECK!, 'session'),
);
app.on('window-all-closed', () => {
  // Keep the test host alive between independent preview windows.
});
const windows = new Set<BrowserWindow>();
function createWindow() {
  const win = new BrowserWindow({
    show: false,
    webPreferences: {
      preload: path.resolve('electron/preload/reader.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webSecurity: false,
    },
  });
  win.webContents.on('preload-error', (_event, _file, error) => {
    console.error('Preload failed:', error);
    app.exit(1);
  });
  windows.add(win);
  return win;
}
const html = `<!DOCTYPE html><html><head><script>
window.observed = {
  before: window.start ?? null,
  marker: typeof marker === 'undefined' ? null : marker,
  order: [...(window.order ?? []), 'html'],
};
</script></head><body><p>Chapter</p>
<iframe srcdoc="<script>window.childObserved = typeof window.start;</script>"></iframe>
</body></html>`;
const script = `window.start = {
  state: document.readyState,
  head: !!document.head,
  body: !!document.body,
  node: typeof require,
  count: (window.start?.count ?? 0) + 1,
};
window.order = ['start'];
var marker = '</script>';
// A trailing line comment must not affect the host wrapper`;
const read = (win: BrowserWindow, expression: string) =>
  win.webContents.executeJavaScript(expression);

async function check() {
  const first = createWindow();
  await loadPreviewDocument(first, {
    html,
    baseUrl: 'https://chapter.example',
    injectDocumentStartJavaScript: script,
  });
  const expected = {
    before: {
      state: 'loading',
      head: false,
      body: false,
      node: 'undefined',
      count: 1,
    },
    marker: '</script>',
    order: ['start', 'html'],
  };
  assert.deepEqual(await read(first, 'window.observed'), expected);
  assert.equal(
    await read(first, 'window.frames[0].childObserved'),
    'undefined',
  );
  assert.equal(
    await read(first, 'typeof window.readerDev.refetch'),
    'function',
  );
  assert.equal(
    await read(first, 'document.baseURI'),
    'https://chapter.example/',
  );

  const loaded = new Promise<void>(resolve =>
    first.webContents.once('did-finish-load', () => resolve()),
  );
  first.webContents.reload();
  await loaded;
  assert.deepEqual(await read(first, 'window.observed'), expected);

  // A real navigation in the same WebContents must never inherit the chapter script.
  await first.loadURL(
    'data:text/html,<script>window.other = typeof window.start</script>',
  );
  assert.equal(await read(first, 'window.other'), 'undefined');
  first.destroy();

  const next = createWindow();
  await loadPreviewDocument(next, { html, baseUrl: 'https://next.example' });
  assert.equal((await read(next, 'window.observed')).before, null);
  next.destroy();

  const producer = createWindow();
  await loadPreviewDocument(producer, {
    html: '<!DOCTYPE html><html><body><main id="nekori-reader"></main></body></html>',
    injectDocumentStartJavaScript: `document.addEventListener('DOMContentLoaded', () => {
      document.querySelector('#nekori-reader').textContent = 'Produced chapter';
    });`,
  });
  assert.equal(
    await read(producer, 'document.querySelector("main").textContent'),
    'Produced chapter',
  );
  producer.destroy();
  console.log(
    'Electron preview document-start passed: before parser, main world, frame isolation, reload, navigation, replacement, script-only chapter.',
  );
}

const watchdog = setTimeout(() => {
  console.error('Electron preview check timed out');
  app.exit(1);
}, 30000);
app
  .whenReady()
  .then(check)
  .then(() => {
    clearTimeout(watchdog);
    for (const win of windows) if (!win.isDestroyed()) win.destroy();
    app.exit(0);
  })
  .catch(error => {
    console.error(error);
    app.exit(1);
  });
