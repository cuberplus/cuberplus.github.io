import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { jest } from '@jest/globals';
import { TimerEngine, type Solve } from '../../timer/src/Core/engine';
import { loadCube, SOLVED, type Cube } from '../../timer/src/Core/puzzle';
import { analyzeCFOP, cfopKey } from '../../timer/src/Analysis/cfop';
import { ANALYSIS_VERSION, analysisKey, calculateMissingFluency, persistAnalysis, persistReplayAnalysis, reanalyzeAllSolves, reanalyzeSolve, recordAnalysis, solveAnalysis, validAnalysis } from '../../timer/src/Analysis/analysis';
import { MethodName } from '../../smartcubeanalyzer/src/Models/Types';
import { backupJSON, deleteSolve, readSolves, saveSolves, validateBackup } from '../../timer/src/Data/storage';
import { readLocalAnalysis } from '../../timer/src/Analysis/analyzer-data';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { importSolveCSVs } from '../../timer/src/Data/csvImport';
import { CrossColor, StepName } from '../../smartcubeanalyzer/src/Models/Types';
import { cachedStepTime, decodeAnalysis, encodeAnalysis, visitExportSteps } from '../../timer/src/Data/analysisSnapshot';
import { computeCaseFailureStats, computeSolveEfficiency } from '../../smartcubeanalyzer/src/Analysis/MoveAnalysis';
import { compressSolves, markLuckiness } from '../../smartcubeanalyzer/src/Analysis/filterData';
import { Const } from '../../smartcubeanalyzer/src/Models/Constants';
import { markMistakes } from '../../smartcubeanalyzer/src/Analysis/MistakeAnalysis';
import { FLUENCY_VERSION, fluencyScores } from '../../shared/statistics/fluency';
import { runDataTask } from '../../shared/workers/dataTasks';

test('bounded binary snapshots preserve timing precision, gaps, penalties, DNFs and nullable inspection across chunks', async () => {
  const seed = solveAnalysis(sample(), cube), solves = Array.from({ length: 1100 }, (_, index) => ({
    ...seed, id: String(index), revision: String(index), time: index % 13 === 0 ? Infinity : 12.34451,
    dnf: index % 13 === 0, inspectionTime: index % 7 === 0 ? null : 7.123456,
    date: new Date(Date.UTC(2026, 0, 1, 0, 0, index)), endDate: index % 3 ? new Date(Date.UTC(2026, 0, 1, 0, 1, index)) : undefined,
    steps: seed.steps.map(step => ({ ...step, turnGaps: [0.123456789, 0, 1.25] })),
  }));
  const chunks = await encodeAnalysis(solves);
  expect(chunks).toHaveLength(2);
  const restored = await decodeAnalysis(chunks);
  expect(Object.getOwnPropertyDescriptor(restored[0], 'steps')?.get).toBeDefined();
  const step = restored[0].steps[0];
  expect(Object.getOwnPropertyDescriptor(step, 'turnGaps')?.get).toBeDefined();
  const gaps = step.turnGaps;
  expect(gaps).toEqual(solves[0].steps[0].turnGaps);
  expect(step.turnGaps).toBe(gaps);
  step.turnGaps = undefined;
  expect(step.turnGaps).toBeUndefined();
  step.turnGaps = gaps;
  expect(step.turnGaps).toBe(gaps);
  const replacement = [...restored[0].steps];
  restored[0].steps = replacement;
  expect(restored[0].steps).toBe(replacement);
  expect(Object.getOwnPropertyDescriptor(restored[1].steps[0], 'turnGaps')?.get).toBeDefined();
  expect(restored).toEqual(solves);
});
test('shared step vectors reconstruct scaled and nonmatching recordings without rounding', async () => {
  const seed = solveAnalysis(sample(), cube), solves = Array.from({ length: 2500 }, (_, index) => {
    const ratio = (6123 + index * 13) / 11237;
    return { ...seed, id: String(index), steps: seed.steps.map((step, slot) => ({
      ...step, time: (1.1234567 + slot) * ratio, turns: 13, tps: 13 / ((1.1234567 + slot) * ratio),
      recognitionTime: .12345678 * ratio, executionTime: ratio, preAufTime: .03123 * ratio, postAufTime: .01234 * ratio,
      turnGaps: [.012345, .051, .2319, .312345678, index % 31 ? .11235 : .94123].map(gap => gap * ratio),
    })) };
  });
  solves[3].steps[0].tps = Infinity; solves[4].steps[0].preAufTime = -0; solves[5].steps[0].executionTime = NaN;
  const chunks = await encodeAnalysis(solves);
  const restored = await decodeAnalysis(chunks), readSteps = jest.spyOn(restored[0], 'steps', 'get');
  const exported = restored.map(solve => {
    const rows: (string | number)[][] = [];
    visitExportSteps(solve, (...fields) => rows.push(fields));
    return rows;
  });
  expect(readSteps).not.toHaveBeenCalled(); readSteps.mockRestore();
  expect(exported).toEqual(solves.map(solve => solve.steps.map((step, index) =>
    [step.name, step.moves, step.case, step.time, step.turns, step.tps, step.recognitionTime, step.executionTime, index])));
  expect(restored).toEqual(solves);
});

