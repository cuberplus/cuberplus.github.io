import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync } from 'node:fs';
import { resolve } from 'node:path';

const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const hooks = resolve(root, '.githooks');
const configured = spawnSync('git', ['config', '--get', 'core.hooksPath'], { encoding: 'utf8' });
if (configured.error) throw configured.error;
if (configured.status !== 0 && configured.status !== 1) throw new Error(configured.stderr);
const current = configured.stdout.trim();
if (current && resolve(root, current) !== hooks) {
  throw new Error(`Existing Git hooks use ${current}. Integrate the CuberPlus pre-push hook before replacing that configuration.`);
}
chmodSync(resolve(hooks, 'pre-push'), 0o755);
execFileSync('git', ['config', '--local', 'core.hooksPath', hooks]);
console.log('Installed CuberPlus pre-push validation for this clone.');
