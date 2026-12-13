export function createChartWorker(): Worker {
    return new Worker(new URL('./chartWorkerEntry.ts', import.meta.url), { type: 'module' });
}
