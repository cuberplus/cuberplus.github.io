import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { createContext, runInContext } from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { transformSync } from '@swc/core';
import { transformWithEsbuild } from 'vite';
import type { Plugin } from 'vite';
import { IDBFactory } from 'fake-indexeddb';
import { PassThrough } from 'node:stream';
import { spawnSync } from 'node:child_process';
import { format } from 'node:util';
import { mergeWorkerSolutions } from '../../scripts/algorithm-generation-workers.mts';
import type { GeneratedAlgorithms } from '../../src/database/advanced';
import configure from '../../vite.config.ts';
import { enforceFileBudget } from './file-time-budget.mts';

enforceFileBudget(import.meta.url);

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

test('install-script review rejects new scripts, changed versions and blanket approvals', () => {
    const script = transformSync(readFileSync(new URL('../../scripts/check-install-scripts.mts', import.meta.url), 'utf8'), {
      jsc: { parser: { syntax: 'typescript' }, target: 'es2022' }, module: { type: 'commonjs' },
    }).code;
    const lockfile = JSON.stringify({
      packages: {
        '': { hasInstallScript: true },
        'node_modules/@fixture/native': { version: '1.2.3', hasInstallScript: true },
        'node_modules/platform/node_modules/optional': { version: '2.0.0', hasInstallScript: true, optional: true },
      },
    });
    for (const [allowScripts, status] of [
      [{ '@fixture/native@1.2.3': true, 'optional@2.0.0': true }, 0],
      [{ '@fixture/native@1.2.3': true }, 1],
      [{ '@fixture/native@1.2.2': true, 'optional@2.0.0': true }, 1],
      [{ '@fixture/native': true, 'optional@2.0.0': true }, 1],
    ] as const) {
      const output: string[] = [];
      const context = createContext({
        exports: {},
        console: { log: (message: string) => output.push(message) },
        require: (name: string) => {
          assert.equal(name, 'node:fs');
          return { readFileSync: (file: string) => {
            assert.ok(file === 'package.json' || file === 'package-lock.json');
            return file === 'package.json' ? JSON.stringify({ allowScripts }) : lockfile;
          } };
        },
      });
      if (status) assert.throws(() => runInContext(script, context), /Unreviewed install script/);
      else {
        runInContext(script, context);
        assert.deepEqual(output, ['Dependency install scripts have exact-version approvals.']);
      }
    }
});

