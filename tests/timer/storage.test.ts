import 'fake-indexeddb/auto';
import { IDBFactory, IDBIndex, IDBObjectStore } from 'fake-indexeddb';
import { jest } from '@jest/globals';
import { TimerEngine, setPenalty, type Solve } from '../../timer/src/Core/engine';
import { parseCsv } from '../../smartcubeanalyzer/src/Data/CsvParser';
import { Cube, inverse, loadCube, SOLVED } from '../../timer/src/Core/puzzle';
import { average, averageDetails, backupJSON, cubeastCSV, dailyStreak, newPersonalBests, numberedSolves, personalBestNotifications, readSolveIds, readSolves, recordTime, recoverLocalSolves, saveSolves, sessionStats, turns, updateSession, validateBackup } from '../../timer/src/Data/storage';
import { defaultPbNotifications } from '../../timer/src/Core/pbNotifications';
import { readTimerData, readLocalAnalysis } from '../../timer/src/Analysis/analyzer-data';
import { APP_VERSION } from '@cuberplus/navigation';
import { readSolveSummaries, readSolve, readSelectedSolves, readLatestSolve, readSessionNames, feedbackCache, exportStoredSolves, deleteSolve, saveAnalysisSnapshot, readAnalysisSnapshot, cacheSessionStats, saveFluencyScores } from '../../timer/src/Data/storage';
import { ANALYSIS_VERSION, solveAnalysis } from '../../timer/src/Analysis/analysis';
import { markMistakes } from '../../smartcubeanalyzer/src/Analysis/MistakeAnalysis';
import { runDataTask } from '../../shared/workers/dataTasks';
import { decodeSummaries, encodeSummaries } from '../../timer/src/Data/summarySnapshot';
import { analyzeCFOP, cfopKey, timelineAverages } from '../../timer/src/Analysis/cfop';

let cube: Cube;
beforeAll(async () => { cube = await loadCube(); });

function mockContexts<T>(spy: { mock: { contexts: unknown[] } }, constructor: abstract new (...args: never[]) => T): T[] {
  return spy.mock.contexts.map(context => {
    if (!(context instanceof constructor)) throw new TypeError('Unexpected IndexedDB mock receiver');
    return context;
  });
}

