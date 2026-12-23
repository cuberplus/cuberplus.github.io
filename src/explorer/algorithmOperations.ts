import { Alg, Commutator, Conjugate, Grouping, Move, type AlgNode } from 'cubing/alg';

const reflection = { U: "U'", R: "L'", F: "F'", D: "D'", L: "R'", B: "B'", M: 'M', E: "E'", S: "S'", x: 'x', y: "y'", z: "z'" };
type Family = keyof typeof reflection;
type MoveMap = Record<Family, string>;
export const rotationAxes = ['x', 'y', 'z'] as const;
export type RotationAxis = typeof rotationAxes[number];
export const rotationMoves = ['x', 'y', 'z', "x'", "y'", "z'", 'x2', 'y2', 'z2'] as const;
export type Rotation = typeof rotationMoves[number];
const rotations: Record<RotationAxis, MoveMap> = {
  x: { U: 'F', R: 'R', F: 'D', D: 'B', L: 'L', B: 'U', M: 'M', E: "S'", S: 'E', x: 'x', y: 'z', z: "y'" },
  y: { U: 'U', R: 'B', F: 'R', D: 'D', L: 'F', B: 'L', M: 'S', E: 'E', S: "M'", x: "z'", y: 'y', z: 'x' },
  z: { U: 'L', R: 'U', F: 'F', D: 'R', L: 'D', B: 'B', M: 'E', E: "M'", S: 'S', x: 'y', y: "x'", z: 'z' },
};
const isFamily = (value: string): value is Family => Object.hasOwn(reflection, value);

function mapMove(move: Move, mapping: MoveMap): Move {
  const face = /^([URFDLBurfdlb])(w|v)?$/.exec(move.family);
  const base = face ? face[1].toUpperCase() : move.family;
  if (!isFamily(base)) throw new Error(`Cannot transform the move ${move.toString()} on a 3x3 cube.`);
  const target = new Move(mapping[base]);
  const wide = face && (face[1] === face[1].toLowerCase() || face[2] === 'w');
  const family = face ? (wide ? target.family.toLowerCase() : target.family) + (face[2] === 'v' ? 'v' : '') : target.family;
  return move.modified({ family, amount: move.amount * target.amount });
}
function mapMoves(alg: Alg, mapping: MoveMap): Alg {
  return new Alg(Array.from(alg.childAlgNodes(), (node): AlgNode => {
    if (node instanceof Move) return mapMove(node, mapping);
    if (node instanceof Grouping) return node.modified({ alg: mapMoves(node.alg, mapping) });
    if (node instanceof Commutator) return new Commutator(mapMoves(node.A, mapping), mapMoves(node.B, mapping));
    if (node instanceof Conjugate) return new Conjugate(mapMoves(node.A, mapping), mapMoves(node.B, mapping));
    return node;
  }));
}
export const mirrorAlgorithm = (alg: Alg): Alg => mapMoves(alg, reflection);
export function rotateAlgorithm(alg: Alg, rotation: Rotation): Alg {
  const axis = rotation[0] as RotationAxis, turns = rotation.endsWith("'") ? 3 : rotation.endsWith('2') ? 2 : 1;
  for (let turn = 0; turn < turns; turn++) alg = mapMoves(alg, rotations[axis]);
  return alg;
}
export function reverseAlgorithm(alg: Alg): Alg {
  return new Alg(Array.from(alg.childAlgNodes()).reverse().map((node): AlgNode => {
    if (node instanceof Grouping) return node.modified({ alg: reverseAlgorithm(node.alg) });
    if (node instanceof Commutator) return new Commutator(reverseAlgorithm(node.B).invert(), reverseAlgorithm(node.A).invert());
    if (node instanceof Conjugate) return new Conjugate(reverseAlgorithm(node.A).invert(), reverseAlgorithm(node.B));
    return node;
  }));
}
