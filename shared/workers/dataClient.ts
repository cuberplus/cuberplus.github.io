import { createDataWorker } from './createDataWorker';
import type { DataProgress, DataResult, DataTask } from './dataTasks';
import type { Solve } from '../../timer/src/Core/engine';
import type { Solve as AnalysisSolve } from '../../smartcubeanalyzer/src/Models/Types';

export function dataTask(task: DataTask, progress?: (value: DataProgress) => void, shared?: Worker): { promise: Promise<DataResult>; cancel: () => void; worker: Worker } {
  const worker = shared ?? createDataWorker();
  const taskId = ++nextTask;
  let chunks: AnalysisSolve[] | undefined;
  let rejectTask: (error: Error) => void;
  let cleanup = () => {};
  const promise = new Promise<DataResult>((resolve, reject) => {
    rejectTask = reject;
    const receive = (event: MessageEvent<{ result?: DataResult; error?: string; progress?: DataProgress; chunk?: AnalysisSolve[]; taskId?: number }>) => {
      if (event.data.taskId !== undefined && event.data.taskId !== taskId || !('result' in event.data) && !event.data.error && !event.data.progress) return;
      if (event.data.chunk) { (chunks ??= []).push(...event.data.chunk); return; }
      if (event.data.progress) { progress?.(event.data.progress); return; }
      cleanup();
      if (!shared && !((task.type === 'local' || task.type === 'parse') && task.resident)) worker.terminate();
      if (event.data.error) reject(new Error(event.data.error)); else {
        const result = event.data.result!;
        resolve(chunks && 'solves' in result ? { ...result, solves: chunks } : result);
      }
    };
    const failure = (event: ErrorEvent) => { cleanup(); worker.terminate(); reject(new Error(event.message || 'Unable to load solves.')); };
    if (worker.addEventListener) {
      worker.addEventListener('message', receive); worker.addEventListener('error', failure);
      cleanup = () => { worker.removeEventListener('message', receive); worker.removeEventListener('error', failure); };
    } else { worker.onmessage = receive; worker.onerror = failure; }
    if (task.type === 'session-stats') worker.postMessage({ ...task, taskId }, [task.values.buffer]);
    else worker.postMessage({ ...task, taskId });
  });
  return { promise, cancel: () => { cleanup(); if (!shared) worker.terminate(); rejectTask(new Error('Data loading cancelled.')); }, worker };
}

let nextTask = 0;
let residentWorker: Worker | undefined;
export const setAnalysisWorker = (worker?: Worker) => { residentWorker = worker; };
export async function previewAnalysis(id: string) {
  if (!residentWorker) return undefined;
  const result = await dataTask({ type: 'preview', id }, undefined, residentWorker).promise;
  return 'analysis' in result ? result.analysis : undefined;
}
let feedbackWorker: Worker | undefined, queue = Promise.resolve();
const known = new Map<string, Solve>();
const keys = new Map<string, string>();
export function solveFeedback(solve: Solve, history: Solve[], active = () => true, local = false, scoped = false): Promise<DataResult> {
  const pending = queue.then(async () => {
    if (!active()) return {};
    if (local || history.some(item => item.summary)) {
      const context = scoped ? history.filter(item => item.id !== solve.id && item.session === solve.session && item.status !== 'active') : undefined;
      const range = context?.reduce<[string, string]>(([start, end], solve) => [solve.createdAt < start ? solve.createdAt : start, solve.createdAt > end ? solve.createdAt : end], [solve.createdAt, solve.createdAt]);
      return await dataTask({ type: 'local-mistakes', solve, ids: context && [...context.map(solve => solve.id), solve.id],
        range, overlays: context?.filter(solve => !solve.summary) }, undefined, residentWorker ?? (feedbackWorker ??= createDataWorker())).promise;
    }
    const worker = feedbackWorker ??= createDataWorker();
    const { analysisKey } = await import('../../timer/src/Analysis/analysis'), key = analysisKey(solve);
    const session = history.filter(item => item.id !== solve.id && item.session === solve.session && item.status !== 'active');
    session.push(solve);
    const changed = session.filter(item => keys.get(item.id) !== (item.revision ?? analysisKey(item)));
    try {
      for (let i = 0; i < changed.length; i += 100) {
        if (!active()) return {};
        const batch = changed.slice(i, i + 100);
        await dataTask({ type: 'feedback', solves: batch.map(item => item.imported ? { ...item, moves: [], analysis: undefined, cfop: undefined } : item) }, undefined, worker).promise;
        batch.forEach(item => { known.set(item.id, item); keys.set(item.id, item.revision ?? analysisKey(item)); });
      }
      keys.set(solve.id, solve.revision ?? key);
      const present = new Set(history.map(item => item.id)); present.add(solve.id);
      for (const id of known.keys()) if (!present.has(id)) { known.delete(id); keys.delete(id); }
      return await dataTask({ type: 'mistakes', ids: session.map(item => item.id), present: [...known.keys()], solve }, undefined, worker).promise;
    } catch (error) {
      worker.terminate(); feedbackWorker = undefined; known.clear(); keys.clear(); throw error;
    }
  });
  queue = pending.then(() => {}, () => {});
  return pending;
}
