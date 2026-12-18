import { getStep, StepName, type Solve } from '../../smartcubeanalyzer/src/Models/Types';
import { parseCsv } from '../../smartcubeanalyzer/src/Data/CsvParser';
import { markMistakes } from '../../smartcubeanalyzer/src/Analysis/MistakeAnalysis';
import { CalculateWindowSize } from '../../smartcubeanalyzer/src/Helpers/CubeHelpers';
import type { Solve as TimerSolve } from '../../timer/src/Core/engine';
import type { sessionStatsFromValues } from '../../timer/src/Data/storage';
import { latestSolves } from '../statistics/recent';
import { cachedCases } from '../../timer/src/Data/analysisSnapshot';
import type { AlgorithmCase } from '../../src/database/algorithms';
import type { AlgorithmUse } from '../../timer/src/Analysis/favoriteAlgorithms';

export type DataProgress = { processed: number; total: number; analyzed: number; skipped: number; failed: number; remainingMs: number | null; saved?: number; savingTotal?: number };
export type DataTask = { type: 'replay-analysis'; solve: TimerSolve } | { type: 'algorithms'; solve: TimerSolve; catalog: AlgorithmCase[] } | { type: 'fluency'; solves: (TimerSolve | Solve)[] } | { type: 'timeline'; solves: TimerSolve[] } | { type: 'session-stats'; values: Float64Array } | { type: 'preview'; id: string } | { type: 'local-mistakes'; solve: TimerSolve; ids?: string[]; range?: [string, string]; overlays?: TimerSolve[] } | { type: 'export'; format: 'csv' | 'json'; solves: TimerSolve[]; settings?: Record<string, string | null | undefined> } | ({ type: 'parse'; solveLimit?: number; sessions?: string[]; resident?: boolean } & ({ csv: string } | { file: File })) | { type: 'local'; solveLimit?: number; sessions?: string[]; resident?: boolean; reuse?: boolean } | { type: 'import'; files: File[] } | { type: 'reanalyze'; onlyMissingFluency?: boolean } |
  { type: 'upgrade-fluency' } | { type: 'feedback'; solves: TimerSolve[] } | { type: 'mistakes'; ids: string[]; present: string[]; solve: TimerSolve };
