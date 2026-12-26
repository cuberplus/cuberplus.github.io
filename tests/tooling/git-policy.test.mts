import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createContext, runInContext } from 'node:vm';
import { transformSync, type TransformConfig } from '@swc/core';
import { pushedCommits, runChecks } from '../../scripts/pre-push.mts';
import { ownerApproved } from '../../scripts/review-policy.mts';
import { checkRelease, incrementVersion } from '../../scripts/check-release.mts';
import { canDeploy } from '../../scripts/check-deployment.mts';
import { runValidation, validationSteps } from '../../scripts/validate.mts';
import { ensureOwnerPolicy, ownerPolicyMatches, releasePlan, type OwnerPolicy } from '../../scripts/prepare-release.mts';
import { reportFileTiming } from './file-time-budget.mts';
import { createRequire } from 'node:module';
import type JestSequencer from '@jest/test-sequencer';
import { useGlobalJest } from '../mocks/jestGlobals.mts';

reportFileTiming(import.meta.url);

test('SWC registers imported Jest mocks before loading their target without changing other imports', () => {
  let registered = false;
  const source = `import { jest, expect } from '@jest/globals';
    import { value } from 'fixture';
    jest.mock('fixture', () => ({ value: 9 }));
    expect(value).toBe(9);`;
  const transform: TransformConfig & { hidden: { jest: boolean } } = { hidden: { jest: true } };
  const transformed = transformSync(source, { plugin: useGlobalJest,
    jsc: { parser: { syntax: 'typescript' }, target: 'es2022', transform },
    module: { type: 'commonjs' } });
  const context = createContext({
    exports: {},
    jest: { mock: () => { registered = true; } },
    require: (name: string) => {
      if (name === '@jest/globals') return { expect: (value: number) => ({ toBe: (expected: number) => assert.equal(value, expected) }) };
      assert.equal(name, 'fixture');
      assert.equal(registered, true);
      return { value: 9 };
    },
  });
  runInContext(transformed.code, context);
});

test('validation fails before expensive work on audit failure and records the exact failed step', () => {
  const called: string[] = [], reported: string[] = [];
  let clock = 0;
  const timings = runValidation(validationSteps, step => {
    called.push(step); clock += step === 'audit:dependencies' ? 4500 : 1000;
    return step === 'audit:dependencies' ? 7 : 0;
  }, () => clock, timing => reported.push(`${timing.step}:${timing.status}`));
  assert.deepEqual(called, ['check:install-scripts', 'audit:dependencies']);
  assert.deepEqual(timings, [{ step: 'check:install-scripts', seconds: 1, status: 0 },
    { step: 'audit:dependencies', seconds: 4.5, status: 7 }]);
  assert.deepEqual(reported, ['check:install-scripts:0', 'audit:dependencies:7']);
});

test('successful validation retains every build and test gate exactly once', () => {
  const called: string[] = [];
  const timings = runValidation(validationSteps, step => { called.push(step); return 0; }, () => 0, () => {});
  assert.deepEqual(called, ['check:install-scripts', 'audit:dependencies', 'typecheck', 'lint', 'build:bundle', 'test:unit', 'test:tooling']);
  assert.equal(timings.length, called.length);
  assert.ok(timings.every(timing => timing.status === 0));
});

test('release preparation derives padded versions and resumes pending releases without another bump', () => {
  const source = (version: string) => `export const APP_VERSION = '${version}';`;
  assert.deepEqual(releasePlan(source('1.01.58'), source('1.01.58'), 'main', 'Fix gates'), {
    version: '1.01.59', bump: true, title: 'Release 1.01.59: Fix gates', branch: 'release/1.01.59/fix-gates',
  });
  assert.deepEqual(releasePlan(source('1.01.58'), source('1.01.59'), 'release/1.01.59/cloud-backup-and-license', 'Fix gates'), {
    version: '1.01.59', bump: false, title: 'Release 1.01.59: Fix gates', branch: 'release/1.01.59/cloud-backup-and-license',
  });
  assert.equal(releasePlan(source('1.01.99'), source('1.01.99'), 'manual-patch', 'Fix gates').version, '1.02.00');
  assert.throws(() => releasePlan(source('1.01.58'), source('1.01.58'), 'main', ' '), /nonempty/);
});

