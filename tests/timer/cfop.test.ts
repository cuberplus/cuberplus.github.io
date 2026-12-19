import type { Solve } from '../../timer/src/Core/engine';
import { KPattern, KTransformation } from 'cubing/kpuzzle';
import { analyzeCFOP, cfopFrame, cfopRotation, cfopTiming, elapsedAt, f2lPair } from '../../timer/src/Analysis/cfop';
import { firstF2LPair } from '../../shared/cube/f2l';
import { normalized, recognizeCase } from '../../timer/src/Analysis/cases';
import { Cube, inverse, loadCube, SOLVED } from '../../timer/src/Core/puzzle';
import { caseStates } from './fixtures/cfop-cases';
import { algorithms, databaseCaseKeys } from '../../src/database/algorithms';

let cube: Cube;
beforeAll(async () => { cube = await loadCube(); });
const PLL = "R U R' U' R' F R2 U' R' U' R U R' F'";
const OLL = "R U R' U R U2 R'";
const EXTRACT = ["R U R'", "F U F'", "L U L'", "B U B'"];
const scramble = [PLL, OLL, ...EXTRACT, 'D'].join(' ');
const undo = (alg: string) => alg.split(/\s+/).reverse().map(inverse).join(' ');
const solution = ['D', ...[...EXTRACT].reverse(), OLL, PLL].map(undo);
test('cubie normalization agrees with sticker relabeling in every cube orientation', () => {
  for (const tilt of ['', 'x', 'x2', "x'", 'z', "z'"]) for (const spin of ['', 'y', 'y2', "y'"]) {
    for (const setup of [scramble, "r U M' F2 x R", "S U2 L D' z'"]) {
      const pattern = cube.solved().applyAlg(setup), rotation = `${tilt} ${spin}`;
      const turned = pattern.applyAlg(rotation), centers = turned.patternData["CENTERS"].pieces;
      const expected = cube.parse([...cube.facelets(turned)].map((face, i) => i % 9 === 4 ? 'URFDLB'[Math.floor(i / 9)] :
        'ULFRBD'[centers.indexOf('ULFRBD'.indexOf(face))]).join(''));
      expect(normalized(cube, pattern, rotation).patternData).toEqual(expected.patternData);
    }
  }
});
test('cached move transformations match native moves and still reject invalid notation', () => {
  const pattern = cube.solved().applyAlg("R U2 F'");
  for (const move of [...'URFDLB'].flatMap(face => [face, `${face}2`, `${face}'`])) {
    const expected = pattern.applyMove(move).patternData;
    expect(cube.applyMove(pattern, move).patternData).toEqual(expected);
    expect(cube.applyMove(pattern, move).patternData).toEqual(expected);
  }
  for (const move of ['R U', 'invalid', '']) expect(() => cube.applyMove(pattern, move)).toThrow();
});
test('cached first-pair identities follow changes to the supplied color labels', () => {
  const moves = solution.slice(0, 2).join(' ');
  const colors = ['White', 'Red', 'Green', 'Yellow', 'Orange', 'Blue'];
  expect(firstF2LPair(scramble, moves, 3, colors)).toBe('Red/Blue');
  colors[1] = 'Custom red';
  expect(firstF2LPair(scramble, moves, 3, colors)).toBe('Custom red/Blue');
  expect(firstF2LPair(scramble, moves, 3)).toBe('Red/Blue');
});