function sample(): Solve {
  const timer = new TimerEngine(cube, () => {}, () => {});
  timer.connect('Test cube'); timer.synchronize(SOLVED); timer.prepare('R U2');
  ['R', 'U2', 'U2', "R'"].forEach((move, i) => timer.turn({ move, hostTime: i * 100, localTimestamp: i * 100, cubeTimestamp: null }));
  return timer.result!;
}
test('summary startup and session queries keep exact timing without reading completed recordings', async () => {
  const previous = indexedDB; globalThis.indexedDB = new IDBFactory();
  try {
    const seed = sample(), other = { ...seed, id: 'other-session', session: 'Other' };
    await saveSolves([seed, other]);
    const reads = jest.spyOn(IDBObjectStore.prototype, 'getAll');
    const summaries = await recoverLocalSolves(cube, undefined, true);
    expect(mockContexts(reads, IDBObjectStore).filter(store => store.name === 'solves')).toHaveLength(0);
    expect(summaries.map(turns)).toEqual([turns(seed), turns(other)]);
    expect(summaries.every(solve => solve.moves.length === 0)).toBe(true);
    expect(await readSolveSummaries('Other')).toEqual([expect.objectContaining({ id: other.id, duration: other.duration })]);
    expect((await readSolve(seed.id))?.moves).toEqual(seed.moves);
  } finally { jest.restoreAllMocks(); globalThis.indexedDB = previous; }
});
test('legacy startup migrates only the requested session while retaining all session names and resumable global migration', async () => {
  const previous = indexedDB; globalThis.indexedDB = new IDBFactory();
  try {
    const seed = { ...sample(), moves: [] };
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('smart-cube-timer', 2);
      request.onupgradeneeded = () => {
        const store = request.result.createObjectStore('solves', { keyPath: 'id' });
        for (let i = 0; i < 2002; i++) store.put({ ...seed, id: `legacy-${String(i).padStart(4, '0')}`, session: i < 2 ? 'Small' : 'Other' });
      };
      request.onsuccess = () => { request.result.close(); resolve(); };
      request.onerror = () => reject(request.error);
    });
    expect((await readSolveSummaries('Small')).map(solve => solve.id)).toEqual(['legacy-0000', 'legacy-0001']);
    const inspect = () => new Promise<{ count: number; complete: boolean }>((resolve, reject) => {
      const request = indexedDB.open('smart-cube-timer');
      request.onsuccess = () => {
        const db = request.result, tx = db.transaction(['summaries', 'metadata']);
        const count = tx.objectStore('summaries').count(), marker = tx.objectStore('metadata').get('summaries');
        tx.oncomplete = () => { resolve({ count: count.result, complete: marker.result.complete }); db.close(); };
        tx.onerror = () => { reject(tx.error); db.close(); };
      };
      request.onerror = () => reject(request.error);
    });
    expect(await inspect()).toEqual({ count: 2, complete: false });
    expect((await readSessionNames()).sort()).toEqual(['Other', 'Small']);
    const reads = jest.spyOn(IDBIndex.prototype, 'getAll');
    expect(await readSolveSummaries('Small')).toHaveLength(2);
    expect(reads).not.toHaveBeenCalled(); reads.mockRestore();
    expect(await readSolveSummaries()).toHaveLength(2002);
    expect(await inspect()).toEqual({ count: 2002, complete: true });
  } finally { jest.restoreAllMocks(); globalThis.indexedDB = previous; }
}, 30000);
test('the session-index upgrade preserves a completed version-five summary migration', async () => {
  const previous = indexedDB; globalThis.indexedDB = new IDBFactory();
  try {
    const seed = sample();
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('smart-cube-timer', 5);
      request.onupgradeneeded = () => {
        const db = request.result;
        db.createObjectStore('solves', { keyPath: 'id' }).put(seed);
        db.createObjectStore('summaries', { keyPath: 'id' }).put({ ...seed, moves: [], summary: { turns: 2, end: Date.parse(seed.createdAt) + seed.duration } });
        db.createObjectStore('metadata', { keyPath: 'id' }).put({ id: 'summaries', complete: true });
      };
      request.onsuccess = () => { request.result.close(); resolve(); };
      request.onerror = () => reject(request.error);
    });
    const reads = jest.spyOn(IDBObjectStore.prototype, 'getAll');
    expect(await readSolveSummaries()).toHaveLength(1);
    expect(mockContexts(reads, IDBObjectStore).filter(store => store.name === 'solves' && store.transaction!.mode !== 'versionchange')).toHaveLength(0);
  } finally { jest.restoreAllMocks(); globalThis.indexedDB = previous; }
});
test('indexed startup retains global latest ordering, session ordering, and complete selected-session history', async () => {
  const previous = indexedDB; globalThis.indexedDB = new IDBFactory();
  try {
    const seed = sample(), date = '2026-01-01T00:00:00.000Z';
    await saveSolves([{ ...seed, id: 'b', session: 'Older', createdAt: date }, { ...seed, id: 'a', session: 'New', createdAt: date },
      { ...seed, id: 'active', session: 'Active only', status: 'active', createdAt: '2026-01-02T00:00:00.000Z' }]);
    expect((await recoverLocalSolves(cube, id => id === 'active', true, 'Older')).map(solve => solve.id)).toEqual(['b']);
    expect((await readLatestSolve())?.id).toBe('a');
    expect(await readSessionNames()).toEqual(['New', 'Older']);
  } finally { globalThis.indexedDB = previous; }
});
test('summary-backed timeline comparisons preserve the original imported and recorded phase colors', async () => {
  const previous = indexedDB; globalThis.indexedDB = new IDBFactory();
  try {
    const seed = sample(), analyzed = solveAnalysis(seed, cube);
    const imported = { ...seed, id: 'timeline-imported', moves: [], imported: { ...analyzed, date: seed.createdAt, endDate: analyzed.endDate?.toISOString(),
      steps: analyzed.steps.map((step, index) => ({ ...step, time: 1.25 + index / 10 })) } };
    await saveSolves([seed, imported]);
    const summaries = await readSolveSummaries(), result = await runDataTask({ type: 'timeline', solves: summaries });
    expect(result).toEqual({ averages: timelineAverages(await readSolves(), cube) });
  } finally { globalThis.indexedDB = previous; }
});
test('Fluency is written once, survives history caches and edits, and round-trips through backups', async () => {
  const previous = indexedDB; globalThis.indexedDB = new IDBFactory();
  try {
    const solve = sample();
    solveAnalysis(solve, cube);
    await saveSolves([solve]);
    await Promise.all([saveFluencyScores([{ id: solve.id, fluency: 37.5 }, { id: solve.id, fluency: 75 }]), saveFluencyScores([{ id: solve.id, fluency: 100 }])]);
    expect((await readSolves())[0].fluency).toBe(37.5);
    const summaries = await readSolveSummaries();
    expect(summaries[0].fluency).toBe(37.5);
    expect((await decodeSummaries(await encodeSummaries(summaries)))[0].fluency).toBe(37.5);
    const backup = await exportStoredSolves('json', cube, [solve]);
    expect(validateBackup(await backup.text(), cube)[0].fluency).toBe(37.5);
    await saveSolves([{ ...solve, reason: 'Edited later' }]);
    const [stored] = await readSolves();
    expect(stored.reason).toBe('Edited later');
    expect(stored.fluency).toBe(37.5);
    expect(validateBackup(backupJSON([stored]), cube)[0].fluency).toBe(37.5);
    await deleteSolve(solve.id);
    expect((await saveFluencyScores([{ id: solve.id, fluency: 100 }])).scores.size).toBe(0);
    expect(await readSolves()).toEqual([]);
  } finally { globalThis.indexedDB = previous; }
});
test.each([[-25.5, 0], [125, 100]])('Fluency %s is bounded on writes and backup restore', async (fluency, expected) => {
  const previous = indexedDB; globalThis.indexedDB = new IDBFactory();
  try {
    const seed = sample();
    await saveSolves([seed]);
    await saveFluencyScores([{ id: seed.id, fluency }]);
    expect((await readSolve(seed.id))?.fluency).toBe(expected);
    await saveSolves([{ ...seed, fluency }]);
    expect((await readSolve(seed.id))?.fluency).toBe(expected);
    expect(JSON.parse(backupJSON([{ ...seed, fluency }])).solves[0].fluency).toBe(expected);
    const legacy = JSON.parse(backupJSON([seed]));
    legacy.solves[0].fluency = fluency;
    expect(validateBackup(JSON.stringify(legacy), cube)[0].fluency).toBe(expected);
  } finally { globalThis.indexedDB = previous; }
});
test('legacy saved Fluency is bounded in recordings, summaries and analysis without recomputing', async () => {
  const previous = indexedDB; globalThis.indexedDB = new IDBFactory();
  try {
    const seed = sample(), analyzed = solveAnalysis(seed, cube);
    const records = [-25.5, 125, 37.5].map((fluency, index) => {
      const imported = { ...analyzed, date: seed.createdAt, fluency };
      return { ...seed, id: `legacy-fluency-${index}`, moves: [], fluency, imported, analysis: { version: ANALYSIS_VERSION, key: 'legacy', data: imported } };
    });
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('smart-cube-timer', 6);
      request.onupgradeneeded = () => {
        const db = request.result;
        const solves = db.createObjectStore('solves', { keyPath: 'id' }), summaries = db.createObjectStore('summaries', { keyPath: 'id' });
        const analysis = db.createObjectStore('analysis', { keyPath: 'id' }), metadata = db.createObjectStore('metadata', { keyPath: 'id' });
        for (const record of records) {
          solves.put(record); summaries.put({ ...record, summary: { turns: 0, end: Date.parse(record.createdAt) } });
          analysis.put({ id: record.id, analysis: record.analysis, imported: record.imported });
        }
        metadata.put({ id: 'summaries', complete: true });
      };
      request.onsuccess = () => { request.result.close(); resolve(); };
      request.onerror = () => reject(request.error);
    });
    const stored = await readSolves(), summaries = await readSolveSummaries();
    expect(stored.map(solve => solve.fluency)).toEqual([0, 100, 37.5]);
    expect(stored.map(solve => solve.imported?.fluency)).toEqual([0, 100, 37.5]);
    expect(stored.map(solve => solve.analysis?.data.fluency)).toEqual([0, 100, 37.5]);
    expect(summaries.map(solve => solve.fluency)).toEqual([0, 100, 37.5]);
    expect(stored.every(solve => solve.moves.length === 0)).toBe(true);
    expect((await readSolves()).map(solve => solve.fluency)).toEqual([0, 100, 37.5]);
  } finally { globalThis.indexedDB = previous; }
});
test.each([NaN, Infinity])('non-finite Fluency %s is rejected in backups', fluency => {
  expect(() => validateBackup(backupJSON([{ ...sample(), fluency }]), cube)).toThrow('Invalid solve record');
});
test('compact history snapshots retain exact scalar values and avoid repeated indexed reads until an edit', async () => {
  const previous = indexedDB; globalThis.indexedDB = new IDBFactory();
  try {
    const seed = sample(); await saveSolves([seed, { ...seed, id: 'other', session: 'Other' }]);
    const summaries = await readSolveSummaries();
    const special = { ...summaries[0], createdAt: '2026-01-01 12:00 UTC', duration: NaN, inspection: -0, penalty: Infinity,
      summary: { ...summaries[0].summary!, turns: -0, end: NaN } };
    const decoded = await decodeSummaries(await encodeSummaries([special, ...summaries]));
    expect(decoded).toEqual([special, ...summaries]);
    expect(Object.is(decoded[0].inspection, -0)).toBe(true);
    expect(Object.is(decoded[0].summary!.turns, -0)).toBe(true);
    const reads = jest.spyOn(IDBIndex.prototype, 'getAll');
    expect(await readSolveSummaries()).toEqual(summaries);
    expect((await readSolveSummaries('Other')).map(solve => solve.id)).toEqual(['other']);
    expect(reads.mock.calls).toHaveLength(0);
    const scoped = await new Promise<Blob>((resolve, reject) => {
      const request = indexedDB.open('smart-cube-timer');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result, tx = db.transaction('metadata'), entry = tx.objectStore('metadata').get(`summary:${ANALYSIS_VERSION}:1:"Other"`);
        tx.oncomplete = () => { resolve(entry.result.blob); db.close(); };
        tx.onerror = () => { reject(tx.error); db.close(); };
      };
    });
    expect((await decodeSummaries(scoped)).map(solve => solve.id)).toEqual(['other']);
    await saveSolves([{ ...seed, penalty: 2000 }]);
    expect((await readSolveSummaries()).find(solve => solve.id === seed.id)?.penalty).toBe(2000);
    expect(reads.mock.calls.length).toBeGreaterThan(0);
  } finally { jest.restoreAllMocks(); globalThis.indexedDB = previous; }
});
test('replay snapshots are invalidated by history edits and cannot cross different supplied scopes', async () => {
  const previous = indexedDB; globalThis.indexedDB = new IDBFactory();
  try {
    const seed = sample(); await saveSolves([seed]);
    const analysis = markMistakes([solveAnalysis(seed, cube)], 100)[0], snapshot = await feedbackCache(seed);
    await feedbackCache(seed, { revision: snapshot.revision, analysis });
    expect((await feedbackCache(seed)).analysis).toEqual(analysis);
    expect((await feedbackCache(seed, undefined, [seed.id])).analysis).toBeUndefined();
    expect((await feedbackCache({ ...seed, penalty: 2000 })).analysis).toBeUndefined();
    await saveSolves([{ ...seed, id: 'new-member' }]);
    expect((await feedbackCache(seed)).analysis).toBeUndefined();
  } finally { globalThis.indexedDB = previous; }
});
test('full-session replay reuses verified compact analysis without loading nested history and rejects stale snapshots', async () => {
  const previous = indexedDB; globalThis.indexedDB = new IDBFactory();
  try {
    const seed = sample(), recordings = Array.from({ length: 4 }, (_, i) => ({
      ...seed, id: `replay-snapshot-${i}`, session: i === 3 ? 'Other' : seed.session,
      createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(), duration: 1000 + i * 500,
    }));
    const analyses = recordings.map(solve => solveAnalysis(solve, cube));
    await saveSolves(recordings);
    const target = recordings[2], state = await feedbackCache(target);
    await saveAnalysisSnapshot(JSON.stringify([0, []]), state.revision, analyses);
    const expected = markMistakes(structuredClone(analyses.slice(0, 3)), 100, false, new Set([target.id]))[2];
    const reads = jest.spyOn(IDBObjectStore.prototype, 'getAll');
    const indexedReads = jest.spyOn(IDBIndex.prototype, 'getAll');
    const result = await runDataTask({ type: 'local-mistakes', solve: target });
    if (!('analysis' in result) || !result.analysis) throw new Error('Expected replay analysis');
    expect(result.analysis.mistakes).toEqual(expected.mistakes);
    expect(result.analysis.mistakeContext).toEqual(expected.mistakeContext);
    expect(result.analysis.steps).toEqual(expected.steps);
    expect((await feedbackCache(target)).analysis).toEqual(result.analysis);
    expect(await runDataTask({ type: 'local-mistakes', solve: target })).toEqual(result);
    expect(mockContexts(reads, IDBObjectStore).filter(store => store.name === 'analysis' || store.name === 'summaries')).toHaveLength(0);
    expect(indexedReads.mock.calls).toHaveLength(0);
    const changed = { ...target, penalty: 2000 }; await saveSolves([changed]);
    const edited = await runDataTask({ type: 'local-mistakes', solve: changed });
    if (!('analysis' in edited) || !edited.analysis) throw new Error('Expected updated replay analysis');
    expect(edited.analysis.time).toBe((changed.duration + changed.penalty) / 1000);
    expect(indexedReads.mock.calls.length).toBeGreaterThan(0);
  } finally { jest.restoreAllMocks(); globalThis.indexedDB = previous; }
});
test('resident saved-data reload retains the dataset only while the stored revision and requested scope match', async () => {
  const previous = indexedDB; globalThis.indexedDB = new IDBFactory();
  try {
    const seed = sample(); await saveSolves([seed]);
    const first = await readLocalAnalysis(0, [], true);
    expect(await readLocalAnalysis(0, [], true)).toBe(first);
    const scoped = await readLocalAnalysis(0, [seed.session], true);
    expect(scoped).not.toBe(first);
    await saveSolves([{ ...seed, id: 'added-recording' }]);
    const changed = await readLocalAnalysis(0, [seed.session], true);
    expect(changed).not.toBe(scoped);
    expect(changed).toHaveLength(2);
  } finally { globalThis.indexedDB = previous; }
});
test('worker Timer statistics preserve exact values and the best-average window', async () => {
  const seed = sample();
  const history = Array.from({ length: 12 }, (_, i): Solve => ({
    ...seed, id: `stat-${i}`, duration: 5100 + i % 3 * 130.25,
    penalty: i === 4 ? 2000 : undefined, status: i === 6 ? 'incomplete' : 'complete',
  }));
  const expected = sessionStats(history), details = averageDetails(history, 5, true);
  const worker = await runDataTask({ type: 'session-stats',
    values: Float64Array.from(history, solve => solve.status === 'complete' ? solve.duration + (solve.penalty ?? 0) : Infinity) });
  if (!('sessionStats' in worker)) throw new Error('Expected worker statistics');
  expect(worker.sessionStats.statistics).toEqual(expected);
  const detached = history.slice();
  cacheSessionStats(detached, worker.sessionStats);
  expect(averageDetails(detached, 5, true)).toEqual(details);
});
test('a corrupt derived snapshot falls back to stored recordings instead of preventing Analyzer loading', async () => {
  const previous = indexedDB; globalThis.indexedDB = new IDBFactory();
  try {
    const seed = sample(); await saveSolves([seed]);
    const state = await feedbackCache(seed), key = JSON.stringify([0, []]);
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('smart-cube-timer');
      request.onsuccess = () => {
        const db = request.result, tx = db.transaction('metadata', 'readwrite');
        tx.objectStore('metadata').put({ id: `analysis:6:7:${key}`, revision: state.revision, chunks: [new Blob(['not a gzip snapshot'])] });
        tx.oncomplete = () => { db.close(); resolve(); }; tx.onerror = () => { db.close(); reject(tx.error); };
      };
    });
    expect((await readAnalysisSnapshot(key)).solves).toBeUndefined();
    expect(await readLocalAnalysis()).toHaveLength(1);
  } finally { globalThis.indexedDB = previous; }
});
test('derived caching never rewrites recordings or resurrects changed or deleted solves', async () => {
  const previous = indexedDB; globalThis.indexedDB = new IDBFactory();
  try {
    const seed = sample(); await saveSolves([seed]);
    const analyzed = { ...seed, revision: seed.revision }; solveAnalysis(analyzed, cube);
    const writes = jest.spyOn(IDBObjectStore.prototype, 'put');
    const revision = (await feedbackCache(seed)).revision;
    await saveSolves([analyzed], true);
    expect(mockContexts(writes, IDBObjectStore).every((store, i) => store.name === 'analysis' || store.name === 'summaries' || store.name === 'metadata' && writes.mock.calls[i][0].id === 'summary-revision')).toBe(true);
    expect((await feedbackCache(seed)).revision).toBe(revision);
    expect((await readSolve(seed.id))?.analysis).toEqual(analyzed.analysis);
    const changed = { ...seed, penalty: 2000, penaltyReason: 'manual' }; await saveSolves([changed]);
    await saveSolves([analyzed], true);
    expect((await readSolve(seed.id))?.penalty).toBe(2000);
    expect((await readSolve(seed.id))?.analysis).toBeUndefined();
    await deleteSolve(seed.id); await saveSolves([analyzed], true);
    expect(await readSolveSummaries()).toEqual([]);
    expect(await readSolve(seed.id)).toBeUndefined();
  } finally { jest.restoreAllMocks(); globalThis.indexedDB = previous; }
});
test('worker-batched exports preserve exact CSV and JSON across batches and live overlays', async () => {
  const previous = indexedDB; globalThis.indexedDB = new IDBFactory();
  try {
    const seed: Solve = { ...sample(), moves: [] };
    const incomplete = { ...seed, status: 'incomplete' as const };
    const completeFrame = { version: 1 as const, key: cfopKey(seed), ...analyzeCFOP(seed, cube) };
    const incompleteFrame = { version: 1 as const, key: cfopKey(incomplete), ...analyzeCFOP(incomplete, cube) };
    const solves = Array.from({ length: 2001 }, (_, i) => ({
      ...seed, id: `export-${i}`, createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(),
      cfop: i % 11 === 0 ? incompleteFrame : completeFrame,
      ...(i % 11 === 0 ? { status: 'incomplete' as const, dnfReason: 'manual' as const } : {}),
      ...(i % 13 === 0 ? { penalty: 2000, penaltyReason: 'manual' } : {}),
    }));
    await saveSolves(solves);
    const live = { ...seed, id: 'live', status: 'active' as const, createdAt: '2026-01-02T00:00:00.000Z' };
    const edit = { ...solves[150], penalty: 2000, penaltyReason: 'manual' };
    const expected = [live, ...solves.map(solve => solve.id === edit.id ? edit : solve)].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    expect(await (await exportStoredSolves('csv', cube, [live, edit])).text() === cubeastCSV(expected, cube)).toBe(true);
    const settings = { theme: 'dark' };
    expect(await (await exportStoredSolves('json', cube, [live, edit], settings)).text() === backupJSON(expected, settings)).toBe(true);
    const tied = solves.map(solve => ({ ...solve, createdAt: '2026-01-01T00:00:00.000Z' }));
    globalThis.indexedDB = new IDBFactory();
    await saveSolves(tied);
    tied.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    expect(await (await exportStoredSolves('csv', cube)).text() === cubeastCSV(tied, cube)).toBe(true);
    expect(await (await exportStoredSolves('json', cube)).text() === backupJSON(tied)).toBe(true);
  } finally { globalThis.indexedDB = previous; }
}, 30000);
test('cached CSV matches raw exports for original source IDs, penalties, DNFs, native recordings and cached frames', async () => {
  const previous = indexedDB; globalThis.indexedDB = new IDBFactory();
  try {
    const seed = sample(), analyzed = solveAnalysis(seed, cube), imported = { ...analyzed, date: seed.createdAt, endDate: analyzed.endDate?.toISOString() };
    const recordings = Array.from({ length: 5 }, (_, i): Solve => ({
      ...seed, id: `cached-csv-${i}`, imported, moves: i === 4 ? seed.moves : [], duration: 1000 + i,
      createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(),
      ...(i === 2 ? { penalty: 2000, penaltyReason: 'manual' } : {}),
      ...(i === 3 ? { status: 'incomplete', dnfReason: 'manual' } : {}),
    }));
    recordings[0].cfop = { version: 1, key: cfopKey(recordings[0]), cross: 2, ends: [], cases: [], pairs: [null, null, null, null] };
    recordings[1].cfop = { version: 1, key: cfopKey(recordings[1]), cross: 0, ends: [], cases: [], pairs: [null, null, null, null] };
    await saveSolves(recordings);
    const data = await readLocalAnalysis(0, [], true), state = await feedbackCache(seed);
    await saveAnalysisSnapshot(JSON.stringify([0, []]), state.revision, data);
    const edit = { ...recordings[2], penalty: 4000 }, expected = recordings.map(solve => solve.id === edit.id ? edit : solve).reverse();
    const reads = jest.spyOn(IDBIndex.prototype, 'getAll');
    expect(await (await exportStoredSolves('csv', cube, [{ ...edit, penalty: 2000 }, edit])).text()).toBe(cubeastCSV(expected, cube));
    expect(mockContexts(reads, IDBIndex).filter(index => index.objectStore.name === 'solves')).toHaveLength(0);
    const rows = cubeastCSV(recordings.slice(0, 2), cube).trim().split('\r\n').map(row => row.split(','));
    const rotation = rows[0].indexOf('solution_rotation');
    expect(rows.slice(1).map(row => row[rotation])).toEqual(['BU', 'DB']);
  } finally { jest.restoreAllMocks(); globalThis.indexedDB = previous; }
});
test('best-average details reuse session calculations without ignoring mutations to the same history array', () => {
  const seed = sample(), solves = Array.from({ length: 15 }, (_, i) => ({ ...seed, id: `average-cache-${i}`, duration: 10000 - i * 100 }));
  const first = averageDetails(solves, 5, true);
  sessionStats(solves);
  expect(averageDetails(solves, 5, true)).toEqual(first);
  solves[14].duration = 100000;
  const changed = averageDetails(solves, 5, true);
  expect(changed).toEqual(averageDetails(solves.slice(), 5, true));
  expect(changed?.time).not.toBe(first?.time);
});
test('cached chronological dates are invalidated when an existing solve is moved to another date', () => {
  const seed = sample(), solves = [{ ...seed, id: 'first', createdAt: '2026-01-02T00:00:00.000Z' },
    { ...seed, id: 'second', createdAt: '2026-01-01T00:00:00.000Z' }];
  expect(numberedSolves(solves).map(row => row.solve.id)).toEqual(['second', 'first']);
  solves[0].createdAt = '2025-12-31T00:00:00.000Z';
  expect(numberedSolves(solves).map(row => row.solve.id)).toEqual(['first', 'second']);
});
test('CSV recording reads can reuse valid derived geometry without replacing the original cached frame', async () => {
  const previous = indexedDB; globalThis.indexedDB = new IDBFactory();
  try {
    const raw = sample(); await saveSolves([raw]);
    const analyzed = { ...raw }; solveAnalysis(analyzed, cube); await saveSolves([analyzed], true);
    expect((await readSelectedSolves([raw.id])).get(raw.id)?.cfop).toBeUndefined();
    const restored = (await readSelectedSolves([raw.id], true)).get(raw.id)!;
    expect(restored.cfop).toEqual(analyzed.cfop);
    expect(cubeastCSV([restored], cube)).toBe(cubeastCSV([raw], cube));
    const original = { ...restored, cfop: { ...restored.cfop!, cross: 2 } }; await saveSolves([original]);
    await saveSolves([{ ...original, cfop: { ...original.cfop, cross: 0 } }], true);
    expect((await readSelectedSolves([raw.id], true)).get(raw.id)?.cfop?.cross).toBe(2);
  } finally { globalThis.indexedDB = previous; }
});
test('a synchronous write failure rolls back the entire batch', async () => {
  const previous = indexedDB;
  globalThis.indexedDB = new IDBFactory();
  try {
    const seed = sample();
    const invalid = { ...seed, id: 'invalid', uncloneable: () => {} };
    await expect(saveSolves([seed, invalid])).rejects.toThrow();
    expect(await readSolves()).toEqual([]);
    await saveSolves([seed]);
    expect(await readSolveIds()).toEqual([seed.id]);
  } finally { globalThis.indexedDB = previous; }
});
test('reading IDs waits for the read transaction to commit', async () => {
  const previous = indexedDB, getAllKeys = IDBObjectStore.prototype.getAllKeys;
  globalThis.indexedDB = new IDBFactory();
  try {
    await saveSolves([sample()]);
    jest.spyOn(IDBObjectStore.prototype, 'getAllKeys').mockImplementationOnce(function(this: IDBObjectStore) {
      const request = getAllKeys.call(this);
      request.addEventListener('success', () => this.transaction.abort());
      return request;
    });
    await expect(readSolveIds()).rejects.toThrow('Cannot read local solve IDs.');
  } finally { jest.restoreAllMocks(); globalThis.indexedDB = previous; }
});
test('session rename and deletion persist every matching solve without changing other sessions or solve data', async () => {
  const previous = indexedDB;
  globalThis.indexedDB = new IDBFactory();
  try {
    const seed = sample();
    const selected = Array.from({ length: 125 }, (_, i) => ({ ...seed, id: `practice-${i}`, session: 'Practice' }));
    const other = { ...seed, id: 'other', session: 'Other' };
    await saveSolves([...selected, other]);
    const ids = selected.map(solve => solve.id);
    await updateSession(ids, 'Evening');
    const renamed = await readSolves();
    expect(renamed.find(solve => solve.id === other.id)).toEqual(other);
    selected.forEach(solve => expect(renamed.find(item => item.id === solve.id)).toEqual({ ...solve, session: 'Evening' }));
    await updateSession([], null);
    await updateSession(ids, null);
    expect(await readSolves()).toEqual([other]);
  } finally { globalThis.indexedDB = previous; }
});

