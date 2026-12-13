# Shared helper facades

These local `@libs/*` aliases include compatibility code. The V3 plugin build
keeps imports external. [Electron's module map](../lib/v3-host.ts) supplies
`@libs/fetch`, `@libs/pluginError`, `@libs/isAbsoluteUrl` and UTF-8 helpers in
`@libs/utils`. A local file or an [approved import](../../eslint/rules.js) does
not guarantee a binding on every host.

Use `@nekori/api/plugin` for types and input definitions, `ctx.fetch` for
requests, `ctx.storage` for plugin data and `ctx.settings` for settings.
See [the V3 reference](../../docs/docs.md) before adding a dependency.

> [!NOTE]
> Utility functions and helper libraries are based on LNReader implementations:
> - [`pluginManager.ts`](https://github.com/lnreader/lnreader/blob/master/src/plugins/pluginManager.ts)
> - [`libs`](https://github.com/lnreader/lnreader-plugins/tree/master/src/libs)