export type DataResult = { algorithms: AlgorithmUse[] } | { scores: [string, number | null][] } | { averages: (number | undefined)[] } | { sessionStats: ReturnType<typeof sessionStatsFromValues> } | { blob: Blob } | { solves: Solve[] } | { unchanged: true } | { added: number; duplicates: number } | DataProgress | { analysis?: Solve };
const feedback = new Map<string, Solve>();
export let residentSolves: Solve[] = [];
const sessions = new Map<string, { revisions: string; solves: Solve[] }>();
export function removeResidentSolves(ids: string[]): void {
  const removed = new Set(ids); sessions.clear();
  residentSolves = residentSolves.filter(solve => !removed.has(solve.id) || solve.source !== 'timer' && !solve.id.startsWith(`${solve.source}:`));
}
let revision = 0, latest: { key: string; solves: Solve[] } | undefined;
let replaySnapshot: { revision?: string; solves: Solve[] } | undefined;
export async function runDataTask(task: DataTask, progress: (value: DataProgress) => void = () => {}): Promise<DataResult> {
  if (task.type === 'replay-analysis') {
    const { persistReplayAnalysis } = await import('../../timer/src/Analysis/analysis');
    await persistReplayAnalysis(task.solve, await (await import('../../timer/src/Core/puzzle')).loadCube());
    return {};
  }
  if (task.type === 'algorithms') {
    if (!task.solve.moves.length) return { algorithms: [] };
    const { usedAlgorithms } = await import('../../timer/src/Analysis/favoriteAlgorithms');
    return { algorithms: usedAlgorithms(task.solve, await (await import('../../timer/src/Core/puzzle')).loadCube(), task.catalog) };
  }
  if (task.type === 'fluency') {
    const { solveAnalysis, persistAnalysis } = await import('../../timer/src/Analysis/analysis');
    const { readSelectedSolves } = await import('../../timer/src/Data/storage');
    const { fluencyScores, hasCurrentFluency, hasFluencyData } = await import('../statistics/fluency');
    const ids = task.solves.flatMap(solve => !hasCurrentFluency(solve) &&
      ('startFacelets' in solve ? !!solve.summary : !hasFluencyData(solve)) ? [solve.id] : []);
    const stored = ids.length ? await readSelectedSolves(ids) : new Map<string, TimerSolve>();
    const cube = stored.size || task.solves.some(solve => 'startFacelets' in solve) ? await (await import('../../timer/src/Core/puzzle')).loadCube() : undefined;
    const recordings: TimerSolve[] = [], analyses = task.solves.flatMap(original => {
      const solve = stored.get(original.id) ?? original;
      if ('summary' in solve && solve.summary || 'status' in solve && solve.status === 'active') return [];
      try {
        if (!('startFacelets' in solve)) return [solve];
        const analysis = solveAnalysis(solve, cube!); recordings.push(solve); return [analysis];
      }
      catch { return []; }
    });
    if (recordings.length) await persistAnalysis(recordings, analyses);
    return { scores: [...fluencyScores(analyses)].map(([solve, score]) => [solve.id, score]) };
  }
  if (task.type === 'session-stats') {
    const { sessionStatsFromValues } = await import('../../timer/src/Data/storage');
    return { sessionStats: sessionStatsFromValues(Array.from(task.values)) };
  }
  if (task.type === 'timeline') {
    const { readSelectedSolves } = await import('../../timer/src/Data/storage');
    const { timelineAverages } = await import('../../timer/src/Analysis/cfop');
    const stored = await readSelectedSolves(task.solves.filter(solve => solve.summary).map(solve => solve.id), true);
    return { averages: timelineAverages(task.solves.flatMap(solve => solve.summary ? stored.get(solve.id) ?? [] : solve),
      await (await import('../../timer/src/Core/puzzle')).loadCube()) };
  }
  if (task.type === 'preview') return { analysis: residentSolves.find(solve => solve.id === task.id) };
  if (task.type === 'local-mistakes') {
    const { readSolveSummaries, readSelectedSummaries, readAnalysisSummaries, readSelectedSolves, readSolve, readAnalysisSnapshot, analysisContext, feedbackCache } = await import('../../timer/src/Data/storage');
    const { solveAnalysis, persistAnalysis, analysisKey, ANALYSIS_VERSION } = await import('../../timer/src/Analysis/analysis');
    const { importedAnalysis } = await import('../../timer/src/Data/csvImport');
    const feedback = await feedbackCache(task.solve, undefined, task.ids);
    if (feedback.analysis && !task.overlays?.length) return { analysis: feedback.analysis };
    const selectedIds = task.ids && new Set(task.ids);
    if (!task.overlays?.length && (!task.ids || task.ids.length > 2500)) {
      if (replaySnapshot?.revision !== feedback.revision) replaySnapshot = undefined;
      if (!replaySnapshot) {
        const snapshot = await readAnalysisSnapshot(JSON.stringify([0, []]));
        if (snapshot.solves) replaySnapshot = { revision: snapshot.revision, solves: snapshot.solves };
      }
      if (replaySnapshot) {
        const context = replaySnapshot.solves.filter(solve => solve.session === task.solve.session && (!selectedIds || selectedIds.has(solve.id))
          && (!task.range || solve.date.getTime() >= Date.parse(task.range[0]) && solve.date.getTime() <= Date.parse(task.range[1])));
        const analysis = context.find(solve => solve.id === task.solve.id), stored = analysis && await readSolve(task.solve.id);
        if (analysis && (!selectedIds || context.length === selectedIds.size) && stored && analysisKey(stored) === analysisKey(task.solve)) {
          markMistakes(context, 100, true, new Set([task.solve.id]));
          await feedbackCache(task.solve, { revision: feedback.revision, analysis }, task.ids).catch(error => console.error('Replay feedback cache could not be saved.', error));
          return { analysis };
        }
      }
    }
    const storedSummaries = task.ids && task.ids.length <= 2500 ? await readSelectedSummaries(task.ids) : await readSolveSummaries(task.solve.session, task.range);
    const summaries = [...new Map([...storedSummaries.filter(solve => !selectedIds || selectedIds.has(solve.id)),
      ...task.overlays ?? []].map(solve => [solve.id, solve])).values()].filter(solve => solve.status !== 'active');
    const revisions = summaries.map(solve => `${solve.id}:${solve.summary ? solve.revision : analysisKey(solve)}`).join('|');
    let context = sessions.get(task.solve.session);
    if (context?.revisions !== revisions) {
      const revisionsById = new Map(summaries.map(solve => [solve.id, solve.revision]));
      const byId = new Map(residentSolves.filter(solve => solve.session === task.solve.session && solve.steps.length && solve.revision === revisionsById.get(solve.id)).map(solve => [solve.id, { ...solve }]));
      const absent = summaries.filter(solve => !byId.has(solve.id)), cached = await readAnalysisSummaries(absent);
      const missing = absent.filter(solve => !cached.get(solve.id)?.imported && cached.get(solve.id)?.analysis?.version !== ANALYSIS_VERSION);
      const raw = await readSelectedSolves(missing.map(solve => solve.id)), cube = missing.length ? await (await import('../../timer/src/Core/puzzle')).loadCube() : undefined;
      task.overlays?.forEach(solve => raw.set(solve.id, solve));
      const computed: TimerSolve[] = [];
      for (const solve of absent) {
        const cache = cached.get(solve.id), data = cache?.analysis?.version === ANALYSIS_VERSION ? cache.analysis.data : cache?.imported, recording = raw.get(solve.id);
        if (data) byId.set(solve.id, { ...data, id: solve.id, time: (solve.duration + (solve.status === 'complete' ? solve.penalty ?? 0 : 0)) / 1000, date: new Date(solve.createdAt), endDate: data.endDate ? new Date(data.endDate) : undefined, session: solve.session, dnf: solve.status !== 'complete' });
        else if (recording) { const analysis = recording.imported ? importedAnalysis(recording) : solveAnalysis(recording, cube!); byId.set(solve.id, analysis); computed.push(recording); }
      }
      context = { revisions, solves: summaries.flatMap(solve => byId.get(solve.id) ?? []).sort((a, b) => a.date.getTime() - b.date.getTime()) };
      const prepared = await analysisContext(task.solve.session) === revisions;
      markMistakes(context.solves, 100, prepared, new Set([task.solve.id])); sessions.set(task.solve.session, context);
      if (!prepared) {
        const snapshots = summaries.map(solve => {
          const cache = cached.get(solve.id);
          return raw.get(solve.id) ?? { ...solve, imported: cache?.imported, analysis: cache?.analysis };
        });
        void persistAnalysis(snapshots, context.solves).then(() => analysisContext(task.solve.session, revisions)).catch(error => console.error('Replay analysis cache could not be saved.', error));
      } else if (computed.length) void persistAnalysis(computed, context.solves).catch(error => console.error('Replay analysis cache could not be saved.', error));
    }
    let analysis = context.solves.find(solve => solve.id === task.solve.id);
    const stored = await readSolve(task.solve.id);
    const changed = !stored || analysisKey(stored) !== analysisKey(task.solve);
    if (!analysis || changed || analysis.time !== (task.solve.duration + (task.solve.status === 'complete' ? task.solve.penalty ?? 0 : 0)) / 1000) {
      analysis = task.solve.imported ? importedAnalysis(task.solve) : solveAnalysis(task.solve, await (await import('../../timer/src/Core/puzzle')).loadCube());
      context.solves = context.solves.filter(solve => solve.id !== task.solve.id);
      context.solves.push(analysis); context.solves.sort((a, b) => a.date.getTime() - b.date.getTime()); markMistakes(context.solves, 100, false, new Set([task.solve.id]));
      sessions.delete(task.solve.session);
    }
    if (!changed) {
      void persistAnalysis([task.solve], [analysis]).catch(error => console.error('Replay analysis cache could not be saved.', error));
      if (!task.overlays?.length) await feedbackCache(task.solve, { revision: feedback.revision, analysis }, task.ids).catch(error => console.error('Replay feedback cache could not be saved.', error));
    }
    return { analysis };
  }
  if (task.type === 'export') {
    const { exportStoredSolves } = await import('../../timer/src/Data/storage');
    return { blob: await exportStoredSolves(task.format, await (await import('../../timer/src/Core/puzzle')).loadCube(), task.solves, task.settings) };
  }
  if (task.type === 'feedback' || task.type === 'mistakes') {
    const { solveAnalysis, persistAnalysis } = await import('../../timer/src/Analysis/analysis');
    if (task.type === 'feedback') {
      const { importedAnalysis } = await import('../../timer/src/Data/csvImport');
      const cube = await (await import('../../timer/src/Core/puzzle')).loadCube();
      for (const solve of task.solves) {
        const analysis = solve.imported ? importedAnalysis(solve) : solveAnalysis(solve, cube);
        analysis.recording = undefined; feedback.set(solve.id, analysis);
      }
      const native = task.solves.filter(solve => !solve.imported);
      if (native.length) await (await import('../../timer/src/Data/storage')).saveSolves(native, true);
      revision++; return {};
    }
    const present = new Set(task.present);
    for (const id of feedback.keys()) if (!present.has(id)) feedback.delete(id);
    task.ids.sort();
    const key = `${revision}:${JSON.stringify(task.ids)}`;
    if (latest?.key !== key) {
      const solves = task.ids.map(id => feedback.get(id)!).sort((a, b) => a.date.getTime() - b.date.getTime());
      latest = { key, solves: markMistakes(solves, 100) };
    }
    const analysis = feedback.get(task.solve.id)!;
    await persistAnalysis([task.solve], [analysis]);
    return { analysis };
  }
  if (task.type === 'upgrade-fluency') {
    const result = await (await import('../../timer/src/Analysis/analysis')).calculateMissingFluency(progress, true);
    if (!result.failed) await (await import('../../timer/src/Data/storage')).completeFluencyUpgrade();
    return result;
  }
  if (task.type === 'reanalyze') {
    const analysis = await import('../../timer/src/Analysis/analysis');
    return task.onlyMissingFluency ? analysis.calculateMissingFluency(progress) : analysis.reanalyzeAllSolves(progress);
  }
  if (task.type === 'import') return (await import('../../timer/src/Data/csvImport')).importSolveCSVs(task.files, progress);
  const solves = task.type === 'parse' ? parseCsv('csv' in task ? task.csv : await task.file.text(), ',', true) : await (await import('../../timer/src/Analysis/analyzer-data')).readLocalAnalysis(task.solveLimit, task.sessions, task.resident);
  if (task.type === 'local' && task.resident && task.reuse && solves === residentSolves) return { unchanged: true };
  if (task.type === 'parse') {
    const { FLUENCY_VERSION, fluencyScores } = await import('../statistics/fluency');
    for (const [solve, fluency] of fluencyScores(solves)) if (fluency != null) { solve.fluency = fluency; solve.fluencyVersion = FLUENCY_VERSION; }
  }
  solves.sort((a, b) => a.date.getTime() - b.date.getTime());
  const recent = task.resident && task.type === 'local' ? [] : latestSolves(solves.filter(solve => !task.sessions?.length || task.sessions.includes(solve.session || 'Default')), task.solveLimit ?? 0, solve => solve.date.getTime()), selected = new Set(task.resident ? [] : recent);
  if (task.type === 'parse' && !task.resident) markMistakes(recent, CalculateWindowSize(recent.length));
  residentSolves = solves;
  return { solves: solves.map(solve => { const cases = cachedCases(solve); return task.resident ? { id: solve.id, time: solve.time, date: solve.date, endDate: solve.endDate, session: solve.session,
    source: solve.source, rawSource: solve.rawSource, rawSourceId: solve.rawSourceId, revision: solve.revision, dnf: solve.dnf, isCorrupt: solve.isCorrupt,
    method: solve.method, scramble: solve.scramble, crossColor: solve.crossColor, turns: solve.turns, tps: solve.tps, inspectionTime: solve.inspectionTime, isFullStep: solve.isFullStep, fluency: solve.fluency, fluencyVersion: solve.fluencyVersion,
    firstF2LPair: solve.firstF2LPair, ollCase: cases ? cases.oll : getStep(solve, StepName.OLL)?.case, pllCase: cases ? cases.pll : getStep(solve, StepName.PLL)?.case,
    isMistake: false, recognitionTime: solve.recognitionTime, executionTime: solve.executionTime, preAufTime: solve.preAufTime, postAufTime: solve.postAufTime, steps: [] }
    : selected.has(solve) || task.type === 'parse' ? solve : { ...solve, steps: solve.steps.map(step => ({ ...step, moves: '' })), recording: undefined, mistakes: undefined }; }) };
}
