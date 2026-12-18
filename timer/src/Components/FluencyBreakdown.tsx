import { useMemo } from 'react';
import type { Cube } from '../Core/puzzle';
import type { Solve } from '../Core/engine';
import { solveAnalysis } from '../Analysis/analysis';
import { computeSolveEfficiency } from '../../../smartcubeanalyzer/src/Analysis/MoveAnalysis';
import { fluencyBreakdown, hasCurrentFluency, hasFluencyData } from '../../../shared/statistics/fluency';

export function FluencyBreakdown({ solve, cube, score }: { solve: Solve; cube: Cube; score?: number | null }) {
  const breakdown = useMemo(() => {
    try {
      const analysis = solveAnalysis(solve, cube);
      return hasFluencyData(analysis) ? fluencyBreakdown(analysis, computeSolveEfficiency(analysis),
        score ?? (hasCurrentFluency(solve) ? solve.fluency : undefined)) : null;
    } catch { return null; }
  }, [solve, cube, score]);
  if (!breakdown) return <p className="small text-secondary mb-0">Not enough recorded moves or step details to explain Fluency.</p>;
  const rows: [string, number][] = [
    ['Extra moves', breakdown.extraMoves], ['Last-layer retries', breakdown.lastLayer],
    ['Solve time', breakdown.time], ['Turn count', breakdown.turns],
    ...(Math.abs(breakdown.adjustment) >= 0.05 ? [['Earlier analysis', breakdown.adjustment] as [string, number]] : [])
  ];
  return <dl className="fluency-breakdown mb-0" aria-label="Fluency breakdown">
    <div><dt>Starting score</dt><dd>100.0%</dd></div>
    {rows.map(([label, loss]) => <div key={label}><dt>{label}</dt>
      <dd>{Math.abs(loss) < 0.05 ? '0.0' : `${loss > 0 ? '-' : '+'}${Math.abs(loss).toFixed(1)}`} pts</dd></div>)}
    <div className="fluency-total"><dt>Fluency</dt><dd>{breakdown.score.toFixed(1)}%</dd></div>
  </dl>;
}