test('cached phase totals match fresh compression without constructing unneeded steps', async () => {
  const seed = solveAnalysis(sample(), cube), solves = Array.from({ length: 6 }, (_, index) => ({
    ...seed, id: String(index), inspectionTime: index === 0 ? null : index === 1 ? NaN : index === 2 ? Infinity : 1.23456,
    steps: seed.steps.map((step, slot) => ({ ...step, time: slot + .12345678, executionTime: slot + .02345, recognitionTime: .1,
      turns: slot + 2, preAufTime: .001234, postAufTime: .002345, turnGaps: [.123456789] })),
  }));
  const restored = await decodeAnalysis(await encodeAnalysis(solves));
  for (const steps of [Const.MethodSteps[seed.method], [StepName.OLL], [StepName.PLL], [StepName.F2L_1, StepName.F2L_2, StepName.F2L_3, StepName.F2L_4], [StepName.Cross, StepName.F2L_1]]) {
    const compressed = compressSolves(restored, steps);
    const fresh = compressSolves(solves, steps), readSteps = jest.spyOn(compressed[0], 'steps', 'get');
    for (const name of Const.MethodSteps[seed.method])
      expect(cachedStepTime(compressed[0], name)).toBe(fresh[0].steps.find(step => step.name === name)?.time);
    for (const name of [StepName.OLL, StepName.PLL, StepName.F2L])
      expect(computeCaseFailureStats(compressed, name)).toEqual(computeCaseFailureStats(fresh, name));
    expect(compressed.map(solve => computeSolveEfficiency(solve))).toEqual(fresh.map(solve => computeSolveEfficiency(solve)));
    expect(readSteps).not.toHaveBeenCalled(); readSteps.mockRestore();
    expect(Object.getOwnPropertyDescriptor(restored[1], 'steps')?.get).toBeDefined();
    expect(Object.getOwnPropertyDescriptor(compressed[1], 'steps')?.get).toBeDefined();
    expect(compressed).toEqual(fresh);
  }
  markLuckiness(restored);
  expect(restored.map(solve => solve.isFullStep)).toEqual(markLuckiness(solves).map(solve => solve.isFullStep));
});

