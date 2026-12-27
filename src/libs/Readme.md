# Shared helper facades

The V3 build keeps package imports external. [Electron](../lib/v3-host.ts) uses
NekoriAPI's per-source compatibility modules for fetch, errors, URL checks,
UTF-8 and AES. The local pluginError alias re-exports the SDK for tooling.

Use `@nekori/api/plugin` for types and input definitions, `ctx.fetch` for
requests, `ctx.storage` for plugin data and `ctx.settings` for settings.
See [the V3 reference](../../docs/docs.md) before adding a dependency.

> [!NOTE]
> Utility functions and helper libraries are based on LNReader implementations:
> - [`pluginManager.ts`](https://github.com/lnreader/lnreader/blob/master/src/plugins/pluginManager.ts)
> - [`libs`](https://github.com/lnreader/lnreader-plugins/tree/master/src/libs)
