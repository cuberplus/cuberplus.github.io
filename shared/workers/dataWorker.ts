import { runDataTask, residentSolves, removeResidentSolves, type DataTask } from './dataTasks';
import { computeAllChartData, type WorkerInput } from '../../smartcubeanalyzer/src/Workers/chartWorker';
import { deriveFilters } from '../../smartcubeanalyzer/src/Analysis/filterData';
import type { Solve } from '../../smartcubeanalyzer/src/Models/Types';
import { cachedTimings } from '../../timer/src/Data/analysisSnapshot';

let latest: WorkerInput | undefined, pending = false, loading = Promise.resolve();
type Sent = { solves: Solve[]; windowSize: number; goodTime: number; badTime: number };
let confirmed: Sent | undefined;
const sent = new Map<number, Sent>();
let cacheLocal = false;
let indexed: Solve[] | undefined, indices = new Map<string, number>();
function chart() {
  pending = false;
  const input = latest; latest = undefined;
  if (!input?.filterWork) return;
  try {
  const derived = deriveFilters(residentSolves, input.filterWork);
  if (indexed !== residentSolves) { indexed = residentSolves; indices = new Map(residentSolves.map((solve, i) => [solve.id, i])); }
  const sameValues = confirmed?.solves === derived.compressed, sameDerived = sameValues && confirmed?.windowSize === derived.windowSize && confirmed?.goodTime === derived.goodTime && confirmed?.badTime === derived.badTime;
  const values = sameValues ? undefined : new Float64Array(derived.compressed.length * 7);
  derived.compressed.forEach((solve, row) => values?.set([solve.time, solve.turns, solve.tps, solve.recognitionTime, solve.executionTime, solve.preAufTime, solve.postAufTime], row * 7));
  sent.set(input.requestId, { solves: derived.compressed, windowSize: derived.windowSize, goodTime: derived.goodTime, badTime: derived.badTime }); if (sent.size > 4) sent.delete(sent.keys().next().value!);
  const filteredIndices = new Uint32Array(sameDerived ? [] : derived.filtered.map(solve => indices.get(solve.id)!)), recordIndices = new Uint32Array(sameDerived ? [] : derived.records.map(solve => indices.get(solve.id)!));
  const recent = sameDerived ? [] : [...new Map([...derived.filtered.slice(-derived.windowSize), ...derived.filtered.filter(solve => !solve.dnf).slice(-derived.windowSize)].map(solve => [solve.id, solve])).values()];
  // Complete gap histories remain in the resident worker for replay, not chart facts.
  const facts = recent.map(solve => ({ ...solve, steps: solve.steps.map(step => {
    const fields = Object.getOwnPropertyDescriptors(step); delete fields.turnGaps;
    return Object.defineProperties({}, fields) as typeof step;
  }), recording: undefined }));
  self.postMessage({ requestId: input.requestId, chartData: computeAllChartData({ ...input, cacheToken: derived.filtered, solves: derived.compressed, recordSolves: derived.records,
    windowSize: derived.windowSize, goodTime: derived.goodTime, badTime: derived.badTime }),
  derived: sameDerived ? undefined : { indices: filteredIndices, records: recordIndices,
    windowSize: derived.windowSize, goodTime: derived.goodTime, badTime: derived.badTime, exclusions: derived.exclusions,
    hasStepTimings: derived.compressed.some(solve => cachedTimings(solve) ?? solve.steps.some(step => step.time > 0)),
    recent: facts, values, reuseValues: sameValues } }, sameDerived ? [] : [filteredIndices.buffer, recordIndices.buffer, ...values ? [values.buffer] : []]);
  if (cacheLocal) { cacheLocal = false; void import('../../timer/src/Analysis/analyzer-data').then(module => module.cacheLocalAnalysis(residentSolves)).catch(error => console.error('Analysis snapshot could not be saved.', error)); }
  } catch (error) { self.postMessage({ requestId: input.requestId, error: error instanceof Error ? error.message : 'Unable to compute charts.' }); }
}
self.onmessage = (event: MessageEvent<(DataTask & { taskId?: number }) | WorkerInput | { type: 'remove'; ids: string[] } | { type: 'derived-ready'; requestId: number }>) => {
  if (event.data.type === 'derived-ready') { confirmed = sent.get(event.data.requestId); sent.clear(); return; }
  if (event.data.type === 'remove') { const ids = event.data.ids; loading = loading.then(() => { removeResidentSolves(ids); }); return; }
  if (event.data.type === 'charts') {
    latest = event.data;
    if (!pending) { pending = true; void loading.then(() => setTimeout(chart, 0)); }
    return;
  }
  const task = event.data as DataTask & { taskId?: number };
  loading = loading.then(async () => {
    try { const result = await runDataTask(task, progress => self.postMessage({ taskId: task.taskId, progress })); cacheLocal = task.type === 'local';
      if ('solves' in result && result.solves.length > 5000) {
        const total = result.solves.length;
        for (let offset = 0; offset < total; offset += 5000) {
          self.postMessage({ taskId: task.taskId, chunk: result.solves.slice(offset, offset + 5000),
            progress: { processed: Math.min(offset + 5000, total), total, analyzed: 0, skipped: 0, failed: 0, remainingMs: null } });
        }
        result.solves = [];
      }
      self.postMessage({ taskId: task.taskId, result }); }
    catch (error) { self.postMessage({ taskId: task.taskId, error: error instanceof Error ? error.message : 'Unable to load solves.' }); }
  });
};
