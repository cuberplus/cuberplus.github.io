import { getDnfReason, getPenaltyReasons, solveTime, type Solve } from '../Core/engine';
import { defaultPbNotifications } from '../Core/pbNotifications';
import { solveEndDate } from '../Core/solveDate';
import { Cube, isMove, movesOf } from '../Core/puzzle';
import { analyzeCFOP, cfopKey, CFOP_STEPS, cfopFrame, cfopTiming, elapsedAt, f2lPair } from '../Analysis/cfop';
import { movingAverages } from '../../../shared/statistics/averages';
import { calendarDay, STREAK_TARGETS, streakLabel, streakWindows } from '../../../shared/statistics/streaks';
import { validImported } from './importValidation';
import { analysisKey, ANALYSIS_VERSION } from '../Analysis/analysisIdentity';
import type { KPattern, KTransformation } from 'cubing/kpuzzle';
import type { Solve as AnalysisSolve } from '../../../smartcubeanalyzer/src/Models/Types';
import { decodeAnalysis, encodeAnalysis, visitExportSteps } from './analysisSnapshot';
import { decodeSummaries, encodeSummaries } from './summarySnapshot';
import { clampFluency, FLUENCY_VERSION, hasCurrentFluency } from '../../../shared/statistics/fluency';

const summaryCacheKey = (session?: string) => `summary:${ANALYSIS_VERSION}:1:${JSON.stringify(session ?? null)}`;
const summaryVersions = new WeakMap<Solve[], { revision?: string; scalarRevision?: string }>();
let fluencyUpgradeChecked = false, fluencyUpgradeActive = false;

export { solveEndDate } from '../Core/solveDate';
const newRevision = () => Array.from(crypto.getRandomValues(new Uint32Array(4)), value => value.toString(16).padStart(8, '0')).join('');
const revisionOf = (solve: Solve, revision = solve.revision) => { Object.defineProperty(solve, 'revision', { value: revision, writable: true, configurable: true, enumerable: false }); return solve; };

function normalizeStoredFluency(solve: Pick<Solve, 'fluency' | 'imported' | 'analysis'>): boolean {
  let changed = false;
  for (const data of [solve, solve.imported, solve.analysis?.data]) {
    if (data?.fluency === undefined || !Number.isFinite(data.fluency)) continue;
    const fluency = clampFluency(data.fluency);
    if (data.fluency !== fluency) { data.fluency = fluency; changed = true; }
  }
  return changed;
}

const database = (): Promise<IDBDatabase> => new Promise((resolve, reject) => {
  const request = indexedDB.open('smart-cube-timer', 8);
  request.onupgradeneeded = event => {
    if (event.oldVersion === 0) request.result.createObjectStore('solves', { keyPath: 'id' });
    const store = (name: string) => request.result.objectStoreNames.contains(name) ? request.transaction!.objectStore(name) : request.result.createObjectStore(name, { keyPath: 'id' });
    const index = (store: IDBObjectStore, name: string, key: string | string[]) => { if (!store.indexNames.contains(name)) store.createIndex(name, key); };
    const summaries = store('summaries');
    index(summaries, 'date', ['createdAt', 'id']);
    index(summaries, 'session', ['session', 'createdAt', 'id']);
    index(summaries, 'status', 'status');
    index(store('solves'), 'status', 'status');
    index(store('solves'), 'date', ['createdAt', 'id']);
    index(store('solves'), 'session', ['session', 'createdAt', 'id']);
    index(store('analysis'), 'session', ['session', 'createdAt', 'id']);
    const metadata = store('metadata');
    if (event.oldVersion < 5) metadata.put({ id: 'summaries', complete: event.oldVersion === 0 });
    if (event.oldVersion === 0) metadata.put({ id: 'fluency-version', value: FLUENCY_VERSION });
    if (event.oldVersion > 0 && event.oldVersion < 8) {
      const recordings = store('solves'), analysis = store('analysis');
      const next = (after?: string) => {
        const scan = recordings.getAll(after ? IDBKeyRange.lowerBound(after, true) : undefined, 500);
        scan.onsuccess = () => {
          const batch = scan.result as Solve[];
          for (const solve of batch) {
            const count = turns(solve), tps = solve.duration > 0 ? count * 1000 / solve.duration : 0;
            const update = (value: Pick<Solve, 'fluency' | 'imported' | 'analysis'>) => {
              const normalized = event.oldVersion === 6 && normalizeStoredFluency(value);
              if (solve.moves.length) for (const data of [value.imported, value.analysis?.data]) if (data) {
                data.turns = count; data.tps = tps;
                let end = 0, position = 0;
                const last = data.steps.findLastIndex(step => step.moves || step.time || step.turns);
                data.steps = data.steps.map((step, index) => {
                  end += step.time * 1000;
                  let turns = 0;
                  if (step.moves || step.time || step.turns) while (position < solve.moves.length &&
                    (index === last || elapsedAt(solve, position + 1) <= end + 1)) {
                    turns += solve.moves[position++].move.includes('2') ? 2 : 1;
                  }
                  return { ...step, turns, tps: step.time > 0 ? turns / step.time : 0 };
                });
              }
              return normalized || solve.moves.length > 0;
            };
            const gyro = event.oldVersion < 2 && 'orientations' in solve;
            if (gyro) Reflect.deleteProperty(solve, 'orientations');
            if (update(solve) || gyro) recordings.put(solve);
            if (!solve.moves.length && event.oldVersion !== 6) continue;
            const summary = summaries.get(solve.id);
            summary.onsuccess = () => {
              const value = summary.result as Solve | undefined;
              if (!value) return;
              update(value);
              if (value.summary && solve.moves.length) value.summary.turns = count;
              summaries.put(value);
            };
            const cached = analysis.get(solve.id);
            cached.onsuccess = () => {
              const value = cached.result as ReturnType<typeof cachedAnalysis> | undefined;
              if (value && update(value)) analysis.put(value);
            };
          }
          if (batch.length === 500) next(batch.at(-1)!.id);
        };
      };
      next();
      metadata.put({ id: 'revision', value: newRevision() });
    }
  };
  request.onsuccess = () => { checkFluencyUpgrade(request.result); resolve(request.result); };
  request.onerror = () => reject(request.error ?? new Error('Cannot open local storage.'));
});

function checkFluencyUpgrade(db: IDBDatabase): void {
  if (typeof window === 'undefined' || typeof Worker === 'undefined' || fluencyUpgradeChecked || fluencyUpgradeActive) return;
  fluencyUpgradeChecked = true;
  const request = db.transaction('metadata').objectStore('metadata').get('fluency-version');
  request.onsuccess = () => {
    if ((request.result as { value?: number } | undefined)?.value === FLUENCY_VERSION) return;
    fluencyUpgradeActive = true;
    void import('../../../shared/workers/dataClient').then(client => client.dataTask({ type: 'upgrade-fluency' }).promise).then(result => {
      if ('analyzed' in result && result.analyzed) window.dispatchEvent(new CustomEvent('timer-solves-changed', { detail: { reanalyzed: true } }));
      if ('failed' in result && result.failed) console.error(`Fluency upgrade could not update ${result.failed} solves; it will retry after reloading.`);
    }).catch(error => console.error('Fluency upgrade failed; it will retry after reloading.', error)).finally(() => { fluencyUpgradeActive = false; });
  };
}
export function completeFluencyUpgrade(): Promise<void> {
  return withSolves('readwrite', (_store, tx) => { tx.objectStore('metadata').put({ id: 'fluency-version', value: FLUENCY_VERSION }); }, 'Cannot finish Fluency upgrade.');
}