test('deleting three solves issues only three keyed deletes and never reads or scans recordings', async () => {
  const previous = indexedDB;
  globalThis.indexedDB = new IDBFactory();
  try {
    const seed = sample();
    await saveSolves(Array.from({ length: 1000 }, (_, i) => ({ ...seed, id: String(i) })));
    const scans = jest.spyOn(IDBObjectStore.prototype, 'openCursor');
    const bulkReads = jest.spyOn(IDBObjectStore.prototype, 'getAll');
    const reads = jest.spyOn(IDBObjectStore.prototype, 'get');
    const deletes = jest.spyOn(IDBObjectStore.prototype, 'delete');
    await updateSession(['1', '2', '3'], null);
    expect(mockContexts(deletes, IDBObjectStore).map((store, i) => [store.name, ...deletes.mock.calls[i]])).toEqual(['1', '2', '3'].flatMap(id =>
      ['solves', 'summaries', 'analysis'].map(name => [name, id])));
    expect(scans).not.toHaveBeenCalled();
    expect(bulkReads).not.toHaveBeenCalled();
    expect(reads).not.toHaveBeenCalled();
    expect(await readSolves()).toHaveLength(997);
  } finally { jest.restoreAllMocks(); globalThis.indexedDB = previous; }
});

test('history numbering preserves chronological order, time-zone offsets, and stable ties without active solves', () => {
  const seed = sample(), history = [
    { ...seed, id: 'later', createdAt: '2026-01-01T01:00:00Z' },
    { ...seed, id: 'b', createdAt: '2026-01-01T01:00:00+01:00' },
    { ...seed, id: 'active', status: 'active' as const },
    { ...seed, id: 'a', createdAt: '2026-01-01T00:00:00Z' },
  ];
  expect(numberedSolves(history).map(({ solve, number }) => [solve.id, number])).toEqual([['a', 1], ['b', 2], ['later', 3]]);
  expect(history.map(solve => solve.id)).toEqual(['later', 'b', 'active', 'a']);
});
test.each([false, true])('local startup only replays interrupted attempts, active=%s', async active => {
  const previous = indexedDB;
  globalThis.indexedDB = new IDBFactory();
  try {
    expect(await recoverLocalSolves(cube)).toEqual([]);
    const seed = sample(), completed = Array.from({ length: 251 }, (_, i) => ({ ...seed, id: `saved-${i}` }));
    const interrupted: Solve = { ...seed, id: 'interrupted', status: 'active' };
    await saveSolves([...completed, ...(active ? [interrupted] : [])]);
    let parsed = 0;
    const trackedCube = Object.assign(Object.create(cube), {
      parse: (facelets: string) => { parsed++; return cube.parse(facelets); },
    }) as Cube;
    const recovered = await recoverLocalSolves(trackedCube);
    expect(parsed).toBe(active ? 1 : 0);
    expect(recovered.filter(solve => solve.id.startsWith('saved-'))).toEqual(completed.sort((a, b) => a.id.localeCompare(b.id)));
    expect(await readSolves()).toEqual(recovered);
    if (active) expect(recovered.find(solve => solve.id === 'interrupted')).toEqual({
      ...interrupted, status: 'incomplete', reason: 'Interrupted attempt recovered from backup.', dnfReason: 'solve interrupted',
    });
    expect(() => validateBackup(backupJSON([{ ...seed, startFacelets: 'invalid' }]), cube)).toThrow();
  } finally { globalThis.indexedDB = previous; }
});
test('startup recovery leaves a solve begun during history loading active and persisted', async () => {
  const previous = indexedDB;
  globalThis.indexedDB = new IDBFactory();
  try {
    const active: Solve = { ...sample(), status: 'active' };
    await saveSolves([active]);
    expect(await recoverLocalSolves(cube, id => id === active.id)).toEqual([active]);
    expect(await readSolves()).toEqual([active]);
  } finally { globalThis.indexedDB = previous; }
});
test('new solve versions and finish dates roundtrip through backup and CSV without inventing legacy versions', () => {
  const solve = { ...sample(), createdAt: new Date(2026, 10, 4, 23, 59, 59, 950).toISOString() };
  expect(solve.appVersion).toBe(APP_VERSION);
  const [restored] = validateBackup(backupJSON([solve]), cube);
  expect(restored.appVersion).toBe(APP_VERSION);
  const csv = cubeastCSV([restored], cube), [header, row] = csv.trim().split('\r\n').map(line => line.split(','));
  expect(row[header.indexOf('cuberplus_version')]).toBe(APP_VERSION);
  expect(new Date(row[header.indexOf('solve_end_date')]).getDate()).toBe(5);
  expect(parseCsv(csv, ',')[0].endDate?.getDate()).toBe(5);
  delete solve.appVersion;
  expect(validateBackup(backupJSON([solve]), cube)[0].appVersion).toBeUndefined();
  const legacy = cubeastCSV([solve], cube).trim().split('\n')[1].split(',');
  expect(legacy[header.indexOf('cuberplus_version')]).toBe('');
});

