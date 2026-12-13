'use strict';

// eslint-disable-next-line
const { contextBridge, ipcRenderer } = require('electron');

const ALLOWED_CHANNELS = [
  'fetch:request',
  'fetch:abort',
  'cloudflare:solve',
  'cloudflare:solve-turnstile',
  'cookie:set',
  'cookie:get',
  'cookie:flush',
  'settings:get',
  'settings:set',
  'settings:get-user-agent',
  'preview:open',
  'webview:open',
  'webview:command',
  'webview:close',
];

// Main -> renderer pushes the renderer is allowed to subscribe to.
const ALLOWED_EVENTS = ['preview:refetch', 'webview:closed'];

contextBridge.exposeInMainWorld('electronAPI', {
  invoke: (channel, ...args) => {
    if (ALLOWED_CHANNELS.includes(channel)) {
      return ipcRenderer.invoke(channel, ...args);
    }
    return Promise.reject(new Error(`Channel "${channel}" not allowed`));
  },
  on: (channel, listener) => {
    if (!ALLOWED_EVENTS.includes(channel)) return () => {};
    const wrapped = (_event, ...args) => listener(...args);
    ipcRenderer.on(channel, wrapped);
    return () => ipcRenderer.removeListener(channel, wrapped);
  },
});
