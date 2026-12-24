import { Alg } from 'cubing/alg';
import type { KPuzzle } from 'cubing/kpuzzle';
import { experimentalSolveTwips } from 'cubing/search';
import { MOVES, type Face } from './cube';
import { isAlgorithmGoal } from '../../../shared/cube/algorithmGoals';
import { findShallowAlgorithm } from './shallowSearch';

interface Cost { poor: number; length: number; qtm: number }
interface Node extends Cost { state: string; path: string; prefix: number; priorityPoor: number; priorityLength: number; priorityQtm: number }
export interface SearchCheckpoint {
  format: 'cuberplus-algorithm-search-v4'; setup: string; goal: string; objective: 'shortest' | 'ru'; excluded: string[]; minimumLength: number;
  queue: Node[]; best: [string, Cost][]; expanded: number;
}
interface SearchOptions {
  checkpoint?: SearchCheckpoint; maxStates?: number; save?: (value: SearchCheckpoint) => void; exclude?: string[];
  onCandidate?: (algorithm: string) => void;
}
export class SearchResourceLimit extends Error {
  constructor(readonly checkpoint: SearchCheckpoint) {
    super('Search checkpoint saved at the configured state-memory limit. Resume with a larger --max-states value. No algorithm-length limit was applied.');
  }
}
const compareCost = (a: Cost, b: Cost) => a.poor - b.poor || a.length - b.length || a.qtm - b.qtm;
const compare = (a: Node, b: Node) => a.priorityPoor - b.priorityPoor || a.priorityLength - b.priorityLength || a.priorityQtm - b.priorityQtm || b.length - a.length;
const encode = (values: number[]) => String.fromCharCode(...values.map(value => value + 32));
const facePenalties: Record<Face, number> = { R: 0, U: 0, L: 1, D: 1, F: 3, B: 6 };
const movePenalties = MOVES.map(move => facePenalties[move[0] as Face]);
const poorMove = (index: number) => movePenalties[index];
const quarterTurns = (index: number) => index % 3 === 1 ? 2 : 1;

class Queue {
  constructor(readonly nodes: Node[]) {}
  push(node: Node) {
    const items = this.nodes;
    let index = items.length;
    items.push(node);
    while (index) {
      const parent = (index - 1) >>> 1;
      if (compare(items[parent], node) <= 0) break;
      items[index] = items[parent]; index = parent;
    }
    items[index] = node;
  }
  pop(): Node {
    const items = this.nodes, result = items[0], last = items.pop()!;
    if (!items.length) return result;
    let index = 0;
    while (index * 2 + 1 < items.length) {
      let child = index * 2 + 1;
      if (child + 1 < items.length && compare(items[child + 1], items[child]) < 0) child++;
      if (compare(last, items[child]) <= 0) break;
      items[index] = items[child]; index = child;
    }
    items[index] = last;
    return result;
  }
}

export function canonicalAlgorithm(algorithm: string): string {
  const axes = ['UD', 'RL', 'FB'], blocks: { axis: number; turns: number[] }[] = [];
  for (const move of new Alg(algorithm).experimentalLeafMoves()) {
    const face = move.toString()[0], axis = axes.findIndex(faces => faces.includes(face));
    if (axis < 0 || !/^[URFDLB](?:2'?|')?$/.test(move.toString())) throw new Error('Algorithms must use outer-face moves.');
    let block = blocks.at(-1);
    if (!block || block.axis !== axis) blocks.push(block = { axis, turns: [0, 0] });
    const side = axes[axis].indexOf(face);
    block.turns[side] = (block.turns[side] + move.amount % 4 + 4) % 4;
    if (block.turns.every(turn => turn === 0)) blocks.pop();
  }
  return blocks.flatMap(({ axis, turns }) => turns.flatMap((turn, side) =>
    turn ? [axes[axis][side] + ['', '', '2', "'"][turn]] : [])).join(' ');
}

export async function shortestAlgorithm(puzzle: KPuzzle, setup: string, upperBound: number, options: SearchOptions = {}): Promise<string> {
  if (options.checkpoint) return optimalAlgorithm(puzzle, setup, { ...options, objective: 'shortest' });
  const start = puzzle.defaultPattern().applyAlg(setup);
  if (isAlgorithmGoal(start) && !options.exclude?.some(algorithm => canonicalAlgorithm(algorithm) === '')) return '';
  const shallow = findShallowAlgorithm(start, 4, new Set(options.exclude?.map(canonicalAlgorithm)));
  if (shallow !== undefined) { options.onCandidate?.(shallow); return shallow; }
  const result = await experimentalSolveTwips(puzzle, start, { generatorMoves: ['U', 'R', 'F', 'D', 'L', 'B'], maxDepth: upperBound + 2 });
  if (!isAlgorithmGoal(start.applyAlg(result))) throw new Error('The exact engine returned an invalid algorithm.');
  const length = algorithmLength(result.toString());
  const candidate = canonicalAlgorithm(result.toString());
  if (!options.exclude?.some(algorithm => canonicalAlgorithm(algorithm) === candidate)) options.onCandidate?.(candidate);
  if (algorithmQtmLength(result.toString()) > length ||
    options.exclude?.some(algorithm => canonicalAlgorithm(algorithm) === canonicalAlgorithm(result.toString()))) {
    return optimalAlgorithm(puzzle, setup, { ...options, objective: 'shortest', minimumLength: length });
  }
  return canonicalAlgorithm(result.toString());
}

