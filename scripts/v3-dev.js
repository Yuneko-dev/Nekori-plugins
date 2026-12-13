import { spawnSync } from 'node:child_process';
import process from 'node:process';

// Only local developer commands may select converted sources during migration.
const result = spawnSync(
  process.execPath,
  [
    process.env.npm_execpath,
    'run',
    process.argv[2],
    '--',
    ...process.argv.slice(3),
  ],
  {
    env: { ...process.env, NEKORI_DEV_SUBSET: '1' },
    stdio: 'inherit',
  },
);
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
