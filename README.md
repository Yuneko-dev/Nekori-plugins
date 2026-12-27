# Nekori Plugins

This [LNReader plugins](https://github.com/lnreader/lnreader-plugins) fork builds
**V3 JavaScript sources** for [Nekori on Android](https://github.com/Yuneko-dev/Nekori).
Sources can return novel, image, mixed or video chapters. The Electron playground
and checker load the compiled plugins through [NekoriAPI](https://github.com/Yuneko-dev/NekoriAPI).

- [Quick start: run Template, write a complete offline plugin, test on Android](docs/quickstart.md)
- [NekoriAPI V3 authoring guide](https://github.com/Yuneko-dev/NekoriAPI/tree/main/docs/v3) · [SDK reference](https://github.com/Yuneko-dev/NekoriAPI/blob/main/packages/api/README.md#author-a-v3-plugin)
- [Authoring reference](docs/docs.md) · [Tài liệu tiếng Việt](docs/docs_vi.md)
- [Template exercises](plugins/vietnamese/broken_Template/README.md) · [Hako](plugins/vietnamese/LNHako/index.ts) · [M3U](plugins/multi/M3UPlayer/index.ts)
- Setup for [Dailymotion](plugins/multi/Dailymotion/README.md), [OneDrive](plugins/multi/OneDrive/README.md) and [YouTube](plugins/multi/YouTube/README.md)

Use a V3-capable host. The V3 release target is `nekori/v3/.dist/index.min.json`
on the raw repository host. The older `nekori/v1.0.0` feed is frozen.
This build does not generate V1/V2 or vanilla LNReader plugins.

## Install URL

```sh
https://raw.githubusercontent.com/Yuneko-dev/Nekori-plugins/nekori/v3/.dist/index.min.json
```

## Development

Use Node.js 24, npm, Git and Corepack. From this repository root in PowerShell
or Bash, run:

```bash
npm run setup
npm run build
```

`setup` fetches the NekoriAPI and NekoriReader GitHub commits pinned under
`nekoriRevisions` in [package.json](package.json) into the ignored `.nekori/`
directory. It builds the API with Corepack's pnpm, packs the reader, runs
`npm ci`, links the SDK and verifies both dependencies. Rerun setup after changing other
npm dependencies. A bare `npm ci` removes the SDK link. For a headless
build, use `npm run setup:ci` instead of `npm run setup`, as in
[CI](.github/actions/setup-v3/action.yml); this skips Electron's postinstall.

Run `npm run dev` on a graphical desktop to open Electron. Local dev and build
commands automatically switch clean checkouts to the commits in this checkout's
`package.json`. They reuse local Git objects, fetch missing commits and rebuild
stale dependencies. Reinstalling the reader can run `npm ci`. A push to an
upstream branch alone never changes these pins. Save tracked and untracked
edits in `.nekori/` before switching revisions.

For the offline exercises, first [enable Template](docs/quickstart.md#try-the-built-in-source),
then select **Nekori V3 · Mẫu thực hành** (`template.id`). Search for `trời`
and open **Bầu trời tháng tư**, chapter 1. Restart the dev
command after changing a plugin or asset. The Vite renderer needs Electron;
there is no standalone browser playground.

`npm run check:pins` is read-only. It checks Git revisions, edits, the API link and
SDK fingerprint, the reader tarball's lockfile integrity and installed files.
For local SDK development, edit `.nekori/api`, run `npm run setup:api`, then
`npm run dev:local-api` to skip only the API Git check. Save edits outside
this ignored directory before returning to the pinned sources and rerunning setup.

## Build and verify

```bash
npm run lint
npm run format:check
npm run type-check
npm run test:release
```

`type-check` runs app, plugin, webview and Electron TypeScript separately
from the build. `npm run lint:electron` checks Electron separately. The release
fixture builds its own temporary sources; the source tests need the built JS.
For local integration checks with Electron installed, run `npm run test:checks`
(includes `test:preview`) and `npm run test:webview` (source WebView).

| Command (`npm run …`) | Result |
| --- | --- |
| `build:prepare` | Sync local pins or verify CI pins, build the reader client, clean/regenerate multisrc, then build plugins and assets. |
| `build:plugins` | Bundle active sources to `.js/plugins/<language>/<folder>.js` and write `.js/entries.json` for Electron. |
| `build:assets` or `build:webviews` | Read existing bundles; copy icons/CSS and bundle reader JS into `public/static/`. |
| `build:manifest` | Read existing bundles; write `.dist/index.json` and `.dist/index.min.json`. |
| `build:full` | Run `build:prepare` then `build:manifest`. |
| `test:build` | Check discovery, catalogue, dev index, asset paths and output files against the build. |

`build:dev`, `dev` and `check:plugins` select `NEKORI_DEV_SUBSET=1`.
This permits skipping entries missing the external V3 SDK import. It does not
adapt legacy code. Run the strict build with development overrides unset before
release. A passing dev check alone does not establish catalogue completeness.

## Debug a plugin

The `template.id` examples below require the [local copy](docs/quickstart.md#try-the-built-in-source).

```bash
npm run check:plugins -- --list
npm run check:plugins -- --plugin template.id --method homepage --args '[]'
npm run check:plugins -- --plugin template.id --query 'trời' --novel /library/sky --chapter /library/sky/1
```

The checker runs real methods in Electron with a fresh profile per run. Sources
have separate settings but share the run's temporary cookie session. Use only
trusted code. For a [single chapter call](docs/quickstart.md#try-the-built-in-source),
`--args-file` avoids shell quoting. `--debug` adds diagnostics; `--inspect`
needs one plugin and method, opens DevTools and waits for you to close it.
For repeatable runs pass `--config FILE` and select `--plugin template.id`:

```json
{
  "template.id": {
    "settings": {"code": "V3"},
    "query": "trời",
    "novel": "/library/sky",
    "chapter": "/library/sky/2"
  }
}
```

`--plugin` may be repeated for smoke checks. Use `--timeout MS` and `--output FILE`
to bound and save a run. Required skipped calls, empty results, checkpoints,
timeouts and failures can fail the run. Review diagnostics before sharing.
Unattended checks cannot complete interactive prompts. Use the
[device test](docs/quickstart.md#test-on-android) to verify installation,
Hermes behavior, cookies, WebView and playback.

`npm run check:sites` builds plugin JS then probes unique static `baseUrl` values
with bounded GET requests in Chromium. It writes `broken-sites-report.json` by
default and records redirects without editing plugin metadata. `accessible` and
`blocked` exit successfully (a response does not establish usable content);
`http_error`, `network_error`, `timeout` and `invalid_url` fail. Template uses
`.invalid` by design. Use `--plugin ID` or `--url URL`, `--attempts N`,
`--concurrency N`, `--timeout MS` and `--output FILE` after `--` to narrow a run.
Both checkers support `--dns-mode secure|automatic|off`, `--doh HTTPS_URL` and
`--no-ech`; the last disables Chromium HTTPS/SVCB discovery, not DoH.

On pull requests, CI reuses the strict build and runs the Electron checker for
active plugins with changed TypeScript or JavaScript files. The job summary
shows `PASS`, `FAIL` or `INCONCLUSIVE`. Blocks, timeouts and network errors
alone are inconclusive. Empty results, method failures and incomplete runs fail
the check. The local checker still reports all of these as needing attention.

## Releases

[Publish Plugins](.github/workflows/publish-plugins.yml) builds on PRs targeting
`master` or `refactor`, manual dispatch and matching `master` pushes. It runs the
release fixture, strict build, asset checks and source fixtures. It stages the
indexes, current JS bundles and referenced assets only. Local `publish:plugins`
and `publish:plugins:windows` scripts also **stage locally**. Only matching
pushes to `master` in `Yuneko-dev/Nekori-plugins` publish automatically after
checks pass. The first publication creates `nekori/v3`; later publications
fast-forward it. Raising a plugin's version signals updates to clients; the index
is a complete snapshot, with no incremental version filter.

## License and attribution

[MIT](LICENSE). The developers are not affiliated with content providers.
For plugin issues or removal requests, [open an issue](https://github.com/Yuneko-dev/Nekori-plugins/issues).
See also the inherited [blacklist](BLACKLIST.json) and [historical Komga note](docs/komga-plugin.md).