function recording(alg: string): Solve {
  return {
    version: 1, id: crypto.randomUUID(), session: 'Test', createdAt: new Date().toISOString(), device: 'Test cube',
    scramble: alg, startFacelets: cube.facelets(cube.solved().applyAlg(alg)), duration: 0, status: 'active',
    reason: '', timingBasis: 'host', moves: [],
  };
}
function append(solve: Solve, alg: string) {
  for (const move of alg.split(/\s+/).filter(Boolean)) {
    const elapsed = solve.moves.length * 100;
    solve.moves.push({ move, elapsed, hostTime: 1000 + elapsed, localTimestamp: 1000 + elapsed, cubeTimestamp: null });
    solve.duration = elapsed;
    analyzeCFOP(solve, cube);
  }
  return analyzeCFOP(solve, cube);
}
// Independent sticker-position oracle for D-layer pairs; not the detector's orbit tables.
const slots = [[29, 26, 15, 23, 12], [27, 44, 24, 21, 41], [33, 53, 42, 50, 39], [35, 17, 51, 48, 14]];
const pairs = (facelets: string) => slots.map(indices => indices.every(i => facelets[i] === SOLVED[i]));
const state = (solve: Solve) => cube.parse(solve.startFacelets).applyAlg(solve.moves.map(move => move.move).join(' '));

test.each(['', 'x2', 'z', "z'", 'x', "x'"])('detects all seven milestones on the first cross face in rotated frame "%s"', rotation => {
  const centers = cube.solved().applyAlg(rotation).patternData["CENTERS"].pieces;
  const remap = (alg: string) => alg.split(/\s+/).map(move => 'ULFRBD'[centers.indexOf('ULFRBD'.indexOf(move[0]))] + move.slice(1)).join(' ');
  const solve = recording(remap(scramble)), face = 'URFDLB'.indexOf(remap('D'));
  expect(analyzeCFOP(solve, cube)).toEqual({ cross: null, ends: [], cases: [], pairs: [] });
  for (let i = 0; i < solution.length; i++) {
    const analysis = append(solve, remap(solution[i]));
    expect(analyzeCFOP(structuredClone(solve), cube)).toEqual(analysis);
    expect(analysis.cross).toBe(face);
    expect(analysis.ends).toHaveLength(i + 1);
    if (i < 6) expect(cube.isSolved(state(solve))).toBe(false);
  }
  expect(cube.isSolved(state(solve))).toBe(true);
  expect(analyzeCFOP(solve, cube).ends.at(-1)).toBe(solve.moves.length);
  expect(cfopFrame(cube, face)('URFDLB'[face])).toBe('D');
  expect(cfopFrame(cube, face)('URFDLB'[[3, 4, 5, 0, 1, 2][face]])).toBe('U');
});

test('same-colored but misaligned crosses do not complete Cross', () => {
  const solve = recording(PLL + ' D');
  expect(solve.startFacelets.slice(0, 9)).toBe('U'.repeat(9));
  expect([28, 30, 32, 34].every(i => solve.startFacelets[i] === 'D')).toBe(true);
  expect(analyzeCFOP(solve, cube)).toEqual({ cross: null, ends: [], cases: [], pairs: [] });
  const analysis = append(solve, "D'");
  expect(analysis.cross).toBe(3);
  expect(analysis.ends).toHaveLength(6);
});

test('records each physical F2L pair in completion order without relabeling reinsertions', () => {
  const solve = recording(scramble);
  append(solve, solution[0]); append(solve, solution[1]);
  expect(analyzeCFOP(solve, cube).pairs).toEqual([7]);
  append(solve, "B U B' B U' B'");
  expect(analyzeCFOP(solve, cube).pairs).toEqual([7]);
  solution.slice(2).forEach(alg => append(solve, alg));
  const analysis = analyzeCFOP(solve, cube);
  expect(analysis.pairs).toEqual([7, 6, 5, 4]);
  expect(analysis.pairs.map(corner => f2lPair(corner, analysis.cross))).toEqual(['Red/Blue', 'Orange/Blue', 'Green/Orange', 'Red/Green']);
  expect(analyzeCFOP(structuredClone(solve), cube)).toEqual(analysis);
});

