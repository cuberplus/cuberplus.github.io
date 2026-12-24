import { Alg } from 'cubing/alg';
import type { KPuzzle } from 'cubing/kpuzzle';
import { isAlgorithmGoal } from '../../../shared/cube/algorithmGoals';
import { canonicalAlgorithm } from './algorithmSearch';
import { MOVES } from './cube';

export const constrainedSearchProfile = 'no-b-two-f-htm-qtm-dl-v1';
const moves = MOVES.filter(move => !move.startsWith('B'));
const face = (move: number) => Math.floor(move / 3);
const qtm = (move: number) => move % 3 === 1 ? 2 : 1;
const dl = (move: number) => Number('DL'.includes(moves[move][0]));
const front = (move: number) => Number(moves[move][0] === 'F');
const inverse = (move: number) => move - move % 3 + [2, 1, 0][move % 3];
const follows = (first: number, second: number) => first < 0 || second < 0 ||
  face(first) !== face(second) && face(first) !== face(second) + 3;
const decode = (path: string) => [...path].map(token => moves[token.charCodeAt(0) - 65]).join(' ');
const encode = (algorithm: string) => canonicalAlgorithm(algorithm).split(/\s+/).filter(Boolean).map(token => {
  const index = moves.indexOf(token);
  if (index < 0) return '?';
  return String.fromCharCode(65 + index);
}).join('');

interface Score { htm: number; qtm: number; dl: number }
interface Tail extends Score { state: string; path: string; front: number; first: number }
interface Frame extends Score { state: string; path: string; front: number; next: number }
export interface ConstrainedCheckpoint {
  format: typeof constrainedSearchProfile; goal: string; setup: string; excluded: string[];
  maxHtm: number; maxQtm: number; depth: number; visited: number; best?: string; stack: Frame[];
}
export interface ConstrainedOptions {
  maxHtm: number; maxQtm: number; exclude?: string[]; checkpoint?: ConstrainedCheckpoint;
  workLimit?: number; save?: (value: ConstrainedCheckpoint) => void; onCandidate?: (algorithm: string) => void;
}
export interface ConstrainedResult { algorithm?: string; complete: boolean; visited: number; checkpoint?: ConstrainedCheckpoint }
interface PatternDatabase { space: number; distance: Uint8Array; read: (state: string) => number }
const databases = new Map<string, Uint8Array>();
const compare = (a: Score, b: Score) => a.htm - b.htm || a.qtm - b.qtm || a.dl - b.dl;

export function constrainedAlgorithmScore(algorithm: string): Score {
  const tokens = [...new Alg(algorithm).experimentalLeafMoves()];
  return { htm: tokens.length, qtm: tokens.reduce((sum, move) => sum + Math.abs(move.amount), 0),
    dl: tokens.filter(move => /^[DL]/.test(move.toString())).length };
}

export function allowsConstrainedAlgorithm(algorithm: string): boolean {
  const tokens = [...new Alg(algorithm).experimentalLeafMoves()].map(move => move.toString());
  return tokens.every(move => /^[URFDL](?:2'?|')?$/.test(move)) &&
    tokens.filter(move => move.startsWith('F')).length <= 2;
}

function distances(key: string, space: number, goal: number, next: (coordinate: number, move: number) => number): Uint8Array {
  const cached = databases.get(key);
  if (cached) return cached;
  const distance = new Uint8Array(space * 3).fill(255), queue = new Uint32Array(space * 3);
  let head = 0, end = 1;
  queue[0] = goal; distance[goal] = 0;
  while (head < end) {
    const index = queue[head++], coordinate = index % space, used = Math.floor(index / space);
    for (let move = 0; move < moves.length; move++) {
      const count = used + front(move);
      if (count > 2) continue;
      const target = next(coordinate, move) + count * space;
      if (distance[target] !== 255) continue;
      distance[target] = distance[index] + 1; queue[end++] = target;
    }
  }
  for (let used = 1; used <= 2; used++) for (let coordinate = 0; coordinate < space; coordinate++) {
    const index = coordinate + used * space;
    distance[index] = Math.min(distance[index], distance[index - space]);
  }
  if (databases.size >= 8) databases.delete(databases.keys().next().value!);
  databases.set(key, distance);
  return distance;
}

