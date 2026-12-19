import { loadCube, inverse } from '../../timer/src/Core/puzzle';
import type { Solve } from '../../timer/src/Core/engine';
import { analyzeTPS } from '../../timer/src/Analysis/tps';
import { analyzeCFOP } from '../../timer/src/Analysis/cfop';
import { CrossColor, MethodName, StepName } from '../../smartcubeanalyzer/src/Models/Types';

let cube: Awaited<ReturnType<typeof loadCube>>;
beforeAll(async () => {
  cube = await loadCube();
});
function recording(moves: string[], times: number[], duration = times.at(-1) ?? 0): Solve {
  return {
    version: 1, id: 'tps', session: 'Test', createdAt: '2026-11-26T12:00:00Z', device: 'Test',
    scramble: moves.toReversed().map(inverse).join(' '),
    startFacelets: cube.facelets(cube.solved().applyAlg(moves.toReversed().map(inverse).join(' '))),
    duration, timingBasis: 'host', status: 'complete', reason: '', crossOverride: 3,
    moves: moves.map((move, i) => ({ move, elapsed: times[i], hostTime: times[i], localTimestamp: times[i], cubeTimestamp: null })),
  };
}
const sampleAt = (data: NonNullable<ReturnType<typeof analyzeTPS>>, time: number) => data.samples.findLast(point => point.time === time)!;

test('turning TPS uses an execution-only window, overall TPS counts quarter turns, and penalties do not alter the time axis', () => {
  const solve = recording(['R2', 'U', "U'", 'R2'], [0, 500, 1000, 1500]);
  solve.penalty = 2000;
  const data = analyzeTPS(solve, cube)!;
  expect(data.turns).toBe(6);
  expect(data.duration).toBe(1500);
  for (const [time, turning, overall] of [[0, 2, 4], [500, 2, 4], [1000, 3, 4], [1500, 46 / 13, 4]]) {
    expect(sampleAt(data, time)).toMatchObject({ time, overall });
    expect(sampleAt(data, time).turning).toBeCloseTo(turning);
  }
  expect(data.stages.reduce((sum, stage) => sum + stage.turns, 0)).toBe(6);
  expect(data.stages.filter(stage => stage.end === stage.start).every(stage => stage.tps === null)).toBe(true);
});

test('timestamps follow device fitting rather than receipt times', () => {
  const solve = recording(['R', 'U', "U'", "R'"], [0, 5, 10, 15], 1500);
  solve.timingBasis = 'device-fit';
  solve.moves.forEach((move, i) => { move.cubeTimestamp = 100 + i * 10; });
  const data = analyzeTPS(solve, cube)!;
  expect(sampleAt(data, 500).overall).toBe(3);
  expect(data.samples.at(-1)?.overall).toBeCloseTo(4 / 1.5);
  expect(sampleAt(data, 500).turning).toBeCloseTo(2);
  expect(data.samples.every(point => Number.isFinite(point.turning) && Number.isFinite(point.overall))).toBe(true);
});

test('duplicate timestamps remain finite and invalid or missing recordings are unavailable', () => {
  const solve = recording(['R', 'U', "U'", "R'"], [0, 0, 0, 1000]);
  expect(analyzeTPS(solve, cube)!.samples.at(-1)).toEqual({ time: 1000, turning: 1, overall: 4 });
  expect(analyzeTPS(recording(['R', "R'"], [0, 0], 1000), cube)!.samples.every(point => point.turning === 0)).toBe(true);
  for (const times of [[], [0], [100, 50], [0, NaN], [0, Infinity], [-1, 100]]) {
    const invalid = recording(times.map(() => 'R'), times, 1000);
    if (times.length === 1) invalid.duration = 0;
    expect(analyzeTPS(invalid, cube)).toBeNull();
  }
  expect(analyzeTPS(recording(['R'], [1100], 1000), cube)).toBeNull();
});

test('overall TPS holds the full first-second average before switching to the cumulative solve average', () => {
  const data = analyzeTPS(recording(['R2', 'U', "U'", 'R2', 'F', "F'"], [0, 100, 200, 900, 1100, 2000]), cube)!;
  expect(data.samples.filter(point => point.time <= 1000).every(point => point.overall === 6)).toBe(true);
  expect(sampleAt(data, 1000).overall).toBe(6);
  expect(sampleAt(data, 1100).overall).toBeCloseTo(7 / 1.1);
  expect(sampleAt(data, 2000).overall).toBe(4);
  const short = analyzeTPS(recording(['R2', 'R2'], [0, 200]), cube)!;
  expect(short.samples.every(point => point.overall === 20)).toBe(true);
});

test('pause detection requires both half a second and three times the median positive gap', () => {
  const moves = ['R', 'U', "U'", "R'", 'F', "F'", 'L'];
  const data = analyzeTPS(recording(moves, [0, 100, 200, 300, 800, 900, 1000]), cube)!;
  expect(data.pauseThreshold).toBe(500);
  expect(data.events.filter(event => event.kind === 'pause')).toMatchObject([{ start: 300, end: 800 }]);
  expect(sampleAt(data, 200).turning).toBe(10);
  expect(data.samples.filter(point => point.time > 300 && point.time < 800).every(point => point.turning === 0)).toBe(true);
  expect(sampleAt(data, 300).turning).toBe(0);
  expect(sampleAt(data, 800).turning).toBe(10);
  const slower = analyzeTPS(recording(moves, [0, 300, 600, 900, 1700, 2000, 2300]), cube)!;
  expect(slower.pauseThreshold).toBe(900);
  expect(slower.events.filter(event => event.kind === 'pause')).toEqual([]);
  expect(sampleAt(slower, 900).turning).toBeGreaterThan(0);
});

