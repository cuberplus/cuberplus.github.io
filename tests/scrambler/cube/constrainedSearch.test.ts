/** @jest-environment node */
import { KPuzzle } from 'cubing/kpuzzle';
import { puzzles } from 'cubing/puzzles';
import { algorithmGoal, isAlgorithmGoal } from '../../../shared/cube/algorithmGoals';
import { allowsConstrainedAlgorithm, constrainedAlgorithmScore, ConstrainedSolver, type ConstrainedCheckpoint } from '../../../scrambler/src/cube/constrainedSearch';

function fixture(definition: Record<string, number[]>): KPuzzle {
  const count = definition['R'].length;
  return new KPuzzle({
    name: 'Constrained search fixture',
    orbits: [{ orbitName: 'CORNERS', numPieces: 1, numOrientations: 1 }, { orbitName: 'EDGES', numPieces: count, numOrientations: 1 }],
    defaultPattern: { CORNERS: { pieces: [0], orientation: [0] },
      EDGES: { pieces: Array.from({ length: count }, (_, index) => index), orientation: Array<number>(count).fill(0) } },
    moves: Object.fromEntries(Object.entries(definition).map(([name, permutation]) => [name, {
      CORNERS: { permutation: [0], orientationDelta: [0] }, EDGES: { permutation, orientationDelta: Array<number>(count).fill(0) },
    }])),
  });
}

test('HTM takes priority over avoiding D/L; QTM and then D/L break ties', () => {
  const puzzle = fixture({ R: [1, 0, 2, 3], U: [0, 1, 3, 2], F: [0, 1, 2, 3],
    D: [1, 0, 3, 2], L: [0, 1, 2, 3], B: [1, 0, 3, 2] });
  const solver = new ConstrainedSolver(puzzle, { backDepth: 3, maxStates: 10000 });
  const shortest = solver.search("B'", { maxHtm: 3, maxQtm: 6 });
  expect(shortest.complete).toBe(true);
  expect(constrainedAlgorithmScore(shortest.algorithm!)).toEqual({ htm: 1, qtm: 1, dl: 1 });
  const tie = solver.search('R', { maxHtm: 2, maxQtm: 4 });
  expect(constrainedAlgorithmScore(tie.algorithm!)).toEqual({ htm: 1, qtm: 1, dl: 0 });
  expect(isAlgorithmGoal(puzzle.defaultPattern().applyAlg(`B' ${shortest.algorithm!}`))).toBe(true);
});

test('F2 counts as one F turn; B and a third F turn are rejected', () => {
  expect(allowsConstrainedAlgorithm("F2 R U F2'")).toBe(true);
  expect(allowsConstrainedAlgorithm("F R F' U F")).toBe(false);
  expect(allowsConstrainedAlgorithm('B2 R')).toBe(false);
  expect(allowsConstrainedAlgorithm("r U r'")).toBe(false);
});

test('both excluded alternatives survive backward-state deduplication', () => {
  const puzzle = fixture({ R: [1, 0, 2], U: [0, 1, 2], F: [0, 1, 2], D: [0, 1, 2], L: [1, 0, 2], B: [1, 0, 2] });
  const solver = new ConstrainedSolver(puzzle, { backDepth: 3, maxStates: 10000 });
  const result = solver.search('B', { maxHtm: 2, maxQtm: 4, exclude: ['R', "R'"] });
  expect(constrainedAlgorithmScore(result.algorithm!)).toEqual({ htm: 1, qtm: 1, dl: 1 });
  expect(result.complete).toBe(true);
});

