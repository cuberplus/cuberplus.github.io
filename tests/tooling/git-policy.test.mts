import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { pushedCommits, runChecks } from '../../scripts/pre-push.mts';
import { ownerApproved } from '../../scripts/review-policy.mts';
import { checkRelease, incrementVersion } from '../../scripts/check-release.mts';
import { canDeploy } from '../../scripts/check-deployment.mts';

test('push checks stop on the first failure and preserve its exit code', () => {
  const called: string[] = [];
  assert.equal(runChecks(['build', 'test', 'audit'], command => {
    called.push(command);
    return command === 'test' ? 7 : 0;
  }), 7);
  assert.deepEqual(called, ['build', 'test']);
});

test('pre-push parses branch and tag updates, but skips deletions', () => {
  const sha = 'a'.repeat(40), zero = '0'.repeat(40);
  assert.deepEqual(pushedCommits(`refs/heads/feature ${sha} refs/heads/feature ${zero}\nrefs/tags/v1 ${sha} refs/tags/v1 ${zero}\n(delete) ${zero} refs/heads/old ${sha}\n`), [sha, sha]);
  assert.deepEqual(pushedCommits(''), []);
  assert.throws(() => pushedCommits('malformed'), /Invalid Git pre-push input/);
  assert.throws(() => pushedCommits(`refs/heads/feature ${sha} refs/heads/main ${zero}`), /main requires a pull request/);
});

test('PRs must increase the application version and use consistent release titles and commits', () => {
  const source = (version: string) => `export const APP_VERSION = '${version}';`;
  for (const version of ['1.01.55', '1.01.54', '1.00.99']) {
    assert.throws(() => checkRelease(source('1.1.55'), source(version), `Release ${version}: Change`, []),
      /must bump APP_VERSION/);
  }
  assert.doesNotThrow(() => checkRelease(source('1.1.55'), source('1.01.56'), 'Release 1.01.56: Change',
    ['Release 1.01.56: Change']));
  assert.doesNotThrow(() => checkRelease(source('1.01.50'), source('1.02.00'), 'Release 1.02.00: Change', []));
  assert.throws(() => checkRelease(source('1.1.55'), source('1.01.56'), 'Release 1.01.55: Wrong title', []),
    /PR title must/);
  assert.throws(() => checkRelease(source('1.1.55'), source('1.01.56'), 'Release 1.01.56: Change', ['Fix things']),
    /Commit subject/);
  assert.throws(() => checkRelease(source('1.1.55'), source('1.01.56'), 'Release 1.01.56: Change', [],
    'feature/misc'), /Branch must use/);
  assert.doesNotThrow(() => checkRelease(source('1.1.55'), source('1.01.56'), 'Release 1.01.56: Change', [],
    'release/1.01.56/local-validation'));
  for (const version of ['1.1.56', '1.01.100', '01.01.56']) {
    assert.throws(() => checkRelease(source('1.1.55'), source(version), `Release ${version}: Change`, []),
      /A.BB.CC/);
  }
});

test('default version increments preserve padding and carry at 99', () => {
  assert.equal(incrementVersion('1.01.00'), '1.01.01');
  assert.equal(incrementVersion('1.1.55'), '1.01.56');
  assert.equal(incrementVersion('1.01.99'), '1.02.00');
  assert.equal(incrementVersion('1.99.99'), '2.00.00');
  assert.throws(() => incrementVersion('1.01.100'), /Invalid version/);
});

