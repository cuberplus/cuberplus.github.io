import { computeCaseFailureStats, computeSolveEfficiency } from '../../smartcubeanalyzer/src/Analysis/MoveAnalysis';
import { getStep, MethodName, StepName, type Solve, type SolveEfficiency } from '../../smartcubeanalyzer/src/Models/Types';
import { Const } from '../../smartcubeanalyzer/src/Models/Constants';
import { cachedCases, visitExportSteps } from '../../timer/src/Data/analysisSnapshot';

export const clampFluency = (score: number): number => Math.max(0, Math.min(100, score));
export const FLUENCY_VERSION = 3;
export const hasCurrentFluency = (solve: { fluency?: number; fluencyVersion?: number }): boolean =>
  solve.fluency !== undefined && solve.fluencyVersion === FLUENCY_VERSION;

export function hasFluencyData(solve: Solve): boolean {
  let recorded = false;
  visitExportSteps(solve, (_name, moves) => { if (moves) recorded = true; });
  const needOll = solve.method === MethodName.CFOP, needPll = needOll || solve.method === MethodName.CFOP_2OLL;
  const cached = cachedCases(solve), ollCase = cached ? cached.oll : getStep(solve, StepName.OLL)?.case, pllCase = cached ? cached.pll : getStep(solve, StepName.PLL)?.case;
  return recorded && Number.isFinite(solve.time) && solve.time > 0 && (!needOll || Const.OllEdgeOrientationMapping.has(ollCase ?? '')) &&
    (!needPll || Const.PllCornerPermutationMapping.has(pllCase ?? ''));
}

export function scoreFluency(solve: Solve, score: SolveEfficiency): number {
  const needOll = solve.method === MethodName.CFOP, needPll = needOll || solve.method === MethodName.CFOP_2OLL;
  const failures = Number(needOll && score.hadOllFailure) + Number(needPll && score.hadPllFailure);
  const timeFactor = 0.75 + 0.25 * Math.exp(-Math.max(0, solve.time - 4) / 35), turns = solve.turns;
  const turnPenalty = Number.isFinite(turns) && turns > 0 ? 3 * turns / (turns + 60) : 0;
  return clampFluency(100 * score.moveEfficiency ** 2 * 0.9 ** failures * timeFactor - turnPenalty);
}

export function fluencyBreakdown(solve: Solve, efficiency: SolveEfficiency, savedScore?: number) {
  const saved = savedScore !== undefined && Number.isFinite(savedScore) ? clampFluency(savedScore) : undefined;
  const noFailures = { ...efficiency, hadOllFailure: false, hadPllFailure: false };
  if (saved !== undefined) {
    // Older records saved the total, not the failure count. Match the original total without rescoring history.
    const oll = solve.method === MethodName.CFOP, pll = oll || solve.method === MethodName.CFOP_2OLL;
    const matches = Array.from({ length: Number(oll) + Number(pll) + 1 }, (_, failures) => ({
      ...noFailures, hadOllFailure: oll && failures > 0, hadPllFailure: pll && failures > Number(oll)
    })).filter(candidate => Math.abs(scoreFluency(solve, candidate) - saved) < 1e-7);
    if (matches.length === 1) efficiency = matches[0];
  }
  const moves = scoreFluency({ ...solve, time: 4, turns: 0 }, noFailures);
  const lastLayer = scoreFluency({ ...solve, time: 4, turns: 0 }, efficiency);
  const timed = scoreFluency({ ...solve, turns: 0 }, efficiency), calculated = scoreFluency(solve, efficiency);
  return {
    extraMoves: 100 - moves, lastLayer: moves - lastLayer, time: lastLayer - timed, turns: timed - calculated,
    adjustment: calculated - (saved ?? calculated), score: saved ?? calculated
  };
}

export function fluencyScores(solves: Solve[]): Map<Solve, number | null> {
  if (solves.every(hasCurrentFluency)) return new Map(solves.map(solve => [solve, clampFluency(solve.fluency!)]));
  const methods = new Map<MethodName, Solve[]>();
  for (const solve of solves) { const group = methods.get(solve.method) ?? []; group.push(solve); methods.set(solve.method, group); }
  const cases = (solves: Solve[], step: StepName) => new Map(computeCaseFailureStats(solves, step).map(stats => [stats.caseName, stats]));
  const stats = new Map([...methods].map(([method, group]) => [method, { oll: cases(group, StepName.OLL), pll: cases(group, StepName.PLL) }]));
  return new Map(solves.map(solve => {
    if (hasCurrentFluency(solve)) return [solve, clampFluency(solve.fluency!)];
    if (!hasFluencyData(solve)) return [solve, null];
    const { oll, pll } = stats.get(solve.method)!;
    return [solve, scoreFluency(solve, computeSolveEfficiency(solve, oll, pll))];
  }));
}
