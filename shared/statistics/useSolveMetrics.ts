import { useContext, useEffect, useMemo, useState } from 'react';
import { SettingsContext } from '../navigation';
import type { Cube } from '../../timer/src/Core/puzzle';
import type { Solve as TimerSolve } from '../../timer/src/Core/engine';
import type { Solve as AnalyzerSolve } from '../../smartcubeanalyzer/src/Models/Types';
import { clampFluency, fluencyScores, hasCurrentFluency } from './fluency';

export type MetricSolve = TimerSolve | AnalyzerSolve;
export function endsUnsolved(solve: MetricSolve, cube: Cube): boolean {
  try {
    if ('startFacelets' in solve) return solve.moves.length > 0
      ? !cube.isSolved(cube.parse(solve.startFacelets).applyAlg(solve.moves.map(move => move.move).join(' ')))
      : !solve.imported && !solve.summary && !cube.isSolved(cube.parse(solve.startFacelets));
    return !!solve.recording?.solution && !cube.isSolved(cube.solved().applyAlg(solve.scramble)
      .applyAlg(solve.recording.solution.replace(/\[[^\]]*\]/g, '')));
  } catch { return true; }
}
export function useSolveMetrics<T>(solves: T[], options: { fluency?: boolean; highlight?: boolean } = {}) {
  const settings = useContext(SettingsContext);
  const showFluency = settings.showFluency && options.fluency !== false, highlight = settings.highlightUnsolved && options.highlight !== false;
  const [cube, setCube] = useState<Cube>();
  const [analyze, setAnalyze] = useState<typeof import('../../timer/src/Analysis/analysis').solveAnalysis>();
  const [recordings, setRecordings] = useState(new Map<string, TimerSolve>());
  const [savedScores, setSavedScores] = useState(new Map<string, number>());
  const [checkedScores, setCheckedScores] = useState(new Set<string>());
  const needsFluency = showFluency && solves.some(value => {
    if (!value || typeof value !== 'object' || !('scramble' in value)) return false;
    const solve = value as T & MetricSolve;
    if ('status' in solve && solve.status === 'active') return false;
    return !hasCurrentFluency(solve) && !savedScores.has(solve.id) && !hasCurrentFluency(recordings.get(solve.id) ?? {});
  });
  const needsCube = (needsFluency || highlight) && solves.some(value => {
    if (!value || typeof value !== 'object' || !('scramble' in value)) return false;
    const original = value as T & MetricSolve, solve = recordings.get(original.id) ?? original;
    return 'startFacelets' in solve ? !solve.summary && (solve.moves.length > 0 || !solve.imported) : !!solve.recording?.solution;
  });
  const needsAnalysis = needsFluency && solves.some(value => value && typeof value === 'object' && 'startFacelets' in value);
  const scoresLoaded = !needsFluency || solves.every(value => {
    if (!value || typeof value !== 'object' || !('scramble' in value)) return true;
    const solve = value as T & MetricSolve;
    return hasCurrentFluency(solve) || savedScores.has(solve.id) || checkedScores.has(solve.id) || 'status' in solve && solve.status === 'active';
  });
  useEffect(() => {
    if (!needsFluency || scoresLoaded) return;
    const ids = solves.flatMap(value => {
      if (!value || typeof value !== 'object' || !('scramble' in value)) return [];
      const solve = value as T & MetricSolve;
      return !hasCurrentFluency(solve) && !savedScores.has(solve.id) && !checkedScores.has(solve.id) ? [solve.id] : [];
    });
    let active = true;
    void import('../../timer/src/Data/storage').then(module => module.readSelectedSummaries(ids)).then(stored => {
      if (!active) return;
      setSavedScores(previous => new Map([...previous, ...stored.flatMap(solve => hasCurrentFluency(solve) ? [[solve.id, solve.fluency!] as const] : [])]));
      setCheckedScores(previous => new Set([...previous, ...ids]));
    }).catch(error => console.error('Saved Fluency scores could not be loaded.', error));
    return () => { active = false; };
  }, [solves, needsFluency, scoresLoaded, savedScores, checkedScores]);
  useEffect(() => {
    if (!needsCube || cube) return;
    let active = true;
    void import('../../timer/src/Core/puzzle').then(module => module.loadCube())
      .then(value => { if (active) setCube(value); })
      .catch(error => console.error('Cube state checks could not be loaded.', error));
    return () => { active = false; };
  }, [needsCube, cube]);
  useEffect(() => {
    if (!needsAnalysis || analyze) return;
    let active = true;
    void import('../../timer/src/Analysis/analysis').then(module => { if (active) setAnalyze(() => module.solveAnalysis); })
      .catch(error => console.error('Fluency analysis could not be loaded.', error));
    return () => { active = false; };
  }, [needsAnalysis, analyze]);
  useEffect(() => {
    if (!needsFluency && !highlight) return;
    const ids = solves.flatMap(value => {
      if (!value || typeof value !== 'object' || !('scramble' in value)) return [];
      const solve = value as T & MetricSolve;
      return ('startFacelets' in solve ? !!solve.summary : highlight && !solve.recording?.solution) ? [solve.id] : [];
    });
    if (!ids.length) return;
    let active = true;
    void import('../../timer/src/Data/storage').then(module => module.readSelectedSolves(ids)).then(values => {
      if (active) setRecordings(values);
    }).catch(() => { /* Keep unavailable recordings unscored. */ });
    return () => { active = false; };
  }, [solves, needsFluency, highlight]);
  const metrics = useMemo(() => {
    const result = new Map<T, { fluency: number | null; unfinished: boolean }>();
    if (!showFluency && !highlight) return result;
    const analyses = new Map<T, AnalyzerSolve>();
    for (const value of solves) {
      if (!value || typeof value !== 'object' || !('scramble' in value)) continue;
      const original = value as T & MetricSolve;
      const solve = 'summary' in original && original.summary ? recordings.get(original.id) ?? original : original;
      const fluency = hasCurrentFluency(original) ? original.fluency : savedScores.get(original.id) ?? (hasCurrentFluency(solve) ? solve.fluency : undefined);
      result.set(value, { fluency: showFluency && fluency !== undefined ? clampFluency(fluency) : null, unfinished: !!(highlight && cube && endsUnsolved(recordings.get(solve.id) ?? solve, cube)) });
      if (needsFluency && scoresLoaded && !('summary' in solve && solve.summary) && !('status' in solve && solve.status === 'active')) {
        try {
          if (!('startFacelets' in solve)) analyses.set(value, solve);
          else if (cube && analyze) analyses.set(value, analyze(solve, cube));
        }
        catch { /* Missing recordings have no score. */ }
      }
    }
    const scores = fluencyScores([...analyses.values()]);
    for (const [solve, analysis] of analyses) result.get(solve)!.fluency ??= scores.get(analysis) ?? null;
    return result;
  }, [solves, cube, analyze, recordings, highlight, showFluency, needsFluency, scoresLoaded, savedScores]);
  useEffect(() => {
    if (!showFluency) return;
    const scores: { id: string; fluency: number }[] = [];
    for (const [value, metric] of metrics) {
      const solve = value as T & MetricSolve;
      if (metric.fluency !== null && !hasCurrentFluency(solve) && !savedScores.has(solve.id)) scores.push({ id: solve.id, fluency: metric.fluency });
    }
    if (!scores.length) return;
    let active = true;
    void import('../../timer/src/Data/storage').then(module => module.saveFluencyScores(scores)).then(saved => {
      if (active && saved.scores.size) setSavedScores(previous => new Map([...previous, ...Array.from(saved.scores, ([id, value]) => [id, value.fluency] as const)]));
    }).catch(error => console.error('Fluency scores could not be saved.', error));
    return () => { active = false; };
  }, [metrics, savedScores, showFluency]);
  return metrics;
}
