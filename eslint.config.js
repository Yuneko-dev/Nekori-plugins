// @ts-check

import eslint from '@eslint/js';
import prettierConfig from 'eslint-config-prettier';
import simpleImportSort from 'eslint-plugin-simple-import-sort';
import globals from 'globals';
import tseslint from 'typescript-eslint';

import customRules from './eslint/rules.js';

// Dump of globals that are available in the Hermes runtime, which is used by React Native.
// hermes@260318099.0.9 - React Native 0.89.1
const globalsHermes = [
  // ECMAScript globals newer than ES2020,
  // but available in the target Hermes runtime.
  'AggregateError',
  'WeakRef',

  // Hermes
  'HermesInternal',
  'DebuggerInternal',
  'QuitError',
  'TimeoutError',
  'gc',
  'print',

  // Intl globals exposed directly by Hermes
  'Collator',
  'DateTimeFormat',
  'NumberFormat',

  // Web / React Native globals
  'AbortController',
  'AbortSignal',
  'Blob',
  'ByteLengthQueuingStrategy',
  'CountQueuingStrategy',
  'CustomEvent',
  'DOMException',
  'Event',
  'EventTarget',
  'File',
  'FileReader',
  'FormData',
  'Headers',
  'Request',
  'RequestInit',
  'Response',

  // Encoding
  'TextDecoder',
  'TextDecoderStream',
  'TextEncoder',
  'TextEncoderStream',

  // URL
  'URL',
  'URLSearchParams',

  // Streams
  'ReadableByteStreamController',
  'ReadableStream',
  'ReadableStreamBYOBReader',
  'ReadableStreamBYOBRequest',
  'ReadableStreamDefaultController',
  'ReadableStreamDefaultReader',
  'TransformStream',
  'TransformStreamDefaultController',
  'WritableStream',
  'WritableStreamDefaultController',
  'WritableStreamDefaultWriter',

  // DOM-like APIs exposed by React Native
  'CharacterData',
  'Document',
  'Element',
  'HTMLCollection',
  'HTMLElement',
  'Node',
  'NodeList',
  'Text',
  'DOMRect',
  'DOMRectList',
  'DOMRectReadOnly',

  // Performance APIs
  'Performance',
  'PerformanceEntry',
  'PerformanceEventTiming',
  'PerformanceLongTaskTiming',
  'PerformanceMark',
  'PerformanceMeasure',
  'PerformanceObserver',
  'PerformanceObserverEntryList',
  'PerformanceResourceTiming',
  'performance',

  // Networking
  'WebSocket',
  'XMLHttpRequest',
  'fetch',

  // Encoding helpers
  'atob',
  'btoa',

  // Scheduling
  'cancelAnimationFrame',
  'cancelIdleCallback',
  'clearImmediate',
  'clearInterval',
  'clearTimeout',
  'queueMicrotask',
  'requestAnimationFrame',
  'requestIdleCallback',
  'setImmediate',
  'setInterval',
  'setTimeout',

  // Other runtime globals
  'alert',
  'console',
  'ErrorUtils',
  'navigator',
  'process',
  'self',
  'structuredClone',
  'window',

  // Plugin host
  'exports',
  'module',
  'require',
  '__DEV__',
].map(key => ({ [key]: 'readonly' }));

