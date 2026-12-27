import { execFileSync, spawnSync } from 'node:child_process';
import { lstatSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';

function ensureDirectory(path, sync) {
  if (sync) mkdirSync(path, { recursive: true });
  if (!lstatSync(path, { throwIfNoEntry: false })?.isDirectory())
    throw new Error(
      `Expected a local directory at ${path}. Run npm run setup.`,
    );
}

export function checkRevisions(sync, localApi = false) {
  const { nekoriRevisions } = JSON.parse(readFileSync('package.json', 'utf8'));
  const changed = [];
  ensureDirectory('.nekori', sync);
  for (const [key, repo] of [
    ['api', 'NekoriAPI'],
    ['reader', 'NekoriReader'],
  ]) {
    if (key === 'api' && localApi) continue;
    const sha = nekoriRevisions[key];
    if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error(`Invalid ${repo} pin`);
    const cwd = `.nekori/${key}`;
    const git = (...args) =>
      execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
    ensureDirectory(cwd, sync);
    const gitDir = lstatSync(`${cwd}/.git`, { throwIfNoEntry: false });
    if (!gitDir) {
      if (!sync || readdirSync(cwd).length)
        throw new Error(
          `Expected an empty directory or Git checkout at ${cwd}`,
        );
      git('init', '--quiet');
      // Keep the packed reader identical on Windows and Linux.
      git('config', 'core.autocrlf', 'false');
    } else if (!gitDir.isDirectory()) {
      throw new Error(`Expected a standalone Git checkout at ${cwd}`);
    }
    if (git('status', '--porcelain', '--untracked-files=normal'))
      throw new Error(`Save your edits in ${cwd} before switching revisions.`);
    const head = git('rev-parse', '--revs-only', 'HEAD');
    if (head === sha) continue;
    if (!sync)
      throw new Error(
        `${cwd} is at ${head || 'no commit'}, expected ${sha}. Run npm run setup.`,
      );
    changed.push({ key, repo, cwd, git, sha });
  }

  // Check both working trees for edits before moving either one.
  for (const { repo, cwd, git, sha } of changed) {
    console.log(`Preparing ${repo} at ${sha}`);
    if (
      spawnSync('git', ['cat-file', '-e', sha + '^{commit}'], { cwd })
        .status !== 0
    )
      git(
        'fetch',
        '--no-tags',
        '--depth=1',
        `https://github.com/Yuneko-dev/${repo}.git`,
        sha,
      );
    git('checkout', '--quiet', '--detach', '--no-overwrite-ignore', sha);
    if (git('rev-parse', 'HEAD') !== sha)
      throw new Error(`Wrong ${repo} revision`);
  }
  return changed.map(({ key }) => key);
}

if (import.meta.main) checkRevisions(true);