test('Analyzer reads a fresh, read-only snapshot using the existing analysis and excluding active solves', async () => {
  const previous = indexedDB;
  globalThis.indexedDB = new IDBFactory();
  try {
    const seed = sample();
    await saveSolves([
      { ...seed, id: 'finished', duration: 12000, penalty: 2000, session: 'Practice, "Summer"\nEvening' },
      { ...seed, id: 'dnf', status: 'incomplete', reason: 'Stopped, "early"' },
      { ...seed, id: 'active', status: 'active' },
    ]);
    const before = await readSolves(), csv = await readTimerData();
    expect(csv).toBe(cubeastCSV(before, cube));
    expect(csv).toContain('finished,');
    expect(csv).toContain('dnf,');
    expect(csv).not.toContain('active,');
    expect(csv).toContain('"Practice, ""Summer""\nEvening"');
    expect(await readSolves()).toEqual(before);
    await saveSolves([{ ...seed, id: 'new-attempt' }]);
    expect(await readTimerData()).toContain('new-attempt,');
  } finally { globalThis.indexedDB = previous; }
});

test('Analyzer reports no saved attempts for a new database or an active-only history', async () => {
  const previous = indexedDB;
  globalThis.indexedDB = new IDBFactory();
  try {
    expect(await readTimerData()).toBe('');
    await saveSolves([{ ...sample(), status: 'active' }]);
    expect(await readTimerData()).toBe('');
  } finally { globalThis.indexedDB = previous; }
});

test('daily streaks combine sessions and DNFs, deduplicate days, and retain the historical best after gaps', () => {
  const seed = sample(), date = new Date(2026, 10, 2, 12);
  const solves = Array.from({ length: 7 }, (_, i): Solve => ({
    ...seed, id: `streak-${i}`, createdAt: new Date(2026, 9, 1 + i, 12).toISOString(),
    session: i % 2 ? 'Other' : 'Default', status: i % 2 ? 'incomplete' : 'complete',
  }));
  expect(dailyStreak([], date)).toEqual({ current: 0, best: 0, hasToday: false });
  expect(dailyStreak(solves, date)).toEqual({ current: 0, best: 7, hasToday: false });
  solves.push({ ...seed, id: 'today', createdAt: date.toISOString() });
  solves.push({ ...solves.at(-1)!, id: 'duplicate-day', status: 'incomplete' });
  solves.push({ ...seed, id: 'active', createdAt: new Date(2026, 10, 1, 12).toISOString(), status: 'active' });
  solves.push({ ...seed, id: 'future', createdAt: new Date(2026, 10, 3, 12).toISOString() });
  expect(dailyStreak(solves.reverse(), date)).toEqual({ current: 1, best: 7, hasToday: true });
  expect(dailyStreak(validateBackup(backupJSON(solves), cube), date).best).toBe(7);
});

test.each([
  [2026, 2, 7], [2026, 9, 31], [2026, 11, 31], [2028, 1, 28],
])('consecutive local days survive DST, month and year boundaries starting %s-%s-%s', (year, month, day) => {
  const seed = sample(), solves = Array.from({ length: 3 }, (_, i) => ({
    ...seed, id: `day-${i}`, createdAt: new Date(year, month, day + i, 12).toISOString(),
  }));
  expect(dailyStreak(solves, new Date(year, month, day + 2, 18))).toEqual({ current: 3, best: 3, hasToday: true });
  expect(dailyStreak(solves, new Date(year, month, day + 3, 18))).toEqual({ current: 3, best: 3, hasToday: false });
  expect(dailyStreak(solves, new Date(year, month, day + 4, 18))).toEqual({ current: 0, best: 3, hasToday: false });
});

test('daily streaks use the local last-turn date, not fitted duration, penalties or UTC dates', () => {
  const seed = sample(), start = new Date(2026, 10, 1, 23, 59, 59, 900);
  const solve = { ...seed, createdAt: start.toISOString(), duration: 50, penalty: 2000 as const, timingBasis: 'device-fit' as const };
  expect(dailyStreak([solve], new Date(2026, 10, 1, 23, 59, 59, 950))).toEqual({ current: 0, best: 0, hasToday: false });
  expect(dailyStreak([solve], new Date(2026, 10, 2, 0, 0, 1))).toEqual({ current: 1, best: 1, hasToday: true });
  const evening = { ...seed, createdAt: new Date(2026, 10, 2, 23, 30).toISOString() };
  expect(dailyStreak([evening], new Date(2026, 10, 2, 23, 45))).toEqual({ current: 1, best: 1, hasToday: true });
});

test('migrates existing local history to remove gyro samples without changing solves', async () => {
  const previous = indexedDB, solve = sample();
  globalThis.indexedDB = new IDBFactory();
  try {
    const legacy = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('smart-cube-timer', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('solves', { keyPath: 'id' });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = legacy.transaction('solves', 'readwrite');
        tx.objectStore('solves').put({ ...solve, orientations: [{ elapsed: 10, quaternion: { x: 0, y: 0, z: 0, w: 1 } }] });
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
      });
    } finally { legacy.close(); }
    expect(await readSolves()).toEqual([solve]);
    const migrated = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('smart-cube-timer');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const stored = await new Promise<Solve>((resolve, reject) => {
        const request = migrated.transaction('solves').objectStore('solves').get(solve.id);
        request.onsuccess = () => resolve(request.result as Solve);
        request.onerror = () => reject(request.error);
      });
      expect(stored).toEqual(solve);
    } finally { migrated.close(); }
  } finally { globalThis.indexedDB = previous; }
});

