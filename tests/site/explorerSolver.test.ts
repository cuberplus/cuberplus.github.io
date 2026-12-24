/** @jest-environment node */
import { crossRotation, loadCube } from '../../timer/src/Core/puzzle';
import { Alg } from 'cubing/alg';
import { matchesAlgorithmGoal } from '../../shared/cube/algorithmGoals';
import { algorithmMatcher } from '../../timer/src/Analysis/algorithmMatching';
import { explorerGoal, solveExplorer } from '../../src/explorer/solver';
import { algorithms } from '../../src/database/algorithms';
import { algorithmLength, algorithmQtmLength } from '../../scrambler/src/cube/algorithmSearch';

test('CFOP goals preserve completed earlier stages and require the selected milestone', async () => {
  const cube = await loadCube();
  for (const [setup, expected] of [
    ['U', [true, true, true, false]],
    ["R U R'", [true, false, false, false]],
    ["R U R' U R U2 R'", [true, true, false, false]],
    ['D', [false, false, false, false]],
  ] as const) {
    const state = cube.solved().applyAlg(setup);
    expect((['Cross', 'F2L', 'OLL', 'PLL'] as const).map(step =>
      matchesAlgorithmGoal(state, explorerGoal(cube.puzzle, step)))).toEqual(expected);
  }
});

test('an optimal F2L solution is recognized and leaves the completed layers solved', async () => {
  const result = await solveExplorer("R U' R'", 'F2L');
  expect(result.algorithm).toBe("R U R'");
  expect(result.label).toBe('F2L 4');
  expect(result.qtmOptimal).toBe(true);
});

test.each(["R U2 R' U R U' R' L' U L", "R U2 R' L' U L"])('F2L selects the optimal next pair, preserving completed pairs: %s', async setup => {
  const cube = await loadCube();
  const before = cube.solved().applyAlg(setup);
  const pairs = [4, 5, 6, 7], edges = [8, 9, 11, 10];
  const complete = (pattern: typeof before) => pairs.filter((corner, index) =>
    pattern.patternData['CORNERS'].pieces[corner] === corner && pattern.patternData['CORNERS'].orientation[corner] === 0 &&
    pattern.patternData['EDGES'].pieces[edges[index]] === edges[index] && pattern.patternData['EDGES'].orientation[edges[index]] === 0);
  expect(complete(before)).toEqual([6, 7]);
  const result = await solveExplorer(setup, 'F2L');
  const after = before.applyAlg(result.algorithm);
  expect(algorithmLength(result.algorithm)).toBe(3);
  expect(algorithmQtmLength(result.algorithm)).toBe(3);
  expect(result.qtmOptimal).toBe(true);
  expect(complete(after)).toEqual([5, 6, 7]);
  expect(matchesAlgorithmGoal(after, explorerGoal(cube.puzzle, 'Cross'))).toBe(true);
  expect(matchesAlgorithmGoal(after, explorerGoal(cube.puzzle, 'F2L'))).toBe(false);
  const remaining = await solveExplorer(`${setup} ${result.algorithm}`, 'F2L');
  expect(complete(after.applyAlg(remaining.algorithm))).toEqual(pairs);
});

test('solving handles rotated frames and wide moves without changing the displayed orientation', async () => {
  const cube = await loadCube();
  for (const setup of ['x U', 'r U']) {
    const result = await solveExplorer(setup, 'Cube');
    const frame = algorithmMatcher(cube).outerMoves(setup).rotation;
    expect(matchesAlgorithmGoal(cube.solved().applyAlg(setup).applyAlg(result.algorithm).applyTransformation(frame.invert()),
      explorerGoal(cube.puzzle, 'Cube'))).toBe(true);
  }
});

test('a completed step returns no moves rather than disturbing the cube', async () => {
  expect(await solveExplorer('U', 'OLL')).toEqual({ algorithm: '', qtmOptimal: true, cross: 3 });
  expect(await solveExplorer('x', 'Cube')).toEqual({ algorithm: '', qtmOptimal: true });
  expect(await solveExplorer("(R U R' U')99999996", 'Cube')).toEqual({ algorithm: '', qtmOptimal: true });
});

