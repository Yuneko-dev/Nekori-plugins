#!/usr/bin/env bash
# Local command only stages the release. The gated workflow owns publication.
set -euo pipefail
if (( $# )); then echo 'Only the checked-out V3 source is supported.' >&2; exit 1; fi
if [[ -n "${NEKORI_DEV_SUBSET:-}" || -n "${USER_CONTENT_BASE:-}" ]]; then echo "Refusing development release" >&2; exit 1; fi
npm run build:full
npm run test:build
node scripts/stage-v3-release.js
