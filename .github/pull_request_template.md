# Plugin contribution checklist

- [ ] Bump the plugin's `version` for changes to published code or assets; preserve IDs and saved paths.
- [ ] For source changes, check the [V3 contract](../docs/docs.md), run `npm run type-check`, `npm run build:full` and `npm run test:build`.
- [ ] Describe what you tested in Electron or Nekori on Android, including any device-only behavior still untested.
- [ ] Reference related issues in the PR body (e.g. Closes #xyz)