test('upgrading version seven repairs raw turns in recordings, summaries and analyzer caches', async () => {
  const previous = indexedDB;
  globalThis.indexedDB = new IDBFactory();
  try {
    const seed = sample(), data = { ...solveAnalysis(seed, cube), turns: 2, tps: 20 };
    const imported = { ...data, date: seed.createdAt, endDate: data.endDate?.toISOString() };
    const solve = { ...seed, imported, analysis: { ...seed.analysis!, data: imported } };
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('smart-cube-timer', 7);
      request.onupgradeneeded = () => {
        const db = request.result;
        db.createObjectStore('solves', { keyPath: 'id' }).put(solve);
        db.createObjectStore('summaries', { keyPath: 'id' }).put({ ...solve, moves: [], summary: { turns: 2, end: Date.parse(solve.createdAt) + solve.duration } });
        db.createObjectStore('analysis', { keyPath: 'id' }).put({ id: solve.id, analysis: solve.analysis, imported });
        const metadata = db.createObjectStore('metadata', { keyPath: 'id' });
        metadata.put({ id: 'summaries', complete: true });
        metadata.put({ id: 'revision', value: 'old-revision' });
      };
      request.onsuccess = () => { request.result.close(); resolve(); };
      request.onerror = () => reject(request.error);
    });
    const restored = (await readSolve(seed.id))!, summary = (await readSolveSummaries())[0], count = turns(seed);
    expect(count).toBe(3);
    expect(turns(restored)).toBe(count);
    expect(turns(summary)).toBe(count);
    expect(restored.imported?.turns).toBe(count);
    expect(restored.analysis?.data.turns).toBe(count);
    expect(restored.analysis?.data.tps).toBe(count * 1000 / seed.duration);
    expect(restored.imported?.steps.reduce((sum, step) => sum + step.turns, 0)).toBe(count);
    expect(restored.analysis?.data.steps.reduce((sum, step) => sum + step.turns, 0)).toBe(count);
    expect((await feedbackCache(seed)).revision).not.toBe('old-revision');
  } finally { globalThis.indexedDB = previous; }
});

test('persists complete records and merges by id', async () => {
  const solve = sample();
  await saveSolves([solve]);
  await saveSolves([{ ...solve, session: 'Updated' }]);
  const items = await readSolves();
  expect(items.filter(item => item.id === solve.id)).toHaveLength(1);
  expect(items.find(item => item.id === solve.id)?.session).toBe('Updated');
  expect(items.find(item => item.id === solve.id)?.inspection).toBe(100);
});

test('JSON backup preserves every raw timing and turn', () => {
  const solve = sample();
  expect(validateBackup(backupJSON([solve]), cube)).toEqual([solve]);
  expect(turns(solve)).toBe(3);
});

test('compact backups preserve raw device timing, serials and optional metadata losslessly', () => {
  const solve: Solve = {
    ...sample(), session: 'Session "one"\n\u65e5\u672c\u8a9e', device: 'Device', inspection: 1234.56789,
    timingBasis: 'device-fit', duration: 123.456789, penalty: 2000, penaltyReason: 'over-turn',
  };
  solve.moves = [...solve.moves, ...Array.from({ length: 500 }, (_, i) => ({ ...solve.moves[0], move: i % 2 ? "R'" : 'R' }))]
    .map((turn, i) => ({ ...turn, elapsed: i * 100.123456, hostTime: i * 100.123456, localTimestamp: i * 99.765432, cubeTimestamp: i * 101.234567, serial: i }));
  const compact = backupJSON([solve]);
  const legacy = JSON.stringify({ format: 'timer-v1', solves: [solve] }, null, 2);
  expect(validateBackup(compact, cube)).toStrictEqual([solve]);
  expect(validateBackup(legacy, cube)).toStrictEqual([solve]);
  expect(compact.length).toBeLessThan(legacy.length / 2);
});

test.each(['timer-v1', 'timer-v2'])('imports %s backups while discarding obsolete gyro data', format => {
  const solve = sample();
  const backup = format === 'timer-v1' ? { format, solves: [solve] }
    : JSON.parse(backupJSON([solve])) as { format: string; solves: { id: string }[] };
  const restored = validateBackup(JSON.stringify({
    ...backup, solves: backup.solves.map(item => ({ ...item, orientations: [{ elapsed: 10, quaternion: { x: 0, y: 0, z: 0, w: 1 } }] })),
  }), cube);
  expect(restored).toStrictEqual([solve]);
  expect(backupJSON(restored)).not.toContain('orientations');
});

test('compact backups omit unrelated runtime properties', () => {
  const seed = sample();
  const solve = { ...seed, debug: 'unused', moves: seed.moves.map(move => ({ ...move, debug: 'unused' })) };
  const json = backupJSON([solve]);
  expect(json).not.toContain('unused');
  expect(validateBackup(json, cube)).toEqual([seed]);
});

test.each(['timer-v1', 'timer-v2'])('imports %s JSON larger than 10 MB without a size cap', format => {
  const solve = sample();
  const json = format === 'timer-v1' ? JSON.stringify({ format, solves: [solve] }) : backupJSON([solve]);
  expect(validateBackup(' '.repeat(10_000_001) + json, cube)).toEqual([solve]);
});

test.each([
  { moves: [null] },
  { moves: [['R', 0, 0, null]] },
  { moves: [['R', 0, 0, null, null, null]] },
  { moves: [['R', 0, 0, null, null, 1, 'extra']] },
  { moves: [['R', 'invalid', 0, null, null]] },
])('rejects malformed compact samples %j', fields => {
  const backup = JSON.parse(backupJSON([sample()])) as { format: string; solves: { id: string }[] };
  expect(() => validateBackup(JSON.stringify({ ...backup, solves: [{ ...backup.solves[0], ...fields }] }), cube)).toThrow();
});

test('penalties round-trip through local storage and backups without changing raw timing', async () => {
  const solve: Solve = { ...sample(), penalty: 2000, penaltyReason: 'over-turn' };
  await saveSolves([solve]);
  const restored = (await readSolves()).find(item => item.id === solve.id)!;
  expect(validateBackup(backupJSON([restored]), cube)).toEqual([solve]);
});

test('stacked penalties retain all reasons through storage, backups, statistics and Analyzer CSV', async () => {
  const solve = { ...sample(), duration: 3000 };
  (['inspection', 'over-turn', 'Under-inspected', 'manual'] as const).forEach(reason => setPenalty(solve, reason));
  await saveSolves([solve]);
  const saved = (await readSolves()).find(item => item.id === solve.id)!;
  expect(validateBackup(backupJSON([saved]), cube)).toEqual([solve]);
  expect(sessionStats([solve])[0]).toMatchObject({ current: 11000, best: 11000 });
  expect(average(Array.from({ length: 5 }, () => solve), 5)).toBe(11000);
  const csv = cubeastCSV([saved], cube), [analyzed] = parseCsv(csv, ',');
  expect(csv).toContain('"inspection, over-turn, Under-inspected, manual"');
  expect(analyzed).toMatchObject({ time: 11, dnf: false });
  expect(solve.duration).toBe(3000);
});

test.each(['manual', 'inspection'] as const)('completed %s DNFs retain their reconstruction and reason through backups and Analyzer', dnfReason => {
  const solve: Solve = { ...sample(), status: 'incomplete', dnfReason };
  expect(validateBackup(backupJSON([solve]), cube)).toEqual([solve]);
  const csv = cubeastCSV([solve], cube), [header, line] = csv.split('\r\n');
  const row = Object.fromEntries(header.split(',').map((column, i) => [column, line.split(',')[i]]));
  expect(row).toMatchObject({ dnf: 'true', dnf_reason: dnfReason, step_6_moves: "U'" });
  expect(parseCsv(csv, ',')[0].dnf).toBe(true);
});

test('an active inspection DNF recovers without losing its inspection reason', () => {
  const solve: Solve = { ...sample(), status: 'active', dnfReason: 'inspection' };
  expect(validateBackup(backupJSON([solve]), cube)[0]).toMatchObject({ status: 'incomplete', dnfReason: 'inspection' });
});

test('a manual DNF cannot disguise an unfinished timeline that could be restored as complete', () => {
  const solve: Solve = { ...sample(), status: 'incomplete', dnfReason: 'manual' };
  solve.moves = solve.moves.slice(0, 1);
  expect(() => validateBackup(backupJSON([solve]), cube)).toThrow('does not end solved');
});

test('legacy penalties and DNFs receive reasons, including recovered active attempts', () => {
  const seed = sample();
  const restored = validateBackup(backupJSON([
    { ...seed, id: 'legacy-plus-two', penalty: 2000 },
    { ...seed, id: 'legacy-abort', status: 'incomplete', reason: 'Solve aborted by user.' },
    { ...seed, id: 'legacy-interrupt', status: 'incomplete', reason: 'Cube disconnected.' },
    { ...seed, id: 'recovered', status: 'active' },
  ]), cube);
  expect(restored[0].penaltyReason).toBe('over-turn');
  expect(restored.slice(1).map(solve => solve.dnfReason)).toEqual(['solve aborted', 'solve interrupted', 'solve interrupted']);
  expect(validateBackup(backupJSON(restored), cube)).toEqual(restored);
});

test.each([
  { penalty: 2000, penaltyReason: 'invalid' },
  { penaltyReason: 'over-turn' },
  { penalty: 4000, penaltyReason: 'manual, manual' },
  { penalty: 4000, penaltyReason: 'inspection' },
  { penalty: 2000, penaltyReason: 123 },
  { status: 'active', dnfReason: 'manual' },
  { status: 'incomplete', dnfReason: 'invalid' },
  { dnfReason: 'solve aborted' },
])('rejects invalid penalty reason fields %j', fields => {
  expect(() => validateBackup(JSON.stringify({ format: 'timer-v1', solves: [{ ...sample(), ...fields }] }), cube)).toThrow('Invalid solve record');
});

test.each([-2000, 0, 2, 4000, null, '2000'])('rejects invalid penalty %s in backups', penalty => {
  expect(() => validateBackup(JSON.stringify({ format: 'timer-v1', solves: [{ ...sample(), penalty }] }), cube)).toThrow('Invalid solve record');
});

test('statistics and CSV totals include +2 while retaining raw solving and replay times', () => {
  const solve: Solve = { ...sample(), duration: 3000, penalty: 2000 };
  expect(sessionStats([solve])[0]).toEqual({ name: 'Single', current: 5000, best: 5000 });
  expect(average(Array.from({ length: 5 }, () => solve), 5)).toBe(5000);
  const [header, line] = cubeastCSV([solve], cube).split('\r\n');
  const cells = line.split(',');
  const row = Object.fromEntries(header.split(',').map((column, i) => [column, cells[i]]));
  expect(row).toMatchObject({ time: '5000', timer_time: '3000', solving_time: '3000', one_turn_away_two_second_penalty: 'true', dnf: 'false' });
  expect(solve.duration).toBe(3000);
});

test('older backups retain their IDs and leave missing inspection time unrecorded', () => {
  const solve = sample();
  delete solve.inspection;
  expect(validateBackup(backupJSON([solve]), cube)).toEqual([solve]);
  const [header, row] = cubeastCSV([solve], cube).split('\r\n');
  expect(row.split(',')[header.split(',').indexOf('inspection_time')]).toBe('');
});

