import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createContext, runInContext } from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { transformSync } from '@swc/core';
import { createServer, transformWithEsbuild } from 'vite';
import { IDBFactory } from 'fake-indexeddb';
import { createServer as createSocketServer } from 'node:net';
import { spawnSync } from 'node:child_process';
import { mergeWorkerSolutions } from '../../scripts/algorithm-generation-workers.mts';
import type { GeneratedAlgorithms } from '../../src/database/advanced';

interface PublishingGit {
  exec(...args: string[]): Promise<PublishingGit>;
  rm(files: string | string[]): Promise<PublishingGit>;
}
const PublishingGit = createRequire(import.meta.url)('gh-pages/lib/git.js') as new () => PublishingGit;

test('publishing removes complete asset lists in Windows-safe batches', async () => {
  const git = new PublishingGit(), calls: string[][] = [];
  git.exec = async (...args: string[]) => { calls.push(args); return git; };
  const files = Array.from({ length: 5000 }, (_, index) => `assets/case ${index}-long-generated-preview.svg`);
  assert.equal(await git.rm(files), git);
  assert.ok(calls.length > 1);
  assert.deepEqual(calls.flatMap(args => args.slice(5)), files);
  for (const args of calls) {
    assert.deepEqual(args.slice(0, 5), ['rm', '--ignore-unmatch', '-r', '-f', '--']);
    assert.ok(JSON.stringify(args).length < 32767);
  }
});

test('publishing stops cleanup immediately if a git removal batch fails', async () => {
  const git = new PublishingGit();
  let calls = 0;
  git.exec = async () => { if (++calls === 2) throw new Error('Git removal failed'); return git; };
  const files = Array.from({ length: 5000 }, (_, index) => `assets/case-${index}-long-generated-preview.svg`);
  await assert.rejects(git.rm(files), /Git removal failed/);
  assert.equal(calls, 2);
});

test('parallel publication merges only assigned cases and preserves the other workers progress', () => {
  const saved: Record<string, GeneratedAlgorithms> = { 'WV-1': { shortest: 'R' }, 'WV-2': { ruPreferred: 'U' } };
  const incoming: Record<string, GeneratedAlgorithms> = { 'WV-1': { shortest: 'F', provisional: { shortest: true } }, 'WV-2': {} };
  assert.equal(mergeWorkerSolutions(saved, incoming, new Set(['WV-1'])), true);
  assert.deepEqual(saved, { 'WV-1': incoming['WV-1'], 'WV-2': { ruPreferred: 'U' } });
  assert.equal(mergeWorkerSolutions(saved, incoming, new Set(['WV-1'])), false);
});

const updaterURL = new URL('../../scripts/update-alternatives.ts', import.meta.url);
const updater = transformSync(readFileSync(updaterURL, 'utf8'), {
  jsc: { parser: { syntax: 'typescript' }, target: 'es2022' },
  module: { type: 'commonjs' },
}).code;

