# Nekori V3 quick start

Complete the [Node 24 workspace setup](../README.md#development) first. Run commands
from the plugin repository root. For the contracts see [English](docs.md) or
[Tiếng Việt](docs_vi.md).

## Try the built-in source

Check `plugins/vietnamese/` first. If `Template` is already present, just run
`npm run dev`. If you have [broken_Template](../plugins/vietnamese/broken_Template/README.md),
the `broken_` prefix excludes it from discovery. Copy it once and rebuild:

```sh
node -e "require('node:fs').cpSync('plugins/vietnamese/broken_Template','plugins/vietnamese/Template',{recursive:true,force:false,errorOnExist:true})"
npm run dev
```

Keep the active copy for the CLI and Android exercises. Before distributing a
catalogue, move only the practice copy you created outside `plugins/` and rebuild.
Select **Nekori V3 · Mẫu thực hành** (`template.id`). Search for `trời`,
open **Bầu trời tháng tư**, and preview chapter 1. The **Ghi chú** button tests
the reader assets. Chapter 2 returns a checkpoint until you set the sample code
`V3` in the same source session. No site account or remote URL is needed.

In **Parse Chapter**, enter `/library/sky` in **Work path** and `/library/sky/1` in
**Chapter path**, then click **Fetch** or press Enter. Use the exact paths the
plugin returns. **Chapter path** is required. Template also needs **Work path**
to identify the novel. Opening a chapter from **Parse Novel** fills both fields
and loads the chapter automatically.

To check a single operation without navigating the UI, save this as `args.json`:

```json
[{"work":"/library/sky","path":"/library/sky/1"}]
```

```sh
npm run check:plugins -- --plugin template.id --method chapter --args-file args.json
```

Expect a `single_method` report with a ready novel chapter. `--method` selects
the **host** operation, and the array holds at most one input object. The SDK
supplies `ctx`; omit it from JSON. Use `--args '[]'` in Bash for `homepage`.

## Sync Template changes

Edit and test the Git-ignored `plugins/vietnamese/Template` copy. Before committing,
copy your changes back to the tracked `broken_Template` directory from the repository root.

```sh
node -e "require('node:fs').cpSync('plugins/vietnamese/Template','plugins/vietnamese/broken_Template',{recursive:true})"
git diff --no-index -- plugins/vietnamese/broken_Template plugins/vietnamese/Template
```

The diff should be empty. If you removed a file, remove its stale copy from
`broken_Template` too. Review and stage only the tracked sample. A clean checkout
excludes the sample from the catalog because discovery skips `broken_` folders.

## Write an offline plugin

Create `plugins/english/Hello/`, copy
[icon.svg](../plugins/vietnamese/broken_Template/icon.svg) into that folder and save
the following as `plugins/english/Hello/index.ts`. Use a new ID for your own source.

```ts
import {
  ChapterLayout,
  ChapterState,
  ContentType,
  definePlugin,
  HomepageType,
  NekoriEvents,
} from '@nekori/api/plugin';

const book = { path: '/hello', title: 'Hello' };
const first = { path: '/hello/1', title: 'Welcome' };
const list = (page: number, query = '') => ({
  items:
    page === 1 && book.title.toLowerCase().includes(query.trim().toLowerCase())
      ? [book]
      : [],
  hasNextPage: false,
});

export default definePlugin(
  {
    apiVersion: 3,
    id: 'example.hello',
    name: 'Hello offline',
    version: '1.0.0',
    baseUrl: 'https://hello.example.invalid',
    hostPermissions: [],
    assets: { icon: 'icon.svg' },
    defaultContentType: ContentType.Novel,
    renderHomepage: () => [{ type: HomepageType.Popular }],
    search: ({ query, page }) => list(page, query),
    details({ path }) {
      if (path !== book.path) throw new Error('Unknown work');
      return { ...book, layout: ChapterLayout.Flat, chapters: [first] };
    },
    chapter({ work, path }) {
      if (work !== book.path || path !== first.path)
        throw new Error('Unknown chapter');
      return {
        state: ChapterState.Ready,
        contentType: ContentType.Novel,
        html: '<p>Hello from Nekori!</p>',
      };
    },
  },
  events => {
    events.handle(NekoriEvents.HomepageAction, ({ page }) => list(page));
  },
);
```

```sh
npm run type-check:plugins
npm run check:plugins -- --plugin example.hello --query Hello --novel /hello --chapter /hello/1
npm run dev
```

In **Hello offline**, Popular and a search for `Hello` should each return one
work. Open **Welcome** to see the greeting. The `.invalid` address deliberately
has no site, so a live site probe is inappropriate. Restart `npm run dev` after
source edits; the playground loads compiled files. Rename this practice folder
to `broken_Hello` before producing a catalogue you intend to distribute.

## Test on Android

Enable [Template](#try-the-built-in-source) for this exercise.
Use a Nekori build with V3 JS repository support. The catalogue contains absolute
download URLs, so set `USER_CONTENT_BASE` to the root your device can reach
**before** generating it. Replace the example address below. Use a trusted private
network and a host that permits HTTP for this example, or use your HTTPS server.

This Bash example serves only the two indexes, current bundles and declared
assets from a fresh directory. The `serve:dev` shortcut runs `serve` from the
checkout, which can expose local files; keep it off the LAN.

```bash
(
  set -e
  export USER_CONTENT_BASE=http://192.168.1.20:3000
  npm run build:full
  npm run test:build
  export FEED_DIR="$(mktemp -d)"
  node --input-type=module <<'JS'
import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { compiledPlugins } from './scripts/plugin-build-utils.js';
import { planAssets } from './scripts/build-webviews.js';
const plugins = compiledPlugins();
const files = ['.dist/index.json', '.dist/index.min.json',
  ...plugins.map(p => p.file),
  ...planAssets(plugins).map(a => relative('.', a.destination))];
for (const file of files) {
  const dest = join(process.env.FEED_DIR, file);
  mkdirSync(dirname(dest), { recursive: true });
  copyFileSync(file, dest);
}
JS
  npx --no-install serve -l 3000 "$FEED_DIR"
)
```

Open `http://192.168.1.20:3000/.dist/index.min.json` on the device with your
address, confirm the `url` and `assets.iconUrl` of `template.id` are also
reachable, then add the full index URL to Nekori's JS repositories. Refresh,
install Template, open that source and repeat the first exercise. For the
standard Android emulator, substitute `10.0.2.2` in **both** the base and the
index URL. `localhost` on a phone points to the phone. Stop the server with
Ctrl+C. A feed built with this override is for testing only.