test('owner-policy repair is idempotent and only permits trusted workflow events on the exact workflow', () => {
  const calls: { path: string; method: string }[] = [];
  let stored: OwnerPolicy = { name: 'Allow trusted owner review workflow events', target: 'actions', enforcement: 'disabled',
    conditions: { workflow_path: { include: ['.github/workflows/review-policy.yml'], exclude: [] } },
    rules: [{ type: 'restrict_action_events', parameters: { allowed_events: ['pull_request_target'] } }] };
  const api = (path: string, method = 'GET', body?: OwnerPolicy) => {
    calls.push({ path, method });
    if (path.includes('?')) return JSON.stringify({ policies: [{ id: 42, name: stored.name }] });
    if (body) stored = body;
    return JSON.stringify(stored);
  };
  assert.equal(ensureOwnerPolicy('fixture/repo', api), true);
  assert.equal(ownerPolicyMatches(stored), true);
  assert.deepEqual(stored.conditions?.workflow_path?.include, ['.github/workflows/review-policy.yml']);
  assert.deepEqual(stored.rules?.[0]?.parameters?.allowed_events, ['pull_request_target', 'workflow_run', 'workflow_dispatch']);
  assert.equal(ensureOwnerPolicy('fixture/repo', api), false);
  assert.equal(calls.filter(call => call.method !== 'GET').length, 1);
  assert.equal(ownerPolicyMatches({ ...stored, conditions: { workflow_path: { include: ['*'], exclude: [] } } }), false);
});

test('the Jest five-second target never blocks validation', () => {
  interface Reporter {
    onTestResult(test: { path: string }, result: { perfStats: { start: number; end: number } }): void;
    getLastError(): Error | undefined;
  }
  const Reporter = createRequire(import.meta.url)('../mocks/timeBudgetReporter.cts') as new () => Reporter;
  const reporter = new Reporter();
  reporter.onTestResult({ path: 'fast.test.ts' }, { perfStats: { start: 100, end: 5099 } });
  assert.equal(reporter.getLastError(), undefined);
  reporter.onTestResult({ path: 'boundary.test.ts' }, { perfStats: { start: 100, end: 5100 } });
  assert.equal(reporter.getLastError(), undefined);
  const config: { reporters: string[] } = createRequire(import.meta.url)('../../jest.config.cjs');
  assert.ok(config.reporters.includes('<rootDir>/tests/mocks/timeBudgetReporter.cts'));
});

test('push checks stop on the first failure and preserve its exit code', () => {
  const called: string[] = [];
  assert.equal(runChecks(['build', 'test', 'audit'], command => {
    called.push(command);
    return command === 'test' ? 7 : 0;
  }), 7);
  assert.deepEqual(called, ['build', 'test']);
});

test('native file timing reports slow files without failing validation', () => {
  const source = transformSync(readFileSync(new URL('./file-time-budget.mts', import.meta.url), 'utf8'), {
    jsc: { parser: { syntax: 'typescript' }, target: 'es2022' }, module: { type: 'commonjs' },
  }).code;
  const module = { exports: {} }, output: string[] = [];
  let finish: (() => void) | undefined;
  runInContext(source, createContext({
    module, exports: module.exports, process: { uptime: () => 9 },
    console: { info: (message: string) => output.push(message) },
    require: (name: string) => name === 'node:test' ? { after: (callback: () => void) => { finish = callback; } } :
      createRequire(import.meta.url)(name) as unknown,
  }));
  (module.exports as { reportFileTiming(file: string): void }).reportFileTiming(import.meta.url);
  assert.ok(finish);
  assert.doesNotThrow(finish);
  assert.match(output.join('\n'), /advisory 5s target.*9\.000s/);
});

