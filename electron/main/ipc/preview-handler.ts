import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BrowserWindow, clipboard, ipcMain } from 'electron';
import { customSession } from '../main.js';

type PreviewPayload = {
  pluginId: string;
  chapterPath: string;
  /** Full chapter document, already assembled by the renderer. */
  html: string;
  /** "Novel name - Chapter name". The document carries the same `<title>`. */
  title?: string;
  /** Validated chapter origin or resolved base URL — mirrors react-native-webview's `source.baseUrl`. */
  baseUrl?: string;
};

let previewWindow: BrowserWindow | null = null;

ipcMain.handle('preview:open', (event, payload: PreviewPayload) => {
  const { pluginId, chapterPath, html, title, baseUrl } = payload;
  const sender = event.sender;

  if (previewWindow && !previewWindow.isDestroyed()) previewWindow.destroy();

  previewWindow = new BrowserWindow({
    width: 900,
    height: 1000,
    // Shown until the document's own <title> takes over.
    title: title || 'Chapter Preview',
    webPreferences: {
      session: customSession,
      preload: process.env.VITE_DEV_SERVER_URL
        ? path.resolve(
            path.dirname(fileURLToPath(import.meta.url)),
            '../../preload/reader.cjs',
          )
        : path.resolve(
            path.dirname(fileURLToPath(import.meta.url)),
            '../preload/reader.cjs',
          ),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      // Dev playground: the real reader runs the chapter at the plugin's own
      // origin, so custom JS may fetch the site directly. Keeping Chromium's
      // CORS on would block what works in the app.
      webSecurity: false,
    },
  });

  const win = previewWindow;

  // `baseURLForDataURL` is Electron's equivalent of the WebView `baseUrl`:
  // relative URLs in the chapter resolve against the plugin site.
  // ponytail: data: URL caps out around a couple of MB; swap to a
  // protocol.handle route if a chapter ever exceeds it.
  const base = baseUrl
    ? baseUrl.endsWith('/')
      ? baseUrl
      : baseUrl + '/'
    : undefined;

  win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html), {
    baseURLForDataURL: base,
  });

  const refetch = (request: Electron.IpcMainInvokeEvent) => {
    if (request.sender !== win.webContents)
      throw new Error('Invalid reader sender');
    sender.send('preview:refetch', { pluginId, chapterPath });
  };
  ipcMain.removeHandler('preview:refetch');
  ipcMain.handle('preview:refetch', refetch);
  ipcMain.removeHandler('preview:copy');
  ipcMain.handle('preview:copy', (request, text: unknown) => {
    if (request.sender !== win.webContents || typeof text !== 'string')
      throw new Error('Invalid clipboard request');
    clipboard.writeText(text);
  });

  win.on('closed', () => {
    if (previewWindow === win) {
      ipcMain.removeHandler('preview:refetch');
      ipcMain.removeHandler('preview:copy');
    }
    if (previewWindow === win) previewWindow = null;
  });

  win.webContents.on('before-input-event', (_e, input) => {
    if (input.key === 'F12' && input.type === 'keyDown') {
      win.webContents.toggleDevTools();
    }
  });

  return true;
});