test('validation fails on Node warnings and console warnings/errors', () => {
  const guard = fileURLToPath(new URL('../../scripts/fail-on-warning.cts', import.meta.url));
  for (const script of [
    'process.emitWarning("Unexpected validation warning")',
    'console.warn("Unexpected validation warning")',
    'console.error("Unexpected validation warning")',
    'try { console.error("Unexpected validation warning"); } catch {} process.exitCode = 0',
    'try { console.error("Unexpected validation warning"); } catch {} process.exit(0)',
    'try { console.error = () => {}; } catch {} console.error("Unexpected validation warning")',
    'process.on("uncaughtException", () => {}); process.emitWarning("Unexpected validation warning")',
    'try { console.warn("Unexpected validation warning"); } catch (error) { console.error(error); }',
    'console.warn = () => {}; console.warn("Unexpected validation warning")',
    'globalThis.console = { warn() {} }; console.warn("Unexpected validation warning")',
    'process.emitWarning = () => {}; process.emitWarning("Unexpected validation warning")',
    'try { Object.defineProperty(console, "warn", { value() {} }); } catch {} console.warn("Unexpected validation warning")',
    'try { Object.defineProperty(globalThis, "console", { value: { warn() {} } }); } catch {} console.warn("Unexpected validation warning")',
    'try { Object.defineProperty(process, "emitWarning", { value() {} }); } catch {} process.emitWarning("Unexpected validation warning")',
    'process.removeAllListeners("warning"); process.emitWarning("Unexpected validation warning")',
    'try { console.warn("Unexpected validation warning"); } catch (error) { console.error(error); } process.exitCode = 0',
    'try { console.warn("Unexpected validation warning"); } catch (error) { console.error(error); } process.exit(0)',
    'try { console.warn("Unexpected validation warning"); } catch {} process.exitCode = 0',
    'try { console.warn("Unexpected validation warning"); } catch {} process.exit(0)',
    'process.noDeprecation = true; require("node:util").deprecate(() => {}, "Unexpected validation warning")()',
    'process.removeAllListeners("warning"); process.noDeprecation = true; require("node:util").deprecate(() => {}, "Unexpected validation warning")()',
  ]) {
    const result = spawnSync(process.execPath, ['--require', guard, '-e', script], { encoding: 'utf8' });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Unexpected validation warning/);
  }
  for (const flags of [['--no-warnings'], ['--no-deprecation'], ['--disable-warning=ExperimentalWarning']]) {
    const result = spawnSync(process.execPath, [...flags, '--require', guard, '-e', 'console.log("not allowed")'], { encoding: 'utf8' });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Warning suppression flags/);
  }
  for (const env of [{ NODE_NO_WARNINGS: '1' }, { NODE_OPTIONS: '--no-warnings' }]) {
    const result = spawnSync(process.execPath, ['--require', guard, '-e', 'console.log("not allowed")'], {
      encoding: 'utf8', env: { ...process.env, ...env },
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Warning suppression flags/);
  }
  const handler = spawnSync(process.execPath, ['--require', guard, '-e', `
    process.on('uncaughtException', () => {
      console.error('Unexpected handler error');
      console.log('Error handler completed');
      process.exitCode = 0;
    });
    throw new Error('Failure');
  `], { encoding: 'utf8' });
  assert.equal(handler.status, 1, handler.stdout + handler.stderr);
  assert.match(handler.stdout, /Error handler completed/);
  assert.match(handler.stderr, /Unexpected handler error/);
  for (const flags of [
    ['--quiet'], ['--silent'], ['--max-warnings=10'], ['--logLevel', 'silent'],
    ['--rule', 'no-debugger:off'], ['--no-config-lookup'], ['--noCheck'],
  ]) {
    const result = spawnSync(process.execPath, [
      '--require', guard, '-e', 'console.log("not allowed")', 'policy-options', ...flags,
    ], { encoding: 'utf8' });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Diagnostic suppression option is forbidden/);
  }
});

test('install-script review rejects new scripts, changed versions and blanket approvals', () => {
  const directory = mkdtempSync(join(tmpdir(), 'cuberplus-install-policy-'));
  const script = fileURLToPath(new URL('../../scripts/check-install-scripts.mts', import.meta.url));
  const manifest = join(directory, 'package.json'), lockfile = join(directory, 'package-lock.json');
  try {
    writeFileSync(lockfile, JSON.stringify({
      packages: {
        '': { hasInstallScript: true },
        'node_modules/@fixture/native': { version: '1.2.3', hasInstallScript: true },
        'node_modules/platform/node_modules/optional': { version: '2.0.0', hasInstallScript: true, optional: true },
      },
    }));
    for (const [allowScripts, status] of [
      [{ '@fixture/native@1.2.3': true, 'optional@2.0.0': true }, 0],
      [{ '@fixture/native@1.2.3': true }, 1],
      [{ '@fixture/native@1.2.2': true, 'optional@2.0.0': true }, 1],
      [{ '@fixture/native': true, 'optional@2.0.0': true }, 1],
    ] as const) {
      writeFileSync(manifest, JSON.stringify({ allowScripts }));
      const result = spawnSync(process.execPath, [script], { cwd: directory, encoding: 'utf8' });
      assert.equal(result.status, status, result.stdout + result.stderr);
      if (status) assert.match(result.stderr, /Unreviewed install script/);
    }
  } finally {
    unlinkSync(manifest);
    unlinkSync(lockfile);
    rmdirSync(directory);
  }
});

