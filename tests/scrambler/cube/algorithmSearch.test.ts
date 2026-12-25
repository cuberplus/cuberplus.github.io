/** @jest-environment node */
import { puzzles } from 'cubing/puzzles';
import { KPuzzle } from 'cubing/kpuzzle';
import { algorithmGoal, isAlgorithmGoal, matchesAlgorithmGoal } from '../../../shared/cube/algorithmGoals';
import { algorithmLength, algorithmQtmLength, canonicalAlgorithm, compareAlgorithms, ruPreferredAlgorithm, SearchResourceLimit, type SearchCheckpoint } from '../../../scrambler/src/cube/algorithmSearch';
import { bestFoundAlgorithms } from '../../../scrambler/src/cube/algorithmCandidates';
import { advancedCatalog, type AdvancedCategory } from '../../../src/database/advanced';
import { loadCube } from '../../../timer/src/Core/puzzle';
import { validateUserAlgorithm } from '../../../timer/src/Analysis/favoriteAlgorithms';
import { algorithms } from '../../../src/database/algorithms';
import { algorithmMatcher, cubeRotations } from '../../../timer/src/Analysis/algorithmMatching';

test('R/U search uses a strict lexicographic objective and can resume its exact frontier', async () => {
  const puzzle = algorithmGoal(await puzzles['3x3x3'].kpuzzle(), 'ZBLL');
  const setup = "R U R' U'";
  let checkpoint: SearchCheckpoint | undefined;
  expect(() => ruPreferredAlgorithm(puzzle, setup, { maxStates: 20, save: value => { checkpoint = value; } })).toThrow(SearchResourceLimit);
  expect(checkpoint!.best.length).toBeGreaterThanOrEqual(20);
  const result = ruPreferredAlgorithm(puzzle, setup, { checkpoint, maxStates: 100000 });
  expect(result.split(' ')).toHaveLength(4);
  expect(result.split(' ').every(move => /^[RU]/.test(move))).toBe(true);
  expect(isAlgorithmGoal(puzzle.defaultPattern().applyAlg(setup).applyAlg(result))).toBe(true);
  expect(() => ruPreferredAlgorithm(puzzle, 'F', { checkpoint })).toThrow('does not match');
});

test('weighted R/U preferences choose two acceptable turns over one F or B turn', () => {
  const puzzle = new KPuzzle({
    name: 'Move preference fixture',
    orbits: [{ orbitName: 'CORNERS', numPieces: 1, numOrientations: 1 }, { orbitName: 'EDGES', numPieces: 3, numOrientations: 1 }],
    defaultPattern: { CORNERS: { pieces: [0], orientation: [0] }, EDGES: { pieces: [0, 1, 2], orientation: [0, 0, 0] } },
    moves: Object.fromEntries(Object.entries({
      R: [0, 1, 2], U: [0, 1, 2], L: [1, 0, 2], D: [0, 2, 1], F: [1, 2, 0], B: [1, 2, 0],
    }).map(([face, permutation]) => [face, {
      CORNERS: { permutation: [0], orientationDelta: [0] }, EDGES: { permutation, orientationDelta: [0, 0, 0] },
    }])),
  });
  const result = ruPreferredAlgorithm(puzzle, "B'");
  expect(result.split(' ').map(move => move[0]).sort()).toEqual(['D', 'L']);
  expect(isAlgorithmGoal(puzzle.defaultPattern().applyAlg("B'").applyAlg(result))).toBe(true);
  const alternative = ruPreferredAlgorithm(puzzle, "B'", { exclude: ['F', result] });
  expect(new Set(['F', result, alternative].map(canonicalAlgorithm)).size).toBe(3);
  expect(isAlgorithmGoal(puzzle.defaultPattern().applyAlg("B'").applyAlg(alternative))).toBe(true);
});

test('duplicate detection normalizes notation, repetitions and commuting-face cancellations', () => {
  expect(canonicalAlgorithm("L R2 U U' R2'")).toBe('L');
  expect(canonicalAlgorithm("R2'")).toBe(canonicalAlgorithm('R2'));
  expect(canonicalAlgorithm('(R U)2')).toBe('R U R U');
  expect(canonicalAlgorithm('L R')).toBe(canonicalAlgorithm('R L'));
});

