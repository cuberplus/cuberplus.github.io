import { runDataTask, residentSolves, removeResidentSolves, type DataTask } from '../../shared/workers/dataTasks';
import { deserialize, serialize } from 'node:v8';
import { deriveFilters } from '../../smartcubeanalyzer/src/Analysis/filterData';
import { createChartWorker } from '../../smartcubeanalyzer/src/Workers/createChartWorker';
import type { WorkerInput } from '../../smartcubeanalyzer/src/Workers/chartWorker';
export function createDataWorker() {
  const worker = {
    onmessage: null as ((event: MessageEvent) => void) | null,
    postMessage(task: DataTask | WorkerInput | { type: 'derived-ready'; requestId: number } | { type: 'remove'; ids: string[] }) {
      if (task.type === 'derived-ready') return;
      if (task.type === 'remove') { removeResidentSolves(task.ids); return; }
      if (task.type === 'charts') {
        const derived = deriveFilters(residentSolves, task.filterWork!), indices = new Map(residentSolves.map((solve, index) => [solve.id, index]));
        const chart = createChartWorker();
        chart.onmessage = event => worker.onmessage?.(new MessageEvent('message', { data: { ...event.data,
          derived: { indices: new Uint32Array(derived.filtered.map(solve => indices.get(solve.id)!)),
            records: new Uint32Array(derived.records.map(solve => indices.get(solve.id)!)), recent: derived.filtered.slice(-derived.windowSize),
            windowSize: derived.windowSize, goodTime: derived.goodTime, badTime: derived.badTime, exclusions: derived.exclusions } } }));
        chart.postMessage({ ...task, solves: derived.compressed, recordSolves: derived.records, windowSize: derived.windowSize, goodTime: derived.goodTime, badTime: derived.badTime });
        return;
      }
      setTimeout(() => {
        void (async () => {
          const request = task.type === 'parse' && 'file' in task ? { ...task, file: undefined, csv: await task.file.text() } : task;
          return runDataTask(deserialize(serialize(request)) as DataTask, progress => worker.onmessage?.(new MessageEvent('message', { data: { progress } })));
        })().then(result => worker.onmessage?.(new MessageEvent('message', { data: { result } })))
          .catch((error: Error) => worker.onmessage?.(new MessageEvent('message', { data: { error: error.message } })));
      }, 0);
    },
    terminate() {},
  };
  return worker;
}
