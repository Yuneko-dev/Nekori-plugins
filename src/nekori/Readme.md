# Nekori aliases and the V3 SDK

Use **`@nekori/api/plugin`** for plugin authoring. The linked NekoriAPI package
provides `definePlugin`, types and enums. `plugin.ts` and `pluginMetadata.ts`
here describe older class-based plugins. They do not define the V3 contract.

The `@nekori/*` path mapping in [tsconfig.json](../../tsconfig.json) helps with
local development. It does not install these files into the host. Plugin bundles
retain package imports. [Electron](../lib/v3-host.ts) uses `@nekori/api` to create
the runtime, supplies `@nekori/utils` and cookie bindings, and connects the source
WebView backend. [webview.ts](webview.ts) declares the virtual API. The host
also supplies the deprecated `@nekori/aes` module for existing sources.

Check [V3 authoring](../../docs/docs.md) and the
[WebView exercise](../../plugins/vietnamese/broken_Template/webview-demo.ts) for usage.
The reader document has a separate `window.nekori` API.
