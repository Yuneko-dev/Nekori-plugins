import { ipcMain } from 'electron';
import { customSession } from '../main';

// Commit only the exact normalized record whose scope the SDK checked.
ipcMain.handle(
  'cookie:set',
  async (_event, details: Electron.CookiesSetDetails) => {
    await customSession.cookies.set(details);
    return true;
  },
);

ipcMain.handle('cookie:get', async (_event, url: string) =>
  (await customSession.cookies.get({ url })).map(
    ({ name, value, domain, path, secure, httpOnly, hostOnly }) => ({
      name,
      value,
      domain,
      path,
      secure,
      httpOnly,
      hostOnly,
    }),
  ),
);
ipcMain.handle('cookie:flush', () => customSession.cookies.flushStore());