test('cached pause histories match full scoring across windows, duplicate steps and invalid samples', async () => {
  const seed = solveAnalysis(sample(), cube), solves = Array.from({ length: 180 }, (_, index) => {
    const steps = Const.MethodSteps[seed.method].map((name, slot) => ({
      ...seed.steps[0], name, case: slot === 5 ? '27' : slot === 6 ? 'Ua' : '', moves: 'R U R\' U\'',
      time: 1.7 + index / 191, turns: 8, recognitionTime: index % 11 ? .1 : .8, executionTime: 1.4,
      preAufTime: .01, postAufTime: index % 19 ? .1 : .7, turnGaps: [-0, .01, .03, index % 17 ? .09 : 1.1, NaN, Infinity, -1, 2],
    }));
    if (index % 7 === 0) steps.push({ ...steps[0], recognitionTime: .6, turnGaps: [.3, .9] });
    return { ...seed, id: String(180 - index), date: new Date(Date.UTC(2026, 0, 1, 0, 0, Math.floor(index / 2))),
      time: index % 13 ? 12 + index / 100 : Infinity, dnf: index % 13 === 0, isCorrupt: index % 37 === 0, steps };
  });
  markMistakes(solves, 12);
  const restored = await decodeAnalysis(await encodeAnalysis(solves));
  markMistakes(restored, 12, true);
  const selected = new Set(solves.slice(-25).map(solve => solve.id));
  for (const window of [5, 17, 5]) {
    markMistakes(solves, window, false, selected);
    markMistakes(restored, window, true, selected);
    expect(restored.map(({ mistakes, isMistake, mistakeContext }) => ({ mistakes, isMistake, mistakeContext })))
      .toEqual(solves.map(({ mistakes, isMistake, mistakeContext }) => ({ mistakes, isMistake, mistakeContext })));
    expect(compressSolves(restored, Const.MethodSteps[seed.method])).toEqual(compressSolves(solves, Const.MethodSteps[seed.method]));
  }
});