export default tseslint.config(
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  ...tseslint.configs.stylistic,
  prettierConfig,
  {
    ignores: [
      '.js',
      '.nekori',
      'public/static',
      'docs',
      'extra',
      'proxy_server.js',
      'plugins/*/*\\[*\\]*.ts', // Files with square brackets in their names
      'electron',
      'plugins/*/broken_*/**',
    ],
  },
  {
    files: ['plugins/*/*/**/*.ts', 'plugins/multisrc/*/template.ts'],
    ignores: ['plugins/*/*/webview/**'],
    plugins: {
      custom: customRules,
      'simple-import-sort': simpleImportSort,
    },
    rules: {
      'simple-import-sort/imports': 'error',
      'simple-import-sort/exports': 'error',
      'no-unused-vars': 'off',
      '@typescript-eslint/no-unused-vars': 'warn',
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/ban-ts-comment': 'off',
      '@typescript-eslint/consistent-type-definitions': ['error', 'type'],
      'no-case-declarations': 'warn',
      'no-undef': 'error',
      'no-restricted-syntax': [
        'warn',
        {
          selector:
            "CallExpression[callee.name='fetch'], CallExpression[callee.object.name='globalThis'][callee.property.name='fetch']",
          message:
            'Use ctx.fetch for operation cancellation and plugin rate limits.',
        },
      ],
      'custom/approved-imports': 'error',
      'custom/deprecated-imports': 'warn',
    },
    languageOptions: {
      ecmaVersion: 2020,
      sourceType: 'module',
      globals: Object.assign({}, ...globalsHermes),
    },
  },
  {
    files: ['**/*.{ts,tsx,mts,cts,js}'],
    ignores: ['plugins/*/*/**/*.ts', 'plugins/multisrc/*/template.ts'],
    plugins: {
      'simple-import-sort': simpleImportSort,
    },
    rules: {
      'simple-import-sort/imports': 'error',
      'simple-import-sort/exports': 'error',
      'no-unused-vars': 'off',
      '@typescript-eslint/no-unused-vars': 'warn',
      '@typescript-eslint/no-namespace': 'off',
      '@typescript-eslint/consistent-type-definitions': ['error', 'type'],
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/ban-ts-comment': 'off',
      'no-undef': 'error',
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@/lib/fetch*'],
              message:
                'Do not import @/lib/fetch directly; plugins must use ctx.fetch.',
            },
            {
              group: ['@/lib/pluginError*'],
              message: 'Do not import @/lib/pluginError directly.',
            },
          ],
        },
      ],
    },
    languageOptions: {
      globals: {
        ...globals.serviceworker,
        ...globals.browser,
      },
    },
  },
  {
    files: ['plugins/*/*/webview/**/*.ts'],
    plugins: {
      'simple-import-sort': simpleImportSort,
    },
    rules: {
      'simple-import-sort/imports': 'error',
      'simple-import-sort/exports': 'error',
      'no-unused-vars': 'off',
      '@typescript-eslint/no-unused-vars': 'warn',
      '@typescript-eslint/no-namespace': 'off',
      '@typescript-eslint/consistent-type-definitions': ['error', 'type'],
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/ban-ts-comment': 'off',
      'no-undef': 'error',
    },
    languageOptions: {
      globals: {
        ...globals.serviceworker,
        ...globals.browser,
      },
    },
  },
  {
    files: ['plugins/**/*.{ts,js}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@/lib/fetch*', '@libs/fetch*'],
              message:
                'Legacy fetch helpers are not allowed in Nekori V3 plugins. Use ctx.fetch instead.',
            },
            {
              group: ['@libs/storage*'],
              message:
                'Legacy @libs/storage is not allowed in Nekori V3 plugins. Use ctx.storage instead.',
            },
            {
              group: [
                '@libs/novelStatus*',
                '@libs/filterInputs*',
                '@libs/defaultCover*',
                '@/types/plugin*',
                '@nekori/plugin',
                '@nekori/pluginMetadata*',
              ],
              message:
                'Legacy LNReader/v1-v2 imports are not allowed. Use @nekori/api/plugin instead.',
            },
            {
              group: ['@libs/aes*'],
              message:
                'Legacy @libs/aes is not allowed. Use NodeCrypto from @nekori/utils instead.',
            },
            {
              group: ['@nekori/aes*'],
              message:
                '@nekori/aes has been removed. Use NodeCrypto from @nekori/utils instead.',
            },
            {
              group: ['@libs/utils*'],
              message:
                'Legacy @libs/utils is not allowed. Use Buffer from @nekori/utils or TextEncoder/TextDecoder instead.',
            },
            {
              group: ['@libs/isAbsoluteUrl*'],
              message:
                'Legacy @libs/isAbsoluteUrl is not allowed. Check URLs locally instead.',
            },
            {
              group: ['@libs/pluginError*'],
              message:
                'Legacy @libs/pluginError is not allowed in Nekori V3 plugins. Import PluginError helpers from @nekori/api/plugin instead.',
            },
            {
              group: ['@/lib/pluginError*'],
              message:
                'Do not import app internals (@/lib/pluginError) in plugins.',
            },
            {
              group: ['@libs/webview*'],
              message:
                '@libs/webview is reserved for the host, not plugins. Use @nekori/webview instead.',
            },
            {
              group: [
                '@libs/*',
                '!@libs/fetch*',
                '!@libs/storage*',
                '!@libs/novelStatus*',
                '!@libs/filterInputs*',
                '!@libs/defaultCover*',
                '!@libs/aes*',
                '!@libs/utils*',
                '!@libs/isAbsoluteUrl*',
                '!@libs/pluginError*',
                '!@libs/webview*',
              ],
              message:
                'Legacy @libs/* imports are not allowed in Nekori V3 plugins. Use @nekori/* modules or approved host npm packages instead.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['scripts/*.cjs'],
    languageOptions: { globals: globals.node },
    rules: { '@typescript-eslint/no-var-requires': 'off' },
  },
);
