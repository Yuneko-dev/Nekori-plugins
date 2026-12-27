# Nekori host modules

Use **`@nekori/api/plugin`** for plugin authoring. The linked NekoriAPI package
provides `definePlugin`, types and enums.

The explicit path mappings in [tsconfig.json](../../tsconfig.json) support local
authoring for `@nekori/utils`, `@nekori/cookie` and `@nekori/webview`. Bundles
retain package imports. [Electron](../lib/v3-host.ts) supplies utilities and cookie
bindings and connects the API's source WebView backend. [webview.ts](webview.ts)
declares that virtual API. LNReader compatibility helpers remain private to the API
and are unavailable to authored V3 sources.

Check [V3 authoring](../../docs/docs.md) and the
[WebView exercise](../../plugins/vietnamese/broken_Template/webview-demo.ts) for usage.
The reader document has a separate `window.nekori` API.