let cube: Cube;
beforeAll(async () => { cube = await loadCube(); });
beforeEach(() => { globalThis.indexedDB = new IDBFactory(); });
function sample(): Solve {
  const timer = new TimerEngine(cube, () => {}, () => {});
  timer.connect('Cube'); timer.synchronize(SOLVED); timer.prepare('R U2');
  ['R', 'U2', 'U2', "R'"].forEach((move, i) => timer.turn({ move, hostTime: i * 100, localTimestamp: i * 100, cubeTimestamp: null }));
  return timer.result!;
}
test('changing cross color recalculates boundaries, preserves recording and permits returning to automatic', () => {
  const solve = sample(), automatic = solveAnalysis(solve, cube);
  const overridden = reanalyzeSolve(solve, cube, 0);
  expect(analyzeCFOP(overridden, cube).cross).toBe(0);
  expect(overridden.analysis!.key).not.toBe(solve.analysis!.key);
  expect(overridden.moves).toBe(solve.moves);
  expect(overridden.duration).toBe(solve.duration);
  expect(solveAnalysis(reanalyzeSolve(overridden, cube, undefined), cube).steps).toEqual(automatic.steps);
  expect(solve.crossOverride).toBeUndefined();
});
test('persisted analysis and CFOP are reused locally but omitted from backup snapshots', async () => {
  await saveSolves([sample()]);
  const first = await readLocalAnalysis(), [stored] = await readSolves();
  expect(stored.fluency).toBeCloseTo(99.9, 1);
  expect(first[0].fluency).toBeCloseTo(99.9, 1);
  expect(stored.analysis!.data.mistakeContext).toBeDefined();
  const [restored] = validateBackup(backupJSON([stored]), cube);
  expect(restored.analysis).toBeUndefined();
  expect(restored.cfop).toBeUndefined();
  const parse = jest.spyOn(cube, 'parse').mockImplementation(() => { throw new Error('Should use cache'); });
  try {
    expect(solveAnalysis(stored, cube)).toEqual(first[0]);
    expect(analyzeCFOP(stored, cube).ends).toEqual(stored.cfop!.ends);
    expect(await readLocalAnalysis()).toEqual(first);
  } finally { parse.mockRestore(); }
});
test('legacy fixed-pause caches rebuild raw gaps and cached gap arrays are validated', () => {
  const solve = sample(), expected = solveAnalysis(solve, cube);
  expect(expected.steps.some(step => Array.isArray(step.turnGaps))).toBe(true);
  solve.analysis!.version = 5;
  solve.analysis!.data.steps = expected.steps.map(({ turnGaps: _gaps, ...step }) => step);
  solve.analysis!.data.mistakes = [{ kind: 'extraLookCross', estimatedSeconds: 100 }];
  const rebuilt = solveAnalysis(solve, cube);
  expect(rebuilt).toEqual(expected);
  expect(solve.analysis!.version).toBe(ANALYSIS_VERSION);
  expect(validAnalysis(solve)).toBe(true);
  solve.analysis!.data.steps[0].turnGaps = [-1];
  expect(validAnalysis(solve)).toBe(false);
});
test('recent analysis skips historical CFOP, preserves original caches and recordings, and All restores details', async () => {
  const cached = { ...sample(), id: 'cached', createdAt: '2026-01-01T00:00:00.000Z' };
  solveAnalysis(cached, cube);
  const uncached = { ...sample(), id: 'uncached', createdAt: '2026-01-02T00:00:00.000Z' };
  const newest = { ...sample(), id: 'newest', createdAt: '2026-01-03T00:00:00.000Z' };
  solveAnalysis(newest, cube);
  await saveSolves([cached, uncached, newest]);
  const before = await readSolves();
  const parse = jest.spyOn(cube, 'parse').mockImplementation(() => { throw new Error('Historical CFOP must not run'); });
  try {
    const records = await readLocalAnalysis(1);
    expect(records.map(record => record.id)).toEqual(['cached', 'uncached', 'newest']);
    expect(records.map(record => record.time)).toEqual([cached, uncached, newest].map(solve => solve.duration / 1000));
    expect(records[0].steps.every(step => !step.moves)).toBe(true);
    expect(records[0].recording).toBeUndefined();
    expect(records[1].steps).toEqual([]);
    expect(records[2].steps.some(step => !!step.moves)).toBe(true);
    const stored = await readSolves();
    for (const id of ['cached', 'uncached']) expect(stored.find(solve => solve.id === id)).toEqual(before.find(solve => solve.id === id));
  } finally { parse.mockRestore(); }
  const all = await readLocalAnalysis(0);
  expect(all.every(record => record.steps.some(step => !!step.moves))).toBe(true);
  const stored = await readSolves();
  expect(stored.find(solve => solve.id === 'uncached')!.analysis).toBeDefined();
  expect(stored.map(solve => solve.moves)).toEqual(before.map(solve => solve.moves));
});
test('background derived writes do not overwrite newer edits or resurrect deleted solves', async () => {
  const solve = sample(), record = solveAnalysis(solve, cube);
  await saveSolves([{ ...solve, penalty: 2000, penaltyReason: 'manual' }]);
  record.mistakes = [{ kind: 'crossMoves', estimatedSeconds: 1 }];
  await persistAnalysis([solve], [record]);
  expect((await readSolves())[0].penalty).toBe(2000);
  await deleteSolve(solve.id);
  record.mistakes = [];
  await persistAnalysis([solve], [record]);
  expect(await readSolves()).toEqual([]);
});
test('penalty and session changes invalidate analysis; invalid optional backup caches are discarded', () => {
  const solve = sample(); solveAnalysis(solve, cube);
  const changed = { ...solve, session: 'Different', penalty: 2000, penaltyReason: 'manual' };
  expect(solveAnalysis(changed, cube)).toMatchObject({ session: 'Different', time: (solve.duration + 2000) / 1000 });
  expect(changed.analysis!.key).toBe(analysisKey(changed));
  solve.analysis!.data.steps[0].time = -1;
  expect(validateBackup(backupJSON([solve]), cube)[0].analysis).toBeUndefined();
});
test('same-length recording edits invalidate saved and in-memory analysis', () => {
  const solve = sample();
  solveAnalysis(solve, cube);
  const previous = solve.analysis!.key;
  solve.moves[0] = { ...solve.moves[0], move: 'F' };
  solveAnalysis(solve, cube);
  expect(solve.analysis!.key).not.toBe(previous);
  const fresh = { ...solve, analysis: undefined, cfop: undefined };
  expect(analyzeCFOP(solve, cube)).toEqual(analyzeCFOP(fresh, cube));
});
test('imported chart analysis does not re-derive recordings; opened replay boundaries persist and are reused', async () => {
  const solve = sample();
  solveAnalysis(solve, cube);
  solve.imported = { ...solve.analysis!.data, source: 'cubeast' };
  solve.analysis = undefined; solve.cfop = undefined;
  await saveSolves([solve]);
  const parse = jest.spyOn(cube, 'parse').mockImplementation(() => { throw new Error('Unnecessary recording analysis'); });
  try { expect((await readLocalAnalysis())[0].steps).toEqual(solve.imported.steps); }
  finally { parse.mockRestore(); }
  const [stored] = await readSolves();
  expect(stored.cfop).toBeUndefined();
  await persistReplayAnalysis(stored, cube);
  const [cached] = await readSolves();
  expect(cached.cfop!.ends).toEqual(analyzeCFOP(solve, cube).ends);
  const again = jest.spyOn(cube, 'parse').mockImplementation(() => { throw new Error('Should use saved replay'); });
  try { await persistReplayAnalysis(cached, cube); }
  finally { again.mockRestore(); }
});
test('missing Fluency is calculated, stored and backed up without replacing existing scores', async () => {
  const scored = { ...sample(), id: 'scored', fluency: 37.5, fluencyVersion: FLUENCY_VERSION };
  const missing = { ...sample(), id: 'missing' };
  const imported = { ...sample(), id: 'imported' };
  solveAnalysis(imported, cube);
  imported.imported = { ...imported.analysis!.data, source: 'cubeast',
    steps: imported.analysis!.data.steps.filter(step => step.name).map(step => ({ ...step, case: '' })) };
  imported.analysis = undefined;
  const noRecording = { ...imported, id: 'no-recording', moves: [], startFacelets: SOLVED };
  await saveSolves([scored, missing, imported, noRecording]);
  expect(await runDataTask({ type: 'reanalyze', onlyMissingFluency: true })).toMatchObject({ analyzed: 2, skipped: 2, failed: 0 });
  const stored = await readSolves(), byId = new Map(stored.map(solve => [solve.id, solve]));
  expect(byId.get('scored')!.fluency).toBe(37.5);
  expect(byId.get('missing')!.fluency).toBeCloseTo(99.9, 1);
  expect(byId.get('imported')!.fluency).toBeCloseTo(99.9, 1);
  expect(byId.get('no-recording')!.fluency).toBeUndefined();
  expect(byId.get('missing')!.moves).toEqual(missing.moves);
  const restored = validateBackup(backupJSON(stored), cube);
  expect(restored.find(solve => solve.id === 'scored')!.fluency).toBe(37.5);
  expect(restored.find(solve => solve.id === 'missing')!.fluency).toBeCloseTo(99.9, 1);
  expect(await calculateMissingFluency(jest.fn())).toMatchObject({ analyzed: 0, skipped: 4, failed: 0 });
  expect(await readSolves()).toEqual(stored);
});
test('a restored Fluency score needs no analysis cache or recalculation', async () => {
  const restored = validateBackup(backupJSON([{ ...sample(), fluency: 0, fluencyVersion: FLUENCY_VERSION }]), cube);
  await saveSolves(restored);
  const parse = jest.spyOn(cube, 'parse').mockImplementation(() => { throw new Error('Already scored'); });
  try {
    expect(await calculateMissingFluency(jest.fn())).toMatchObject({ analyzed: 0, skipped: 1, failed: 0 });
    const analysis = recordAnalysis(restored[0]);
    expect(fluencyScores([analysis]).get(analysis)).toBe(0);
  } finally { parse.mockRestore(); }
});
test('the Fluency upgrade replaces legacy scores once and preserves current scores and recordings', async () => {
  const legacy = { ...sample(), id: 'legacy', duration: 60000, fluency: 0 };
  const current = { ...sample(), id: 'current', fluency: 42, fluencyVersion: FLUENCY_VERSION };
  const missing = { ...sample(), id: 'missing' };
  await saveSolves([legacy, current, missing]);
  expect(await runDataTask({ type: 'upgrade-fluency' })).toMatchObject({ analyzed: 1, skipped: 2, failed: 0 });
  const stored = await readSolves(), upgraded = stored.find(solve => solve.id === legacy.id)!;
  expect(upgraded.fluencyVersion).toBe(FLUENCY_VERSION);
  expect(upgraded.fluency).toBeCloseTo(79.95, 1);
  expect(upgraded.moves).toEqual(legacy.moves);
  expect(upgraded.duration).toBe(legacy.duration);
  expect(stored.find(solve => solve.id === current.id)!.fluency).toBe(42);
  expect(stored.find(solve => solve.id === missing.id)!.fluency).toBeUndefined();
  const restored = validateBackup(backupJSON([upgraded]), cube)[0];
  expect(restored.fluency).toBe(upgraded.fluency);
  expect(restored.fluencyVersion).toBe(FLUENCY_VERSION);
  const parse = jest.spyOn(cube, 'parse').mockImplementation(() => { throw new Error('Already upgraded'); });
  try {
    expect(await runDataTask({ type: 'upgrade-fluency' })).toMatchObject({ analyzed: 0, skipped: 3, failed: 0 });
    expect(await readSolves()).toEqual(stored);
  } finally { parse.mockRestore(); }
});
test('bulk reanalysis recovers cases, preserves source metadata and reports progress without fabricating inspection', async () => {
  const solve = sample();
  solve.createdAt = '2026-10-01T10:20:30.123Z';
  solveAnalysis(solve, cube);
  const imported = { ...solve.analysis!.data, source: 'acubemy' as const, id: 'original', rawSourceId: 'original', rawSource: 'acubemy', date: solve.createdAt,
    inspectionTime: null, endDate: '2026-10-01T10:20:40.456Z', steps: solve.analysis!.data.steps.filter(step => step.name).map(step => ({ ...step, case: '' })) };
  solve.imported = imported; solve.analysis = undefined; solve.cfop = undefined;
  const noMoves = { ...solve, id: 'missing', moves: [], startFacelets: SOLVED };
  const roux = { ...solve, id: 'roux', imported: { ...imported, method: MethodName.Roux } };
  await saveSolves([solve, noMoves, roux]);
  const progress = jest.fn();
  expect(await reanalyzeAllSolves(progress)).toMatchObject({ processed: 3, total: 3, analyzed: 1, skipped: 2, failed: 0, remainingMs: 0 });
  const stored = await readSolves(), updated = stored.find(record => record.id === solve.id)!;
  expect(updated.imported!.steps.find(step => step.name === 'PLL')!.case).toBe('Solved');
  expect(updated.imported).toMatchObject({ id: 'original', rawSourceId: 'original', source: 'acubemy', date: solve.createdAt,
    endDate: imported.endDate, inspectionTime: null });
  expect(updated.moves).toEqual(solve.moves);
  expect(updated.duration).toBe(solve.duration);
  expect(updated.session).toBe(solve.session);
  expect(validateBackup(backupJSON(stored), cube)).toHaveLength(3);
  expect(progress.mock.calls[0][0]).toMatchObject({ processed: 0, total: 3, remainingMs: null });
  expect(progress.mock.calls.at(-1)![0]).toMatchObject({ processed: 3, remainingMs: 0 });
});
test.each(['native', 'imported'])('%s reanalysis replaces legacy Other F2L keys with the actual renumbered key', async source => {
  const algorithm = "R2 U' L U R2 L'";
  const solve: Solve = {
    ...sample(), crossOverride: 3, status: 'incomplete', dnfReason: 'solve aborted', duration: 600,
    scramble: "B2 R2 B' L2 F R2 F' L2 B U2 D' R2 D B2 U'",
    startFacelets: 'UUUUUUUURFFRRRRLRRFRUFFFFFBDDDDDDRDDLLLLLLFLLBBBBBBBBD',
    moves: algorithm.split(' ').map((move, i) => ({ move, elapsed: i * 100, hostTime: i * 100, localTimestamp: i * 100, cubeTimestamp: null })),
  };
  solveAnalysis(solve, cube);
  const expected = [...solve.cfop!.cases];
  expect(expected.flatMap(label => label.split(' + '))).toContain('OF2L-12');
  const legacy = (label: string) => label.replace(/\bOF2L-12\b/g, 'OF2L-37');
  solve.cfop!.key = cfopKey(solve).replace(/^\d+:/, '3:');
  solve.cfop!.cases = expected.map(legacy);
  solve.analysis!.data.steps = solve.analysis!.data.steps.map(step => ({ ...step, case: legacy(step.case ?? '') }));
  const oldAnalysisKey = JSON.parse(solve.analysis!.key);
  oldAnalysisKey[0] = solve.cfop!.key;
  solve.analysis!.key = JSON.stringify(oldAnalysisKey);
  if (source === 'imported') solve.imported = { ...solve.analysis!.data, source: 'cubeast' };
  expect(analyzeCFOP(solve, cube).cases).toEqual(expected);
  await saveSolves([solve]);
  expect(await reanalyzeAllSolves(jest.fn())).toMatchObject({ analyzed: 1, failed: 0 });
  const [updated] = await readSolves();
  expect(updated.cfop!.cases).toEqual(expected);
  expect(updated.analysis!.data.steps.flatMap(step => (step.case ?? '').split(' + '))).toContain('OF2L-12');
  if (source === 'imported')
    expect(updated.imported!.steps.flatMap(step => (step.case ?? '').split(' + '))).toContain('OF2L-12');
  expect(updated.moves).toEqual(solve.moves);
});
test('reanalysis persistence retains later edits, deleted rows and unrelated metadata', async () => {
  const solve = sample(), updated = reanalyzeSolve(solve, cube, undefined);
  await saveSolves([{ ...solve, reason: 'local note' }]);
  await saveSolves([updated], 'reanalysis');
  expect((await readSolves())[0].reason).toBe('local note');
  await saveSolves([{ ...solve, penalty: 2000 }]);
  await saveSolves([updated], 'reanalysis');
  expect((await readSolves())[0].penalty).toBe(2000);
  await deleteSolve(solve.id);
  await saveSolves([updated], 'reanalysis');
  expect(await readSolves()).toEqual([]);
});
test('bulk reanalysis reports per-solve failures and handles an empty database', async () => {
  expect(await reanalyzeAllSolves(jest.fn())).toMatchObject({ total: 0, processed: 0, analyzed: 0, remainingMs: 0 });
  const solve = { ...sample(), startFacelets: 'invalid' };
  await saveSolves([solve]);
  expect(await reanalyzeAllSolves(jest.fn())).toMatchObject({ total: 1, analyzed: 0, failed: 1 });
  expect((await readSolves())[0]).toEqual(solve);
});
test('imported reanalysis ignores incidental crosses and repairs legacy inverted cross colors', async () => {
  const rows = readFileSync(join(__dirname, '..', 'analyzer', 'fixtures', 'csv', 'acubemy-all-solves.csv'), 'utf8').split(/\r?\n/);
  const row = rows.find(line => line.startsWith('286820,'))!;
  expect(row).toBeDefined();
  await importSolveCSVs([{ name: 'actual.csv', text: async () => `${rows[0]}\n${row}\n` } as File]);
  const [solve] = await readSolves();
  expect(solve.moves).toHaveLength(93);
  expect(analyzeCFOP(solve, cube).cross).toBe(1);
  for (const crossColor of [CrossColor.White, CrossColor.Yellow]) {
    const legacy = { ...solve, imported: { ...solve.imported!, crossColor } };
    const updated = reanalyzeSolve(legacy, cube, undefined);
    expect(updated.imported!.crossColor).toBe(CrossColor.White);
    expect(updated.imported!.steps.find(step => step.name === StepName.OLL)!.case).toBe('10');
    expect(updated.imported!.steps.find(step => step.name === StepName.PLL)!.case).toBe(solve.imported!.steps.find(step => step.name === StepName.PLL)!.case);
    expect(analyzeCFOP(updated, cube).cross).toBe(0);
    expect(validateBackup(backupJSON([updated]), cube)).toHaveLength(1);
    expect(updated.moves).toEqual(solve.moves);
  }
});
