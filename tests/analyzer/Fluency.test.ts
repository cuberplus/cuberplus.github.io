import { FLUENCY_VERSION, fluencyBreakdown, fluencyScores, scoreFluency } from '../../shared/statistics/fluency';
import { buildRunningEfficiencyData } from '../../smartcubeanalyzer/src/Workers/chartWorker';
import { Const } from '../../smartcubeanalyzer/src/Models/Constants';
import { MethodName, StepName } from '../../smartcubeanalyzer/src/Models/Types';
import { makeSolve, makeStep } from './testUtils';

const solve = (id: string, moves: string, time = 2) => makeSolve({ id, time: time + 2, turns: moves.split(' ').length + 3, steps: [
  makeStep(StepName.OLL, time, { case: '21', moves }),
  makeStep(StepName.PLL, 2, { case: 'T', moves: "R U R'" }),
] });

test.each([0.8, 0.01])('Fluency deductions explain the existing score, including its zero floor (%s)', moveEfficiency => {
  const value = solve('breakdown', "R U R'", 30);
  const efficiency = { moveEfficiency, hadOllFailure: true, hadPllFailure: true };
  const breakdown = fluencyBreakdown(value, efficiency);
  expect(breakdown.score).toBe(scoreFluency(value, efficiency));
  expect(100 - breakdown.extraMoves - breakdown.lastLayer - breakdown.time - breakdown.turns - breakdown.adjustment).toBeCloseTo(breakdown.score, 10);
  expect([breakdown.extraMoves, breakdown.lastLayer, breakdown.time, breakdown.turns].every(loss => loss >= 0)).toBe(true);
});

test.each([MethodName.CFOP, MethodName.CFOP_2OLL])('saved Fluency can explain a last-layer deduction without rescoring history (%s)', method => {
  const value = { ...solve('saved-breakdown', "R U R'", 20), method };
  const efficiency = { moveEfficiency: 0.9, hadOllFailure: false, hadPllFailure: true };
  const saved = scoreFluency(value, efficiency);
  const breakdown = fluencyBreakdown(value, { ...efficiency, hadPllFailure: false }, saved);
  expect(breakdown.lastLayer).toBeGreaterThan(0);
  expect(breakdown.adjustment).toBeCloseTo(0, 10);
  expect(breakdown.score).toBe(saved);
});

test('changed analysis preserves the saved total without inventing last-layer retries', () => {
  const value = solve('changed-analysis', "R U R'");
  const breakdown = fluencyBreakdown(value, { moveEfficiency: 1, hadOllFailure: false, hadPllFailure: false }, 10);
  expect(breakdown.score).toBe(10);
  expect(breakdown.lastLayer).toBe(0);
  expect(breakdown.adjustment).toBeGreaterThan(0);
  expect(100 - breakdown.extraMoves - breakdown.lastLayer - breakdown.time - breakdown.turns - breakdown.adjustment).toBeCloseTo(10, 10);
});

test('Fluency matches the analyzer combined score, including repeated last-layer attempts', () => {
  const solves = [solve('a', "R U R'"), solve('b', "R U R'"), solve('c', "R U R' R U R' R U R'", 20)];
  const scores = fluencyScores(solves);
  const chart = buildRunningEfficiencyData(solves, Const.MethodSteps[MethodName.CFOP], MethodName.CFOP, 1, 100);
  expect(chart.datasets.find(dataset => dataset.label === 'Fluency')?.data).toEqual(solves.map(solve => scores.get(solve)));
  expect(scores.get(solves[2])!).toBeLessThan(scores.get(solves[0])!);
  expect(scores.get(solves[2])!).toBeGreaterThan(0);
  const average = buildRunningEfficiencyData(solves, Const.MethodSteps[MethodName.CFOP], MethodName.CFOP, 3, 100);
  expect(average.datasets.find(dataset => dataset.label === 'Fluency')?.data[0]).toBeCloseTo([...scores.values()].reduce<number>((sum, score) => sum + score!, 0) / 3);
});

