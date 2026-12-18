import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { useSolveMetrics } from '../../shared/statistics/useSolveMetrics';
import { loadCube } from '../../timer/src/Core/puzzle';
import { solveAnalysis } from '../../timer/src/Analysis/analysis';
import { readSelectedSolves, readSolves } from '../../timer/src/Data/storage';
import type { Solve } from '../../timer/src/Core/engine';
import { makeSolve } from '../analyzer/testUtils';

jest.mock('../../timer/src/Core/puzzle', () => ({
  loadCube: jest.fn(async () => ({
    parse: () => ({ applyAlg: () => ({}) }), isSolved: () => false,
  })),
}));
jest.mock('../../timer/src/Analysis/analysis', () => ({ solveAnalysis: jest.fn() }));
jest.mock('../../timer/src/Data/storage', () => ({
  readSelectedSolves: jest.fn(async () => new Map()), readSolves: jest.fn(),
}));
beforeEach(() => jest.clearAllMocks());
afterEach(cleanup);

test('default highlighting does not initialize cube analysis for empty or analysis-only rows', async () => {
  const { rerender } = renderHook(({ solves }) => useSolveMetrics(solves), { initialProps: { solves: [makeSolve({ id: 'preview' })] } });
  await waitFor(() => expect(readSelectedSolves).toHaveBeenCalledWith(['preview']));
  expect(loadCube).not.toHaveBeenCalled();
  expect(solveAnalysis).not.toHaveBeenCalled();
  rerender({ solves: [] });
  expect(readSolves).not.toHaveBeenCalled();
  expect(loadCube).not.toHaveBeenCalled();
});

test('highlighting hydrates only selected recordings and never initializes Fluency analysis', async () => {
  const recorded: Solve = {
    version: 1, id: 'selected', session: 'Default', device: 'Test', createdAt: '2026-12-01T00:00:00.000Z',
    scramble: 'R', startFacelets: 'fixture', duration: 1000, status: 'complete', reason: '', timingBasis: 'host',
    moves: [{ move: 'R', elapsed: 0, hostTime: 0, localTimestamp: null, cubeTimestamp: null }],
  };
  const summary = { ...recorded, moves: [], summary: { turns: 1, end: 1000, recorded: true } };
  jest.mocked(readSelectedSolves).mockResolvedValueOnce(new Map([[recorded.id, recorded]]));
  const solves = [summary], { result } = renderHook(() => useSolveMetrics(solves));
  await waitFor(() => expect(result.current.get(summary)?.unfinished).toBe(true));
  expect(readSelectedSolves).toHaveBeenCalledWith(['selected']);
  expect(readSolves).not.toHaveBeenCalled();
  expect(loadCube).toHaveBeenCalledTimes(1);
  expect(solveAnalysis).not.toHaveBeenCalled();
});

test('a failed cube-model load is reported without an unhandled rejection or broken rows', async () => {
  const failure = new Error('Cube model unavailable'), error = jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.mocked(loadCube).mockRejectedValueOnce(failure);
  try {
    const solve = makeSolve({ scramble: 'R', recording: { solution: 'R' } });
    const solves = [solve], { result } = renderHook(() => useSolveMetrics(solves));
    await waitFor(() => expect(error).toHaveBeenCalledWith('Cube state checks could not be loaded.', failure));
    expect(result.current.get(solve)?.unfinished).toBe(false);
  } finally { error.mockRestore(); }
});

test('a Fluency-only caller does no recording or cube work when Fluency is disabled', () => {
  const solves = [makeSolve({ recording: { solution: 'R' } })];
  const { result } = renderHook(() => useSolveMetrics(solves, { highlight: false }));
  expect(result.current.size).toBe(0);
  expect(readSelectedSolves).not.toHaveBeenCalled();
  expect(loadCube).not.toHaveBeenCalled();
  expect(solveAnalysis).not.toHaveBeenCalled();
});