test('grouped timestamps and half turns contribute to active speed without smoothing across pauses', () => {
  const data = analyzeTPS(recording(['R', 'U2', 'F', "F'", 'U2', "R'"], [0, 100, 100, 200, 1200, 1300]), cube)!;
  expect(sampleAt(data, 0).turning).toBe(20);
  expect(sampleAt(data, 100).turning).toBe(20);
  expect(sampleAt(data, 200).turning).toBe(0);
  expect(sampleAt(data, 1200).turning).toBe(10);
  expect(data.turns).toBe(8);
});

test('turning speed remains zero after the last recorded turn in an unfinished solve', () => {
  const solve = { ...recording(['R', 'U', "U'", "R'"], [0, 100, 200, 300], 1000), status: 'incomplete' as const };
  const data = analyzeTPS(solve, cube)!;
  expect(sampleAt(data, 200).turning).toBe(10);
  expect(data.samples.filter(point => point.time > 300).every(point => point.turning === 0)).toBe(true);
  expect(sampleAt(data, 300).turning).toBe(0);
});

test('brief timestamp clusters do not create huge peaks, but genuinely sustained fast turning is not capped', () => {
  const times = [0, 100, 200, 201, 202, 203, 400, 500, 600];
  const moves = times.map((_, i) => ['R', 'U', "R'", "U'"][i % 4]);
  const clustered = analyzeTPS(recording(moves, times), cube)!;
  expect(Math.max(...clustered.samples.map(point => point.turning))).toBeLessThanOrEqual(16);
  expect(sampleAt(clustered, 0).turning).toBeCloseTo(8 / .6);
  const fast = analyzeTPS(recording(Array.from({ length: 41 }, () => 'R'), Array.from({ length: 41 }, (_, i) => i * 20)), cube)!;
  expect(sampleAt(fast, 400).turning).toBe(50);
});

test('execution traces have vertical pause boundaries rather than interpolating into the quiet interval', () => {
  const data = analyzeTPS(recording(['R', 'U', 'F', "F'", "U'", "R'"], [0, 100, 200, 1200, 1300, 1400]), cube)!;
  expect(data.samples.filter(point => point.time === 200).map(point => point.turning)).toEqual([10, 0]);
  expect(data.samples.filter(point => point.time === 1200).map(point => point.turning)).toEqual([0, 10]);
});

test('marks CFOP boundary pauses differently from mid-step pauses, while preserving incomplete stages', () => {
  const pll = "R U R' U' R' F R2 U' R' U' R U R' F'";
  const moves = `D' B L' U L B' ${pll}`.split(' ');
  let solve = recording(moves, moves.map((_, i) => i * 100));
  const ends = analyzeCFOP(solve, cube).ends;
  const boundary = ends.find((end, i) => end > 0 && end < moves.length - 1 && ends[i + 1] > end + 1)!;
  expect(boundary).toBeGreaterThan(0);
  const mid = boundary + 1;
  solve = { ...solve, duration: solve.duration + 2400, moves: solve.moves.map((turn, i) =>
    ({ ...turn, elapsed: turn.elapsed + (i >= boundary ? 1200 : 0) + (i >= mid ? 1200 : 0) })) };
  const pauses = analyzeTPS(solve, cube)!.events.filter(event => event.kind === 'pause');
  expect(pauses).toHaveLength(2);
  expect(pauses[0].label).toContain('recognition/lookahead');
  expect(pauses[1].label).toContain('lockup/hesitation');
  const unfinished = { ...solve, status: 'incomplete' as const, moves: solve.moves.slice(0, mid + 1), duration: solve.moves[mid].elapsed };
  expect(analyzeTPS(unfinished, cube)!.stages.at(-1)?.to).toBe(mid + 1);
});

test('positions mistake markers using the existing undo detector and samples quiet periods in long pauses', () => {
  const data = analyzeTPS(recording(['R', 'U', "U'", "R'"], [0, 100, 1600, 1700]), cube)!;
  expect(data.events.filter(event => event.kind === 'mistake')).toMatchObject([
    { start: 0, end: 1700, label: 'Sequence undo' },
  ]);
  expect(sampleAt(data, 1100).turning).toBe(0);
});

test('preserves imported non-CFOP stage labels and does not invent CFOP stages', () => {
  const solve = recording(['R', 'U', "U'", "R'"], [0, 100, 700, 800]);
  const step = (name: StepName, time: number) => ({ name, time, recognitionTime: 0, executionTime: time, preAufTime: 0, postAufTime: 0, turns: 2, tps: 2 / time, moves: '' });
  solve.imported = { date: solve.createdAt, time: .8, turns: 4, tps: 5, method: MethodName.Roux, crossColor: CrossColor.Unknown,
    steps: [step(StepName.LEFTBLOCK, .1), step(StepName.RIGHTBLOCK, .7)] } as NonNullable<Solve['imported']>;
  const data = analyzeTPS(solve, cube)!;
  expect(data.stages.map(stage => stage.name)).toEqual(['Left block', 'Right block']);
  expect(data.stages.map(stage => stage.turns)).toEqual([2, 2]);
  expect(data.stages[0].tps).toBe(20);
  expect(data.stages[1].tps).toBeCloseTo(2 / .7);
  expect(data.events.find(event => event.kind === 'pause')?.label).toContain('recognition/lookahead');
  solve.imported.steps = [];
  expect(analyzeTPS(solve, cube)!.events.find(event => event.kind === 'pause')?.label).toBe('Turning pause (stage unavailable)');
});
