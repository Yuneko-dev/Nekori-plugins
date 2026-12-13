import type { BrowserWindow, IpcMainEvent } from 'electron';

export type PreviewDocument = {
  html: string;
  baseUrl?: string;
  injectDocumentStartJavaScript?: string;
};

/** Install the private preload handoff before navigating the chapter's own window. */
export async function loadPreviewDocument(
  win: BrowserWindow,
  { html, baseUrl, injectDocumentStartJavaScript }: PreviewDocument,
): Promise<void> {
  const documentUrl =
    'data:text/html;charset=utf-8,' + encodeURIComponent(html);
  // The listener and script belong to this WebContents, never a session-wide preload.
  // sendSync is intentional: an async IPC reply would let HTML scripts execute first.
  win.webContents.ipc.on('preview:document-start', (event: IpcMainEvent) => {
    event.returnValue =
      event.senderFrame === win.webContents.mainFrame &&
      event.senderFrame.url === documentUrl
        ? injectDocumentStartJavaScript ?? null
        : null;
  });
  const base = baseUrl
    ? baseUrl.endsWith('/')
      ? baseUrl
      : baseUrl + '/'
    : undefined;
  try {
    await win.loadURL(documentUrl, { baseURLForDataURL: base });
  } catch (error) {
    if (!win.isDestroyed()) win.destroy();
    throw error;
  }
}
