import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function pushedCommits(input: string): string[] {
  return input.trim().split(/\r?\n/).filter(Boolean).map(line => {
    const fields = line.trim().split(/\s+/);
    if (fields.length !== 4 || !/^[0-9a-f]{40,64}$/.test(fields[1] ?? '')) {
      throw new Error('Invalid Git pre-push input.');
    }
    if (fields[2] === 'refs/heads/main') throw new Error('Push blocked: main requires a pull request.');
    return fields[1];
  }).filter(sha => !/^0+$/.test(sha));
}

export function runChecks(commands: readonly string[], run: (command: string) => number): number {
  for (const command of commands) {
    const status = run(command);
    if (status !== 0) return status;
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const commits = pushedCommits(readFileSync(0, 'utf8'));
  if (commits.length) {
    const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    for (const sha of commits) {
      const commit = execFileSync('git', ['rev-parse', `${sha}^{commit}`], { encoding: 'utf8' }).trim();
      if (commit !== head) throw new Error('Push blocked: check out the commit you intend to push so it can be validated.');
    }
    if (execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim()) {
      throw new Error('Push blocked: commit or stash working-tree changes before validating the pushed commit.');
    }
    execFileSync('git', ['fetch', 'origin'], { stdio: 'inherit' });
    console.log('Running the complete local CI gate before push. Any failure blocks the push.');
    const windows = process.platform === 'win32';
    const npm = windows ? process.env['ComSpec'] ?? 'cmd.exe' : 'npm';
    process.exitCode = runChecks(['check:release', 'validate'], command => {
      const args = windows ? ['/d', '/s', '/c', `npm run ${command}`] : ['run', command];
      const result = spawnSync(npm, args, { stdio: 'inherit' });
      if (result.error) throw result.error;
      return result.status ?? 1;
    });
    if (process.exitCode) console.log('Push blocked. Fix the failed check and push again.');
    else if (execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim() !== head
      || execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim()) {
      throw new Error('Push blocked: the checked-out commit or working tree changed during validation.');
    }
  }
}