export class ConstrainedSolver {
  readonly reverseDepth: number;
  readonly reverseStates: number;
  private readonly perimeter = new Map<string, Tail[]>();
  private readonly goal: string;
  private readonly signature: string;
  private readonly patterns: PatternDatabase[] = [];
  private readonly definitions;
  private readonly maps;
  private readonly maxStates: number;

  constructor(private readonly puzzle: KPuzzle, { backDepth = 5, maxStates = 500000 } = {}) {
    if (!Number.isSafeInteger(backDepth) || backDepth < 0 || !Number.isSafeInteger(maxStates) || maxStates < 100) {
      throw new Error('Use backDepth >= 0 and maxStates >= 100.');
    }
    this.maxStates = maxStates;
    let offset = 0;
    this.definitions = (['CORNERS', 'EDGES'] as const).map(name => {
      const orbit = puzzle.definition.orbits.find(orbit => orbit.orbitName === name)!;
      const goal = puzzle.defaultPattern().patternData[name], size = orbit.numOrientations;
      const ignores = new Set(goal.pieces.filter((_, position) => goal.orientationMod?.[position] === 1));
      const transforms = moves.map(move => puzzle.moveToTransformation(move).transformationData[name]);
      const definition = { name, goal, size, ignores, transforms, count: orbit.numPieces, offset };
      offset += orbit.numPieces;
      return definition;
    });
    this.maps = moves.map((_, move) => this.definitions.flatMap(({ size, count, ignores, offset, transforms }) =>
      Array.from({ length: count }, (_, position) => ({
        from: offset + transforms[move].permutation[position],
        values: Array.from({ length: count * size }, (_, value) => {
          const piece = Math.floor(value / size);
          return 32 + piece * size + (ignores.has(piece) ? 0 :
            (value % size + transforms[move].orientationDelta[position]) % size);
        }),
      }))));
    this.goal = this.stateOf(puzzle.defaultPattern());
    this.signature = JSON.stringify([this.goal, this.maps]);
    this.buildPatterns();
    const root: Tail = { state: this.goal, path: '', front: 0, first: -1, htm: 0, qtm: 0, dl: 0 };
    this.perimeter.set(this.goal, [root]);
    let layer = [root], completeDepth = 0, stored = 1, limited = false;
    for (let depth = 1; depth <= backDepth && layer.length && !limited; depth++) {
      const nextLayer: Tail[] = [];
      for (const current of layer) {
        if (!this.perimeter.get(current.state)!.includes(current)) continue;
        for (let move = 0; move < moves.length; move++) {
          const first = inverse(move), used = current.front + front(move);
          if (used > 2 || !follows(first, current.first)) continue;
          const state = this.apply(current.state, move), path = String.fromCharCode(65 + first) + current.path;
          const tail: Tail = { state, path, front: used, first, htm: depth, qtm: current.qtm + qtm(move), dl: current.dl + dl(move) };
          const saved = this.perimeter.get(state) ?? [];
          const peers = saved.filter(value => value.front === used && face(value.first) === face(first)).sort(compare);
          // Two labeled alternatives can be excluded; a third tail preserves completeness.
          if (peers.some(value => value.path === path) || peers.length >= 3 && compare(peers[2], tail) <= 0) continue;
          if (peers.length >= 3) saved.splice(saved.indexOf(peers[2]), 1);
          else if (stored >= maxStates) { limited = true; break; }
          else stored++;
          saved.push(tail); this.perimeter.set(state, saved); nextLayer.push(tail);
        }
        if (limited) break;
      }
      if (!limited) completeDepth = depth;
      layer = nextLayer;
    }
    this.reverseDepth = completeDepth; this.reverseStates = stored;
  }

  private stateOf(pattern: ReturnType<KPuzzle['defaultPattern']>): string {
    return String.fromCharCode(...this.definitions.flatMap(({ name, size, ignores }) => {
      const orbit = pattern.patternData[name];
      return orbit.pieces.map((piece, position) => 32 + piece * size + (ignores.has(piece) ? 0 : orbit.orientation[position]));
    }));
  }

  private apply(state: string, move: number): string {
    const map = this.maps[move], next = Array<number>(map.length);
    for (let position = 0; position < map.length; position++) next[position] = map[position].values[state.charCodeAt(map[position].from) - 32];
    return String.fromCharCode(...next);
  }