test('best-found ranking preserves weighted R/U preferences and HTM/QTM tie breaking', () => {
  expect(compareAlgorithms('R U', 'F', 'ru')).toBeLessThan(0);
  expect(compareAlgorithms('R2 U', 'R U', 'shortest')).toBeGreaterThan(0);
  expect(compareAlgorithms('R U R', 'F2', 'shortest')).toBeGreaterThan(0);
});

test.each(['WV', 'ZBLL'] as const)('best-found %s candidates remain distinct and complete every required step', async category => {
  const cube = await loadCube(), entry = advancedCatalog.find(entry => entry.category === category)!;
  const excluded = canonicalAlgorithm(algorithmMatcher(cube).outerMoves(entry.algorithm).moves.join(' '));
  const candidates = await bestFoundAlgorithms(cube.puzzle, algorithmGoal(cube.puzzle, category), entry.setup, [excluded]);
  expect(candidates.length).toBeGreaterThanOrEqual(2);
  expect(candidates).not.toContain(excluded);
  expect(new Set(candidates).size).toBe(candidates.length);
  for (const algorithm of candidates) {
    expect(matchesAlgorithmGoal(cube.solved().applyAlg(entry.setup).applyAlg(algorithm), algorithmGoal(cube.puzzle, category))).toBe(true);
  }
});

test('equal-penalty, equal-HTM algorithms prefer fewer quarter turns', async () => {
  const puzzle = algorithmGoal(await puzzles['3x3x3'].kpuzzle(), 'ZBLS'), setup = "R U R' U'";
  for (const algorithm of ["U R U' R'", "U2 R U2 R'"]) {
    expect(algorithmLength(algorithm)).toBe(4);
    expect(isAlgorithmGoal(puzzle.defaultPattern().applyAlg(setup).applyAlg(algorithm))).toBe(true);
  }
  const result = ruPreferredAlgorithm(puzzle, setup);
  expect(algorithmLength(result)).toBe(4);
  expect(algorithmQtmLength(result)).toBe(4);
  expect(isAlgorithmGoal(puzzle.defaultPattern().applyAlg(setup).applyAlg(result))).toBe(true);
});