test.each(["(R U R' U')99999996", '(x)99999996'])('native fallback bounds compressed setup without expanding its repetitions: %s', async prefix => {
  const cube = await loadCube(), setup = `${prefix} R U F L D`, result = await solveExplorer(setup, 'Cube');
  expect(algorithmLength(result.algorithm)).toBe(5);
  expect(algorithmQtmLength(result.algorithm)).toBe(5);
  expect(result.qtmOptimal).toBe(true);
  expect(matchesAlgorithmGoal(cube.solved().applyAlg(`${setup} ${result.algorithm}`), explorerGoal(cube.puzzle, 'Cube'))).toBe(true);
});

test.each([0, 1, 2, 3, 4, 5] as const)('step solving reuses the established cross color %i without rotating the cube', async cross => {
  const cube = await loadCube(), tilt = crossRotation(cross), inverse = new Alg(tilt).invert().toString();
  const setup = `${tilt} R U' R' ${inverse}`;
  expect(await solveExplorer(setup, 'Cross')).toEqual({ algorithm: '', qtmOptimal: true, cross });
  const result = await solveExplorer(setup, 'F2L');
  expect(result.cross).toBe(cross);
  expect(algorithmLength(result.algorithm)).toBe(3);
  const actual = cube.solved().applyAlg(`${inverse}\n${setup}\n${result.algorithm}\n${tilt}`);
  expect(matchesAlgorithmGoal(actual, explorerGoal(cube.puzzle, 'F2L'))).toBe(true);
  expect(cube.solved().applyAlg(`${setup}\n${result.algorithm}`).patternData['CENTERS'].pieces)
    .toEqual(cube.solved().patternData['CENTERS'].pieces);
});

test.each([0, 1, 2, 3, 4, 5] as const)('seven-turn step joins preserve cross color %i and prove quarter-turn optimality', async cross => {
  const cube = await loadCube(), tilt = crossRotation(cross), inverse = new Alg(tilt).invert().toString();
  const setup = `${tilt} R U R' U R U2 R' ${inverse}`, result = await solveExplorer(setup, 'OLL', {}, cross);
  expect(result.cross).toBe(cross);
  expect(algorithmLength(result.algorithm)).toBe(7);
  expect(algorithmQtmLength(result.algorithm)).toBe(7);
  expect(result.qtmOptimal).toBe(true);
  expect(matchesAlgorithmGoal(cube.solved().applyAlg(`${inverse}\n${setup}\n${result.algorithm}\n${tilt}`),
    explorerGoal(cube.puzzle, 'OLL'))).toBe(true);
});

test.each([['', 3], ['x2', 0], ['z', 1]] as const)('without completed steps, %s uses the current bottom color %i', async (frame, cross) => {
  const cube = await loadCube(), setup = `R U F ${frame}`;
  for (const color of [0, 1, 2, 3, 4, 5] as const) {
    const tilt = crossRotation(color);
    expect(matchesAlgorithmGoal(cube.solved().applyAlg(`${new Alg(tilt).invert()} R U F ${tilt}`), explorerGoal(cube.puzzle, 'Cross'))).toBe(false);
  }
  const result = await solveExplorer(setup, 'Cross');
  expect(result.cross).toBe(cross);
  const tilt = crossRotation(cross);
  const actual = cube.solved().applyAlg(`${new Alg(tilt).invert()}\n${setup}\n${result.algorithm}\n${new Alg(frame).invert()}\n${tilt}`);
  expect(matchesAlgorithmGoal(actual, explorerGoal(cube.puzzle, 'Cross'))).toBe(true);
});

test('a previously selected cross survives a temporarily broken cross', async () => {
  const cube = await loadCube(), result = await solveExplorer('R U F', 'Cross', {}, 0);
  expect(result.cross).toBe(0);
  expect(matchesAlgorithmGoal(cube.solved().applyAlg(`x2 R U F ${result.algorithm} x2`), explorerGoal(cube.puzzle, 'Cross'))).toBe(true);
});

test('known custom algorithms get a case title and malformed saved options are ignored', async () => {
  const original = algorithms.map(entry => entry.options);
  algorithms.forEach(entry => { entry.options = []; });
  try {
    const result = await solveExplorer("R U' R'", 'F2L', { 'F2L-4': ['bad notation', "R U R'"] });
    expect(result.label).toBe('F2L 4');
  } finally { algorithms.forEach((entry, index) => { entry.options = original[index]; }); }
});
