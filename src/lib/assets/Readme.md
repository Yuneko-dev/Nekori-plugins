# Electron reader assets

Run `npm run build:reader` after [workspace setup](../../../README.md#development).
The [build script](../../../scripts/build-reader-client.js) bundles the
[Electron transport](../reader-client.ts) with the pinned `@nekori/reader`
and copies its CSS and vendor scripts into `public/static/reader-v3/`.
The preview does not require manually copying files from Android into this folder.

Plugin icons, custom CSS and custom JS follow the separate
[plugin asset build](../../../docs/docs.md#assets-and-catalogue).
