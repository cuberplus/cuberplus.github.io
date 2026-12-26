import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const validationSteps = ['check:install-scripts', 'audit:dependencies', 'typecheck', 'lint', 'build:bundle', 'test:unit', 'test:tooling'] as const;
export interface GateTiming { step: string; seconds: number; status: number }

export function runValidation(
  steps: readonly string[],
  run: (step: string) => number,
  now: () => number = performance.now.bind(performance),
  report: (timing: GateTiming) => void = timing => console.info(`[gate] ${timing.step}: ${timing.seconds.toFixed(3)}s (${timing.status === 0 ? 'passed' : `failed: ${timing.status}`})`),
): GateTiming[] {
  const timings: GateTiming[] = [];
  for (const step of steps) {
    const start = now();
    const status = run(step);
    const timing = { step, seconds: (now() - start) / 1000, status };
    timings.push(timing);
    report(timing);
    if (timing.status) break;
  }
  return timings;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const mode = process.argv[2];
  if (mode !== undefined && mode !== 'build') throw new Error('Usage: validate.mts [build]');
  const startedAt = new Date().toISOString();
  const steps = mode === 'build' ? ['typecheck', 'lint', 'build:bundle'] : validationSteps;
  const timings = runValidation(steps, step => {
    const windows = process.platform === 'win32';
    const result = spawnSync(windows ? process.env['ComSpec'] ?? 'cmd.exe' : 'npm',
      windows ? ['/d', '/s', '/c', `npm run ${step}`] : ['run', step], { stdio: 'inherit' });
    if (result.error) { console.error(result.error); return 1; }
    return result.status ?? 1;
  });
  const directory = 'test-results/validation';
  mkdirSync(directory, { recursive: true });
  let history: { startedAt: string; mode: string; timings: GateTiming[] }[] = [];
  try { history = JSON.parse(readFileSync(`${directory}/history.json`, 'utf8')) as typeof history; }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  const result = { startedAt, mode: mode ?? 'validate', timings };
  writeFileSync(`${directory}/latest.json`, `${JSON.stringify(result, null, 2)}\n`);
  writeFileSync(`${directory}/history.json`, `${JSON.stringify([...history.slice(-49), result], null, 2)}\n`);
  console.info(`Gate timings saved to ${directory}/latest.json; slowest: ${[...timings].sort((a, b) => b.seconds - a.seconds)
    .slice(0, 3).map(timing => `${timing.step} ${timing.seconds.toFixed(3)}s`).join(', ')}`);
  process.exitCode = timings.at(-1)?.status ?? 1;
}