async function withSolves<T>(mode: 'readonly' | 'readwrite', action: (store: IDBObjectStore, tx: IDBTransaction) => T, failure: string): Promise<T> {
  const db = await database();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(['solves', 'summaries', 'analysis', 'metadata'], mode);
      tx.onabort = tx.onerror = () => reject(tx.error ?? new Error(failure));
      try {
        const result = action(tx.objectStore('solves'), tx);
        tx.oncomplete = () => resolve(result);
      } catch (failure) { tx.abort(); reject(failure); }
    });
  } finally { db.close(); }
}
export function saveSolves(solves: Solve[], derivedOnly: boolean | 'reanalysis' = false, progress?: (saved: number, total: number) => void): Promise<void> {
  return withSolves('readwrite', (store, tx) => {
    let saved = 0;
    if (solves.some(solve => solve.fluency !== undefined && !hasCurrentFluency(solve))) {
      tx.objectStore('metadata').delete('fluency-version'); fluencyUpgradeChecked = false;
    }
    if (solves.length && derivedOnly !== true) tx.objectStore('metadata').put({ id: 'revision', value: newRevision() });
    solves.forEach(solve => {
    const summaries = tx.objectStore('summaries'), analysis = tx.objectStore('analysis');
    const put = (value: Solve) => {
      if (value.summary) throw new Error('A recording must be loaded before saving a solve.');
      normalizeStoredFluency(value);
      if (value.analysis && value.analysis.key !== analysisKey(value)) value.analysis = undefined;
      revisionOf(value, newRevision());
      const request = store.put({ ...value, revision: value.revision });
      if (progress) request.onsuccess = () => { if (++saved % 100 === 0 || saved === solves.length) progress(saved, solves.length); };
      summaries.put(solveSummary(value));
      if (value.analysis || value.imported) analysis.put(cachedAnalysis(value)); else analysis.delete(value.id);
    };
    if (!derivedOnly) {
      if (solve.summary) throw new Error('A recording must be loaded before saving a solve.');
      if (hasCurrentFluency(solve)) { put(solve); return; }
      const previous = store.get(solve.id);
      previous.onsuccess = () => {
        const stored = previous.result as Solve | undefined;
        if (stored?.fluency !== undefined && (solve.fluency === undefined || hasCurrentFluency(stored))) {
          solve.fluency = stored.fluency; solve.fluencyVersion = stored.fluencyVersion;
        }
        put(solve);
      };
      return;
    }
    const request = solve.revision && derivedOnly === true ? summaries.get(solve.id) : store.get(solve.id);
    request.onsuccess = () => {
      const current = request.result as Solve | undefined;
      if (!current || (solve.revision && derivedOnly === true ? current.revision !== solve.revision : analysisKey(current) !== solve.analysis?.key)) return;
      if (derivedOnly === 'reanalysis') put({ ...current, analysis: solve.analysis, cfop: solve.cfop ?? current.cfop, imported: solve.imported });
      else {
        analysis.put(cachedAnalysis({ ...solve, revision: current.revision }));
        if (current.summary && !current.summary.data && solve.analysis?.version === ANALYSIS_VERSION) {
          summaries.put({ ...current, summary: { ...current.summary, data: solveSummary(solve).summary?.data } });
          tx.objectStore('metadata').put({ id: 'summary-revision', value: newRevision() });
        }
      }
    };
    });
  }, 'Local save failed.');
}