  private buildPatterns(): void {
    for (const { name, goal, size, count, ignores, transforms, offset } of this.definitions) {
      if (count * size !== 24) continue;
      const coordinateMoves = moves.map((_, move) => Array.from({ length: 24 }, (_, coordinate) => {
        const position = transforms[move].permutation.indexOf(Math.floor(coordinate / size));
        return position * size + (coordinate % size + transforms[move].orientationDelta[position]) % size;
      }));
      const pairs = coordinateMoves.map(values => Uint16Array.from({ length: 576 }, (_, coordinate) =>
        values[coordinate % 24] + 24 * values[Math.floor(coordinate / 24)]));
      const groups = name === 'EDGES' ? [[4, 5, 6, 7], [8, 9, 10, 11]] : [[4, 5, 6, 7], [0, 1, 2, 3]];
      for (const pieces of groups) {
        if (pieces.some(piece => ignores.has(piece) || goal.pieces.filter(value => value === piece).length !== 1)) continue;
        const weights = Array<number>(count).fill(0);
        pieces.forEach((piece, index) => { weights[piece] = 24 ** index; });
        const read = (state: string) => {
          let coordinate = 0;
          for (let position = 0; position < count; position++) {
            const value = state.charCodeAt(offset + position) - 32;
            coordinate += (position * size + value % size) * weights[Math.floor(value / size)];
          }
          return coordinate;
        };
        const space = 24 ** 4, target = read(this.goal);
        const distance = distances(JSON.stringify([name, pieces, coordinateMoves, target]), space, target,
          (coordinate, move) => pairs[move][coordinate % 576] + 576 * pairs[move][Math.floor(coordinate / 576)]);
        this.patterns.push({ space, distance, read });
      }
      if (ignores.size) continue;
      const space = size ** count, powers = Array.from({ length: count }, (_, index) => size ** index);
      const orientationMoves = transforms.map(transform => Uint16Array.from({ length: space }, (_, coordinate) => {
        let next = 0;
        for (let position = 0; position < count; position++) {
          next += ((Math.floor(coordinate / powers[transform.permutation[position]]) % size +
            transform.orientationDelta[position]) % size) * powers[position];
        }
        return next;
      }));
      const read = (state: string) => {
        let coordinate = 0;
        for (let position = 0; position < count; position++) coordinate += (state.charCodeAt(offset + position) - 32) % size * powers[position];
        return coordinate;
      };
      const target = read(this.goal), distance = distances(JSON.stringify([name, orientationMoves, target]), space, target,
        (coordinate, move) => orientationMoves[move][coordinate]);
      this.patterns.push({ space, distance, read });
    }
  }