test('project commands cannot relax diagnostic enforcement', () => {
  const manifest = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
    scripts: Record<'lint' | 'typecheck' | 'test:web' | 'test:timer', string>;
  };
  for (const [name, option] of [
    ['lint', '--max-warnings=100'], ['typecheck', '--noCheck'],
    ['test:web', '--silent'], ['test:timer', '--silent'],
  ] as const) {
    const [runner, ...args] = manifest.scripts[name].split(/\s+/);
    assert.equal(runner, 'node');
    const result = spawnSync(process.execPath, [...args, option], {
      encoding: 'utf8', cwd: fileURLToPath(new URL('../../', import.meta.url)), timeout: 10000,
    });
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /Diagnostic suppression option is forbidden/);
  }
});

test('Jest rejects unexpected console warnings and errors', () => {
  const config: unknown = createRequire(import.meta.url)('../../jest.config.cjs');
  assert.ok(config && typeof config === 'object' && 'projects' in config && Array.isArray(config.projects));
  const project: unknown = config.projects.find((candidate: unknown) =>
    candidate && typeof candidate === 'object' && 'displayName' in candidate && candidate.displayName === 'site');
  assert.ok(project && typeof project === 'object');
  const directory = mkdtempSync(join(tmpdir(), 'cuberplus-warning-policy-'));
  const fixture = join(directory, 'warnings.test.cjs');
  try {
    writeFileSync(fixture, `
      test('console warning', () => console.warn('Unexpected Jest warning'));
      test('console error', () => console.error('Unexpected Jest error'));
      test('caught warning still fails', () => { try { console.warn('Caught Jest warning'); } catch {} });
      test('handlers cannot be overwritten', () => {
        try { Object.defineProperty(console, 'warn', { value() {} }); } catch {}
        console.warn('Protected Jest warning');
      });
      test('extra diagnostics cannot be hidden in an expected scope', async () => {
        const { expectDiagnostics } = require(${JSON.stringify(fileURLToPath(new URL('../mocks/expectDiagnostics.ts', import.meta.url)))});
        await expectDiagnostics({ warn: [['expected warning']] }, () => {
          console.warn('expected warning'); console.warn('unexpected extra warning');
        });
      });
      test('explicitly asserted diagnostics stay visible', async () => {
        const { expectDiagnostics } = require(${JSON.stringify(fileURLToPath(new URL('../mocks/expectDiagnostics.ts', import.meta.url)))});
        await expectDiagnostics({ warn: [['visible expected warning']] }, () => console.warn('visible expected warning'));
      });
    `);
    const root = fileURLToPath(new URL('../../', import.meta.url));
    const configuration = JSON.stringify({
        ...project, rootDir: fileURLToPath(new URL('../../', import.meta.url)),
        roots: [directory], testMatch: ['**/*.test.cjs'],
    });
    const runner = `require('jest').runCLI({ runInBand: true, config: ${JSON.stringify(configuration)} }, [${JSON.stringify(root)}])
      .then(({ results }) => { process.exitCode = results.success ? 0 : 1; });`;
    const result = spawnSync(process.execPath, [
      '--require', fileURLToPath(new URL('../../scripts/fail-on-warning.cts', import.meta.url)),
      '-e', runner,
    ], { encoding: 'utf8', cwd: root });
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /Unexpected console warnings\/errors:\s+Unexpected Jest warning/);
    assert.match(result.stderr, /Unexpected console warnings\/errors:\s+Unexpected Jest error/);
    assert.match(result.stderr, /5 failed, 1 passed, 6 total/);
    assert.match(result.stdout + result.stderr, /visible expected warning/);
  } finally {
    unlinkSync(fixture);
    rmdirSync(directory);
  }
});

test('ESLint warnings fail even when there are no lint errors', () => {
  const directory = mkdtempSync(fileURLToPath(new URL('../lint-warnings-', import.meta.url)));
  const fixture = join(directory, 'warning.mts');
  try {
    writeFileSync(fixture, 'debugger;\n');
    const result = spawnSync(process.execPath, [
      '--require', fileURLToPath(new URL('../../scripts/fail-on-warning.cts', import.meta.url)),
      fileURLToPath(new URL('../../node_modules/eslint/bin/eslint.js', import.meta.url)),
      '--max-warnings=0', '--rule', 'no-debugger:warn', fixture,
    ], { encoding: 'utf8', cwd: fileURLToPath(new URL('../../', import.meta.url)) });
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stdout, /0 errors, 1 warning/);
    assert.match(result.stderr, /too many warnings/);
  } finally {
    unlinkSync(fixture);
    rmdirSync(directory);
  }
});

