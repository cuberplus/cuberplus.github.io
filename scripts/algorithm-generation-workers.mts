import { fork } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import type { AdvancedCase, GeneratedAlgorithms } from '../src/database/advanced';

type Solutions = Record<string, GeneratedAlgorithms>;
export function mergeWorkerSolutions(current: Solutions, incoming: Solutions, keys: ReadonlySet<string>): boolean {
  let changed = false;
  for (const key of keys) {
    if (JSON.stringify(current[key]) === JSON.stringify(incoming[key])) continue;
    if (incoming[key] === undefined) delete current[key]; else current[key] = incoming[key];
    changed = true;
  }
  return changed;
}

interface Options {
  workers: number; maxStates: number; phase: string; pass: string; selected?: string;
  entries: readonly AdvancedCase[]; directory: URL; solutions: Solutions;
  publish: () => Promise<void>; progress: (current: string, stage: string) => Promise<void>;
}
export async function runParallelGeneration(options: Options): Promise<void> {
  const { maxStates, phase, pass, selected, entries, directory, solutions, publish, progress } = options;
  const count = Math.min(options.workers, entries.length);
  let deferred = false;
  for (const stage of pass === 'all' ? ['candidates', 'optimal'] : [pass]) {
    const run = `parallel-${process.pid}-${Date.now()}-${stage}`, output = new URL(`${run}/`, directory);
    mkdirSync(output, { recursive: true });
    console.log(`Starting ${count} ${stage} workers with ${maxStates.toLocaleString()} search states each.`);
    const workers = Array.from({ length: count }, (_, index) => {
      const child = fork(new URL('./generate-advanced-algsets.mts', import.meta.url), [
        '--workers', String(count), '--worker-index', String(index), '--worker-run', run,
        '--max-states', String(maxStates), '--phase', phase, '--pass', stage, ...(selected ? ['--case', selected] : []),
      ], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
      const worker = { child, finished: false, code: undefined as number | undefined, failure: undefined as Error | undefined, modified: 0,
        keys: new Set(entries.filter((_, position) => position % count === index).map(entry => `${entry.category}-${entry.id}`)),
        destination: new URL(`${index}-solutions.json`, output), progress: new URL(`${index}-progress.json`, output),
      };
      child.on('message', (message: { complete?: boolean; code?: number }) => {
        if (typeof message !== 'object' || message === null || !('complete' in message) || message.complete !== true ||
          !('code' in message) || typeof message.code !== 'number') return;
        worker.code = message.code;
        child.kill();
      });
      child.on('error', failure => { worker.finished = true; worker.code = 1; worker.failure = failure; });
      child.on('exit', code => { worker.code ??= code ?? 1; worker.finished = true; });
      console.log(`Worker ${index + 1}: PID ${child.pid}, ${worker.keys.size} cases.`);
      return worker;
    });
    try {
      let lastStatus = '';
      while (true) {
        let changed = false;
        const status: { current: string; stage: string }[] = [];
        for (const worker of workers) {
          if (existsSync(worker.destination)) {
            const modified = statSync(worker.destination).mtimeMs;
            if (modified !== worker.modified) {
              changed = mergeWorkerSolutions(solutions, JSON.parse(readFileSync(worker.destination, 'utf8')) as Solutions, worker.keys) || changed;
              worker.modified = modified;
            }
          }
          if (existsSync(worker.progress)) status.push(JSON.parse(readFileSync(worker.progress, 'utf8')) as { current: string; stage: string });
        }
        if (changed) await publish();
        const failed = workers.find(worker => worker.finished && worker.code !== 0 && worker.code !== 2);
        if (failed) throw new Error(`Generation worker ${failed.child.pid} failed with code ${failed.code}.`, { cause: failed.failure });
        const currentStatus = JSON.stringify(status);
        if (changed || currentStatus !== lastStatus) {
          await progress(status.map(item => item.current).filter(Boolean).join(' / '), `parallel-${stage}`);
          lastStatus = currentStatus;
        }
        if (workers.every(worker => worker.finished)) break;
        await delay(1000);
      }
      deferred ||= workers.some(worker => worker.code === 2);
    } finally {
      for (const worker of workers) if (!worker.finished) worker.child.kill();
    }
  }
  await progress('', deferred ? 'optimality-paused-at-memory-limit' : 'complete');
  if (deferred) process.exitCode = 2;
}