test.each(['', 'x2', 'z', "z'", 'x', "x'"])('pair identity, normalized notation and raw CSV inference agree in all yaw frames with tilt "%s"', tilt => {
  for (const yaw of ['', 'y', 'y2', "y'"]) {
    const remap = cfopFrame(cube, `${tilt} ${yaw}`);
    const alg = scramble.split(' ').map(remap).join(' '), solve = recording(alg);
    append(solve, solution.join(' ').split(' ').map(remap).join(' '));
    const { cross, pairs: order } = analyzeCFOP(solve, cube);
    expect(order.every(corner => corner !== null)).toBe(true);
    expect(new Set(order).size).toBe(4);
    const rotation = cfopRotation(cube, cross, order[0]), oriented = cube.solved().applyAlg(rotation);
    expect(oriented.patternData["CENTERS"].pieces[5]).toBe('ULFRBD'.indexOf('URFDLB'[cross!]));
    expect(oriented.patternData["CORNERS"].pieces[7]).toBe(order[0]);
    const moves = solve.moves.map(move => move.move), displayed = moves.map(cfopFrame(cube, rotation));
    for (let end = 0; end <= moves.length; end++) {
      expect(cube.parse(solve.startFacelets).applyAlg(rotation).applyAlg(displayed.slice(0, end).join(' ')).patternData)
        .toEqual(cube.parse(solve.startFacelets).applyAlg(moves.slice(0, end).join(' ')).applyAlg(rotation).patternData);
    }
    expect(firstF2LPair(alg, moves.map((move, i) => `${move}[${i * 100}]`).join(' '), cross!)).toBe(f2lPair(order[0], cross));
    const notationRotation = 'x y2', orientedMoves = moves.map(cfopFrame(cube, notationRotation)).join(' ');
    expect(firstF2LPair(alg, `${notationRotation} ${orientedMoves}`, cross!)).toBe(f2lPair(order[0], cross));
  }
});

test('ambiguous skipped pairs stay unknown while a later uniquely completed pair is identified', () => {
  const solve = recording(`${PLL} R U R'`);
  expect(analyzeCFOP(solve, cube).pairs).toEqual([null, null, null]);
  append(solve, "R U' R'");
  expect(analyzeCFOP(solve, cube).pairs).toEqual([null, null, null, 4]);
  expect(cfopRotation(cube, 3, null)).toBe('');
  expect(firstF2LPair(solve.scramble, solve.moves.map(move => move.move).join(' '), 3)).toBeUndefined();
  expect(firstF2LPair('', "R U' R'", 3)).toBeUndefined();
  expect(firstF2LPair(scramble, 'unsupported', 3)).toBeUndefined();
});

test('initially completed stages are skipped, milestones stay latched, and PLL includes final AUF', () => {
  const solve = recording('U');
  expect(analyzeCFOP(solve, cube)).toEqual({ cross: 3, ends: [0, 0, 0, 0, 0, 0], cases: ['', 'Solved', 'Solved', 'Solved', 'Solved', 'Solved'], pairs: [null, null, null, null] });
  append(solve, 'R');
  expect(analyzeCFOP(solve, cube).cross).toBe(3);
  expect(analyzeCFOP(solve, cube).ends).toHaveLength(6);
  append(solve, "R'");
  expect(analyzeCFOP(solve, cube).ends).toHaveLength(6);
  append(solve, "U'");
  expect(analyzeCFOP(solve, cube).ends).toHaveLength(7);
});

test('solving a different set of three pairs never counts four pairs cumulatively', () => {
  const solve = recording(PLL + " R U R'");
  const firstMask = pairs(solve.startFacelets);
  expect(firstMask.filter(Boolean)).toHaveLength(3);
  expect(analyzeCFOP(solve, cube).ends).toHaveLength(4);
  const inserts = [...'RFLB'].flatMap(face => ['', "'"].flatMap(suffix =>
    ['U', "U'", 'U2'].map(top => `${face}${suffix} ${top} ${inverse(face + suffix)}`)));
  const restores = ['', 'U', "U'", 'U2'].flatMap(top => inserts.map(insert => `${top} ${insert}`.trim()));
  const candidates = inserts.flatMap(extract => restores.map(restore => `${extract} ${restore}`));
  const another = candidates.find(alg => {
    let pattern = state(solve);
    for (const turn of alg.split(' ')) {
      pattern = pattern.applyMove(turn);
      if (pairs(cube.facelets(pattern)).every(Boolean)) return false;
    }
    const mask = pairs(cube.facelets(pattern));
    return mask.filter(Boolean).length === 3 && mask.some((done, i) => done && !firstMask[i]);
  });
  expect(another).toBeDefined();
  append(solve, another!);
  expect(analyzeCFOP(solve, cube).ends).toHaveLength(4);
});