test('lint rejects inline, type-check and console-warning suppression', () => {
  const directory = mkdtempSync(fileURLToPath(new URL('../lint-suppressions-', import.meta.url)));
  const fixture = join(directory, 'suppression.mts');
  try {
    writeFileSync(fixture, `/* eslint-disable */
      // @ts-ignore
      const suppressed: any = 1;
      console.warn = () => {};
      jest.spyOn(console, 'error').mockImplementation(() => {});
      process.removeAllListeners('warning');
      export { suppressed };
    `);
    const result = spawnSync(process.execPath, [
      '--require', fileURLToPath(new URL('../../scripts/fail-on-warning.cts', import.meta.url)),
      fileURLToPath(new URL('../../node_modules/eslint/bin/eslint.js', import.meta.url)),
      '--max-warnings=0', fixture,
    ], { encoding: 'utf8', cwd: fileURLToPath(new URL('../../', import.meta.url)) });
    assert.equal(result.status, 1, result.stdout + result.stderr);
    for (const rule of ['noInlineConfig', 'ban-ts-comment', 'no-explicit-any', 'no-restricted-syntax']) {
      assert.match(result.stdout, new RegExp(rule));
    }
  } finally { unlinkSync(fixture); rmdirSync(directory); }
});

test('browser contexts fail on warnings and errors without duplicating listeners', () => {
  type Message = { type(): string; text(): string; location(): { url: string } };
  type RuntimeError = { error(): Error };
  const listeners = new Map<string, (event: Message | RuntimeError) => void>(), output: string[] = [];
  let initialize: (() => void) | undefined;
  const errors = new Map<string, (event: { message: string; reason: string }) => void>();
  const exits: (() => void)[] = [];
  const processState: { exitCode?: number; on(event: string, callback: () => void): void } = {
    on(event, callback) { assert.equal(event, 'exit'); exits.push(callback); },
  };
  const browserContext = {
    addInitScript(callback: () => void) { initialize = callback; return Promise.resolve(); },
    on(event: string, listener: (message: Message | RuntimeError) => void) {
      assert.ok(!listeners.has(event));
      listeners.set(event, listener);
    },
  };
  const context = createContext({
    exports: {}, process: processState,
    console: { warn: (message: string) => output.push(message), error: (message: string) => output.push(message) },
    addEventListener: (event: string, listener: (event: { message: string; reason: string }) => void) => errors.set(event, listener),
    page: { context: () => browserContext },
  });
  const script = transformSync(readFileSync(new URL('../browser/warnings.mts', import.meta.url), 'utf8'), {
    jsc: { parser: { syntax: 'typescript' }, target: 'es2022' }, module: { type: 'commonjs' },
  }).code;
  runInContext(script, context);
  runInContext('exports.failOnBrowserWarnings(page); exports.failOnBrowserWarnings(page);', context);
  assert.equal(listeners.size, 2);
  const report = listeners.get('console')!;
  report({ type: () => 'log', text: () => 'ordinary output', location: () => ({ url: 'https://site.test' }) });
  assert.equal(processState.exitCode, undefined);
  assert.deepEqual(output, []);
  for (const type of ['warning', 'error']) {
    processState.exitCode = undefined;
    report({ type: () => type, text: () => `unexpected ${type}`, location: () => ({ url: 'https://site.test' }) });
    assert.equal(processState.exitCode, 1);
    assert.match(output.at(-1)!, new RegExp(`Browser ${type}: unexpected ${type}`));
  }
  listeners.get('weberror')!({ error: () => new Error('uncaught runtime failure') });
  assert.match(output.at(-1)!, /uncaught runtime failure/);
  assert.ok(initialize);
  initialize();
  assert.doesNotThrow(initialize);
  assert.throws(() => runInContext('"use strict"; console.warn = () => {};', context), /read only|Cannot assign/);
  assert.throws(() => runInContext('"use strict"; globalThis.console = {};', context), /read only|Cannot assign/);
  errors.get('error')!({ message: 'ResizeObserver loop limit exceeded', reason: '' });
  assert.match(output.at(-1)!, /ResizeObserver loop limit exceeded/);
  errors.get('unhandledrejection')!({ message: '', reason: 'Rejected promise' });
  assert.match(output.at(-1)!, /Rejected promise/);
  processState.exitCode = 0;
  assert.equal(exits.length, 1);
  exits[0]();
  assert.equal(processState.exitCode, 1);
});

