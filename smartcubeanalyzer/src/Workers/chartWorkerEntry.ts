import { computeAllChartData, type ChartWorkerScope, type WorkerInput } from './chartWorker';
const scope = globalThis as ChartWorkerScope;
scope.onmessage = (event: MessageEvent<WorkerInput>) => scope.postMessage({
    requestId: event.data.requestId, chartData: computeAllChartData(event.data),
});
