import { copyFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';

const root = fileURLToPath(new URL('../', import.meta.url));
const out = path.join(root, 'public/static/reader-v3');
for (const [source, destination] of [
  ['styles.css', 'styles/reader.css'],
  ['vendor/hls.min.js', 'vendor/hls.min.js'],
  ['vendor/videojs.min.js', 'vendor/videojs.min.js'],
]) {
  const file = path.join(out, destination);
  await mkdir(path.dirname(file), { recursive: true });
  await copyFile(
    fileURLToPath(import.meta.resolve('@nekori/reader/' + source)),
    file,
  );
}
await build({
  absWorkingDir: root,
  entryPoints: ['src/lib/reader-client.ts'],
  outfile: path.join(out, 'reader-client.js'),
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'chrome138',
});