test.each([-1, null, 'invalid'])('rejects invalid inspection time %s in backups', inspection => {
  const json = JSON.stringify({ format: 'timer-v1', solves: [{ ...sample(), inspection }] });
  expect(() => validateBackup(json, cube)).toThrow('Invalid solve record');
});

test('recovers active recordings as incomplete', () => {
  const solve = { ...sample(), status: 'active' as const };
  expect(validateBackup(backupJSON([solve]), cube)[0].status).toBe('incomplete');
});

test.each(['null', '{}', '{"format":"timer-v1","solves":[null]}', '{"format":"timer-v1","solves":{}}'])('rejects malformed backup %s', json => {
  expect(() => validateBackup(json, cube)).toThrow();
});

test('rejects invalid timelines, false completion, duplicate ids and scramble mismatch', () => {
  const solve = sample();
  expect(() => validateBackup(backupJSON([{ ...solve, moves: [{ ...solve.moves[0], elapsed: -1 }] }]), cube)).toThrow();
  expect(() => validateBackup(backupJSON([{ ...solve, moves: solve.moves.slice(0, 1) }]), cube)).toThrow('does not end solved');
  expect(() => validateBackup(backupJSON([solve, solve]), cube)).toThrow();
  expect(() => validateBackup(backupJSON([{ ...solve, scramble: 'F' }]), cube)).toThrow('start');
});

test('averages trim high/low, include DNFs and exclude active attempts', () => {
  const solve = sample();
  const items = [1, 2, 3, 4, 100].map(n => ({ ...solve, duration: n * 1000 }));
  expect(average([{ ...solve, status: 'active' }, ...items], 5)).toBe(3000);
  expect(average([{ ...solve, status: 'incomplete' }, ...items], 5)).toBe(3000);
  expect(average([{ ...solve, status: 'incomplete' }, ...items.slice().reverse()], 5)).toBeCloseTo(107000 / 3);
  expect(average(items, 12)).toBeNull();
});

test.each([5, 12, 100, 1000])('Ao%s trims DNFs as worst and becomes DNF above the trim allowance', count => {
  const seed = sample(), trim = Math.ceil(count / 20);
  for (const dnfs of [trim, trim + 1, count]) {
    const solves = Array.from({ length: count }, (_, i) => ({
      ...seed, id: String(i), duration: 10000, status: i < dnfs ? 'incomplete' as const : 'complete' as const,
    }));
    const expected = dnfs <= trim ? 10000 : 'DNF';
    expect(average(solves, count)).toBe(expected);
    expect(sessionStats(solves).find(stat => stat.name === `Ao${count}`)).toEqual({ name: `Ao${count}`, current: expected, best: expected });
    const details = averageDetails(solves, count)!;
    expect(details.time).toBe(expected);
    expect(details.solves).toHaveLength(count);
    expect(details.solves.filter(item => item.trimmed === 'worst')).toHaveLength(trim);
    expect(details.solves.filter(item => item.trimmed === 'worst').every(item => item.solve.status === 'incomplete')).toBe(true);
    expect(details.solves.filter(item => item.trimmed === null).some(item => item.solve.status === 'incomplete')).toBe(dnfs > trim);
  }
});

test.each([5, 12, 100, 1000])('rolling Ao%s recovers between DNF and valid windows and selects the correct best details', count => {
  const seed = sample(), trim = Math.ceil(count / 20);
  const solves = Array.from({ length: count * 3 + 13 }, (_, i) => ({
    ...seed, id: String(i), duration: 10000 + (i * 13 % 23) * 100,
    status: i % (count + 7) < trim + 2 ? 'incomplete' as const : 'complete' as const,
  }));
  const means = Array.from({ length: solves.length - count + 1 }, (_, start) => {
    const kept = solves.slice(start, start + count).map(solve => solve.status === 'incomplete' ? Infinity : solve.duration)
      .sort((a, b) => a - b).slice(trim, -trim);
    return kept.reduce((sum, value) => sum + value, 0) / kept.length;
  });
  const bestStart = means.reduce((best, value, index) => Math.round(value) <= Math.round(means[best]) ? index : best, 0);
  const best = means[bestStart], stats = sessionStats(solves).find(stat => stat.name === `Ao${count}`)!;
  expect(means[0]).toBe(Infinity);
  expect(Number.isFinite(best)).toBe(true);
  expect(stats.current).toBe('DNF');
  expect(stats.best).toBeCloseTo(best, 7);
  const details = averageDetails(solves, count, true)!;
  expect(details.time).toBeCloseTo(best, 7);
  expect(details.solves.map(item => item.solve.id)).toEqual(solves.slice(bestStart, bestStart + count).reverse().map(solve => solve.id));
  const reversed = sessionStats(solves.slice().reverse()).find(stat => stat.name === `Ao${count}`)!;
  expect(Math.round(reversed.best as number)).toBe(Math.round(best));
  const current = average(solves.slice().reverse(), count);
  if (Number.isFinite(means.at(-1)!)) expect(current).toBeCloseTo(means.at(-1)!, 7);
  else expect(current).toBe('DNF');
});

test('PB checks include DNFs in new windows, never celebrate DNF averages, and accept finite averages after DNF records', () => {
  const seed = sample();
  const previous = [12000, 14000, 1, 16000, 1].map((duration, i) => ({
    ...seed, id: `previous-${i}`, duration, status: duration === 1 ? 'incomplete' as const : 'complete' as const,
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, 10 - i)).toISOString(),
  }));
  expect(newPersonalBests(previous, { ...seed, duration: 10000 })).toEqual([
    { name: 'Single', time: 10000 }, { name: 'Ao5', time: 14000 },
  ]);
  expect(newPersonalBests(previous, { ...seed, status: 'incomplete' })).toEqual([]);
  expect(newPersonalBests(previous.filter(solve => solve.status === 'complete'), { ...seed, duration: 10000 })).toEqual([{ name: 'Single', time: 10000 }]);
  const four = [10000, 12000, 14000, 16000].map((duration, i) => ({ ...seed, id: `previous-${i}`, duration }));
  expect(newPersonalBests(four, { ...seed, status: 'incomplete' })).toEqual([{ name: 'Ao5', time: 14000 }]);
});

test('identifies every single and average PB improved by the same solve', () => {
  const seed = sample();
  const previous = [12, 14, 16, 18, 20].map((seconds, i) => ({
    ...seed, id: `previous-${i}`, duration: seconds * 1000, createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, 20 - i)).toISOString(),
  }));
  expect(newPersonalBests(previous, { ...seed, duration: 10000 })).toEqual([
    { name: 'Single', time: 10000 }, { name: 'Ao5', time: 14000 },
  ]);
});

test.each([5, 12, 100, 1000])('celebrates the first available Ao%s without re-celebrating tied smaller records', count => {
  const seed = sample();
  const previous = Array.from({ length: count - 1 }, (_, i) => ({ ...seed, id: `previous-${i}`, duration: 10000 }));
  expect(newPersonalBests(previous, { ...seed, duration: 10000 })).toEqual([{ name: `Ao${count}`, time: 10000 }]);
});

test('PB detection compares all sessions and respects penalties, ties and incomplete attempts', () => {
  const seed = sample(), previous = [{ ...seed, id: 'previous', duration: 10000 }];
  expect(newPersonalBests([], seed)).toEqual([{ name: 'Single', time: seed.duration }]);
  expect(newPersonalBests(previous, { ...seed, duration: 10000 })).toEqual([]);
  expect(newPersonalBests(previous, { ...seed, duration: 9000, penalty: 2000 })).toEqual([]);
  expect(newPersonalBests(previous, { ...seed, duration: 1, status: 'incomplete' })).toEqual([]);
  expect(newPersonalBests(previous, { ...seed, session: 'Other', duration: 20000 })).toEqual([]);
  expect(newPersonalBests(previous, { ...seed, session: 'Other', duration: 9000 })).toEqual([{ name: 'Single', time: 9000 }]);
});

test.each([5, 12, 100, 1000])('retries retain current Single/Ao%s statistics without setting records or triggering PBs', count => {
  const seed = sample();
  const retries = Array.from({ length: count }, (_, i) => ({ ...seed, id: `retry-${i}`, session: 'Retries', duration: 1000 }));
  expect(newPersonalBests(retries.slice(1), retries[0])).toEqual([]);
  expect(sessionStats(retries).find(stat => stat.name === 'Single')).toEqual({ name: 'Single', current: 1000, best: null });
  expect(sessionStats(retries).find(stat => stat.name === `Ao${count}`)).toEqual({ name: `Ao${count}`, current: 1000, best: null });
  expect(averageDetails(retries, count)?.time).toBe(1000);
  expect(averageDetails(retries, count, true)).toBeNull();
});

test('fast retries cannot replace ordinary single or average records or their detail windows', () => {
  const seed = sample();
  const regular = [10000, 11000, 12000, 13000, 14000].map((duration, i) => ({ ...seed, id: `regular-${i}`, duration }));
  const retries = regular.map(solve => ({ ...solve, id: `retry-${solve.id}`, session: 'Retries', duration: 1000 }));
  const stats = sessionStats([...retries, ...regular]);
  expect(stats.find(stat => stat.name === 'Single')).toEqual({ name: 'Single', current: 1000, best: 10000 });
  expect(stats.find(stat => stat.name === 'Ao5')).toEqual({ name: 'Ao5', current: 1000, best: 12000 });
  expect(averageDetails([...retries, ...regular], 5, true)?.solves.map(item => item.solve.id)).toEqual(regular.map(solve => solve.id).reverse());
  expect(newPersonalBests([...retries, ...regular], { ...seed, duration: 9000 })).toEqual(newPersonalBests(regular, { ...seed, duration: 9000 }));
});

test('a slower newest Ao12 does not re-celebrate an unchanged historical PB due to rounding drift', () => {
  const seed = sample();
  const previous = [11061.2, 11049.64, 12629.46, 12904.71, 13730.08, 11337.38, 12487.66, 12645.04, 12788.3, 13350.35, 11119.56, 11000]
    .map((duration, i) => ({ ...seed, id: `previous-${i}`, duration, createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, 12 - i)).toISOString() }));
  const solve = { ...seed, duration: 15000 };
  expect(average(previous, 12)).toBeCloseTo(12137.33, 7);
  expect(average([solve, ...previous], 12)).toBeCloseTo(12405.374, 7);
  expect(newPersonalBests(previous, solve)).toEqual([]);
});

