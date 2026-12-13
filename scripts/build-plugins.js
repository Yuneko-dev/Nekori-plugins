import fs from 'node:fs';
import path from 'node:path';

import esbuild from 'esbuild';

import {
  bundleFor,
  devSubset,
  pluginEntries,
  readPlugin,
} from './plugin-build-utils.js';

const entries = pluginEntries();
const result = await esbuild.build({
  entryPoints: entries.map(entry => ({
    in: entry,
    out: bundleFor(entry).slice('.js/plugins/'.length, -3),
  })),
  bundle: true,
  write: false,
  metafile: true,
  minify: true,
  charset: 'utf8',
  outdir: '.js/plugins',
  format: 'cjs',
  target: 'es2020',
  packages: 'external',
  tsconfigRaw: { compilerOptions: {} },
  plugins: [
    {
      name: 'reserved-webview',
      setup(build) {
        build.onResolve({ filter: /^@libs\/webview(?:[/.]|$)/ }, () => ({
          errors: [{ text: '@libs/webview is reserved for the host.' }],
        }));
      },
    },
  ],
});

const pending = [];
const files = [];
const ids = new Set();
for (const output of result.outputFiles) {
  const file = path.relative('.', output.path).split(path.sep).join('/');
  const meta = result.metafile.outputs[file];
  if (!meta.imports.some(i => i.external && i.path === '@nekori/api/plugin')) {
    pending.push(meta.entryPoint);
    continue;
  }
  const plugin = readPlugin(file, output.text);
  if (ids.has(plugin.id)) throw new Error('Duplicate plugin id: ' + plugin.id);
  ids.add(plugin.id);
  files.push({ file, content: output.contents, plugin });
}
if (pending.length) {
  const summary =
    pending.length +
    '/' +
    entries.length +
    ' active sources pending V3 migration: ' +
    pending.join(', ');
  if (!devSubset) throw new Error(summary);
  console.warn(summary);
}
if (!files.length) throw new Error('No active V3 plugins found');
const outDir = path.resolve('.js/plugins');
if (fs.existsSync(outDir) && fs.realpathSync(outDir) !== outDir)
  throw new Error('Invalid plugin output directory');
// Remove stale V1/V2 bundles from the generated output, never source files.
fs.rmSync(outDir, { recursive: true, force: true });
for (const { file, content } of files) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}
fs.writeFileSync(
  '.js/entries.json',
  JSON.stringify(
    files.map(({ file, plugin }) => ({
      ...plugin,
      entry: '/' + file,
    })),
  ),
);
console.log(
  'Built ' + files.length + '/' + entries.length + ' V3 JavaScript plugins.',
);