test('serial Jest runs small files first without dropping files or relying on superclass order', async () => {
  const { default: Base } = createRequire(import.meta.url)('@jest/test-sequencer') as { default: typeof JestSequencer };
  const { default: Sequencer } = createRequire(import.meta.url)('../mocks/fastFirstSequencer.mts') as {
    default: new () => { sort(tests: { path: string }[]): Promise<{ path: string }[]> };
  };
  const original = Base.prototype.sort;
  Base.prototype.sort = tests => Promise.resolve([...tests].reverse());
  const paths = ['../site/mistakeDefaults.test.ts', '../site/Site.test.tsx', '../timer/app.test.ts']
    .map(path => fileURLToPath(new URL(path, import.meta.url)));
  try {
    for (const order of [paths, [...paths].reverse()]) {
      const sorted = await new Sequencer().sort(order.map(path => ({ path })));
      assert.deepEqual(sorted.map(test => test.path), paths);
    }
  } finally { Base.prototype.sort = original; }
  const config: { testSequencer: string } = createRequire(import.meta.url)('../../jest.config.cjs');
  assert.equal(config.testSequencer, '<rootDir>/tests/mocks/fastFirstSequencer.mts');
  const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { scripts: Record<string, string> };
  for (const name of ['test:unit', 'test:web', 'test:timer']) {
    assert.match(pkg.scripts[name], /--expose-gc .*jest.*--runInBand/);
    assert.match(pkg.scripts[name], /--no-cache/);
    assert.doesNotMatch(pkg.scripts[name], /--logHeapUsage/);
  }
  assert.equal(pkg.scripts['test'], 'npm run test:unit && npm run test:tooling');
  assert.doesNotMatch(pkg.scripts['test:unit'], /--selectProjects/);
  assert.match(pkg.scripts['test:tooling'], /--test-concurrency=1/);
});