test('deployment accepts only passing CI for current main and blocks manual publication', () => {
  const run = { conclusion: 'success', event: 'push', head_branch: 'main', head_sha: 'current' };
  assert.equal(canDeploy(run, 'current'), true);
  assert.equal(canDeploy(run, 'newer'), false);
  assert.equal(canDeploy({ ...run, conclusion: 'failure' }, 'current'), false);
  assert.equal(canDeploy({ ...run, event: 'pull_request' }, 'current'), false);
  assert.equal(canDeploy({ ...run, head_branch: 'feature' }, 'current'), false);
  const result = spawnSync(process.execPath, [
    '--require', fileURLToPath(new URL('../../scripts/fail-on-warning.cts', import.meta.url)),
    fileURLToPath(new URL('../../scripts/deploy.mts', import.meta.url)),
  ], { encoding: 'utf8' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Deployments are CI-gated/);
});

test('owner-authored PRs need no reviewer; others need current, non-dismissed owner approval', () => {
  const approved = { user: { login: 'mpfeifer1' }, state: 'APPROVED', commit_id: 'head' };
  assert.equal(ownerApproved('MPFEIFER1', 'mpfeifer1', 'head', []), true);
  assert.equal(ownerApproved('contributor', 'mpfeifer1', 'head', []), false);
  assert.equal(ownerApproved('contributor', 'mpfeifer1', 'head', [approved]), true);
  assert.equal(ownerApproved('contributor', 'mpfeifer1', 'new-head', [approved]), false);
  assert.equal(ownerApproved('contributor', 'mpfeifer1', 'head', [{ ...approved, user: { login: 'other' } }]), false);
  assert.equal(ownerApproved('contributor', 'mpfeifer1', 'head', [approved, { ...approved, state: 'COMMENTED' }]), true);
  for (const state of ['DISMISSED', 'CHANGES_REQUESTED']) {
    assert.equal(ownerApproved('contributor', 'mpfeifer1', 'head', [approved, { ...approved, state }]), false);
  }
});

test('installed hook blocks failed, dirty and mismatched pushes, and allows a validated push', () => {
  const directory = mkdtempSync(join(tmpdir(), 'cuberplus-push-policy-'));
  const local = join(directory, 'local'), remote = join(directory, 'remote.git');
  const root = fileURLToPath(new URL('../../', import.meta.url));
  mkdirSync(local);
  const git = (cwd: string, ...args: string[]) => {
    const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    return result.stdout.trim();
  };
  try {
    git(directory, 'init', '--bare', remote);
    git(local, 'init');
    git(local, 'config', 'user.name', 'Policy test');
    git(local, 'config', 'user.email', 'policy-test@example.invalid');
    mkdirSync(join(local, '.githooks'));
    mkdirSync(join(local, 'scripts'));
    for (const path of ['.githooks/pre-push', 'scripts/pre-push.mts', 'scripts/fail-on-warning.cts']) {
      const parts = path.split('/');
      writeFileSync(join(local, ...parts), readFileSync(join(root, ...parts)));
    }
    writeFileSync(join(local, 'package.json'), JSON.stringify({
      scripts: { 'check:release': 'node -e "process.exit(0)"', validate: 'node -e "process.exit(7)"' },
    }));
    const setup = spawnSync(process.execPath, [join(root, 'scripts', 'install-git-hooks.mts')], {
      cwd: local, encoding: 'utf8',
    });
    assert.equal(setup.status, 0, setup.stdout + setup.stderr);
    git(local, 'add', '.');
    git(local, 'commit', '-m', 'Fixture');
    git(local, 'remote', 'add', 'origin', remote);
    const push = spawnSync('git', ['push', 'origin', 'HEAD:refs/heads/feature'], { cwd: local, encoding: 'utf8' });
    assert.notEqual(push.status, 0);
    assert.match(push.stdout + push.stderr, /Push blocked\. Fix the failed check/);
    assert.equal(git(directory, '--git-dir', remote, 'for-each-ref', '--format=%(refname)', 'refs/heads'), '');
    git(local, 'branch', 'old');
    writeFileSync(join(local, 'package.json'), JSON.stringify({
      scripts: { 'check:release': 'node -e "process.exit(0)"', validate: 'node -e "process.exit(0)"' },
    }));
    const dirty = spawnSync('git', ['push', 'origin', 'HEAD:refs/heads/feature'], { cwd: local, encoding: 'utf8' });
    assert.notEqual(dirty.status, 0);
    assert.match(dirty.stdout + dirty.stderr, /commit or stash working-tree changes/);
    git(local, 'add', 'package.json');
    git(local, 'commit', '-m', 'Passing fixture');
    const mismatched = spawnSync('git', ['push', 'origin', 'old:refs/heads/feature'], { cwd: local, encoding: 'utf8' });
    assert.notEqual(mismatched.status, 0);
    assert.match(mismatched.stdout + mismatched.stderr, /check out the commit/);
    git(local, 'push', 'origin', 'HEAD:refs/heads/feature');
    assert.equal(git(directory, '--git-dir', remote, 'rev-parse', 'feature'), git(local, 'rev-parse', 'HEAD'));
    const remoteHead = git(local, 'rev-parse', 'HEAD');
    writeFileSync(join(local, 'package.json'), JSON.stringify({
      scripts: { 'check:release': 'node -e "process.exit(0)"',
        validate: 'node -e "require(\'node:fs\').writeFileSync(\'changed.txt\', \'during validation\')"' },
    }));
    git(local, 'add', 'package.json');
    git(local, 'commit', '-m', 'Mutation fixture');
    const mutation = spawnSync('git', ['push', 'origin', 'HEAD:refs/heads/feature'], { cwd: local, encoding: 'utf8' });
    assert.notEqual(mutation.status, 0);
    assert.match(mutation.stdout + mutation.stderr, /changed during validation/);
    assert.equal(git(directory, '--git-dir', remote, 'rev-parse', 'feature'), remoteHead);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
