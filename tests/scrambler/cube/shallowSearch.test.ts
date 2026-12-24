/** @jest-environment node */
import { KPuzzle } from 'cubing/kpuzzle';
import { puzzles } from 'cubing/puzzles';
import { algorithmGoal, isAlgorithmGoal } from '../../../shared/cube/algorithmGoals';
import { algorithmLength, algorithmQtmLength, shortestAlgorithm } from '../../../scrambler/src/cube/algorithmSearch';
import { findShallowAlgorithm } from '../../../scrambler/src/cube/shallowSearch';

test.each(['R U F', "R U R' U'", 'R2 U2 F2'] as const)('short cube solutions meet with optimal HTM and QTM: %s', async setup => {
  const puzzle = algorithmGoal(await puzzles['3x3x3'].kpuzzle(), 'ZBLL');
  const start = puzzle.defaultPattern().applyAlg(setup), result = findShallowAlgorithm(start)!;
  expect(isAlgorithmGoal(start.applyAlg(result))).toBe(true);
  expect(algorithmLength(result)).toBe(setup.split(' ').length);
  expect(algorithmQtmLength(result)).toBe(setup.split(' ').reduce((sum, move) => sum + (move.includes('2') ? 2 : 1), 0));
});

test('gray goals retain distinct alternatives and prefer QTM among equal-length choices', async () => {
  const puzzle = algorithmGoal(await puzzles['3x3x3'].kpuzzle(), 'WV'), start = puzzle.defaultPattern();
  expect(findShallowAlgorithm(start)).toBe('');
  expect(findShallowAlgorithm(start, 4, new Set(['', 'U']))).toBe("U'");
  expect(findShallowAlgorithm(start, 4, new Set(['', 'U', "U'"]))).toBe('U2');
});

test('seven-turn partial goals are proven without weakening orientation or completed F2L requirements', async () => {
  const puzzle = algorithmGoal(await puzzles['3x3x3'].kpuzzle(), 'WV');
  const start = puzzle.defaultPattern().applyAlg("R U R' U R U2 R'");
  expect(findShallowAlgorithm(start)).toBeUndefined();
  const result = findShallowAlgorithm(start, 7)!;
  expect(algorithmLength(result)).toBe(7);
  expect(algorithmQtmLength(result)).toBe(7);
  expect(isAlgorithmGoal(start.applyAlg(result))).toBe(true);
});

test('cached backward frontiers distinguish both goal masks and move definitions', async () => {
  const base = await puzzles['3x3x3'].kpuzzle(), full = algorithmGoal(base, 'ZBLL'), partial = algorithmGoal(base, 'WV');
  expect(findShallowAlgorithm(full.defaultPattern().applyAlg("R'"))).toBe('R');
  expect(findShallowAlgorithm(partial.defaultPattern().applyAlg('U'))).toBe('');
  expect(findShallowAlgorithm(full.defaultPattern().applyAlg('U'))).toBe("U'");
  const reversed = new KPuzzle({ ...full.definition, moves: {
    ...full.definition.moves, R: full.moveToTransformation("R'").transformationData,
  } });
  const start = reversed.defaultPattern().applyAlg('R'), result = findShallowAlgorithm(start)!;
  expect(result).toBe("R'");
  expect(isAlgorithmGoal(start.applyAlg(result))).toBe(true);
});

test('the exact search publishes its shallow proof and retains the native fallback for deeper cases', async () => {
  const puzzle = algorithmGoal(await puzzles['3x3x3'].kpuzzle(), 'ZBLL'), published = jest.fn();
  expect(await shortestAlgorithm(puzzle, 'R2', 1, { onCandidate: published })).toBe('R2');
  expect(published).toHaveBeenCalledWith('R2');
  const setup = "R U R' U R U2 R'", result = await shortestAlgorithm(puzzle, setup, 8);
  expect(algorithmLength(result)).toBe(7);
  expect(isAlgorithmGoal(puzzle.defaultPattern().applyAlg(setup).applyAlg(result))).toBe(true);
});
