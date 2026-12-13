import { spawnSync } from 'node:child_process';
import process from 'node:process';

// Explicit opt-in for developing an uncommitted API; ordinary dev/CI keep checking Git pins.
const result = spawnSync(
  process.execPath,
  [process.env.npm_execpath, 'run', 'dev'],
  {
    env: { ...process.env, NEKORI_LOCAL_API: '1' },
    stdio: 'inherit',
    windowsHide: true,
  },
);
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