test('newest-window PB comparison ignores sub-millisecond improvements but preserves millisecond improvements', () => {
  const seed = sample();
  const previous = Array.from({ length: 12 }, (_, i) => ({ ...seed, id: `previous-${i}`, duration: 12000.1 }));
  expect(newPersonalBests(previous, { ...seed, duration: 12000.1 - 1e-9 })).toEqual([]);
  const varied = previous.map((solve, i) => ({ ...solve, duration: i === 0 ? 11000 : i === 1 ? 13000 : solve.duration }));
  const improved = newPersonalBests(varied, { ...seed, duration: 12000.09 });
  expect(improved).toEqual([]);
  expect(newPersonalBests(varied, { ...seed, duration: 11990 }).map(record => record.name)).toEqual(['Ao5', 'Ao12']);
});

test.each([5, 12, 100, 1000])('tied Ao%s records retain the earliest window at millisecond precision', count => {
  const seed = sample();
  const solves = Array.from({ length: count + 1 }, (_, i) => ({
    ...seed, id: `solve-${i}`, duration: i === 0 ? 9999.99 : 10000.1,
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, count - i)).toISOString(),
  }));
  expect(averageDetails(solves, count, true)!.solves.map(item => item.solve.id))
    .toEqual(solves.slice(1).reverse().map(solve => solve.id));
  expect(newPersonalBests(solves.slice(1), solves[0])).toEqual([]);
});

test.each([
  [10000.3, 10, false],
  [9900, 9.999, true],
  [10090, 10.001, false],
])('Ao100 with a %s ms new solve rounds to %s seconds and PB=%s', (duration, expected, isPb) => {
  const seed = sample();
  const previous = Array.from({ length: 100 }, (_, i) => ({
    ...seed, id: `old-${i}`, duration: i < 5 ? 9000 : i < 10 ? 11000 : 10000.4,
    createdAt: new Date(Date.UTC(2026, 0, 1) - i * 1000).toISOString(),
  }));
  const solve = { ...seed, id: 'new', duration, createdAt: new Date(Date.UTC(2026, 0, 1) + 1000).toISOString() };
  expect(recordTime(average(previous, 100) as number)).toBe(10);
  expect(recordTime(average([solve, ...previous], 100) as number)).toBe(expected);
  expect(newPersonalBests(previous, solve).some(record => record.name === 'Ao100')).toBe(isPb);
});

test('PB checks read older solve times only for previous records, not for the newest windows', () => {
  const seed = sample();
  const previous = Array.from({ length: 1200 }, (_, i) => ({
    ...seed, id: `previous-${i}`, duration: 10000, createdAt: new Date(Date.UTC(2026, 0, 1) + i * 1000).toISOString(),
  }));
  let reads = 0;
  Object.defineProperty(previous[0], 'duration', { get: () => { reads++; return 10000; } });
  expect(newPersonalBests(previous, { ...seed, duration: 9000 })).toEqual([{ name: 'Single', time: 9000 }]);
  expect(reads).toBe(1);
});

test('current average details do not read times outside the newest finished window', () => {
  const seed = sample(), older = { ...seed, id: 'older' };
  let reads = 0;
  Object.defineProperty(older, 'duration', { get: () => { reads++; return 1; } });
  const recent = Array.from({ length: 5 }, (_, i) => ({ ...seed, id: `recent-${i}`, duration: 10000 }));
  expect(averageDetails([{ ...seed, status: 'incomplete' }, ...recent, older], 5)!.time).toBe(10000);
  expect(reads).toBe(0);
});

test('average details select the current or best window and identify trimmed solves including penalties', () => {
  const seed = sample();
  const solves = [20000, 10000, 9000, 8000, 7000, 6000, 5000].map((duration, i) => ({ ...seed, id: String(i), duration }));
  const current = averageDetails([{ ...seed, status: 'active' }, ...solves], 5)!;
  expect(current.time).toBe(9000);
  expect(current.solves.map(item => [item.solve.id, item.trimmed])).toEqual([
    ['4', 'best'], ['3', null], ['2', null], ['1', null], ['0', 'worst'],
  ]);
  const best = averageDetails(solves, 5, true)!;
  expect(best.time).toBe(7000);
  expect(best.solves.map(item => item.solve.id)).toEqual(['6', '5', '4', '3', '2']);
  const penalized = averageDetails([solves[0], solves[1], solves[2], solves[3], { ...solves[4], penalty: 2000 }], 5)!;
  expect(penalized.time).toBeCloseTo(28000 / 3, 7);
  expect(penalized.solves.find(item => item.trimmed === 'best')!.solve.id).toBe('3');
  expect(averageDetails(solves.slice(0, 4), 5)).toBeNull();
});

test.each([5, 12, 100, 1000])('Ao%s details exclude exactly five percent at each end, even when all solves tie', count => {
  const seed = sample();
  const solves = Array.from({ length: count }, (_, i) => ({ ...seed, id: String(i), duration: 10000 }));
  const details = averageDetails(solves, count, true)!;
  expect(details.solves).toHaveLength(count);
  expect(details.time).toBe(10000);
  for (const trimmed of ['best', 'worst']) expect(details.solves.filter(item => item.trimmed === trimmed)).toHaveLength(Math.ceil(count / 20));
  expect(details.solves.filter(item => item.trimmed === null)).toHaveLength(count - 2 * Math.ceil(count / 20));
});

test('every short PB is eligible, while each long-average PB is eligible only once per daily ledger', () => {
  const records = ['Single', 'Ao5', 'Ao12', 'Ao100', 'Ao1000'].map(name => ({ name, time: 10000 }));
  const shown = new Set<string>();
  expect(personalBestNotifications(records, shown)).toEqual(records);
  expect(personalBestNotifications(records, shown).map(record => record.name)).toEqual(['Single', 'Ao5', 'Ao12']);
  expect(personalBestNotifications(records, shown).map(record => record.name)).toEqual(['Single', 'Ao5', 'Ao12']);
  expect(personalBestNotifications(records, new Set(['Ao100'])).map(record => record.name)).toEqual(['Single', 'Ao5', 'Ao12', 'Ao1000']);
  expect(personalBestNotifications(records, new Set())).toEqual(records);
});

test('every long-average PB can be shown without losing the daily ledger when the option is turned off', () => {
  const records = ['Single', 'Ao5', 'Ao12', 'Ao100', 'Ao1000'].map(name => ({ name, time: 10000 }));
  const shown = new Set<string>();
  const settings = { ...defaultPbNotifications, Ao100: 'on', Ao1000: 'on' } as const;
  expect(personalBestNotifications(records, shown, settings)).toEqual(records);
  expect(personalBestNotifications(records, shown, settings)).toEqual(records);
  expect(personalBestNotifications(records, shown, defaultPbNotifications).map(record => record.name)).toEqual(['Single', 'Ao5', 'Ao12']);
});

test('all record categories independently support On, Daily, and Off without consuming disabled daily slots', () => {
  const records = ['Single', 'Ao5', 'Ao12', 'Ao100', 'Ao1000'].map(name => ({ name, time: 10000 }));
  for (const record of records) {
    const shown = new Set<string>();
    expect(personalBestNotifications([record], shown, { ...defaultPbNotifications, [record.name]: 'off' })).toEqual([]);
    expect(shown.size).toBe(0);
    const daily = { ...defaultPbNotifications, [record.name]: 'daily' };
    expect(personalBestNotifications([record], shown, daily)).toEqual([record]);
    expect(personalBestNotifications([record], shown, daily)).toEqual([]);
    expect(personalBestNotifications([record], shown, { ...daily, [record.name]: 'on' })).toEqual([record]);
  }
});

test('current and best singles respect the latest attempt while averages exclude active recordings', () => {
  const solve = sample();
  const items = [10, 10, 10, 10, 10, 1, 1, 1, 1, 1].map(n => ({ ...solve, duration: n * 1000 }));
  const stats = sessionStats([{ ...solve, status: 'active' }, { ...solve, status: 'incomplete' }, ...items]);
  expect(stats[0]).toEqual({ name: 'Single', current: 'DNF', best: 1000 });
  expect(stats[1]).toEqual({ name: 'Ao5', current: 10000, best: 1000 });
  expect(stats.slice(2).every(stat => stat.current === null && stat.best === null)).toBe(true);
  expect(sessionStats([]).every(stat => stat.current === null && stat.best === null)).toBe(true);
});

test.each([100, 1000])('Ao%s trims five percent from both ends', count => {
  const solve = sample(), trim = count / 20;
  const durations = [...Array(trim).fill(0), ...Array(count - trim * 2).fill(2500), ...Array(trim).fill(1_000_000)] as number[];
  const stats = sessionStats(durations.map(duration => ({ ...solve, duration })));
  expect(stats.find(stat => stat.name === `Ao${count}`)).toEqual({ name: `Ao${count}`, current: 2500, best: 2500 });
  expect(average(durations.map(duration => ({ ...solve, duration })), count)).toBe(2500);
});

test.each([5, 12, 100, 1000])('best Ao%s matches all rolling windows, including duplicates and fractional timings', count => {
  const solve = sample(), durations = Array.from({ length: 1213 }, (_, i) => ((i * 7919) % 121) * 100 + 123.456);
  const trim = Math.ceil(count / 20);
  const means = Array.from({ length: durations.length - count + 1 }, (_, i) => {
    const middle = durations.slice(i, i + count).sort((a, b) => a - b).slice(trim, -trim);
    return middle.reduce((a, b) => a + b, 0) / middle.length;
  });
  const stats = sessionStats(durations.map(duration => ({ ...solve, duration }))).find(stat => stat.name === `Ao${count}`)!;
  expect(stats.current).toBeCloseTo(means[0], 7);
  expect(stats.best).toBeCloseTo(Math.min(...means), 7);
});

