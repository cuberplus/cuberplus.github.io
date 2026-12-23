/// <reference lib="webworker" />
import { solveExplorer } from './solver';
import type { ExplorerSolveRequest, ExplorerSolveResponse } from './solverTypes';

declare const self: DedicatedWorkerGlobalScope;

self.onmessage = async (event: MessageEvent<ExplorerSolveRequest>) => {
  let response: ExplorerSolveResponse;
  try { response = { type: 'result', solution: await solveExplorer(event.data.setup, event.data.step, event.data.custom, event.data.cross) }; }
  catch (failure) { response = { type: 'error', message: failure instanceof Error ? failure.message : 'The cube could not be solved.' }; }
  self.postMessage(response);
};
