import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { reportFileTiming } from './file-time-budget.mts';

reportFileTiming(import.meta.url);

const root = fileURLToPath(new URL('../../', import.meta.url));
const guard = fileURLToPath(new URL('../../scripts/fail-on-warning.cts', import.meta.url));

interface Result { status: number | null; stdout: string; stderr: string }
interface Scenario {
  script: string;
  flags?: string[];
  options?: string[];
  env?: NodeJS.ProcessEnv;
  pattern: RegExp;
  stdout?: RegExp;
}

function execute(args: string[], env: NodeJS.ProcessEnv = {}): Promise<Result> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      cwd: root, env: { ...process.env, ...env }, timeout: 10000,
    });
    let stdout = '', stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr += chunk; });
    child.once('error', reject);
    child.once('close', status => resolve({ status, stdout, stderr }));
  });
}

test('validation fails on Node warnings and console warnings/errors', async () => {
  const scenarios: Scenario[] = [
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
  ].map(script => ({ script, pattern: /Unexpected validation warning/ }));
  for (const flags of [['--no-warnings'], ['--no-deprecation'], ['--disable-warning=ExperimentalWarning']]) {
    scenarios.push({ script: 'console.log("not allowed")', flags, pattern: /Warning suppression flags/ });
  }
  for (const env of [{ NODE_NO_WARNINGS: '1' }, { NODE_OPTIONS: '--no-warnings' }]) {
    scenarios.push({ script: 'console.log("not allowed")', env, pattern: /Warning suppression flags/ });
  }
  scenarios.push({
    script: `process.on('uncaughtException', () => {
      console.error('Unexpected handler error');
      console.log('Error handler completed');
      process.exitCode = 0;
    }); throw new Error('Failure');`,
    pattern: /Unexpected handler error/, stdout: /Error handler completed/,
  });
  for (const options of [
    ['--quiet'], ['--silent'], ['--max-warnings=10'], ['--logLevel', 'silent'],
    ['--rule', 'no-debugger:off'], ['--no-config-lookup'], ['--noCheck'],
  ]) {
    scenarios.push({ script: 'console.log("not allowed")', options, pattern: /Diagnostic suppression option is forbidden/ });
  }
  for (let index = 0; index < scenarios.length; index += 4) {
    await Promise.all(scenarios.slice(index, index + 4).map(async scenario => {
      const result = await execute([
        ...scenario.flags ?? [], '--require', guard, '-e', scenario.script,
        'policy-options', ...scenario.options ?? [],
      ], scenario.env);
      assert.equal(result.status, 1, result.stdout + result.stderr);
      assert.match(result.stderr, scenario.pattern);
      if (scenario.stdout) assert.match(result.stdout, scenario.stdout);
    }));
  }
});

test('project commands cannot relax diagnostic enforcement', async () => {
  const manifest = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
    scripts: Record<'lint' | 'typecheck' | 'test:unit' | 'test:web' | 'test:timer', string>;
  };
  await Promise.all(([
    ['lint', '--max-warnings=100'], ['typecheck', '--noCheck'],
    ['test:unit', '--silent'], ['test:web', '--silent'], ['test:timer', '--silent'],
  ] as const).map(async ([name, option]) => {
    const [runner, ...args] = manifest.scripts[name].split(/\s+/);
    assert.equal(runner, 'node');
    const result = await execute([...args, option]);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /Diagnostic suppression option is forbidden/);
  }));
});
