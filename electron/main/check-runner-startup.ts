import type { BrowserWindow, Event as ElectronEvent } from 'electron';

/**
 * A cold Vite dependency optimization can reload the page while import() is
 * pending. Only repeat module loading in the new document, never plugin calls.
 */
export function prepareCheckRunner(
  win: BrowserWindow,
  url: string,
  signal: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const contents = win.webContents;
    let generation = 0;
    let settled = false;
    const finish = (error?: unknown) => {
      if (settled) return;
      settled = true;
      contents.removeListener('did-start-navigation', navigating);
      contents.removeListener('did-finish-load', loaded);
      contents.removeListener('render-process-gone', crashed);
      win.removeListener('closed', closed);
      signal.removeEventListener('abort', aborted);
      if (error === undefined) resolve();
      else reject(error);
    };
    const navigating = (
      _event: ElectronEvent,
      _url: string,
      inPlace: boolean,
      mainFrame: boolean,
    ) => {
      if (mainFrame && !inPlace) generation++;
    };
    const loaded = () => {
      const current = ++generation;
      void Promise.resolve()
        .then(() => {
          if (settled || current !== generation) return;
          return contents.executeJavaScript(
            "import('/src/lib/plugin-check-runner.ts').then(m => { window.__nekoriCheckPlugin = m.checkPlugin; })",
          );
        })
        .then(
          () => {
            if (current === generation) finish();
          },
          error => {
            if (current === generation) finish(error);
          },
        );
    };
    const aborted = () => finish(new Error('Checker startup cancelled'));
    const closed = () =>
      finish(new Error('Checker window closed during startup'));
    const crashed = () =>
      finish(new Error('Checker renderer exited during startup'));
    if (signal.aborted) {
      aborted();
      return;
    }
    contents.on('did-start-navigation', navigating);
    contents.on('did-finish-load', loaded);
    contents.on('render-process-gone', crashed);
    win.once('closed', closed);
    signal.addEventListener('abort', aborted, { once: true });
    void win.loadURL(url).catch(error => {
      // A replacement navigation may abort loadURL for the original document.
      if (error?.code === 'ERR_ABORTED' && generation > 1) return;
      finish(error);
    });
  });
}
