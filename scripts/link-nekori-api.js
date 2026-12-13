import { existsSync, symlinkSync } from 'node:fs';
import { resolve } from 'node:path';

// The SDK uses its own frozen pnpm workspace. An in-tree npm file: dependency
// would install its native peers a second time in the Electron dependency tree.
const link = 'node_modules/@nekori/api';
if (!existsSync(link))
  symlinkSync(resolve('.nekori/api/packages/api'), link, 'junction');
