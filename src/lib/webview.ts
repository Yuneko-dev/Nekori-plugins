import type { WebViewBackend } from '@nekori/api';

export const electronWebViewBackend: WebViewBackend = {
  open: (id, options) =>
    window.electronAPI!.invoke('webview:open', id, options),
  command: (id, command) =>
    window.electronAPI!.invoke('webview:command', id, command),
  close: id => window.electronAPI!.invoke('webview:close', id),
  onClosed(id, listener) {
    return window.electronAPI!.on!(
      'webview:closed',
      (event: { id: string; code: string; message: string }) => {
        if (event.id === id) listener(event.code, event.message);
      },
    );
  },
};
