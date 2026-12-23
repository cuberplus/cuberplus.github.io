import { algorithms, casePattern, type AlgorithmCase } from '../database/algorithms';
import { isLocalHost } from './local';
import { breakDefaults, type TimerBreak } from '../../timer/src/Core/breakReminder';
import type { Solve } from '../../timer/src/Core/engine';
import type { Solve as AnalysisSolve } from '../../smartcubeanalyzer/src/Models/Types';

const prefix = 'developer-break:';
export function waterBreakPreviewCase(timerBreak: TimerBreak): AlgorithmCase | undefined {
  if (!isLocalHost() || !timerBreak.solveId.startsWith(prefix)) return;
  const key = timerBreak.solveId.split(':')[1];
  return algorithms.find(entry => entry.category === 'PLL' && `PLL-${entry.id}` === key);
}
export function createWaterBreakPreview(): TimerBreak {
  return {
    until: Date.now() + breakDefaults.minutes * 60000,
    solveId: `${prefix}PLL-Gc:${crypto.randomUUID()}`,
    reason: 'PLL Gc extra-look mistake.',
  };
}
export async function waterBreakPreviewSolve(timerBreak: TimerBreak): Promise<Solve | null> {
  const entry = waterBreakPreviewCase(timerBreak);
  if (!entry) return null;
  const [{ loadCube }, { algorithmMatcher }] = await Promise.all([
    import('../../timer/src/Core/puzzle'), import('../../timer/src/Analysis/algorithmMatching'),
  ]);
  const cube = await loadCube(), moves = algorithmMatcher(cube).outerMoves(entry.algorithm).moves;
  const elapsed = (index: number) => index * 150 + (index >= Math.floor(moves.length / 2) ? 8000 : 0);
  return {
    version: 1, id: timerBreak.solveId, session: 'Developer water break', device: 'Developer preview',
    createdAt: new Date().toISOString(), status: 'complete', reason: '', timingBasis: 'host',
    scramble: '', startFacelets: cube.facelets(casePattern(cube, entry.algorithm)),
    duration: 8000 + (moves.length - 1) * 150,
    moves: moves.map((move, index) => ({
      move, elapsed: elapsed(index), hostTime: elapsed(index), localTimestamp: null, cubeTimestamp: null,
    })),
  };
}
export async function waterBreakPreviewAnalysis(timerBreak: TimerBreak): Promise<AnalysisSolve | null> {
  const solve = await waterBreakPreviewSolve(timerBreak);
  if (!solve) return null;
  const [{ loadCube }, { solveAnalysis }, { markMistakes }] = await Promise.all([
    import('../../timer/src/Core/puzzle'), import('../../timer/src/Analysis/analysis'),
    import('../../smartcubeanalyzer/src/Analysis/MistakeAnalysis'),
  ]);
  const cube = await loadCube(), now = Date.parse(solve.createdAt);
  const baselines = Array.from({ length: 5 }, (_, index): Solve => ({
    ...solve, id: `${solve.id}-baseline-${index}`, createdAt: new Date(now - (5 - index) * 60000).toISOString(),
    duration: (solve.moves.length - 1) * 150, moves: solve.moves.map((move, index) => ({ ...move, elapsed: index * 150, hostTime: index * 150 })),
  }));
  return markMistakes([...baselines, solve].map(item => solveAnalysis(item, cube)), 100).at(-1)!;
}