  search(setup: string, options: ConstrainedOptions): ConstrainedResult {
    const { maxHtm, maxQtm, workLimit = 2000000, save = () => {}, onCandidate = () => {} } = options;
    if (![maxHtm, maxQtm, workLimit].every(Number.isSafeInteger) || maxHtm < 0 || maxQtm < 0 || workLimit < 1) {
      throw new Error('Search bounds must be nonnegative integers and workLimit must be positive.');
    }
    const excluded = [...new Set((options.exclude ?? []).map(canonicalAlgorithm))].sort();
    if (excluded.length > 2) throw new Error('The constrained search supports at most two excluded algorithms.');
    const blocked = new Set(excluded.map(encode)), prefixes = new Set<string>();
    for (const path of blocked) for (let length = 0; length <= path.length; length++) prefixes.add(path.slice(0, length));
    const start = this.stateOf(this.puzzle.defaultPattern().applyAlg(setup));
    const checkpoint = options.checkpoint;
    if (checkpoint && (checkpoint.format !== constrainedSearchProfile || checkpoint.goal !== this.signature ||
      checkpoint.setup !== setup || checkpoint.maxHtm !== maxHtm || checkpoint.maxQtm !== maxQtm ||
      JSON.stringify(checkpoint.excluded) !== JSON.stringify(excluded))) {
      throw new Error('Constrained checkpoint does not match this case, constraints, objective, exclusions, or bounds.');
    }
    const lowerBound = (state: string, remainingFront: number) => {
      let bound = this.perimeter.has(state) ? 0 : this.reverseDepth + 1;
      for (const pattern of this.patterns) bound = Math.max(bound, pattern.distance[pattern.read(state) + remainingFront * pattern.space]);
      return bound;
    };
    const root = (): Frame => ({ state: start, path: '', front: 0, next: -1, htm: 0, qtm: 0, dl: 0 });
    const maximumDepth = maxQtm < maxHtm ? maxHtm - 1 : maxHtm;
    let depth = checkpoint?.depth ?? lowerBound(start, 2), visited = checkpoint?.visited ?? 0;
    let bestPath = checkpoint?.best, bestScore = bestPath === undefined ? undefined : constrainedAlgorithmScore(decode(bestPath));
    const stack = checkpoint?.stack.map(frame => ({ ...frame })) ?? [root()], seen = new Map<string, Score>();
    let work = 0, savedAt = performance.now();
    const snapshot = (): ConstrainedCheckpoint => ({ format: constrainedSearchProfile, goal: this.signature, setup, excluded,
      maxHtm, maxQtm, depth, visited, best: bestPath, stack: stack.map(frame => ({ ...frame })) });
    while (depth <= maximumDepth) {
      while (stack.length) {
        if (work >= workLimit) {
          const value = snapshot(); save(value);
          return { algorithm: bestPath === undefined ? undefined : decode(bestPath), complete: false, visited, checkpoint: value };
        }
        const current = stack[stack.length - 1], last = current.path ? current.path.charCodeAt(current.path.length - 1) - 65 : -1;
        if (current.next < 0) {
          visited++; work++;
          const key = `${current.state}|${last < 0 ? -1 : face(last)}|${current.front}|${prefixes.has(current.path) ? current.path : '*'}`;
          const known = seen.get(key);
          if (known && compare(known, current) <= 0) { stack.pop(); continue; }
          if (seen.size >= Math.min(this.maxStates, 250000)) seen.clear();
          seen.set(key, { htm: current.htm, qtm: current.qtm, dl: current.dl });
          for (const tail of this.perimeter.get(current.state) ?? []) {
            if (current.front + tail.front > 2 || tail.first >= 0 && !follows(last, tail.first)) continue;
            const score = { htm: current.htm + tail.htm, qtm: current.qtm + tail.qtm, dl: current.dl + tail.dl };
            const path = current.path + tail.path;
            if (score.htm > depth || score.htm === maxHtm && score.qtm > maxQtm ||
              blocked.has(path) || bestScore && compare(score, bestScore) >= 0) continue;
            const algorithm = decode(path);
            if (!allowsConstrainedAlgorithm(algorithm) || !isAlgorithmGoal(this.puzzle.defaultPattern().applyAlg(setup).applyAlg(algorithm))) {
              throw new Error('The constrained meet-in-the-middle search returned an invalid algorithm.');
            }
            bestPath = path; bestScore = score; onCandidate(algorithm);
          }
          const quarterBound = Math.min(depth === maxHtm ? maxQtm : Infinity,
            bestScore?.htm === depth ? bestScore.qtm : Infinity);
          if (current.htm + lowerBound(current.state, 2 - current.front) > depth ||
            depth - current.htm <= this.reverseDepth || current.htm >= depth ||
            current.qtm + depth - current.htm > quarterBound ||
            bestScore?.htm === depth && current.qtm + depth - current.htm === bestScore.qtm && current.dl >= bestScore.dl) {
            stack.pop(); continue;
          }
          current.next = 0;
        } else if (current.next >= moves.length) stack.pop();
        else {
          const move = current.next++, used = current.front + front(move);
          if (used > 2 || !follows(last, move)) continue;
          stack.push({ state: this.apply(current.state, move), path: current.path + String.fromCharCode(65 + move), front: used,
            next: -1, htm: current.htm + 1, qtm: current.qtm + qtm(move), dl: current.dl + dl(move) });
        }
        if (performance.now() - savedAt >= 30000) { save(snapshot()); savedAt = performance.now(); }
      }
      if (bestPath !== undefined) return { algorithm: decode(bestPath), complete: true, visited };
      depth++; seen.clear(); stack.push(root());
    }
    return { complete: true, visited };
  }
}
