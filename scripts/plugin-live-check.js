import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import process from 'node:process';

import { compiledPlugins } from './plugin-build-utils.js';

export function changedIds(plugins, files) {
  const code = files.filter(file => /\.[jt]s$/.test(file));
  return plugins
    .filter(({ dir }) => code.some(file => file.startsWith(dir + '/')))
    .map(({ plugin }) => plugin.id);
}

export function verdict({ status, methods, reason }) {
  if (reason || !methods.length) return 'FAIL';
  const errors = methods.filter(m => !['passed', 'skipped'].includes(m.status));
  if (errors.length)
    return errors.every(m =>
      ['blocked', 'timeout', 'network_error'].includes(m.status),
    )
      ? 'INCONCLUSIVE'
      : 'FAIL';
  return status === 'passed' ? 'PASS' : 'FAIL';
}

if (import.meta.main) {
  // On pull_request HEAD is the merge commit. Its first parent is the target branch.
  const paths = execFileSync(
    'git',
    [
      'diff',
      '--name-only',
      '-z',
      '--no-renames',
      'HEAD^1',
      'HEAD',
      '--',
      'plugins',
    ],
    { encoding: 'utf8' },
  );
  const ids = changedIds(compiledPlugins(), paths.split('\0'));
  if (!ids.length) console.log('No active plugin code changed.');
  else {
    const output = '.js/live-check-' + process.pid + '.json';
    const run = spawnSync(
      process.execPath,
      [
        'scripts/check-plugins.js',
        '--output',
        output,
        ...ids.flatMap(id => ['--plugin', id]),
      ],
      { stdio: 'inherit' },
    );
    if (run.error) throw run.error;
    const report = JSON.parse(fs.readFileSync(output, 'utf8'));
    if (
      report.reason ||
      !['passed', 'needs_attention'].includes(report.status) ||
      run.status !== (report.status === 'passed' ? 0 : 1)
    )
      throw new Error('Plugin checker did not finish normally');
    for (const id of ids) {
      const result = report.results.find(item => item.id === id);
      if (!result) throw new Error('Missing result for ' + id);
      const outcome = verdict(result);
      const line = '- ' + outcome + ' ' + id;
      console.log(line);
      if (process.env.GITHUB_STEP_SUMMARY)
        fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, line + '\n');
      if (outcome === 'FAIL') process.exitCode = 1;
    }
  }
}