test('additional F2L milestones cannot complete while the locked cross is broken', () => {
  const solve = recording(scramble);
  append(solve, solution[0]); append(solve, solution[1]);
  const edgePermutation = "R D' R D R D R D' R' D' R2";
  append(solve, edgePermutation);
  solution.slice(2, 5).forEach(alg => append(solve, alg));
  expect(pairs(cube.facelets(state(solve))).filter(Boolean)).toHaveLength(4);
  expect(analyzeCFOP(solve, cube).ends).toHaveLength(2);
  append(solve, undo(edgePermutation));
  expect(analyzeCFOP(solve, cube).ends).toHaveLength(5);
});

test('incomplete and invalidated recordings never claim PLL completion', () => {
  const solve = recording(scramble);
  solution.forEach(alg => append(solve, alg));
  expect(analyzeCFOP(solve, cube).ends).toHaveLength(7);
  solve.status = 'incomplete';
  expect(analyzeCFOP(solve, cube).ends).toHaveLength(6);
  expect(analyzeCFOP(solve, cube).cases).toHaveLength(6);
});

test.each(caseStates)('recognizes %s %s with AUFs and all 24 calibrated frames', (category, id, facelets) => {
  const pattern = cube.parse(facelets), step = category === 'OLL' ? 5 : category === 'PLL' ? 6 : 4;
  for (const auf of ['', 'U', 'U2', "U'"]) {
    const data = pattern.applyAlg(auf).patternData;
    const state = new KTransformation(cube.puzzle, Object.fromEntries(Object.entries(data)
      .map(([orbit, values]) => [orbit, { permutation: values.pieces, orientationDelta: values.orientation }])));
    for (const tilt of ['', 'x2', 'z', "z'", 'x', "x'"]) for (const spin of ['', 'y', 'y2', "y'"]) {
      const frame = cube.puzzle.algToTransformation(`${tilt} ${spin}`);
      const rotated = frame.invert().applyTransformation(state).applyTransformation(frame).toKPattern();
      const cross = 'URFDLB'.indexOf('ULFRBD'[frame.transformationData["CENTERS"].permutation.indexOf(5)]);
      expect(recognizeCase(step, cube, cross, rotated, cube.solved())).toBe(id);
    }
  }
});

test('OLL classification uses orientation, not last-layer permutation', () => {
  const before = cube.parse(caseStates.find(([category, id]) => category === 'OLL' && id === '34')![2]);
  for (const [, , facelets] of caseStates.filter(([category]) => category === 'PLL')) {
    const data = structuredClone(before.patternData), permutation = cube.parse(facelets).patternData;
    for (const orbit of ['CORNERS', 'EDGES']) data[orbit].pieces = permutation[orbit].pieces;
    expect(recognizeCase(5, cube, 3, new KPattern(cube.puzzle, data), cube.solved())).toBe('34');
  }
});

test('completed cases latch from the stage boundary despite AUF, mistakes and an alternate algorithm', () => {
  const alg = "R U R2 U' R' F R U R U' F'", solve = recording(`${PLL} ${undo(alg)}`);
  expect(analyzeCFOP(solve, cube).cases).toEqual(['', 'Solved', 'Solved', 'Solved', 'Solved']);
  append(solve, `U U' R R' ${alg}`);
  expect(analyzeCFOP(solve, cube).cases[5]).toBe('34');
  expect(analyzeCFOP(solve, cube).cases).toHaveLength(6);
  append(solve, `L L' ${PLL}`);
  expect(analyzeCFOP(solve, cube).cases[6]).toBe('T');
  expect(analyzeCFOP(structuredClone(solve), cube).cases).toEqual(analyzeCFOP(solve, cube).cases);
});

