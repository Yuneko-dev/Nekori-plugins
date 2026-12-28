import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const root = path.resolve(import.meta.dirname, '..');
const pluginId = 'checker.fixture';
fs.mkdirSync(path.join(root, '.js'), { recursive: true });
const tempDir = fs.mkdtempSync(path.join(root, '.js/plugin-check-regression-'));
const pluginScript = path.join(tempDir, 'scripts', 'check-plugins.js');
const work = '/work//opaque#fragment';
const chapter = work + '/chapter';
const method = (result, name) =>
  result.methods.find(item => item.method === name);
const assertStatus = (result, name, status) =>
  assert.equal(method(result, name)?.status, status, name);

function main() {
  // Exercise the unchanged CLI in its own workspace, never replacing local bundles/indexes.
  for (const file of [
    'package.json',
    'tsconfig.json',
    'vite.config.ts',
    'index.html',
    'scripts/check-plugins.js',
    'scripts/check-network.js',
    'scripts/plugin-build-utils.js',
    'scripts/build-plugins.js',
  ]) {
    fs.mkdirSync(path.dirname(path.join(tempDir, file)), { recursive: true });
    fs.copyFileSync(path.join(root, file), path.join(tempDir, file));
  }
  for (const dir of ['src', 'electron'])
    fs.cpSync(path.join(root, dir), path.join(tempDir, dir), {
      recursive: true,
      filter: source => path.basename(source) !== 'dist-electron',
    });
  // Do not inherit the checkout's warm node_modules/.vite cache. The first case
  // must survive dependency optimization/reload just like a fresh CI runner.
  const cacheDir = path.join(tempDir, '.vite-cold');
  const viteConfig = path.join(tempDir, 'vite.config.ts');
  fs.writeFileSync(
    viteConfig,
    fs
      .readFileSync(viteConfig, 'utf8')
      .replace(
        'export default defineConfig({',
        `export default defineConfig({\n  cacheDir: ${JSON.stringify(cacheDir)},`,
      ),
  );
  const sourceDir = path.join(tempDir, 'plugins', 'english', 'Checker');
  fs.mkdirSync(sourceDir, { recursive: true });
  fs.copyFileSync(
    path.join(root, 'scripts/fixtures/checker-plugin.js'),
    path.join(sourceDir, 'index.ts'),
  );
  assert.equal(runProcess(['scripts/build-plugins.js']), 0);

  runCase('valid', result => {
    for (const name of [
      'homepage',
      'homepageAction',
      'search',
      'details',
      'getChapterPage',
      'chapter',
      'resolveUrl:work',
      'resolveUrl:chapter',
    ])
      assertStatus(result, name, 'passed');
    assert.equal(result.status, 'passed');
    assert.deepEqual(method(result, 'getChapterPage').args, [
      { path: work, page: 2 },
    ]);
    assert.deepEqual(method(result, 'chapter').args, [{ path: chapter, work }]);
    for (const kind of ['work', 'chapter'])
      assert.deepEqual(method(result, 'resolveUrl:' + kind).args, [
        { path: kind === 'work' ? work : chapter, kind },
      ]);
  });
  assert.ok(
    fs.existsSync(path.join(cacheDir, 'deps', '_metadata.json')),
    'The cold-start regression must use its own dependency cache',
  );
  runCase('empty', result => {
    assert.equal(result.status, 'needs_attention');
    assertStatus(result, 'homepageAction', 'empty');
    assertStatus(result, 'details', 'skipped');
  });
  runCase('failure', result => {
    assert.equal(result.status, 'needs_attention');
    assertStatus(result, 'homepageAction', 'failed');
  });
  const argsPath = path.join(tempDir, 'args.json');
  fs.writeFileSync(argsPath, '\uFEFF' + JSON.stringify([{ path: work }]));
  runCase(
    'direct',
    result => {
      assert.equal(result.mode, 'single_method');
      assert.equal(result.methods.length, 1);
      assertStatus(result, 'details', 'passed');
      assert.deepEqual(result.methods[0].args, [{ path: work }]);
    },
    ['--method', 'details', '--args-file', argsPath, '--debug'],
    0,
  );
  runCase(
    'direct-error',
    result => {
      assert.equal(result.status, 'needs_attention');
      assertStatus(result, 'details', 'failed');
      assert.match(result.methods[0].stack, /fixture failure/);
      assert.ok(!JSON.stringify(result).includes('regression-secret'));
    },
    [
      '--method',
      'details',
      '--args',
      '[{"path":"/invalid?token=regression-secret"}]',
      '--debug',
    ],
    1,
  );
  for (const args of [
    ['--method', 'details', '--args', '{}'],
    ['--args', '[]'],
  ])
    assert.equal(runProcess([pluginScript, '--plugin', pluginId, ...args]), 1);
  fs.writeFileSync(argsPath, JSON.stringify([{ path: chapter, work }]));
  runCase(
    'direct-chapter',
    result => {
      assertStatus(result, 'chapter', 'passed');
      const content = result.methods[0].result;
      assert.equal(content.contentType, 'video');
      assert.equal(content.state, 'ready');
      assert.equal(content.noCache, true);
      assert.equal(content.noPrefetch, true);
      assert.equal(content.html.type, 'string');
      assert.ok(content.html.length > 0);
      assert.ok(!JSON.stringify(content).includes('<meta'));
    },
    ['--method', 'chapter', '--args-file', argsPath, '--debug'],
    0,
  );
  runCase(
    'direct-empty',
    result => {
      assert.equal(result.mode, 'single_method');
      assert.equal(result.status, 'needs_attention');
      assertStatus(result, 'search', 'empty');
    },
    ['--method', 'search', '--args', '[{"query":"missing","page":1}]'],
    1,
  );
  console.log(
    'Plugin checker fixture passed (smoke traversal, explicit args, stack, redaction, status, malformed args).',
  );
}

function runCase(
  name,
  validate,
  extraArgs = [],
  expectedCode = name === 'valid' ? 0 : 1,
) {
  const configPath = path.join(tempDir, `${name}.json`);
  const outputPath = path.join(tempDir, `${name}-report.json`);
  fs.writeFileSync(
    configPath,
    JSON.stringify({
      [pluginId]: { settings: { outcome: name } },
    }),
  );
  const exitCode = runProcess([
    pluginScript,
    '--plugin',
    pluginId,
    '--config',
    configPath,
    '--timeout',
    '5000',
    '--output',
    outputPath,
    '--dns-mode',
    'off',
    ...extraArgs,
  ]);
  const report = JSON.parse(fs.readFileSync(outputPath, 'utf8'));
  const result = report.results?.[0];
  assert.ok(
    result && !result.reason,
    `${name}: ${result?.reason || report.reason || 'missing result'}`,
  );
  assert.notEqual(result.methods[0]?.method, 'load', result.methods[0]?.reason);
  validate(result);
  assert.equal(exitCode, expectedCode, name);
}

function runProcess(args) {
  const child = spawnSync(process.execPath, args, {
    cwd: tempDir,
    stdio: 'inherit',
    env: { ...process.env, NEKORI_DEV_SUBSET: '' },
    windowsHide: true,
  });
  if (child.error) throw child.error;
  return child.status;
}

try {
  main();
} finally {
  fs.rmSync(tempDir, { recursive: true, force: true });
}
