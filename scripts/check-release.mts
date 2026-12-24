import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export function releaseVersion(source: string): string {
  const version = /export const APP_VERSION = '(\d+\.\d+\.\d+)';/.exec(source)?.[1];
  if (!version) throw new Error('APP_VERSION must be a three-part numeric version.');
  return version;
}

export function incrementVersion(version: string): string {
  if (!/^\d+\.\d{1,2}\.\d{1,2}$/.test(version)) throw new Error('Invalid version to increment.');
  let [major, minor, patch] = version.split('.').map(Number);
  if (++patch === 100) { patch = 0; minor++; }
  if (minor === 100) { minor = 0; major++; }
  return `${major}.${String(minor).padStart(2, '0')}.${String(patch).padStart(2, '0')}`;
}

export function checkRelease(base: string, head: string, title: string, subjects: readonly string[], branch?: string): void {
  const previous = releaseVersion(base), current = releaseVersion(head);
  if (!/^(?:0|[1-9]\d*)\.\d{2}\.\d{2}$/.test(current)) {
    throw new Error('New versions must use A.BB.CC with two-digit BB and CC components, for example 1.01.00.');
  }
  const oldParts = previous.split('.').map(Number), newParts = current.split('.').map(Number);
  const changed = newParts.findIndex((part, index) => part !== oldParts[index]);
  if (changed < 0 || newParts[changed] < oldParts[changed]) {
    throw new Error(`Every PR must bump APP_VERSION above main (${previous}); received ${current}.`);
  }
  if (!title.startsWith(`Release ${current}: `) || !title.slice(`Release ${current}: `.length).trim()) {
    throw new Error(`PR title must be "Release ${current}: <short summary>".`);
  }
  if (branch && (!branch.startsWith(`release/${current}/`)
    || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(branch.slice(`release/${current}/`.length)))) {
    throw new Error(`Branch must use release/${current}/<short-kebab-case-description>.`);
  }
  for (const subject of subjects) {
    if (!/^Release (?:0|[1-9]\d*)\.\d{2}\.\d{2}: \S.*$/.test(subject)) {
      throw new Error(`Commit subject does not follow the release naming scheme: ${subject}`);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim();
  const base = process.env['RELEASE_BASE'] ?? 'origin/main', head = process.env['RELEASE_HEAD'] ?? 'HEAD';
  const baseSha = git('rev-parse', base), headSha = git('rev-parse', head);
  if (baseSha !== headSha || process.env['RELEASE_BASE']) {
    const title = process.env['RELEASE_TITLE'] ?? git('log', '-1', '--format=%s', head);
    const subjects = git('log', '--format=%s', `${baseSha}..${headSha}`).split('\n').filter(Boolean);
    const branch = process.env['RELEASE_BRANCH'] ?? git('branch', '--show-current');
    checkRelease(git('show', `${baseSha}:shared/config/version.ts`),
      git('show', `${headSha}:shared/config/version.ts`), title, subjects, branch);
  }
  console.log('Release version and naming policy passed.');
}