export function ruPreferredAlgorithm(puzzle: KPuzzle, setup: string, options: SearchOptions = {}): string {
  return optimalAlgorithm(puzzle, setup, { ...options, objective: 'ru' });
}

function optimalAlgorithm(puzzle: KPuzzle, setup: string, {
  checkpoint, maxStates = 500000, save = () => {}, exclude = [], objective, minimumLength = checkpoint?.minimumLength ?? 0,
}: SearchOptions & { objective: 'shortest' | 'ru'; minimumLength?: number }): string {
  const excluded = [...new Set(exclude.map(canonicalAlgorithm))].sort();
  const prefixes: { children: Map<number, number>; terminal: boolean }[] = [{ children: new Map(), terminal: false }];
  for (const algorithm of excluded) {
    let prefix = 0;
    for (const token of algorithm.split(/\s+/).filter(Boolean)) {
      const move = MOVES.indexOf(token);
      if (move < 0) throw new Error('Excluded algorithms must use outer-face moves.');
      let next = prefixes[prefix].children.get(move);
      if (next === undefined) {
        next = prefixes.length;
        prefixes[prefix].children.set(move, next); prefixes.push({ children: new Map(), terminal: false });
      }
      prefix = next;
    }
    prefixes[prefix].terminal = true;
  }
  const penalty = objective === 'ru' ? poorMove : () => 0;
  const orbits = ['CORNERS', 'EDGES'] as const;
  const definitions = orbits.map(name => {
    const orbit = puzzle.definition.orbits.find(orbit => orbit.orbitName === name)!;
    const goal = puzzle.defaultPattern().patternData[name], size = orbit.numOrientations;
    const ignores = new Set(goal.pieces.filter((_, position) => goal.orientationMod?.[position] === 1));
    const transforms = MOVES.map(move => puzzle.moveToTransformation(move).transformationData[name]);
    const transitions = Array.from({ length: orbit.numPieces * size }, (_, coordinate) => transforms.map(transform => {
      const position = transform.permutation.indexOf(Math.floor(coordinate / size));
      return position * size + (coordinate % size + transform.orientationDelta[position]) % size;
    }));
    const heuristics = new Map<number, { poor: number[]; length: number[]; qtm: number[] }>();
    for (const piece of new Set(goal.pieces)) {
      const goals = goal.pieces.flatMap((id, position) => id !== piece ? [] : ignores.has(piece)
        ? Array.from({ length: size }, (_, orientation) => position * size + orientation)
        : [position * size + goal.orientation[position]]);
      const distances = (metric: 'poor' | 'length' | 'qtm') => {
        const distance = Array<number>(orbit.numPieces * size).fill(Infinity);
        goals.forEach(coordinate => { distance[coordinate] = 0; });
        const pending = new Set(goals);
        while (pending.size) {
          const current = [...pending].reduce((a, b) => distance[a] <= distance[b] ? a : b);
          pending.delete(current);
          transitions[current].forEach((next, move) => {
            const cost = distance[current] + (metric === 'poor' ? penalty(move) : metric === 'qtm' ? quarterTurns(move) : 1);
            if (cost < distance[next]) { distance[next] = cost; pending.add(next); }
          });
        }
        return distance;
      };
      heuristics.set(piece, { poor: distances('poor'), length: distances('length'), qtm: distances('qtm') });
    }
    return { name, goal, size, ignores, transforms, heuristics, count: orbit.numPieces };
  });
  const stateOf = (pattern: ReturnType<KPuzzle['defaultPattern']>) => encode(definitions.flatMap(({ name, size }) => {
    const orbit = pattern.patternData[name];
    return orbit.pieces.map((piece, position) => piece * size + orbit.orientation[position]);
  }));
  const goal = stateOf(puzzle.defaultPattern()), start = stateOf(puzzle.defaultPattern().applyAlg(setup));
  if (checkpoint && (checkpoint.format !== 'cuberplus-algorithm-search-v4' || checkpoint.setup !== setup || checkpoint.goal !== goal ||
    checkpoint.objective !== objective || JSON.stringify(checkpoint.excluded) !== JSON.stringify(excluded))) {
    throw new Error('Search checkpoint does not match this case, objective, exclusions, or move-preference scoring.');
  }
  const heuristic = (state: string): Cost => {
    let poor = 0, length = 0, qtm = 0, offset = 0;
    for (const { size, count, heuristics } of definitions) {
      for (let position = 0; position < count; position++) {
        const value = state.charCodeAt(offset + position) - 32, piece = Math.floor(value / size);
        const estimate = heuristics.get(piece)!, coordinate = position * size + value % size;
        poor = Math.max(poor, estimate.poor[coordinate]); length = Math.max(length, estimate.length[coordinate]); qtm = Math.max(qtm, estimate.qtm[coordinate]);
      }
      offset += count;
    }
    return { poor, length, qtm };
  };
  const apply = (state: string, move: number) => {
    const next: number[] = [];
    let offset = 0;
    for (const { size, count, ignores, transforms } of definitions) {
      const transform = transforms[move];
      for (let position = 0; position < count; position++) {
        const value = state.charCodeAt(offset + transform.permutation[position]) - 32;
        const piece = Math.floor(value / size);
        next.push(piece * size + (ignores.has(piece) ? 0 : (value % size + transform.orientationDelta[position]) % size));
      }
      offset += count;
    }
    return encode(next);
  };
  const estimate = heuristic(start);
  const stateKey = (state: string, prefix: number, path: string) => `${state}|${prefix}|${path ? Math.floor((path.charCodeAt(path.length - 1) - 65) / 3) : -1}`;
  const queue = new Queue(checkpoint?.queue ?? [{ state: start, poor: 0, length: 0, qtm: 0, path: '', prefix: 0,
    priorityPoor: estimate.poor, priorityLength: Math.max(minimumLength, estimate.length), priorityQtm: estimate.qtm }]);
  const best = new Map(checkpoint?.best ?? [[stateKey(start, 0, ''), { poor: 0, length: 0, qtm: 0 }]]);
  let expanded = checkpoint?.expanded ?? 0, savedAt = performance.now();
  const snapshot = (): SearchCheckpoint => ({ format: 'cuberplus-algorithm-search-v4', setup, goal, objective, excluded, minimumLength, queue: queue.nodes, best: [...best], expanded });
  while (queue.nodes.length) {
    if (best.size >= maxStates) { const state = snapshot(); save(state); throw new SearchResourceLimit(state); }
    const current = queue.pop(), known = best.get(stateKey(current.state, current.prefix, current.path))!;
    if (compareCost(current, known) > 0) continue;
    if (current.state === goal) {
      if (current.prefix >= 0 && prefixes[current.prefix].terminal) continue;
      const algorithm = [...current.path].map(token => MOVES[token.charCodeAt(0) - 65]).join(' ');
      if (!isAlgorithmGoal(puzzle.defaultPattern().applyAlg(setup).applyAlg(algorithm))) throw new Error('The R/U search returned an invalid algorithm.');
      return algorithm;
    }
    expanded++;
    for (let move = 0; move < MOVES.length; move++) {
      if (current.path) {
        const last = Math.floor((current.path.charCodeAt(current.path.length - 1) - 65) / 3), face = Math.floor(move / 3);
        if (last === face || last === face + 3) continue;
      }
      const state = apply(current.state, move), prefix = current.prefix < 0 ? -1 : prefixes[current.prefix].children.get(move) ?? -1;
      const path = current.path + String.fromCharCode(65 + move), key = stateKey(state, prefix, path);
      const cost = { poor: current.poor + penalty(move), length: current.length + 1, qtm: current.qtm + quarterTurns(move) }, known = best.get(key);
      if (known && compareCost(known, cost) <= 0) continue;
      const estimate = heuristic(state);
      best.set(key, cost);
      queue.push({ state, prefix, ...cost, path, priorityPoor: cost.poor + estimate.poor,
        priorityLength: Math.max(minimumLength, cost.length + estimate.length), priorityQtm: cost.qtm + estimate.qtm });
    }
    if (performance.now() - savedAt > 30000) { save(snapshot()); savedAt = performance.now(); }
  }
  throw new Error('No algorithm reaches this goal.');
}

export const algorithmLength = (algorithm: string) => [...new Alg(algorithm).experimentalLeafMoves()].length;
export const algorithmQtmLength = (algorithm: string) => [...new Alg(algorithm).experimentalLeafMoves()]
  .reduce((total, move) => total + Math.abs(move.amount), 0);

export function compareAlgorithms(first: string, second: string, objective: 'shortest' | 'ru'): number {
  const penalty = (algorithm: string) => [...new Alg(algorithm).experimentalLeafMoves()]
    .reduce((total, move) => total + facePenalties[move.toString()[0] as Face], 0);
  return (objective === 'ru' ? penalty(first) - penalty(second) : 0) ||
    algorithmLength(first) - algorithmLength(second) || algorithmQtmLength(first) - algorithmQtmLength(second);
}
