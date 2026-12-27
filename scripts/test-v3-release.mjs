import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import test from 'node:test';
import { fileURLToPath, URL } from 'node:url';

import { planAssets } from './build-webviews.js';

const fixture = [
  'import { definePlugin, NekoriEvents } from "@nekori/api/plugin";',
  'export default definePlugin({',
  'apiVersion: 3, id: "fixture", name: "V3 fixture", version: "1.0.1",',
  'baseUrl: "https://fixture.invalid", hostPermissions: [],',
  'assets: { icon:"icon.png", customJS:"reader.js", customCSS:"reader.css" },',
  'renderHomepage() { return []; }, details() {}, chapter() {},',
  '}, events => { events.handle(NekoriEvents.HomepageAction, () => ({items:[],hasNextPage:false})); });',
].join('\n');

test('revision setup corrects clean pins only after checking both working trees', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nekori-pins-'));
  t.after(() => {
    if (
      fs.realpathSync(root) !==
      path.join(fs.realpathSync(os.tmpdir()), path.basename(root))
    )
      throw new Error('Unexpected test path');
    fs.rmSync(root, { recursive: true, force: true });
  });
  const git = (key, ...args) =>
    execFileSync('git', args, {
      cwd: path.join(root, '.nekori', key),
      encoding: 'utf8',
      stdio: 'pipe',
    }).trim();
  const previous = {};
  const pins = {};
  for (const key of ['api', 'reader']) {
    const dir = path.join(root, '.nekori', key);
    fs.mkdirSync(dir, { recursive: true });
    git(key, 'init', '--quiet');
    git(key, 'config', 'user.name', 'Pin fixture');
    git(key, 'config', 'user.email', 'fixture@example.invalid');
    git(key, 'config', 'commit.gpgsign', 'false');
    fs.writeFileSync(path.join(dir, 'revision.txt'), 'previous');
    git(key, 'add', 'revision.txt');
    git(key, 'commit', '--quiet', '-m', 'previous');
    previous[key] = git(key, 'rev-parse', 'HEAD');
    git(key, 'commit', '--quiet', '--allow-empty', '-m', 'pinned');
    pins[key] = git(key, 'rev-parse', 'HEAD');
    git(key, 'checkout', '--quiet', '--detach', previous[key]);
  }
  fs.writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({ nekoriRevisions: pins }),
  );
  const run = script =>
    execFileSync(
      process.execPath,
      [fileURLToPath(new URL('./' + script + '.js', import.meta.url))],
      { cwd: root, encoding: 'utf8', stdio: 'pipe' },
    );
  function assertHeads(expected) {
    for (const key of ['api', 'reader'])
      assert.equal(git(key, 'rev-parse', 'HEAD'), expected[key]);
  }
  assert.throws(() => run('check-nekori-pins'), /expected .*Run npm run setup/);
  assertHeads(previous);
  run('prepare-nekori');
  assertHeads(pins);
  for (const key of ['api', 'reader'])
    git(key, 'checkout', '--quiet', '--detach', previous[key]);
  for (const name of ['untracked.txt', 'revision.txt']) {
    const file = path.join(root, '.nekori/reader', name);
    fs.writeFileSync(file, 'local edits');
    assert.throws(
      () => run('prepare-nekori'),
      /Save your edits in .nekori\/reader/,
    );
    assertHeads(previous);
    assert.equal(fs.readFileSync(file, 'utf8'), 'local edits');
    if (name === 'revision.txt') git('reader', 'restore', name);
    else fs.unlinkSync(file);
  }
});

