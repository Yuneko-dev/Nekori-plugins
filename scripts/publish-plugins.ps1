# Like the POSIX entry point, prepare a local artifact; never change refs.
$ErrorActionPreference = 'Stop'
if ($args.Count -or $env:NEKORI_DEV_SUBSET -or $env:USER_CONTENT_BASE) {
    throw 'Only a complete V3 release build may be staged.'
}
npm run build:full
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
npm run test:build
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
node scripts/stage-v3-release.js
exit $LASTEXITCODE
