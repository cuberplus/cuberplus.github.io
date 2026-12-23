import { experimentalSolve3x3x3IgnoringCenters } from 'cubing/search';
import type { KPuzzle } from 'cubing/kpuzzle';
import { matchesAlgorithmGoal } from '../../../shared/cube/algorithmGoals';
import { canonicalAlgorithm } from './algorithmSearch';
import { MOVES } from './cube';

export async function bestFoundAlgorithms(puzzle: KPuzzle, goal: KPuzzle, setup: string, exclude: readonly string[], seeds: readonly string[] = []): Promise<string[]> {
  const start = puzzle.defaultPattern().applyAlg(setup), excluded = new Set(exclude.map(canonicalAlgorithm));
  const candidates = new Set<string>();
  const accepts = (algorithm: string) => !excluded.has(algorithm) && matchesAlgorithmGoal(start.applyAlg(algorithm), goal);
  function add(value: string) {
    let algorithm = canonicalAlgorithm(value);
    if (!accepts(algorithm)) return;
    let moves = algorithm.split(/\s+/).filter(Boolean);
    for (let length = moves.length; length > 0; length--) {
      for (let offset = 0; offset + length <= moves.length; offset++) {
        const shorter = canonicalAlgorithm([...moves.slice(0, offset), ...moves.slice(offset + length)].join(' '));
        if (!accepts(shorter)) continue;
        algorithm = shorter; moves = shorter.split(/\s+/).filter(Boolean);
        length = moves.length + 1; break;
      }
    }
    candidates.add(algorithm);
  }
  seeds.forEach(add);
  for (const prefix of ['', ...MOVES]) {
    const solution = await experimentalSolve3x3x3IgnoringCenters(start.applyAlg(prefix));
    add(`${prefix} ${solution}`);
  }
  if (candidates.size < 2) for (const first of MOVES) {
    for (const second of MOVES) {
      if (first[0] === second[0]) continue;
      const prefix = `${first} ${second}`;
      const solution = await experimentalSolve3x3x3IgnoringCenters(start.applyAlg(prefix));
      add(`${prefix} ${solution}`);
      if (candidates.size >= 2) return [...candidates];
    }
  }
  return [...candidates];
}
