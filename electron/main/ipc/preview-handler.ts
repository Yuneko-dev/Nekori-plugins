import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BrowserWindow, clipboard, ipcMain } from 'electron';
import { customSession } from '../main.js';
import {
  loadPreviewDocument,
  type PreviewDocument,
} from '../preview-document.js';

type PreviewPayload = PreviewDocument & {
  pluginId: string;
  chapterPath: string;
  /** "Novel name - Chapter name". The document carries the same `<title>`. */
  title?: string;
};

let previewWindow: BrowserWindow | null = null;

ipcMain.handle('preview:open', async (event, payload: PreviewPayload) => {
  const { pluginId, chapterPath, title } = payload;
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

  await loadPreviewDocument(win, payload);
  return true;
});