test('Discord forwards only source-branch pushes and reports delivery failures', async () => {
  const workflow = readFileSync(new URL('../../.github/workflows/discord-commits.yml', import.meta.url), 'utf8');
  assert.match(workflow, /push:\s+branches: \[main, master\]/);
  assert.match(workflow, /DISCORD_WEBHOOK_URL: \$\{\{ secrets\.DISCORD_WEBHOOK_URL \}\}/);
  type WebhookRequest = { method: string; headers: { 'X-GitHub-Event': string; 'Content-Type': string }; body: string };
  const script = workflow.split('script: |')[1], deliveries: (WebhookRequest & { url: string })[] = [];
  async function notify(ref: string, { status = 204, deleted = false, configured = true } = {}) {
    const payload = { ref, deleted, commits: [{ id: 'abc123', message: 'Source change' }] };
    const context = createContext({
      context: { ref, payload }, process: { env: configured ? { DISCORD_WEBHOOK_URL: 'https://discord.test/github' } : {} },
      fetch: async (url: string, init: WebhookRequest) => { deliveries.push({ url, ...init }); return { ok: status === 204, status }; },
    });
    await runInContext(`(async () => { ${script} })()`, context);
  }
  for (const ref of ['refs/heads/gh-pages', 'refs/heads/feature', 'refs/tags/v1']) await notify(ref);
  await notify('refs/heads/main', { deleted: true });
  assert.equal(deliveries.length, 0);
  for (const ref of ['refs/heads/main', 'refs/heads/master']) await notify(ref);
  assert.equal(deliveries.length, 2);
  assert.equal(deliveries[0].method, 'POST');
  assert.equal(deliveries[0].headers['X-GitHub-Event'], 'push');
  assert.equal(JSON.parse(deliveries[0].body).ref, 'refs/heads/main');
  assert.equal(JSON.parse(deliveries[1].body).ref, 'refs/heads/master');
  await assert.rejects(notify('refs/heads/main', { status: 429 }), /Discord notification failed \(429\)/);
  await assert.rejects(notify('refs/heads/main', { configured: false }), /not configured/);
});

async function updateAlternatives(status = 200) {
  const saved: Record<'F2L-1' | 'OLL-1' | 'PLL-T', string[]> = { 'F2L-1': [" U2' "], 'OLL-1': [], 'PLL-T': [] };
  const writes: { file: string; contents: string }[] = [], visits: string[] = [], requests: string[] = [], messages: string[] = [];
  let closed = false;
  const entries = [
    { category: 'F2L', id: '1', algorithm: 'R2' },
    { category: 'OLL', id: '1', algorithm: 'F' },
    { category: 'PLL', id: 'T', algorithm: 'R' },
  ];
  const page = {
    goto: async (url: string) => { visits.push(url); },
    evaluate: async (_fn: (path: string) => Promise<typeof entries>, path: string) => { assert.equal(path, '/src/database/algorithms.ts'); return entries; },
  };
  const context = createContext({
    URL, process: { platform: 'linux', env: { SITE_URL: 'http://site.test/' } },
    console: { log: (message: string) => { messages.push(message); } },
    fetch: async (url: string) => {
      requests.push(url);
      return {
        ok: status === 200, status,
        text: async () => `
          <div class="row singlealgorithm g-0" data-alg="F2L_1">
            <div class="cubedb-ftw-1" data-alg="R2&#39;"></div>
            <div class="cubedb-ftw-2" data-alg="U2"></div>
            <div class="cubedb-ftw-3" data-alg=" R &apos;  U "></div>
            <div class="cubedb-ftw-4" data-alg="R &#39; U"></div>
          <div class="row singlealgorithm g-0" data-alg="F2L_999">
            <div class="cubedb-ftw-1" data-alg="B"></div>`,
      };
    },
  });
  const dependencies = [
    ['@playwright/test', { chromium: { launch: async () => ({
      newPage: async () => page, close: async () => { closed = true; },
    }) } }],
    ['node:fs', { writeFileSync: (file: URL, contents: string) => { writes.push({ file: file.href, contents }); } }],
    ['../src/database/alternatives.json', { __esModule: true, default: saved }],
  ] as const;
  const modules = new Map<string, (typeof dependencies)[number][1]>(dependencies);
  Object.assign(context, {
    exports: {}, __filename: fileURLToPath(updaterURL),
    require: (specifier: string) => {
      if (specifier === 'url') return { pathToFileURL };
      const dependency = modules.get(specifier);
      assert.ok(dependency, `Unexpected dependency: ${specifier}`);
      return dependency;
    },
  });
  let error: unknown;
  try { await runInContext(`(async () => { ${updater} })()`, context); } catch (failure) { error = failure; }
  return { saved, writes, visits, requests, messages, closed, error };
}

