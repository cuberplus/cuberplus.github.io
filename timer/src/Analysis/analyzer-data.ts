import { cubeastCSV, readSolves, readSolveSummaries, readAnalysisSummaries, readSelectedSolves, readAnalysisSnapshot, saveAnalysisSnapshot, saveFluencyScores, turns } from '../Data/storage';
import { loadCube } from '../Core/puzzle';
import { ANALYSIS_VERSION, persistAnalysis, recordAnalysis, solveAnalysis } from './analysis';
import { markMistakes } from '../../../smartcubeanalyzer/src/Analysis/MistakeAnalysis';
import { CalculateWindowSize } from '../../../smartcubeanalyzer/src/Helpers/CubeHelpers';
import { latestSolves } from '../../../shared/statistics/recent';
import { preparedDatasets } from '../../../smartcubeanalyzer/src/Analysis/filterData';
import { FLUENCY_VERSION, fluencyScores, hasCurrentFluency, hasFluencyData } from '../../../shared/statistics/fluency';
import { importedAnalysis } from '../Data/csvImport';

export async function readTimerData(): Promise<string> {
  const solves = (await readSolves()).filter(solve => !solve.imported);
  return solves.some(solve => solve.status !== 'active') ? cubeastCSV(solves, await loadCube()) : '';
}
let snapshotInput: { key: string; revision?: string } | undefined;
let reusable: { key: string; revision?: string; solves: Parameters<typeof saveAnalysisSnapshot>[2] } | undefined;
export async function cacheLocalAnalysis(solves: Parameters<typeof saveAnalysisSnapshot>[2]): Promise<void> {
  if (snapshotInput) { const { key, revision } = snapshotInput; snapshotInput = undefined; await saveAnalysisSnapshot(key, revision, solves, preparedDatasets.get(solves)); }
}

export async function readLocalAnalysis(solveLimit = 0, sessions?: string[], resident = false) {
  const finish = async (solves: Parameters<typeof saveAnalysisSnapshot>[2]) => {
    const absent = solves.filter(solve => solve.source !== 'timer' && !hasCurrentFluency(solve) && !hasFluencyData(solve));
    const stored = await readSelectedSolves(absent.map(solve => solve.id));
    const scoring = solves.map(solve => {
      const raw = stored.get(solve.id);
      return raw?.imported ? importedAnalysis(raw) : solve;
    });
    const scores = fluencyScores(scoring), missing = solves.flatMap((solve, index) => {
      const fluency = scores.get(scoring[index]);
      return !hasCurrentFluency(solve) && fluency != null ? [{ id: solve.id, fluency }] : [];
    });
    if (missing.length) {
      const saved = await saveFluencyScores(missing);
      for (const solve of solves) {
        const value = saved.scores.get(solve.id);
        if (value) { solve.fluency = value.fluency; solve.fluencyVersion = FLUENCY_VERSION; solve.revision = value.revision; }
      }
      if (saved.previousRevision === snapshot.revision) {
        if (reusable?.solves === solves) reusable.revision = saved.revision;
        if (snapshotInput?.key === key && snapshotInput.revision === saved.previousRevision) snapshotInput.revision = saved.revision;
      }
    }
    if (!resident) for (const solve of solves) Reflect.deleteProperty(solve, 'revision');
    return solves;
  };
  const key = JSON.stringify([solveLimit, sessions?.slice().sort() ?? []]), snapshot = await readAnalysisSnapshot(key, resident && reusable?.key === key ? reusable : undefined);
  snapshotInput = resident && !snapshot.solves ? { key, revision: snapshot.revision } : undefined;
  if (snapshot.solves) {
    if (snapshot.context) preparedDatasets.set(snapshot.solves, snapshot.context);
    if (resident) reusable = { key, revision: snapshot.revision, solves: snapshot.solves };
    return finish(snapshot.solves);
  }
  const solves = (await readSolveSummaries()).filter(solve => solve.status !== 'active');
  if (!solves.length) return [];
  const recent = latestSolves(solves.filter(solve => solveLimit && solves.length <= solveLimit || !sessions?.length || sessions.includes(solve.session || 'Default')), solveLimit, solve => Date.parse(solve.createdAt)), selected = new Set(recent);
  const caches = await readAnalysisSummaries(recent);
  const missing = recent.filter(solve => !caches.get(solve.id)?.imported && caches.get(solve.id)?.analysis?.version !== ANALYSIS_VERSION);
  const raw = await readSelectedSolves(missing.map(solve => solve.id)), cube = missing.length ? await loadCube() : undefined;
  const prepared = recent.map(solve => { const cached = caches.get(solve.id); return raw.get(solve.id) ?? { ...solve, imported: cached?.imported, analysis: cached?.analysis, cfop: cached?.cfop }; });
  const records = prepared.map(solve => {
    const data = solve.analysis?.data ?? solve.imported;
    return data ? { ...data, turns: turns(solve), tps: solve.duration > 0 ? turns(solve) * 1000 / solve.duration : 0,
      ...(solve.fluency === undefined ? {} : { fluency: solve.fluency, fluencyVersion: solve.fluencyVersion }), id: solve.id, revision: solve.revision, date: new Date(solve.createdAt), endDate: data.endDate ? new Date(data.endDate) : undefined, time: (solve.duration + (solve.status === 'complete' ? solve.penalty ?? 0 : 0)) / 1000, session: solve.session, dnf: solve.status !== 'complete', recording: undefined }
      : { ...solveAnalysis(solve, cube!), revision: solve.revision };
  });
  if (!resident) markMistakes(records, CalculateWindowSize(records.length));
  void persistAnalysis(prepared, records).catch(error => console.error('Analysis cache could not be saved.', error));
  const result = [...solves.filter(solve => !selected.has(solve)).map(recordAnalysis), ...records].sort((a, b) => a.date.getTime() - b.date.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  if (resident) reusable = { key, revision: snapshot.revision, solves: result };
  return finish(result);
}
