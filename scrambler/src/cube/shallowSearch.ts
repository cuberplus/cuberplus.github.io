import type { KPattern, KTransformation } from 'cubing/kpuzzle';
import { MOVES } from './cube';

interface Path { moves: number[]; qtm: number }
interface Node extends Path { pattern: KPattern }
interface Perimeter {
  tails: Map<string, Path[]>;
  results: Map<string, string | null>;
}
const perimeters = new Map<string, Perimeter>();
const face = (move: number) => Math.floor(move / 3);
const inverse = (move: number) => face(move) * 3 + 2 - move % 3;
const quarterTurns = (move: number) => move % 3 === 1 ? 2 : 1;
const follows = (first: number | undefined, second: number | undefined) => first === undefined || second === undefined ||
  face(first) !== face(second) && face(first) !== face(second) + 3;

function buildPerimeter(goal: KPattern, transforms: KTransformation[], depth: number, stateOf: (pattern: KPattern) => string): Perimeter {
  const tails = new Map<string, Path[]>([[stateOf(goal), [{ moves: [], qtm: 0 }]]]);
  let layer: Node[] = [{ pattern: goal, moves: [], qtm: 0 }];
  for (let level = 0; level < depth; level++) {
    const next: Node[] = [];
    for (const current of layer) for (let move = 0; move < MOVES.length; move++) {
      const first = inverse(move);
      if (!follows(first, current.moves[0])) continue;
      const pattern = current.pattern.applyTransformation(transforms[move]);
      const path = { moves: [first, ...current.moves], qtm: current.qtm + quarterTurns(move) };
      const key = stateOf(pattern), saved = tails.get(key) ?? [];
      saved.push(path); tails.set(key, saved); next.push({ ...path, pattern });
    }
    layer = next;
  }
  return { tails, results: new Map() };
}

export function findShallowAlgorithm(start: KPattern, maximum: 4 | 7 = 4, excluded: ReadonlySet<string> = new Set()): string | undefined {
  const puzzle = start.kpuzzle, goal = puzzle.defaultPattern(), backwardDepth = Math.floor(maximum / 2);
  const definitions = puzzle.definition.orbits.map(orbit => {
    const target = goal.patternData[orbit.orbitName];
    return { name: orbit.orbitName, size: orbit.numOrientations,
      ignores: new Set(target.pieces.filter((_, position) => target.orientationMod?.[position] === 1)) };
  });
  const stateOf = (pattern: KPattern) => String.fromCharCode(...definitions.flatMap(({ name, size, ignores }) => {
    const orbit = pattern.patternData[name];
    return orbit.pieces.map((piece, position) => 32 + piece * size + (ignores.has(piece) ? 0 : orbit.orientation[position]));
  }));
  const transforms = MOVES.map(move => puzzle.moveToTransformation(move));
  const signature = JSON.stringify([backwardDepth, puzzle.definition.orbits, goal.patternData,
    transforms.map(transform => transform.transformationData)]);
  let perimeter = perimeters.get(signature);
  if (!perimeter) {
    perimeter = buildPerimeter(goal, transforms, backwardDepth, stateOf);
    if (perimeters.size >= 16) perimeters.delete(perimeters.keys().next().value!);
  } else perimeters.delete(signature);
  perimeters.set(signature, perimeter);
  const resultKey = JSON.stringify([stateOf(start), [...excluded].sort()]);
  if (perimeter.results.has(resultKey)) return perimeter.results.get(resultKey) ?? undefined;
  const remember = (algorithm: string | undefined) => {
    if (perimeter.results.size >= 32) perimeter.results.delete(perimeter.results.keys().next().value!);
    perimeter.results.set(resultKey, algorithm ?? null);
    return algorithm;
  };
  let layer: Node[] = [{ pattern: start, moves: [], qtm: 0 }];
  for (let depth = 0; depth <= maximum - backwardDepth; depth++) {
    let best: Path | undefined;
    for (const current of layer) {
      for (const tail of perimeter.tails.get(stateOf(current.pattern)) ?? []) {
        const length = current.moves.length + tail.moves.length, qtm = current.qtm + tail.qtm;
        if (!follows(current.moves.at(-1), tail.moves[0]) || length > maximum ||
          best && (length > best.moves.length || length === best.moves.length && qtm >= best.qtm)) continue;
        const path = [...current.moves, ...tail.moves], algorithm = path.map(move => MOVES[move]).join(' ');
        if (excluded.has(algorithm)) continue;
        best = { moves: path, qtm };
      }
    }
    // Earlier complete layers rule out shorter paths; this layer decides QTM ties.
    if (best) {
      const algorithm = best.moves.map(move => MOVES[move]).join(' ');
      if (!start.applyAlg(algorithm).isIdentical(goal)) throw new Error('The shallow bidirectional search returned an invalid algorithm.');
      return remember(algorithm);
    }
    if (depth === maximum - backwardDepth) break;
    const next: Node[] = [];
    for (const current of layer) for (let move = 0; move < MOVES.length; move++) {
      if (!follows(current.moves.at(-1), move)) continue;
      next.push({ pattern: current.pattern.applyTransformation(transforms[move]),
        moves: [...current.moves, move], qtm: current.qtm + quarterTurns(move) });
    }
    layer = next;
  }
  return remember(undefined);
}