function solveSummary(solve: Solve): Solve {
  const { version, appVersion, id, session, createdAt, device, scramble, startFacelets, duration, inspection, penalty, penaltyReason, dnfReason, status, reason, timingBasis, revision, crossOverride, fluency, fluencyVersion } = solve;
  const data = solve.imported ?? (solve.analysis?.version === ANALYSIS_VERSION ? solve.analysis.data : undefined);
  const original = solve.imported, derived = solve.analysis?.data;
  const csvFields = ['source', 'method', 'turns', 'tps', 'recognitionTime', 'executionTime', 'firstF2LPair'] as const;
  const stepFields = ['name', 'moves', 'case', 'time', 'recognitionTime', 'executionTime', 'turns', 'tps'] as const;
  const csvCompatible = !!original && (!derived || csvFields.every(field => Object.is(original[field], derived[field])) && original.steps.length === derived.steps.length
    && original.steps.every((step, index) => stepFields.every(field => Object.is(step[field], derived.steps[index][field]))));
  const csvCross = solve.cfop?.version === 1 && solve.cfop.key === cfopKey(solve) ? solve.cfop.cross : undefined;
  return { version, appVersion, id, session, createdAt, device, scramble, startFacelets, duration, inspection, penalty, penaltyReason, dnfReason, status, reason, timingBasis, crossOverride, ...(fluency === undefined ? {} : { fluency, fluencyVersion }), revision: revision ?? newRevision(),
    moves: [], summary: { turns: turns(solve), end: solveEndDate(solve).getTime(), imported: !!original, recorded: !!solve.moves.length, csvCompatible,
      exportId: original && (original.rawSourceId || original.id), csvCross, data: data && { source: data.source, rawSource: data.rawSource, rawSourceId: data.rawSourceId,
      method: data.method, crossColor: data.crossColor, isFullStep: data.isFullStep, isCorrupt: data.isCorrupt, inspectionTime: data.inspectionTime, firstF2LPair: data.firstF2LPair } } };
}
function cachedAnalysis(solve: Solve) {
  return { id: solve.id, session: solve.session, createdAt: solve.createdAt, revision: solve.revision, analysis: solve.analysis, imported: solve.analysis ? undefined : solve.imported, cfop: solve.cfop };
}
type SavedFluencyScores = {
  scores: Map<string, { fluency: number; revision?: string }>;
  previousRevision?: string;
  revision?: string;
};
export function saveFluencyScores(scores: { id: string; fluency: number }[]): Promise<SavedFluencyScores> {
  return withSolves('readwrite', (store, tx) => {
    const saved: SavedFluencyScores = { scores: new Map() }, pending = new Set<string>();
    const metadata = tx.objectStore('metadata'), revision = metadata.get('revision');
    revision.onsuccess = () => { saved.previousRevision = saved.revision = (revision.result as { value?: string } | undefined)?.value; };
    let changed = false;
    for (const score of scores) {
      if (!Number.isFinite(score.fluency) || pending.has(score.id)) continue;
      pending.add(score.id);
      const request = store.get(score.id);
      request.onsuccess = () => {
        const current = request.result as Solve | undefined;
        if (!current || current.status === 'active') return;
        if (hasCurrentFluency(current)) { saved.scores.set(current.id, { fluency: current.fluency!, revision: current.revision }); return; }
        const analysis = tx.objectStore('analysis'), requestCache = analysis.get(current.id);
        requestCache.onsuccess = () => {
          const cache = requestCache.result as ReturnType<typeof cachedAnalysis> | undefined;
          const fluency = clampFluency(score.fluency), value = { ...current, fluency, fluencyVersion: FLUENCY_VERSION, revision: newRevision() };
          if (cache && cache.revision === current.revision) {
            value.analysis = cache.analysis ?? value.analysis; value.cfop = cache.cfop ?? value.cfop;
          }
          store.put(value); tx.objectStore('summaries').put(solveSummary(value));
          if (value.analysis || value.imported) analysis.put(cachedAnalysis(value));
          else analysis.delete(value.id);
          saved.scores.set(value.id, { fluency, revision: value.revision });
          if (!changed) { saved.revision = newRevision(); metadata.put({ id: 'revision', value: saved.revision }); changed = true; }
        };
      };
    }
    return saved;
  }, 'Cannot save Fluency scores.');
}
async function cacheSummaries(solves: Solve[], revision?: string, scalarRevision?: string, session?: string): Promise<void> {
  if (typeof CompressionStream !== 'function' || typeof Blob.prototype.stream !== 'function') return;
  const blob = await encodeSummaries(solves), db = await database();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('metadata', 'readwrite'), store = tx.objectStore('metadata'), current = store.get('revision'), scalar = store.get('summary-revision');
      scalar.onsuccess = () => {
        if ((current.result as { value?: string } | undefined)?.value === revision && (scalar.result as { value?: string } | undefined)?.value === scalarRevision)
          store.put({ id: summaryCacheKey(session), revision, scalarRevision, blob });
      };
      tx.oncomplete = () => resolve(); tx.onabort = tx.onerror = () => reject(tx.error);
    });
  } finally { db.close(); }
}
export async function readSolveSummaries(session?: string, range?: [string, string]): Promise<Solve[]> {
  const db = await database();
  try {
    let after: string | undefined, complete = false;
    type Cached = { id?: string; revision?: string; scalarRevision?: string; blob: Blob };
    const [metadata, revision, scalarRevision, cached] = await new Promise<[{ after?: string; complete?: boolean } | undefined, string | undefined, string | undefined, Cached | undefined]>((resolve, reject) => {
      const tx = db.transaction('metadata'), store = tx.objectStore('metadata'), metadata = store.get('summaries'), revision = store.get('revision'), scalar = store.get('summary-revision'),
        scoped = store.get(summaryCacheKey(session)), global = session === undefined ? scoped : store.get(summaryCacheKey());
      tx.oncomplete = () => {
        const raw = (revision.result as { value?: string } | undefined)?.value, scalarRevision = (scalar.result as { value?: string } | undefined)?.value;
        const valid = (value: Cached | undefined) => value?.revision === raw && value?.scalarRevision === scalarRevision;
        const selected = scoped.result as Cached | undefined, all = global.result as Cached | undefined;
        resolve([metadata.result as { after?: string; complete?: boolean } | undefined, raw, scalarRevision, valid(selected) ? selected : valid(all) ? all : undefined]);
      };
      tx.onabort = tx.onerror = () => reject(tx.error);
    });
    if ((metadata?.complete || session !== undefined && cached?.id === summaryCacheKey(session)) && cached && typeof DecompressionStream === 'function') {
      try {
        const decoded = await decodeSummaries(cached.blob);
        const solves = session === undefined && !range ? decoded : decoded.filter(solve => (session === undefined || solve.session === session) && (!range || solve.createdAt >= range[0] && solve.createdAt <= range[1]));
        summaryVersions.set(solves, { revision, scalarRevision });
        if (session !== undefined && !range && cached.id !== summaryCacheKey(session))
          await cacheSummaries(solves, revision, scalarRevision, session).catch(error => console.error('Session history snapshot could not be saved.', error));
        return solves;
      } catch { /* Rebuild a damaged derived cache from the indexed scalar history. */ }
    }
    after = metadata?.after; complete = metadata?.complete ?? false;
    const scoped = !complete && session !== undefined;
    let scopeAfter: [string, string, string] | undefined;
    while (!complete) {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(['solves', 'summaries', 'analysis', 'metadata'], 'readwrite'), summaries = tx.objectStore('summaries');
        const raw = tx.objectStore('solves');
        const request = scoped ? raw.index('session').getAll(IDBKeyRange.bound(scopeAfter ?? [session], [session, []], scopeAfter !== undefined), 2000)
          : raw.getAll(after === undefined ? undefined : IDBKeyRange.lowerBound(after, true), 2000);
        request.onsuccess = () => {
          const items = request.result as Solve[];
          const last = items.at(-1);
          const backfill = (solve: Solve, existing?: Solve) => {
            if (existing?.summary?.data) return;
            const summary = solveSummary({ ...solve, revision: existing?.revision ?? solve.revision });
            summaries.put(summary);
            if (solve.analysis || solve.imported) tx.objectStore('analysis').put(cachedAnalysis({ ...solve, revision: summary.revision,
              analysis: solve.analysis?.key === analysisKey(solve) ? solve.analysis : undefined }));
          };
          if (last && !scoped) {
            const existing = summaries.getAll(IDBKeyRange.bound(items[0].id, last.id));
            existing.onsuccess = () => {
              const byId = new Map((existing.result as Solve[]).map(solve => [solve.id, solve]));
              for (const solve of items) backfill(solve, byId.get(solve.id));
            };
          } else if (last) {
            const count = summaries.count();
            count.onsuccess = () => {
              for (const solve of items) {
                if (!count.result) { backfill(solve); continue; }
                const existing = summaries.get(solve.id);
                existing.onsuccess = () => backfill(solve, existing.result as Solve | undefined);
              }
            };
          }
          if (scoped) { if (last) scopeAfter = [last.session, last.createdAt, last.id]; }
          else after = last?.id ?? after;
          complete = items.length < 2000;
          if (!scoped) tx.objectStore('metadata').put({ id: 'summaries', after, complete });
        };
        tx.oncomplete = () => resolve(); tx.onabort = tx.onerror = () => reject(tx.error);
      });
    }
    const result = await new Promise<{ solves: Solve[]; revision?: string; scalarRevision?: string }>((resolve, reject) => {
      const tx = db.transaction(['summaries', 'metadata']), store = tx.objectStore('summaries'), revision = tx.objectStore('metadata').get('revision'), scalar = tx.objectStore('metadata').get('summary-revision');
      const request = session === undefined ? store.index('date').getAll() : store.index('session').getAll(range
        ? IDBKeyRange.bound([session, range[0]], [session, range[1], []]) : IDBKeyRange.bound([session], [session, []]));
      tx.oncomplete = () => resolve({ solves: request.result as Solve[], revision: (revision.result as { value?: string } | undefined)?.value, scalarRevision: (scalar.result as { value?: string } | undefined)?.value });
      tx.onabort = tx.onerror = () => reject(tx.error);
    });
    summaryVersions.set(result.solves, result);
    if (!range) await cacheSummaries(result.solves, result.revision, result.scalarRevision, session).catch(error => console.error('History snapshot could not be saved.', error));
    return result.solves;
  } finally { db.close(); }
}
export function readSolves(batchSize?: number, summaries = false): Promise<Solve[]> {
  if (summaries) return readSolveSummaries();
  return withSolves('readonly', (store, tx) => {
    const solves: Solve[] = [];
    const caches = new Map<string, ReturnType<typeof cachedAnalysis>>();
    const restore = (solve: Solve) => { const cached = caches.get(solve.id); if (cached && (!solve.revision || cached.revision === solve.revision)) { solve.analysis = cached.analysis ?? solve.analysis; solve.cfop = cached.cfop ?? solve.cfop; } revisionOf(solve); };
    const cached = tx.objectStore('analysis').getAll();
    cached.onsuccess = () => { for (const item of cached.result as ReturnType<typeof cachedAnalysis>[]) caches.set(item.id, item); solves.forEach(restore); };
    const next = (after?: string) => {
      const request = store.getAll(after === undefined ? undefined : IDBKeyRange.lowerBound(after, true), batchSize);
      request.onsuccess = () => {
        const items = request.result as Solve[];
        for (const solve of items) { restore(solve); solves.push(solve); }
        if (batchSize && items.length === batchSize) next(items.at(-1)!.id);
      };
    };
    next();
    return solves;
  }, 'Cannot read local solves.');
}
export async function readSolveIds(): Promise<string[]> {
  const request = await withSolves('readonly', store => store.getAllKeys(), 'Cannot read local solve IDs.');
  return request.result as string[];
}
export async function readSolve(id: string): Promise<Solve | undefined> {
  const requests = await withSolves('readonly', (store, tx) => [store.get(id), tx.objectStore('analysis').get(id), tx.objectStore('summaries').get(id)], 'Cannot read local solve.');
  const solve = requests[0].result as Solve | undefined, cached = requests[1].result as ReturnType<typeof cachedAnalysis> | undefined, summary = requests[2].result as Solve | undefined;
  return solve && cached && cached.revision === (summary?.revision ?? solve.revision) ? { ...solve, revision: summary?.revision ?? solve.revision, analysis: cached.analysis ?? solve.analysis, cfop: cached.cfop ?? solve.cfop } : solve && { ...solve, revision: summary?.revision ?? solve.revision };
}
export async function readAnalysisSummaries(solves: Solve[]): Promise<Map<string, ReturnType<typeof cachedAnalysis>>> {
  return withSolves('readonly', (_store, tx) => {
    const result = new Map<string, ReturnType<typeof cachedAnalysis>>(), selected = new Map(solves.map(solve => [solve.id, solve.revision]));
    const sessions = new Map<string, [string, string]>();
    for (const solve of solves) {
      const bounds = sessions.get(solve.session);
      sessions.set(solve.session, bounds ? [bounds[0] < solve.createdAt ? bounds[0] : solve.createdAt, bounds[1] > solve.createdAt ? bounds[1] : solve.createdAt] : [solve.createdAt, solve.createdAt]);
    }
    for (const [session, [start, end]] of sessions) {
      const request = tx.objectStore('analysis').index('session').getAll(IDBKeyRange.bound([session, start], [session, end, []]));
      request.onsuccess = () => {
        for (const cached of request.result as ReturnType<typeof cachedAnalysis>[]) if (selected.has(cached.id) && selected.get(cached.id) === cached.revision) result.set(cached.id, cached);
      };
    }
    return result;
  }, 'Cannot read cached analysis.');
}
export async function analysisContext(session: string, signature?: string): Promise<string | undefined> {
      const db = await database();
      try {
        return await new Promise<string | undefined>((resolve, reject) => {
          const tx = db.transaction('metadata', signature === undefined ? 'readonly' : 'readwrite');
          const store = tx.objectStore('metadata'), id = `mistakes:${session}`;
          const request = signature === undefined ? store.get(id) : store.put({ id, signature });
          tx.oncomplete = () => resolve(signature ?? (request.result as { signature?: string } | undefined)?.signature);
          tx.onabort = tx.onerror = () => reject(tx.error);
        });
      } finally { db.close(); }
    }
