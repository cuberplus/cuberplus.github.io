import { KPuzzle, type KPattern } from 'cubing/kpuzzle';
import type { AdvancedCategory } from '../../src/database/advanced';

export function algorithmGoal(puzzle: KPuzzle, category: AdvancedCategory): KPuzzle {
  const defaultPattern = Object.fromEntries(Object.entries(puzzle.definition.defaultPattern).map(([name, orbit]) => [
    name, { ...orbit, pieces: [...orbit.pieces], orientation: [...orbit.orientation],
      ...(orbit.orientationMod && { orientationMod: [...orbit.orientationMod] }) },
  ]));
  const corners = defaultPattern['CORNERS'], edges = defaultPattern['EDGES'];
  if (category !== 'ZBLL') edges.pieces = edges.pieces.map((piece, index) => index < 4 ? 0 : piece);
  if (['WV', 'SV', 'VLS', 'ZBLS'].includes(category)) corners.pieces = corners.pieces.map((piece, index) => index < 4 ? 0 : piece);
  if (category === 'ZBLS') corners.orientationMod = corners.pieces.map((_, index) => index < 4 ? 1 : 0);
  defaultPattern['CENTERS'].orientationMod = [1, 1, 1, 1, 1, 1];
  return new KPuzzle({ ...puzzle.definition, name: `${category} algorithm goal`, experimentalIsPatternSolved: undefined, defaultPattern });
}

export function isAlgorithmGoal(pattern: KPattern): boolean {
  return pattern.isIdentical(pattern.kpuzzle.defaultPattern());
}

export function matchesAlgorithmGoal(pattern: KPattern, goal: KPuzzle): boolean {
  return Object.entries(goal.definition.defaultPattern).every(([name, target]) => {
    const orbit = pattern.patternData[name];
    return orbit.pieces.every((piece, position) => target.pieces[piece] === target.pieces[position] &&
      (target.orientationMod?.[piece] === 1 || orbit.orientation[position] === target.orientation[position]));
  });
}