test.each(['COLL', 'WV', 'VLS', 'ZBLL', 'ZBLS', 'OLLCP', 'SV'] as AdvancedCategory[])('%s recommended and generated algorithms solve every required stage', async category => {
  const cube = await loadCube(), catalog = algorithms.filter(entry => entry.category === category);
  const entries = [catalog[0], catalog[Math.floor(catalog.length / 2)], catalog.at(-1)!];
  const frames = cubeRotations.map(rotation => cube.puzzle.algToTransformation(rotation));
  const insertions = ['WV', 'SV'].includes(category) ? ['', 'U', 'U2', "U'"].flatMap(auf =>
    ['R', "R'", 'L', "L'", 'F', "F'", 'B', "B'"].flatMap(face =>
      ['U', 'U2', "U'"].map(turn => cube.puzzle.algToTransformation(
        `${auf} ${face} ${turn} ${face.endsWith("'") ? face[0] : `${face}'`}`)))) : [];
  expect(entries.length).toBeGreaterThan(0);
  for (const entry of entries) {
    const initialPattern = cube.solved().applyAlg(entry.setup ?? ''), initial = initialPattern.patternData;
    const initiallySolved = (orbit: 'CORNERS' | 'EDGES', index: number) =>
      initial[orbit].pieces[index] === index && initial[orbit].orientation[index] === 0;
    const pairs = [8, 9, 11, 10].filter((edge, index) => initiallySolved('EDGES', edge) && initiallySolved('CORNERS', index + 4)).length;
    // Mirrored last slots can have different cubie EO frames before ordinary pair insertion.
    const lastSlotEo = !insertions.length || insertions.some(insertion => {
      const state = initialPattern.applyTransformation(insertion).patternData;
      return state['EDGES'].orientation.every(value => value === 0) &&
        (['EDGES', 'CORNERS'] as const).every(orbit => state[orbit].pieces.every((piece, index) =>
          index < 4 || piece === index && state[orbit].orientation[index] === 0));
    });
    expect({ case: `${category}-${entry.id}`,
      cross: [4, 5, 6, 7].every(index => initiallySolved('EDGES', index)),
      f2lPairs: pairs >= (['WV', 'SV', 'VLS', 'ZBLS'].includes(category) ? 3 : 4),
      orientedEdges: lastSlotEo && (!['COLL', 'ZBLL'].includes(category) || initial['EDGES'].orientation.every(value => value === 0)),
    }).toEqual({ case: `${category}-${entry.id}`, cross: true, f2lPairs: true, orientedEdges: true });
    expect(validateUserAlgorithm(entry, entry.algorithm, cube)).toBe(entry.algorithm);
    for (const algorithm of [entry.options[0], entry.options.at(-1)!]) {
      expect(validateUserAlgorithm(entry, algorithm, cube)).toBe(algorithm);
      const actual = cube.solved().applyAlg(entry.setup ?? '').applyAlg(algorithm);
      const frame = frames.find(rotation => rotation.transformationData['CENTERS'].permutation.every((position, index) =>
        actual.patternData['CENTERS'].pieces[position] === index));
      expect(frame).toBeDefined();
      const state = actual.applyTransformation(frame!).patternData;
      const solved = (orbit: 'CORNERS' | 'EDGES', start: number) => state[orbit].pieces.every((piece, index) =>
        index < start || piece === index && state[orbit].orientation[index] === 0);
      expect({ case: `${category}-${entry.id}`, algorithm,
        f2l: solved('CORNERS', 4) && solved('EDGES', 4),
        edgeOrientation: state['EDGES'].orientation.every(value => value === 0),
        cornerOrientation: category === 'ZBLS' || state['CORNERS'].orientation.every(value => value === 0),
        cornerPermutation: !['COLL', 'OLLCP', 'ZBLL'].includes(category) || solved('CORNERS', 0),
        edgePermutation: category !== 'ZBLL' || solved('EDGES', 0),
      }).toEqual({ case: `${category}-${entry.id}`, algorithm, f2l: true, edgeOrientation: true,
        cornerOrientation: true, cornerPermutation: true, edgePermutation: true });
    }
    const roles = Object.values(entry.roles ?? {});
    expect(new Set(roles.map(algorithm => canonicalAlgorithm(algorithmMatcher(cube).outerMoves(algorithm).moves.join(' ')))).size).toBe(roles.length);
    expect(entry.roles?.Recommended).toBe(entry.algorithm);
    expect(entry.source).toMatch(/^https:\/\//);
  }
  const entry = entries.find(entry => entry.setup?.trim());
  expect(entry).toBeDefined();
  expect(() => validateUserAlgorithm(entry!, 'R R\'', cube)).toThrow('does not solve');
});

test('stage goals preserve all F2L slots and distinguish OLL completion from edge orientation alone', async () => {
  const puzzle = await puzzles['3x3x3'].kpuzzle();
  for (const category of ['COLL', 'WV', 'VLS', 'ZBLL', 'ZBLS', 'OLLCP', 'SV'] as AdvancedCategory[]) {
    expect(matchesAlgorithmGoal(puzzle.defaultPattern().applyMove('D'), algorithmGoal(puzzle, category))).toBe(false);
  }
  const sune = puzzle.defaultPattern().applyAlg("R U R' U R U2 R'");
  for (const category of ['WV', 'SV', 'VLS'] as const) {
    expect(matchesAlgorithmGoal(sune, algorithmGoal(puzzle, category))).toBe(false);
  }
  expect(matchesAlgorithmGoal(sune, algorithmGoal(puzzle, 'ZBLS'))).toBe(true);
  const hPerm = puzzle.defaultPattern().applyAlg('M2 U M2 U2 M2 U M2');
  for (const category of ['COLL', 'OLLCP'] as const) {
    expect(matchesAlgorithmGoal(hPerm, algorithmGoal(puzzle, category))).toBe(true);
  }
  expect(matchesAlgorithmGoal(hPerm, algorithmGoal(puzzle, 'ZBLL'))).toBe(false);
});

test('catalog source identifiers remain unique across all imported families', () => {
  expect(new Set(advancedCatalog.map(entry => `${entry.category}-${entry.id}`)).size).toBe(advancedCatalog.length);
});
