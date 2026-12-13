import { ipcMain } from 'electron';
import { customSession } from '../main.js';
import { ElectronPluginWebView } from '../plugin-webview.js';

const owners = new Map<number, Map<string, ElectronPluginWebView>>();
ipcMain.handle('webview:open', async (event, id: string, options) => {
  let pages = owners.get(event.sender.id);
  if (!pages) {
    pages = new Map();
    owners.set(event.sender.id, pages);
    const owned = pages;
    event.sender.once('destroyed', () => {
      owned.forEach(page => page.close());
      owners.delete(event.sender.id);
    });
  }
  const owned = pages;
  if (owned.has(id) || owned.size >= 4)
    throw new Error('WEBVIEW_LIMIT: Invalid or excess WebView');
  const page = new ElectronPluginWebView(
    customSession,
    options,
    (code, message) => {
      owned.delete(id);
      page.close();
      if (!event.sender.isDestroyed())
        event.sender.send('webview:closed', { id, code, message });
    },
  );
  owned.set(id, page);
  try {
    await page.initialize();
  } catch (error) {
    owned.delete(id);
    page.close();
    throw error;
  }
});
ipcMain.handle('webview:command', (event, id, command) => {
  const page = owners.get(event.sender.id)?.get(id);
  if (!page) throw new Error('WEBVIEW_CLOSED: WebView has ended');
  return page.command(command);
});
ipcMain.handle('webview:close', (event, id) => {
  const pages = owners.get(event.sender.id);
  pages?.get(id)?.close();
  pages?.delete(id);
});