test('V3-only publication is scoped to current bundles, never a stale legacy feed', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nekori-v3-release-'));
  t.after(() => {
    if (
      fs.realpathSync(root) !==
      path.join(fs.realpathSync(os.tmpdir()), path.basename(root))
    )
      throw new Error('Unexpected test path');
    fs.rmSync(root, { recursive: true, force: true });
  });
  function write(name, content) {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
  function run(task, fail, subset = false) {
    const script = fileURLToPath(new URL('./' + task + '.js', import.meta.url));
    const result = spawnSync(process.execPath, [script], {
      cwd: root,
      encoding: 'utf8',
      env: {
        ...process.env,
        GITHUB_REPOSITORY: 'Example/Plugins',
        GITHUB_OUTPUT: '',
        USER_CONTENT_BASE: '',
        BRANCH: 'nekori/v1.0.0',
        NEKORI_DEV_SUBSET: subset ? '1' : '',
      },
    });
    if (result.error) throw result.error;
    if (fail) {
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, fail);
    } else assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  }
  const dir = 'plugins/english/Fixture/';
  write(dir + 'index.ts', fixture);
  const sample = {
    dir: path.join(root, dir),
    plugin: { assets: { icon: 'icon.png' } },
  };
  assert.throws(() => planAssets([sample]), /missing icon source/);
  write(dir + 'icon.png', 'test icon');
  assert.throws(() => planAssets([sample, sample]), /asset collision/);
  write(dir + 'webview/index.ts', 'console.log("fixture");');
  write(dir + 'webview/style.css', 'body{}');
  write(
    'plugins/english/Plain/index.ts',
    fixture.replace('"fixture"', '"plain"').replace(/^assets:.*$/m, ''),
  );
  write(
    'plugins/english/Reader/index.ts',
    fixture.replace('"fixture"', '"reader"').replace('icon:"icon.png", ', ''),
  );
  write('plugins/english/Reader/webview/index.ts', 'console.log("reader");');
  write('plugins/english/Reader/webview/style.css', 'body{}');
  write('.dist/plugins.min.json', 'legacy');
  write('public/static/unused.css', 'unrelated');
  write('plugins/english/broken_Skip/index.ts', 'export default {};');
  run('build-plugins');
  run('build-webviews');
  run('build-plugin-manifest');
  run('check-plugin-assets');
  run('stage-v3-release');
  const release = fs
    .readdirSync(path.join(root, '.js'))
    .find(name => name.startsWith('release-'));
  const out = path.join(root, '.js', release);
  const index = JSON.parse(
    fs.readFileSync(path.join(out, '.dist/index.min.json'), 'utf8'),
  );
  assert.equal(index.length, 3);
  const plugin = index.find(item => item.id === 'fixture');
  assert.deepEqual(index.find(item => item.id === 'plain').assets, {});
  const reader = index.find(item => item.id === 'reader');
  assert.deepEqual(Object.keys(reader.assets).sort(), [
    'customCSSUrl',
    'customJSUrl',
  ]);
  assert(fs.existsSync(path.join(out, 'public/static/src/reader/reader.css')));
  assert(fs.existsSync(path.join(out, 'public/static/src/reader/reader.js')));
  assert.equal(plugin.apiVersion, 3);
  assert.equal(plugin.lang, 'English');
  assert.deepEqual(plugin.hostPermissions, []);
  assert.equal(
    plugin.url,
    'https://raw.githubusercontent.com/Example/Plugins/nekori/v3/.js/plugins/english/Fixture.js',
  );
  assert.equal(
    plugin.assets.customJSUrl,
    'https://raw.githubusercontent.com/Example/Plugins/nekori/v3/public/static/src/fixture/reader.js',
  );
  assert(fs.existsSync(path.join(out, '.js/plugins/english/Fixture.js')));
  assert(fs.existsSync(path.join(out, 'public/static/src/fixture/reader.css')));
  assert(!fs.existsSync(path.join(out, '.dist/plugins.min.json')));
  assert(!fs.existsSync(path.join(out, 'public/static/unused.css')));
  assert.equal(
    fs.readFileSync(path.join(root, '.dist/plugins.min.json'), 'utf8'),
    'legacy',
  );
  write('plugins/english/Old/index.ts', 'export default { minApiVersion:2 };');
  run('build-plugins', /1\/4 active sources pending/);
  run('build-plugins', null, true);
  run('stage-v3-release', /development build/, true);
  run('stage-v3-release', /Missing .*Old.js/);
  write(
    dir + 'index.ts',
    fixture.replace('apiVersion: 3', 'apiVersion: 3, outputTarget: "hermes"'),
  );
  run('build-plugins', /JavaScript only/, true);
  write(dir + 'index.ts', fixture.replace('apiVersion: 3', 'apiVersion: 2'));
  run('build-plugins', /apiVersion must be 3/, true);
});
