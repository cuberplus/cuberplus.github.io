import 'fake-indexeddb/auto';
import { makeSnapshot, publicSolve, singleSnapshot, validateSnapshot } from '../../src/sharing/snapshot';
import { backupJSON, readSolveSummaries, readSolves, saveSolves, validateBackup } from '../../timer/src/Data/storage';
import { loadCube, type Cube } from '../../timer/src/Core/puzzle';
import type { Solve } from '../../timer/src/Core/engine';
import { makeSolve } from '../analyzer/testUtils';
import { singleText, snapshotText } from '../../src/sharing/text';
import { cfopKey } from '../../timer/src/Analysis/cfop';

let cube: Cube;
beforeAll(async () => { cube = await loadCube(); });
const native = (): Solve => ({
  version: 1, id: 'private-original-id', session: 'Private session', device: 'Private device', reason: 'Private note',
  createdAt: '2026-11-24T12:00:00Z', scramble: 'R', startFacelets: cube.facelets(cube.solved().applyAlg('R')),
  duration: 12345, status: 'complete', timingBasis: 'device-fit',
  moves: [{ move: "R'", elapsed: 0, hostTime: 1234567, serial: 18, localTimestamp: 1234, cubeTimestamp: 5678 }],
});
test('single text includes every native CFOP step, including zero and unreached steps, with the URL last', async () => {
  const solve = native();
  solve.duration = 21000;
  solve.moves = Array.from({ length: 7 }, (_, index) => ({ ...solve.moves[0], elapsed: index * 1000 }));
  solve.cfop = { version: 1, key: cfopKey(solve), cross: 3, ends: [0, 1, 2, 3, 4, 5, 7], cases: [], pairs: [] };
  const text = await singleText(solve, 3);
  expect(text.split('\n')).toEqual([
    'CuberPlus Solve: 21.000', 'Cross: 0.000', 'F2L Slot 1: 0.000', 'F2L Slot 2: 1.000',
    'F2L Slot 3: 1.000', 'F2L Slot 4: 1.000', 'OLL: 1.000', 'PLL: 2.000', 'https://cuberplus.com',
  ]);
  solve.status = 'incomplete';
  solve.cfop = { ...solve.cfop, key: cfopKey(solve), ends: [0] };
  expect(await singleText(solve, 2)).toContain('PLL: --\nhttps://cuberplus.com');
});
test('single text preserves individual imported step names and timings', async () => {
  const solve = native();
  const imported = { ...makeSolve(), date: solve.createdAt, endDate: undefined };
  solve.imported = imported;
  const text = await singleText(solve, 2);
  for (const step of imported.steps) expect(text).toContain(`${step.name}: ${step.time.toFixed(2)}`);
  expect(text.split('\n').at(-1)).toBe('https://cuberplus.com');
});
test('average text uses one solve per line, preserving penalties, trims and DNF before the final URL', () => {
  expect(snapshotText({ kind: 'average', time: 12, rows: [
    { time: 10, trimmed: 'best' }, { time: 12, trimmed: null, penalty: 2 }, { time: 'DNF', trimmed: 'worst' },
  ] }, 2)).toBe('CuberPlus Ao3: 12.00\n(10.00)\n12.00+\n(DNF)\nhttps://cuberplus.com');
});
test('native snapshots retain playable data, omit identity/notes/raw clocks, and never mutate the original', async () => {
  const solve = native(), before = JSON.stringify(solve);
  const snapshot = await singleSnapshot(solve);
  const text = JSON.stringify(snapshot);
  expect(snapshot.rows[0].solve).toEqual({ ...publicSolve(solve, 0), imported: undefined });
  expect(text).not.toMatch(/Private|private-original-id|1234567|1234,|5678|serial/);
  expect(snapshot.rows[0].solve.moves[0]).toEqual({ move: "R'", elapsed: 0, hostTime: 0, localTimestamp: null, cubeTimestamp: null });
  expect(snapshot.rows[0].time).toBe(12.345);
  expect(JSON.stringify(solve)).toBe(before);
  expect((await validateSnapshot(JSON.parse(text))).rows[0].solve.startFacelets).toBe(solve.startFacelets);
});
test('every average preserves displayed times, ordering, DNF and exact trimming, not just ao5/ao12', async () => {
  const rows = Array.from({ length: 7 }, (_, index) => ({
    solve: { ...native(), id: String(index) }, number: index + 10, time: index === 6 ? 'DNF' as const : index + 10,
    turns: 30, tps: 3, trimmed: index === 0 ? 'best' as const : index === 6 ? 'worst' as const : null,
  }));
  const snapshot = await makeSnapshot(rows, 13, 'average');
  expect(snapshot.rows.map(row => [row.number, row.time, row.trimmed])).toEqual(rows.map(row => [row.number, row.time, row.trimmed]));
  expect(snapshot.rows.map(row => row.solve.id)).toEqual(rows.map((_, index) => `shared-${index + 1}`));
  expect(snapshot.time).toBe(13);
});
test('averages from history share unsolved recordings and DNFs without changing the results or backup validation', async () => {
  const solves: Solve[] = Array.from({ length: 5 }, (_, index) => {
    const solve = native();
    return { ...solve, id: `unfinished-share-${index}`,
      ...(index === 1 || index === 4 ? { moves: [{ ...solve.moves[0], move: 'R' }] } : {}),
      ...(index === 4 ? { status: 'incomplete', dnfReason: 'manual' } : {}),
    };
  });
  await saveSolves(solves);
  const before = JSON.stringify(await readSolves());
  const summaries = new Map((await readSolveSummaries()).map(solve => [solve.id, solve]));
  const rows = solves.map((solve, index) => ({
    solve: summaries.get(solve.id)!, number: index + 10, time: index === 4 ? 'DNF' as const : index + 10,
    turns: 30, tps: 3, trimmed: index === 0 ? 'best' as const : index === 4 ? 'worst' as const : null,
  }));
  const snapshot = await makeSnapshot(rows, 12, 'average');
  expect(snapshot.time).toBe(12);
  expect(snapshot.rows.map(({ number, time, trimmed }) => [number, time, trimmed])).toEqual(rows.map(({ number, time, trimmed }) => [number, time, trimmed]));
  expect(snapshot.rows[1].solve).toMatchObject({ status: 'complete', moves: [{ move: 'R' }] });
  expect(snapshot.rows[4].solve).toMatchObject({ status: 'incomplete', dnfReason: 'manual', moves: [{ move: 'R' }] });
  expect(await validateSnapshot(JSON.parse(JSON.stringify(snapshot)))).toEqual(snapshot);
  expect(JSON.stringify(await readSolves())).toBe(before);
  for (const index of [1, 4]) expect(() => validateBackup(backupJSON([solves[index]]), cube)).toThrow('does not end solved');
});
test.each(['complete', 'incomplete'] as const)('shared averages retain %s attempts with no moves when opened again', async status => {
  const solve: Solve = { ...native(), status, moves: [] };
  const time = status === 'complete' ? solve.duration / 1000 : 'DNF';
  const snapshot = await makeSnapshot([{ solve, number: 1, time, turns: 0, tps: null, trimmed: null }], time, 'average');
  const reopened = await validateSnapshot(JSON.parse(JSON.stringify(snapshot)));
  expect(reopened).toEqual(snapshot);
  expect(reopened.rows[0].solve.status).toBe(status);
  expect(reopened.rows[0].time).toBe(time);
});
test('Analyzer snapshots retain imported analysis and reconstruct available replay without source IDs or notes', async () => {
  const solve = Object.assign(makeSolve({ id: 'private-id', rawSource: 'private-file.csv', session: 'Private session',
    scramble: 'R', time: 12, recording: { solution: "R'", timestamps: '12000' } }), { notes: 'Private note' });
  const snapshot = await makeSnapshot([{ solve, number: 1, time: 12, turns: 50, tps: 5, trimmed: null }], 12, 'solve');
  expect(snapshot.rows[0].solve.imported?.steps).toEqual(solve.steps);
  expect(snapshot.rows[0].solve.moves).toHaveLength(1);
  expect(JSON.stringify(snapshot)).not.toMatch(/private-|Private|rawSource|notes|recording/);
});
test('Analyzer averages recover complete recordings with one selected-ID read and preserve displayed partial-step times', async () => {
  const solve = native();
  await saveSolves([solve, { ...native(), id: 'unselected' }]);
  const analyzed = makeSolve({ id: solve.id, source: 'timer', time: 3, recording: undefined, steps: [] });
  const snapshot = await makeSnapshot([{ solve: analyzed, number: 2, time: 3, turns: 20, tps: 4, trimmed: null }], 3, 'average');
  expect(snapshot.rows[0].solve.moves).toHaveLength(1);
  expect(snapshot.rows[0].solve.imported).toBeUndefined();
  expect(snapshot.rows[0].time).toBe(3);
  expect(snapshot.rows).toHaveLength(1);
  expect((await readSolves()).find(item => item.id === solve.id)?.session).toBe('Private session');
});
test('shared readers reject active solves, invalid cube recordings, invalid rows and oversized selections', async () => {
  const value = await singleSnapshot(native());
  await expect(validateSnapshot({ ...value, rows: [] })).rejects.toThrow('valid');
  await expect(validateSnapshot({ ...value, rows: Array(10001).fill(value.rows[0]) })).rejects.toThrow('valid');
  await expect(validateSnapshot({ ...value, rows: [{ ...value.rows[0], number: NaN }] })).rejects.toThrow('row');
  await expect(validateSnapshot({ ...value, rows: [{ ...value.rows[0], solve: { ...value.rows[0].solve, status: 'active' } }] })).rejects.toThrow('row');
  await expect(validateSnapshot({ ...value, rows: [{ ...value.rows[0], solve: { ...value.rows[0].solve,
    moves: [{ ...value.rows[0].solve.moves[0], move: 'Q' }] } }] })).rejects.toThrow('timeline');
  await expect(validateSnapshot({ ...value, rows: [{ ...value.rows[0], solve: { ...value.rows[0].solve, scramble: 'U' } }] })).rejects.toThrow('start');
  await expect(validateSnapshot({ ...value, rows: [{ ...value.rows[0], tps: Infinity }] })).rejects.toThrow('row');
});
