import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { startWorkspace } from './workspace-main.js';

export { startWorkspace };

const entry = process.argv[1];
// Node versions without import.meta.main report the real module path, even if argv used an alias.
const isMain = import.meta.main ?? (
  entry !== undefined && existsSync(entry) && realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url))
);
if (isMain) await startWorkspace({ nativeProjectPlan: true });