test('typed updater preserves normalization, deduplication, output and browser cleanup', async () => {
  const result = await updateAlternatives();
  assert.equal(result.error, undefined);
  assert.deepEqual(result.saved['F2L-1'], [" U2' ", "R ' U"]);
  assert.deepEqual(result.visits, ['http://site.test/']);
  assert.equal(result.requests.length, 3);
  assert.equal(result.writes.length, 1);
  assert.equal(result.writes[0].file, new URL('../../src/database/alternatives.json', import.meta.url).href);
  assert.equal(result.writes[0].contents, JSON.stringify(result.saved, null, 2) + '\n');
  assert.match(result.messages[0], /^Added 1 SpeedCubeDB alternatives/);
  assert.equal(result.closed, true);
});

test('typed updater closes its browser without writing on HTTP failures', async () => {
  const result = await updateAlternatives(503);
  assert.ok(result.error && typeof result.error === 'object' && 'message' in result.error && typeof result.error.message === 'string');
  assert.match(result.error.message, /https:\/\/speedcubedb.com\/a\/3x3\/F2L: 503/);
  assert.equal(result.closed, true);
  assert.deepEqual(result.writes, []);
});

test('caught Vite, Rollup and worker diagnostics still fail the process', () => {
  const config = new URL('../../vite.config.ts', import.meta.url).href;
  for (const hook of ['warn', 'warnOnce', 'error', 'rollup', 'worker']) {
    const message = `Unexpected ${hook} build warning`;
    const runner = `
      const { default: configure } = await import(${JSON.stringify(config)});
      const config = await configure({ command: 'build', mode: 'production' });
      try {
        const message = ${JSON.stringify(message)};
        switch (${JSON.stringify(hook)}) {
          case 'warn': config.customLogger.warn(message); break;
          case 'warnOnce': config.customLogger.warnOnce(message); break;
          case 'error': config.customLogger.error(message); break;
          case 'rollup': config.build.rollupOptions.onwarn({ code: 'PLUGIN_WARNING', message }, () => {}); break;
          case 'worker': (await config.worker.plugins()).find(plugin => plugin.name === 'cuberplus-solver-wasm').onLog('warn', { message }); break;
        }
      } catch (error) { console.error(error); }
      process.exitCode = 0;
    `;
    const result = spawnSync(process.execPath, [
      '--require', fileURLToPath(new URL('../../scripts/fail-on-warning.cts', import.meta.url)),
      '--input-type=module', '-e', runner,
    ], { encoding: 'utf8', cwd: fileURLToPath(new URL('../../', import.meta.url)) });
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.ok(result.stderr.includes(message), result.stderr);
  }
});

