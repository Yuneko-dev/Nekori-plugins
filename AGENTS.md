# Nekori plugin repository guidance

This LNReader plugins fork builds authored **Nekori API V3 JavaScript**. See
[setup and checks](README.md), [English](docs/docs.md), [Tiếng Việt](docs/docs_vi.md)
and the [disabled Template](plugins/vietnamese/broken_Template/index.ts). Preserve unrelated
working-tree changes, including Husky deletions. Do not restore or change `.husky`
unless explicitly asked. Keep private settings and generated files out of patches.

## Workspace

Use Node 24. Follow [setup-v3](.github/actions/setup-v3/action.yml) for the pinned
sibling checkouts in `package.json` → `nekoriRevisions`. npm links the built
NekoriAPI package and installs a packed NekoriReader tarball. Use normal `npm ci`
locally for Electron; CI skips install scripts. `npm run check:pins` verifies
the Git revisions, tracked edits, installed API link and fingerprint, reader
integrity and selected output bytes. Save edits before changing any checkout.
`npm run dev:local-api` allows intentionally edited, rebuilt API sources during
local development only. Do not weaken the release pin checks.

## Source and runtime

- Active entries are `plugins/<language>/<folder>/index.ts`. Prefix the folder
  with `broken_` to disable it; no marker files. Change multisrc generators,
  not generated `Name[multisrc]` output. Discovery and language handling live
  in [plugin-build-utils](scripts/plugin-build-utils.js) and the SDK.
- Default-export `definePlugin`'s result from `@nekori/api/plugin`. Use the
  SDK contract, not `src/types/plugin.ts`, `@nekori/plugin` or legacy method
  names. Keep `apiVersion: 3`, unique stable IDs, names, language and exact
  work/chapter paths. Increase numeric dotted `version` for published changes.
- `renderHomepage` declares cards, `NekoriEvents.HomepageAction` handles them.
  Implement keyword and filter submissions in `search`. Use `details`, explicit
  layouts and direct numeric `getChapterPage` for paged works. `chapter` takes
  `work` and `path`. Return structured ready/checkpoint results; checkpoints
  need `message`, `noCache: true`, `noPrefetch: true`. Pass `ctx.signal` to
  cancellable operations. Preserve stable keys in settings and storage.
- Use local relative imports and host-provided modules. Consult [lint rules](eslint/rules.js)
  and [Electron bindings](src/lib/v3-host.ts); allowlisted legacy imports may
  lack runtime bindings. Compatibility warnings about Nekori-only helpers do
  not require removing them. Do not import app internals or `@libs/webview`.
  A new module needs type declarations, lint policy, host bindings and checks
  in Electron and the target Android host. Keep TS and Vite aliases aligned.
- Electron uses `@nekori/api` with `v3Only: true` and the storage subpath for
  host persistence. The [registry](src/provider/plugin-registry.ts) imports
  `.js/entries.json` and compiled JS as raw text. This is a trusted development
  environment. `hostPermissions` enforcement is off here. React runs in Electron;
  Vite alone does not supply the host. Rebuild and reload after changing sources.
- Separate source `@nekori/webview`, chapter `injectDocumentStartJavaScript`
  and reader `assets.customJS`. Reader scripts use `window.nekori`. The desktop
  preview's capabilities do not establish Android Hermes or WebView behavior.

## Build and release

1. `npm run build:prepare` checks pins, builds the Electron reader client in
   `public/static/reader-v3/`, cleans and regenerates multisrc, then runs the
   plugin and asset builds. Keep type-checking independent from builds.
2. `npm run build:plugins` bundles relative imports with esbuild, minifies
   ES2020 CommonJS and externalizes packages. The build evaluates trusted
   registration code using the actual SDK and empty objects for other package
   imports. Keep host calls out of registration. It reads `module.exports.default`,
   validates definitions and dispatchers, rejects duplicate IDs and non-JS
   targets, replaces `.js/plugins` and writes the local dev index.
3. `npm run build:assets` (`build:webviews`) reads existing bundles. Declare
   `assets.icon`, optional `customCSS` and `customJS`. Bare names expand under
   `public/static/src/<id>/`. Valid relative subpaths stay relative to
   `public/static/`. Icons come from the source root by basename; copy CSS from
   `webview/style.css`, bundle `webview/index.ts` or `.js` as an ES2020 IIFE.
   Missing sources, undeclared webview entries and output collisions fail.
   No asset watcher or automatic copying of CSS dependencies.
4. `npm run build:full` adds `build:manifest` to `build:prepare`. Both
   `.dist/index.json` and `.dist/index.min.json` are full arrays with absolute
   download URLs. See [device test](docs/quickstart.md#test-on-android) for a
   local feed; avoid exposing the checkout with `serve:dev`.
5. `dev`, `build:dev`, `check:plugins` and `test:checks` set `NEKORI_DEV_SUBSET=1`
   to tolerate pending migrations. Do not set this, `NEKORI_LOCAL_API` or
   `USER_CONTENT_BASE` for release. Local publish scripts only stage artifacts.
   [CI](.github/workflows/publish-plugins.yml) publishes verified indexes,
   bundles and referenced assets to `nekori/v3` only on a qualifying canonical
   `master` push with `NEKORI_V3_RELEASE_ENABLED=true`. Keep V2 separate.

## Verification

For build or source work:

```bash
npm run lint
npm run format:check
npm run type-check
node --test scripts/test-v3-release.mjs
npm run build:full
npm run test:build
node --test scripts/test-v3-sources*.mjs
npm run test:checks
```

The type-check scopes are `type-check:app`, `type-check:plugins`,
`type-check:webviews` and `type-check:electron`. Run `npm run lint:electron`
for Electron changes. `test:checks` includes host, filters, error, chapter,
local HTTP, M3U runner and preview regressions. `npm run test:webview` checks
the source WebView separately. Exercise changed sources with `npm run dev` or
[the checker](README.md#debug-a-plugin). `check:sites` performs live probes;
it cannot verify source behavior. Keep diagnostics free of private data.
For documentation alone, check paths, examples, npm commands and `git diff --check`.