export async function readAnalysisSnapshot(key: string, reusable?: { revision?: string; solves: AnalysisSolve[] }): Promise<{ revision?: string; context?: string; solves?: AnalysisSolve[] }> {
  const db = await database();
  try {
    const [revision, cached] = await new Promise<[{ value?: string } | undefined, { revision?: string; context?: string; chunks: Blob[] } | undefined]>((resolve, reject) => {
      const tx = db.transaction('metadata'), store = tx.objectStore('metadata'), revision = store.get('revision'), cached = store.get(`analysis:${ANALYSIS_VERSION}:7:${key}`);
      tx.oncomplete = () => resolve([revision.result as { value?: string } | undefined, cached.result as { revision?: string; context?: string; chunks: Blob[] } | undefined]);
      tx.onabort = tx.onerror = () => reject(tx.error);
    });
    if (reusable && reusable.revision === revision?.value) return { revision: revision?.value, solves: reusable.solves };
    if (cached && cached.revision === revision?.value && typeof DecompressionStream === 'function') {
      try { return { revision: revision?.value, context: cached.context, solves: await decodeAnalysis(cached.chunks) }; }
      catch { return { revision: revision?.value }; }
    }
    return { revision: revision?.value };
  } finally { db.close(); }
}
export async function feedbackCache(solve: Solve, value?: { revision?: string; analysis: AnalysisSolve }, ids?: string[]): Promise<{ revision?: string; analysis?: AnalysisSolve }> {
  const db = await database();
  try {
    return await new Promise<{ revision?: string; analysis?: AnalysisSolve }>((resolve, reject) => {
      const tx = db.transaction('metadata', value ? 'readwrite' : 'readonly'), store = tx.objectStore('metadata'), revision = store.get('revision');
      const request = store.get(`feedback:${solve.id}`), key = `${ANALYSIS_VERSION}:8:${analysisKey(solve)}:${JSON.stringify(ids?.slice().sort() ?? null)}`;
      let result: { revision?: string; analysis?: AnalysisSolve } = {};
      request.onsuccess = () => {
        const current = (revision.result as { value?: string } | undefined)?.value;
        const cached = request.result as { revision?: string; key: string; analysis: AnalysisSolve } | undefined;
        result = { revision: current };
        if (value && value.revision === current) store.put({ id: `feedback:${solve.id}`, key, ...value });
        else if (!value && cached?.revision === current && cached?.key === key) result.analysis = cached.analysis;
      };
      tx.oncomplete = () => resolve(result); tx.onabort = tx.onerror = () => reject(tx.error);
    });
  } finally { db.close(); }
}
export async function saveAnalysisSnapshot(key: string, revision: string | undefined, solves: AnalysisSolve[], context?: string): Promise<void> {
  if (typeof CompressionStream !== 'function' || typeof Blob.prototype.stream !== 'function') return;
  const chunks = await encodeAnalysis(solves), db = await database();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('metadata', 'readwrite'), store = tx.objectStore('metadata'), request = store.get('revision');
      request.onsuccess = () => { if ((request.result as { value?: string } | undefined)?.value === revision) store.put({ id: `analysis:${ANALYSIS_VERSION}:7:${key}`, revision, context, chunks }); };
      tx.oncomplete = () => resolve(); tx.onabort = tx.onerror = () => reject(tx.error);
    });
  } finally { db.close(); }
}
export async function readSelectedSummaries(ids: string[]): Promise<Solve[]> {
  const result = await withSolves('readonly', (_store, tx) => {
    const result: Solve[] = [];
    for (const id of new Set(ids)) { const request = tx.objectStore('summaries').get(id); request.onsuccess = () => { if (request.result) result.push(request.result as Solve); }; }
    return result;
  }, 'Cannot read selected solve summaries.');
  return result.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
export function readSelectedSolves(ids: string[], restoreCFOP = false): Promise<Map<string, Solve>> {
  return withSolves('readonly', (store, tx) => {
    const result = new Map<string, Solve>();
    for (const id of new Set(ids)) {
      const request = store.get(id);
      request.onsuccess = () => {
        if (!request.result) return;
        const summary = tx.objectStore('summaries').get(id), cached = restoreCFOP ? tx.objectStore('analysis').get(id) : undefined;
        const restore = () => {
          const solve = { ...request.result as Solve, revision: (summary.result as Solve | undefined)?.revision ?? (request.result as Solve).revision };
          const analysis = cached?.result as ReturnType<typeof cachedAnalysis> | undefined, key = restoreCFOP ? cfopKey(solve) : undefined;
          if (restoreCFOP && !(solve.cfop?.version === 1 && solve.cfop.key === key) && analysis?.revision === solve.revision
            && analysis?.cfop?.version === 1 && analysis.cfop.key === key) solve.cfop = analysis.cfop;
          result.set(id, solve);
        };
        if (cached) cached.onsuccess = restore; else summary.onsuccess = restore;
      };
    }
    return result;
  }, 'Cannot read selected solves.');
}
export async function readSessionNames(): Promise<string[]> {
  const records = await withSolves('readonly', (_store, tx) => {
    const records: Solve[] = [], index = tx.objectStore('solves').index('session'), request = index.openKeyCursor();
    request.onsuccess = () => {
      const cursor = request.result; if (!cursor) return;
      const name = (cursor.key as string[])[0], latest = index.openCursor(IDBKeyRange.bound([name], [name, []]), 'prev');
      latest.onsuccess = () => {
        const cursor = latest.result; if (!cursor) return;
        const solve = cursor.value as Solve; if (solve.status === 'active') { cursor.continue(); return; }
        const ties = index.getAll(IDBKeyRange.bound([name, solve.createdAt], [name, solve.createdAt, []]));
        ties.onsuccess = () => { const first = (ties.result as Solve[]).find(solve => solve.status !== 'active'); if (first) records.push(first); };
      };
      cursor.continue([name, []]);
    };
    return records;
  }, 'Cannot read local sessions.');
  return records.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).map(solve => solve.session);
}
export async function readLatestSolve(): Promise<Solve | undefined> {
  const result = await withSolves('readonly', store => {
    const result: { solve?: Solve } = {}, index = store.index('date'), request = index.openCursor(undefined, 'prev');
    request.onsuccess = () => {
      const cursor = request.result; if (!cursor) return;
      const solve = cursor.value as Solve; if (solve.status === 'active') { cursor.continue(); return; }
      const ties = index.getAll(IDBKeyRange.bound([solve.createdAt], [solve.createdAt, []]));
      ties.onsuccess = () => { result.solve = (ties.result as Solve[]).find(solve => solve.status !== 'active'); };
    }; return result;
  }, 'Cannot read latest solve.');
  return result.solve ? readSolve(result.solve.id) : undefined;
}
export async function recoverLocalSolves(cube: Cube, current?: (id: string) => boolean, compact = false, session?: string): Promise<Solve[]> {
  const solves = compact && session !== undefined ? await readSolveSummaries(session) : await readSolves(100, compact);
  const active = (compact ? (await withSolves('readonly', store => store.index('status').getAll('active'), 'Cannot recover active solves.')).result as Solve[] : solves)
    .filter(solve => solve.status === 'active' && !current?.(solve.id));
  if (!active.length) return solves;
  const recovered = validateBackupData(backupData(active), cube);
  await saveSolves(recovered);
  const byId = new Map(recovered.map(solve => [solve.id, solve]));
  return solves.map(solve => byId.has(solve.id) ? compact ? solveSummary(byId.get(solve.id)!) : byId.get(solve.id)! : solve);
}

export async function deleteSolve(id: string): Promise<void> {
  await withSolves('readwrite', (store, tx) => { store.delete(id); tx.objectStore('summaries').delete(id); tx.objectStore('analysis').delete(id); tx.objectStore('metadata').put({ id: 'revision', value: newRevision() }); }, 'Cannot delete local solve.');
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('timer-solve-deleted', { detail: id }));
}

export async function updateSession(ids: string[], name: string | null): Promise<void> {
  if (!ids.length) return;
  await withSolves('readwrite', (store, tx) => { tx.objectStore('metadata').put({ id: 'revision', value: newRevision() }); ids.forEach(id => {
    if (name === null) { store.delete(id); tx.objectStore('summaries').delete(id); tx.objectStore('analysis').delete(id); return; }
    const request = store.get(id);
    request.onsuccess = () => {
      if (request.result) {
        const solve = { ...request.result as Solve, session: name, revision: newRevision() };
        store.put(solve); tx.objectStore('summaries').put(solveSummary(solve)); tx.objectStore('analysis').delete(id);
      }
    };
  }); }, 'Session changes could not be saved.');
  if (name === null && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('timer-solve-deleted', { detail: ids }));
  }
}

const finite = (n: number): boolean => typeof n === 'number' && Number.isFinite(n);
const text = (s: string, max = 1000): boolean => typeof s === 'string' && s.length <= max;
const solveTextFields = [['id', 100], ['device', 200], ['createdAt', 100], ['scramble', 1000], ['startFacelets', 54], ['reason', 1000]] as const;

// Compact tuples retain the raw data without repeating field names per sample.
type BackupTurn = [move: string, elapsed: number, hostTime: number, localTimestamp: number | null, cubeTimestamp: number | null, serial?: number];
type BackupSolve = Omit<Solve, 'moves' | 'analysis' | 'cfop'> & { moves: BackupTurn[] };
export type BackupEnvelope = { format: string; solves: { id: string }[] };

