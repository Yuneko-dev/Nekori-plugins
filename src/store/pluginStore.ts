import { createDevHost, type DevEntry, type DevSource } from '@/lib/v3-host';
import plugins, { readBundle } from '@/provider/plugin-registry';

import type { StoreCreator } from '.';

export type PluginStore = {
  pluginItem?: DevEntry;
  plugin?: DevSource;
  pluginError?: string;
  pluginLoading: boolean;
  selectPlugin(plugin: DevEntry, updateURL?: boolean): void;
};

export const PluginStore: StoreCreator<PluginStore> = set => {
  const host = createDevHost();
  let request = 0;
  let lane = Promise.resolve();

  function selectPlugin(pluginItem: DevEntry, updateURL = true) {
    const ticket = ++request;
    set({
      pluginItem,
      plugin: undefined,
      pluginError: undefined,
      pluginLoading: true,
    });
    if (updateURL) {
      const url = new URL(window.location.href);
      url.searchParams.set('plugin', pluginItem.id);
      window.history.pushState({}, '', url);
    }
    lane = lane
      .then(async () => {
        if (ticket !== request) return;
        await host.close();
        const code = await readBundle(pluginItem);
        if (ticket !== request) return;
        const plugin = await host.open(pluginItem, code);
        if (ticket === request) set({ plugin, pluginLoading: false });
      })
      .catch(error => {
        if (ticket === request)
          set({ pluginError: String(error), pluginLoading: false });
      });
  }

  const pluginId = new URLSearchParams(window.location.search).get('plugin');
  const initial = plugins.find(p => p.id === pluginId);
  if (initial)
    queueMicrotask(() => {
      if (!request) selectPlugin(initial, false);
    });
  return { selectPlugin, pluginLoading: Boolean(initial) };
};