test('Jest rejects unexpected console warnings and errors', async () => {
  const config: unknown = createRequire(import.meta.url)('../../jest.config.cjs');
  assert.ok(config && typeof config === 'object' && 'projects' in config && Array.isArray(config.projects));
  const project: unknown = config.projects.find((candidate: unknown) =>
    candidate && typeof candidate === 'object' && 'displayName' in candidate && candidate.displayName === 'site');
  assert.ok(project && typeof project === 'object' && 'setupFilesAfterEnv' in project);
  assert.ok(Array.isArray(project.setupFilesAfterEnv) && project.setupFilesAfterEnv.includes('<rootDir>/tests/mocks/warnings.ts'));
  const source = transformSync(readFileSync(new URL('../mocks/warnings.ts', import.meta.url), 'utf8'), {
    jsc: { parser: { syntax: 'typescript' }, target: 'es2022' }, module: { type: 'commonjs' },
  }).code;
  for (const [script, pattern] of [
    ["console.warn('Unexpected Jest warning')", /Unexpected console warnings\/errors:\s+Unexpected Jest warning/],
    ["console.error('Unexpected Jest error')", /Unexpected console warnings\/errors:\s+Unexpected Jest error/],
    ["try { console.warn('Caught Jest warning'); } catch {}", /Caught Jest warning/],
    ["try { Object.defineProperty(console, 'warn', { value() {} }); } catch {} console.warn('Protected Jest warning')", /Protected Jest warning/],
    ["await exports.expectDiagnostics({ warn: [['expected warning']] }, () => { console.warn('expected warning'); console.warn('unexpected extra warning'); })", /2 !== 1/],
    ["await exports.expectDiagnostics({ warn: [['visible expected warning']] }, () => console.warn('visible expected warning'))", null],
  ] as const) {
    const output: string[] = [], hooks: (() => void)[] = [], emitted: string[] = [];
    const context = createContext({
      exports: {},
      console: {
        warn: (...args: unknown[]) => output.push(format(...args)),
        error: (...args: unknown[]) => output.push(format(...args)),
      },
      require: (name: string) => {
        if (name === 'node:util') return { format };
        assert.equal(name, 'node:process');
        return { emitWarning: (warning: Error) => emitted.push(warning.message) };
      },
      afterEach: (hook: () => void) => hooks.push(hook),
      afterAll: (hook: () => void) => hooks.push(hook),
      expect: (actual: unknown) => ({
        toHaveLength: (length: number) => { assert.ok(Array.isArray(actual)); assert.equal(actual.length, length); },
        toEqual: (expected: unknown) => assert.deepEqual(actual, expected),
      }),
    });
    runInContext(source, context);
    let failure: unknown;
    try { await runInContext(`(async () => { ${script} })()`, context); } catch (error) { failure = error; }
    for (const hook of hooks) {
      try { hook(); } catch (error) { failure ??= error; }
    }
    if (pattern) assert.match(String(failure), pattern);
    else {
      assert.equal(failure, undefined);
      assert.deepEqual(output, ['visible expected warning']);
      assert.deepEqual(emitted, []);
    }
    if (script.includes('Caught Jest warning')) assert.equal(emitted.length, 1);
  }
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
    const runner = `
      const { default: configure } = await import(${JSON.stringify(config)});
      const config = await configure({ command: 'build', mode: 'production' });
      const results = [];
      for (const hook of ['warn', 'warnOnce', 'error', 'rollup', 'worker']) {
      const message = 'Unexpected ' + hook + ' build warning';
      process.exitCode = 0;
      let caught = false;
      try {
        switch (hook) {
          case 'warn': config.customLogger.warn(message); break;
          case 'warnOnce': config.customLogger.warnOnce(message); break;
          case 'error': config.customLogger.error(message); break;
          case 'rollup': config.build.rollupOptions.onwarn({ code: 'PLUGIN_WARNING', message }, () => {}); break;
          case 'worker': (await config.worker.plugins()).find(plugin => plugin.name === 'cuberplus-solver-wasm').onLog('warn', { message }); break;
        }
      } catch (error) { caught = true; console.error(error); }
      results.push({ hook, fatal: caught || process.exitCode === 1 });
      }
      process.stdout.write(JSON.stringify(results));
      process.exitCode = 0;
    `;
    const result = spawnSync(process.execPath, [
      '--require', fileURLToPath(new URL('../../scripts/fail-on-warning.cts', import.meta.url)),
      '--input-type=module', '-e', runner,
    ], { encoding: 'utf8', cwd: fileURLToPath(new URL('../../', import.meta.url)) });
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), ['warn', 'warnOnce', 'error', 'rollup', 'worker'].map(hook => ({ hook, fatal: true })));
    for (const hook of ['warn', 'warnOnce', 'error', 'rollup', 'worker']) {
      assert.ok(result.stderr.includes(`Unexpected ${hook} build warning`), result.stderr);
    }
});

test('Vite middleware serves an isolated, synchronous classic theme asset at the original URL', async () => {
    const config = configure({ command: 'serve', mode: 'test' });
    const plugin = (config.plugins!.flat() as Plugin[]).find(plugin => plugin.name === 'cuberplus-pages-and-offline')!;
    type Response = PassThrough & { setHeader(name: string, value: string): void };
    type Middleware = (request: { url: string }, response: Response, next: (error?: Error) => void) => void;
    const middleware: Middleware[] = [];
    assert.equal(typeof plugin.configureServer, 'function');
    Reflect.apply(plugin.configureServer as (...args: unknown[]) => unknown, undefined, [{
      middlewares: { use: (handler: Middleware) => middleware.push(handler) },
    }]);
    async function get(url: string) {
      const headers = new Map<string, string>(), chunks: Uint8Array[] = [];
      const response = Object.assign(new PassThrough(), {
        setHeader: (name: string, value: string) => { headers.set(name.toLowerCase(), value); },
      });
      middleware[0]({ url }, response, error => response.destroy(error ?? new Error(`Unhandled asset: ${url}`)));
      for await (const chunk of response as AsyncIterable<Uint8Array>) chunks.push(chunk);
      return { headers, body: Buffer.concat(chunks) };
    }
    const response = await get('/analyzer/theme-init.js?cache=off');
    assert.match(response.headers.get('content-type') ?? '', /text\/javascript/);
    const script = response.body.toString();
    const stylesheet = await get('/analyzer/react-data-grid.css?cache=off');
    const packaged = readFileSync(new URL('../../node_modules/react-data-grid/lib/styles.css', import.meta.url));
    assert.match(stylesheet.headers.get('content-type') ?? '', /text\/css/);
    assert.deepEqual(stylesheet.body, packaged);
    const assets: { type: 'asset'; fileName: string; source: string | Uint8Array }[] = [];
    const generateBundle = plugin.generateBundle;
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