test('front-turn budgets on both halves agree with exhaustive reference search', () => {
  const puzzle = fixture({ R: [1, 2, 3, 0, 4], U: [0, 1, 2, 3, 4], F: [4, 1, 2, 3, 0],
    D: [0, 1, 2, 3, 4], L: [0, 1, 2, 3, 4], B: [0, 1, 2, 3, 4] });
  const solver = new ConstrainedSolver(puzzle, { backDepth: 3, maxStates: 10000 });
  const paths = [''];
  const available = ['R', 'R2', "R'", 'F', "F'"];
  for (let index = 0; index < paths.length; index++) {
    const tokens = paths[index].split(' ').filter(Boolean);
    if (tokens.length >= 5) continue;
    for (const move of available) {
      if (move.startsWith('F') && tokens.filter(value => value.startsWith('F')).length >= 2) continue;
      paths.push([...tokens, move].join(' '));
    }
  }
  for (const setup of ['F R F R F', 'F R2 F R F', 'R F R F R']) {
    const start = puzzle.defaultPattern().applyAlg(setup);
    const reference = paths.filter(path => isAlgorithmGoal(start.applyAlg(path))).map(constrainedAlgorithmScore)
      .sort((a, b) => a.htm - b.htm || a.qtm - b.qtm || a.dl - b.dl)[0];
    const result = solver.search(setup, { maxHtm: 5, maxQtm: 10 });
    expect(result.complete).toBe(true);
    expect(result.algorithm === undefined ? undefined : constrainedAlgorithmScore(result.algorithm)).toEqual(reference);
    if (result.algorithm !== undefined) expect(allowsConstrainedAlgorithm(result.algorithm)).toBe(true);
  }
});

test('a bounded slice resumes with the same budget rather than getting stuck at a full state table', async () => {
  const puzzle = algorithmGoal(await puzzles['3x3x3'].kpuzzle(), 'ZBLL');
  const solver = new ConstrainedSolver(puzzle, { backDepth: 2, maxStates: 10000 });
  const setup = "R U R' U'";
  let checkpoint: ConstrainedCheckpoint | undefined, complete = false, algorithm: string | undefined;
  for (let slice = 0; slice < 1000 && !complete; slice++) {
    const result = solver.search(setup, { maxHtm: 4, maxQtm: 8, workLimit: 10, checkpoint });
    checkpoint = result.checkpoint; complete = result.complete; algorithm = result.algorithm;
  }
  expect(complete).toBe(true);
  expect(constrainedAlgorithmScore(algorithm!)).toEqual({ htm: 4, qtm: 4, dl: 0 });
  const paused = solver.search(setup, { maxHtm: 4, maxQtm: 8, workLimit: 1 }).checkpoint;
  expect(paused).toBeDefined();
  expect(() => solver.search('F', { maxHtm: 4, maxQtm: 8, checkpoint: paused })).toThrow('does not match');
  expect(() => solver.search(setup, { maxHtm: 4, maxQtm: 7, checkpoint: paused })).toThrow('does not match');
});

test('gray last-layer cubies and ignored orientations are matched without weakening F2L', async () => {
  const base = await puzzles['3x3x3'].kpuzzle(), puzzle = algorithmGoal(base, 'ZBLS');
  const solver = new ConstrainedSolver(puzzle, { backDepth: 3, maxStates: 10000 });
  expect(solver.search("R U R' U R U2 R'", { maxHtm: 7, maxQtm: 14 }).algorithm).toBe('');
  const setup = "R U R'";
  const result = solver.search(setup, { maxHtm: 3, maxQtm: 6 });
  expect(result.algorithm).not.toBe('');
  expect(isAlgorithmGoal(puzzle.defaultPattern().applyAlg(setup).applyAlg(result.algorithm!))).toBe(true);
});

test('meet-in-the-middle agrees with one-direction search and reduces forward work', async () => {
  const puzzle = algorithmGoal(await puzzles['3x3x3'].kpuzzle(), 'ZBLL'), setup = "R U R' U' F R F'";
  const options = { maxHtm: 7, maxQtm: 14, workLimit: 2000000 };
  const forward = new ConstrainedSolver(puzzle, { backDepth: 0, maxStates: 10000 }).search(setup, options);
  const middle = new ConstrainedSolver(puzzle, { backDepth: 3, maxStates: 10000 }).search(setup, options);
  expect(forward.complete).toBe(true);
  expect(middle.complete).toBe(true);
  expect(constrainedAlgorithmScore(middle.algorithm!)).toEqual(constrainedAlgorithmScore(forward.algorithm!));
  expect(middle.visited).toBeLessThan(forward.visited);
});