test('Fluency does not invent perfect scores for missing recordings or case labels', () => {
  const missingMoves = solve('no-moves', '');
  missingMoves.steps[1].moves = '';
  const missingCase = solve('no-case', "R U R'");
  missingCase.steps[0].case = '';
  const scores = fluencyScores([missingMoves, missingCase]);
  expect([...scores.values()]).toEqual([null, null]);
});

test('Fluency counts moves that undo one another using the existing move calculation', () => {
  const clean = solve('clean', "R U R'"), undo = solve('undo', "R R' R U R'");
  const scores = fluencyScores([clean, undo]);
  expect(scores.get(clean)!).toBeCloseTo(99.73, 1);
  expect(scores.get(undo)!).toBeCloseTo(55.9, 1);
});

test('Fluency declines smoothly with time without giving slow clean solves perfect scores', () => {
  const times = [4, 5, 10, 30, 60, 120, 600], solves = times.map(time => ({ ...solve(`time-${time}`, "R U R'"), time }));
  const scores = [...fluencyScores(solves).values()] as number[];
  expect(scores[0]).toBeCloseTo(99.73, 1);
  expect(scores[1]).toBeLessThan(99.95);
  expect(scores[2]).toBeCloseTo(95.79, 1);
  expect(scores[3]).toBeCloseTo(86.62, 1);
  expect(scores[4]).toBeCloseTo(79.77, 1);
  expect(scores[5]).toBeCloseTo(75.64, 1);
  expect(scores[6]).toBeGreaterThanOrEqual(72);
  expect(scores.every((score, i) => !i || score < scores[i - 1])).toBe(true);
});

test('last-layer failures reduce a score moderately rather than zeroing it', () => {
  const clean = solve('clean', "R U R'"), failed = solve('failed', "R U R' F R U R' F R U R'", 20);
  const score = fluencyScores([clean, solve('another-clean', "R U R'"), failed]).get(failed)!;
  expect(score).toBeGreaterThan(75);
  expect(score).toBeLessThan(90);
});

test('turn count changes Fluency gradually by no more than three percentage points', () => {
  const solves = [0, 30, 60, 120, 1000000].map(turns => ({ ...solve(`turns-${turns}`, "R U R'"), time: 20, turns }));
  const scores = [...fluencyScores(solves).values()] as number[];
  expect(scores[0] - scores[1]).toBeCloseTo(1);
  expect(scores[0] - scores[2]).toBeCloseTo(1.5);
  expect(scores[0] - scores[3]).toBeCloseTo(2);
  expect(scores[0] - scores[4]).toBeLessThan(3);
  expect(scores.every((score, i) => !i || score < scores[i - 1])).toBe(true);
});

test.each([0, -1, NaN, Infinity])('unusable solve time %s is not given a perfect score', time => {
  const value = { ...solve('invalid-time', "R U R'"), time };
  expect(fluencyScores([value]).get(value)).toBeNull();
});

test('stored Fluency is reused without analysis and bounded before chart averages', () => {
  const stored = [makeSolve({ id: 'zero', fluency: 0, fluencyVersion: FLUENCY_VERSION, steps: [] }), makeSolve({ id: 'negative', fluency: -25.5, fluencyVersion: FLUENCY_VERSION, steps: [] }), makeSolve({ id: 'over', fluency: 125, fluencyVersion: FLUENCY_VERSION, steps: [] })];
  expect([...fluencyScores(stored).values()]).toEqual([0, 0, 100]);
  const combined = [...fluencyScores([...stored, solve('new', "R U R'")]).values()];
  expect(combined.slice(0, 3)).toEqual([0, 0, 100]);
  expect(combined[3]).toBeCloseTo(99.73, 1);
  const chart = buildRunningEfficiencyData(stored, Const.MethodSteps[MethodName.CFOP], MethodName.CFOP, 1, 100);
  expect(chart.datasets.find(dataset => dataset.label === 'Fluency')?.data).toEqual([0, 0, 100]);
  const average = buildRunningEfficiencyData(stored, Const.MethodSteps[MethodName.CFOP], MethodName.CFOP, 3, 100);
  expect(average.datasets.find(dataset => dataset.label === 'Fluency')?.data[0]).toBeCloseTo(100 / 3);
});
