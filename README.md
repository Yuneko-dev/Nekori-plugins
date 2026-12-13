# Nekori Plugins

This repository contains plugins for [Nekori](https://github.com/Yuneko-dev/Nekori), built upon the [LNReader plugins](https://github.com/lnreader/lnreader-plugins) ecosystem and extended with Nekori's dedicated `@nekori` API.

Although novels remain the primary focus, plugins can also provide images, videos, mixed media, and other WebView-renderable content.

> [!WARNING]
> I highly recommend using this plugin collection with my modified version of Nekori. Most of the plugins here are not compatible with the original LNReader or other apps that support JS plugins (such as Tsundoku, IReader, Kototoro, etc.), as these plugins rely heavily on modern JavaScript libraries.

> [!WARNING]
> Plugins are built for ES2020 and Nekori on React Native 0.86+. They are not compatible with older LNReader releases, including LNReader-eXtended v2.0.3.


<p>
<img alt="Total number of available plugins" src="https://raw.githubusercontent.com/Yuneko-dev/Nekori-plugins/nekori/v1.0.0/total.svg">
<img alt="Open plugin requests" src="https://img.shields.io/github/issues/Yuneko-dev/Nekori-plugins/Plugin%20Request?color=success&label=plugin%20requests">
<img alt="Open bug reports" src="https://img.shields.io/github/issues/Yuneko-dev/Nekori-plugins/Bug?color=red&label=bugs">
</p>

### Plugin versions

Existing V2 users keep the published `nekori/v1.0.0` repository. This local
`refactor` branch builds **only authored V3 JavaScript** for the future
`nekori/v3/.dist/index.min.json` catalogue. It does not publish or replace V2.
Use `definePlugin` and the types from `@nekori/api/plugin`; see
[the M3U source](plugins/multi/M3UPlayer/index.ts) and
[Hako](plugins/vietnamese/LNHako/index.ts) and
[the V3 template](plugins/vietnamese/broken_Template/index.ts). The template is
excluded from the catalogue. To try it in Electron, rename it to `Template`
and rebuild; restore `broken_Template` before publishing.
Legacy authoring files are not V3 examples.

Declare filter fields with `getFilters`. The Search button and the filter sheet
both invoke `search`: plain keyword search receives an empty filter map; applying
the sheet receives normalized values and may have an empty query. Keep
`HomepageAction` for Popular, Latest and custom cards, not for filter submission.

### Development

Use Node.js 24 and Git. The two SHA pins live in `package.json` under
`nekoriRevisions`. The API is a pnpm subpackage, so npm links its built
sibling checkout. The reader is packed from the other pin and verified
against the SHA-512 in `package-lock.json`. CI follows the same steps.

From a fresh checkout with no existing sibling directories:

```bash
git clone https://github.com/Yuneko-dev/NekoriAPI.git ../NekoriAPI
git clone https://github.com/Yuneko-dev/NekoriReader.git ../NekoriReader
git -C ../NekoriAPI checkout --detach "$(node -p "require('./package.json').nekoriRevisions.api")"
git -C ../NekoriReader checkout --detach "$(node -p "require('./package.json').nekoriRevisions.reader")"
corepack enable
(cd ../NekoriAPI && pnpm install --frozen-lockfile --ignore-scripts && pnpm run build)
(cd ../NekoriReader && npm ci --ignore-scripts && npm run build && npm pack --ignore-scripts)
npm ci
npm run dev
```

If the sibling repositories already exist, preserve your edits first, skip
the clone commands, and check out the specified revisions. `npm run check:pins`
checks the installed packages before a full build or dev startup. To upgrade,
change the relevant pin, rebuild the pinned dependency, and update the lockfile.

The Electron playground and the command-line checker load the compiled files in
`.js/plugins/<language>/*.js` through `@nekori/api`. Neither imports the authoring
TypeScript nor accepts a legacy plugin via an adapter. Treat this as a **trusted
local development environment**, not a sandbox for arbitrary downloaded scripts.
Like the app, the developer host currently keeps optional host-permission controls off.
Cookie and explicit chapter origins are not checked against `hostPermissions`;
URL/cookie validity and source lifetime checks still apply. General fetch and Chromium
networking are not sandboxed by this list. A source's resolved base stays fixed
until it is reloaded. Selecting another plugin ends the current settings session.
A changed JS artifact clears until-update settings.

Chapter `injectDocumentStartJavaScript` runs synchronously from the preview preload
in the main world, before HTML scripts, for the owning top-level document only.
It is separate from the plugin's `customJS` asset. Script-only chapters can also
open Preview. Reloading the same document runs the script again; another chapter,
iframe or unrelated navigation does not inherit it. The existing `origin` support
still supplies a data-document base URL, not full Android security-origin parity.

```bash
npm run build:dev              # converted sources and their assets during migration
npm run build:reader           # bundle @nekori/reader with the Electron transport
npm run build:prepare          # strict plugin and asset build
npm run build:full             # strict build plus V3 catalogue
npm run type-check             # client, plugin sources, webviews, Electron main
node scripts/check-filters.js  # SSR fixtures for V3 filter and setting controls
npm run test:checks            # offline regressions including the Electron M3U and preview checks
npm run test:preview           # real Electron document-start timing and document ownership
```

During migration, `dev`, `build:dev`, `check:plugins` and `test:checks` opt into
`NEKORI_DEV_SUBSET=1`. A strict full build must fail while any active source
(of the original 67) remains unconverted. Rebuild after changing plugin code or
assets. Declare filenames via `assets.icon`, `assets.customCSS` and `assets.customJS`;
keep icons with the source and CSS/JS under its `webview` folder. The build
expands asset paths under `public/static/src/<plugin.id>/`. Reader files are
generated under `public/static/reader-v3/`, not copied from the App checkout.
The reader owns custom script execution. Document-start injection is a separate
capability and unsupported requests fail explicitly in this Electron host.

Publishing still requires `NEKORI_V3_RELEASE_ENABLED=true` on a canonical master push. Do not enable it
for a partial migration.

### Automated plugin checks

`npm run check:sites` probes each unique `plugin.baseUrl` from local compiled
metadata with bounded GET requests and writes `broken-sites-report.json`.
Checks use the Electron/Chromium request path with secure Cloudflare DoH and
opportunistic ECH enabled by default when the server publishes the required
HTTPS/SVCB records. Use `--dns-mode secure|automatic|off`, `--doh HTTPS_URL`,
or `--no-ech` to tune network behavior. `--no-ech` disables Chromium's
`UseDnsHttpsSvcb` HTTPS/SVCB discovery and its ECH hints; it does not disable
DoH itself. A live Chromium 150 check negotiated TLS 1.3 with encrypted SNI
by default and plaintext SNI with `--no-ech`, alongside
`--plugin ID`, `--url URL`, `--timeout MS`, `--attempts N`, `--concurrency N`,
and `--output FILE`. Reports retain the input URL, final URL, every redirect
hop, and host transitions; checks report the endpoint reached and never edit
plugin site metadata. Site statuses are `accessible`, `blocked`, `http_error`,
`network_error`, `timeout`, and `invalid_url`. A blocked site exits 0 because it
responded but content access could not be verified; other non-healthy statuses
exit 1.

`npm run check:plugins` runs real plugin methods in hidden Electron windows,
using a fresh profile per run and separate settings namespaces per plugin.
Plugins in one run share the temporary cookie session and the same Chromium
DNS/ECH options (`--dns-mode secure|automatic|off`, `--doh HTTPS_URL`, and
`--no-ech`). It accepts repeated `--plugin ID`, `--query TEXT`, `--novel
PATH`, `--chapter PATH`, `--config FILE`, `--timeout MS`, `--output FILE`, and
`--list`. For a reproducible single call, select one plugin and use
`--method NAME` with `--args JSON` or `--args-file FILE`; the report uses
`mode: "single_method"` and includes bounded, redacted argument/result
previews, request timing, and a sanitized stack. `--debug` enables verbose
diagnostics for the smoke run. `--inspect` is available only with one plugin
and method: it opens visible DevTools, pauses before invocation, and keeps the
window until it is closed.

For Windows, an args file avoids shell quoting issues:

```json
[{"path":"/novel/example"}]
```

```powershell
npm run check:plugins -- --plugin example --method details --args-file .\args.json --inspect
```

JSON config is keyed by plugin ID:
`{"plugin.id":{"settings":{},"query":"...","novel":"...","chapter":"..."}}`.
Checks sample methods and validate returned entities; they do not prove full
Hermes/device compatibility or complete catalog correctness. Required empty or
skipped methods fail; optional methods may be skipped. CAPTCHA and interactive
challenges are not solved in unattended runs. A fully passed run exits 0; any
failed, empty, blocked, timeout, network, or required-skipped result exits 1.

Plugins are tested in the Electron playground only — the browser/localhost mode
has been removed. Plugin requests need to bypass CORS, keep persistent cookies
and solve Cloudflare in a real WebView, none of which a plain browser can do.

For a final check on the real app, `npm run serve:dev` serves the built manifest
over your LAN (see `.env.template`), then add
`http://<your-lan-ip>:3000/.dist/index.min.json` under **Settings →
Repositories** in Nekori.

### Historical documentation (V1/V2)

- **[Plugin Development](./docs/docs.md)** — API reference (English)
- **[Tài liệu phát triển plugin](./docs/docs_vi.md)** — API reference (Tiếng Việt)
- **[Komga Plugin](./docs/komga-plugin.md)** — self-hosted server integration

> [!NOTE]
> `docs/docs.md` and `docs/docs_vi.md` were generated by AI from the repository
> source.

---

<details>

<summary><b>Original Readme & Disclaimer</b></summary>

# LNReader Plugins

<p>
<img alt="Total number of available plugins" src="https://raw.githubusercontent.com/LNReader/lnreader-plugins/plugins/v3.0.0/total.svg">
<img alt="Open plugin requests" src="https://img.shields.io/github/issues/lnreader/lnreader-plugins/Plugin%20Request?color=success&label=plugin%20requests">
<img alt="Open bug reports" src="https://img.shields.io/github/issues/lnreader/lnreader-plugins/Bug?color=red&label=bugs">
</p>

Community-driven plugin repository for [LNReader](https://github.com/LNReader/lnreader). This repository hosts plugins and manages related issues and requests.

## Quick Start

**Prerequisites:** Node.js >= 20 

```bash
npm install
npm run dev:start
```

## Documentation

- **[Quick Start Guide](./docs/quickstart.md)** - Create your first plugin
- **[Plugin Development](./docs/docs.md)** - Complete API reference
- **[Testing Guide](./docs/website-tutorial.md)** - Test plugins using the web interface
- **[Komga Plugin](./docs/komga-plugin.md)** - Self-hosted server integration

## Testing Methods

### Web Interface

```bash
npm run dev:start
```

Open [localhost:3000](http://localhost:3000) to test plugins interactively. See the [testing guide](./docs/website-tutorial.md) for details.

### Mobile App

**From GitHub (Automated):**

Push your changes to the `master` branch. The [GitHub Action](./.github/workflows/publish-plugins.yml) automatically builds and publishes plugins to the `plugins` branch.

Add your repository URL to the app:

```
https://raw.githubusercontent.com/<username>/<repo>/plugins/<tag>/.dist/index.min.json
```

**From Localhost:**

```bash
npm run serve:dev
```

Add `http://10.0.2.2/.dist/index.min.json` (Android emulator) to the app. Requires `.env` configuration (see `.env.template`).

## Disclaimer

The developers are not affiliated with any content providers. If you are a non-aggregator website owner, you may request plugin removal via [Discord](https://discord.gg/QdcWN4MD63) or by [creating an issue](https://github.com/LNReader/lnreader-plugins/issues/new). Removed sites are added to the [blacklist](BLACKLIST.json).

</details>
