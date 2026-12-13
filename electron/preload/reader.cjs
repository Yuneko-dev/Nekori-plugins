'use strict';
/* global process */
// Electron preloads execute as CommonJS.
// eslint-disable-next-line @typescript-eslint/no-var-requires, no-undef
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('readerDev', {
  refetch: () => ipcRenderer.invoke('preview:refetch'),
  copy: text => ipcRenderer.invoke('preview:copy', text),
});

if (process.isMainFrame) {
  // Run synchronously before the parser, in the same world as chapter JavaScript.
  // This channel is private to the preload; readerDev never exposes raw IPC or eval.
  const source = ipcRenderer.sendSync('preview:document-start');
  if (typeof source === 'string') {
    contextBridge.executeInMainWorld({
      func: code => {
        (0, eval)(code);
      },
      args: [source],
    });
  }
}
