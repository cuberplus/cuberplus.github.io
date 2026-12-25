import { readFileSync, writeFileSync } from 'node:fs';
import { checkRelease, incrementVersion, releaseVersion } from './check-release.mts';

const path = new URL('../shared/config/version.ts', import.meta.url);
const source = readFileSync(path, 'utf8'), current = releaseVersion(source);
const args = process.argv.slice(2);
if (args.length > 1) throw new Error('Use version:bump with at most one explicit target version.');
const next = args[0] ?? incrementVersion(current);
const updated = source.replace(`'${current}'`, `'${next}'`);
checkRelease(source, updated, `Release ${next}: Version bump`, []);
writeFileSync(path, updated);
console.log(`APP_VERSION: ${current} -> ${next}`);
