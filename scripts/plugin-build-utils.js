import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

import * as sdk from '@nekori/api/plugin';
import fastGlob from 'fast-glob';

export const pluginEntries = () =>
  fastGlob
    .globSync('plugins/*/*/index.ts', {
      ignore: ['plugins/*/broken_*/**', 'plugins/multisrc/**'],
    })
    .sort();

export const devSubset = process.env.NEKORI_DEV_SUBSET === '1';

export function bundleFor(entry) {
  const [, language, name] = entry.split('/');
  return '.js/plugins/' + language + '/' + name + '.js';
}

// Execute only the registration step of the trusted local build. The SDK must
// own the dispatch registry; a legacy export or bundled copy cannot pass.
export function readPlugin(file, code = fs.readFileSync(file, 'utf8')) {
  const plugin = Function(
    'require',
    'module',
    'const exports = module.exports = {};\n' +
      code +
      '\n;return module.exports.default;',
  )(name => (name === '@nekori/api/plugin' ? sdk : Object.freeze({})), {});
  sdk.validatePluginDefinition(plugin);
  sdk.createPluginDispatcher(plugin);
  if (
    plugin.outputTarget !== undefined &&
    plugin.outputTarget !== sdk.OutputTarget.JavaScript
  )
    throw new Error(file + ': V3 publishes JavaScript only');
  const {
    id,
    name,
    version,
    baseUrl,
    defaultContentType,
    contentWarning,
    hostPermissions,
  } = plugin;
  const assets = {};
  for (const field of ['icon', 'customJS', 'customCSS']) {
    const asset = plugin.assets?.[field];
    if (asset !== undefined)
      assets[field] = sdk.resolveAssetOutputPath(id, asset);
  }
  return {
    apiVersion: 3,
    id,
    name,
    version,
    baseUrl,
    assets,
    lang: sdk.resolvePluginLanguage(plugin.lang, file.split('/').at(-2)),
    defaultContentType,
    contentWarning,
    hostPermissions,
    outputTarget: sdk.OutputTarget.JavaScript,
  };
}

export function staticPath(relative) {
  sdk.assertRelativeAssetPath(relative);
  return path.resolve('public/static', relative);
}

export function compiledPlugins() {
  const plugins = [];
  const seen = new Set();
  for (const entry of pluginEntries()) {
    const file = bundleFor(entry);
    if (!fs.existsSync(file)) {
      if (devSubset) continue;
      throw new Error('Missing ' + file + '; run npm run build:plugins first.');
    }
    const plugin = readPlugin(file);
    if (seen.has(plugin.id))
      throw new Error('Duplicate plugin id: ' + plugin.id);
    seen.add(plugin.id);
    plugins.push({ dir: path.posix.dirname(entry), file, plugin });
  }
  if (!plugins.length) throw new Error('No active V3 plugins found');
  return plugins;
}