test('Vite serves an isolated, synchronous classic theme asset at the original URL', async () => {
  const socket = createSocketServer();
  await new Promise<void>(resolve => socket.listen(0, '127.0.0.1', resolve));
  const address = socket.address();
  assert.ok(address && typeof address !== 'string');
  const port = address.port;
  await new Promise<void>((resolve, reject) => socket.close(error => error ? reject(error) : resolve()));
  const server = await createServer({ server: { host: '127.0.0.1', port, strictPort: true, open: false } });
  try {
    await server.listen();
    const url = new URL('/analyzer/theme-init.js?cache=off', server.resolvedUrls!.local[0]);
    const response = await fetch(url);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type') ?? '', /text\/javascript/);
    const script = await response.text();
    const stylesheet = await fetch(new URL('/analyzer/react-data-grid.css?cache=off', url));
    const packaged = readFileSync(new URL('../../node_modules/react-data-grid/lib/styles.css', import.meta.url));
    assert.equal(stylesheet.status, 200);
    assert.match(stylesheet.headers.get('content-type') ?? '', /text\/css/);
    assert.deepEqual(Buffer.from(await stylesheet.arrayBuffer()), packaged);
    const assets: { type: 'asset'; fileName: string; source: string | Uint8Array }[] = [];
    const generateBundle = server.config.plugins.find(plugin => plugin.name === 'cuberplus-pages-and-offline')?.generateBundle;
    assert.ok(typeof generateBundle === 'function');
    Reflect.apply(generateBundle, { emitFile: (asset: (typeof assets)[number]) => { assets.push(asset); return 'grid-style'; } }, []);
    assert.equal(assets.length, 1);
    assert.equal(assets[0].fileName, 'analyzer/react-data-grid.css');
    assert.deepEqual(assets[0].source, packaged);
    const attributes = new Map<string, string>(), metadata = new Map<string, string>();
    const listeners: { type: string; callback: EventListener }[] = [];
    const context = createContext({
      localStorage: { getItem: () => 'dark' },
      document: {
        documentElement: { setAttribute: (name: string, value: string) => attributes.set(name, value) },
        querySelector: () => ({ setAttribute: (name: string, value: string) => metadata.set(name, value) }),
      },
      window: { addEventListener: (type: string, callback: EventListener) => listeners.push({ type, callback }) },
    });

    runInContext(script, context);
    assert.equal(attributes.get('data-theme'), 'dark');
    assert.equal(attributes.get('data-bs-theme'), 'dark');
    assert.equal(metadata.get('content'), '#10141e');
    assert.equal(runInContext('typeof colors + ":" + typeof theme', context), 'undefined:undefined');
    assert.deepEqual(listeners, []);
    assert.doesNotMatch(script, /\b(?:import|export|eval)\s*[(\s{]/);
  } finally {
    try {
      await Promise.all(Object.values(server.environments).map(environment => environment.depsOptimizer?.scanProcessing));
    } finally { await server.close(); }
  }
});

const workerURL = new URL('../../src/pwa/service-worker.ts', import.meta.url);
interface ReminderSolve {
  id: string; createdAt: string; duration: number; status: 'complete' | 'incomplete' | 'active';
  session: string; moves: never[]; penalty?: number;
}
interface ReminderOptions {
  hour?: number; enabled?: boolean; permission?: NotificationPermission; solves?: ReminderSolve[]; seeded?: boolean;
}
    const serviceWorker = (await transformWithEsbuild(readFileSync(workerURL, 'utf8'), workerURL.pathname, { loader: 'ts', format: 'iife' })).code;
    async function reminderWorker({ hour = 19, enabled = true, permission = 'granted', solves = [], seeded = true }: ReminderOptions = {}) {
      const indexedDB = new IDBFactory(), handlers = new Map<string, (event: unknown) => void>(), entries = new Map<string, Response>();
      const notifications: { title: string; options: NotificationOptions }[] = [], visits: string[] = [];
      let now = new Date(2026, 10, 25, hour);
      if (seeded) await new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('smart-cube-timer', 2);
        request.onupgradeneeded = () => request.result.createObjectStore('solves', { keyPath: 'id' });
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result, tx = db.transaction('solves', 'readwrite');
          solves.forEach(solve => tx.objectStore('solves').put(solve));
          tx.oncomplete = () => { db.close(); resolve(); };
        };
      });
      entries.set('/streak-reminders/enabled', new Response(String(enabled)));
      const context = createContext({
        URL, Response, indexedDB, __PRECACHE__: [], Notification: { permission },
        Date: class extends Date {
          constructor(...args: [] | [string | number | Date] | [number, number, number?, number?, number?, number?, number?]) {
            if (!args.length) super(now.getTime());
            else if (args.length === 1) super(args[0] instanceof Date ? args[0].getTime() : args[0]);
            else super(args[0], args[1], args[2] ?? 1, args[3] ?? 0, args[4] ?? 0, args[5] ?? 0, args[6] ?? 0);
          }
        },
        caches: { open: async () => ({
          match: async (key: string) => entries.get(key)?.clone(),
          put: async (key: string, response: Response) => { entries.set(key, response); },
        }) },
        self: {
          location: { origin: 'https://cuberplus.test' },
          addEventListener: (name: string, handler: (event: unknown) => void) => handlers.set(name, handler),
          registration: { showNotification: async (title: string, options: NotificationOptions) => { notifications.push({ title, options }); } },
          clients: { matchAll: async () => [], openWindow: async (url: string) => { visits.push(url); } },
        },
      });
      runInContext(serviceWorker, context);
      return {
        notifications, visits, entries,
        setDate: (date: Date)  => { now = date; },
        async sync(count = 1) {
          const promises: Promise<unknown>[] = [];
          const handler = handlers.get('periodicsync');
          assert.ok(handler);
          for (let i = 0; i < count; i++) handler({ tag: 'streak-reminder', waitUntil: (promise: Promise<unknown>) => promises.push(promise) });
          await Promise.all(promises);
        },
        async click() {
          let promise: Promise<unknown> | undefined;
          const handler = handlers.get('notificationclick');
          assert.ok(handler);
          handler({ notification: { tag: 'streak-reminder', close() {} }, waitUntil: (value: Promise<unknown>) => { promise = value; } });
          assert.ok(promise);
          await promise;
        },
      };
    }
    const streakRecording = (day: number, duration = 9000, overrides: Partial<ReminderSolve> = {}): ReminderSolve => ({
      id: `day-${day}`, createdAt: new Date(2026, 10, day, 12).toISOString(),
      duration, status: 'complete', session: 'Default', moves: [], ...overrides,
    });
    test('closed-app background checks notify once per local day across concurrent wakeups and worker restarts', async () => {
      const solves = [streakRecording(23), streakRecording(24), streakRecording(24, 9500, { id: 'slower' })];
      const worker = await reminderWorker({ solves });
      await worker.sync(3);
      assert.equal(worker.notifications.length, 1);
      assert.equal(worker.notifications[0].title, 'Your 2 day sub-10 streak is about to end!');
      await worker.click();
      assert.deepEqual(worker.visits, ['/timer/']);
      const restarted = await reminderWorker({ solves });
      const lastDay = worker.entries.get('/streak-reminders/last-day');
      assert.ok(lastDay);
      restarted.entries.set('/streak-reminders/last-day', lastDay.clone());
      await restarted.sync();
      assert.equal(restarted.notifications.length, 0);
      restarted.setDate(new Date(2026, 10, 26, 19));
      await restarted.sync();
      assert.equal(restarted.notifications.length, 0, 'an already broken streak must not notify');
    });
    test('background reminders honor today, attempts, retries, penalties, completion dates, opt-out and permission', async () => {
      const yesterday = streakRecording(24);
      for (const options of [
        { solves: [yesterday, streakRecording(25)] },
        { solves: [yesterday, streakRecording(25, 1000, { status: 'incomplete', session: 'Retries' })] },
        { solves: [streakRecording(24, 9000, { session: 'Retries' })] },
        { solves: [yesterday], enabled: false },
        { solves: [yesterday], permission: 'denied' },
        { solves: [yesterday], hour: 17 },
      ] satisfies ReminderOptions[]) {
        const worker = await reminderWorker(options);
        await worker.sync();
        assert.equal(worker.notifications.length, 0, JSON.stringify(options));
      }
      const active = await reminderWorker({ solves: [yesterday, streakRecording(25, 1000, { status: 'active' })] });
      await active.sync();
      assert.equal(active.notifications.length, 1);
      const unset = await reminderWorker({ solves: [yesterday] });
      unset.entries.delete('/streak-reminders/enabled');
      await unset.sync();
      assert.equal(unset.notifications.length, 0, 'reminders require an explicit opt-in');
      const penalized = await reminderWorker({ solves: [streakRecording(24, 9000, { penalty: 2000 })] });
      await penalized.sync();
      assert.match(penalized.notifications[0].title, /sub-15/);
      const midnight = await reminderWorker({ solves: [streakRecording(24, 9000, {
        createdAt: new Date(2026, 10, 24, 23, 59, 59).toISOString(),
      })] });
      await midnight.sync();
      assert.equal(midnight.notifications.length, 0);
    });
