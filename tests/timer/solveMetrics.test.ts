import { beforeAll, expect, test } from '@jest/globals';
import { endsUnsolved } from '../../shared/statistics/useSolveMetrics';
import { loadCube, type Cube } from '../../timer/src/Core/puzzle';
import type { Solve } from '../../timer/src/Core/engine';
import { makeSolve } from '../analyzer/testUtils';
import { runDataTask } from '../../shared/workers/dataTasks';
import { fluencyScores } from '../../shared/statistics/fluency';
import { StepName } from '../../smartcubeanalyzer/src/Models/Types';
import { makeStep } from '../analyzer/testUtils';

let cube: Cube;
beforeAll(async () => { cube = await loadCube(); });
function recording(moves: string[], status: Solve['status'] = 'complete'): Solve {
  return {
    version: 1, id: 'state-check', session: 'Default', device: 'Test', createdAt: '2026-12-01T00:00:00.000Z',
    scramble: 'R', startFacelets: cube.facelets(cube.solved().applyAlg('R')), duration: 12000, status, reason: '', timingBasis: 'host',
    moves: moves.map((move, index) => ({ move, elapsed: (index + 1) * 1000, hostTime: index * 1000, localTimestamp: null, cubeTimestamp: null })),
  };
}
test('final-state highlights flag broken completed recordings and unfinished solves', () => {
  expect(endsUnsolved(recording(['R']), cube)).toBe(true);
  expect(endsUnsolved(recording([], 'incomplete'), cube)).toBe(true);
  expect(endsUnsolved(recording(["R'"]), cube)).toBe(false);
  expect(endsUnsolved(recording(["R'"], 'incomplete'), cube)).toBe(false);
});
test('summary-only rows do not pretend their missing moves prove the cube was unsolved', () => {
  const solve = recording([]);
  solve.summary = { turns: 1, end: Date.now(), recorded: true };
  expect(endsUnsolved(solve, cube)).toBe(false);
});
test('bad recorded states are highlighted instead of breaking solve lists', () => {
  expect(endsUnsolved({ ...recording(["R'"]), startFacelets: 'bad state' }, cube)).toBe(true);
});
test('analyzer recordings accept both timestamped and plain move formats', () => {
  const solve = makeSolve({ scramble: 'R', recording: { solution: "R'[12000]" } });
  expect(endsUnsolved(solve, cube)).toBe(false);
  expect(endsUnsolved({ ...solve, recording: { solution: 'R[12000]' } }, cube)).toBe(true);
  expect(endsUnsolved({ ...solve, recording: { solution: "R'", timestamps: '12000' } }, cube)).toBe(false);
});

test('worker Fluency preserves learned case baselines and saved scores for analyzer records', async () => {
  const solves = [0, 1, 2].map(index => makeSolve({ id: `worker-${index}`, time: 12, steps: [
    makeStep(StepName.OLL, 4, { case: '21', moves: index === 2 ? "R U R' R U R' R U R'" : "R U R'" }),
    makeStep(StepName.PLL, 4, { case: 'T', moves: "R U R'" }),
  ] }));
  solves[0].fluency = 42; solves[0].fluencyVersion = 3;
  const expected = [...fluencyScores(solves)].map(([solve, score]) => [solve.id, score]);
  expect(await runDataTask({ type: 'fluency', solves })).toEqual({ scores: expected });
});
