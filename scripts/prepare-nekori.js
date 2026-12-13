import { execFileSync } from 'node:child_process';
import { lstatSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';

function ensureDirectory(path) {
  mkdirSync(path, { recursive: true });
  if (!lstatSync(path).isDirectory())
    throw new Error(`Expected a local directory at ${path}`);
}

const { nekoriRevisions } = JSON.parse(readFileSync('package.json', 'utf8'));
ensureDirectory('.nekori');
for (const [key, repo] of [
  ['api', 'NekoriAPI'],
  ['reader', 'NekoriReader'],
]) {
  const sha = nekoriRevisions[key];
  if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error(`Invalid ${repo} pin`);
  const cwd = `.nekori/${key}`;
  const git = (...args) =>
    execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  ensureDirectory(cwd);
  const gitDir = lstatSync(`${cwd}/.git`, { throwIfNoEntry: false });
  if (gitDir && !gitDir.isDirectory())
    throw new Error(`Expected a standalone Git checkout at ${cwd}`);
  if (!gitDir) {
    if (readdirSync(cwd).length) throw new Error(`Expected empty ${cwd}`);
    git('init', '--quiet');
    // Keep the packed reader identical on Windows and Linux.
    git('config', 'core.autocrlf', 'false');
  }
  if (git('status', '--porcelain', '--untracked-files=normal'))
    throw new Error(`Save your edits in ${cwd} before running setup.`);
  if (git('rev-parse', '--revs-only', 'HEAD') === sha) continue;
  git(
    'fetch',
    '--no-tags',
    '--depth=1',
    `https://github.com/Yuneko-dev/${repo}.git`,
    sha,
  );
  git('checkout', '--quiet', '--detach', 'FETCH_HEAD');
  if (git('rev-parse', 'HEAD') !== sha)
    throw new Error(`Wrong ${repo} revision`);
}
