import { KPuzzle, type KPattern } from 'cubing/kpuzzle';
import { Alg } from 'cubing/alg';
import { experimentalCountAnimatedLeaves } from 'cubing/notation';
import { algorithmGoal, matchesAlgorithmGoal } from '../../shared/cube/algorithmGoals';
import { algorithmLength, algorithmQtmLength, canonicalAlgorithm, SearchResourceLimit, shortestAlgorithm } from '../../scrambler/src/cube/algorithmSearch';
import { findShallowAlgorithm } from '../../scrambler/src/cube/shallowSearch';
import { crossRotation, loadCube, type Cube } from '../../timer/src/Core/puzzle';
import { algorithmMatcher, cubeRotations } from '../../timer/src/Analysis/algorithmMatching';
import { algorithms } from '../database/algorithms';
import { caseLabel } from '../database/caseLabels';
import type { CustomAlgorithms } from '../database/customAlgorithms';
import type { CrossColor, ExplorerSolution, SolveStep } from './solverTypes';

const pairEdges = [8, 9, 11, 10];
const pairCorners = [4, 5, 6, 7];
const crossColors = [0, 1, 2, 3, 4, 5] as const;

function completedPairs(pattern: KPattern): number[] {
  const { CORNERS: corners, EDGES: edges } = pattern.patternData;
  return pairCorners.filter((corner, index) => corners.pieces[corner] === corner && corners.orientation[corner] === 0 &&
    edges.pieces[pairEdges[index]] === pairEdges[index] && edges.orientation[pairEdges[index]] === 0);
}

function crossSetup(setup: string, inverseFrame: string, cross: CrossColor): string {
  const tilt = crossRotation(cross);
  return `${new Alg(tilt).invert()}\n${setup}\n${inverseFrame}\n${tilt}`;
}

function detectCross(cube: Cube, setup: string, inverseFrame: string, initial: KPattern): CrossColor {
  const bottom = crossColors.find(color => 'URFDLB'[color] === 'ULFRBD'[initial.patternData['CENTERS'].pieces[5]])!;
  const goal = explorerGoal(cube.puzzle, 'Cross');
  return [bottom, ...crossColors.filter(color => color !== bottom)].map(color => {
    const state = cube.solved().applyAlg(crossSetup(setup, inverseFrame, color));
    return { color, progress: matchesAlgorithmGoal(state, goal) ? 1 + completedPairs(state).length : 0 };
  }).reduce((best, candidate) => candidate.progress > best.progress ? candidate : best).color;
}

export function explorerGoal(puzzle: KPuzzle, step: SolveStep, pairs: readonly number[] = pairCorners): KPuzzle {
  const goal = algorithmGoal(puzzle, step === 'Cube' || step === 'PLL' ? 'ZBLL' : 'WV');
  if (step === 'Cube' || step === 'PLL' || step === 'OLL') return goal;
  const definition = { ...goal.definition, defaultPattern: structuredClone(goal.definition.defaultPattern) };
  for (const name of ['CORNERS', 'EDGES']) {
    const orbit = definition.defaultPattern[name];
    const corners = step === 'Cross' ? [] : pairs;
    const retained = name === 'EDGES' ? [...pairCorners, ...corners.map(corner => pairEdges[corner - 4])] : corners;
    orbit.pieces = orbit.pieces.map((piece, index) => retained.includes(index) ? piece : 0);
    orbit.orientationMod = orbit.pieces.map((_, index) => retained.includes(index) ? 0 : 1);
  }
  return new KPuzzle({ ...definition, name: `${step}${step === 'F2L' ? ` ${pairs.join(',')}` : ''} Explorer goal` });
}