function unpackSolve(solve: BackupSolve): Solve {
  if (!solve || typeof solve !== 'object' || !Array.isArray(solve.moves)) throw new Error('Invalid solve record in backup.');
  return {
    ...solve,
    moves: solve.moves.map(turn => {
      if (!Array.isArray(turn) || (turn.length !== 5 && turn.length !== 6)) throw new Error('Invalid move timeline.');
      const [move, elapsed, hostTime, localTimestamp, cubeTimestamp, serial] = turn;
      return { move, elapsed, hostTime, localTimestamp, cubeTimestamp, ...(turn.length === 6 ? { serial } : {}) };
    }),
  };
}

export const validateBackup = (json: string, cube: Cube): Solve[] => validateBackupData(JSON.parse(json) as BackupEnvelope, cube);
export function validateBackupData(value: BackupEnvelope, cube: Cube, options: { allowUnsolvedFinish?: boolean } = {}): Solve[] {
  const backup = value as { format: 'timer-v1'; solves: Solve[] } | { format: 'timer-v2'; solves: BackupSolve[] };
  if (!backup || typeof backup !== 'object' || !['timer-v1', 'timer-v2'].includes(backup.format) || !Array.isArray(backup.solves)) throw new Error('Not a Timer JSON backup.');
  const solves = backup.format === 'timer-v2' ? backup.solves.map(unpackSolve) : backup.solves.map(solve => ({ ...solve }));
  const ids = new Set<string>();
  const transformations = new Map<string, KTransformation>();
  const apply = (pattern: KPattern, algorithm: string): KPattern => {
    let transformation = transformations.get(algorithm);
    if (!transformation) {
      transformation = cube.puzzle.algToTransformation(algorithm);
      if (transformations.size >= 256) transformations.delete(transformations.keys().next().value!);
      transformations.set(algorithm, transformation);
    }
    return pattern.applyTransformation(transformation);
  };
  return solves.map(solve => {
    if (!solve || typeof solve !== 'object' || solve.version !== 1 ||
        !solveTextFields.every(([key, max]) => text(solve[key], max)) || !solve.id || ids.has(solve.id) ||
        !text(solve.session, / - (Acubemy|Cubeast)$/.test(solve.session) ? 110 : 100) ||
        (solve.appVersion !== undefined && !text(solve.appVersion, 100)) ||
        !Number.isFinite(Date.parse(solve.createdAt)) ||
        (!solve.imported && (!movesOf(solve.scramble).length || movesOf(solve.scramble).some(move => !isMove(move)))) ||
        !finite(solve.duration) || solve.duration < 0 ||
        (solve.inspection !== undefined && (!finite(solve.inspection) || solve.inspection < 0)) ||
        (solve.fluency !== undefined && !finite(solve.fluency)) ||
        (solve.fluencyVersion !== undefined && (!Number.isInteger(solve.fluencyVersion) || solve.fluencyVersion <= 0)) ||
        (solve.penalty !== undefined && (!finite(solve.penalty) || solve.penalty <= 0)) ||
        (solve.penaltyReason !== undefined && (!text(solve.penaltyReason, 100) || !solve.penalty)) ||
        (solve.dnfReason !== undefined && (!['solve interrupted', 'solve aborted', 'inspection', 'manual'].includes(solve.dnfReason) ||
          solve.status === 'complete' || (solve.status === 'active' && solve.dnfReason !== 'inspection'))) ||
        !['active', 'complete', 'incomplete'].includes(solve.status) ||
        !['host', 'device-fit'].includes(solve.timingBasis) ||
        (solve.crossOverride !== undefined && (!Number.isInteger(solve.crossOverride) || solve.crossOverride < 0 || solve.crossOverride > 5)) ||
        !Array.isArray(solve.moves)) throw new Error('Invalid solve record in backup.');
    const reasons = getPenaltyReasons(solve);
    if (reasons.some(reason => !['over-turn', 'inspection', 'Under-inspected', 'manual'].includes(reason)) || new Set(reasons).size !== reasons.length ||
        reasons.length * 2000 !== (solve.penalty ?? 0)) throw new Error('Invalid solve record in backup.');
    ids.add(solve.id);
    // Older backups may contain caches; derive them lazily from the preserved recording/source.
    delete solve.analysis; delete solve.cfop;
    if (solve.imported && !validImported(solve)) throw new Error('Invalid imported solve record in backup.');
    normalizeStoredFluency(solve);
    if (solve.imported && !solve.moves.length) return { ...solve };
    const pattern = cube.parse(solve.startFacelets);
    if (!cube.equals(pattern, apply(cube.solved(), solve.scramble))) throw new Error('Solve start does not match its scramble.');
    solve.moves.forEach((move, i) => {
      if (!move || typeof move !== 'object' || !text(move.move, 3) || !isMove(move.move) ||
          !finite(move.hostTime) || !finite(move.elapsed) || move.elapsed < 0 ||
          (move.localTimestamp !== null && !finite(move.localTimestamp)) ||
          (move.cubeTimestamp !== null && !finite(move.cubeTimestamp)) ||
          (move.serial !== undefined && (!Number.isInteger(move.serial) || move.serial < 0)) ||
          (i === 0 ? !solve.imported && move.elapsed !== 0 : move.elapsed < solve.moves[i - 1].elapsed) ||
          (solve.imported && move.elapsed > solve.duration + 1)) throw new Error('Invalid move timeline.');
    });
    const requireSolvedFinish = !options.allowUnsolvedFinish && (solve.status === 'complete' || solve.dnfReason === 'manual');
    if (requireSolvedFinish && (!solve.moves.length || !cube.isSolved(apply(pattern, solve.moves.map(move => move.move).join(' '))))) throw new Error('Completed solve does not end solved.');
    const restored: Solve = solve.status === 'active' ? { ...solve, status: 'incomplete', reason: 'Interrupted attempt recovered from backup.', dnfReason: solve.dnfReason ?? 'solve interrupted' } : { ...solve };
    Reflect.deleteProperty(restored, 'orientations');
    if (restored.penalty === 2000) restored.penaltyReason ??= 'over-turn';
    if (restored.status === 'incomplete') restored.dnfReason = getDnfReason(restored);
    return restored;
  });
}

export const backupData = (solves: Solve[]) => ({
  format: 'timer-v2',
  solves: solves.map(({ version, appVersion, id, session, createdAt, device, scramble, startFacelets, duration, inspection, penalty, penaltyReason, dnfReason, status, reason, timingBasis, moves, imported, crossOverride, fluency, fluencyVersion }): BackupSolve => {
    const solve: BackupSolve = { version, appVersion, id, session, createdAt, device, scramble, startFacelets, duration, inspection, penalty, penaltyReason, dnfReason, status, reason, timingBasis, imported: imported && { ...imported }, crossOverride, ...(fluency === undefined ? {} : { fluency, fluencyVersion }),
    moves: moves.map(({ move, elapsed, hostTime, localTimestamp, cubeTimestamp, serial }): BackupTurn =>
      serial === undefined ? [move, elapsed, hostTime, localTimestamp, cubeTimestamp] : [move, elapsed, hostTime, localTimestamp, cubeTimestamp, serial]),
    };
    normalizeStoredFluency(solve);
    return solve;
  }),
});
export const backupJSON = (solves: Solve[], settings?: Record<string, string | null | undefined>): string =>
  JSON.stringify({ ...backupData(solves), ...(settings === undefined ? {} : { settings }) });
