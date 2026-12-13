import * as pluginError from '@libs/pluginError';
import { init, type LoadedSource, type RuntimeMetadata } from '@nekori/api';
import {
  createStorageBindings,
  type StorageMutation,
} from '@nekori/api/react-native/storage';
import * as cheerio from 'cheerio';
import dayjs from 'dayjs';
import { Parser } from 'htmlparser2';
import * as markdown from 'node-html-markdown';
import * as urlencode from 'urlencode';

import * as aes from '@/lib/aes';
import { bytesToUtf8, isUrlAbsolute, utf8ToBytes } from '@/lib/utils';
import * as utils from '@/nekori/utils';

import { createFetchHelpers, electronFetch } from './fetch';
import { cookieBindings } from './v3-cookies';
import { electronWebViewBackend } from './webview';

export type DevEntry = Pick<
  RuntimeMetadata,
  'id' | 'name' | 'apiVersion' | 'version' | 'baseUrl' | 'hostPermissions'
> &
  Partial<Pick<RuntimeMetadata, 'defaultContentType' | 'contentWarning'>> & {
    readonly lang: string;
    readonly entry: string;
    readonly assets: NonNullable<RuntimeMetadata['assets']>;
  };
export type DevSource = LoadedSource & RuntimeMetadata;
type Persistence = Pick<Storage, 'getItem' | 'setItem'>;

function journal(store: Persistence) {
  const key = (id: string) => 'nekori.v3:' + id;
  const read = (id: string) =>
    store.getItem(key(id)) ??
    '{"database":{},"localStorage":"{}","sessionStorage":"{}"}';
  const storage = createStorageBindings({
    async loadPluginStorage(id) {
      return read(id);
    },
    async applyPluginStorageMutation(id, input) {
      const next = JSON.parse(read(id));
      for (const mutation of JSON.parse(input) as StorageMutation[]) {
        switch (mutation.type) {
          case 'clear':
            next.database = {};
            break;
          case 'delete':
            delete next.database[mutation.key];
            break;
          case 'set':
            Object.defineProperty(next.database, mutation.key, {
              value: mutation.value,
              enumerable: true,
              configurable: true,
            });
            break;
          case 'hostState':
            next.hostState = mutation.value;
            break;
          case 'webStorage':
            next.localStorage = mutation.localStorage;
            next.sessionStorage = mutation.sessionStorage;
            break;
        }
      }
      // Acknowledge the SDK journal only after the entire batch is durable.
      store.setItem(key(id), JSON.stringify(next));
    },
  });
  return {
    storage,
    predecessor: (id: string) =>
      JSON.parse(read(id)).hostState?.artifactId ?? null,
  };
}

/** One trusted local development host. Both the UI and the checker execute the same CommonJS bytes. */
export function createDevHost(store: Persistence = localStorage) {
  const { storage, predecessor } = journal(store);
  const runtime = init({
    webview: electronWebViewBackend,
    v3Only: true,
    // TODO(hostPermissions): match Android's locked-off control until the optional checks are ready.
    // This flag does not sandbox general fetch or Chromium networking.
    capabilities: {
      documentStartJavaScript: true,
      enforceHostPermissions: false,
    },
    storage,
    fetch: electronFetch,
    getUserAgent: utils.getUserAgent,
    modules: ({ createCookies, fetch }) => ({
      '@libs/fetch': createFetchHelpers(fetch),
      cheerio,
      dayjs,
      htmlparser2: { Parser },
      urlencode,
      'node-html-markdown': markdown,
      '@libs/pluginError': pluginError,
      '@libs/isAbsoluteUrl': { isUrlAbsolute },
      '@libs/utils': { bytesToUtf8, utf8ToBytes },
      '@nekori/utils': utils,
      '@nekori/aes': aes,
      '@nekori/cookie': createCookies(cookieBindings),
    }),
  });

  let current: string | undefined;
  async function close() {
    if (current) await runtime.remove(current);
    current = undefined;
  }
  async function open(entry: DevEntry, code: string): Promise<DevSource> {
    const { id, lang, assets } = entry;
    if (entry.apiVersion !== 3 || !entry.entry.endsWith('.js'))
      throw new Error('Expected a compiled V3 plugin');
    await close();
    const digest = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(code),
    );
    const artifactId = Array.from(new Uint8Array(digest), b =>
      b.toString(16).padStart(2, '0'),
    ).join('');
    current = id;
    try {
      const expectedArtifactId = predecessor(id);
      if (expectedArtifactId === artifactId) {
        await runtime.load(id, code, id, true, { language: lang, artifactId });
      } else {
        await runtime.call('host.activationCommit', {
          id,
          code,
          language: lang,
          artifactId,
          expectedArtifactId,
          transitionId: crypto.randomUUID(),
        });
      }
      const loaded = runtime.get(id);
      const metadata = Object.freeze({
        ...loaded.metadata,
        assets: Object.freeze({ ...assets }),
      });
      const { sessionId } = (await runtime.call('host.sessionBegin', {
        id,
      })) as { sessionId: string };
      // Derive operations from the canonical SDK handle; never pass caller-provided owner keys to RPC.
      const operations = Object.fromEntries(
        Object.keys(loaded)
          .filter(key => key !== 'metadata')
          .map(method => [
            method,
            (input: object = {}) =>
              runtime.call(
                'plugin.' + method,
                { ...input, id, key: id },
                { sessionId },
              ),
          ]),
      );
      return Object.freeze({
        ...metadata,
        metadata,
        ...operations,
      }) as DevSource;
    } catch (error) {
      await close();
      throw error;
    }
  }
  return { open, close };
}