test('Jest reclaims environments in bounded batches and reports slow files without failing', () => {
  const source = transformSync(readFileSync(new URL('../mocks/timeBudgetReporter.cts', import.meta.url), 'utf8'), {
    jsc: { parser: { syntax: 'typescript' }, target: 'es2022' }, module: { type: 'commonjs' },
  }).code;
  const module = { exports: {} };
  let collections = 0;
  const output: string[] = [];
  runInContext(source, createContext({
    module, exports: module.exports, gc: () => { collections++; },
    console: { info: (message: string) => output.push(message) },
  }));
  const Reporter = module.exports as new () => {
    onTestResult(test: { path: string }, result: { perfStats: { start: number; end: number } }): void;
    getLastError(): Error | undefined;
    onRunComplete(): void;
  };
  const reporter = new Reporter();
  for (let index = 0; index < 16; index++) {
    reporter.onTestResult({ path: `fast-${index}.test.ts` }, { perfStats: { start: 0, end: 100 } });
    assert.equal(collections, Math.floor((index + 1) / 8));
  }
  reporter.onTestResult({ path: 'slow.test.ts' }, { perfStats: { start: 0, end: 5000 } });
  reporter.onRunComplete();
  assert.match(output.join('\n'), /slow\.test\.ts: 5\.000s/);
  assert.match(output.join('\n'), /advisory/);
  assert.equal(reporter.getLastError(), undefined);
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

test('CI validates PR source changes and main pushes without rerunning tests on title edits', () => {
  const tests = readFileSync(new URL('../../.github/workflows/tests.yml', import.meta.url), 'utf8');
  const policy = readFileSync(new URL('../../.github/workflows/release-policy.yml', import.meta.url), 'utf8');
  assert.match(tests, /push:\r?\n\s+branches:\r?\n\s+- main/);
  assert.doesNotMatch(tests, /branches-ignore|edited/);
  assert.match(tests, /types: \[opened, synchronize, reopened, ready_for_review\]/);
  assert.match(policy, /types: \[opened, synchronize, reopened, edited, ready_for_review\]/);
  assert.match(policy, /name: Release policy/);
  assert.match(policy, /npm run check:release/);
  assert.doesNotMatch(policy, /npm (?:ci|test)|npm run (?:build|test:)/);
});

test('production builds receive Google configuration and cannot deploy without it', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/tests.yml', import.meta.url), 'utf8');
  const build = workflow.slice(workflow.indexOf('      - run: npm run build'));
  for (const name of ['VITE_GOOGLE_CLIENT_ID', 'VITE_GOOGLE_DRIVE_API_KEY', 'VITE_MICROSOFT_CLIENT_ID']) {
    assert.ok(build.includes(`${name}: \${{ secrets.${name} }}`));
  }
  const gate = workflow.slice(workflow.indexOf('      - name: Verify production Google configuration'),
    workflow.indexOf('      - run: npm run build'));
  assert.match(gate, /if: github\.event_name == 'push' && github\.ref == 'refs\/heads\/main'/);
  assert.match(gate, /for name in VITE_GOOGLE_CLIENT_ID VITE_GOOGLE_DRIVE_API_KEY/);
  assert.ok(gate.includes('if [ -z "${!name}" ]'));
  assert.match(gate, /exit 1/);
});

test('the hook entrypoint blocks failed, dirty, mismatched and mutated pushes and allows full validation', () => {
  const file = fileURLToPath(new URL('../../scripts/pre-push.mts', import.meta.url));
  const source = transformSync(readFileSync(file, 'utf8'), {
    jsc: { parser: { syntax: 'typescript' }, target: 'es2022' }, module: { type: 'commonjs' },
  }).code;
  const hook = readFileSync(new URL('../../.githooks/pre-push', import.meta.url), 'utf8');
  assert.match(hook, /exec node --require \.\/scripts\/fail-on-warning\.cts \.\/scripts\/pre-push\.mts/);
  for (const platform of ['win32', 'linux']) for (const mode of ['failed', 'dirty', 'mismatched', 'mutated', 'changed-head', 'passed']) {
    const head = 'a'.repeat(40), old = 'b'.repeat(40), calls: string[][] = [], output: string[] = [];
    let statusReads = 0, headReads = 0;
    const state: { platform: string; argv: string[]; env: { ComSpec: string }; exitCode?: number } = {
      platform, argv: [process.execPath, file], env: { ComSpec: 'cmd.exe' },
    };
    const context = createContext({
      exports: {}, __filename: file, process: state,
      console: { log: (message: string) => output.push(message) },
      require: (name: string) => {
        if (name === 'url' || name === 'node:url') return { pathToFileURL };
        if (name === 'node:fs') return { readFileSync: (descriptor: number) => {
          assert.equal(descriptor, 0);
          return `refs/heads/feature ${mode === 'mismatched' ? old : head} refs/heads/feature ${'0'.repeat(40)}\n`;
        } };
        assert.equal(name, 'node:child_process');
        return {
          execFileSync: (command: string, args: string[]) => {
            assert.equal(command, 'git');
            if (args[0] === 'status') return mode === 'dirty' || mode === 'mutated' && statusReads++ > 0 ? ' M changed.txt' : '';
            if (args[0] === 'fetch') return '';
            assert.equal(args[0], 'rev-parse');
            if (args[1] === 'HEAD') return mode === 'changed-head' && headReads++ > 0 ? old : head;
            return args[1].slice(0, 40);
          },
          spawnSync: (command: string, args: string[]) => {
            assert.equal(command, platform === 'win32' ? 'cmd.exe' : 'npm');
            calls.push(Array.from(args));
            return { status: mode === 'failed' && args.at(-1)!.includes('validate') ? 7 : 0 };
          },
        };
      },
    });
    const run = () => runInContext(source, context);
    if (mode === 'dirty') assert.throws(run, /commit or stash working-tree changes/);
    else if (mode === 'mismatched') assert.throws(run, /check out the commit/);
    else if (mode === 'mutated' || mode === 'changed-head') assert.throws(run, /changed during validation/);
    else {
      run();
      assert.equal(state.exitCode, mode === 'failed' ? 7 : 0);
      if (mode === 'failed') assert.match(output.at(-1)!, /Push blocked\. Fix the failed check/);
    }
    assert.deepEqual(calls, mode === 'dirty' || mode === 'mismatched' ? [] :
      ['check:release', 'validate'].map(command => platform === 'win32' ? ['/d', '/s', '/c', `npm run ${command}`] : ['run', command]));
  }
});
