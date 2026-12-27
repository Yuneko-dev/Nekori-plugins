# Writing a Nekori V3 plugin

[Tiếng Việt](docs_vi.md) · [Workspace setup](../README.md#development) ·
[NekoriAPI V3 authoring guide](https://github.com/Yuneko-dev/NekoriAPI/blob/main/packages/api/README.md#author-a-v3-plugin) ·
[Runnable offline example](quickstart.md#write-an-offline-plugin) ·
[Full Template source](../plugins/vietnamese/broken_Template/index.ts)

## Which API runs where?

| Layer | Responsibility |
| --- | --- |
| Source `index.ts` | Import `definePlugin`, enums and types from **`@nekori/api/plugin`**. Default-export its result. Implement operations using the supplied context. |
| Host | **`@nekori/api`** provides `init`, runtime handles and catalogue normalization. [Electron](../src/lib/v3-host.ts) supplies networking, storage, cookies, WebView and modules. Android uses its own React Native/Hermes host. Host setup, RPC and `@nekori/api/react-native` bindings do not belong in plugin code. |
| Reader document | [NekoriReader](https://github.com/Yuneko-dev/NekoriReader) owns `window.nekori`, DOM and playback. `webview/index.ts` runs here, separate from the source. |

This repository builds authored V3 JS only. Migrate older class-based plugins to the SDK.
Replace `site` with `baseUrl`, move asset names under `assets`, and return
`title` and `path` rather than `name` and a navigable URL. Replace
`popularNovels`, `searchNovels`, `parseNovel`, `parsePage` and `parseChapter`
with the operations below. Android can normalize older LNReader/V1/V2 sources
through the API's private adapter. The V3-only Electron host and build do not
use that adapter. Android runs source JS in headless Hermes and renders chapters
in a separate WebView with native controls.

## Source layout and identity

Create `plugins/<language>/<folder>/index.ts`. If supplying an icon, put it
alongside the entry. Use an existing language folder or an SDK-supported language.
The SDK resolves `lang` from metadata and the folder.
Prefix the source folder with `broken_` to disable
it. `plugins/multisrc` holds generators; change the generator for generated sources.

- Use `apiVersion: 3`, a unique stable `id`, `name`, a numeric dotted `version`
  such as `1.0.0`, `baseUrl` and `hostPermissions`. Bump `version`
  for published changes including assets. Preserve the name, language and exact
  work/chapter paths so existing libraries can find the same content. Android's
  source identity depends on the lowercased name and language. An update needs
  a higher numeric version; changing only a prerelease suffix is insufficient.
- Declare `defaultContentType` and `contentWarning` with SDK enums as appropriate.
  For cover requests, `imageRequestInit` can specify string headers such as
  `Referer`. Omit missing artwork. Omit `outputTarget` or use `OutputTarget.JavaScript`.
- Keep module initialization independent of the host. The [build evaluator](../scripts/plugin-build-utils.js)
  executes trusted CommonJS code, gives `require` the real SDK and empty objects
  for other packages, then validates `module.exports.default` and creates the
  dispatcher. Call host helpers inside operations. Keep relative imports inside
  your source. All package imports remain external.

## Operations and results

The left column names the host handle and CLI `--method`. The right column is
what you implement in `definePlugin`. Operations take one object when input is
needed. The host supplies context, ownership and session information.

| Host operation | Source implementation |
| --- | --- |
| `homepage` | `renderHomepage(ctx)` returns cards. Use `HomepageType.Popular`, `Latest` or `Custom` with `title` and a stable `value`. |
| `homepageAction` | In the second argument of `definePlugin`, register `events.handle(NekoriEvents.HomepageAction, ({ ctx, action, page }) => …)` to return a work page. Match the declared card type and custom value. |
| `search` | `search({ ctx, query, filters, page })` returns a work page. Support plain text with `{}` filters and filter-only queries with `query: ''`. |
| `details` | `details({ ctx, path })` returns the work, `layout` and `chapters`. |
| `getChapterPage` | For paged works, `getChapterPage({ ctx, path, page })` returns `{ chapters }` for that work and numeric page. |
| `chapter` | `chapter({ ctx, work, path })` receives the raw owning work path and the chapter path. Return a `ChapterResult`. |
| `resolveUrl` | `resolveUrl({ ctx, path, kind })` returns a URL string for `kind: 'work'` or `'chapter'`. The host receives `{ url }`. |
| `filters`, `settings` | `getFilters(ctx)` and `getSettings({ savedSettings, signal })` return input definitions. The host receives `{ definitions, values }`. |
| `filterSuggestions` | Register `NekoriEvents.InputAutocomplete` with `events.handle` for autocomplete inputs. Return `{ label, value }` options as an array. |

Pages start at **1**. Return `{ items, hasNextPage }` with optional `totalPages`;
filter before paging. An empty final result is `{ items: [], hasNextPage: false }`.
Work items need `path` and `title`; optional fields include `cover` and `contentType`.
Details can add `summary`, `authors`, `artists`, `genres`, `alternativeNames`,
`status`, `ratingOutOfFive` and `banner`. Use arrays for names and genres. A
supported field in the SDK does not imply a matching Android view.

Supply chapters oldest first with `path`, `title` and optional `number`, ISO
`releasedAt`, `scanlators`, `contentType`, `cover` and `coverAspectRatio`. Omit
unreliable dates. Never rewrite a saved `path` to match a mirror. Resolve URLs
for requests and external actions separately.

| `ChapterLayout` | `details` and chapter paging |
| --- | --- |
| `Flat` | All chapters, no volume labels. |
| `Volume` | All chapters; chapter `page` is a volume **label** such as `Vol. 2`. |
| `Paged` | First page and positive `totalPages`. Allow direct requests for any page without a previous call. |

For a concrete page request, [enable Template](quickstart.md#try-the-built-in-source)
and save this as `args.json`:

```json
[{"path":"/library/moon","page":2}]
```

```sh
npm run check:plugins -- --plugin template.id --method getChapterPage --args-file args.json
```

Expect a chapter at `/library/moon/2` of type `video`. Fetching its content
without configuring a clip returns a checkpoint. See [CLI usage](../README.md#debug-a-plugin).

## Inputs, events and storage

[Template inputs](../plugins/vietnamese/broken_Template/inputs.ts) cover text, password,
multi-text, number, range, date/time, checkbox, include/exclude checkbox, switch,
picker, radio, color, group and separator. Use stable field `key`s, localized
`label`s, `InputType` and typed `defaultValue`s. Use option values for requests.
`MultiText` is a string array; `XCheckbox` is `{ include: string[], exclude: string[] }`.
Do not wrap values in legacy `{ type, value }` objects. The [listing UI](../src/lib/filter-utils.ts)
routes nonempty filter maps to search even without keywords. For autocomplete,
enable `autocomplete: true` on Text or MultiText and distinguish `kind`, `key`
and `query` in the handler.

`ctx.settings` holds resolved settings. Choose `SettingPersistence.Persistent`,
`Session` or `UntilUpdate`. In Electron, switching sources closes the previous
session. A different JS SHA-256 triggers activation and clears until-update
values. Android verifies the code and declared assets together during activation.
`resolveBaseUrl({ defaultUrl, settings })` chooses a base at load time;
reload after changing a mirror. CLI `--config` takes settings keyed by plugin ID.

Use `ctx.storage.get`, `set`, `delete` and `getAllKeys` for source-owned data.
`ctx.storage.set('lastRead', path, Date.now() + 30_000)` sets an absolute expiry
in milliseconds. `events.handle` answers requests; `events.on` observes `Ready`,
`SettingChange` or `StorageChange`. Avoid writing back to the same observed key.
Cookies, plugin data, settings and document storage have different lifetimes.

## Networking and source WebView

For source-specific pacing, see [NekoriAPI's `ctx.fetch` rules](https://github.com/Yuneko-dev/NekoriAPI/blob/main/packages/api/README.md#limit-requests-made-with-ctxfetch)
and the [Template example](../plugins/vietnamese/broken_Template/index.ts).

Pass `ctx.signal` to `ctx.fetch` and `delay`; check `response.ok` before parsing.
Use `ctx.baseUrl` for the resolved site. [Hako](../plugins/vietnamese/LNHako/index.ts)
shows domain selection and query encoding. The [lint rules](../eslint/rules.js)
allow the V3 SDK and host modules. The [Electron module map](../src/lib/v3-host.ts)
supplies `cheerio`, `dayjs`, `htmlparser2`'s `Parser`, `urlencode`,
`node-html-markdown`, `@nekori/utils` and `@nekori/cookie`; the API provides
`@nekori/webview`. Legacy `@libs/*`, `@nekori/aes`, `@nekori/pluginMetadata`
and `@nekori/plugin` are unavailable to V3 sources. Unknown modules warn and return
`undefined`. Verify support in the target host. Throw ordinary `Error` objects;
set a numeric `status` for HTTP failures. The checker treats 401, 403, 429 and 503
as blocked requests and also recognizes challenge/login messages.

Declare extra origins such as `https://media.example.invalid/*` in `hostPermissions`
for hosts enforcing cookie and explicit chapter-origin access. Electron sets
`enforceHostPermissions: false`; optional enforcement is also off on Android.
This list does not restrict general fetch or
Chromium traffic. Use trusted sources only. `@nekori/cookie` exposes host-bound
functions; `flush()` concerns cookies only. Avoid putting credentials in URLs,
logs, saved fixtures or examples.

For a dynamic page in the **source**, import `{ webview }` from `@nekori/webview`
on a host providing the backend. [The demo](../plugins/vietnamese/broken_Template/webview-demo.ts)
uses `webview.run({ signal: ctx.signal, timeout: 20_000 }, async page => …)`.
Register `addInitScript` before `load` or `loadHtml`; await `waitFor` and
`evaluate` using script bodies and JSON arguments. Use `show` and `hide` for
interaction within the callback. Keep the page within its operation. `@libs/webview`
is reserved. No automatic challenge solver is implied.

## Chapters, reader and video

For a successful response use `ChapterState.Ready`, `contentType` (`Novel`,
`Image`, `Mixed` or `Video` from `ContentType`) and rendered `html`. Escape
external text and attributes. `noCache` prevents response reuse; `noPrefetch`
stops read-ahead. Neither flag alone forbids a download. Keep these fields on
the result, outside HTML. If the user must act, return a checkpoint such as:

```json
{"state":"checkpoint","message":"Select a clip in settings.","noCache":true,"noPrefetch":true}
```

Optional interaction HTML can accompany the message. Checks report it as
blocked and [EPUB export](../src/hooks/useEpubExport.ts) stops. Never return
a login page as a ready chapter.

Three script lifetimes are distinct: a source WebView, a chapter's optional
`injectDocumentStartJavaScript`, and the reader's `assets.customJS`. Electron
preload runs the chapter script before HTML scripts in its top-level document.
A reload reruns it; appending content in the same document does not. Preview
uses `origin` as a base for a data document. Verify actual origins, document-start
support, cookies, cancellation and media behavior on Android.

Use delegated DOM listeners for appended chapters, as in [Template](../plugins/vietnamese/broken_Template/webview/index.ts).
Use `window.nekori` in reader code, with types from `@nekori/reader`. The
[Electron reader client](../src/lib/reader-client.ts) handles refetch and copy,
reports reader errors and rejects unsupported commands. Reader scripts do not
receive `ctx`. Do not ship a second reader or use private native transports.

For direct video, set `contentType: ContentType.Video` and emit these HTML tags
with an escaped, playable URL in place of the example:

```html
<meta name="nekori-video-mode" content="direct">
<meta name="nekori-video-type" content="m3u8">
<meta name="nekori-video-url" content="https://media.example.invalid/live.m3u8">
```

[Preview](../src/lib/preview-document.ts) accepts `m3u8`, `mpd`, `video-file`
and `iframe`. Optional metadata includes `nekori-video-poster` and
`nekori-video-thumbnails`; `id="nekori-video-disable-progress"` suppresses
progress. Compare [M3U direct mode](../plugins/multi/M3UPlayer/index.ts) with
[KKPhim's lazy player](../plugins/vietnamese/KKPhim/webview/index.ts), which
checks `window.nekori.player` before `playHls`. Playback does not guarantee
device codec support or offline downloads. Android does not download DASH,
DRM-protected or iframe chapters.

## Assets and catalogue

`assets` and each of its fields are optional. Omit `assets` when there are no
files. CSS and JavaScript can each be supplied without an icon. A declared icon
still requires its source file.

| `assets` key | Source | Published row under `assets` |
| --- | --- | --- |
| `icon` | File matching the output basename beside `index.ts` | `iconUrl` |
| `customCSS` | `webview/style.css`, copied unchanged | `customCSSUrl` |
| `customJS` | `webview/index.ts` or `index.js`, bundled as ES2020 IIFE | `customJSUrl` |

A bare filename becomes `src/<id>/<filename>` under `public/static/`. A valid
relative path containing `/` stays relative to that root. No URLs, traversal,
backslashes or query strings. [The build](../scripts/build-webviews.js) rejects
missing declared sources, undeclared CSS/JS entries and case-insensitive output
collisions. CSS dependencies are not copied automatically.

The [manifest script](../scripts/build-plugin-manifest.js) writes a JSON **array**
to both indexes. Each [row](../scripts/v3-release.js) includes source metadata,
`url` for the JS bundle and nested download URLs for assets. `baseUrl` points to
the source website. `USER_CONTENT_BASE` overrides the distribution root, not the
site. Neither `.js/entries.json` (local `entry` paths) nor the SDK-normalized
catalogue object is an install URL. Android needs the index, bundles and referenced
assets, not this repository's Electron reader client. See [build and CI](../README.md#build-and-verify)
and [device installation](quickstart.md#test-on-android).