export async function solveExplorer(setup: string, step: SolveStep, custom: CustomAlgorithms = {}, cross?: CrossColor): Promise<ExplorerSolution> {
  const cube = await loadCube(), matcher = algorithmMatcher(cube);
  const initial = cube.solved().applyAlg(setup);
  const frame = cubeRotations.find(rotation => cube.solved().applyAlg(rotation).patternData['CENTERS'].pieces
    .every((piece, index) => piece === initial.patternData['CENTERS'].pieces[index]));
  if (frame === undefined) throw new Error('The cube has an unsupported center frame.');
  const inverseFrame = new Alg(frame).invert().toString();
  const color = step === 'Cube' ? undefined : cross ?? detectCross(cube, setup, inverseFrame, initial);
  const tilt = color === undefined ? '' : crossRotation(color);
  const inverseRotation = cube.puzzle.algToTransformation(`${inverseFrame}\n${tilt}`);
  const start = color === undefined ? `${setup}\n${inverseFrame}` : crossSetup(setup, inverseFrame, color);
  const goal = explorerGoal(cube.puzzle, step);
  const normalized = cube.solved().applyAlg(start), selection = color === undefined ? {} : { cross: color };
  if (matchesAlgorithmGoal(normalized, goal)) return { algorithm: '', qtmOptimal: true, ...selection };
  const complete = completedPairs(normalized);
  const goals = step === 'F2L' && complete.length < pairCorners.length
    ? pairCorners.filter(corner => !complete.includes(corner)).map(corner => explorerGoal(cube.puzzle, step, [...complete, corner]))
    : [goal];
  const solutions: (ExplorerSolution & { goal: KPuzzle })[] = [];
  // Every reachable 3x3 is within 20 HTM, so bounding partial goals needs no full-cube presolve.
  let upper = 20;
  for (const maximum of [4, 7] as const) {
    if (maximum === 7) {
      const input = new Alg(start);
      if (experimentalCountAnimatedLeaves(input) <= 20) {
        const inverse = new Alg(canonicalAlgorithm(matcher.outerMoves(start).moves.join(' '))).invert().toString();
        if (matchesAlgorithmGoal(normalized.applyAlg(inverse), goal)) upper = Math.min(upper, algorithmLength(inverse));
      }
      // Only deepen with a verified bound, avoiding expensive misses before native fallback.
      if (upper > 7 || step === 'Cube' || step === 'PLL') break;
    }
    for (const goal of goals) {
      const algorithm = findShallowAlgorithm(goal.defaultPattern().applyAlg(start), maximum);
      if (algorithm !== undefined) solutions.push({ algorithm, qtmOptimal: true, goal });
    }
    if (solutions.length) break;
  }
  if (!solutions.length) {
    for (const goal of goals) {
      let algorithm: string, candidate: string | undefined, qtmOptimal = true;
      try {
        algorithm = await shortestAlgorithm(goal, start, upper, { onCandidate: value => { candidate = value; } });
      } catch (failure) {
        if (!(failure instanceof SearchResourceLimit) || candidate === undefined) throw failure;
        algorithm = candidate; qtmOptimal = false;
      }
      solutions.push({ algorithm, qtmOptimal, goal });
    }
  }
  solutions.sort((a, b) => algorithmLength(a.algorithm) - algorithmLength(b.algorithm) || algorithmQtmLength(a.algorithm) - algorithmQtmLength(b.algorithm));
  const best = solutions[0], length = algorithmLength(best.algorithm);
  const qtmOptimal = algorithmQtmLength(best.algorithm) === length ||
    solutions.every(solution => algorithmLength(solution.algorithm) > length || solution.qtmOptimal);
  const faces = 'ULFRBD', permutation = inverseRotation.transformationData['CENTERS'].permutation;
  const algorithm = canonicalAlgorithm(best.algorithm.split(/\s+/).filter(Boolean).map(move =>
    faces[permutation[faces.indexOf(move[0])]] + move.slice(1)).join(' '));
  const actual = cube.solved().applyAlg(`${new Alg(tilt).invert()}\n${setup}\n${algorithm}\n${inverseFrame}\n${tilt}`);
  if (!matchesAlgorithmGoal(actual, best.goal)) throw new Error('The solution does not complete the selected step.');
  const forms = new Set([algorithm, best.algorithm]);
  const known = algorithms.find(entry => [...entry.options, ...(custom[`${entry.category}-${entry.id}`] ?? [])].some(option => {
    try { return forms.has(canonicalAlgorithm(matcher.outerMoves(option).moves.join(' '))); }
    catch { return false; }
  }));
  return { algorithm, label: known ? caseLabel(known) : undefined, qtmOptimal, ...selection };
}