export const recordTime = (milliseconds: number): number => Number((milliseconds / 1000).toFixed(3));
const improves = (time: number, best: number | null): boolean => best === null || recordTime(time) < recordTime(best);
const averageValue = (solve: Solve): number => solve.status === 'complete' ? solveTime(solve) : Infinity;
const averageResult = (time: number | null): number | 'DNF' | null => time === Infinity ? 'DNF' : time;
function earliestBest(values: number[]): number {
  let best = 0, bestTime = Infinity;
  values.forEach((value, index) => {
    // A full displayed millisecond of separation cannot become a tie after rounding.
    if (value / 1000 > bestTime + .001) return;
    const time = recordTime(value);
    // History is newest-first; equal displayed times belong to the older result.
    if (time <= bestTime) { best = index; bestTime = time; }
  });
  return best;
}
function rollingAverages(values: number[], count: number): { current: number | null; best: number | null; bestStart: number } {
  if (values.length < count || count < 3) return { current: null, best: null, bestStart: 0 };
  const averages = movingAverages(values, count);
  const bestStart = earliestBest(averages);
  return { current: averages[0], best: averages[bestStart], bestStart };
}
const recordAverages = new WeakMap<Solve[], { values: number[]; windows: Map<number, ReturnType<typeof rollingAverages>> }>();
const chronologicalDates = new WeakMap<Solve, { source: string; value: number }>();
function chronologicalDate(solve: Solve): number {
  const cached = chronologicalDates.get(solve);
  if (cached && cached.source === solve.createdAt) return cached.value;
  const value = Date.parse(solve.createdAt); chronologicalDates.set(solve, { source: solve.createdAt, value }); return value;
}
export const average = (solves: Solve[], count: number): number | 'DNF' | null => averageResult(rollingAverages(solves.filter(s => s.status !== 'active').slice(0, count).map(averageValue), count).current);
export function numberedSolves(solves: Solve[]): { solve: Solve; number: number }[] {
  return solves.filter(solve => solve.status !== 'active').map(solve => ({ solve, date: chronologicalDate(solve) }))
    .sort((a, b) => a.date - b.date || a.solve.id.localeCompare(b.solve.id))
    .map(({ solve }, index) => ({ solve, number: index + 1 }));
}
export function averageDetails(solves: Solve[], count: number, best = false): {
  time: number | 'DNF'; solves: { solve: Solve; trimmed: 'best' | 'worst' | null }[];
} | null {
  const finished = solves.filter(solve => solve.status !== 'active' && (!best || solve.session !== 'Retries'));
  const values = (best ? finished : finished.slice(0, count)).map(averageValue), cached = best ? recordAverages.get(solves) : undefined;
  const unchanged = cached && cached.values.length === values.length && values.every((value, index) => Object.is(value, cached.values[index]));
  const stats = unchanged ? cached.windows.get(count) ?? rollingAverages(values, count) : rollingAverages(values, count);
  if (stats.current === null) return null;
  const start = best ? stats.bestStart : 0, window = finished.slice(start, start + count);
  const ranked = window.map((solve, index) => ({ index, time: averageValue(solve) })).sort((a, b) => a.time - b.time || a.index - b.index);
  const trim = Math.ceil(count / 20), trimmed = new Map<number, 'best' | 'worst'>();
  ranked.slice(0, trim).forEach(item => trimmed.set(item.index, 'best'));
  ranked.slice(-trim).forEach(item => trimmed.set(item.index, 'worst'));
  return {
    time: average(window, count)!,
    solves: window.map((solve, index) => ({ solve, trimmed: trimmed.get(index) ?? null })).reverse(),
  };
}
export function sessionStats(solves: Solve[]): { name: string; current: number | 'DNF' | null; best: number | 'DNF' | null }[] {
  const finished = solves.filter(s => s.status !== 'active'), values = finished.map(averageValue);
  const records = finished.every(solve => solve.session !== 'Retries') ? values : finished.filter(solve => solve.session !== 'Retries').map(averageValue);
  const { statistics, windows } = sessionStatsFromValues(values, records);
  recordAverages.set(solves, { values: records, windows });
  return statistics;
}
export function sessionStatsFromValues(values: number[], records = values) {
  const windows = new Map<number, ReturnType<typeof rollingAverages>>();
  const statistics: ReturnType<typeof sessionStats> = [
    { name: 'Single', current: averageResult(values[0] ?? null), best: averageResult(records.length ? records[earliestBest(records)] : null) },
    ...[5, 12, 100, 1000].map(count => {
      const window = rollingAverages(values, count), record = records === values ? window : rollingAverages(records, count);
      windows.set(count, record);
      return { name: `Ao${count}`, current: averageResult(window.current), best: averageResult(record.best) };
    }),
  ];
  return { statistics, windows };
}
export function cacheSessionStats(solves: Solve[], stats: ReturnType<typeof sessionStatsFromValues>): void {
  recordAverages.set(solves, { values: solves.map(averageValue), windows: stats.windows });
}
export function newPersonalBests(previous: Solve[], solve: Solve): { name: string; time: number }[] {
  if (solve.status === 'active' || solve.session === 'Retries') return [];
  const session = previous.filter(item => item.session !== 'Retries' && item.id !== solve.id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const before = sessionStats(session), finished = [solve, ...session.filter(item => item.status !== 'active')];
  const current = [solve.status === 'complete' ? solveTime(solve) : 'DNF', ...[5, 12, 100, 1000].map(count => average(finished.slice(0, count), count))];
  return before.flatMap((stat, i) => {
    const time = current[i];
    return typeof time === 'number' && improves(time, typeof stat.best === 'number' ? stat.best : null) ? [{ name: stat.name, time }] : [];
  });
}
export function personalBestNotifications(records: ReturnType<typeof newPersonalBests>, shown: Set<string>, settings = defaultPbNotifications): ReturnType<typeof newPersonalBests> {
  return records.filter(record => {
    const mode = settings[record.name as keyof typeof settings];
    if (!mode || mode === 'off' || mode === 'daily' && shown.has(record.name)) return false;
    shown.add(record.name);
    return true;
  });
}
export function dailyStreak(solves: Solve[], date = new Date()): { current: number; best: number; hasToday: boolean } {
  const today = calendarDay(date), days = solves.filter(solve => solve.status !== 'active').map(solve => calendarDay(solveEndDate(solve)));
  const { current, best } = streakWindows(days, today);
  return { current: current.length, best: best.length, hasToday: days.includes(today) };
}
export function dailyStreakNotification(previous: Solve[], solve: Solve): { current: number; label: string } | null {
  if (solve.status === 'active' || solve.session === 'Retries') return null;
  const today = calendarDay(solveEndDate(solve)), history = previous.filter(item => item.id !== solve.id && item.status !== 'active' && item.session !== 'Retries');
  for (const target of STREAK_TARGETS) {
    const qualifies = (item: Solve) => target === Infinity || item.status === 'complete' && solveTime(item) < target * 1000;
    if (!qualifies(solve) || history.some(item => calendarDay(solveEndDate(item)) === today && qualifies(item))) continue;
    const { current } = streakWindows([...history.filter(qualifies).map(item => calendarDay(solveEndDate(item))), today], today);
    return { current: current.length, label: streakLabel(target) };
  }
  return null;
}
export function dailyStreakSolves(previous: Solve[], solve: Solve, label: string): Solve[] {
  const target = (STREAK_TARGETS.find(target => streakLabel(target) === label) ?? 0) * 1000;
  const eligible = [...previous.filter(item => item.id !== solve.id), solve].filter(item => item.status !== 'active' && item.session !== 'Retries' &&
    (target === Infinity || item.status === 'complete' && solveTime(item) < target));
  const { current } = streakWindows(eligible.map(item => calendarDay(solveEndDate(item))), calendarDay(solveEndDate(solve)));
  const best = new Map<number, Solve>();
  for (const item of eligible) {
    const day = calendarDay(solveEndDate(item)), previous = best.get(day);
    if (current.includes(day) && (!previous || averageValue(item) < averageValue(previous))) best.set(day, item);
  }
  return [...best].sort(([a], [b]) => a - b).map(([, solve]) => solve);
}
export const turns = (solve: Solve): number => solve.moves.length ? solve.moves.reduce((n, move) => n + (move.move.includes('2') ? 2 : 1), 0) : solve.summary?.turns ?? solve.imported?.turns ?? 0;
export { formatMilliseconds as formatTime } from '../../../shared/display';

const cubeastColumns = 'id,date,dnf,time,solving_method,device_name,device_model,device_color_scheme,user,one_turn_away_two_second_penalty,inspection_two_second_penalty,inspection_time,timer_time,missing_turn,solution,timer,description,session_name,session_ruleset,scramble,scramble_provider,ruleset,share_views,share_likes,share_comments,analysis_version,solution_rotation,pickup_time,putdown_time,solving_time,slice_turns,face_turns,quarter_turns,turns_per_second,total_recognition_time,total_execution_time,turns_after_solution,steps_skipped'.split(',').concat(
  Array.from({ length: 9 }, (_, i) => 'name,moves,recorded_moves,skipped,has_turns,time,recognition_time,execution_time,cumulative_time,slice_turns,face_turns,quarter_turns,turns_per_second'.split(',').map(field => `step_${i}_${field}`)).flat(),
  Array.from({ length: 9 }, (_, i) => `step_${i}_case`),
  'first_f2l_pair', 'manual_two_second_penalty', 'under_inspected_two_second_penalty', 'penalty_reason', 'dnf_reason', 'cuberplus_version', 'solve_end_date', 'cuberplus_source',
);
const csvCell = (value: string | number | boolean | null): string => typeof value !== 'string' ? String(value) : /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
const csvIndexes = new Map(cubeastColumns.map((field, index) => [field, index]));
const importedStepFields = ['name', 'moves', 'case', 'time', 'recognition_time', 'execution_time', 'cumulative_time', 'slice_turns', 'face_turns', 'quarter_turns', 'turns_per_second', 'skipped', 'has_turns'];
const importedStepIndexes = Array.from({ length: 9 }, (_, i) => importedStepFields.map(field => csvIndexes.get(`step_${i}_${field}`)!));
function importedCSVRow(solve: Solve, cross: number | null, data: NonNullable<Solve['imported']> | AnalysisSolve = solve.imported!, exportId = data.rawSourceId || data.id): string {
  const penalties = getPenaltyReasons(solve), duration = Math.round(solve.duration), count = turns(solve);
  const row = new Array<string>(cubeastColumns.length);
  const fields = {
    id: exportId, cuberplus_version: solve.appVersion ?? '', cuberplus_source: data.source,
    date: new Date(solve.createdAt).toISOString().slice(0, 19).replace('T', ' ') + ' UTC', solve_end_date: solveEndDate(solve).toISOString(),
    dnf: solve.status !== 'complete', time: Math.round(solveTime(solve)), timer_time: duration, solving_time: duration,
    one_turn_away_two_second_penalty: penalties.includes('over-turn'), inspection_two_second_penalty: penalties.includes('inspection'),
    manual_two_second_penalty: penalties.includes('manual'), under_inspected_two_second_penalty: penalties.includes('Under-inspected'),
    penalty_reason: penalties.join(', '), dnf_reason: solve.status === 'incomplete' ? getDnfReason(solve) : '',
    inspection_time: solve.inspection === undefined ? '' : Math.round(solve.inspection),
    device_name: solve.device, session_name: solve.session, scramble: solve.scramble, scramble_provider: 'random_state',
    solution: solve.moves.map((move, i) => `${move.move}[${Math.round(elapsedAt(solve, i + 1))}]`).join(' '),
    timer: 'cube', solving_method: data.method, solution_rotation: cross === null ? '' : ['DB', 'LU', 'BU', 'UF', 'RU', 'FU'][cross],
    description: solve.reason, first_f2l_pair: data.firstF2LPair ?? '', slice_turns: count, face_turns: count,
    quarter_turns: count, turns_per_second: solve.duration > 0 ? count * 1000 / solve.duration : 0, total_recognition_time: data.recognitionTime * 1000,
    total_execution_time: data.executionTime * 1000,
  };
  for (const field in fields) row[csvIndexes.get(field)!] = csvCell(fields[field as keyof typeof fields] ?? '');
  let cumulative = 0, skipped = 0;
  visitExportSteps(data, (name, moves, caseName, time, turns, tps, recognition, execution, i) => {
    if (!time && !turns) skipped++;
    if (i >= importedStepIndexes.length) return;
    cumulative += time * 1000;
    const values = [name, moves, caseName, time * 1000, recognition * 1000, execution * 1000,
      cumulative, turns, turns, turns, tps, !time && !turns, turns > 0];
    for (let field = 0; field < values.length; field++) row[importedStepIndexes[i][field]] = csvCell(values[field] ?? '');
  });
  row[csvIndexes.get('steps_skipped')!] = String(skipped);
  return row.join(',');
}
const importedFrames = new Map<string, ReturnType<typeof analyzeCFOP>>();
export function cubeastCSV(solves: Solve[], cube: Cube, onFrame?: (solve: Solve, cross: number | null) => void): string {
  return [cubeastColumns.join(','), ...cubeastRows(solves, cube, onFrame), ''].join('\r\n');
}
function cubeastRows(solves: Solve[], cube: Cube, onFrame?: (solve: Solve, cross: number | null) => void): string[] {
  return solves.filter(solve => solve.status !== 'active').map(solve => {
    const duration = solve.status === 'complete' ? Math.round(solve.duration) : '', penalties = getPenaltyReasons(solve);
    const key = cfopKey(solve), frameKey = `${key}:${solve.dnfReason}:${solve.cfop?.version === 1 && solve.cfop.key === key ? solve.cfop.cross : ''}`, cached = solve.imported && !solve.moves.length ? importedFrames.get(frameKey) : undefined;
    const analysis = cached ?? analyzeCFOP(solve, cube);
    if (solve.imported && !solve.moves.length) {
      if (cached) importedFrames.delete(frameKey);
      else if (importedFrames.size >= 1024) importedFrames.delete(importedFrames.keys().next().value!);
      importedFrames.set(frameKey, analysis);
    }
    onFrame?.(solve, analysis.cross);
    if (solve.imported) return importedCSVRow(solve, analysis.cross);
    const frame = cfopFrame(cube, analysis.cross ?? 3);
    const values: Record<string, string | number | boolean> = {
      id: solve.id, cuberplus_version: solve.appVersion ?? '', date: new Date(solve.createdAt).toISOString().slice(0, 19).replace('T', ' ') + ' UTC',
      solve_end_date: solveEndDate(solve).toISOString(),
      dnf: solve.status !== 'complete', time: solve.status === 'complete' ? Math.round(solveTime(solve)) : '', timer_time: duration, solving_time: duration,
      one_turn_away_two_second_penalty: penalties.includes('over-turn'), inspection_two_second_penalty: penalties.includes('inspection'),
      manual_two_second_penalty: penalties.includes('manual'), penalty_reason: penalties.join(', '), dnf_reason: solve.status === 'incomplete' ? getDnfReason(solve) : '',
      under_inspected_two_second_penalty: penalties.includes('Under-inspected'),
      inspection_time: solve.inspection === undefined ? '' : Math.round(solve.inspection),
      device_name: solve.device, session_name: solve.session, scramble: solve.scramble, scramble_provider: 'random_state',
      first_f2l_pair: f2lPair(analysis.pairs[0], analysis.cross),
      solution: solve.moves.map((move, i) => `${move.move}[${Math.round(elapsedAt(solve, i + 1))}]`).join(' '),
      timer: 'cube', solving_method: 'CFOP', solution_rotation: analysis.cross === null ? '' : ['DB', 'LU', 'BU', 'UF', 'RU', 'FU'][analysis.cross], description: solve.reason, slice_turns: solve.moves.length, face_turns: solve.moves.length,
      quarter_turns: turns(solve), turns_per_second: solve.duration > 0 ? (solve.moves.length * 1000 / solve.duration).toFixed(2) : '',
    };
    CFOP_STEPS.forEach((name, i) => {
      const start = analysis.ends[i - 1] ?? 0, end = analysis.ends[i];
      values[`step_${i}_name`] = name; if (end === undefined) return;
      const moves = solve.moves.slice(start, end), { end: cumulative, time, recognition, execution } = cfopTiming(solve, analysis.ends, i);
      const step: Record<string, string | number | boolean> = {
        moves: moves.map(move => frame(move.move)).join(' '), recorded_moves: moves.map((move, j) => `${frame(move.move)}[${Math.round(elapsedAt(solve, start + j + 1))}]`).join(' '),
        case: analysis.cases[i], skipped: start === end, has_turns: moves.length > 0, time, cumulative_time: cumulative,
        recognition_time: recognition, execution_time: execution, slice_turns: moves.length, face_turns: moves.length,
        quarter_turns: turns({ ...solve, moves }), turns_per_second: time > 0 ? (moves.length * 1000 / time).toFixed(2) : '',
      };
      Object.entries(step).forEach(([field, value]) => { values[`step_${i}_${field}`] = value; });
    });
    values['steps_skipped'] = analysis.ends.filter((end, i) => end === (analysis.ends[i - 1] ?? 0)).length;
    values['total_recognition_time'] = analysis.ends.reduce((sum, _, i) => sum + Number(values[`step_${i}_recognition_time`]), 0);
    values['total_execution_time'] = analysis.ends.reduce((sum, _, i) => sum + Number(values[`step_${i}_execution_time`]), 0);
    return cubeastColumns.map(column => csvCell(values[column] ?? '')).join(',');
  });
}
async function readCSVFallback(summaries: Solve[], required: Set<string>, revision?: string): Promise<Map<string, Solve> | undefined> {
  return withSolves('readonly', (store, tx) => {
    const result = new Map<string, Solve>();
    const checked: { recordings?: Map<string, Solve> } = {};
    const current = tx.objectStore('metadata').get('revision');
    current.onsuccess = () => { if ((current.result as { value?: string } | undefined)?.value === revision) checked.recordings = result; };
    const versions = new Map(summaries.filter(solve => required.has(solve.id)).map(solve => [solve.id, solve.revision]));
    const put = (solve: Solve) => {
      if (!versions.has(solve.id)) return;
      solve.revision = versions.get(solve.id) ?? solve.revision;
      const key = cfopKey(solve);
      if (solve.cfop?.version === 1 && solve.cfop.key === key) { result.set(solve.id, solve); return; }
      const request = tx.objectStore('analysis').get(solve.id);
      request.onsuccess = () => {
        const cached = request.result as ReturnType<typeof cachedAnalysis> | undefined;
        if (cached?.revision === solve.revision && cached?.cfop?.version === 1 && cached.cfop.key === key) solve.cfop = cached.cfop;
        result.set(solve.id, solve);
      };
    };
    // Adjacent fallback IDs can be loaded in one request without scanning cached-only recordings.
    const ids = summaries.map(solve => solve.id).sort();
    for (let i = 0; i < ids.length;) {
      if (!required.has(ids[i])) { i++; continue; }
      let end = i + 1;
      while (end < ids.length && end - i < 1000 && required.has(ids[end])) end++;
      if (end > i + 1) {
        const request = store.getAll(IDBKeyRange.bound(ids[i], ids[end - 1]));
        request.onsuccess = () => { for (const solve of request.result as Solve[]) put(solve); };
      } else {
        const request = store.get(ids[i]);
        request.onsuccess = () => { if (request.result) put(request.result as Solve); };
      }
      i = end;
    }
    return checked;
  }, 'Cannot read CSV recordings.').then(checked => checked.recordings);
}
async function cachedCSV(summaries: Solve[], cube: Cube, overlays: Solve[]): Promise<Blob | undefined> {
  const versions = summaryVersions.get(summaries), finished = summaries.filter(solve => solve.status !== 'active');
  if (!versions || finished.some(solve => solve.summary?.imported === undefined || solve.summary.recorded === undefined || solve.summary.csvCompatible === undefined
    || solve.summary.imported && solve.summary.exportId === undefined)) return;
  const snapshot = await readAnalysisSnapshot(JSON.stringify([0, []]));
  if (!snapshot.solves || snapshot.revision !== versions.revision) return;
  const analyses = new Map(snapshot.solves.map(solve => [solve.id, solve]));
  const reusable = (solve: Solve) => !!solve.summary?.imported && !solve.summary.recorded && !!solve.summary.csvCompatible && analyses.has(solve.id);
  const replaced = new Map(overlays.map(solve => [solve.id, solve]));
  const required = new Set(finished.filter(solve => !replaced.has(solve.id) && !reusable(solve)).map(solve => solve.id));
  const raw = await readCSVFallback(summaries, required, versions.revision);
  if (!raw || raw.size !== required.size) return;
  const summaryById = new Map(summaries.map(solve => [solve.id, solve.summary!])); let updated = false;
  const ordered = [...finished.filter(solve => !replaced.has(solve.id)), ...replaced.values()].filter(solve => solve.status !== 'active').sort((a, b) => b.createdAt.localeCompare(a.createdAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const header = cubeastColumns.join(',') + '\r\n', chunks: string[] = [header];
  for (let offset = 0; offset < ordered.length; offset += 2000) {
    const batch = ordered.slice(offset, offset + 2000), cached: AnalysisSolve[] = [], recordings: Solve[] = [], positions: number[] = [];
    const rows = batch.map((solve, position) => {
      const summary = solve.summary;
      if (!replaced.has(solve.id) && reusable(solve) && summary?.csvCross !== undefined)
        return importedCSVRow(solve, summary.csvCross, analyses.get(solve.id), summary.exportId);
      let recording = replaced.has(solve.id) ? solve : raw.get(solve.id);
      if (!recording) {
      const data = analyses.get(solve.id)!, summary = solve.summary!;
      cached.push(data);
      recording = { ...solve, summary: undefined, moves: [], imported: { ...data, id: summary.exportId!,
        rawSourceId: summary.exportId, date: solve.createdAt, endDate: new Date(summary.end).toISOString() } };
      if (summary.csvCross !== undefined) recording.cfop = { version: 1, key: cfopKey(recording), cross: summary.csvCross, ends: [], cases: [], pairs: [null, null, null, null] };
      }
      recordings.push(recording); positions.push(position); return '';
    });
    const encoded = cubeastRows(recordings, cube, (solve, cross) => {
      const summary = summaryById.get(solve.id);
      if (summary && !replaced.has(solve.id) && summary.csvCross === undefined) { summary.csvCross = cross; updated = true; }
    });
    encoded.forEach((row, index) => { rows[positions[index]] = row; });
    chunks.push(rows.join('\r\n') + '\r\n');
    cached.forEach(solve => { solve.steps = []; });
  }
  if (updated) await cacheSummaries(summaries, versions.revision, versions.scalarRevision).catch(error => console.error('Export frames could not be saved.', error));
  return new Blob(chunks, { type: 'text/csv;charset=utf-8' });
}

export async function exportStoredSolves(format: 'csv' | 'json', cube: Cube, overlays: Solve[] = [], settings?: Record<string, string | null | undefined>): Promise<Blob> {
  if (format === 'json' && overlays.some(solve => !hasCurrentFluency(solve))) {
    const stored = new Map((await readSelectedSummaries(overlays.filter(solve => !hasCurrentFluency(solve)).map(solve => solve.id))).filter(hasCurrentFluency).map(solve => [solve.id, solve]));
    overlays = overlays.map(solve => !hasCurrentFluency(solve) && stored.has(solve.id) ? { ...solve, fluency: stored.get(solve.id)!.fluency, fluencyVersion: stored.get(solve.id)!.fluencyVersion } : solve);
  }
  const summaries = format === 'csv' ? await readSolveSummaries() : [], versions = summaryVersions.get(summaries), byId = new Map(summaries.map(solve => [solve.id, solve.revision]));
  if (format === 'csv') { const cached = await cachedCSV(summaries, cube, overlays); if (cached) return cached; }
  const compact: Solve[] = [], crosses = new Map<string, number | null>(), batchSize = 2000;
  const chunks: string[] = [], remaining = new Map(overlays.map(solve => [solve.id, solve])), replaced = new Set(remaining.keys());
  const compareIds = (a: Solve, b: Solve) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  const encode = (items: Solve[]) => {
    items.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || compareIds(a, b));
    return format === 'csv' ? cubeastCSV(items, cube, (solve, cross) => { if (!replaced.has(solve.id)) crosses.set(solve.id, cross); }).slice(cubeastColumns.join(',').length + 2) : JSON.stringify(backupData(items).solves).slice(1, -1);
  };
  let date: string | undefined, parts: string[] = [];
  const flush = () => { if (parts.length) chunks.push(parts.join(format === 'csv' ? '' : ',')); parts = []; };
  const serialize = (items: Solve[]) => {
    if (!items.length) return;
    items.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || compareIds(a, b));
    let first = 0;
    while (first < items.length && items[first].createdAt === date) first++;
    if (first) parts.push(encode(items.slice(0, first)));
    if (first === items.length) return;
    flush(); date = items.at(-1)!.createdAt;
    let last = items.length - 1; while (last > first && items[last - 1].createdAt === date) last--;
    if (last > first) chunks.push(encode(items.slice(first, last)));
    parts.push(encode(items.slice(last)));
  };
  await withSolves('readonly', (store, tx) => {
    const current = tx.objectStore('metadata').get('revision');
    const next = (after?: IDBValidKey) => {
      const request = store.index('date').getAll(after === undefined ? undefined : IDBKeyRange.lowerBound(after, true), batchSize);
      request.onsuccess = () => {
        const raw = request.result as Solve[], items = raw.filter(solve => !replaced.has(solve.id));
        if (format === 'csv' && versions?.revision === (current.result as { value?: string } | undefined)?.value)
          compact.push(...raw.map(solve => solveSummary({ ...solve, revision: byId.get(solve.id) ?? solve.revision })));
        const last = raw.at(-1);
        for (const solve of remaining.values()) if (!last || solve.createdAt < last.createdAt || solve.createdAt === last.createdAt && compareIds(solve, last) <= 0) { items.push(solve); remaining.delete(solve.id); }
        serialize(items);
        if (raw.length === batchSize) next([last!.createdAt, last!.id]); else serialize([...remaining.values()]);
      };
    };
    next();
  }, 'Cannot export local solves.');
  flush(); chunks.reverse();
  for (const solve of compact) if (crosses.has(solve.id)) solve.summary!.csvCross = crosses.get(solve.id);
  if (format === 'csv' && compact.length === summaries.length)
    await cacheSummaries(compact, versions?.revision, versions?.scalarRevision).catch(error => console.error('Export history snapshot could not be saved.', error));
  return new Blob(format === 'csv' ? [cubeastColumns.join(',') + '\r\n', ...chunks] :
    ['{"format":"timer-v2","solves":[', chunks.filter(Boolean).join(','), ']', settings === undefined ? '}' : `,"settings":${JSON.stringify(settings)}}`],
  { type: format === 'csv' ? 'text/csv;charset=utf-8' : 'application/json' });
}
