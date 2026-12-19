import { readFileSync } from 'node:fs';

interface Manifest {
  allowScripts?: Record<string, boolean>;
}
interface Lockfile {
  packages: Record<string, { version?: string; hasInstallScript?: boolean }>;
}

const manifest = JSON.parse(readFileSync('package.json', 'utf8')) as Manifest;
const lockfile = JSON.parse(readFileSync('package-lock.json', 'utf8')) as Lockfile;
for (const [path, dependency] of Object.entries(lockfile.packages)) {
  if (!path || !dependency.hasInstallScript) continue;
  const name = path.split('node_modules/').at(-1);
  const approval = `${name}@${dependency.version}`;
  if (manifest.allowScripts?.[approval] !== true) {
    throw new Error(`Unreviewed install script: ${approval}. Review its script and explicitly approve this exact version in package.json.`);
  }
}
console.log('Dependency install scripts have exact-version approvals.');