test('an F2L case is recognized for the actual newly solved pair, including alternate insertions', () => {
  const solve = recording(`${PLL} ${undo("R' F R F'")}`);
  expect(analyzeCFOP(solve, cube).cases).toEqual(['', 'Solved', 'Solved', 'Solved']);
  append(solve, "R' F R F'");
  expect(analyzeCFOP(solve, cube).cases[4]).toBe('1');
});

test('trapped pairs use the catalog and simultaneous completions expose all matching cases', () => {
  const simultaneous = recognizeCase(4, cube, 3, cube.solved().applyAlg("R U R' F U F'"), cube.solved());
  expect(simultaneous).toContain(' + ');
  for (const key of databaseCaseKeys('F2L', simultaneous)) expect(algorithms.some(entry => `${entry.category}-${entry.id}` === key)).toBe(true);
  const data = structuredClone(cube.solved().patternData);
  [data["CORNERS"].pieces[4], data["CORNERS"].pieces[5]] = [5, 4];
  [data["EDGES"].pieces[8], data["EDGES"].pieces[9]] = [9, 8];
  const before = new KPattern(cube.puzzle, data);
  const extraction = EXTRACT.find(alg => !pairs(cube.facelets(cube.solved().applyAlg(alg)))[1])!;
  const trapped = recognizeCase(4, cube, 3, before, cube.solved().applyAlg(extraction));
  expect(trapped).toMatch(/^(AF2L|OF2L)-/);
});

test('step clocks use validated fitted device time without altering the raw recording', () => {
  const solve = recording('U');
  append(solve, 'R R R R U U U');
  solve.moves.forEach((move, i) => { move.cubeTimestamp = 3000 + i * 100; });
  solve.timingBasis = 'device-fit'; solve.duration = 630;
  expect(elapsedAt(solve, 0)).toBe(0);
  expect(elapsedAt(solve, 4)).toBe(315);
  expect(elapsedAt(solve, 7)).toBe(630);
  expect(solve.moves[3].elapsed).toBe(300);
});

test('live step timing switches from recognition to execution on the first new turn', () => {
  const solve = recording(scramble);
  append(solve, "D'");
  expect(cfopTiming(solve, analyzeCFOP(solve, cube).ends, 1, 50)).toEqual({
    start: 0, end: 50, time: 50, recognition: 50, execution: 0,
  });
  append(solve, 'B');
  expect(cfopTiming(solve, analyzeCFOP(solve, cube).ends, 1, 180)).toEqual({
    start: 0, end: 180, time: 180, recognition: 100, execution: 80,
  });
  append(solve, "U' B'");
  const ends = analyzeCFOP(solve, cube).ends;
  expect(cfopTiming(solve, ends, 1)).toEqual({ start: 0, end: 300, time: 300, recognition: 100, execution: 200 });
  expect(cfopTiming(solve, ends, 2, 380)).toEqual({ start: 300, end: 380, time: 80, recognition: 80, execution: 0 });
});

test('fitted-device step splits partition the full duration, including skipped stages', () => {
  const solve = recording(scramble);
  append(solve, "U U'");
  solution.forEach(alg => append(solve, alg));
  solve.status = 'complete'; solve.timingBasis = 'device-fit'; solve.duration *= 1.057;
  solve.moves.forEach((move, i) => { move.cubeTimestamp = 5000 + i * 100; });
  const steps = analyzeCFOP(solve, cube).ends.map((_, i, ends) => cfopTiming(solve, ends, i));
  expect(steps.reduce((sum, step) => sum + step.recognition + step.execution, 0)).toBe(Math.round(solve.duration));
  const skipped = recording('U'), ends = analyzeCFOP(skipped, cube).ends;
  expect(ends.map((_, i) => cfopTiming(skipped, ends, i).time)).toEqual([0, 0, 0, 0, 0, 0]);
});