// Exact header from smartcubeanalyzer/public/demo/cfop-small.csv.
const cubeastHeader = 'id,date,dnf,time,solving_method,device_name,device_model,device_color_scheme,user,one_turn_away_two_second_penalty,inspection_two_second_penalty,inspection_time,timer_time,missing_turn,solution,timer,description,session_name,session_ruleset,scramble,scramble_provider,ruleset,share_views,share_likes,share_comments,analysis_version,solution_rotation,pickup_time,putdown_time,solving_time,slice_turns,face_turns,quarter_turns,turns_per_second,total_recognition_time,total_execution_time,turns_after_solution,steps_skipped,step_0_name,step_0_moves,step_0_recorded_moves,step_0_skipped,step_0_has_turns,step_0_time,step_0_recognition_time,step_0_execution_time,step_0_cumulative_time,step_0_slice_turns,step_0_face_turns,step_0_quarter_turns,step_0_turns_per_second,step_1_name,step_1_moves,step_1_recorded_moves,step_1_skipped,step_1_has_turns,step_1_time,step_1_recognition_time,step_1_execution_time,step_1_cumulative_time,step_1_slice_turns,step_1_face_turns,step_1_quarter_turns,step_1_turns_per_second,step_2_name,step_2_moves,step_2_recorded_moves,step_2_skipped,step_2_has_turns,step_2_time,step_2_recognition_time,step_2_execution_time,step_2_cumulative_time,step_2_slice_turns,step_2_face_turns,step_2_quarter_turns,step_2_turns_per_second,step_3_name,step_3_moves,step_3_recorded_moves,step_3_skipped,step_3_has_turns,step_3_time,step_3_recognition_time,step_3_execution_time,step_3_cumulative_time,step_3_slice_turns,step_3_face_turns,step_3_quarter_turns,step_3_turns_per_second,step_4_name,step_4_moves,step_4_recorded_moves,step_4_skipped,step_4_has_turns,step_4_time,step_4_recognition_time,step_4_execution_time,step_4_cumulative_time,step_4_slice_turns,step_4_face_turns,step_4_quarter_turns,step_4_turns_per_second,step_5_name,step_5_moves,step_5_recorded_moves,step_5_skipped,step_5_has_turns,step_5_time,step_5_recognition_time,step_5_execution_time,step_5_cumulative_time,step_5_slice_turns,step_5_face_turns,step_5_quarter_turns,step_5_turns_per_second,step_6_name,step_6_moves,step_6_recorded_moves,step_6_skipped,step_6_has_turns,step_6_time,step_6_recognition_time,step_6_execution_time,step_6_cumulative_time,step_6_slice_turns,step_6_face_turns,step_6_quarter_turns,step_6_turns_per_second,step_7_name,step_7_moves,step_7_recorded_moves,step_7_skipped,step_7_has_turns,step_7_time,step_7_recognition_time,step_7_execution_time,step_7_cumulative_time,step_7_slice_turns,step_7_face_turns,step_7_quarter_turns,step_7_turns_per_second,step_8_name,step_8_moves,step_8_recorded_moves,step_8_skipped,step_8_has_turns,step_8_time,step_8_recognition_time,step_8_execution_time,step_8_cumulative_time,step_8_slice_turns,step_8_face_turns,step_8_quarter_turns,step_8_turns_per_second,step_0_case,step_1_case,step_2_case,step_3_case,step_4_case,step_5_case,step_6_case,step_7_case,step_8_case';

test('Cubeast CSV matches the sample schema and records milliseconds, UTC dates, raw turns and session', () => {
  const solve = { ...sample(), createdAt: '2026-10-31T15:22:52.997Z' };
  solve.moves[1].elapsed = 1234.56;
  solve.duration = 1234.56;
  const [header, line, trailing] = cubeastCSV([solve], cube).split('\r\n');
  expect(header).toBe(`${cubeastHeader},first_f2l_pair,manual_two_second_penalty,under_inspected_two_second_penalty,penalty_reason,dnf_reason,cuberplus_version,solve_end_date,cuberplus_source`);
  expect(trailing).toBe('');
  const columns = header.split(',');
  const cells = line.split(',');
  expect(cells).toHaveLength(columns.length);
  const row = Object.fromEntries(columns.map((column, i) => [column, cells[i]]));
  expect(row).toMatchObject({
    id: solve.id, date: '2026-10-31 15:22:52 UTC', dnf: 'false', time: '1235',
    timer_time: '1235', solving_time: '1235', solution: "U2[0] R'[1235]",
    device_name: 'Test cube', session_name: 'Default', scramble: 'R U2', timer: 'cube',
    face_turns: '2', slice_turns: '2', quarter_turns: '3', turns_per_second: '1.62',
  });
  expect(row).toMatchObject({
    solving_method: 'CFOP', step_0_name: 'Cross', step_0_moves: 'L2', step_0_recorded_moves: 'L2[0]',
    step_0_skipped: 'false', step_1_name: 'F2L Slot 1', step_1_skipped: 'true', step_5_name: 'OLL',
    step_6_name: 'PLL', step_6_moves: "U'", step_6_recorded_moves: "U'[1235]",
    step_6_time: '1235', step_6_cumulative_time: '1235', steps_skipped: '5',
  });
  expect(columns.filter(column => /^step_[78]_/.test(column)).every(column => row[column] === '')).toBe(true);
  expect(row).toMatchObject({ step_0_case: '', step_1_case: 'Solved', step_5_case: 'Solved', step_6_case: 'Solved' });
  expect(row["inspection_time"]).toBe('100');
});

test('Cubeast CSV escapes commas, quotes and newlines without changing stored data', () => {
  const solve = { ...sample(), session: 'Practice, "fast"\r\ncubes', device: 'Cube, "test"', reason: 'Line 1\nLine 2' };
  const before = structuredClone(solve);
  const csv = cubeastCSV([solve], cube);
  expect(csv).toContain('"Practice, ""fast""\r\ncubes"');
  expect(csv).toContain('"Cube, ""test"""');
  expect(csv).toContain('"Line 1\nLine 2"');
  expect(solve).toEqual(before);
});

test('case IDs export in analyzer-compatible columns and survive compact backup restoration', () => {
  const solution = "R' F R F' R U R2 U' R' F R U R U' F' R U R' U' R' F R2 U' R' U' R U R' F'";
  const scramble = solution.split(' ').reverse().map(inverse).join(' ');
  const moves = solution.split(' ').map((move, i) => ({ move, elapsed: i * 100, hostTime: i * 100, localTimestamp: i * 100, cubeTimestamp: null }));
  const solve = { ...sample(), scramble, startFacelets: cube.facelets(cube.solved().applyAlg(scramble)), moves, duration: moves.at(-1)!.elapsed };
  const csv = cubeastCSV([solve], cube), [header, line] = csv.split('\r\n');
  const row = Object.fromEntries(header.split(',').map((column, i) => [column, line.split(',')[i]]));
  expect(row).toMatchObject({ step_0_case: '', step_1_case: 'Solved', step_4_case: '1', step_5_case: '34', step_6_case: 'T', step_7_case: '', step_8_case: '' });
  const backup = backupJSON([solve]);
  expect(backup).not.toContain('"cases"');
  expect(cubeastCSV(validateBackup(backup, cube), cube)).toBe(csv);
  const dnf = cubeastCSV([{ ...solve, status: 'incomplete' }], cube).split('\r\n')[1].split(',');
  expect(dnf[header.split(',').indexOf('step_5_case')]).toBe('34');
  expect(dnf[header.split(',').indexOf('step_6_case')]).toBe('');
});

test.each([
  ['x2', 'DB', 'white'], ['z', 'RU', 'orange'], ["z'", 'LU', 'red'],
  ['', 'UF', 'yellow'], ['x', 'BU', 'green'], ["x'", 'FU', 'blue'],
])('exports the %s frame as analyzer %s (%s cross), including restored and DNF attempts', (tilt, rotation) => {
  const base = "R U R' U' R' F R2 U' R' U' R U R' F' R U R' U R U2 R' R U R' F U F' L U L' B U B' D";
  for (const spin of ['', 'y', 'y2', "y'"]) {
    const centers = cube.solved().applyAlg(`${spin} ${tilt}`).patternData["CENTERS"].pieces;
    const remap = (alg: string) => alg.split(' ').map(move => 'ULFRBD'[centers.indexOf('ULFRBD'.indexOf(move[0]))] + move.slice(1)).join(' ');
    const scramble = remap(base), solution = remap(base.split(' ').reverse().map(inverse).join(' '));
    const moves = solution.split(' ').map((move, i) => ({ move, elapsed: i * 100, hostTime: i * 100, localTimestamp: i * 100, cubeTimestamp: null }));
    const solve = { ...sample(), scramble, startFacelets: cube.facelets(cube.solved().applyAlg(scramble)), moves, duration: moves.at(-1)!.elapsed };
    const before = structuredClone(solve), csv = cubeastCSV([solve], cube), [header, line] = csv.split('\r\n');
    const row = Object.fromEntries(header.split(',').map((column, i) => [column, line.split(',')[i]]));
    expect(row["solution_rotation"]).toBe(rotation);
    expect(row["step_0_moves"]).toBe("D'");
    expect(row["first_f2l_pair"]).toMatch(/^(White|Yellow|Red|Orange|Green|Blue)\/(White|Yellow|Red|Orange|Green|Blue)$/);
    expect(row["solution"]).toBe(moves.map(move => `${move.move}[${move.elapsed}]`).join(' '));
    expect(cubeastCSV(validateBackup(backupJSON([solve]), cube), cube)).toBe(csv);
    expect(solve).toEqual(before);
    const dnf = cubeastCSV([{ ...solve, status: 'incomplete' }], cube).split('\r\n')[1].split(',');
    expect(dnf[header.split(',').indexOf('solution_rotation')]).toBe(rotation);
    const unreached = cubeastCSV([{ ...solve, status: 'incomplete', moves: [] }], cube).split('\r\n')[1].split(',');
    expect(unreached[header.split(',').indexOf('solution_rotation')]).toBe('');
  }
});

test('Cubeast CSV excludes active attempts, includes incomplete attempts as DNFs, and preserves all sessions', () => {
  const complete = sample(), incomplete = { ...sample(), session: 'Other', status: 'incomplete' as const, reason: 'Disconnected.' };
  const [header, first, second, trailing] = cubeastCSV([complete, incomplete, { ...sample(), status: 'active' }], cube).split('\r\n');
  expect(trailing).toBe('');
  expect(first.split(',')[0]).toBe(complete.id);
  const columns = header.split(','), cells = second.split(',');
  const row = Object.fromEntries(columns.map((column, i) => [column, cells[i]]));
  expect(cells).toHaveLength(columns.length);
  expect(row).toMatchObject({ dnf: 'true', time: '', timer_time: '', solving_time: '', session_name: 'Other', description: 'Disconnected.' });
  expect(row["solution"]).toBe("U2[0] R'[100]");
  expect(cubeastCSV([], cube)).toBe(cubeastHeader + ',first_f2l_pair,manual_two_second_penalty,under_inspected_two_second_penalty,penalty_reason,dnf_reason,cuberplus_version,solve_end_date,cuberplus_source\r\n');
});
